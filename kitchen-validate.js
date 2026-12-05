/**
 * Kitchen live planning validations — red/yellow alerts (non-blocking).
 * Re-run via window._kitValidateAndShow() after every buildCabinet().
 */
(function() {
    'use strict';

    var MIN_COOKTOP_SIDE_CM = 30;
    var COOKTOP_UPPER_RED_CM = 55;
    var COOKTOP_UPPER_YELLOW_CM = 65;
    var WALKWAY_RED_CM = 100;
    var WALKWAY_YELLOW_CM = 120;
    var BASE_H_YELLOW_LO = 85;
    var BASE_H_YELLOW_HI = 90;
    var BASE_H_RED_LO = 80;
    var BASE_H_RED_HI = 95;

    function _isKit() {
        return !!(typeof window._isKitchenPreset === 'function' && window._isKitchenPreset());
    }

    function _faceW(col) {
        if (!col) return 0;
        if (col.kitUnitType === 'filler') return Math.max(0, Number(col.width) || 0);
        if (typeof window._kitColFaceWidth === 'function') return window._kitColFaceWidth(col);
        return Math.max(0, Number(col.width) || 0);
    }

    function _isTallOrBlocked(col, wing) {
        if (!col) return true;
        if (col.kitUnitType === 'openGap') return true;
        if (typeof window._kitIsTallBase === 'function') {
            try { if (window._kitIsTallBase(col, wing)) return true; } catch (e) { /* ignore */ }
        }
        if (col.kitTall || col._kitFridgePrev) return true;
        var gh = (wing && wing.globalHeight) || 88;
        if ((col.height || gh) > gh + 20) return true;
        var comps = col.compartments || [];
        for (var i = 0; i < comps.length; i++) {
            var apps = comps[i] && comps[i].appliances;
            if (!Array.isArray(apps)) continue;
            // Fridge (and tall towers) block contiguous counter; under-counter oven/DW do not
            if (apps.indexOf('fridge') >= 0) return true;
        }
        return false;
    }

    function _isFiller(col) {
        return !!(col && col.kitUnitType === 'filler');
    }

    function _isNormalCabinet(col, wing) {
        if (!col || _isFiller(col) || _isTallOrBlocked(col, wing)) return false;
        if (col.kitUnitType === 'openGap') return false;
        // Hinged / drawer base that can conflict with corner door swing
        var hasDoors = Array.isArray(col.doors) && col.doors.length > 0;
        var hasDrawers = (col.compartments || []).some(function(c) {
            return c && (c.type === 'external_drawers' || c.type === 'internal_drawers');
        });
        return hasDoors || hasDrawers || (!col.kitCooktop && !col.kitUnitType);
    }

    function _worktopT() {
        var ks = (typeof window._kitSettings === 'function') ? window._kitSettings() : null;
        return (ks && ks.worktopT != null) ? Number(ks.worktopT) : 2;
    }

    function _baseWingIds() {
        if (!state || !state.wings) return [];
        var ids = [];
        ['center', 'left', 'right'].forEach(function(id) {
            var w = state.wings[id];
            if (!w) return;
            if (w._isUpperUnit || w.kitchenRole === 'upper') return;
            if (id === 'center' || w.kitchenCornerL || w.kitchenRole === 'base' || w.kitchenRole === 'corner') {
                ids.push(id);
            }
        });
        return ids;
    }

    /** Contiguous free counter cm on one side of cooktop index; fillers skipped. */
    function _sideCounterCm(cols, startIdx, dir, wing) {
        var total = 0;
        var i = startIdx + dir;
        while (i >= 0 && i < cols.length) {
            var col = cols[i];
            if (_isFiller(col)) {
                i += dir;
                continue;
            }
            if (_isTallOrBlocked(col, wing)) break;
            total += _faceW(col);
            i += dir;
        }
        return total;
    }

    function _checkCooktopSides(issues) {
        _baseWingIds().forEach(function(wingId) {
            var wing = state.wings[wingId];
            var cols = (wing && wing.columns) || [];
            cols.forEach(function(col, idx) {
                if (!col || !col.kitCooktop) return;
                var leftCm = _sideCounterCm(cols, idx, -1, wing);
                var rightCm = _sideCounterCm(cols, idx, 1, wing);
                if (leftCm < MIN_COOKTOP_SIDE_CM || rightCm < MIN_COOKTOP_SIDE_CM) {
                    var parts = [];
                    if (leftCm < MIN_COOKTOP_SIDE_CM) parts.push('משמאל ' + Math.round(leftCm) + ' ס״מ');
                    if (rightCm < MIN_COOKTOP_SIDE_CM) parts.push('מימין ' + Math.round(rightCm) + ' ס״מ');
                    issues.push({
                        severity: 'red',
                        code: 'cooktop_side',
                        wingId: wingId,
                        colIndex: idx,
                        msgHe: 'כיריים: נדרשים לפחות 30 ס״מ משטח עבודה מכל צד (' + parts.join(', ') + ')'
                    });
                }
            });
        });
    }

    function _checkCooktopUpperGap(issues) {
        var wt = _worktopT();
        _baseWingIds().forEach(function(wingId) {
            var wing = state.wings[wingId];
            var cols = (wing && wing.columns) || [];
            var hasCooktop = cols.some(function(c) { return c && c.kitCooktop; });
            if (!hasCooktop) return;

            var uu = state.wings['upperUnit_' + wingId];
            if (!uu || !uu._isUpperUnit) return;

            // If every cooktop bay has an openGap above it, skip
            var cooktopIdxs = [];
            cols.forEach(function(c, i) { if (c && c.kitCooktop) cooktopIdxs.push(i); });
            var upperCols = uu.columns || [];
            var anyUpperOverCooktop = cooktopIdxs.some(function(i) {
                var uc = upperCols[i];
                return uc && uc.kitUnitType !== 'openGap' && uc.kitUnitType !== 'filler';
            });
            if (!anyUpperOverCooktop) return;

            var worktopTop = (wing.globalHeight || 88) + wt;
            var upperBottom = (typeof window._kitUpperBottomY === 'function')
                ? window._kitUpperBottomY(uu)
                : (worktopTop + (uu._upperGap != null ? uu._upperGap : 60));
            var gap = Math.round(upperBottom - worktopTop);
            if (gap < COOKTOP_UPPER_RED_CM) {
                issues.push({
                    severity: 'red',
                    code: 'cooktop_upper_red',
                    wingId: wingId,
                    msgHe: 'מרווח בין שיש לארון עליון מעל כיריים: ' + gap + ' ס״מ (מינימום בטיחות 55 ס״מ)'
                });
            } else if (gap < COOKTOP_UPPER_YELLOW_CM) {
                issues.push({
                    severity: 'yellow',
                    code: 'cooktop_upper_yellow',
                    wingId: wingId,
                    msgHe: 'מרווח מעל כיריים: ' + gap + ' ס״מ — מומלץ 65 ס״מ ומעלה, במיוחד לכיריים גז'
                });
            }
        });
    }

    function _uWalkwayClearCm() {
        var cw = state.wings && state.wings.center;
        var left = state.wings && state.wings.left;
        var right = state.wings && state.wings.right;
        if (!cw || !left || !right) return null;
        if (!(left.wingPosition === 'full_corner' && left.kitchenCornerL)) return null;
        if (!(right.wingPosition === 'full_corner' && right.kitchenCornerL)) return null;

        var W = cw.width || 0;
        var fcL = (left.fullCorner && left.fullCorner.size) || 90;
        var fcR = (right.fullCorner && right.fullCorner.size) || 90;
        var dL = left.depth || 56;
        var dR = right.depth || 56;
        // Inner faces of parallel return arms (cabinet-local X), matching engine placement
        var leftInner = -W / 2 - fcL + dL;
        var rightInner = W / 2 + fcR - dR;
        return Math.round(rightInner - leftInner);
    }

    function _checkWalkway(issues) {
        var clear = _uWalkwayClearCm();
        if (clear == null) return;
        if (clear < WALKWAY_RED_CM) {
            issues.push({
                severity: 'red',
                code: 'walkway_red',
                msgHe: 'מעבר בין זרועות המטבח: ' + clear + ' ס״מ (מינימום 100 ס״מ)'
            });
        } else if (clear < WALKWAY_YELLOW_CM) {
            issues.push({
                severity: 'yellow',
                code: 'walkway_yellow',
                msgHe: 'מעבר בין זרועות המטבח: ' + clear + ' ס״מ — מומלץ לפחות 120 ס״מ'
            });
        }
    }

    function _cornerNeighborCol(wingId) {
        var wing = state.wings[wingId];
        if (!wing || !wing.columns || !wing.columns.length) return null;
        var cols = wing.columns;
        // Left return: units unshifted at far tip → near-corner is last index
        // Right return: units concatenated at far tip → near-corner is index 0
        // Center: left end = 0, right end = last
        if (wingId === 'left') return { col: cols[cols.length - 1], idx: cols.length - 1 };
        if (wingId === 'right') return { col: cols[0], idx: 0 };
        return null;
    }

    function _checkCornerFillers(issues) {
        var left = state.wings && state.wings.left;
        var right = state.wings && state.wings.right;
        var center = state.wings && state.wings.center;

        function warnArm(wingId, label) {
            var hit = _cornerNeighborCol(wingId);
            if (!hit || !hit.col) return;
            var wing = state.wings[wingId];
            if (!_isNormalCabinet(hit.col, wing)) return;
            if (_isFiller(hit.col)) return;
            issues.push({
                severity: 'yellow',
                code: 'corner_filler_' + wingId,
                wingId: wingId,
                colIndex: hit.idx,
                msgHe: 'פינה ' + label + ': מומלץ סוגר 5–10 ס״מ ליד הפינה למניעת התנגשות דלתות'
            });
        }

        if (left && left.wingPosition === 'full_corner' && left.kitchenCornerL) {
            warnArm('left', 'שמאל');
            if (center && center.columns && center.columns.length) {
                var c0 = center.columns[0];
                if (_isNormalCabinet(c0, center) && !_isFiller(c0)) {
                    issues.push({
                        severity: 'yellow',
                        code: 'corner_filler_center_left',
                        wingId: 'center',
                        colIndex: 0,
                        msgHe: 'בקצה שמאלי של הצלע המרכזית ליד פינה: מומלץ סוגר 5–10 ס״מ'
                    });
                }
            }
        }
        if (right && right.wingPosition === 'full_corner' && right.kitchenCornerL) {
            warnArm('right', 'ימין');
            if (center && center.columns && center.columns.length) {
                var last = center.columns.length - 1;
                var cN = center.columns[last];
                if (_isNormalCabinet(cN, center) && !_isFiller(cN)) {
                    issues.push({
                        severity: 'yellow',
                        code: 'corner_filler_center_right',
                        wingId: 'center',
                        colIndex: last,
                        msgHe: 'בקצה ימני של הצלע המרכזית ליד פינה: מומלץ סוגר 5–10 ס״מ'
                    });
                }
            }
        }
    }

    function _checkBaseHeight(issues) {
        var seen = {};
        _baseWingIds().forEach(function(wingId) {
            var wing = state.wings[wingId];
            if (!wing) return;
            var role = wing.kitchenRole || 'base';
            if (role !== 'base' && role !== 'corner' && !wing.kitchenCornerL && wingId !== 'center') return;
            // Skip empty corner stubs / arms with no base cabinets
            if (wingId !== 'center' && (!wing.columns || !wing.columns.length)) return;
            var h = wing.globalHeight;
            if (h == null) return;
            var key = Math.round(h);
            if (seen[key]) return;
            seen[key] = true;
            if (h < BASE_H_RED_LO || h > BASE_H_RED_HI) {
                issues.push({
                    severity: 'red',
                    code: 'base_height_red',
                    wingId: wingId,
                    msgHe: 'גובה גוף תחתון ' + Math.round(h) + ' ס״מ חריג (טווח מקובל 80–95 ס״מ)'
                });
            } else if (h < BASE_H_YELLOW_LO || h > BASE_H_YELLOW_HI) {
                issues.push({
                    severity: 'yellow',
                    code: 'base_height_yellow',
                    wingId: wingId,
                    msgHe: 'גובה גוף תחתון ' + Math.round(h) + ' ס״מ — מומלץ 85–90 ס״מ (גוף + צוקל + שיש)'
                });
            }
        });
    }

    function _dedupeIssues(issues) {
        var seen = {};
        var out = [];
        issues.forEach(function(it) {
            var k = it.code + '|' + (it.wingId || '') + '|' + (it.colIndex != null ? it.colIndex : '') + '|' + it.msgHe;
            if (seen[k]) return;
            seen[k] = true;
            out.push(it);
        });
        out.sort(function(a, b) {
            if (a.severity === b.severity) return 0;
            return a.severity === 'red' ? -1 : 1;
        });
        return out;
    }

    window._validateKitchen = function() {
        if (!_isKit() || typeof state === 'undefined' || !state.wings) return [];
        var issues = [];
        try {
            _checkBaseHeight(issues);
            _checkCooktopSides(issues);
            _checkCooktopUpperGap(issues);
            _checkWalkway(issues);
            _checkCornerFillers(issues);
        } catch (e) {
            console.warn('[kitchen-validate]', e);
        }
        return _dedupeIssues(issues);
    };

    function _bindChipToggle(panel) {
        if (!panel || panel._kitValBound) return;
        var chip = panel.querySelector('#kit-validate-chip');
        if (!chip) return;
        panel._kitValBound = true;
        chip.addEventListener('click', function() {
            var list = document.getElementById('kit-validate-list');
            if (!list) return;
            var open = list.hasAttribute('hidden');
            if (open) {
                list.removeAttribute('hidden');
                chip.setAttribute('aria-expanded', 'true');
                panel.classList.add('is-open');
            } else {
                list.setAttribute('hidden', '');
                chip.setAttribute('aria-expanded', 'false');
                panel.classList.remove('is-open');
            }
        });
    }

    function _ensurePanel() {
        var panel = document.getElementById('kit-validate-panel');
        if (!panel) {
            var host = document.getElementById('canvas-container') || document.body;
            panel = document.createElement('div');
            panel.id = 'kit-validate-panel';
            panel.className = 'kit-validate-panel';
            panel.setAttribute('dir', 'rtl');
            panel.style.display = 'none';
            panel.innerHTML =
                '<button type="button" class="kit-validate-chip" id="kit-validate-chip" aria-expanded="false">' +
                '<i class="fa-solid fa-triangle-exclamation"></i>' +
                '<span id="kit-validate-chip-text">0 התראות</span>' +
                '<i class="fa-solid fa-chevron-down kit-validate-chevron"></i>' +
                '</button>' +
                '<div class="kit-validate-list" id="kit-validate-list" hidden></div>';
            host.appendChild(panel);
        }
        _bindChipToggle(panel);
        return panel;
    }

    function _renderPanel(issues) {
        var panel = _ensurePanel();
        var chip = document.getElementById('kit-validate-chip');
        var chipText = document.getElementById('kit-validate-chip-text');
        var list = document.getElementById('kit-validate-list');
        if (!panel || !chip || !chipText || !list) return;

        if (!issues.length) {
            panel.style.display = 'none';
            panel.classList.remove('has-red', 'has-yellow', 'is-open');
            list.innerHTML = '';
            list.setAttribute('hidden', '');
            chip.setAttribute('aria-expanded', 'false');
            return;
        }

        var redN = issues.filter(function(x) { return x.severity === 'red'; }).length;
        var yellowN = issues.length - redN;
        panel.style.display = '';
        panel.classList.toggle('has-red', redN > 0);
        panel.classList.toggle('has-yellow', yellowN > 0 && redN === 0);

        var label;
        if (redN && yellowN) label = redN + ' קריטיות · ' + yellowN + ' המלצות';
        else if (redN) label = redN + (redN === 1 ? ' התראת בטיחות' : ' התראות בטיחות');
        else label = yellowN + (yellowN === 1 ? ' המלצת תכנון' : ' המלצות תכנון');
        chipText.textContent = label;

        list.innerHTML = issues.map(function(it) {
            var cls = it.severity === 'red' ? 'kit-val-item red' : 'kit-val-item yellow';
            var icon = it.severity === 'red' ? 'fa-circle-exclamation' : 'fa-circle-info';
            return '<div class="' + cls + '"><i class="fa-solid ' + icon + '"></i><span>' +
                String(it.msgHe || '').replace(/</g, '&lt;') + '</span></div>';
        }).join('');

        // Auto-expand when there is at least one red issue
        if (redN > 0) {
            list.removeAttribute('hidden');
            chip.setAttribute('aria-expanded', 'true');
            panel.classList.add('is-open');
        }
    }

    window._kitValidateAndShow = function() {
        if (!_isKit()) {
            var panel = document.getElementById('kit-validate-panel');
            if (panel) {
                panel.style.display = 'none';
                panel.classList.remove('is-open', 'has-red', 'has-yellow');
            }
            return [];
        }
        var issues = window._validateKitchen();
        _renderPanel(issues);
        return issues;
    };
})();
