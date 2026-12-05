/**
 * Kitchen live planning validations — Layer A rules + actionable yellow fixes.
 * Re-run via window._kitValidateAndShow() after every buildCabinet().
 */
(function() {
    'use strict';

    var MIN_COOKTOP_SIDE_CM = 30;
    var PREP_SINK_COOKTOP_CM = 90;
    var PREP_SINK_COOKTOP_SOFT_CM = 80;
    var DW_MAX_FROM_SINK_CM = 90;
    var FRIDGE_LANDING_CM = 38;
    var COOKTOP_UPPER_RED_CM = 55;
    var COOKTOP_UPPER_YELLOW_CM = 65;
    var GAS_HOOD_YELLOW_CM = 65;
    var WALKWAY_RED_CM = 100;
    var WALKWAY_YELLOW_CM = 120;
    var TRI_LEG_MIN_CM = 120;
    var TRI_LEG_MAX_CM = 270;
    var TRI_SUM_MAX_CM = 790;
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

    function _colHasApp(col, app) {
        if (!col) return false;
        return (col.compartments || []).some(function(c) {
            return c && Array.isArray(c.appliances) && c.appliances.indexOf(app) >= 0;
        });
    }

    function _isTallOrBlocked(col, wing) {
        if (!col) return true;
        if (col.kitUnitType === 'openGap') return true;
        if (col.kitTall || col._kitFridgePrev) return true;
        var gh = (wing && wing.globalHeight) || 88;
        if ((col.height || gh) > gh + 20) return true;
        if (_colHasApp(col, 'fridge')) return true;
        return false;
    }

    function _isFiller(col) {
        return !!(col && col.kitUnitType === 'filler');
    }

    function _isBlindCorner(col) {
        return !!(col && (col.kitUnitType === 'blindCorner' || col.kitBlindCorner));
    }

    function _isNormalCabinet(col, wing) {
        if (!col || _isFiller(col) || _isTallOrBlocked(col, wing) || _isBlindCorner(col)) return false;
        if (col.kitUnitType === 'openGap') return false;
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

    function _cooktopFuel() {
        var ks = (typeof window._kitSettings === 'function') ? window._kitSettings() : null;
        return (ks && ks.cooktopFuel === 'induction') ? 'induction' : 'gas';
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

    function _sideCounterCm(cols, startIdx, dir, wing) {
        var total = 0;
        var i = startIdx + dir;
        while (i >= 0 && i < cols.length) {
            var col = cols[i];
            if (_isFiller(col)) { i += dir; continue; }
            if (_isTallOrBlocked(col, wing)) break;
            total += _faceW(col);
            i += dir;
        }
        return total;
    }

    /** Distance along face widths between two indices (exclusive of both bays). */
    function _spanBetween(cols, a, b) {
        if (a == null || b == null || a === b) return 0;
        var lo = Math.min(a, b);
        var hi = Math.max(a, b);
        var total = 0;
        for (var i = lo + 1; i < hi; i++) total += _faceW(cols[i]);
        return total;
    }

    function _findAppsOnWing(wing) {
        var cols = (wing && wing.columns) || [];
        var out = { sink: [], cooktop: [], dishwasher: [], fridge: [], tall: [] };
        cols.forEach(function(col, idx) {
            if (!col) return;
            if (_colHasApp(col, 'sink') || (typeof window._kitchenColHasSink === 'function' && window._kitchenColHasSink(col))) {
                out.sink.push(idx);
            }
            if (col.kitCooktop) out.cooktop.push(idx);
            if (_colHasApp(col, 'dishwasher')) out.dishwasher.push(idx);
            if (_colHasApp(col, 'fridge') || col._kitFridgePrev) out.fridge.push(idx);
            if (_isTallOrBlocked(col, wing)) out.tall.push(idx);
        });
        return out;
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
                        action: 'add_prep',
                        msgHe: 'כיריים: נדרשים לפחות 30 ס״מ משטח עבודה מכל צד (' + parts.join(', ') + ')'
                    });
                }
            });
        });
    }

    function _checkPrepSinkCooktop(issues) {
        _baseWingIds().forEach(function(wingId) {
            var wing = state.wings[wingId];
            var cols = (wing && wing.columns) || [];
            var apps = _findAppsOnWing(wing);
            if (!apps.sink.length || !apps.cooktop.length) return;
            apps.sink.forEach(function(si) {
                apps.cooktop.forEach(function(ci) {
                    // Tall between them → handled by separator rule; still measure span
                    var span = _spanBetween(cols, si, ci);
                    if (span < PREP_SINK_COOKTOP_SOFT_CM) {
                        issues.push({
                            severity: 'red',
                            code: 'prep_surface',
                            wingId: wingId,
                            colIndex: Math.min(si, ci) + 1,
                            action: 'add_prep',
                            msgHe: 'משטח הכנה בין כיור לכיריים: ' + Math.round(span) + ' ס״מ (מינימום מומלץ 90 ס״מ)'
                        });
                    } else if (span < PREP_SINK_COOKTOP_CM) {
                        issues.push({
                            severity: 'yellow',
                            code: 'prep_surface_soft',
                            wingId: wingId,
                            colIndex: Math.min(si, ci) + 1,
                            action: 'add_prep',
                            msgHe: 'משטח הכנה בין כיור לכיריים: ' + Math.round(span) + ' ס״מ — מומלץ לפחות 90 ס״מ'
                        });
                    }
                });
            });
        });
    }

    function _checkDishwasher(issues) {
        _baseWingIds().forEach(function(wingId) {
            var wing = state.wings[wingId];
            var cols = (wing && wing.columns) || [];
            var apps = _findAppsOnWing(wing);
            if (!apps.dishwasher.length) return;
            if (!apps.sink.length) {
                issues.push({
                    severity: 'yellow',
                    code: 'dw_no_sink',
                    wingId: wingId,
                    colIndex: apps.dishwasher[0],
                    msgHe: 'מדיח ללא כיור באותה צלע — מומלץ למקם מדיח צמוד לכיור'
                });
                return;
            }
            apps.dishwasher.forEach(function(di) {
                var best = Infinity;
                apps.sink.forEach(function(si) {
                    // Include half-ish of intervening + treat adjacent as 0
                    var dist = _spanBetween(cols, di, si);
                    if (dist < best) best = dist;
                });
                if (best > DW_MAX_FROM_SINK_CM) {
                    issues.push({
                        severity: 'yellow',
                        code: 'dw_far',
                        wingId: wingId,
                        colIndex: di,
                        msgHe: 'מדיח רחוק מהכיור (' + Math.round(best) + ' ס״מ בין היחידות) — מומלץ עד 90 ס״מ'
                    });
                }
            });
        });
    }

    function _checkFridgeLanding(issues) {
        _baseWingIds().forEach(function(wingId) {
            var wing = state.wings[wingId];
            var cols = (wing && wing.columns) || [];
            cols.forEach(function(col, idx) {
                if (!_colHasApp(col, 'fridge') && !col._kitFridgePrev) return;
                // Fridge mesh handle is on the local +X / higher-index side
                var landing = _sideCounterCm(cols, idx, 1, wing);
                if (landing < FRIDGE_LANDING_CM) {
                    // Also accept landing on the other side if side-by-side style / end of run
                    var other = _sideCounterCm(cols, idx, -1, wing);
                    if (other >= FRIDGE_LANDING_CM) return;
                    issues.push({
                        severity: 'yellow',
                        code: 'fridge_landing',
                        wingId: wingId,
                        colIndex: idx,
                        msgHe: 'מקרר: מומלץ ≥38 ס״מ משטח נחיתה בצד הידית (כרגע ' + Math.round(Math.max(landing, other)) + ' ס״מ)'
                    });
                }
            });
        });
    }

    function _checkTallSeparator(issues) {
        _baseWingIds().forEach(function(wingId) {
            var wing = state.wings[wingId];
            var cols = (wing && wing.columns) || [];
            var apps = _findAppsOnWing(wing);
            if (!apps.sink.length || !apps.cooktop.length) return;
            apps.sink.forEach(function(si) {
                apps.cooktop.forEach(function(ci) {
                    var lo = Math.min(si, ci);
                    var hi = Math.max(si, ci);
                    for (var i = lo + 1; i < hi; i++) {
                        if (_isTallOrBlocked(cols[i], wing) && cols[i].kitUnitType !== 'openGap') {
                            issues.push({
                                severity: 'red',
                                code: 'tall_separator',
                                wingId: wingId,
                                colIndex: i,
                                msgHe: 'אלמנט גבוה מפריד בין כיור לכיריים — שובר את רצף משטח העבודה'
                            });
                            return;
                        }
                    }
                });
            });
        });
    }

    function _checkCooktopUpperGap(issues) {
        var wt = _worktopT();
        var fuel = _cooktopFuel();
        _baseWingIds().forEach(function(wingId) {
            var wing = state.wings[wingId];
            var cols = (wing && wing.columns) || [];
            var hasCooktop = cols.some(function(c) { return c && c.kitCooktop; });
            if (!hasCooktop) return;

            var uu = state.wings['upperUnit_' + wingId];
            if (!uu || !uu._isUpperUnit) return;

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
            } else if (fuel === 'gas' && gap < GAS_HOOD_YELLOW_CM) {
                issues.push({
                    severity: 'yellow',
                    code: 'cooktop_upper_gas',
                    wingId: wingId,
                    msgHe: 'מרווח מעל כיריים גז: ' + gap + ' ס״מ — מומלץ 65–75 ס״מ לקולט אדים'
                });
            } else if (fuel === 'induction' && gap < COOKTOP_UPPER_YELLOW_CM) {
                issues.push({
                    severity: 'yellow',
                    code: 'cooktop_upper_induction',
                    wingId: wingId,
                    msgHe: 'מרווח מעל כיריים אינדוקציה: ' + gap + ' ס״מ — מומלץ 55–65 ס״מ לקולט'
                });
            } else if (gap < COOKTOP_UPPER_YELLOW_CM) {
                issues.push({
                    severity: 'yellow',
                    code: 'cooktop_upper_yellow',
                    wingId: wingId,
                    msgHe: 'מרווח מעל כיריים: ' + gap + ' ס״מ — מומלץ 65 ס״מ ומעלה, במיוחד לגז'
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

    /** Flatten kitchen into approximate path positions (cm along run) for triangle. */
    function _workCenterPositions() {
        var pos = { sink: null, cooktop: null, fridge: null };
        var cursor = 0;
        function scanWing(wingId, reverse) {
            var wing = state.wings[wingId];
            if (!wing || !wing.columns || !wing.columns.length) return;
            var cols = wing.columns.slice();
            if (reverse) cols.reverse();
            cols.forEach(function(col) {
                var w = _faceW(col);
                var mid = cursor + w / 2;
                if (_colHasApp(col, 'sink') || (typeof window._kitchenColHasSink === 'function' && window._kitchenColHasSink(col))) {
                    if (pos.sink == null) pos.sink = mid;
                }
                if (col.kitCooktop && pos.cooktop == null) pos.cooktop = mid;
                if ((_colHasApp(col, 'fridge') || col._kitFridgePrev) && pos.fridge == null) pos.fridge = mid;
                cursor += w;
            });
            // Corner block adds ~90cm turn between arms
            if (wing.kitchenCornerL && wing.wingPosition === 'full_corner') {
                cursor += ((wing.fullCorner && wing.fullCorner.size) || 90) * 0.5;
            }
        }
        // Path: left arm (from far→corner) → center → right arm
        if (state.wings.left && state.wings.left.kitchenCornerL) scanWing('left', true);
        scanWing('center', false);
        if (state.wings.right && state.wings.right.kitchenCornerL) scanWing('right', false);
        return pos;
    }

    function _checkWorkTriangle(issues) {
        // Classic work-triangle guidance applies to L/U multi-wall kitchens.
        // On a single straight run the three points are colinear; 1.2–2.7m legs
        // cannot all be satisfied together with a ≥90cm prep bay on ~3m.
        var left = state.wings && state.wings.left;
        var right = state.wings && state.wings.right;
        var hasL = !!(left && left.kitchenCornerL && left.wingPosition === 'full_corner' && left.columns && left.columns.length);
        var hasR = !!(right && right.kitchenCornerL && right.wingPosition === 'full_corner' && right.columns && right.columns.length);
        if (!hasL && !hasR) return;

        // Extra guard: only one populated base arm → treat as straight run
        var populated = _baseWingIds().filter(function(id) {
            var w = state.wings[id];
            return w && w.columns && w.columns.length;
        });
        if (populated.length <= 1) return;

        var p = _workCenterPositions();
        if (p.sink == null || p.cooktop == null || p.fridge == null) return;
        var legs = [
            Math.abs(p.sink - p.cooktop),
            Math.abs(p.cooktop - p.fridge),
            Math.abs(p.fridge - p.sink)
        ];
        var sum = legs[0] + legs[1] + legs[2];
        var badShort = legs.some(function(l) { return l < TRI_LEG_MIN_CM; });
        var badLong = legs.some(function(l) { return l > TRI_LEG_MAX_CM; });
        if (sum > TRI_SUM_MAX_CM) {
            issues.push({
                severity: 'yellow',
                code: 'triangle_sum',
                msgHe: 'משולש עבודה ארוך (' + Math.round(sum / 100 * 10) / 10 + ' מ׳) — מומלץ עד כ־7.9 מ׳ סה״כ'
            });
        } else if (badLong) {
            issues.push({
                severity: 'yellow',
                code: 'triangle_leg_long',
                msgHe: 'צלע במשולש העבודה ארוכה מ־2.7 מ׳ — המטבח עלול להיות מעייף לשימוש'
            });
        } else if (badShort) {
            issues.push({
                severity: 'yellow',
                code: 'triangle_leg_short',
                msgHe: 'צלע במשולש העבודה קצרה מ־1.2 מ׳ — עלול להיות צפוף בין מקרר/כיור/כיריים'
            });
        }
    }

    function _cornerNeighborCol(wingId) {
        var wing = state.wings[wingId];
        if (!wing || !wing.columns || !wing.columns.length) return null;
        var cols = wing.columns;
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
            if (_isFiller(hit.col) || _isBlindCorner(hit.col)) return;
            if (!_isNormalCabinet(hit.col, wing)) return;
            issues.push({
                severity: 'yellow',
                code: 'corner_filler_' + wingId,
                wingId: wingId,
                colIndex: hit.idx,
                action: 'add_filler',
                msgHe: 'פינה ' + label + ': מומלץ סוגר 5–10 ס״מ ליד הפינה למניעת התנגשות דלתות'
            });
        }

        if (left && left.wingPosition === 'full_corner' && left.kitchenCornerL) {
            warnArm('left', 'שמאל');
            if (center && center.columns && center.columns.length) {
                var c0 = center.columns[0];
                if (_isNormalCabinet(c0, center) && !_isFiller(c0) && !_isBlindCorner(c0)) {
                    issues.push({
                        severity: 'yellow',
                        code: 'corner_filler_center_left',
                        wingId: 'center',
                        colIndex: 0,
                        action: 'add_filler',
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
                if (_isNormalCabinet(cN, center) && !_isFiller(cN) && !_isBlindCorner(cN)) {
                    issues.push({
                        severity: 'yellow',
                        code: 'corner_filler_center_right',
                        wingId: 'center',
                        colIndex: last,
                        action: 'add_filler',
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
            _checkPrepSinkCooktop(issues);
            _checkDishwasher(issues);
            _checkFridgeLanding(issues);
            _checkTallSeparator(issues);
            _checkCooktopUpperGap(issues);
            _checkWalkway(issues);
            _checkWorkTriangle(issues);
            _checkCornerFillers(issues);
        } catch (e) {
            console.warn('[kitchen-validate]', e);
        }
        return _dedupeIssues(issues);
    };

    /** One-click fixes from the validation panel. */
    window._kitApplyValidationFix = function(action, wingId, colIndex, code) {
        if (!_isKit()) return;
        if (action === 'add_filler' && typeof window._kitInsertFillerAt === 'function') {
            var where = 'before';
            if (code === 'corner_filler_left' || code === 'corner_filler_center_right') where = 'after';
            if (code === 'corner_filler_right' || code === 'corner_filler_center_left') where = 'before';
            window._kitInsertFillerAt(wingId, colIndex, 10, where);
            return;
        }
        if (action === 'add_prep' && typeof window._kitInsertPrepZoneNear === 'function') {
            window._kitInsertPrepZoneNear(wingId, colIndex);
            return;
        }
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

    function _esc(s) {
        return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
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
            var btn = '';
            if (it.action === 'add_filler') {
                btn = '<button type="button" class="kit-val-fix" data-action="add_filler" data-code="' + _esc(it.code) +
                    '" data-wing="' + _esc(it.wingId || '') + '" data-col="' + (it.colIndex != null ? it.colIndex : '') +
                    '">הוסף סוגר 10</button>';
            } else if (it.action === 'add_prep') {
                btn = '<button type="button" class="kit-val-fix" data-action="add_prep" data-code="' + _esc(it.code) +
                    '" data-wing="' + _esc(it.wingId || '') + '" data-col="' + (it.colIndex != null ? it.colIndex : '') +
                    '">הוסף אזור הכנה</button>';
            }
            return '<div class="' + cls + '"><i class="fa-solid ' + icon + '"></i><div class="kit-val-body"><span>' +
                _esc(it.msgHe) + '</span>' + btn + '</div></div>';
        }).join('');

        list.querySelectorAll('.kit-val-fix').forEach(function(btn) {
            btn.addEventListener('click', function(ev) {
                ev.stopPropagation();
                var colRaw = btn.getAttribute('data-col');
                window._kitApplyValidationFix(
                    btn.getAttribute('data-action'),
                    btn.getAttribute('data-wing'),
                    colRaw === '' || colRaw == null ? null : parseInt(colRaw, 10),
                    btn.getAttribute('data-code')
                );
            });
        });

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
