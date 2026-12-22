// ==========================================
// CNC export of the cabinet being edited: one layered DXF R12 per board (cut outline, shelf-pin holes,
// hinge cups, hinge-plate holes, confirmat/minifix/dowel face holes, back-panel groove), nesting,
// printable labels, drawer boxes, a combined DXF per material/thickness, a CSV cut list and a
// standalone interactive viewer.html (read-only settings + 3D highlight) — in a zip.
// Boards are read from the built 3D scene (the collector of export-3d.js); manufacturing rules then fix
// what the visual model simplifies (back panel seat, shelf clearances, plinth blocks, double walls,
// boards that overlap one another in the scene).
// Engine units are cm, Y-up; everything here is mm. Each board is drawn flat: X along the grain,
// origin bottom-left, seen from the machined face (no mirroring).
// G-code is intentionally NOT generated (machine-specific). See export-cnc-extras.js for nesting/labels/order.
// ==========================================
(function() {
    'use strict';

    const MM = 10;
    const LS_KEY = 'anycloset_cnc_settings';
    const CNC_DEFAULTS = {
        // IL practice: cabinet mezuzah backs are stapled/nailed — grooves are for drawer bottoms, not carcass backs
        backMode: 'between',    // 'between' = stapled/nailed, no groove · 'groove' = נוט (optional)
        backSetback: 10,        // groove distance from the rear edge (only when backMode=groove)
        grooveDepth: 8,
        grooveClearance: 0.5,   // groove width = back thickness + clearance
        shelfPins: true,
        pinDia: 5,
        pinDepth: 10,
        pinInset: 50,           // from the shelf's front / rear edge
        pinRows: false,         // full 32 mm rows instead of two holes per shelf side
        pinPitch: 32,
        shelfSideGap: 1,        // per supported side of a loose shelf
        hinges: true,
        cupDia: 35,
        cupDepth: 12.5,
        cupCenter: 21.5,        // cup centre from the door edge
        hingeEdge: 100,         // first / last cup from the door ends
        hingePlates: true,
        plateDia: 5,
        plateDepth: 12,
        platePitch: 32,         // spacing between the two plate screws
        plateFront: 37,         // plate centre from the front edge of the side (overlay)
        carcassConnectors: true,
        connectorType: 'confirmat', // confirmat | minifix | dowels | confirmat+dowels
        confFaceDia: 5,         // confirmat pilot in the face of the side / divider
        confFaceDepth: 34,      // clamped to board thickness − 2 at drill time
        confEdgeInset: 50,      // from front / rear along the depth
        confCount: 0,           // 0 = auto (2 up to 500 mm depth, else 3)
        minifixCamDia: 15,
        minifixCamDepth: 12,
        minifixPinDia: 8,
        minifixPinDepth: 34,
        dowelDia: 8,
        dowelDepth: 20,
        plinthStrips: 1,        // boards cut for each solid plinth block: 0 none · 1 front · 2 front + rear
        edgeBandThickness: 0,   // subtracted from the cut size on banded edges
        // --- extras (no machine / G-code) ---
        drawerBoxes: true,      // include internal drawer box boards previously skipped
        runnerHoles: true,      // drill runner holes on sides next to drawer fronts
        runnerSystem: 'generic_side', // see cnc-runner-systems.js (Blum/Hettich/Grass/…)
        runnerHoleDia: 5,       // overridden from system when selected
        runnerHoleDepth: 12,
        runnerInsetFront: 37,
        runnerInsetRear: 37,
        nestSheets: true,       // pack boards onto stock sheets
        // Defaults for non-EGGER boards (Tambour/MDF/etc). EGGER nests use 2800×2070 per matKey.
        sheetW: 2750,
        sheetH: 1220,
        sheetMargin: 15,        // keep cuts inward from sheet edges (edge damage / frame)
        nestGap: 10,
        nestAllowRotate: true,
        pdfLabels: true,        // printable HTML label sheet in the ZIP
        labelW: 70,
        labelH: 30,
        exportScope: 'cabinet', // cabinet | spaceGroup | order
        spaceJoinGapMm: 25      // max face-to-face gap to treat space units as adjacent for join holes
    };
    // Hooks filled by export-cnc-extras.js
    window._cncExtrasHooks = window._cncExtrasHooks || { afterOps: [], augmentZip: [], buildOrder: null };

    const X3 = function() { return window._export3DDebug || {}; };
    const V3 = function(x, y, z) { return new THREE.Vector3(x, y, z); };
    const _sgn = function(x) { return x < 0 ? -1 : 1; };
    const _r1 = function(x) { return Math.round(x * 10) / 10; };
    const _fmt = function(x) { return String(_r1(x)); };
    const _tag = function(x) { return _fmt(x).replace('.', 'P').replace('-', 'M'); };
    const _overlap = function(a, b) { return Math.min(a[1], b[1]) - Math.max(a[0], b[0]); };

    const CNC_SETTINGS_VER = 3; // v3: non-EGGER sheets 2750×1220; EGGER stays 2800×2070 in nesting
    function _loadSettings() {
        const cfg = Object.assign({}, CNC_DEFAULTS);
        try {
            const saved = JSON.parse(localStorage.getItem(LS_KEY) || 'null');
            if (saved && typeof saved === 'object') {
                Object.keys(CNC_DEFAULTS).forEach(function(k) {
                    if (typeof saved[k] === typeof CNC_DEFAULTS[k] && (typeof saved[k] !== 'number' || isFinite(saved[k]))) cfg[k] = saved[k];
                });
                const ver = (saved.settingsVer | 0);
                let migrated = false;
                // One-time: switch previous default "groove for mezuzah" to local stapled practice
                if (ver < 2) {
                    cfg.backMode = 'between';
                    migrated = true;
                }
                // One-time: previous global sheet was EGGER-sized; non-EGGER default is now 2750×1220
                if (ver < 3 && cfg.sheetW === 2800 && cfg.sheetH === 2070) {
                    cfg.sheetW = 2750;
                    cfg.sheetH = 1220;
                    migrated = true;
                }
                if (migrated || ver < CNC_SETTINGS_VER) _saveSettings(cfg);
            }
        } catch (e) { /* corrupt or blocked storage — defaults */ }
        return cfg;
    }
    function _saveSettings(cfg) {
        try {
            const toSave = Object.assign({}, cfg, { settingsVer: CNC_SETTINGS_VER });
            localStorage.setItem(LS_KEY, JSON.stringify(toSave));
        } catch (e) { /* private mode */ }
    }

    // ---------- board geometry helpers ----------
    /** Extent of a board along a unit direction (its bounding box in its own frame). */
    function _iv(p, dir) {
        const c = p.c.dot(dir);
        let r = 0;
        for (let i = 0; i < 3; i++) r += p.half[i] * Math.abs(p.ax[i].dot(dir));
        return [c - r, c + r];
    }
    function _axisAlong(p, dir) {
        for (let i = 0; i < 3; i++) if (Math.abs(p.ax[i].dot(dir)) > 0.999) return i;
        return -1;
    }
    /** Resize a rectangular board along one of its own axes. False for shaped boards / skewed directions. */
    function _setIv(p, dir, lo, hi) {
        const i = _axisAlong(p, dir);
        if (i < 0 || p.poly || hi - lo < 1) return false;
        p.c.addScaledVector(dir, (lo + hi) / 2 - p.c.dot(dir));
        p.half[i] = (hi - lo) / 2;
        return true;
    }
    function _thick(p) { return p.half[p.ti] * 2; }
    function _normal(p) { return p.ax[p.ti]; }
    /** World point from coordinates along three orthonormal directions. */
    function _pt(d1, v1, d2, v2, d3, v3) {
        return V3(0, 0, 0).addScaledVector(d1, v1).addScaledVector(d2, v2).addScaledVector(d3, v3);
    }
    function _clonePanel(p) {
        const q = Object.assign({}, p);
        q.c = p.c.clone();
        q.half = p.half.slice();
        q.ops = [];
        q.notes = p.notes.slice();
        return q;
    }

    // ---------- materials ----------
    function _sig(m) {
        return (m.map ? m.map.uuid : '') + '#' + (m.color ? m.color.getHexString() : '') + '#' + m.metalness + '#' + m.roughness;
    }
    function _materialIndex() {
        const lib = window.materials || {};
        const byObj = new Map(), bySig = new Map(), pref = new Set();
        Object.keys(lib).forEach(function(k) {
            const m = lib[k];
            if (!m || !m.isMaterial) return;
            if (!byObj.has(m)) byObj.set(m, k);
            const s = _sig(m);
            if (!bySig.has(s)) bySig.set(s, []);
            bySig.get(s).push(k);
        });
        const grab = function(o) {
            if (!o) return;
            Object.keys(o).forEach(function(k) { if (/^material/.test(k) && typeof o[k] === 'string') pref.add(o[k]); });
        };
        if (typeof state !== 'undefined') {
            grab(state);
            Object.keys(state.wings || {}).forEach(function(w) { grab(state.wings[w]); });
            Object.keys(state.partColors || {}).forEach(function(k) { pref.add(state.partColors[k]); });
        }
        return { byObj: byObj, bySig: bySig, pref: pref };
    }
    /** Only boards finished in a library colour are wood; hardware, glass and mirrors use their own materials. */
    function _woodKey(lib, mesh, mat) {
        const ud = mesh && mesh.userData;
        if (ud && ud._doorHoverCloned && ud._doorHoverOrigMat) mat = ud._doorHoverOrigMat;
        if (!mat) return null;
        const direct = lib.byObj.get(mat);
        if (direct) return { key: direct };
        const isHoverFade = !!(ud && ud._doorHoverActive);
        if ((!isHoverFade && mat.transparent && (mat.opacity == null ? 1 : mat.opacity) < 0.9) || (mat.metalness || 0) > 0.6) return null;
        const cand = lib.bySig.get(_sig(mat));
        if (cand) return { key: cand.find(function(k) { return lib.pref.has(k); }) || cand[0] };
        // Re-tinted clone of a library colour (e.g. grooved bathroom fronts)
        if (mesh.userData && mesh.userData.partId) return { key: null };
        return null;
    }
    function _matLabel(key) {
        if (!key) return 'לא מזוהה';
        return (typeof _colorKeyLabel === 'function') ? _colorKeyLabel(key) : String(key);
    }

    // ---------- collect boards from the scene ----------
    function _frameOf(part) {
        const e = part.matrix.elements;
        const cols = [V3(e[0], e[1], e[2]), V3(e[4], e[5], e[6]), V3(e[8], e[9], e[10])];
        const scale = cols.map(function(c) { return c.length() || 1; });
        return { ax: cols.map(function(c, i) { return c.clone().divideScalar(scale[i]); }), scale: scale };
    }
    function _bboxPanel(part) {
        const g = part.mesh.geometry;
        if (!g.boundingBox) g.computeBoundingBox();
        const fr = _frameOf(part);
        const size = g.boundingBox.getSize(V3(0, 0, 0));
        const half = [size.x * fr.scale[0] * MM / 2, size.y * fr.scale[1] * MM / 2, size.z * fr.scale[2] * MM / 2];
        const c = g.boundingBox.getCenter(V3(0, 0, 0)).applyMatrix4(part.matrix).multiplyScalar(MM);
        let ti = 0;
        if (half[1] < half[ti]) ti = 1;
        if (half[2] < half[ti]) ti = 2;
        return { c: c, ax: fr.ax, half: half, ti: ti, poly: null, holes: null };
    }
    function _loopArea(l) {
        let a = 0;
        for (let i = 0; i < l.length; i++) { const p = l[i], q = l[(i + 1) % l.length]; a += p[0] * q[1] - q[0] * p[1]; }
        return a / 2;
    }
    function _simplifyLoop(l) {
        const out = [];
        for (let i = 0; i < l.length; i++) {
            const a = l[(i + l.length - 1) % l.length], b = l[i], c = l[(i + 1) % l.length];
            const cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
            if (Math.abs(cross) > 1e-6) out.push(b);
        }
        return out.length >= 3 ? out : l;
    }
    /** Shaped board (L-shelf, rounded desk): the flat face's boundary, read from the cap triangles. */
    function _extrudePanel(part) {
        const g = part.mesh.geometry, pos = g.attributes.position;
        const get = function(i, a) { return a === 0 ? pos.getX(i) : (a === 1 ? pos.getY(i) : pos.getZ(i)); };
        const rnd = function(x) { return Math.round(x * 1000) / 1000; };
        const levels = [new Set(), new Set(), new Set()];
        for (let i = 0; i < pos.count; i++) for (let a = 0; a < 3; a++) levels[a].add(rnd(get(i, a)));
        const p = _bboxPanel(part);
        let ti = -1;
        for (let a = 0; a < 3; a++) if (levels[a].size === 2 && (ti < 0 || p.half[a] < p.half[ti])) ti = a;
        if (ti < 0) return null;
        p.ti = ti;
        const top = Math.max.apply(null, Array.from(levels[ti]));
        const ia = (ti + 1) % 3, ib = (ti + 2) % 3;
        const idx = g.index ? g.index.array : null;
        const n = idx ? idx.length : pos.count;
        const pts = new Map(), edges = new Map();
        for (let t = 0; t + 2 < n; t += 3) {
            const tri = [0, 1, 2].map(function(k) { return idx ? idx[t + k] : t + k; });
            if (!tri.every(function(i) { return Math.abs(get(i, ti) - top) < 1e-3; })) continue;
            const ks = tri.map(function(i) { return rnd(get(i, ia)) + ',' + rnd(get(i, ib)); });
            tri.forEach(function(i, k) { pts.set(ks[k], [get(i, ia), get(i, ib)]); });
            for (let k = 0; k < 3; k++) {
                const a = ks[k], b = ks[(k + 1) % 3];
                if (a === b) continue;
                const ek = a < b ? a + '|' + b : b + '|' + a;
                edges.set(ek, (edges.get(ek) || 0) + 1);
            }
        }
        const adj = new Map();
        edges.forEach(function(cnt, ek) {
            if (cnt !== 1) return;
            const ab = ek.split('|');
            if (!adj.has(ab[0])) adj.set(ab[0], []);
            if (!adj.has(ab[1])) adj.set(ab[1], []);
            adj.get(ab[0]).push(ab[1]);
            adj.get(ab[1]).push(ab[0]);
        });
        const used = new Set(), loops = [];
        adj.forEach(function(_, start) {
            if (used.has(start)) return;
            const loop = [];
            let cur = start;
            while (cur && !used.has(cur)) {
                used.add(cur);
                loop.push(pts.get(cur));
                cur = adj.get(cur).find(function(k) { return !used.has(k); });
            }
            if (loop.length >= 3) loops.push(_simplifyLoop(loop));
        });
        if (!loops.length) return null;
        loops.sort(function(a, b) { return Math.abs(_loopArea(b)) - Math.abs(_loopArea(a)); });
        const mid = (Math.min.apply(null, Array.from(levels[ti])) + top) / 2;
        const toWorld = function(l) {
            return l.map(function(q) {
                const v = [0, 0, 0];
                v[ia] = q[0]; v[ib] = q[1]; v[ti] = mid;
                return V3(v[0], v[1], v[2]).applyMatrix4(part.matrix).multiplyScalar(MM);
            });
        };
        // A plain rectangle needs no outline of its own
        if (loops.length === 1 && loops[0].length === 4) {
            const l = loops[0];
            const rect = l.every(function(q, i) { const nx = l[(i + 1) % 4]; return Math.abs(q[0] - nx[0]) < 1e-3 || Math.abs(q[1] - nx[1]) < 1e-3; });
            if (rect) return p;
        }
        p.poly = toWorld(loops[0]);
        p.holes = loops.slice(1).map(toWorld);
        return p;
    }

    const WING_LABELS = { center: 'מרכז', left: 'כנף שמאל', right: 'כנף ימין', corner: 'יחידת פינה' };
    function _splitPartId(partId) {
        const s = String(partId || '').split('::').pop();
        if (!s) return { wing: '', suffix: '' };
        const wings = (typeof state !== 'undefined' && state.wings) ? Object.keys(state.wings) : ['center', 'left', 'right'];
        wings.sort(function(a, b) { return b.length - a.length; });
        for (let i = 0; i < wings.length; i++) {
            if (s.indexOf(wings[i] + '_') === 0) return { wing: wings[i], suffix: s.slice(wings[i].length + 1) };
        }
        return { wing: '', suffix: s };
    }
    function _wingLabel(w) {
        if (!w) return '';
        if (WING_LABELS[w]) return WING_LABELS[w];
        if (/^upperUnit/.test(w)) return 'יחידה עליונה';
        return w;
    }

    // order = position in the cut list
    const ROLES = [
        [/^wall_left/, 'SIDE_L', 'דופן שמאל', 10],
        [/^wall_right/, 'SIDE_R', 'דופן ימין', 11],
        [/^divider_c/, 'DIVIDER', 'מחיצה בין עמודות', 12],
        [/^\0partition/, 'PARTITION', 'מחיצה פנימית בתא', 13],          // tagged by the engine (userData.cncRole)
        [/^\0spacer/, 'SPACER', 'פלטת מילוי למגירות פנימיות', 36],      // tagged by the engine
        [/^top_panel/, 'TOP_PANEL', 'פאנל עליון / משטח', 22],
        [/^top_c/, 'TOP', 'גג', 20],
        [/^plinth_external/, 'PLINTH', 'צוקל', 60],
        [/^kit_end_panel/, 'END_PANEL', 'פאנל צד (בחומר החזית)', 66],
        [/^kit_filler/, 'FILLER', 'פס מילוי (בחומר החזית)', 67],
        [/^shell_/, 'SHELL_PANEL', 'פלטת מעטפת חיצונית', 65],           // also tagged by the engine (userData.cncRole)
        [/^plinth_(floor|c)/, 'BOTTOM', 'רצפה', 21],
        [/^back_c/, 'BACK', 'גב', 50],
        [/^split_c/, 'SPLIT', 'קושרת', 23],
        [/^shelf_sub/, 'SHELF', 'מדף (תא מחולק)', 31],
        [/^(shelf_c|desk_shelf)/, 'SHELF', 'מדף', 30],
        [/^opencell/, 'OPEN_CELL', 'לוח תא פתוח', 35],
        [/^door_c/, 'DOOR', 'דלת', 80],
        [/^(drawer_ext|desk_int_drawer|desk_drawer_d|wd_drawer_d|desk_merge_(desk|ward)_d)/, 'DRAWER_FRONT', 'חזית מגירה', 85],
        [/drawer_box_bottom|int_drawer_bottom/, 'DRAWER_BOTTOM', 'תחתית ארגז מגירה', 86],
        [/drawer_box_side|int_drawer_side/, 'DRAWER_SIDE', 'דופן ארגז מגירה', 87],
        [/drawer_box_back|int_drawer_back/, 'DRAWER_BACK', 'גב ארגז מגירה', 88],
        [/drawer_bottom/, 'DESK_RAIL', 'תחתית מגירות שולחן', 72],
        [/^desk_merge_frame/, 'DESK_FRAME', 'מסגרת מגירות שולחן', 73],
        [/(^|_)(desk_surface|wd_surface)/, 'DESK', 'משטח שולחן', 70],
        [/leg/, 'DESK_LEG', 'רגל שולחן', 71]
    ];
    function _roleOf(p) {
        const tagged = p.mesh && p.mesh.userData && p.mesh.userData.cncRole;
        if (tagged) {
            const hit = ROLES.find(function(r) { return r[1] === tagged; });
            if (hit) return { code: hit[1], name: hit[2], order: hit[3] };
            // Engine may tag drawer box roles directly
            if (tagged === 'DRAWER_BOTTOM' || tagged === 'DRAWER_SIDE' || tagged === 'DRAWER_BACK') {
                const names = { DRAWER_BOTTOM: 'תחתית ארגז מגירה', DRAWER_SIDE: 'דופן ארגז מגירה', DRAWER_BACK: 'גב ארגז מגירה' };
                const order = { DRAWER_BOTTOM: 86, DRAWER_SIDE: 87, DRAWER_BACK: 88 };
                return { code: tagged, name: names[tagged], order: order[tagged] };
            }
        }
        for (let i = 0; i < ROLES.length; i++) {
            if (ROLES[i][0].test(p.suffix)) return { code: ROLES[i][1], name: ROLES[i][2], order: ROLES[i][3] };
        }
        if (p.isFront) {
            return p.layer === 'drawers'
                ? { code: 'DRAWER_FRONT', name: 'חזית מגירה', order: 85 }
                : { code: 'DOOR', name: 'דלת', order: 80 };
        }
        if (p.layer === 'shelves' && p.horizontal) return { code: 'SHELF', name: 'מדף', order: 30 };
        if (p.corner) {
            if (p.horizontal) return { code: 'CORNER_H', name: 'לוח אופקי — יחידת פינה', order: 40 };
            if (_thick(p) < 10) return { code: 'BACK', name: 'גב — יחידת פינה', order: 50 };
            return { code: 'CORNER_V', name: 'דופן — יחידת פינה', order: 41 };
        }
        if (p.horizontal) return { code: 'PANEL_H', name: 'לוח אופקי', order: 40 };
        if (_thick(p) < 10) return { code: 'BACK', name: 'גב', order: 50 };
        return { code: 'PANEL_V', name: 'לוח אנכי', order: 41 };
    }

    /** Ensure host + companions are in the scene for space-group CNC (undo isolate afterwards). */
    function _withSpaceGroupScene(fn) {
        const info = (typeof window._getSpacePairInfo === 'function') ? window._getSpacePairInfo() : null;
        if (!info || info.count < 2) return fn(false);
        const wasIso = !!window._spaceIsolateMode;
        try {
            if (wasIso) {
                window._spaceIsolateMode = false;
                if (typeof window._rebuildSpaceCompanion === 'function') window._rebuildSpaceCompanion();
                else if (typeof buildCabinet === 'function') buildCabinet();
            } else if (!(window._spaceCompanionGroups || []).length) {
                if (typeof window._rebuildSpaceCompanion === 'function') window._rebuildSpaceCompanion();
            }
            return fn(true);
        } finally {
            if (wasIso) {
                window._spaceIsolateMode = true;
                if (typeof window._rebuildSpaceCompanion === 'function') window._rebuildSpaceCompanion();
                else if (typeof buildCabinet === 'function') buildCabinet();
            }
        }
    }

    function _collect(cfg) {
        cfg = cfg || {};
        if (typeof window._clearAllDoorHover === 'function') window._clearAllDoorHover();
        const wantGroup = cfg.exportScope === 'spaceGroup';
        const collectParts = function() {
            if (wantGroup && X3().collectSpaceGroup) return X3().collectSpaceGroup();
            return X3().collect ? X3().collect() : [];
        };
        const parts = wantGroup
            ? _withSpaceGroupScene(function(ok) {
                if (!ok && wantGroup) {
                    /* fall through — still collect host only; warning added below */
                }
                return collectParts();
            })
            : collectParts();
        const lib = _materialIndex();
        const UP = V3(0, 1, 0);
        const model = {
            panels: [], warnings: [], skipped: [], sceneBoards: 0,
            spaceGroup: !!(wantGroup && parts && parts.length)
        };
        if (wantGroup) {
            const units = {};
            (parts || []).forEach(function(part) {
                const k = (part.group && part.group.key) || 'Unit';
                units[k] = (part.group && part.group.name) || k;
            });
            const nUnits = Object.keys(units).length;
            if (nUnits < 2) {
                model.warnings.push('קבוצת מרחב: לא נמצאו יחידות נלוות בהדמיה — יוצא רק הארון שבעריכה. ודאו שהקבוצה פעילה ושמצב בידוד כבוי.');
            } else {
                model.warnings.push('ייצוא קבוצת מרחב כיחידה אחת (' + nUnits + ' יחידות): ' +
                    Object.keys(units).map(function(k) { return units[k]; }).join(' · '));
            }
        }
        const groups = new Map();       // door group → its wood boards
        const leafGroups = new Set();   // every hinged-door leaf group seen
        const skipKinds = {};           // boards the engine marks as not part of this export
        parts.forEach(function(part) {
            const mesh = part.mesh, g = mesh.geometry, ud = mesh.userData || {};
            if (part.layer === 'handles' || part.layer === 'furniture' || part.layer === 'room' || part.layer === 'ceiling') return;
            // 3D preview of routed front designs — the routing itself comes from the front's board
            if (ud.cncSkip === 'frontDesign' || ud.frontDesignPreview) return;
            let doorRoot = null, noFront = false;
            for (let o = mesh; o; o = o.parent) {
                if (!doorRoot && o.userData && o.userData.isCabinetDoor) doorRoot = o;
                if (o.userData && o.userData.cncNoFront) noFront = true;
                if (o === window.cabinetGroup) break;
                if (o.name && /^spaceCompanion_/.test(o.name)) break;
            }
            if (doorRoot && doorRoot.isGroup && doorRoot.userData.doorLeaf) leafGroups.add(doorRoot);
            if (g.type !== 'BoxGeometry' && g.type !== 'ExtrudeGeometry') return;
            // Drawer boxes were historically skipped — include when drawerBoxes is on
            if (ud.cncSkip) {
                if (ud.cncSkip === 'kitWorktop' && ud.kitWorktop) (model.worktops = model.worktops || []).push(ud.kitWorktop);
                if (ud.cncSkip === 'drawerBox' && cfg.drawerBoxes) {
                    // keep going — treat as a normal wood board
                } else {
                    skipKinds[ud.cncSkip] = (skipKinds[ud.cncSkip] || 0) + 1;
                    return;
                }
            }
            const wood = _woodKey(lib, mesh, part.material);
            if (!wood) return;
            const p = g.type === 'BoxGeometry' ? _bboxPanel(part) : _extrudePanel(part);
            if (!p) {
                model.skipped.push('חלק בצורה לא נתמכת (' + String(ud.partId || 'ללא מזהה').split('::').pop() + ')');
                return;
            }
            if (ud.cncThick) p.half[p.ti] = ud.cncThick * MM / 2;
            const inPlane = [0, 1, 2].filter(function(i) { return i !== p.ti; });
            if (_thick(p) < 3 || Math.min(p.half[inPlane[0]], p.half[inPlane[1]]) * 2 < 30) return;
            const ids = _splitPartId(ud.partId);
            p.mesh = mesh;
            p.layer = part.layer;
            p.wing = ids.wing || (noFront ? 'corner' : '');
            p.unitKey = (part.group && part.group.key) || 'Cabinet';
            p.unitName = (part.group && part.group.name) || '';
            p.corner = noFront;
            p.suffix = ids.suffix;
            p.matKey = wood.key;
            p.ops = [];
            p.notes = [];
            p.horizontal = Math.abs(_normal(p).dot(UP)) > 0.9;
            p.cncStretcher = !!ud.cncStretcher || !!(ud.shelfRef && ud.shelfRef.isStretcher);
            const fl = ud.cncFront || [0, 0, 1];
            p.front = V3(0, 0, 0).addScaledVector(p.ax[0], fl[0]).addScaledVector(p.ax[1], fl[1]).addScaledVector(p.ax[2], fl[2]).normalize();
            p.frontKnown = !!ud.cncFront || !noFront;
            p.isFront = (part.layer === 'doors' || part.layer === 'drawers') && Math.abs(_normal(p).dot(p.front)) > 0.9;
            // Hinge side (as seen from the front) and door style
            p.hinge = ud.cncHinge || null;
            p.style = ud.cncStyle || null;
            p.bifold = !!ud.cncBifold;
            const leaf = [mesh, mesh.parent].map(function(o) { return o && o.userData && o.userData.doorLeaf; }).find(Boolean);
            if (leaf && !leaf.subDoor) {
                if (!p.hinge && (leaf.leaf === 'left' || leaf.leaf === 'right')) p.hinge = leaf.leaf;
                if (!p.style) p.style = (leaf.door && leaf.door.style) || 'solid';
            }
            // Routed front design (front-design.js): spec + pull edge seen from outside
            const fdSrc = ud.frontDesign ? ud : ((doorRoot && doorRoot.userData && doorRoot.userData.frontDesign) ? doorRoot.userData : null);
            p.frontDesign = fdSrc ? fdSrc.frontDesign : null;
            p.frontOpenSide = fdSrc ? (fdSrc.frontOpenSide || null) : null;
            p.frontTile = fdSrc ? (fdSrc.frontTile || null) : null;
            model.sceneBoards++;
            if (doorRoot && doorRoot.isGroup) {
                if (!groups.has(doorRoot)) groups.set(doorRoot, []);
                groups.get(doorRoot).push(p);
            } else {
                model.panels.push(p);
            }
        });
        // A door group holds the leaf board plus frame bars; only the board is cut here
        groups.forEach(function(members, root) {
            const area = function(p) { const d = [0, 1, 2].filter(function(i) { return i !== p.ti; }); return p.half[d[0]] * p.half[d[1]] * 4; };
            const narrow = function(p) { const d = [0, 1, 2].filter(function(i) { return i !== p.ti; }); return Math.min(p.half[d[0]], p.half[d[1]]) * 2; };
            const maxA = Math.max.apply(null, members.map(area));
            const keep = members.filter(function(p) { return area(p) >= maxA * 0.5 && narrow(p) >= 100; });
            model.sceneBoards -= members.length - keep.length;
            keep.forEach(function(p) {
                if (keep.length < members.length) p.framed = true;
                model.panels.push(p);
            });
            if (keep.length) leafGroups.delete(root);
        });
        if (leafGroups.size) {
            model.warnings.push(leafGroups.size + ' דלתות זכוכית / מראה / מסגרת ללא לוח עץ — לא נכללו בייצוא ויש לייצר אותן בנפרד');
        }
        if (skipKinds.kitWorktop) {
            model.skipped.push('משטח עבודה וחיפוי קיר — מיוצרים אצל ספק המשטח, לא בחיתוך הלוחות');
            (model.worktops || []).forEach(function(w) {
                const f = function(v) { return Math.round(v * 10) / 10; };
                const cuts = (w.cutouts || []).map(function(c) {
                    return (c.kind === 'cooktop' ? 'כיריים' : 'כיור') + ' ' + f(c.w) + '×' + f(c.d);
                });
                model.warnings.push('משטח עבודה' + (w.corner ? ' פינת ר' : '') + ' ' + f(w.w) + '×' + f(w.d) + ' ס"מ, עובי ' + f(w.t) + ' ס"מ' +
                    (cuts.length ? ' — חיתוכים: ' + cuts.join(', ') : ''));
            });
        }
        if (skipKinds.drawerBox && !cfg.drawerBoxes) {
            model.skipped.push(skipKinds.drawerBox + ' לוחות של ארגזי מגירות פנימיות (תחתית, צדדים, גב) — הפעילו «ארגזי מגירות» בהגדרות');
        }
        model.panels.forEach(function(p) {
            // Infer drawer-box roles when the engine only marked cncSkip
            if (p.mesh && p.mesh.userData && p.mesh.userData.cncSkip === 'drawerBox' && !p.mesh.userData.cncRole) {
                const n = String(p.suffix || p.mesh.name || '').toLowerCase();
                if (/bottom|floor|base/.test(n)) p.mesh.userData.cncRole = 'DRAWER_BOTTOM';
                else if (/back|rear/.test(n)) p.mesh.userData.cncRole = 'DRAWER_BACK';
                else if (/side|wall/.test(n)) p.mesh.userData.cncRole = 'DRAWER_SIDE';
            }
            p.role = _roleOf(p);
            if (p.role.code === 'SHELL_PANEL') p.notes.push('מעטפת — חיבור בהברגה מבפנים הגוף');
        });
        return model;
    }

    // ---------- manufacturing rules ----------
    function _mainThickness(panels) {
        const cnt = {};
        panels.forEach(function(p) {
            const t = _r1(_thick(p));
            if (!p.isFront && !_isShell(p) && t >= 12 && t <= 30) cnt[t] = (cnt[t] || 0) + 1;
        });
        const best = Object.keys(cnt).sort(function(a, b) { return cnt[b] - cnt[a]; })[0];
        return best ? Number(best) : 17;
    }
    /** Painted outer shell around the carcass: plain cut boards, screwed on from inside the body. */
    function _isShell(p) { return !!p.role && p.role.code === 'SHELL_PANEL'; }
    function _isCarcass(p) { return !p.isFront && p.role.code !== 'BACK' && !_isShell(p); }

    /**
     * The 3D scene is drawn for looks, so some boards overlap. A real board cannot:
     *  - a board lying inside a larger parallel one is a visual duplicate → dropped
     *  - an upright that runs through a horizontal board stops at it
     *    (kitchen base floor: the floor is cut per unit instead)
     *  - a horizontal board that ends inside an upright stops at its face
     */
    function _resolveOverlaps(model, list) {
        const UP = V3(0, 1, 0);
        const plain = function(p) { return _isCarcass(p) && !p.poly && !p.synthetic && _thick(p) >= 10; };
        const inPlane = function(p) { return [0, 1, 2].filter(function(i) { return i !== p.ti; }); };
        const area = function(p) { const d = inPlane(p); return p.half[d[0]] * p.half[d[1]] * 4; };

        // 1. duplicates
        const dropped = new Set();
        const cand = list.filter(plain).sort(function(a, b) { return area(b) - area(a); });
        cand.forEach(function(big, bi) {
            if (dropped.has(big)) return;
            for (let k = bi + 1; k < cand.length; k++) {
                const small = cand[k];
                if (dropped.has(small) || Math.abs(_normal(big).dot(_normal(small))) < 0.999) continue;
                const n = _normal(big);
                if (_overlap(_iv(big, n), _iv(small, n)) < Math.min(_thick(big), _thick(small)) * 0.5) continue;
                const d = inPlane(big);
                const shared = Math.max(0, _overlap(_iv(big, big.ax[d[0]]), _iv(small, big.ax[d[0]]))) *
                    Math.max(0, _overlap(_iv(big, big.ax[d[1]]), _iv(small, big.ax[d[1]])));
                if (shared < area(small) * 0.9) continue;
                dropped.add(small);
                if (/^PANEL_/.test(big.role.code) && !/^PANEL_/.test(small.role.code)) big.role = small.role;
            }
        });
        if (dropped.size) {
            model.sceneBoards -= dropped.size;
            model.warnings.push(dropped.size + ' לוחות כפולים בהדמיה (חופפים ללוח גדול יותר) הוסרו מהרשימה');
            list = list.filter(function(p) { return !dropped.has(p); });
        }

        // 2. uprights against horizontal boards
        const horiz = list.filter(function(p) { return plain(p) && p.horizontal; });
        const vert = list.filter(function(p) { return plain(p) && !p.horizontal && Math.abs(_normal(p).dot(UP)) < 0.01; });
        const extra = [];
        horiz.forEach(function(H) {
            const hUp = _iv(H, UP);
            inPlane(H).forEach(function(i) {
                const d = H.ax[i], e = H.ax[inPlane(H).find(function(j) { return j !== i; })];
                const cuts = [];
                let lo = _iv(H, d)[0], hi = _iv(H, d)[1];
                vert.forEach(function(V) {
                    if (Math.abs(_normal(V).dot(d)) < 0.999) return;
                    const vUp = _iv(V, UP), vIv = _iv(V, d), hIv = _iv(H, d);
                    if (_overlap(vUp, hUp) < _thick(H) - 1 || _overlap(vIv, hIv) < 1 || _overlap(_iv(V, e), _iv(H, e)) < 20) return;
                    if (hIv[0] < vIv[0] - 5 && hIv[1] > vIv[1] + 5) {
                        if (/^plinth_floor/.test(H.suffix)) { cuts.push(vIv); return; }
                        // the upright ends at the horizontal board
                        if (vUp[1] <= hUp[1] + 1.5 && vUp[0] < hUp[0] - 5) {
                            if (_setIv(V, UP, vUp[0], hUp[0])) V.notes.push('קוצר עד "' + H.role.name + '" (חפיפה בהדמיה)');
                        } else if (vUp[0] >= hUp[0] - 1.5 && vUp[1] > hUp[1] + 5) {
                            if (_setIv(V, UP, hUp[1], vUp[1])) V.notes.push('קוצר עד "' + H.role.name + '" (חפיפה בהדמיה)');
                        } else {
                            model.warnings.push('"' + V.role.name + '" חוצה את "' + H.role.name + '" — לבדוק איזה לוח נחתך');
                        }
                        return;
                    }
                    // the horizontal board ends inside the upright
                    if (hIv[0] >= vIv[0] - 5 && hIv[0] < vIv[1]) lo = Math.max(lo, vIv[1]);
                    if (hIv[1] <= vIv[1] + 5 && hIv[1] > vIv[0]) hi = Math.min(hi, vIv[0]);
                });
                const full = _iv(H, d);
                if (!cuts.length && lo === full[0] && hi === full[1]) return;
                cuts.sort(function(a, b) { return a[0] - b[0]; });
                const spans = [];
                let from = lo;
                cuts.forEach(function(c) {
                    if (c[0] - from > 30) spans.push([from, Math.min(c[0], hi)]);
                    from = Math.max(from, c[1]);
                });
                if (hi - from > 30) spans.push([from, hi]);
                if (!spans.length) return;
                H.notes.push(spans.length > 1 ? 'פוצל לפי היחידות (לוח אחד בהדמיה)' : 'קוצר בין הדפנות (חפיפה בהדמיה)');
                for (let k = spans.length - 1; k >= 0; k--) {
                    const q = k === 0 ? H : _clonePanel(H);
                    _setIv(q, d, spans[k][0], spans[k][1]);
                    if (k > 0) extra.push(q);
                }
                model.sceneBoards += spans.length - 1;
            });
        });
        return list.concat(extra);
    }

    function _rules(model, cfg) {
        const UP = V3(0, 1, 0);
        const tMain = _mainThickness(model.panels);
        model.tMain = tMain;
        let out = [];

        model.panels.forEach(function(p) {
            const T = _thick(p);
            // Two neighbouring unit sides drawn as one double-thickness wall
            if (p.role.code === 'DIVIDER' && !p.poly && Math.abs(T - 2 * tMain) < 0.6) {
                [-1, 1].forEach(function(s) {
                    const q = _clonePanel(p);
                    q.half[q.ti] = tMain / 2;
                    q.c.addScaledVector(_normal(p), s * tMain / 2);
                    q.role = { code: 'UNIT_SIDE', name: 'דופן יחידה', order: 12 };
                    out.push(q);
                });
                model.sceneBoards++;
                return;
            }
            // Solid plinth block: only its front (and rear) strip is a real board
            if (/^plinth_c/.test(p.suffix) && p.horizontal && T > 30 && !p.poly) {
                const n = Math.max(0, Math.min(2, Math.round(cfg.plinthStrips)));
                const depth = p.half[2] * 2;
                for (let k = 0; k < n; k++) {
                    const q = _clonePanel(p);
                    q.ti = 2;
                    q.half[2] = tMain / 2;
                    q.c.addScaledVector(p.ax[2], (k === 0 ? 1 : -1) * (depth / 2 - tMain / 2));
                    q.horizontal = false;
                    q.role = { code: 'PLINTH', name: k === 0 ? 'צוקל קדמי' : 'צוקל אחורי', order: 60 + k };
                    q.synthetic = true;
                    q.notes.push('נגזר מבלוק הצוקל שבהדמיה');
                    out.push(q);
                }
                model.sceneBoards += n - 1;
                return;
            }
            if (T > 60) {
                model.skipped.push('גוף ' + _fmt(p.half[0] * 2) + '×' + _fmt(p.half[1] * 2) + '×' + _fmt(p.half[2] * 2) + ' מ"מ (' + (p.suffix || (p.corner ? 'צוקל יחידת פינה' : 'ללא מזהה')) + ') — בלוק מלא ולא לוח, יש לייצר בנפרד');
                model.sceneBoards--;
                return;
            }
            out.push(p);
        });

        out = _resolveOverlaps(model, out);

        // Unnamed horizontal boards: the one the uprights stand on is the floor, the one above them the top
        out.forEach(function(H) {
            if (H.role.code !== 'PANEL_H' || H.poly) return;
            const hUp = _iv(H, UP);
            let stand = 0, hang = 0;
            out.forEach(function(V) {
                if (V === H || V.isFront || _isShell(V) || V.horizontal || V.poly || _thick(V) < 10) return;
                if ([0, 1, 2].some(function(i) { return i !== H.ti && _overlap(_iv(V, H.ax[i]), _iv(H, H.ax[i])) < 5; })) return;
                const vUp = _iv(V, UP);
                if (Math.abs(vUp[0] - hUp[1]) <= 2) stand++;
                if (Math.abs(vUp[1] - hUp[0]) <= 2) hang++;
            });
            if (stand >= 2 && !hang) H.role = { code: 'BOTTOM', name: 'רצפה', order: 21 };
            else if (hang >= 2 && !stand) H.role = { code: 'TOP', name: 'גג', order: 20 };
        });

        // A side wall drawn in segments around a side opening is one board with a cutout in reality
        const segs = {};
        out.forEach(function(p) {
            if (p.role.code !== 'SIDE_L' && p.role.code !== 'SIDE_R') return;
            const k = p.wing + '|' + p.role.code;
            segs[k] = (segs[k] || 0) + 1;
        });
        Object.keys(segs).forEach(function(k) {
            if (segs[k] > 1) model.warnings.push('דופן מפוצלת ל-' + segs[k] + ' קטעים סביב פתח צד (' + _wingLabel(k.split('|')[0]) + ') — לבדוק אם זה לוח אחד עם חיתוך');
        });

        // Back panels: seat in a groove (or leave between the sides) and clear the boards in front of them
        const backs = out.filter(function(p) { return p.role.code === 'BACK' && _thick(p) < 10 && !p.poly && !p.horizontal; });
        const backSet = new Set(backs);
        const carcass = function() { return out.filter(function(p) { return _isCarcass(p) && !backSet.has(p); }); };
        const pieces = [];
        backs.forEach(function(B) {
            const n = _normal(B);
            const hAxis = [0, 1, 2].filter(function(i) { return i !== B.ti; }).find(function(i) { return Math.abs(B.ax[i].dot(UP)) < 0.5; });
            if (hAxis == null) { pieces.push(B); return; }
            const h = B.ax[hAxis];
            const bUp = _iv(B, UP), bH = _iv(B, h), bN = _iv(B, n);
            // Split at the joint boards (קושרת) that cross it: each box gets its own back
            const cuts = carcass().filter(function(S) {
                if (S.role.code !== 'SPLIT' || !S.horizontal) return false;
                const sUp = _iv(S, UP);
                return sUp[0] > bUp[0] + 1 && sUp[1] < bUp[1] - 1 && _overlap(_iv(S, h), bH) > (bH[1] - bH[0]) * 0.5 &&
                    _overlap(_iv(S, n), [bN[0] - 30, bN[1] + 30]) > 0;
            }).map(function(S) { return _iv(S, UP); }).sort(function(a, b) { return a[0] - b[0]; });
            let lo = bUp[0];
            const spans = [];
            cuts.forEach(function(c) {
                if (c[0] - lo > 30) spans.push([lo, c[0]]);
                lo = Math.max(lo, c[1]);
            });
            if (bUp[1] - lo > 30) spans.push([lo, bUp[1]]);
            spans.forEach(function(s, i) {
                const q = (spans.length === 1) ? B : _clonePanel(B);
                if (spans.length > 1) _setIv(q, UP, s[0], s[1]);
                pieces.push(q);
            });
            if (spans.length > 1) model.sceneBoards += spans.length - 1;
        });
        out = out.filter(function(p) { return !backSet.has(p); });
        const body = out.filter(_isCarcass);

        pieces.forEach(function(B) {
            const n = _normal(B);
            const hAxis = [0, 1, 2].filter(function(i) { return i !== B.ti; }).find(function(i) { return Math.abs(B.ax[i].dot(UP)) < 0.5; });
            if (hAxis == null) { out.push(B); return; }
            const h = B.ax[hAxis];
            const backT = _thick(B);
            let vote = 0;
            body.forEach(function(P) { vote += _sgn(P.c.clone().sub(B.c).dot(n)); });
            const inw = n.clone().multiplyScalar(vote < 0 ? -1 : 1);
            const orig = { up: _iv(B, UP), h: _iv(B, h) };
            // Boards whose face meets each edge of the back
            const edges = [
                { dir: UP.clone(), run: h }, { dir: UP.clone().negate(), run: h },
                { dir: h.clone(), run: UP }, { dir: h.clone().negate(), run: UP }
            ];
            edges.forEach(function(E) {
                const edge = _iv(B, E.dir)[1], runIv = _iv(B, E.run);
                E.panels = body.filter(function(P) {
                    return !P.poly && _thick(P) >= 10 && Math.abs(_normal(P).dot(E.dir)) > 0.999 &&
                        Math.abs(_iv(P, E.dir)[0] - edge) <= 1.5 && _overlap(_iv(P, E.run), runIv) > 5 &&
                        _overlap(_iv(P, inw), _iv(B, inw)) > 0;
                });
                let cover = 0;
                E.panels.forEach(function(P) { cover += Math.max(0, _overlap(_iv(P, E.run), runIv)); });
                E.seated = cfg.backMode === 'groove' && cover >= (runIv[1] - runIv[0]) * 0.8;
            });
            let rear = _iv(B, inw)[0];
            edges.forEach(function(E) { E.panels.forEach(function(P) { rear = Math.min(rear, _iv(P, inw)[0]); }); });
            let frontPlane = _iv(B, inw)[1];
            if (cfg.backMode === 'groove' && edges.some(function(E) { return E.seated; })) {
                const g0 = rear + cfg.backSetback;
                frontPlane = g0 + backT;
                const gw = backT + cfg.grooveClearance;
                edges.forEach(function(E, ei) {
                    if (!E.seated) return;
                    const edge = _iv(B, E.dir)[1], runIv = _iv(B, E.run);
                    // The groove runs past the back's corner where the neighbouring edge is seated too
                    const others = edges.filter(function(o) { return Math.abs(o.dir.dot(E.run)) > 0.999; });
                    const extLo = others.find(function(o) { return o.dir.dot(E.run) < 0; });
                    const extHi = others.find(function(o) { return o.dir.dot(E.run) > 0; });
                    const r0 = runIv[0] - (extLo && extLo.seated ? cfg.grooveDepth : 0);
                    const r1 = runIv[1] + (extHi && extHi.seated ? cfg.grooveDepth : 0);
                    E.panels.forEach(function(P) {
                        const pRun = _iv(P, E.run), pIn = _iv(P, inw);
                        const a = Math.max(r0, pRun[0]), b = Math.min(r1, pRun[1]);
                        if (b - a < 5) return;
                        if (g0 - cfg.grooveClearance / 2 < pIn[0] + 2 || g0 + gw > pIn[1] - 2) {
                            model.warnings.push('חריץ גב מחוץ לגבולות הלוח "' + P.role.name + '" — לא נוסף');
                            return;
                        }
                        P.ops.push({
                            type: 'groove', face: _sgn(-E.dir.dot(_normal(P))), width: gw, depth: cfg.grooveDepth,
                            a: _pt(E.dir, edge, E.run, a, inw, g0 - cfg.grooveClearance / 2),
                            b: _pt(E.dir, edge, E.run, b, inw, g0 - cfg.grooveClearance / 2 + gw)
                        });
                    });
                });
                // The back grows into each groove (1 mm short of its bottom) and moves forward to the groove line
                const ins = Math.max(0, cfg.grooveDepth - 1);
                const grow = function(dir) {
                    const E = edges.find(function(o) { return o.dir.dot(dir) > 0.999; });
                    return (E && E.seated) ? ins : 0;
                };
                _setIv(B, UP, orig.up[0] - grow(UP.clone().negate()), orig.up[1] + grow(UP));
                _setIv(B, h, orig.h[0] - grow(h.clone().negate()), orig.h[1] + grow(h));
                _setIv(B, inw, g0, g0 + backT);
            }
            // Shelves and inner boards stop at the back's front face
            body.forEach(function(P) {
                if (_overlap(_iv(P, UP), orig.up) <= 2 || _overlap(_iv(P, h), orig.h) <= 2) return;
                const pIn = _iv(P, inw);
                if (pIn[0] >= frontPlane - 0.05 || pIn[1] <= frontPlane + 10) return;
                if (!_setIv(P, inw, frontPlane, pIn[1])) {
                    P.notes.push('לבדוק מרווח לגב בקצה האחורי');
                }
            });
            out.push(B);
        });

        model.panels = out;
        return model;
    }

    // ---------- machining operations ----------
    function _hingeCount(len) { return len <= 900 ? 2 : (len <= 1600 ? 3 : (len <= 2000 ? 4 : 5)); }
    function _spread(lo, hi, n, edge) {
        const e = Math.min(edge, (hi - lo) / 4);
        const out = [];
        for (let i = 0; i < n; i++) out.push(lo + e + (hi - lo - 2 * e) * (n === 1 ? 0.5 : i / (n - 1)));
        return out;
    }

    function _ops(model, cfg) {
        const UP = V3(0, 1, 0);
        const body = model.panels.filter(_isCarcass);
        const supports = body.filter(function(p) { return !p.horizontal && !p.poly && _thick(p) >= 12 && !p.synthetic; });

        // --- shelf-pin holes ---
        const rows = [];
        model.panels.forEach(function(shelf) {
            if (shelf.role.code !== 'SHELF' || !shelf.horizontal) return;
            if (shelf.poly) { shelf.notes.push('מדף מעוצב — חורי פינים בעיבוד ידני'); return; }
            const sUp = _iv(shelf, UP);
            const yPin = sUp[0] - cfg.pinDia / 2;
            const find = function(dir) {
                const e = V3(0, 0, 0).crossVectors(dir, UP).normalize();
                const end = _iv(shelf, dir)[1], sE = _iv(shelf, e);
                return supports.filter(function(P) {
                    if (P === shelf || Math.abs(_normal(P).dot(dir)) < 0.999) return false;
                    const pUp = _iv(P, UP);
                    return Math.abs(_iv(P, dir)[0] - end) <= 2 && _overlap(_iv(P, e), sE) >= 20 &&
                        yPin > pUp[0] + 5 && yPin < pUp[1] - 5;
                });
            };
            const axes = [0, 1, 2].filter(function(i) { return i !== shelf.ti; }).map(function(i) {
                const sides = [1, -1].map(function(s) {
                    const dir = shelf.ax[i].clone().multiplyScalar(s);
                    return { dir: dir, panels: find(dir) };
                });
                return { i: i, sides: sides, score: sides.filter(function(s) { return s.panels.length; }).length };
            });
            axes.sort(function(a, b) { return (b.score - a.score) || (a.i - b.i); });
            const pick = axes[0];
            if (!pick.score) {
                shelf.notes.push('לא נמצאה דופן נושאת — ללא חורי פינים');
                model.warnings.push('מדף ' + _fmt(shelf.half[0] * 2) + '×' + _fmt(shelf.half[2] * 2) + ' ללא דופן נושאת — לא נוספו חורי פינים');
                return;
            }
            if (!cfg.shelfPins) return;
            pick.sides.forEach(function(side) {
                if (!side.panels.length) return;
                const dir = side.dir;
                const e = V3(0, 0, 0).crossVectors(dir, UP).normalize();
                const sE = _iv(shelf, e), len = sE[1] - sE[0];
                const inset = len >= 2 * cfg.pinInset + 40 ? cfg.pinInset : len / 4;
                const face = _iv(shelf, dir)[1];
                let placed = 0;
                [sE[0] + inset, sE[1] - inset].forEach(function(ePos) {
                    const P = side.panels.find(function(q) { const qe = _iv(q, e); return ePos > qe[0] + 8 && ePos < qe[1] - 8; });
                    if (!P) return;
                    const pFace = _sgn(-dir.dot(_normal(P)));
                    P.ops.push({ type: 'drill', d: cfg.pinDia, depth: cfg.pinDepth, face: pFace, tag: 'pin', p: _pt(dir, _iv(P, dir)[0], e, ePos, UP, yPin) });
                    placed++;
                    if (cfg.pinRows) rows.push({ P: P, face: pFace, dir: dir, e: e, ePos: ePos, y: yPin });
                });
                if (placed < 2) model.warnings.push('מדף ליד "' + side.panels[0].role.name + '" — נוספו רק ' + placed + ' חורי פינים מתוך 2');
            });
        });
        // Full 32 mm rows through each pin position, up to the fixed boards above and below
        rows.forEach(function(R) {
            const P = R.P, pUp = _iv(P, UP), faceCoord = _iv(P, R.dir)[0];
            let lo = pUp[0] + 60, hi = pUp[1] - 60;
            body.forEach(function(H) {
                if (!H.horizontal || H.role.code === 'SHELF' || _thick(H) < 12) return;
                if (Math.abs(_iv(H, R.dir)[1] - faceCoord) > 2) return;
                const hE = _iv(H, R.e);
                if (R.ePos < hE[0] || R.ePos > hE[1]) return;
                const hUp = _iv(H, UP);
                if (hUp[1] <= R.y) lo = Math.max(lo, hUp[1] + 60);
                if (hUp[0] >= R.y) hi = Math.min(hi, hUp[0] - 60);
            });
            R.lo = lo; R.hi = hi; R.faceCoord = faceCoord;
        });
        // One grid per hole line: shelves sharing a line share the grid of the lowest one
        const lines = {};
        rows.forEach(function(R, i) {
            const P = R.P;
            if (P._cncId == null) P._cncId = i;
            const k = [P._cncId, R.face, Math.round(R.ePos), Math.round(R.lo), Math.round(R.hi)].join('|');
            if (!lines[k] || R.y < lines[k].y) lines[k] = R;
        });
        Object.keys(lines).forEach(function(k) {
            const R = lines[k], P = R.P;
            const add = function(y) {
                const pt = _pt(R.dir, R.faceCoord, R.e, R.ePos, UP, y);
                const clash = P.ops.some(function(o) { return o.type === 'drill' && o.face === R.face && o.p.distanceTo(pt) < cfg.pinPitch / 2; });
                if (!clash) P.ops.push({ type: 'drill', d: cfg.pinDia, depth: cfg.pinDepth, face: R.face, tag: 'pin', p: pt });
            };
            for (let y = R.y + cfg.pinPitch; y <= R.hi; y += cfg.pinPitch) add(y);
            for (let y = R.y - cfg.pinPitch; y >= R.lo; y -= cfg.pinPitch) add(y);
        });
        // Loose shelves get side clearance against the boards that carry them
        if (cfg.shelfSideGap > 0) {
            model.panels.forEach(function(shelf) {
                if (shelf.role.code !== 'SHELF' || !shelf.horizontal || shelf.poly) return;
                [0, 1, 2].filter(function(i) { return i !== shelf.ti; }).forEach(function(i) {
                    [1, -1].forEach(function(s) {
                        const dir = shelf.ax[i].clone().multiplyScalar(s);
                        const iv = _iv(shelf, dir);
                        const touches = supports.some(function(P) {
                            return P !== shelf && Math.abs(_normal(P).dot(dir)) > 0.999 && Math.abs(_iv(P, dir)[0] - iv[1]) <= 2 &&
                                _overlap(_iv(P, UP), _iv(shelf, UP)) > 0 &&
                                _overlap(_iv(P, V3(0, 0, 0).crossVectors(dir, UP).normalize()), _iv(shelf, V3(0, 0, 0).crossVectors(dir, UP).normalize())) >= 20;
                        });
                        if (touches) _setIv(shelf, dir, iv[0], iv[1] - cfg.shelfSideGap);
                    });
                });
            });
        }

        // --- hinge cups ---
        model.panels.forEach(function(door) {
            if (door.role.code !== 'DOOR') return;
            const styled = door.framed || (door.style && door.style !== 'solid');
            if (styled) { door.notes.push('דלת מסגרת / זכוכית — מתאר בלבד, עיבוד ידני'); return; }
            if (!door.hinge) { door.notes.push('ללא קידוח צירים (דלת הזזה או צד ציר לא ידוע) — עיבוד ידני'); return; }
            if (!cfg.hinges) return;
            const f = door.front;
            const r = V3(0, 0, 0).crossVectors(UP, f).normalize();   // viewer's right when facing the door
            const ivUp = _iv(door, UP), ivR = _iv(door, r);
            const backFace = _iv(door, f)[0];
            const face = _sgn(-f.dot(_normal(door)));
            const drill = function(x, y) {
                door.ops.push({ type: 'drill', d: cfg.cupDia, depth: cfg.cupDepth, face: face, tag: 'cup', p: _pt(r, x, UP, y, f, backFace) });
            };
            if (door.hinge === 'top') {
                _spread(ivR[0], ivR[1], _hingeCount(ivR[1] - ivR[0]), cfg.hingeEdge).forEach(function(x) { drill(x, ivUp[1] - cfg.cupCenter); });
            } else {
                const x = door.hinge === 'left' ? ivR[0] + cfg.cupCenter : ivR[1] - cfg.cupCenter;
                _spread(ivUp[0], ivUp[1], _hingeCount(ivUp[1] - ivUp[0]), cfg.hingeEdge).forEach(function(y) { drill(x, y); });
            }
            if (door.bifold) door.notes.push('כנף בי-פולד: הצירים מחברים אותה לכנף השנייה — לבדוק סוג ציר');
            if (_thick(door) < cfg.cupDepth + 2) model.warnings.push('דלת בעובי ' + _fmt(_thick(door)) + ' מ"מ דקה מדי לכוס ציר בעומק ' + cfg.cupDepth);
        });

        // --- carcass connectors: confirmat / minifix / dowels against fixed horizontals + stretcher shelves ---
        const FIXED_H = { TOP: 1, BOTTOM: 1, DESK: 1, SPLIT: 1 };
        const VERT = { SIDE_L: 1, SIDE_R: 1, DIVIDER: 1, UNIT_SIDE: 1, PARTITION: 1 };
        const _isConnectorHorizontal = function(H) {
            if (!H || !H.horizontal || H.poly || H.corner) return false;
            if (FIXED_H[H.role.code]) return true;
            return H.role.code === 'SHELF' && !!H.cncStretcher;
        };
        const verts = body.filter(function(p) {
            return VERT[p.role.code] && !p.horizontal && !p.poly && !p.corner && !p.synthetic && _thick(p) >= 12;
        });
        const connType = String(cfg.connectorType || 'confirmat');
        const wantConf = cfg.carcassConnectors && (connType === 'confirmat' || connType === 'confirmat+dowels');
        const wantMini = cfg.carcassConnectors && connType === 'minifix';
        const wantDowel = cfg.carcassConnectors && (connType === 'dowels' || connType === 'confirmat+dowels' || connType === 'minifix');
        if (cfg.carcassConnectors && (wantConf || wantMini || wantDowel)) {
            // Warn when a column has shelves but no stretcher (minifix cams live on stretchers)
            if (wantMini && typeof state !== 'undefined' && Array.isArray(state.columns)) {
                state.columns.forEach(function(col, ci) {
                    if (!col || !Array.isArray(col.shelvesY) || !col.shelvesY.length) return;
                    if (typeof window._syncStretcherShelfIdxs === 'function') window._syncStretcherShelfIdxs(col);
                    if (!col.stretcherShelfIdxs || !col.stretcherShelfIdxs.length) {
                        model.warnings.push('עמודה ' + (ci + 1) + ': אין מדף מסומן כקושרת — סמן לפחות מדף אחד בעורך');
                    }
                });
            }
            model.panels.forEach(function(H) {
                if (!_isConnectorHorizontal(H)) return;
                const sUp = _iv(H, UP);
                const y = (sUp[0] + sUp[1]) / 2;
                const find = function(dir) {
                    const e = V3(0, 0, 0).crossVectors(dir, UP).normalize();
                    const end = _iv(H, dir)[1], hE = _iv(H, e);
                    return verts.filter(function(P) {
                        if (P === H || Math.abs(_normal(P).dot(dir)) < 0.999) return false;
                        return Math.abs(_iv(P, dir)[0] - end) <= 2 && _overlap(_iv(P, e), hE) >= 20 &&
                            y > _iv(P, UP)[0] + 2 && y < _iv(P, UP)[1] - 2;
                    });
                };
                const axes = [0, 1, 2].filter(function(i) { return i !== H.ti; }).map(function(i) {
                    const sides = [1, -1].map(function(s) {
                        const dir = H.ax[i].clone().multiplyScalar(s);
                        return { dir: dir, panels: find(dir) };
                    });
                    return { i: i, sides: sides, score: sides.filter(function(s) { return s.panels.length; }).length };
                });
                axes.sort(function(a, b) { return (b.score - a.score) || (a.i - b.i); });
                const pick = axes[0];
                if (!pick || !pick.score) return;
                const depthI = [0, 1, 2].filter(function(i) { return i !== H.ti && i !== pick.i; })[0];
                const depth = H.ax[depthI];
                const dIv = _iv(H, depth), len = dIv[1] - dIv[0];
                if (len < 40) return;
                const inset = len >= 2 * cfg.confEdgeInset + 40 ? cfg.confEdgeInset : len / 4;
                const n = cfg.confCount > 0 ? Math.max(1, Math.round(cfg.confCount)) : (len > 500 ? 3 : 2);
                const pos = [];
                for (let i = 0; i < n; i++) pos.push(dIv[0] + inset + (n === 1 ? 0 : (len - 2 * inset) * i / (n - 1)));
                let any = false;
                // Minifix cams sit in the underside of the horizontal (stretcher / top / bottom)
                const hCamFace = -1;
                const camEndInset = Math.max((cfg.minifixCamDia || 15) / 2 + 4, 10);
                pick.sides.forEach(function(side) {
                    side.panels.forEach(function(P) {
                        const pFace = _sgn(-side.dir.dot(_normal(P)));
                        const faceCoord = _iv(P, side.dir)[0];
                        const hEnd = _iv(H, side.dir)[1];
                        const hCamAlong = hEnd - camEndInset;
                        pos.forEach(function(dPos) {
                            const pe = _iv(P, depth);
                            if (dPos < pe[0] + 8 || dPos > pe[1] - 8) return;
                            if (wantMini) {
                                const hFaceY = _iv(H, UP)[0]; // underside plane of horizontal
                                const ptH = _pt(side.dir, hCamAlong, depth, dPos, UP, hFaceY);
                                const pushOnH = function(dia, depthMm, tag, pt) {
                                    const depthFit = _r1(Math.min(depthMm, _thick(H) - 2));
                                    if (depthFit < 5) return;
                                    const clash = H.ops.some(function(o) {
                                        return o.type === 'drill' && o.face === hCamFace && o.p.distanceTo(pt) < (o.d + dia) / 2 + 2;
                                    });
                                    if (clash) return;
                                    H.ops.push({ type: 'drill', d: dia, depth: depthFit, face: hCamFace, tag: tag, p: pt.clone ? pt.clone() : pt });
                                    any = true;
                                };
                                pushOnH(cfg.minifixCamDia, cfg.minifixCamDepth, 'minifix_cam', ptH);
                                if (wantDowel) {
                                    const d2 = Math.min(dIv[1] - 10, Math.max(dIv[0] + 10, dPos + 32));
                                    const ptH2 = _pt(side.dir, hCamAlong, depth, d2, UP, hFaceY);
                                    pushOnH(cfg.dowelDia, cfg.dowelDepth, 'dowel', ptH2);
                                }
                                if (P.notes.indexOf('מיניפיקס — קידוח פין בקצה הדופן / ידני') < 0) {
                                    P.notes.push('מיניפיקס — קידוח פין בקצה הדופן / ידני');
                                }
                                return;
                            }
                            // Confirmat / plain dowels: face drills remain on the upright
                            const pt = _pt(side.dir, faceCoord, depth, dPos, UP, y);
                            const pushDrill = function(dia, depthMm, tag) {
                                const depthFit = _r1(Math.min(depthMm, _thick(P) - 2));
                                if (depthFit < 5) return;
                                const clash = P.ops.some(function(o) {
                                    return o.type === 'drill' && o.face === pFace && o.p.distanceTo(pt) < (o.d + dia) / 2 + 2;
                                });
                                if (clash) return;
                                P.ops.push({ type: 'drill', d: dia, depth: depthFit, face: pFace, tag: tag, p: pt.clone ? pt.clone() : pt });
                                any = true;
                            };
                            if (wantConf) pushDrill(cfg.confFaceDia, cfg.confFaceDepth, 'confirmat');
                            if (wantDowel) pushDrill(cfg.dowelDia, cfg.dowelDepth, 'dowel');
                        });
                    });
                });
                if (any) {
                    if (wantConf) H.notes.push('קידוח קצה קונפירמט Ø7 בעיבוד קצה / ידני');
                    if (wantMini) H.notes.push('מיניפיקס — כוסות בפנים התחתונות של קושרת/עליון/תחתון');
                    if (wantDowel && !wantMini) H.notes.push('דיבלים — קידוח קצה תואם בלוח האופקי בעיבוד קצה / ידני');
                }
            });
        }

        // --- joins between adjacent units in a shared-space group (face-to-face side panels) ---
        if (cfg.exportScope === 'spaceGroup' && cfg.carcassConnectors) {
            const joinType = String(cfg.connectorType || 'confirmat');
            const joinConf = (joinType === 'confirmat' || joinType === 'confirmat+dowels');
            const joinMini = (joinType === 'minifix');
            const joinDowel = (joinType === 'dowels' || joinType === 'confirmat+dowels' || joinType === 'minifix');
            const JOIN_VERT = { SIDE_L: 1, SIDE_R: 1, DIVIDER: 1, UNIT_SIDE: 1, PARTITION: 1, PANEL_V: 1, DESK_LEG: 1, END_PANEL: 1, CORNER_V: 1 };
            const sides = body.filter(function(p) {
                return JOIN_VERT[p.role.code] && !p.horizontal && !p.poly && !p.corner && !p.synthetic
                    && _thick(p) >= 12 && p.unitKey;
            });
            const maxGap = Math.max(5, Number(cfg.spaceJoinGapMm) || 25);
            const joinPairs = [];
            const seenPair = {};
            for (let i = 0; i < sides.length; i++) {
                for (let j = i + 1; j < sides.length; j++) {
                    const A = sides[i], B = sides[j];
                    if (!A.unitKey || !B.unitKey || A.unitKey === B.unitKey) continue;
                    const nA = _normal(A).clone(), nB = _normal(B).clone();
                    if (Math.abs(nA.dot(nB)) < 0.92) continue; // thickness axes must be parallel
                    // Axis sign is arbitrary in the scene; point each normal toward the other board.
                    if (nA.dot(B.c.clone().sub(A.c)) < 0) nA.negate();
                    if (nB.dot(A.c.clone().sub(B.c)) < 0) nB.negate();
                    if (nA.dot(nB) > -0.92) continue; // must face opposite ways
                    const midA = A.c.clone().addScaledVector(nA, A.half[A.ti]);
                    const midB = B.c.clone().addScaledVector(nB, B.half[B.ti]);
                    // Face-center distance includes the boards' height offset; the join gap is only the plane separation.
                    const sep = Math.abs(midB.clone().sub(midA).dot(nA));
                    if (sep > maxGap) continue;
                    const upOv = _overlap(_iv(A, UP), _iv(B, UP));
                    if (upOv < 80) continue;
                    const depthDir = V3(0, 0, 0).crossVectors(nA, UP).normalize();
                    if (depthDir.lengthSq() < 0.5) continue;
                    const depthOv = _overlap(_iv(A, depthDir), _iv(B, depthDir));
                    if (depthOv < 60) continue;
                    const pk = [A.unitKey, B.unitKey].sort().join('|') + ':' +
                        Math.round(midA.x) + ',' + Math.round(midA.z);
                    if (seenPair[pk]) continue;
                    seenPair[pk] = true;
                    joinPairs.push({ A: A, B: B, nA: nA, nB: nB, depthDir: depthDir });
                }
            }
            let joinDrills = 0;
            joinPairs.forEach(function(jp) {
                const A = jp.A, B = jp.B;
                const upA = _iv(A, UP), upB = _iv(B, UP);
                const y0 = Math.max(upA[0], upB[0]) + 40;
                const y1 = Math.min(upA[1], upB[1]) - 40;
                if (y1 - y0 < 60) return;
                const dA = _iv(A, jp.depthDir), dB = _iv(B, jp.depthDir);
                const inset = Math.max(cfg.confEdgeInset || 50, 30);
                const d0 = Math.max(dA[0], dB[0]) + inset;
                const d1 = Math.min(dA[1], dB[1]) - inset;
                if (d1 - d0 < 40) return;
                const nH = Math.max(2, Math.min(4, Math.round((y1 - y0) / 350) + 2));
                const nD = (cfg.confCount > 0) ? Math.max(1, Math.round(cfg.confCount))
                    : ((d1 - d0) > 500 ? 3 : 2);
                const ys = _spread(y0, y1, nH, 0);
                const ds = [];
                for (let di = 0; di < nD; di++) {
                    ds.push(d0 + (nD === 1 ? 0 : (d1 - d0) * di / (nD - 1)));
                }
                const drillFace = function(P, nOut, y, dPos) {
                    const pFace = _sgn(nOut.dot(_normal(P)));
                    const faceCoord = _iv(P, nOut)[pFace > 0 ? 1 : 0];
                    const pt = _pt(nOut, faceCoord, jp.depthDir, dPos, UP, y);
                    const dia = joinMini ? cfg.minifixPinDia : (joinConf ? cfg.confFaceDia : cfg.dowelDia);
                    const depthMm = joinMini ? cfg.minifixPinDepth : (joinConf ? cfg.confFaceDepth : cfg.dowelDepth);
                    const tag = joinMini ? 'minifix_pin' : (joinConf ? 'confirmat' : 'dowel');
                    const depthFit = _r1(Math.min(depthMm, _thick(P) - 2));
                    if (depthFit < 5) return;
                    const clash = P.ops.some(function(o) {
                        return o.type === 'drill' && o.face === pFace && o.p.distanceTo(pt) < (o.d + dia) / 2 + 2;
                    });
                    if (clash) return;
                    P.ops.push({
                        type: 'drill', d: dia, depth: depthFit, face: pFace, tag: tag,
                        p: pt.clone ? pt.clone() : pt
                    });
                    joinDrills++;
                };
                const drillsBefore = joinDrills;
                ys.forEach(function(y) {
                    ds.forEach(function(dPos) {
                        drillFace(A, jp.nA, y, dPos);
                        drillFace(B, jp.nB, y, dPos);
                    });
                });
                const screws = Math.round((joinDrills - drillsBefore) / 2);
                const noteA = 'חיבור התקנה באתר: ' + (B.unitName || B.unitKey) +
                    (B.role && B.role.name ? (' — ' + B.role.name) : '') +
                    (screws ? (' · ' + screws + ' ברגים') : '');
                const noteB = 'חיבור התקנה באתר: ' + (A.unitName || A.unitKey) +
                    (A.role && A.role.name ? (' — ' + A.role.name) : '') +
                    (screws ? (' · ' + screws + ' ברגים') : '');
                if (A.notes.indexOf(noteA) < 0) A.notes.push(noteA);
                if (B.notes.indexOf(noteB) < 0) B.notes.push(noteB);
                A.spaceJoins = A.spaceJoins || [];
                B.spaceJoins = B.spaceJoins || [];
                A.spaceJoins.push({
                    partnerUnit: B.unitName || B.unitKey,
                    partnerRole: (B.role && B.role.name) || '',
                    screws: screws
                });
                B.spaceJoins.push({
                    partnerUnit: A.unitName || A.unitKey,
                    partnerRole: (A.role && A.role.name) || '',
                    screws: screws
                });
                if (!model.spaceJoins) model.spaceJoins = [];
                model.spaceJoins.push({
                    aUnit: A.unitName || A.unitKey,
                    aRole: (A.role && A.role.name) || '',
                    aKey: A.unitKey,
                    aCenter: [A.c.x, A.c.y, A.c.z],
                    bUnit: B.unitName || B.unitKey,
                    bRole: (B.role && B.role.name) || '',
                    bKey: B.unitKey,
                    bCenter: [B.c.x, B.c.y, B.c.z],
                    screws: screws
                });
            });
            if (joinPairs.length) {
                model.warnings.push(
                    'חיבורי קבוצת מרחב: ' + joinPairs.length + ' ממשקים צמודים · ' +
                    joinDrills + ' קידוחי חיבור בין יחידות'
                );
            } else if (model.spaceGroup && sides.length >= 2) {
                model.warnings.push('בקבוצת המרחב לא זוהו דפנות צמודות (מרווח > ' + maxGap +
                    ' מ״מ) — לא נוספו קידוחי חיבור בין יחידות');
            }
        }

        // --- runner holes beside drawer fronts (manufacturer profile from cnc-runner-systems.js) ---
        if (cfg.runnerHoles) {
            const baseSys = (typeof window._cncGetRunnerSystem === 'function')
                ? window._cncGetRunnerSystem(cfg.runnerSystem)
                : { id: 'generic_side', pitch: 0, yFromBottom: null, brand: 'כללי', series: 'גנרי' };
            // Catalog pattern + optional manual overrides from settings
            const runnerSys = Object.assign({}, baseSys, {
                holeDia: cfg.runnerHoleDia,
                holeDepth: cfg.runnerHoleDepth,
                frontInset: cfg.runnerInsetFront,
                rearInset: cfg.runnerInsetRear
            });
            const holeDia = runnerSys.holeDia;
            const holeDepth = runnerSys.holeDepth;
            const fronts = model.panels.filter(function(p) { return p.role && p.role.code === 'DRAWER_FRONT'; });
            fronts.forEach(function(front) {
                const f = front.front;
                const r = V3(0, 0, 0).crossVectors(UP, f).normalize();
                const ivUp = _iv(front, UP), ivF = _iv(front, f);
                const depthMm = ivF[1] - ivF[0];
                const zsFromFront = (typeof window._cncRunnerHoleZsFromFront === 'function')
                    ? window._cncRunnerHoleZsFromFront(runnerSys, depthMm)
                    : [cfg.runnerInsetFront, depthMm - cfg.runnerInsetRear];
                // Y: manufacturer from-bottom, else mid drawer
                const midY = (ivUp[0] + ivUp[1]) / 2;
                const holeY = (runnerSys.yFromBottom != null && isFinite(runnerSys.yFromBottom))
                    ? (ivUp[0] + runnerSys.yFromBottom)
                    : midY;
                const sides = verts.filter(function(P) {
                    if (Math.abs(_normal(P).dot(r)) < 0.999) return false;
                    return _overlap(_iv(P, UP), ivUp) > 30 && _overlap(_iv(P, f), ivF) > 40;
                });
                model.panels.forEach(function(P) {
                    if (P.role && P.role.code === 'SPACER' && sides.indexOf(P) < 0) {
                        if (_overlap(_iv(P, UP), ivUp) > 20) sides.push(P);
                    }
                });
                sides.forEach(function(P) {
                    const faceAxis = Math.abs(_normal(P).dot(r)) > 0.9 ? r : _normal(P);
                    const faceSign = _sgn(-faceAxis.dot(_normal(P)));
                    const faceC = _iv(P, faceAxis)[0];
                    const frontEdge = _iv(P, f)[1];
                    const rearEdge = _iv(P, f)[0];
                    const depthFit = _r1(Math.min(holeDepth, _thick(P) - 2));
                    if (depthFit < 3) return;
                    const yUse = Math.max(_iv(P, UP)[0] + 8, Math.min(_iv(P, UP)[1] - 8, holeY));
                    zsFromFront.forEach(function(zFromFront) {
                        const z = frontEdge - zFromFront;
                        if (z < rearEdge + 6 || z > frontEdge - 6) return;
                        const pt = _pt(faceAxis, faceC, f, z, UP, yUse);
                        const clash = P.ops.some(function(o) {
                            return o.type === 'drill' && o.p.distanceTo(pt) < (o.d + holeDia) / 2 + 2;
                        });
                        if (!clash) {
                            P.ops.push({
                                type: 'drill', d: holeDia, depth: depthFit,
                                face: faceSign, tag: 'runner:' + (runnerSys.id || 'generic'), p: pt
                            });
                        }
                    });
                    if (runnerSys.notes) {
                        const note = 'מסילה: ' + (runnerSys.brand || '') + ' ' + (runnerSys.series || '');
                        if (P.notes.indexOf(note) < 0) P.notes.push(note);
                    }
                });
            });
        }

        // Extras hook (nesting prep etc. — machining additions)
        const hooks = window._cncExtrasHooks;
        if (hooks && hooks.afterOps) {
            hooks.afterOps.forEach(function(fn) {
                try { fn(model, cfg); } catch (e) { console.warn('[cnc extras afterOps]', e); }
            });
        }

        // --- hinge mounting-plate holes (aligned to the cups already on the door) ---
        if (cfg.hingePlates && cfg.hinges) {
            const halfP = cfg.platePitch / 2;
            model.panels.forEach(function(door) {
                if (door.role.code !== 'DOOR') return;
                const cups = door.ops.filter(function(o) { return o.type === 'drill' && o.tag === 'cup'; });
                if (!cups.length || !door.hinge) return;
                const f = door.front;
                const r = V3(0, 0, 0).crossVectors(UP, f).normalize();
                const ivUp = _iv(door, UP), ivR = _iv(door, r);

                if (door.hinge === 'top') {
                    const tops = body.filter(function(p) {
                        return p.role.code === 'TOP' && p.horizontal && !p.poly && !p.corner &&
                            _overlap(_iv(p, r), ivR) > 40 && Math.abs(_iv(p, UP)[0] - ivUp[1]) <= 30;
                    });
                    const TOP = tops[0];
                    if (!TOP) {
                        model.warnings.push('קלפה בלי גג תומך — לא נוספו חורי פלטת ציר');
                        return;
                    }
                    const pFace = _sgn(-UP.dot(_normal(TOP)));
                    const faceCoord = _iv(TOP, UP)[0];
                    const frontEdge = _iv(TOP, f)[1];
                    const plateZ = frontEdge - cfg.plateFront;
                    const depthFit = _r1(Math.min(cfg.plateDepth, _thick(TOP) - 2));
                    if (depthFit < 5 || plateZ < _iv(TOP, f)[0] + 8 || plateZ > frontEdge - 8) {
                        model.warnings.push('פלטת ציר לקלפה מחוץ לגבולות הגג — לא נוספה');
                        return;
                    }
                    cups.forEach(function(cup) {
                        const x = cup.p.dot(r);
                        [-halfP, halfP].forEach(function(dx) {
                            const xx = x + dx;
                            if (xx < _iv(TOP, r)[0] + 8 || xx > _iv(TOP, r)[1] - 8) return;
                            const pt = _pt(r, xx, f, plateZ, UP, faceCoord);
                            const clash = TOP.ops.some(function(o) {
                                return o.type === 'drill' && o.face === pFace && o.p.distanceTo(pt) < (o.d + cfg.plateDia) / 2 + 2;
                            });
                            if (!clash) TOP.ops.push({ type: 'drill', d: cfg.plateDia, depth: depthFit, face: pFace, tag: 'plate', p: pt });
                        });
                    });
                    return;
                }

                const hingeOut = door.hinge === 'left' ? r.clone().negate() : r.clone();
                const edge = door.hinge === 'left' ? ivR[0] : ivR[1];
                const doorR = door.c.dot(r);
                const sides = verts.filter(function(P) {
                    if (Math.abs(_normal(P).dot(r)) < 0.999) return false;
                    // Wall must sit on the hinge side of the door and near the hinge edge (same axis as `edge`)
                    if (door.hinge === 'left' ? P.c.dot(r) > doorR : P.c.dot(r) < doorR) return false;
                    const pR = _iv(P, r);
                    return Math.min(Math.abs(pR[0] - edge), Math.abs(pR[1] - edge)) <= 40 &&
                        _overlap(_iv(P, UP), ivUp) > 50;
                });
                if (!sides.length) {
                    model.warnings.push('דלת ' + door.hinge + ' בלי דופן תומכת — לא נוספו חורי פלטת ציר');
                    return;
                }
                const P = sides.sort(function(a, b) {
                    const da = Math.min(Math.abs(_iv(a, r)[0] - edge), Math.abs(_iv(a, r)[1] - edge));
                    const db = Math.min(Math.abs(_iv(b, r)[0] - edge), Math.abs(_iv(b, r)[1] - edge));
                    return da - db;
                })[0];
                const pFace = _sgn(-hingeOut.dot(_normal(P)));
                const faceCoord = _iv(P, hingeOut)[0];
                const frontEdge = _iv(P, f)[1];
                const plateZ = frontEdge - cfg.plateFront;
                const depthFit = _r1(Math.min(cfg.plateDepth, _thick(P) - 2));
                if (depthFit < 5 || plateZ < _iv(P, f)[0] + 8 || plateZ > frontEdge - 8) {
                    model.warnings.push('פלטת ציר מחוץ לגבולות הדופן — לא נוספה');
                    return;
                }
                cups.forEach(function(cup) {
                    const y = cup.p.dot(UP);
                    [-halfP, halfP].forEach(function(dy) {
                        const yy = y + dy;
                        if (yy < _iv(P, UP)[0] + 8 || yy > _iv(P, UP)[1] - 8) return;
                        const pt = _pt(hingeOut, faceCoord, f, plateZ, UP, yy);
                        const clash = P.ops.some(function(o) {
                            return o.type === 'drill' && o.face === pFace && o.p.distanceTo(pt) < (o.d + cfg.plateDia) / 2 + 2;
                        });
                        if (!clash) P.ops.push({ type: 'drill', d: cfg.plateDia, depth: depthFit, face: pFace, tag: 'plate', p: pt });
                    });
                });
            });
        }

        // Corner-unit carcass boards are exported as outlines only
        const cornerBoards = model.panels.filter(function(p) {
            return p.corner && !p.isFront && !p.ops.length && p.role.code !== 'DRAWER_FRONT' && p.role.code !== 'DOOR';
        });
        cornerBoards.forEach(function(p) { p.notes.push('יחידת פינה — מתאר בלבד, קידוחים וחריצים בעיבוד ידני'); });
        if (cornerBoards.length) model.warnings.push(cornerBoards.length + ' לוחות של יחידת הפינה יוצאו כמתאר בלבד (ללא חורי מדף וחריץ גב)');
        return model;
    }

    // ---------- designed fronts (front-design.js) ----------
    function _frontDesignActive(p) {
        const FD = window.FrontDesign;
        if (!FD || !p.isFront || !p.frontDesign || p.poly) return false;
        if (p.role.code !== 'DOOR' && p.role.code !== 'DRAWER_FRONT') return false;
        try { return !!FD.isActive(p.frontDesign); } catch (e) { return false; }
    }
    /** Pull edge seen from outside: engine value, else opposite the hinge. */
    function _frontOpenSide(p) {
        const s = p.frontOpenSide;
        if (s === 'left' || s === 'right' || s === 'top' || s === 'bottom') return s;
        if (p.hinge === 'left') return 'right';
        if (p.hinge === 'right') return 'left';
        if (p.hinge === 'top') return 'bottom';
        return p.role.code === 'DRAWER_FRONT' ? 'top' : 'right';
    }
    /**
     * Routing of a designed front as 3D ops on its OUTER face. The front's 2D plane (seen from outside:
     * +x = viewer's right, +y = up, origin bottom-left) is laid on the board's final cut size, so the
     * flat-record mapping (and the face-B flip) place it on the real board without mirroring.
     */
    function _frontDesignOps(p, dryRun) {
        const FD = window.FrontDesign, UP = V3(0, 1, 0), f = p.front;
        const r = V3(0, 0, 0).crossVectors(UP, f).normalize();
        const ivR = _iv(p, r), ivUp = _iv(p, UP), outer = _iv(p, f)[1];
        const face = _sgn(f.dot(_normal(p)));
        const w = ivR[1] - ivR[0], h = ivUp[1] - ivUp[0];
        let o;
        try { o = FD.ops(p.frontDesign, w, h, { openSide: _frontOpenSide(p), tile: p.frontTile || undefined }); } catch (e) { console.warn('[cnc frontDesign]', e); return 0; }
        const at = function(q) { return _pt(r, ivR[0] + q[0], UP, ivUp[0] + q[1], f, outer); };
        let n = 0;
        (o.grooves || []).forEach(function(g) {
            if (!g || !g.pts || g.pts.length < 2) return;
            if (!dryRun) p.ops.push({ type: 'path', face: face, pts: g.pts.map(at), closed: !!g.closed, width: g.width, depth: g.depth, tag: g.tag || 'front', profile: g.profile, top: g.top });
            n++;
        });
        (o.pockets || []).forEach(function(k) {
            if (!k || !k.pts || k.pts.length < 3) return;
            if (!dryRun) p.ops.push({ type: 'pocket', face: face, pts: k.pts.map(at), depth: k.depth, tag: k.tag || 'handle' });
            n++;
        });
        return n;
    }
    /** Pockets of an integral pull (tag handle_*) vs. pattern pockets (e.g. the lowered field of capsule_beaded). */
    function _isHandlePocket(k) { return !k.tag || /^handle/.test(k.tag); }

    /** Bounding-box corner of a point list (sort key). */
    function _loopMin(pts) {
        let x = Infinity, y = Infinity;
        pts.forEach(function(q) { x = Math.min(x, q[0]); y = Math.min(y, q[1]); });
        return [x, y];
    }
    /** Record grooves: straight rectangle {x0,y0,x1,y1} or tool-centreline path {pts, closed}. */
    function _grooveStart(g) { return g.pts ? _loopMin(g.pts) : [g.x0, g.y0]; }

    // ---------- sheet type (substrate) ----------
    function _sheetTypeLabel(t) {
        if (window.PricingCore && typeof window.PricingCore.sheetTypeLabel === 'function') return window.PricingCore.sheetTypeLabel(t);
        return t === 'mdf' ? 'MDF' : (t === 'sandwich' ? "סנדביץ'" : 'מלמין');
    }
    /**
     * Only the two-substrate body material needs a per-board sheet type: שלייפלאק = sandwich carcass with
     * painted MDF fronts and outer shell. Other materials keep null (stock grouped by colour as before).
     */
    function _sheetTypeOf(p) {
        if (typeof state === 'undefined' || !state) return null;
        const ws = state.wings || {};
        const w = ws[p.wing] || ws.center || state;
        const bm = (w && w.boardMaterial) || state.boardMaterial;
        if (bm !== 'schleiflack') return null;
        return (p.isFront || _isShell(p) || p.role.code === 'DOOR' || p.role.code === 'DRAWER_FRONT') ? 'mdf' : 'sandwich';
    }

    // ---------- shared-space placement (room mm: X from left wall, Y from floor, Z from back wall) ----------
    function _ensureRoomForCnc() {
        const rg = window._roomGroup;
        if (!rg || typeof _buildRoom !== 'function') return false;
        if (rg.children.length) {
            rg.updateMatrixWorld(true);
            return true;
        }
        const prev = window._roomVisible;
        try {
            window._roomVisible = true;
            _buildRoom();
        } catch (e) {
            console.warn('[cnc room]', e);
        } finally {
            window._roomVisible = prev;
            if (!prev) rg.visible = false;
        }
        rg.updateMatrixWorld(true);
        return rg.children.length > 0;
    }
    function _collectMmToRoom(cMm) {
        const v = V3(cMm[0] / MM, cMm[1] / MM, cMm[2] / MM);
        const parent = window.cabinetGroup && window.cabinetGroup.parent;
        if (parent) {
            parent.updateMatrixWorld(true);
            parent.localToWorld(v);
        }
        const rg = window._roomGroup;
        if (rg && rg.children.length) {
            rg.updateMatrixWorld(true);
            rg.worldToLocal(v);
        }
        const rect = (typeof window._getRoomRect === 'function')
            ? window._getRoomRect()
            : { leftX: 0, backZ: 0 };
        return {
            x: Math.round((v.x - (rect.leftX || 0)) * MM),
            y: Math.round(v.y * MM),
            z: Math.round((v.z - (rect.backZ || 0)) * MM)
        };
    }
    function _poseRoomBox(pose) {
        const c = pose.c, ax = pose.ax, half = pose.half;
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
        for (let i = 0; i < 8; i++) {
            const p = [c[0], c[1], c[2]];
            for (let a = 0; a < 3; a++) {
                const s = (i & (1 << a)) ? 1 : -1;
                p[0] += ax[a][0] * half[a] * s;
                p[1] += ax[a][1] * half[a] * s;
                p[2] += ax[a][2] * half[a] * s;
            }
            const r = _collectMmToRoom(p);
            if (r.x < minX) minX = r.x; if (r.x > maxX) maxX = r.x;
            if (r.y < minY) minY = r.y; if (r.y > maxY) maxY = r.y;
            if (r.z < minZ) minZ = r.z; if (r.z > maxZ) maxZ = r.z;
        }
        return { minX: minX, maxX: maxX, minY: minY, maxY: maxY, minZ: minZ, maxZ: maxZ };
    }
    function _attachSpacePlacement(list, model) {
        const roomOk = _ensureRoomForCnc();
        if (!roomOk) {
            model.warnings.push('קואורדינטות המרחב חושבו ממסגרת העריכה — החדר לא נבנה לייצוא');
        }
        const units = {};
        list.forEach(function(r) {
            const pose = r.poses && r.poses[0];
            if (!pose) return;
            r.roomPos = _collectMmToRoom(pose.c);
            r.roomBox = _poseRoomBox(pose);
            const key = r.unitKey || 'Unit';
            if (!units[key]) units[key] = { key: key, name: r.unitName || key, minX: r.roomBox.minX };
            else if (r.roomBox.minX < units[key].minX) units[key].minX = r.roomBox.minX;
        });
        model.spaceUnits = Object.keys(units).map(function(k) { return units[k]; })
            .sort(function(a, b) { return a.minX - b.minX; });
        (model.spaceJoins || []).forEach(function(j) {
            const find = function(unitKey, center) {
                return list.find(function(r) {
                    const c = r.poses && r.poses[0] && r.poses[0].c;
                    if (!c || r.unitKey !== unitKey) return false;
                    const dx = c[0] - center[0], dy = c[1] - center[1], dz = c[2] - center[2];
                    return dx * dx + dy * dy + dz * dz < 4;
                });
            };
            const a = find(j.aKey, j.aCenter);
            const b = find(j.bKey, j.bCenter);
            if (a) j.aId = a.id;
            if (b) j.bId = b.id;
        });
    }

    // ---------- flat 2D records ----------
    function _finalize(model, cfg) {
        const UP = V3(0, 1, 0);
        const recs = [];
        model.panels.forEach(function(p) {
            const n = _normal(p);
            const isBack = p.role.code === 'BACK';
            // Face A = the machined face (doors: the back face; designed fronts: the routed outer face).
            let design = _frontDesignActive(p);
            if (design && (p.framed || (p.style && p.style !== 'solid'))) {
                p.notes.push('חזית מעוצבת לא יוצאה — דלת מסגרת / זכוכית');
                design = false;
            }
            // A pattern that does not fit this size yields no routing: keep the plain front's face A (cups)
            if (design && !_frontDesignOps(p, true)) {
                p.notes.push('חזית מעוצבת: הדוגמה לא נכנסת בחזית בגודל זה — יוצאה כחזית חלקה');
                design = false;
            }
            let faceA = 1;
            if (p.isFront) {
                faceA = _sgn(-p.front.dot(n));
                // Designed front: the routing is cut on the OUTER face and that face is A (the default view).
                // Hinge cups (drilled from the inside) then fall on face B. Decided before the ops are added.
                if (design) faceA = _sgn(p.front.dot(n));
            } else {
                let pos = 0, neg = 0;
                p.ops.forEach(function(o) { if (o.face > 0) pos++; else neg++; });
                if (neg > pos) faceA = -1;
            }
            const N = n.clone().multiplyScalar(faceA);
            const inPlane = [0, 1, 2].filter(function(i) { return i !== p.ti; });
            let U;
            if (p.horizontal) {
                // Grain along the cabinet's width; shaped boards along their long side
                const ui = p.poly ? (p.half[inPlane[0]] >= p.half[inPlane[1]] ? inPlane[0] : inPlane[1]) : (p.ti !== 0 ? 0 : 2);
                U = p.ax[ui].clone();
            } else {
                const vi = Math.abs(p.ax[inPlane[0]].dot(UP)) >= Math.abs(p.ax[inPlane[1]].dot(UP)) ? inPlane[0] : inPlane[1];
                const hi = vi === inPlane[0] ? inPlane[1] : inPlane[0];
                const vLen = p.half[vi] * 2, hLen = p.half[hi] * 2;
                const across = p.role.code === 'DRAWER_FRONT' || p.role.code === 'PLINTH' ||
                    (p.role.code !== 'DOOR' && !isBack && hLen > 2 * vLen && vLen < 300);
                if (across) {
                    const want = V3(0, 0, 0).crossVectors(UP, N);
                    U = p.ax[hi].clone().multiplyScalar(_sgn(p.ax[hi].dot(want)));
                } else {
                    U = p.ax[vi].clone().multiplyScalar(_sgn(p.ax[vi].dot(UP)));
                }
            }
            const V = V3(0, 0, 0).crossVectors(N, U).normalize();

            // Edge roles (in face A terms)
            const edgeOf = function(dir) {
                const du = dir.dot(U), dv = dir.dot(V);
                if (du > 0.9) return 'x1';
                if (du < -0.9) return 'x0';
                if (dv > 0.9) return 'y1';
                if (dv < -0.9) return 'y0';
                return null;
            };
            const frontEdge = (!p.isFront && p.frontKnown && !isBack) ? edgeOf(p.front) : null;
            const topEdge = (!p.horizontal && (p.isFront || isBack)) ? edgeOf(UP) : null;
            const band = { x0: false, x1: false, y0: false, y1: false };
            if (p.role.code === 'DOOR' || p.role.code === 'DRAWER_FRONT') band.x0 = band.x1 = band.y0 = band.y1 = true;
            else if (frontEdge && p.role.code !== 'PLINTH') band[frontEdge] = true;
            if (cfg.edgeBandThickness > 0 && !p.poly) {
                [['x0', U, -1], ['x1', U, 1], ['y0', V, -1], ['y1', V, 1]].forEach(function(e) {
                    if (!band[e[0]]) return;
                    const dir = e[1].clone().multiplyScalar(e[2]);
                    const iv = _iv(p, dir);
                    _setIv(p, dir, iv[0], iv[1] - cfg.edgeBandThickness);
                });
            }
            // Routing is laid on the final cut size, on the outer face (hinge cups stay on the inner one)
            let designLabel = '', fdPose = null;
            if (design && _frontDesignOps(p)) {
                designLabel = window.FrontDesign.label(p.frontDesign) || '';
                p.notes.push('חזית מעוצבת: ' + designLabel);
                if (faceA === _sgn(p.front.dot(n))) p.notes.push('פנים A = הצד החיצוני של החזית (ניתוב הדוגמה)');
                const fDir = p.front;
                const rDir = V3(0, 0, 0).crossVectors(UP, fDir).normalize();
                const ivR = _iv(p, rDir), ivUp = _iv(p, UP), outer = _iv(p, fDir)[1];
                const orig = _pt(rDir, ivR[0], UP, ivUp[0], fDir, outer);
                fdPose = {
                    spec: p.frontDesign,
                    openSide: _frontOpenSide(p),
                    tile: p.frontTile || null,
                    w: (ivR[1] - ivR[0]) / 10,
                    h: (ivUp[1] - ivUp[0]) / 10,
                    o: [orig.x / 10, orig.y / 10, orig.z / 10],
                    r: [rDir.x, rDir.y, rDir.z],
                    u: [UP.x, UP.y, UP.z],
                    f: [fDir.x, fDir.y, fDir.z]
                };
            }
            const sheetType = _sheetTypeOf(p);

            const uIv = _iv(p, U), vIv = _iv(p, V);
            const L = uIv[1] - uIv[0], W = vIv[1] - vIv[0];
            const map = function(pt) { return [pt.dot(U) - uIv[0], pt.dot(V) - vIv[0]]; };
            const loop = function(pts) {
                const l = pts.map(map);
                if (_loopArea(l) < 0) l.reverse();
                return l.map(function(q) { return [_r1(q[0]), _r1(q[1])]; });
            };
            const rec = {
                code: p.role.code,
                name: (p.unitName ? (p.unitName + ' — ') : '') + p.role.name,
                order: p.role.order,
                unitKey: p.unitKey || null,
                unitName: p.unitName || null,
                wings: p.wing ? [p.wing] : [], qty: 1,
                L: _r1(L), W: _r1(W), T: _r1(_thick(p)),
                matKey: p.matKey, matLabel: _matLabel(p.matKey) + (sheetType ? ' · ' + _sheetTypeLabel(sheetType) : ''), grain: !isBack,
                sheetType: sheetType,
                design: designLabel,
                outline: p.poly ? loop(p.poly) : [[0, 0], [_r1(L), 0], [_r1(L), _r1(W)], [0, _r1(W)]],
                holes: p.poly ? (p.holes || []).map(loop) : [],
                shaped: !!p.poly,
                faces: { A: { drills: [], grooves: [], pockets: [] }, B: { drills: [], grooves: [], pockets: [] } },
                marks: { front: frontEdge, top: topEdge },
                band: band, notes: p.notes.filter(function(s, i, a) { return a.indexOf(s) === i; }),
                spaceJoins: (p.spaceJoins || []).slice(),
                poses: [{
                    c: [p.c.x, p.c.y, p.c.z],
                    ax: p.ax.map(function(a) { return [a.x, a.y, a.z]; }),
                    half: p.half.slice(),
                    fd: fdPose
                }],
                hinges: []
            };
            p.ops.forEach(function(o) {
                const side = (o.face === faceA) ? 'A' : 'B';
                // Face B is the board turned over about its Y axis: x mirrors, y stays
                const flip = function(q) { return side === 'A' ? q : [L - q[0], q[1]]; };
                if (o.type === 'drill') {
                    const q = flip(map(o.p));
                    rec.faces[side].drills.push({ x: _r1(q[0]), y: _r1(q[1]), d: o.d, depth: o.depth, tag: o.tag });
                    if (o.tag === 'cup') rec.hinges.push([_r1(o.p.x), _r1(o.p.y), _r1(o.p.z)]);
                } else if (o.type === 'path' || o.type === 'pocket') {
                    const pts = o.pts.map(function(pt) { const q = flip(map(pt)); return [_r1(q[0]), _r1(q[1])]; });
                    if (o.type === 'path') rec.faces[side].grooves.push({ pts: pts, closed: !!o.closed, width: o.width, depth: o.depth, tag: o.tag, profile: o.profile, top: o.top });
                    else rec.faces[side].pockets.push({ pts: pts, depth: o.depth, tag: o.tag });
                } else {
                    const a = flip(map(o.a)), b = flip(map(o.b));
                    rec.faces[side].grooves.push({
                        x0: _r1(Math.min(a[0], b[0])), y0: _r1(Math.min(a[1], b[1])),
                        x1: _r1(Math.max(a[0], b[0])), y1: _r1(Math.max(a[1], b[1])),
                        width: o.width, depth: o.depth
                    });
                }
            });
            ['A', 'B'].forEach(function(s) {
                rec.faces[s].drills.sort(function(a, b) { return (a.x - b.x) || (a.y - b.y) || (a.d - b.d); });
                rec.faces[s].grooves.sort(function(a, b) {
                    const ka = _grooveStart(a), kb = _grooveStart(b);
                    return (ka[0] - kb[0]) || (ka[1] - kb[1]) || ((a.pts ? 1 : 0) - (b.pts ? 1 : 0));
                });
                rec.faces[s].pockets.sort(function(a, b) {
                    const ka = _loopMin(a.pts), kb = _loopMin(b.pts);
                    return (ka[0] - kb[0]) || (ka[1] - kb[1]);
                });
            });
            rec.twoSided = rec.faces.B.drills.length + rec.faces.B.grooves.length + rec.faces.B.pockets.length > 0;
            if (rec.twoSided) rec.notes.push('עיבוד משני הצדדים — קובץ נוסף לפנים B (הפיכה סביב ציר Y)');
            recs.push(rec);
        });

        // Identical boards share one id. A space group keeps every physical board separate
        // so each label and cut-list row can carry that board's place in the room.
        const spaceGroup = !!(cfg && cfg.exportScope === 'spaceGroup');
        const byKey = new Map();
        recs.forEach(function(r, recIdx) {
            const key = spaceGroup
                ? ('space:' + recIdx)
                : JSON.stringify([r.code, r.L, r.W, r.T, r.matKey, r.sheetType, r.outline, r.holes, r.faces, r.band, r.marks, r.notes]);
            const hit = byKey.get(key);
            if (hit) {
                hit.qty++;
                r.wings.forEach(function(w) { if (hit.wings.indexOf(w) < 0) hit.wings.push(w); });
                if (r.poses) hit.poses.push.apply(hit.poses, r.poses);
                if (r.hinges) hit.hinges.push.apply(hit.hinges, r.hinges);
            } else {
                byKey.set(key, r);
            }
        });
        const list = Array.from(byKey.values());
        list.sort(function(a, b) { return (a.order - b.order) || (b.L - a.L) || (b.W - a.W) || (b.T - a.T); });
        list.forEach(function(r, i) {
            r.id = 'P' + String(i + 1).padStart(3, '0');
            const stem = r.id + '_' + r.code + '_' + _fmt(r.L) + 'x' + _fmt(r.W) + 'x' + _fmt(r.T);
            r.file = 'panels/' + stem + '.dxf';
            r.fileB = r.twoSided ? 'panels/' + stem + '_B.dxf' : '';
        });
        return list;
    }

    // ---------- validation ----------
    function _pointInLoop(x, y, l) {
        let inside = false;
        for (let i = 0, j = l.length - 1; i < l.length; j = i++) {
            const a = l[i], b = l[j];
            if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
        }
        return inside;
    }
    function _distToLoop(x, y, l) {
        let best = Infinity;
        for (let i = 0; i < l.length; i++) {
            const a = l[i], b = l[(i + 1) % l.length];
            const dx = b[0] - a[0], dy = b[1] - a[1];
            const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / ((dx * dx + dy * dy) || 1)));
            best = Math.min(best, Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy));
        }
        return best;
    }
    function _distToPath(x, y, pts, closed) {
        if (closed) return _distToLoop(x, y, pts);
        let best = Infinity;
        for (let i = 0; i + 1 < pts.length; i++) {
            const a = pts[i], b = pts[i + 1];
            const dx = b[0] - a[0], dy = b[1] - a[1];
            const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / ((dx * dx + dy * dy) || 1)));
            best = Math.min(best, Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy));
        }
        return best;
    }
    function _validate(list, model) {
        const w = model.warnings;
        list.forEach(function(r) {
            const who = r.id + ' ' + r.name;
            ['A', 'B'].forEach(function(s) {
                const f = r.faces[s];
                f.drills.forEach(function(d, i) {
                    if (!_pointInLoop(d.x, d.y, r.outline)) { w.push(who + ': קידוח Ø' + d.d + ' מחוץ למתאר הלוח'); return; }
                    if (_distToLoop(d.x, d.y, r.outline) < d.d / 2 + 2) w.push(who + ': קידוח Ø' + d.d + ' קרוב מדי לקצה הלוח');
                    if (d.depth > r.T - 1.5) w.push(who + ': קידוח בעומק ' + d.depth + ' בלוח בעובי ' + r.T);
                    for (let j = i + 1; j < f.drills.length; j++) {
                        const o = f.drills[j];
                        if (Math.hypot(d.x - o.x, d.y - o.y) < (d.d + o.d) / 2 + 2) { w.push(who + ': קידוחים חופפים בפנים ' + s); break; }
                    }
                });
                const outside = function(pts, tol) {
                    return pts.some(function(q) { return q[0] < -tol || q[1] < -tol || q[0] > r.L + tol || q[1] > r.W + tol; });
                };
                f.grooves.forEach(function(g) {
                    const out = g.pts ? outside(g.pts, 0.1) : (g.x0 < -0.1 || g.y0 < -0.1 || g.x1 > r.L + 0.1 || g.y1 > r.W + 0.1);
                    if (out) w.push(who + ': חריץ חורג ממתאר הלוח');
                    if (g.depth > r.T - 3) w.push(who + ': חריץ בעומק ' + g.depth + ' בלוח בעובי ' + r.T);
                });
                // Integral pulls may run open past the edge by up to 1 mm
                (f.pockets || []).forEach(function(k) {
                    const what = _isHandlePocket(k) ? 'כיס ידית' : 'כיס הדוגמה';
                    if (outside(k.pts, 1.5)) w.push(who + ': ' + what + ' חורג ממתאר הלוח');
                    if (k.depth > r.T - 3) w.push(who + ': ' + what + ' בעומק ' + k.depth + ' בלוח בעובי ' + r.T);
                });
            });
            // Holes from both faces that meet inside the board
            const _drillKindHe = function(tag, d, depth) {
                const kinds = {
                    plate: 'פלטת ציר',
                    pin: 'פין מדף',
                    cup: 'כוס ציר',
                    confirmat: 'קונפירמט',
                    minifix_cam: 'כוס מיניפיקס',
                    minifix_pin: 'פין מיניפיקס',
                    dowel: 'דיבל',
                    runner: 'מסילה'
                };
                const kind = kinds[tag] || (tag ? String(tag) : 'קידוח');
                return kind + ' Ø' + d + '×' + depth;
            };
            const meetKinds = [];
            r.faces.A.drills.forEach(function(d) {
                r.faces.B.drills.forEach(function(o) {
                    if (Math.hypot(d.x - (r.L - o.x), d.y - o.y) < (d.d + o.d) / 2 && d.depth + o.depth > r.T - 1) {
                        const label = _drillKindHe(d.tag, d.d, d.depth) + ' מול ' + _drillKindHe(o.tag, o.d, o.depth)
                            + ' (סה״כ ' + _fmt(d.depth + o.depth) + ' > עובי ' + _fmt(r.T) + ')';
                        if (meetKinds.indexOf(label) < 0) meetKinds.push(label);
                    }
                });
            });
            meetKinds.forEach(function(label) {
                w.push(who + ': קידוחים משני צדי הלוח נפגשים — ' + label + ' — לקדוח חור עובר, להזיז או להקטין עומק');
            });
            // Front routing on one face over a hinge cup / drill on the other leaves too little material
            const thin = [];
            ['A', 'B'].forEach(function(s) {
                const other = r.faces[s === 'A' ? 'B' : 'A'];
                const paths = r.faces[s].grooves.filter(function(g) { return g.pts; });
                const pockets = r.faces[s].pockets || [];
                if (!paths.length && !pockets.length) return;
                other.drills.forEach(function(d) {
                    const x = r.L - d.x, y = d.y, rad = d.d / 2;
                    const hit = function(depth, what) {
                        if (depth + d.depth < r.T - 3) return;
                        const label = _drillKindHe(d.tag, d.d, d.depth) + ' מול ' + what + ' בעומק ' + _fmt(depth) +
                            ' (סה״כ ' + _fmt(depth + d.depth) + ', עובי ' + _fmt(r.T) + ')';
                        if (thin.indexOf(label) < 0) thin.push(label);
                    };
                    paths.forEach(function(g) {
                        if (_distToPath(x, y, g.pts, g.closed) < rad + g.width / 2) hit(g.depth, 'חריץ החזית המעוצבת');
                    });
                    pockets.forEach(function(k) {
                        if (_pointInLoop(x, y, k.pts) || _distToLoop(x, y, k.pts) < rad) hit(k.depth, _isHandlePocket(k) ? 'כיס הידית האינטגרלית' : 'כיס הדוגמה (שטח מונמך)');
                    });
                });
            });
            thin.forEach(function(label) {
                w.push(who + ': עיבוד משני צדי החזית נפגש — ' + label + ' — להזיז את הדוגמה / הידית, להקטין עומק או לשנות מיקום ציר');
            });
        });
        const total = list.reduce(function(s, r) { return s + r.qty; }, 0);
        if (total !== model.sceneBoards) w.push('בדיקת כמות: ' + total + ' לוחות בייצוא מול ' + model.sceneBoards + ' לוחות עץ בהדמיה');
        return w;
    }

    function _build(cfg) {
        cfg = Object.assign({}, CNC_DEFAULTS, cfg || {});
        const model = _ops(_rules(_collect(cfg), cfg), cfg);
        const list = _finalize(model, cfg);
        if (cfg.exportScope === 'spaceGroup') _attachSpacePlacement(list, model);
        const warnings = _validate(list, model);
        // Doors that are defined but switched off in the view are not in the scene
        if (typeof state !== 'undefined' && state.hasDoors === false && (state.columns || []).some(function(c) {
            return c && (c.doors || []).some(function(d) { return d && d.type && d.type !== 'empty'; });
        })) warnings.unshift('הדלתות כבויות בארון זה — דלתות לא נכללות בייצוא');
        const stock = {};
        list.forEach(function(r) {
            // Sheet type splits stock only when set (שלייפלאק: MDF fronts vs sandwich carcass of one colour)
            const k = (r.matKey || 'unknown') + '|' + r.T + (r.sheetType ? '|' + r.sheetType : '');
            if (!stock[k]) stock[k] = { matKey: r.matKey || 'unknown', matLabel: r.matLabel, T: r.T, sheetType: r.sheetType || null, count: 0, area: 0, items: [] };
            stock[k].count += r.qty;
            stock[k].area += r.qty * r.L * r.W / 1e6;
            stock[k].items.push(r);
        });
        const result = {
            cfg: cfg, panels: list, warnings: Array.from(new Set(warnings)), skipped: model.skipped,
            stock: Object.keys(stock).map(function(k) { return stock[k]; }),
            total: list.reduce(function(s, r) { return s + r.qty; }, 0),
            tMain: model.tMain,
            spaceJoins: model.spaceJoins || [],
            spaceUnits: model.spaceUnits || []
        };
        // Sheet nesting (extras)
        if (cfg.nestSheets && typeof window._cncNestSheets === 'function') {
            try { result.nests = window._cncNestSheets(result); } catch (e) { console.warn('[cnc nest]', e); }
        }
        return result;
    }

    // ---------- DXF R12 ----------
    const LAYER_COLORS = { CUT_OUT: 7, CUT_IN: 6, INFO: 8, SHEET: 8, SHEET_MARGIN: 4 };
    function _drillLayer(d) { return 'DRILL_D' + _tag(d.d) + '_Z' + _tag(d.depth); }
    function _grooveLayer(g) {
        const pre = g.profile === 'reed' ? 'REED_W' : g.profile === 'rest3d' ? 'REST3D_BALL' : 'GROOVE_W';
        return pre + _tag(g.width) + '_Z' + _tag(g.depth);
    }
    function _pocketLayer(k) { return 'POCKET_Z' + _tag(k.depth); }
    function _layerColor(name) {
        if (LAYER_COLORS[name]) return LAYER_COLORS[name];
        if (/^GROOVE/.test(name)) return 3;
        if (/^REED/.test(name)) return 2;
        if (/^REST3D/.test(name)) return 140;
        if (/^POCKET/.test(name)) return 30;
        const m = /^DRILL_D(\d+)/.exec(name);
        return m ? (Number(m[1]) >= 20 ? 5 : 1) : 4;
    }
    function _markPos(edge, L, W, h, text) {
        const len = text.length * h * 0.8;
        if (edge === 'y0') return { x: L / 2 - len / 2, y: h * 0.6, rot: 0 };
        if (edge === 'y1') return { x: L / 2 - len / 2, y: W - h * 1.6, rot: 0 };
        if (edge === 'x0') return { x: h * 1.6, y: W / 2 - len / 2, rot: 90 };
        return { x: L - h * 0.6, y: W / 2 - len / 2, rot: 90 };
    }
    function _flipEdge(edge) { return edge === 'x0' ? 'x1' : (edge === 'x1' ? 'x0' : edge); }
    /** Drawing entities of one face of a board, shared by the DXF writer and the on-screen preview. */
    function _entities(r, side, ox, oy) {
        ox = ox || 0; oy = oy || 0;
        const B = side === 'B';
        const fx = function(q) { return [(B ? r.L - q[0] : q[0]) + ox, q[1] + oy]; };
        const ents = [];
        const poly = function(layer, l) {
            let pts = l.map(fx);
            if (_loopArea(pts) < 0) pts = pts.reverse();
            ents.push({ t: 'poly', layer: layer, pts: pts });
        };
        poly('CUT_OUT', r.outline);
        r.holes.forEach(function(hl) { poly('CUT_IN', hl); });
        const f = r.faces[side];
        // Face data is already in this face's frame: only the outline above is mirrored for face B
        f.grooves.forEach(function(g) {
            if (g.pts) {
                ents.push({ t: 'poly', layer: _grooveLayer(g), pts: g.pts.map(function(q) { return [q[0] + ox, q[1] + oy]; }), open: !g.closed, cl: g.width });
                return;
            }
            ents.push({ t: 'poly', layer: _grooveLayer(g), pts: [[g.x0 + ox, g.y0 + oy], [g.x1 + ox, g.y0 + oy], [g.x1 + ox, g.y1 + oy], [g.x0 + ox, g.y1 + oy]] });
        });
        (f.pockets || []).forEach(function(k) {
            ents.push({ t: 'poly', layer: _pocketLayer(k), pts: k.pts.map(function(q) { return [q[0] + ox, q[1] + oy]; }) });
        });
        f.drills.forEach(function(d) { ents.push({ t: 'circle', layer: _drillLayer(d), x: d.x + ox, y: d.y + oy, r: d.d / 2 }); });
        const h = Math.max(3, Math.min(16, Math.min(r.L, r.W) / 12));
        const text = function(x, y, s, rot) { ents.push({ t: 'text', layer: 'INFO', x: x + ox, y: y + oy, h: h, text: s, rot: rot || 0 }); };
        const cy = Math.max(h * 2.4, r.W / 2 - h * 1.5);
        text(h * 2.4, cy + h * 1.6, r.id + ' ' + r.code + ' ' + _fmt(r.L) + 'x' + _fmt(r.W) + 'x' + _fmt(r.T));
        text(h * 2.4, cy, 'QTY ' + r.qty + (r.twoSided ? (B ? '  FACE B - FLIPPED ABOUT Y' : '  FACE A - SEE FACE B FILE') : ''));
        [['front', 'FRONT'], ['top', 'TOP']].forEach(function(m) {
            let edge = r.marks[m[0]];
            if (!edge) return;
            if (B) edge = _flipEdge(edge);
            const pos = _markPos(edge, r.L, r.W, h, m[1]);
            text(pos.x, pos.y, m[1], pos.rot);
        });
        return ents;
    }
    function _dxfFile(ents) {
        const out = [];
        const w = function(code, val) { out.push(String(code), String(val)); };
        const n = function(x) { return (Math.round(x * 1000) / 1000).toString(); };
        const layers = [];
        ents.forEach(function(e) { if (layers.indexOf(e.layer) < 0) layers.push(e.layer); });
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        const ext = function(x, y) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); };
        ents.forEach(function(e) {
            if (e.t === 'poly') e.pts.forEach(function(p) { ext(p[0], p[1]); });
            else if (e.t === 'circle') { ext(e.x - e.r, e.y - e.r); ext(e.x + e.r, e.y + e.r); }
        });
        if (!isFinite(x0)) { x0 = y0 = x1 = y1 = 0; }
        w(0, 'SECTION'); w(2, 'HEADER');
        w(9, '$ACADVER'); w(1, 'AC1009');
        w(9, '$INSBASE'); w(10, 0); w(20, 0); w(30, 0);
        w(9, '$EXTMIN'); w(10, n(x0)); w(20, n(y0)); w(30, 0);
        w(9, '$EXTMAX'); w(10, n(x1)); w(20, n(y1)); w(30, 0);
        w(0, 'ENDSEC');
        w(0, 'SECTION'); w(2, 'TABLES');
        w(0, 'TABLE'); w(2, 'LTYPE'); w(70, 1);
        w(0, 'LTYPE'); w(2, 'CONTINUOUS'); w(70, 64); w(3, 'Solid line'); w(72, 65); w(73, 0); w(40, '0.0');
        w(0, 'ENDTAB');
        w(0, 'TABLE'); w(2, 'LAYER'); w(70, layers.length + 1);
        w(0, 'LAYER'); w(2, '0'); w(70, 0); w(62, 7); w(6, 'CONTINUOUS');
        layers.forEach(function(l) { w(0, 'LAYER'); w(2, l); w(70, 0); w(62, _layerColor(l)); w(6, 'CONTINUOUS'); });
        w(0, 'ENDTAB');
        w(0, 'TABLE'); w(2, 'STYLE'); w(70, 1);
        w(0, 'STYLE'); w(2, 'STANDARD'); w(70, 0); w(40, '0.0'); w(41, '1.0'); w(50, '0.0'); w(71, 0); w(42, '2.5'); w(3, 'txt'); w(4, '');
        w(0, 'ENDTAB');
        w(0, 'ENDSEC');
        w(0, 'SECTION'); w(2, 'ENTITIES');
        ents.forEach(function(e) {
            if (e.t === 'poly') {
                w(0, 'POLYLINE'); w(8, e.layer); w(66, 1); w(10, 0); w(20, 0); w(30, 0); w(70, e.open ? 0 : 1);
                e.pts.forEach(function(p) { w(0, 'VERTEX'); w(8, e.layer); w(10, n(p[0])); w(20, n(p[1])); w(30, 0); });
                w(0, 'SEQEND'); w(8, e.layer);
            } else if (e.t === 'circle') {
                w(0, 'CIRCLE'); w(8, e.layer); w(10, n(e.x)); w(20, n(e.y)); w(30, 0); w(40, n(e.r));
            } else {
                w(0, 'TEXT'); w(8, e.layer); w(10, n(e.x)); w(20, n(e.y)); w(30, 0); w(40, n(e.h)); w(1, e.text);
                if (e.rot) w(50, n(e.rot));
            }
        });
        w(0, 'ENDSEC');
        w(0, 'EOF');
        return out.join('\r\n') + '\r\n';
    }
    function _panelDxf(r, side) { return _dxfFile(_entities(r, side || 'A', 0, 0)); }
    /** Every copy of every board of one stock, laid out in rows for a single CAM import. */
    function _stockDxf(items) {
        const GAP = 40;
        const all = [];
        items.forEach(function(r) { for (let i = 0; i < r.qty; i++) all.push(r); });
        all.sort(function(a, b) { return (b.W - a.W) || (b.L - a.L); });
        const rowMax = Math.max(2800, Math.max.apply(null, all.map(function(r) { return r.L; })));
        let x = 0, y = 0, rowH = 0, ents = [];
        all.forEach(function(r) {
            if (x > 0 && x + r.L > rowMax) { x = 0; y += rowH + GAP; rowH = 0; }
            ents = ents.concat(_entities(r, 'A', x, y));
            x += r.L + GAP;
            rowH = Math.max(rowH, r.W);
        });
        return _dxfFile(ents);
    }

    // ---------- cut list / readme ----------
    function _csv(result) {
        const space = result.cfg && result.cfg.exportScope === 'spaceGroup';
        const head = ['מזהה', 'שם חלק', 'כנף', 'כמות', 'אורך (מ"מ)', 'רוחב (מ"מ)', 'עובי (מ"מ)', 'חומר', 'קוד חומר', 'כיוון סיבים',
            'קנט אורך 1 (Y=0)', 'קנט אורך 2 (Y=רוחב)', 'קנט רוחב 1 (X=0)', 'קנט רוחב 2 (X=אורך)',
            'קידוחים', 'חריצים', 'קובץ DXF', 'קובץ DXF פנים B', 'הערות'];
        if (space) head.push('יחידה', 'X מהקיר השמאלי', 'Y מהרצפה', 'Z מהקיר האחורי', 'חיבור התקנה');
        const esc = function(v) { const s = String(v == null ? '' : v); return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
        const rows = [head];
        result.panels.forEach(function(r) {
            const row = [r.id, r.name, r.wings.map(_wingLabel).join(' + '), r.qty, r.L, r.W, r.T, r.matLabel, r.matKey || '',
                r.grain ? 'לאורך' : 'ללא',
                r.band.y0 ? 1 : 0, r.band.y1 ? 1 : 0, r.band.x0 ? 1 : 0, r.band.x1 ? 1 : 0,
                r.faces.A.drills.length + r.faces.B.drills.length,
                r.faces.A.grooves.length + r.faces.B.grooves.length + (r.faces.A.pockets || []).length + (r.faces.B.pockets || []).length,
                r.file, r.fileB, r.notes.join(' | ')];
            if (space) {
                const pos = r.roomPos || {};
                const join = (r.spaceJoins || []).map(function(j) {
                    return (j.partnerUnit || '') + (j.partnerRole ? (' — ' + j.partnerRole) : '') + (j.screws ? (' · ' + j.screws + ' ברגים') : '');
                }).join(' | ');
                row.push(r.unitName || '', pos.x != null ? pos.x : '', pos.y != null ? pos.y : '', pos.z != null ? pos.z : '', join);
            }
            rows.push(row);
        });
        return '\uFEFF' + rows.map(function(row) { return row.map(esc).join(','); }).join('\r\n') + '\r\n';
    }
    function _layerList(result) {
        const set = {}, kinds = {};
        result.panels.forEach(function(r) {
            ['A', 'B'].forEach(function(s) {
                r.faces[s].drills.forEach(function(d) { set[_drillLayer(d)] = 'קידוח Ø' + d.d + ' בעומק ' + d.depth + ' מ"מ (מרכז העיגול = מרכז הקידוח)'; });
                r.faces[s].grooves.forEach(function(g) {
                    const k = _grooveLayer(g);
                    if (g.profile === 'rest3d') {
                        set[k] = 'גימור תלת-ממדי (Rest machining) בסכין כדורית Ø' + _fmt(g.width) + ' עד עומק ' + g.depth +
                            ' מ"מ: גבול האזור שסכין הגבעות לא מגיעה אליו, בין הקצה המעוגל של כל גבעה לדופן הכיס. במודל ה-CAM כל גבעה ממשיכה בקו ישר באותו פרופיל עד הדופן ונחתכת בה. לכרסם אחרי הכיס והגבעות.';
                        return;
                    }
                    if (g.profile === 'reed') {
                        const top = g.top || 0;
                        set[k] = 'חריץ גלי (Reeding): סכין פרופיל קמור ברוחב ' + _fmt(g.width) + ' — משאירה "גבעה" מעוגלת בגובה ' + _fmt(g.depth - top) +
                            (top ? ' מ"מ, על קרקעית שקע בעומק ' + _fmt(top) + ' מ"מ (לכרסם קודם את הכיס, אחר כך את הגבעות; בסיס הגבעה בעומק ' + g.depth + ' מ"מ מפני החזית)' : ' מ"מ') +
                            '. פוליליין = מרכז הגבעה (קו מרכז הכלי); הגבעות הסמוכות נוגעות זו בזו בבסיס. קצה גבעה בתוך החזית מעוגל ברדיוס הכלי.';
                        return;
                    }
                    const kind = g.pts ? 'פוליליין = קו מרכז הכלי, חזית מעוצבת' : 'מלבן סגור — כיס';
                    if (!kinds[k]) kinds[k] = [];
                    if (kinds[k].indexOf(kind) < 0) kinds[k].push(kind);
                    set[k] = 'חריץ ברוחב ' + _fmt(g.width) + ' ובעומק ' + g.depth + ' מ"מ (' + kinds[k].join(' / ') + ')';
                });
                (r.faces[s].pockets || []).forEach(function(k) {
                    const lk = _pocketLayer(k), kind = _isHandlePocket(k) ? 'ידית אינטגרלית' : 'שטח מונמך של הדוגמה';
                    if (!kinds[lk]) kinds[lk] = [];
                    if (kinds[lk].indexOf(kind) < 0) kinds[lk].push(kind);
                    set[lk] = 'כיס (' + kinds[lk].join(' / ') + ') בעומק ' + k.depth + ' מ"מ (מתאר סגור — פינוי מלא; כיס בקצה עשוי לחרוג עד 1 מ"מ מהלוח)';
                });
            });
        });
        return set;
    }
    function _readme(result, name) {
        const c = result.cfg, L = [];
        L.push('AnyCloset 3D — ייצוא CNC',
            (c.exportScope === 'spaceGroup' ? 'קבוצת מרחב: ' : 'ארון: ') + name,
            'תאריך: ' + new Date().toLocaleString('he-IL'), '');
        if (c.exportScope === 'spaceGroup') {
            L.push('היקף: קבוצת מרחב כיחידה אחת — כל היחידות באותו ZIP, עם קידוחי חיבור בדפנות צמודות (מרווח עד ' +
                (c.spaceJoinGapMm != null ? c.spaceJoinGapMm : 25) + ' מ״מ).', '');
            L.push('כל לוח פיזי מקבל מזהה משלו. ברשימת החיתוך ובמדבקה: יחידה, ומיקום מרכז הלוח במ״מ — X מהקיר השמאלי, Y מהרצפה, Z מהקיר האחורי.');
            L.push('חיבור בין יחידות צמודות: קידוח מקדים תואם בשתי הדפנות, להברגה באתר.', '');
        }
        L.push('תוכן החבילה', '------------');
        L.push('panels/           קובץ DXF לכל לוח ייחודי. לוח עם עיבוד משני הצדדים מקבל קובץ נוסף בסיומת _B.');
        L.push('all_*.dxf         כל הלוחות של אותו חומר ועובי (כולל כפילויות לפי כמות), פרוסים בשורות — לייבוא אחד ל-CAM. פנים A בלבד.');
        if (c.nestSheets) L.push('sheets/          קינון על פלטות מלאי — רגיל ' + c.sheetW + '×' + c.sheetH + ' מ"מ, EGGER 2800×2070, מרווח קצה ' + (c.sheetMargin != null ? c.sheetMargin : 15) + ' מ"מ.');
        if (c.pdfLabels) L.push('labels/          דף מדבקות להדפסה (HTML) — פתחו בדפדפן והדפיסו ל-PDF.');
        if (c.exportScope === 'spaceGroup') L.push('assembly/        דף הרכבה של המרחב: מבט חזית, מבט על, סדר הצבה וממשקי חיבור.');
        L.push('viewer.html       תצוגת סיכום אינטראקטיבית (כמו חלונית הייצוא) — פתחו בדפדפן; לחיצה על חלק מדגישה אותו בהדמיה.');
        L.push('cutlist.csv       רשימת חיתוך (נפתחת באקסל).', '');
        L.push('מוסכמות', '-------');
        L.push('DXF R12, יחידות מ"מ, קנה מידה 1:1. ראשית הצירים בפינה השמאלית-תחתונה של הלוח.');
        L.push('ציר X לאורך הסיבים (אורך ברשימת החיתוך), ציר Y לרוחב.');
        L.push('כל לוח משורטט במבט על הפנים המעובדות (דופן — הפנים הפנימיות; דלת — גב הדלת; חזית מעוצבת — הצד החיצוני), ללא היפוך מראה.');
        L.push('קובץ _B: הלוח הפוך סביב ציר Y (X מתהפך, Y נשאר).');
        L.push('חזית מעוצבת (חריצים / ידית אינטגרלית): הניתוב בצד החיצוני של החזית = פנים A (ברירת המחדל). כוסות הציר (מהצד הפנימי) — בקובץ _B.');
        L.push('הכיתוב FRONT מסמן את הקצה הקדמי של הלוח, TOP את הקצה העליון של דלת / חזית / גב.', '');
        L.push('שכבות', '------');
        L.push('CUT_OUT           מתאר חיצוני לחיתוך (פוליליין סגור)');
        L.push('CUT_IN            חיתוך פנימי (אם קיים)');
        const layers = _layerList(result);
        Object.keys(layers).sort().forEach(function(k) { L.push((k + '                  ').slice(0, 18) + layers[k]); });
        L.push('INFO              כיתוב בלבד — לא לעיבוד', '');
        L.push('הגדרות שבהן הופק הקובץ', '----------------------');
        L.push('גב: ' + (c.backMode === 'groove'
            ? 'בחריץ (נוט) — ' + c.backSetback + ' מ"מ מהקצה האחורי, עומק ' + c.grooveDepth + ', רוחב = עובי הגב + ' + c.grooveClearance + '. הגב גדל ' + Math.max(0, c.grooveDepth - 1) + ' מ"מ לכל צד שנכנס לחריץ.'
            : 'בין הדפנות ללא חריץ — חיבור בסיכות/מסמרים (נהוג לגב מזונית).'));
        L.push('מדפים: ' + (c.shelfPins
            ? 'חורי פינים Ø' + c.pinDia + ' בעומק ' + c.pinDepth + ', ' + c.pinInset + ' מ"מ מקצה המדף' + (c.pinRows ? ', שורות מלאות בפסיעת ' + c.pinPitch : ', 2 חורים לכל צד')
            : 'ללא חורי פינים') + '. מרווח צד למדף: ' + c.shelfSideGap + ' מ"מ לכל צד.');
        L.push('צירים: ' + (c.hinges
            ? 'כוס Ø' + c.cupDia + ' בעומק ' + c.cupDepth + ', מרכז ' + c.cupCenter + ' מ"מ מקצה הדלת, ראשון ואחרון ' + c.hingeEdge + ' מ"מ מהקצוות. כמות לפי גובה: עד 900 — 2, עד 1600 — 3, עד 2000 — 4, מעל — 5.'
            : 'ללא קידוח כוסות.') +
            (c.hingePlates
                ? ' פלטות בדפנות: Ø' + c.plateDia + '×' + c.plateDepth + ', מרווח ' + c.platePitch + ', מרכז ' + c.plateFront + ' מ"מ מהקצה הקדמי.'
                : ' ללא חורי פלטות.'));
        const ct = c.connectorType || 'confirmat';
        L.push('חיבורי גוף: ' + (c.carcassConnectors
            ? ('סוג=' + ct + '. ' +
              (ct.indexOf('confirmat') >= 0
                ? ('קונפירמט — קידוח פנים Ø' + c.confFaceDia + ' (עומק עד ' + c.confFaceDepth + '), ' + c.confEdgeInset + ' מ"מ מקצה.')
                : '') +
              (ct === 'minifix'
                ? (' מיניפיקס — כוסות Ø' + c.minifixCamDia + '×' + c.minifixCamDepth + ' בקושרות/עליון/תחתון; פין Ø' + c.minifixPinDia + ' בקצה הדופן (הערה).')
                : '') +
              (ct.indexOf('dowel') >= 0 || ct === 'minifix' ? (' דיבלים Ø' + c.dowelDia + '×' + c.dowelDepth + '.') : '') +
              (ct === 'minifix'
                ? ' קידוח פין בקצה הדופן אינו ב-DXF — הערה בלבד.'
                : ' קידוח קצה בלוח האופקי אינו ב-DXF — הערה בלבד.'))
            : 'ללא חיבורי גוף.'));
        L.push('ארגזי מגירות: ' + (c.drawerBoxes ? 'כלולים.' : 'לא כלולים.') +
            ' חורי מסילות: ' + (c.runnerHoles
                ? ((typeof window._cncRunnerLabel === 'function' ? window._cncRunnerLabel(c.runnerSystem) : c.runnerSystem) +
                    ' · Ø' + c.runnerHoleDia + '×' + c.runnerHoleDepth + '.')
                : 'כבוי.'));
        L.push('צוקל: ' + ['בלוק הצוקל לא יוצא', 'פס קדמי לכל בלוק צוקל', 'פס קדמי ואחורי לכל בלוק צוקל'][Math.max(0, Math.min(2, Math.round(c.plinthStrips)))] + '.');
        L.push('קנט: ' + (c.edgeBandThickness > 0 ? 'מידות החיתוך קטנות ב-' + c.edgeBandThickness + ' מ"מ בכל קצה מקונט.' : 'מידות החיתוך הן מידות גמר (ללא הפחתת קנט).'));
        if (c.nestSheets) {
            L.push('קינון: חלקים מורחקים ' + (c.sheetMargin != null ? c.sheetMargin : 15) +
                ' מ"מ מקצה הפלטה (מכות/פגמים במסגרת), ומרווח ' + (c.nestGap != null ? c.nestGap : 10) +
                ' מ"מ בין חלקים. מידת פלטה לפי חומר: EGGER 2800×2070, אחרת ' + c.sheetW + '×' + c.sheetH + '.');
        }
        L.push('');
        L.push('סיכום חומרים', '------------');
        result.stock.forEach(function(s) { L.push(s.matLabel + ' ' + s.T + ' מ"מ: ' + s.count + ' לוחות, ' + s.area.toFixed(2) + ' מ"ר נטו'); });
        if (result.nests && result.nests.length) {
            L.push('');
            L.push('קינון פלטות', '------------');
            result.nests.forEach(function(n) {
                L.push(n.file + ' — ' + n.matLabel + ' ' + n.T + ' מ"מ, ' + n.parts + ' חלקים, ניצולת ~' + n.util + '%');
            });
        }
        L.push('');
        L.push('לא כלול', '-------');
        L.push('G-code למכונה (דורש פרופיל בקר/כלים לכל סדנה). כיוון הסיבים והקנטים לפי מוסכמה — לבדוק מול ההזמנה.', '');
        if (result.skipped.length) {
            L.push('חלקים שלא יוצאו', '---------------');
            result.skipped.forEach(function(s) { L.push('- ' + s); });
            L.push('');
        }
        L.push('אזהרות', '------');
        if (result.warnings.length) result.warnings.forEach(function(s) { L.push('- ' + s); });
        else L.push('אין');
        return '\uFEFF' + L.join('\r\n') + '\r\n';
    }

    async function _download(result, opts) {
        opts = opts || {};
        const x3 = X3();
        const name = opts.fileName || (x3.fileBaseName ? x3.fileBaseName() : 'ארון');
        const JSZip = await x3.loadJSZip();
        const zip = opts.zip || new JSZip();
        const root = opts.folder ? (opts.folder.replace(/\/?$/, '/') ) : '';
        result.panels.forEach(function(r) {
            zip.file(root + r.file, _panelDxf(r, 'A'));
            if (r.fileB) zip.file(root + r.fileB, _panelDxf(r, 'B'));
        });
        result.stock.forEach(function(s) {
            zip.file(root + 'all_' + String(s.matKey).replace(/[^\w.-]+/g, '_') + (s.sheetType ? '_' + s.sheetType : '') + '_' + _fmt(s.T) + 'mm.dxf', _stockDxf(s.items));
        });
        // Nested sheets
        if (result.nests && result.nests.length) {
            result.nests.forEach(function(n) {
                zip.file(root + n.file, n.dxf);
            });
        }
        zip.file(root + 'cutlist.csv', _csv(result));
        // Printable labels
        if (result.cfg.pdfLabels && typeof window._cncBuildLabelsHtml === 'function') {
            try {
                zip.file(root + 'labels/labels.html', window._cncBuildLabelsHtml(result, name));
            } catch (e) { console.warn('[cnc labels]', e); }
        }
        if (result.cfg.exportScope === 'spaceGroup' && typeof window._cncBuildSpaceAssemblyHtml === 'function') {
            try {
                zip.file(root + 'assembly/space.html', window._cncBuildSpaceAssemblyHtml(result, name));
            } catch (e) { console.warn('[cnc assembly]', e); }
        }
        try {
            zip.file(root + 'viewer.html', _buildViewerHtml(result, name));
        } catch (e) { console.warn('[cnc viewer]', e); }
        zip.file(root + 'README.txt', _readme(result, name));
        // Extra augmenters
        const hooks = window._cncExtrasHooks;
        if (hooks && hooks.augmentZip) {
            for (let i = 0; i < hooks.augmentZip.length; i++) {
                try { await hooks.augmentZip[i](zip, result, name, root); } catch (e) { console.warn('[cnc augmentZip]', e); }
            }
        }
        if (!opts.zip) {
            x3.download(await zip.generateAsync({ type: 'blob' }), name + ' - CNC.zip');
        }
        return zip;
    }

    // ---------- preview ----------
    const SVG_COLORS = { CUT_OUT: '#0f172a', CUT_IN: '#a21caf', INFO: '#94a3b8' };
    function _svgColor(layer) {
        if (SVG_COLORS[layer]) return SVG_COLORS[layer];
        if (/^GROOVE/.test(layer)) return '#16a34a';
        if (/^REED/.test(layer)) return '#ca8a04';
        if (/^REST3D/.test(layer)) return '#7c3aed';
        if (/^POCKET/.test(layer)) return '#ea580c';
        const m = /^DRILL_D(\d+)/.exec(layer);
        return (m && Number(m[1]) >= 20) ? '#2563eb' : '#dc2626';
    }
    function _svg(r, side) {
        const pad = Math.max(r.L, r.W) * 0.04 + 6;
        const sw = Math.max(r.L, r.W) / 400;
        const y = function(v) { return r.W - v; };
        let s = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="' + [-pad, -pad, r.L + 2 * pad, r.W + 2 * pad].map(_r1).join(' ') +
            '" style="width:100%;height:100%;display:block;" preserveAspectRatio="xMidYMid meet">';
        _entities(r, side, 0, 0).forEach(function(e) {
            const col = _svgColor(e.layer);
            if (e.t === 'poly' && e.cl) {
                // Tool centreline drawn at the cut width, plus the centreline itself
                const pts = e.pts.map(function(p) { return _r1(p[0]) + ',' + _r1(y(p[1])); }).join(' ');
                const tag = e.open ? 'polyline' : 'polygon';
                s += '<' + tag + ' points="' + pts + '" fill="none" stroke="' + col + '" stroke-opacity=".3" stroke-width="' + _r1(e.cl) +
                    '" stroke-linecap="round" stroke-linejoin="round"/>' +
                    '<' + tag + ' points="' + pts + '" fill="none" stroke="' + col + '" stroke-width="' + sw + '"/>';
            } else if (e.t === 'poly') {
                s += '<polygon points="' + e.pts.map(function(p) { return _r1(p[0]) + ',' + _r1(y(p[1])); }).join(' ') + '" fill="' +
                    (e.layer === 'CUT_OUT' ? '#f8fafc' : (/^GROOVE/.test(e.layer) ? 'rgba(22,163,74,.25)' : /^REED/.test(e.layer) ? 'rgba(202,138,4,.25)' : /^REST3D/.test(e.layer) ? 'rgba(124,58,237,.3)' : (/^POCKET/.test(e.layer) ? 'rgba(234,88,12,.3)' : '#fff'))) +
                    '" stroke="' + col + '" stroke-width="' + sw * (e.layer === 'CUT_OUT' ? 1.6 : 1) + '"/>';
            } else if (e.t === 'circle') {
                s += '<circle cx="' + _r1(e.x) + '" cy="' + _r1(y(e.y)) + '" r="' + Math.max(e.r, sw * 1.5) + '" fill="' + col + '" fill-opacity=".25" stroke="' + col + '" stroke-width="' + sw + '"/>';
            } else {
                s += '<text x="' + _r1(e.x) + '" y="' + _r1(y(e.y)) + '" font-size="' + _r1(e.h) + '" fill="' + col + '" font-family="monospace" direction="ltr"' +
                    (e.rot ? ' transform="rotate(' + (-e.rot) + ' ' + _r1(e.x) + ' ' + _r1(y(e.y)) + ')"' : '') + '>' + e.text + '</text>';
            }
        });
        return s + '</svg>';
    }

    // ---------- dialog ----------
    const FIELDS = [
        { sec: 'גב הארון' },
        { k: 'backMode', label: 'חיבור הגב', opts: [
            ['between', 'סיכות/מסמרים (ללא חריץ)'],
            ['groove', 'בחריץ (נוט)']
        ] },
        { k: 'backSetback', label: 'מרחק החריץ מהקצה האחורי', groove: true },
        { k: 'grooveDepth', label: 'עומק חריץ', groove: true },
        { k: 'grooveClearance', label: 'מרווח ברוחב החריץ', groove: true, step: 0.1 },
        { sec: 'מדפים' },
        { k: 'shelfPins', label: 'חורי פיני מדף', check: true },
        { k: 'pinDia', label: 'קוטר', step: 0.5 },
        { k: 'pinDepth', label: 'עומק', step: 0.5 },
        { k: 'pinInset', label: 'מרחק מקצה המדף' },
        { k: 'pinRows', label: 'שורת חורים מלאה בפסיעת 32', check: true },
        { k: 'shelfSideGap', label: 'מרווח צד למדף (לכל צד)', step: 0.5 },
        { sec: 'צירים' },
        { k: 'hinges', label: 'כוסות צירים בדלתות', check: true },
        { k: 'cupDia', label: 'קוטר כוס', step: 0.5 },
        { k: 'cupDepth', label: 'עומק כוס', step: 0.5 },
        { k: 'cupCenter', label: 'מרכז הכוס מקצה הדלת', step: 0.5 },
        { k: 'hingeEdge', label: 'ציר ראשון / אחרון מהקצה' },
        { k: 'hingePlates', label: 'חורי פלטות צירים בדפנות', check: true },
        { k: 'plateDia', label: 'קוטר פלטה', step: 0.5 },
        { k: 'plateDepth', label: 'עומק פלטה', step: 0.5 },
        { k: 'platePitch', label: 'מרווח בין בורגי הפלטה' },
        { k: 'plateFront', label: 'מרכז הפלטה מקצה הדופן הקדמי' },
        { sec: 'חיבורי גוף' },
        { k: 'carcassConnectors', label: 'חיבורי גוף בדפנות', check: true },
        { k: 'connectorType', label: 'סוג חיבור', opts: [
            ['confirmat', 'קונפירמט'],
            ['minifix', 'מיניפיקס'],
            ['dowels', 'דיבלים'],
            ['confirmat+dowels', 'קונפירמט + דיבלים']
        ] },
        { k: 'confFaceDia', label: 'קוטר קידוח פנים (קונפירמט)', step: 0.5 },
        { k: 'confFaceDepth', label: 'עומק קידוח פנים', step: 0.5 },
        { k: 'confEdgeInset', label: 'מרחק מקצה קדמי / אחורי' },
        { k: 'confCount', label: 'מספר חורים לחיבור (0=אוטומטי)' },
        { k: 'minifixCamDia', label: 'מיניפיקס — קוטר כוס', step: 0.5 },
        { k: 'minifixCamDepth', label: 'מיניפיקס — עומק כוס', step: 0.5 },
        { k: 'minifixPinDia', label: 'מיניפיקס — קוטר פין', step: 0.5 },
        { k: 'minifixPinDepth', label: 'מיניפיקס — עומק פין', step: 0.5 },
        { k: 'dowelDia', label: 'דיבל — קוטר', step: 0.5 },
        { k: 'dowelDepth', label: 'דיבל — עומק', step: 0.5 },
        { sec: 'מגירות ומסילות' },
        { k: 'drawerBoxes', label: 'כלול ארגזי מגירות פנימיות', check: true },
        { k: 'runnerHoles', label: 'חורי מסילות בדפנות', check: true },
        { k: 'runnerSystem', label: 'מערכת מסילה (יצרן)', opts: 'runners' },
        { k: 'runnerHoleDia', label: 'קוטר חור (דריסה ידנית)', step: 0.5 },
        { k: 'runnerHoleDepth', label: 'עומק חור (דריסה ידנית)', step: 0.5 },
        { k: 'runnerInsetFront', label: 'מרחק מקצה קדמי (גנרי)', runnerGeneric: true },
        { k: 'runnerInsetRear', label: 'מרחק מקצה אחורי (גנרי)', runnerGeneric: true },
        { sec: 'קינון ותוויות' },
        { k: 'nestSheets', label: 'קינון על פלטות מלאי', check: true },
        { k: 'sheetW', label: 'רוחב פלטה רגילה (מ"מ) — לא EGGER' },
        { k: 'sheetH', label: 'גובה פלטה רגילה (מ"מ) — לא EGGER' },
        { k: 'sheetMargin', label: 'מרווח מקצה הפלטה (מ"מ)', step: 1 },
        { k: 'nestGap', label: 'מרווח בין חלקים', step: 1 },
        { k: 'nestAllowRotate', label: 'אפשר סיבוב 90° (אם אין נעילת סיבים)', check: true },
        { k: 'pdfLabels', label: 'דף מדבקות להדפסה (HTML→PDF)', check: true },
        { k: 'labelW', label: 'רוחב מדבקה (מ"מ)' },
        { k: 'labelH', label: 'גובה מדבקה (מ"מ)' },
        { sec: 'היקף ייצוא' },
        { k: 'exportScope', label: 'מה מייצאים', opts: [
            ['cabinet', 'הארון שבעריכה'],
            ['spaceGroup', 'קבוצת המרחב כיחידה אחת (עם חיבורים)'],
            ['order', 'כל ההזמנה (עגלה)']
        ] },
        { k: 'spaceJoinGapMm', label: 'מרווח מקסימלי לחיבור בין יחידות צמודות (מ״מ)' },
        { sec: 'כללי' },
        { k: 'plinthStrips', label: 'לוחות צוקל לכל בלוק', opts: [[0, 'ללא'], [1, 'פס קדמי'], [2, 'פס קדמי + אחורי']] },
        { k: 'edgeBandThickness', label: 'הפחתת עובי קנט ממידת החיתוך', step: 0.1 }
    ];
    const UI = { cfg: null, result: null, sel: 0, hover: -1, side: 'A', timer: null, view: null, hideDoors: false };
    function _esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }

    /** Read-only settings rows for the standalone ZIP viewer (frozen values from export time). */
    function _viewerSettingsRows(cfg) {
        return FIELDS.map(function(f) {
            if (f.sec) return { sec: f.sec };
            const dim = !!(f.groove && cfg.backMode !== 'groove');
            let value;
            if (f.check) {
                value = cfg[f.k] ? 'כן' : 'לא';
            } else if (f.opts) {
                let optsList = f.opts;
                if (optsList === 'runners') {
                    optsList = (typeof window._cncRunnerSystemOptions === 'function')
                        ? window._cncRunnerSystemOptions()
                        : [['generic_side', 'כללי — מסילת צד']];
                }
                const hit = optsList.find(function(o) { return String(o[0]) === String(cfg[f.k]); });
                value = hit ? hit[1] : String(cfg[f.k]);
            } else {
                value = String(cfg[f.k]);
            }
            return { label: f.label, value: value, dim: dim };
        });
    }

    /**
     * Self-contained HTML twin of the CNC export dialog: same layout, read-only settings,
     * list + SVG face preview, and a Three.js scene where click/hover highlight a board.
     */
    function _buildViewerHtml(result, name) {
        const panels = (result.panels || []).map(function(r) {
            const faceMeta = function(side) {
                const f = r.faces[side] || { drills: [], grooves: [] };
                const legend = [], seen = {};
                (f.drills || []).forEach(function(d) {
                    const k = _drillLayer(d);
                    if (!seen[k]) { seen[k] = 0; legend.push(k); }
                    seen[k]++;
                });
                (f.grooves || []).forEach(function(g) {
                    const k = _grooveLayer(g);
                    if (!seen[k]) { seen[k] = 0; legend.push(k); }
                    seen[k]++;
                });
                (f.pockets || []).forEach(function(pk) {
                    const k = _pocketLayer(pk);
                    if (!seen[k]) { seen[k] = 0; legend.push(k); }
                    seen[k]++;
                });
                return {
                    drills: (f.drills || []).length,
                    grooves: (f.grooves || []).length + (f.pockets || []).length,
                    legend: legend.map(function(k) { return { k: k, n: seen[k], c: _svgColor(k) }; })
                };
            };
            return {
                id: r.id,
                name: r.name,
                L: r.L, W: r.W, T: r.T,
                qty: r.qty,
                matLabel: r.matLabel || '',
                code: r.code || '',
                twoSided: !!r.twoSided,
                shaped: !!r.shaped,
                notes: r.notes || [],
                design: r.design || '',
                wings: (r.wings || []).map(_wingLabel),
                band: r.band || {},
                poses: r.poses || [],
                hinges: r.hinges || [],
                svgA: _svg(r, 'A'),
                svgB: r.twoSided ? _svg(r, 'B') : '',
                faceA: faceMeta('A'),
                faceB: faceMeta('B')
            };
        });
        const ops = panels.reduce(function(s, r) {
            return s + r.qty * (r.faceA.drills + r.faceB.drills + r.faceA.grooves + r.faceB.grooves);
        }, 0);
        const data = {
            name: name || '',
            generatedAt: new Date().toISOString(),
            settings: _viewerSettingsRows(result.cfg || {}),
            panels: panels,
            warnings: result.warnings || [],
            skipped: result.skipped || [],
            stock: (result.stock || []).map(function(s) {
                return { matLabel: s.matLabel, T: s.T, count: s.count, area: s.area };
            }),
            nests: (result.nests || []).map(function(n) {
                return { file: n.file, matLabel: n.matLabel, T: n.T, parts: n.parts, util: n.util };
            }),
            total: result.total || 0,
            unique: panels.length,
            ops: ops
        };
        const json = JSON.stringify(data).replace(/</g, '\\u003c');
        return '<!DOCTYPE html>\n<html lang="he" dir="rtl"><head><meta charset="utf-8">' +
            '<meta name="viewport" content="width=device-width,initial-scale=1">' +
            '<title>תצוגת CNC — ' + _esc(name || '') + '</title>' +
            '<script src="https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js"></' + 'script>' +
            '<script src="https://cdn.jsdelivr.net/npm/three@0.128.0/examples/js/controls/OrbitControls.js"></' + 'script>' +
            '<style>' +
            '*{box-sizing:border-box} html,body{height:100%;margin:0}' +
            'body{font-family:Segoe UI,Tahoma,Arial,sans-serif;background:#0f172a;color:#0f172a}' +
            '.shell{background:#fff;width:100%;height:100%;display:flex;flex-direction:column;overflow:hidden}' +
            '.head,.foot{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 18px;background:#f8fafc;border-color:#e2e8f0}' +
            '.head{border-bottom:1px solid #e2e8f0}.foot{border-top:1px solid #e2e8f0}' +
            '.head b{font-size:1rem}.head .sub{font-size:.74rem;color:#64748b;margin-top:2px}' +
            '.body{flex:1;display:flex;min-height:0}' +
            '#settings{width:280px;flex-shrink:0;padding:8px 14px 14px;border-left:1px solid #e2e8f0;overflow:auto;background:#fff}' +
            '.sec{font-weight:800;font-size:.8rem;color:#4f46e5;margin:12px 0 4px}' +
            '.row{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:4px 0;font-size:.78rem;color:#334155;border-bottom:1px solid #f8fafc}' +
            '.row.dim{opacity:.4}.row span{flex:1;min-width:0}.row b{font-weight:700;color:#0f172a;text-align:left;direction:ltr;max-width:55%}' +
            '.note{font-size:.7rem;color:#94a3b8;margin-top:10px;line-height:1.5}' +
            '.mid{flex:1;min-width:0;display:flex;flex-direction:column}' +
            '#preview{flex:0 0 46%;min-height:0;display:flex;gap:14px;padding:12px 14px;border-bottom:1px solid #e2e8f0;background:#f8fafc}' +
            '#list{flex:1;min-height:0;overflow:auto}' +
            'table{width:100%;border-collapse:collapse} th{position:sticky;top:0;background:#f1f5f9;padding:6px 8px;text-align:right;font-size:.72rem;color:#475569;font-weight:700}' +
            'td{padding:5px 8px;font-size:.78rem;border-bottom:1px solid #f1f5f9;white-space:nowrap}' +
            'tr[data-row]{cursor:pointer} tr.sel{background:#eef2ff} tr.hov:not(.sel){background:#fff7ed}' +
            '#wrap3d{width:min(460px,34vw);flex-shrink:0;position:relative;background:radial-gradient(120% 90% at 50% 12%,#f7f4ef 0%,#e7eef6 58%,#d5e0ec 100%);border-right:1px solid #e2e8f0}' +
            '#c3d{width:100%;height:100%;display:block}' +
            '.hint3d{position:absolute;top:8px;right:10px;left:10px;font-size:.72rem;color:#44403c;pointer-events:none}' +
            '#doors{position:absolute;bottom:10px;left:10px;z-index:2;border:1px solid #d6d3d1;border-radius:8px;background:rgba(255,255,255,.94);color:#44403c;font:inherit;font-size:.74rem;font-weight:700;padding:6px 10px;cursor:pointer}' +
            '#doors.on{background:#4f46e5;color:#fff;border-color:#4f46e5}' +
            '.sum{font-size:.78rem;color:#475569}' +
            '.badge{font-size:.72rem;color:#64748b;background:#e2e8f0;border-radius:999px;padding:4px 10px}' +
            '.pv-main{flex:1;min-width:0;display:flex;flex-direction:column}' +
            '.pv-top{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px}' +
            '.pv-svg{flex:1;min-height:0;background:#fff;border:1px solid #e2e8f0;border-radius:8px;padding:6px}' +
            '.pv-side{width:250px;flex-shrink:0;overflow:auto;font-size:.74rem;color:#475569;line-height:1.7}' +
            '.tab{border:0;border-radius:6px;padding:3px 10px;font:inherit;font-size:.74rem;font-weight:700;cursor:pointer;background:#e2e8f0;color:#475569}' +
            '.tab.on{background:#4f46e5;color:#fff}' +
            '.warn{margin-top:10px;background:#fffbeb;border:1px solid #fde68a;border-radius:8px;padding:8px 10px;max-height:150px;overflow:auto}' +
            '.warn h4{font-weight:800;font-size:.76rem;color:#b45309;margin:0 0 4px}' +
            '.warn div{font-size:.72rem;color:#92400e;line-height:1.5}' +
            '.ok{font-size:.76rem;color:#16a34a;margin-top:10px}' +
            '@media (max-width:1100px){#settings{display:none}#wrap3d{width:min(380px,40vw)}}' +
            '@media (max-width:780px){.body{flex-direction:column}#wrap3d{width:100%;height:280px;border-right:0;border-top:1px solid #e2e8f0}}' +
            '</style></head><body><div class="shell">' +
            '<div class="head"><div><b>תצוגת CNC — ' + _esc(name || '') + '</b>' +
            '<div class="sub">אותה תצוגה כמו חלונית הייצוא · הגדרות לקריאה בלבד · לחיצה על חלק ברשימה או בהדמיה מדגישה אותו</div></div>' +
            '<span class="badge">קובץ ייצוא · לא ניתן לערוך</span></div>' +
            '<div class="body">' +
            '<div id="settings"></div>' +
            '<div class="mid"><div id="preview"></div><div id="list"></div></div>' +
            '<div id="wrap3d"><canvas id="c3d"></canvas>' +
            '<div class="hint3d">מידות כלליות במ״מ · נקודה כתומה = מיקום ציר · לחיצה בוחרת חלק</div>' +
            '<button type="button" id="doors">הסתר דלתות</button></div>' +
            '</div>' +
            '<div class="foot"><div class="sum" id="summary"></div></div>' +
            '</div>' +
            '<script type="application/json" id="cnc-data">' + json + '</script>' +
            '<script>(function(){\n' +
            '"use strict";\n' +
            'var DATA=JSON.parse(document.getElementById("cnc-data").textContent);\n' +
            'var UI={sel:0,hover:-1,side:"A",hideDoors:false,view:null};\n' +
            'function esc(s){return String(s==null?"":s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");}\n' +
            'function fmt(x){return String(Math.round(Number(x)*10)/10);}\n' +
            'function settingsHtml(){\n' +
            '  return DATA.settings.map(function(f){\n' +
            '    if(f.sec) return \'<div class="sec">\'+esc(f.sec)+\'</div>\';\n' +
            '    return \'<div class="row\'+(f.dim?" dim":"")+\'"><span>\'+esc(f.label)+\'</span><b>\'+esc(f.value)+\'</b></div>\';\n' +
            '  }).join("")+\'<div class="note">הערכים קפואים מזמן הייצוא. לא ניתן לשנות אותם בקובץ זה.</div>\';\n' +
            '}\n' +
            'function listHtml(){\n' +
            '  if(!DATA.panels.length) return \'<div style="padding:30px;text-align:center;color:#64748b;">לא נמצאו לוחות.</div>\';\n' +
            '  return \'<table><thead><tr>\'+["מזהה","חלק","אורך","רוחב","עובי","כמות","חומר","עיבוד"].map(function(h){return "<th>"+h+"</th>";}).join("")+\n' +
            '    \'</tr></thead><tbody>\'+DATA.panels.map(function(r,i){\n' +
            '      var work=[r.faceA.drills+r.faceB.drills? (r.faceA.drills+r.faceB.drills)+" קידוחים":"", r.faceA.grooves+r.faceB.grooves? (r.faceA.grooves+r.faceB.grooves)+" חריצים":"", r.twoSided?"2 פנים":"", r.shaped?"מעוצב":"", r.design?"חזית מעוצבת":""].filter(Boolean).join(" · ")||"—";\n' +
            '      var cls=(i===UI.sel?"sel":"")+(i===UI.hover?" hov":"");\n' +
            '      return \'<tr data-row="\'+i+\'" class="\'+cls+\'"><td style="font-family:monospace;direction:ltr;text-align:right;">\'+esc(r.id)+\n' +
            '        \'</td><td>\'+esc(r.name)+(r.notes.length?\' <span title="\'+esc(r.notes.join(" | "))+\'" style="color:#f59e0b;font-weight:700;">i</span>\':"")+\n' +
            '        \'</td><td>\'+fmt(r.L)+\'</td><td>\'+fmt(r.W)+\'</td><td>\'+fmt(r.T)+\'</td><td style="font-weight:700;">\'+r.qty+\n' +
            '        \'</td><td>\'+esc(r.matLabel)+\'</td><td style="color:#64748b;">\'+work+\'</td></tr>\';\n' +
            '    }).join("")+"</tbody></table>";\n' +
            '}\n' +
            'function previewHtml(){\n' +
            '  var r=DATA.panels[UI.sel]; if(!r) return "";\n' +
            '  if(UI.side==="B"&&!r.twoSided) UI.side="A";\n' +
            '  var face=UI.side==="B"?r.faceB:r.faceA;\n' +
            '  var bands=[r.band.y0,r.band.y1,r.band.x0,r.band.x1].filter(Boolean).length;\n' +
            '  var tabs=r.twoSided?\'<span style="display:flex;gap:4px;">\'+\n' +
            '    \'<button type="button" class="tab\'+(UI.side==="A"?" on":"")+\'" data-side="A">פנים A</button>\'+\n' +
            '    \'<button type="button" class="tab\'+(UI.side==="B"?" on":"")+\'" data-side="B">פנים B</button></span>\':"";\n' +
            '  var legend=face.legend.length?\'<div style="direction:ltr;text-align:right;font-family:monospace;font-size:.7rem;">\'+\n' +
            '    face.legend.map(function(x){return \'<div><span style="color:\'+x.c+\';">\'+esc(x.k)+\'</span> ×\'+x.n+\'</div>\';}).join("")+\'</div>\':"";\n' +
            '  var warns=(DATA.warnings||[]).concat((DATA.skipped||[]).map(function(s){return "לא יוצא: "+s;}));\n' +
            '  var wh=warns.length?\'<div class="warn"><h4>\'+warns.length+\' אזהרות</h4>\'+warns.map(function(s){return "<div>• "+esc(s)+"</div>";}).join("")+"</div>":\'<div class="ok">לא נמצאו אזהרות</div>\';\n' +
            '  return \'<div class="pv-main"><div class="pv-top"><b style="font-size:.86rem;">\'+esc(r.id)+" · "+esc(r.name)+\n' +
            '    \' <span style="font-weight:500;color:#64748b;">אורך \'+fmt(r.L)+" · רוחב "+fmt(r.W)+" · עובי "+fmt(r.T)+\'</span></b>\'+tabs+"</div>"+\n' +
            '    \'<div class="pv-svg">\'+(UI.side==="B"?r.svgB:r.svgA)+"</div></div>"+\n' +
            '    \'<div class="pv-side"><div>כמות: <b>\'+r.qty+"</b>"+(r.wings.length?" · "+esc(r.wings.join(" + ")):"")+"</div>"+\n' +
            '    "<div>חומר: "+esc(r.matLabel)+"</div><div>קנט: "+(bands?bands+" קצוות":"ללא")+"</div>"+legend+\n' +
            '    (r.notes.length?\'<div style="color:#b45309;">\'+r.notes.map(esc).join("<br>")+"</div>":"")+\n' +
            '    \'<div style="color:#94a3b8;font-size:.7rem;">X לאורך הסיבים · ראשית בפינה השמאלית-תחתונה · מבט על הפנים המעובדות</div>\'+wh+"</div>";\n' +
            '}\n' +
            'function render(){\n' +
            '  document.getElementById("settings").innerHTML=settingsHtml();\n' +
            '  document.getElementById("list").innerHTML=listHtml();\n' +
            '  document.getElementById("preview").innerHTML=previewHtml();\n' +
            '  var nestN=DATA.nests&&DATA.nests.length?(" · "+DATA.nests.length+" פלטות קינון"):"";\n' +
            '  document.getElementById("summary").textContent=DATA.total+" לוחות · "+DATA.unique+" ייחודיים · "+DATA.ops+" פעולות עיבוד"+nestN+" · "+\n' +
            '    DATA.stock.map(function(s){return s.matLabel+" "+s.T+\' מ"מ: \'+Number(s.area).toFixed(2)+\' מ"ר\';}).join(" · ");\n' +
            '  highlight();\n' +
            '}\n' +
            'function poseMatrix(pose){\n' +
            '  var m=new THREE.Matrix4(),ax=pose.ax,h=pose.half;\n' +
            '  m.makeBasis(new THREE.Vector3(ax[0][0],ax[0][1],ax[0][2]).multiplyScalar(h[0]/5),\n' +
            '    new THREE.Vector3(ax[1][0],ax[1][1],ax[1][2]).multiplyScalar(h[1]/5),\n' +
            '    new THREE.Vector3(ax[2][0],ax[2][1],ax[2][2]).multiplyScalar(h[2]/5));\n' +
            '  m.setPosition(pose.c[0]/10,pose.c[1]/10,pose.c[2]/10); return m;\n' +
            '}\n' +
            'function frame3d(v,resetDir){\n' +
            '  if(!v||!v.meshes.length)return;\n' +
            '  var box=new THREE.Box3(); v.meshes.forEach(function(mesh){box.expandByObject(mesh);}); box.expandByScalar(14);\n' +
            '  if(box.isEmpty())return;\n' +
            '  var center=box.getCenter(new THREE.Vector3());\n' +
            '  var radius=Math.max(box.getBoundingSphere(new THREE.Sphere()).radius,8);\n' +
            '  var fov=v.camera.fov*Math.PI/180, aspect=v.camera.aspect||1;\n' +
            '  var distV=radius/Math.sin(fov/2), hfov=2*Math.atan(Math.tan(fov/2)*aspect);\n' +
            '  var dist=Math.max(distV, radius/Math.sin(Math.max(hfov,.2)/2))*1.16;\n' +
            '  var dir=(!resetDir&&v.viewDir&&v.viewDir.lengthSq()>1e-6)?v.viewDir.clone():new THREE.Vector3(.72,.38,1);\n' +
            '  dir.normalize(); v.viewDir=dir.clone(); v.framing=true;\n' +
            '  v.camera.position.copy(center).add(dir.multiplyScalar(dist));\n' +
            '  v.camera.near=Math.max(.1,dist/80); v.camera.far=dist+radius*10;\n' +
            '  v.camera.lookAt(center); v.camera.updateProjectionMatrix();\n' +
            '  if(v.controls){v.controls.target.copy(center);v.controls.update();} v.framing=false;\n' +
            '}\n' +
            'function highlight(){\n' +
            '  var v=UI.view; if(!v)return;\n' +
            '  v.meshes.forEach(function(mesh){\n' +
            '    var row=mesh.userData.row;\n' +
            '    mesh.material=row===UI.hover?v.mats.hover:(row===UI.sel?v.mats.sel:(mesh.userData.baseMat||v.mats.idle));\n' +
            '  });\n' +
            '}\n' +
            'function applyDoors(){\n' +
            '  var v=UI.view; if(!v)return;\n' +
            '  v.meshes.forEach(function(mesh){mesh.visible=!(UI.hideDoors&&mesh.userData.door);});\n' +
            '  var btn=document.getElementById("doors");\n' +
            '  btn.textContent=UI.hideDoors?"הצג דלתות":"הסתר דלתות";\n' +
            '  btn.className=UI.hideDoors?"on":"";\n' +
            '}\n' +
            'function annoLabel(text){\n' +
            '  var canvas=document.createElement("canvas"); canvas.width=512; canvas.height=128;\n' +
            '  var g=canvas.getContext("2d"); g.clearRect(0,0,512,128);\n' +
            '  g.font="600 54px Arial,sans-serif"; g.textAlign="center"; g.textBaseline="middle";\n' +
            '  g.lineJoin="round"; g.lineWidth=14; g.strokeStyle="rgba(255,255,255,.92)";\n' +
            '  g.strokeText(text,256,64); g.fillStyle="#1c1917"; g.fillText(text,256,64);\n' +
            '  var sprite=new THREE.Sprite(new THREE.SpriteMaterial({map:new THREE.CanvasTexture(canvas),transparent:true,depthTest:false,depthWrite:false}));\n' +
            '  sprite.renderOrder=6; sprite.userData.wide=true; sprite.scale.set(18,4.5,1); return sprite;\n' +
            '}\n' +
            'function addAnno(v){\n' +
            '  var anno=new THREE.Group(); v.group.add(anno); v.anno=anno; v.labels=[];\n' +
            '  var box=new THREE.Box3(); v.meshes.forEach(function(m){box.expandByObject(m);}); if(box.isEmpty())return;\n' +
            '  var min=box.min,max=box.max,gap=8;\n' +
            '  function line(a,b,col){var geo=new THREE.BufferGeometry().setFromPoints([a,b]); var ln=new THREE.Line(geo,new THREE.LineBasicMaterial({color:col,depthTest:false})); ln.renderOrder=4; anno.add(ln);}\n' +
            '  function put(a,b,label,extA,extB){\n' +
            '    var dir=b.clone().sub(a),len=dir.length()||1; dir.multiplyScalar(1/len);\n' +
            '    var opening=Math.min(9,len*.22), mid=a.clone().lerp(b,.5);\n' +
            '    line(a,mid.clone().addScaledVector(dir,-opening),0x44403c); line(mid.clone().addScaledVector(dir,opening),b,0x44403c);\n' +
            '    var ref=Math.abs(dir.y)<.85?new THREE.Vector3(0,1,0):new THREE.Vector3(0,0,1);\n' +
            '    var side=new THREE.Vector3().crossVectors(dir,ref).normalize().multiplyScalar(1.15);\n' +
            '    line(a,a.clone().addScaledVector(dir,2.6).add(side),0x44403c); line(a,a.clone().addScaledVector(dir,2.6).sub(side),0x44403c);\n' +
            '    line(b,b.clone().addScaledVector(dir,-2.6).add(side),0x44403c); line(b,b.clone().addScaledVector(dir,-2.6).sub(side),0x44403c);\n' +
            '    function extend(from,to){var out=to.clone().sub(from),n=out.length()||1; line(from,to.clone().addScaledVector(out,1.8/n),0x78716c);}\n' +
            '    if(extA&&extB){extend(extA,a);extend(extB,b);} var sp=annoLabel(label); sp.position.copy(mid); anno.add(sp); v.labels.push(sp);\n' +
            '  }\n' +
            '  put(new THREE.Vector3(min.x,min.y,max.z+gap),new THREE.Vector3(max.x,min.y,max.z+gap),Math.round((max.x-min.x)*10)+"  רוחב",new THREE.Vector3(min.x,min.y,max.z),new THREE.Vector3(max.x,min.y,max.z));\n' +
            '  put(new THREE.Vector3(min.x-gap,min.y,max.z),new THREE.Vector3(min.x-gap,max.y,max.z),Math.round((max.y-min.y)*10)+"  גובה",new THREE.Vector3(min.x,min.y,max.z),new THREE.Vector3(min.x,max.y,max.z));\n' +
            '  put(new THREE.Vector3(max.x+gap,min.y,min.z),new THREE.Vector3(max.x+gap,min.y,max.z),Math.round((max.z-min.z)*10)+"  עומק",new THREE.Vector3(max.x,min.y,min.z),new THREE.Vector3(max.x,min.y,max.z));\n' +
            '  var shadow=new THREE.Mesh(new THREE.CircleGeometry(1,48),new THREE.MeshBasicMaterial({color:0x64748b,transparent:true,opacity:.16,depthWrite:false}));\n' +
            '  shadow.rotation.x=-Math.PI/2; shadow.position.set((min.x+max.x)/2,min.y-.2,(min.z+max.z)/2);\n' +
            '  shadow.scale.set(Math.max(8,(max.x-min.x)*.58),Math.max(6,(max.z-min.z)*.7),1); anno.add(shadow);\n' +
            '  var dotGeo=new THREE.SphereGeometry(.55,12,8), dotMat=new THREE.MeshBasicMaterial({color:0xc2410c,depthTest:false});\n' +
            '  DATA.panels.forEach(function(r){(r.hinges||[]).forEach(function(h){var d=new THREE.Mesh(dotGeo,dotMat); d.position.set(h[0]/10,h[1]/10,h[2]/10); d.renderOrder=5; anno.add(d);});});\n' +
            '}\n' +
            'function mount3d(){\n' +
            '  if(UI.view||typeof THREE==="undefined")return;\n' +
            '  var wrap=document.getElementById("wrap3d"), canvas=document.getElementById("c3d");\n' +
            '  var renderer=new THREE.WebGLRenderer({canvas:canvas,antialias:true,alpha:true});\n' +
            '  renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,2)); renderer.setClearColor(0x000000,0);\n' +
            '  renderer.shadowMap.enabled=true; renderer.shadowMap.type=THREE.PCFSoftShadowMap;\n' +
            '  var scene=new THREE.Scene(), camera=new THREE.PerspectiveCamera(35,1,1,5000);\n' +
            '  scene.add(new THREE.HemisphereLight(0xfff6ea,0xd5dee8,.72));\n' +
            '  var key=new THREE.DirectionalLight(0xfff7ee,.85); key.castShadow=true; key.shadow.mapSize.set(2048,2048); key.shadow.bias=-.0008; key.shadow.normalBias=1.2; scene.add(key); scene.add(key.target);\n' +
            '  var fill=new THREE.DirectionalLight(0xe7eef6,.45); fill.position.set(-80,30,40); scene.add(fill);\n' +
            '  var controls=(typeof THREE.OrbitControls==="function")?new THREE.OrbitControls(camera,canvas):null;\n' +
            '  if(controls){controls.enableDamping=true;controls.dampingFactor=.12;controls.addEventListener("start",function(){if(UI.view)UI.view.userMoved=true;});\n' +
            '    controls.addEventListener("change",function(){var v=UI.view;if(!v||v.framing)return;v.viewDir=v.camera.position.clone().sub(controls.target);if(v.viewDir.lengthSq()>1e-6)v.viewDir.normalize();});}\n' +
            '  var board={roughness:.72,metalness:.02};\n' +
            '  var mats={idle:new THREE.MeshStandardMaterial(Object.assign({color:0xf3eee6},board)),\n' +
            '    door:new THREE.MeshStandardMaterial(Object.assign({color:0xf7f4ee},board)),\n' +
            '    top:new THREE.MeshStandardMaterial(Object.assign({color:0xe7d7c0,roughness:.8,metalness:.02})),\n' +
            '    back:new THREE.MeshStandardMaterial(Object.assign({color:0xe4dcd2},board)),\n' +
            '    sel:new THREE.MeshStandardMaterial({color:0x4f46e5,emissive:0x312e81,roughness:.42,metalness:.04}),\n' +
            '    hover:new THREE.MeshStandardMaterial({color:0xf59e0b,emissive:0xb45309,roughness:.4,metalness:.02}),\n' +
            '    edge:new THREE.LineBasicMaterial({color:0x8d8274,transparent:true,opacity:.9})};\n' +
            '  var group=new THREE.Group(); scene.add(group);\n' +
            '  UI.view={renderer:renderer,scene:scene,camera:camera,controls:controls,group:group,mats:mats,key:key,meshes:[],labels:[]};\n' +
            '  function fit(){var w=wrap.clientWidth||340,h=wrap.clientHeight||400;renderer.setSize(w,h,false);camera.aspect=w/Math.max(1,h);camera.updateProjectionMatrix();frame3d(UI.view,false);}\n' +
            '  fit(); if(window.ResizeObserver) new ResizeObserver(fit).observe(wrap);\n' +
            '  (function loop(){var v=UI.view; if(!v)return; requestAnimationFrame(loop); if(controls)controls.update();\n' +
            '    if(v.labels&&v.labels.length){var dist=camera.position.distanceTo(controls?controls.target:new THREE.Vector3()); var k=Math.max(8,dist*.035);\n' +
            '      v.labels.forEach(function(s){var w=s.userData.wide?3.4:2.2;s.scale.set(k*w,k*.85,1);});}\n' +
            '    renderer.render(scene,camera);})();\n' +
            '  var geo=new THREE.BoxGeometry(1,1,1), edgeGeo=new THREE.EdgesGeometry(geo,1);\n' +
            '  DATA.panels.forEach(function(r,i){(r.poses||[]).forEach(function(pose){\n' +
            '    var base=(r.code==="DOOR"||r.code==="DRAWER_FRONT")?mats.door:(r.code==="BACK"?mats.back:((r.code==="DESK"||r.code==="SHELF"||r.code==="TOP"||r.code==="BOTTOM"||r.code==="SPLIT")?mats.top:mats.idle));\n' +
            '    var mesh=new THREE.Mesh(geo,base); mesh.matrix.copy(poseMatrix(pose)); mesh.matrixAutoUpdate=false;\n' +
            '    mesh.castShadow=true; mesh.receiveShadow=true; mesh.userData.row=i; mesh.userData.door=r.code==="DOOR"; mesh.userData.baseMat=base;\n' +
            '    var edge=new THREE.LineSegments(edgeGeo,mats.edge); edge.userData.edge=true; mesh.add(edge);\n' +
            '    group.add(mesh); UI.view.meshes.push(mesh);\n' +
            '  });});\n' +
            '  addAnno(UI.view); if(UI.view.meshes.length) frame3d(UI.view,true);\n' +
            '  var down=null;\n' +
            '  canvas.addEventListener("pointerdown",function(e){down=[e.clientX,e.clientY];});\n' +
            '  canvas.addEventListener("pointerup",function(e){\n' +
            '    if(!down||Math.hypot(e.clientX-down[0],e.clientY-down[1])>5)return;\n' +
            '    var rect=canvas.getBoundingClientRect();\n' +
            '    var ndc=new THREE.Vector2(((e.clientX-rect.left)/rect.width)*2-1,-((e.clientY-rect.top)/rect.height)*2+1);\n' +
            '    var ray=new THREE.Raycaster(); ray.setFromCamera(ndc,camera);\n' +
            '    var hits=ray.intersectObjects(UI.view.meshes.filter(function(m){return m.visible;}),false);\n' +
            '    if(!hits.length)return; UI.sel=hits[0].object.userData.row; UI.side="A"; UI.hover=-1; render();\n' +
            '    var tr=document.querySelector(\'#list [data-row="\'+UI.sel+\'"]\'); if(tr&&tr.scrollIntoView)tr.scrollIntoView({block:"nearest"});\n' +
            '  });\n' +
            '}\n' +
            'document.getElementById("doors").onclick=function(){UI.hideDoors=!UI.hideDoors;applyDoors();};\n' +
            'document.body.addEventListener("click",function(e){\n' +
            '  var row=e.target.closest&&e.target.closest("[data-row]");\n' +
            '  if(row){UI.sel=Number(row.getAttribute("data-row"));UI.hover=-1;UI.side="A";render();return;}\n' +
            '  var side=e.target.closest&&e.target.closest("[data-side]");\n' +
            '  if(side){UI.side=side.getAttribute("data-side");render();}\n' +
            '});\n' +
            'document.body.addEventListener("mouseover",function(e){\n' +
            '  var row=e.target.closest&&e.target.closest("[data-row]");\n' +
            '  var next=row?Number(row.getAttribute("data-row")):-1; if(next===UI.hover)return; UI.hover=next; highlight();\n' +
            '  if(row){ var trs=document.querySelectorAll("#list tr[data-row]"); for(var i=0;i<trs.length;i++){trs[i].classList.toggle("hov",Number(trs[i].getAttribute("data-row"))===UI.hover&&Number(trs[i].getAttribute("data-row"))!==UI.sel);} }\n' +
            '});\n' +
            'document.body.addEventListener("mouseout",function(e){\n' +
            '  var row=e.target.closest&&e.target.closest("[data-row]"); if(!row)return;\n' +
            '  var to=e.relatedTarget&&e.relatedTarget.closest&&e.relatedTarget.closest("[data-row]"); if(to===row)return;\n' +
            '  UI.hover=-1; highlight();\n' +
            '  var trs=document.querySelectorAll("#list tr[data-row]"); for(var i=0;i<trs.length;i++) trs[i].classList.remove("hov");\n' +
            '});\n' +
            'mount3d(); applyDoors(); render();\n' +
            '})();</' + 'script></body></html>';
    }
    function _toast(msg, ms) {
        if (typeof _showToast === 'function') { _showToast(msg, ms || 4000); return; }
        if (X3().toast) X3().toast(msg);
    }

    function _applyRunnerSystemToCfg(cfg) {
        if (!cfg || typeof window._cncGetRunnerSystem !== 'function') return cfg;
        const s = window._cncGetRunnerSystem(cfg.runnerSystem);
        if (!s) return cfg;
        if (s.holeDia != null) cfg.runnerHoleDia = s.holeDia;
        if (s.holeDepth != null) cfg.runnerHoleDepth = s.holeDepth;
        if (s.frontInset != null) cfg.runnerInsetFront = s.frontInset;
        if (s.rearInset != null) cfg.runnerInsetRear = s.rearInset;
        return cfg;
    }
    function _settingsHtml() {
        const c = UI.cfg;
        const inputCss = 'width:74px;padding:4px 6px;border:1px solid #cbd5e1;border-radius:6px;font:inherit;font-size:.8rem;text-align:center;direction:ltr;';
        const runnerNote = (typeof window._cncGetRunnerSystem === 'function')
            ? window._cncGetRunnerSystem(c.runnerSystem)
            : null;
        return FIELDS.map(function(f) {
            if (f.sec) return '<div style="font-weight:800;font-size:.8rem;color:#4f46e5;margin:12px 0 4px;">' + f.sec + '</div>';
            const dim = (f.groove && c.backMode !== 'groove') ? 'opacity:.4;pointer-events:none;' : '';
            let ctl;
            if (f.check) {
                ctl = '<input type="checkbox" data-cnc="' + f.k + '"' + (c[f.k] ? ' checked' : '') + ' style="width:16px;height:16px;cursor:pointer;">';
            } else if (f.opts) {
                let optsList = f.opts;
                if (optsList === 'runners') {
                    optsList = (typeof window._cncRunnerSystemOptions === 'function')
                        ? window._cncRunnerSystemOptions()
                        : [['generic_side', 'כללי — מסילת צד']];
                }
                ctl = '<select data-cnc="' + f.k + '" style="max-width:168px;padding:4px 6px;border:1px solid #cbd5e1;border-radius:6px;font:inherit;font-size:.72rem;">' +
                    optsList.map(function(o) { return '<option value="' + o[0] + '"' + (String(c[f.k]) === String(o[0]) ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select>';
            } else {
                ctl = '<input type="number" data-cnc="' + f.k + '" value="' + c[f.k] + '" min="0" step="' + (f.step || 1) + '" style="' + inputCss + '">';
            }
            let extra = '';
            if (f.k === 'runnerSystem' && runnerNote && runnerNote.notes) {
                extra = '<div style="font-size:.66rem;color:#64748b;line-height:1.4;margin:-2px 0 6px;padding:0 2px;">' +
                    _esc(runnerNote.notes) +
                    (runnerNote.source ? ' <span style="color:#94a3b8;">(' + _esc(runnerNote.source) + ')</span>' : '') +
                    '</div>';
            }
            return '<label style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:3px 0;font-size:.78rem;color:#334155;' + dim + '">' +
                '<span>' + f.label + '</span>' + ctl + '</label>' + extra;
        }).join('') +
            '<button type="button" id="cnc-reset" style="margin-top:12px;width:100%;padding:6px;border:1px solid #cbd5e1;background:#fff;border-radius:7px;font:inherit;font-size:.76rem;color:#475569;cursor:pointer;">החזר ברירות מחדל</button>' +
            '<div style="font-size:.7rem;color:#94a3b8;margin-top:8px;line-height:1.5;">כל המידות במ"מ. ההגדרות נשמרות במכשיר זה. תבניות מסילות לפי מפרטי יצרן נפוצים — יש לאמת מול דף ההרכבה של הדגם המדויק.</div>';
    }
    function _listHtml() {
        const res = UI.result;
        if (!res.panels.length) return '<div style="padding:30px;text-align:center;color:#64748b;">לא נמצאו לוחות לייצוא.</div>';
        const th = 'position:sticky;top:0;background:#f1f5f9;padding:6px 8px;text-align:right;font-size:.72rem;color:#475569;font-weight:700;';
        const td = 'padding:5px 8px;font-size:.78rem;border-bottom:1px solid #f1f5f9;white-space:nowrap;';
        return '<table style="width:100%;border-collapse:collapse;"><thead><tr>' +
            ['מזהה', 'חלק', 'אורך', 'רוחב', 'עובי', 'כמות', 'חומר', 'עיבוד'].map(function(h) { return '<th style="' + th + '">' + h + '</th>'; }).join('') +
            '</tr></thead><tbody>' + res.panels.map(function(r, i) {
                const dr = r.faces.A.drills.length + r.faces.B.drills.length, gr = r.faces.A.grooves.length + r.faces.B.grooves.length;
                const pk = r.faces.A.pockets.length + r.faces.B.pockets.length;
                const work = [dr ? dr + ' קידוחים' : '', gr ? gr + ' חריצים' : '', pk ? pk + ' כיסים' : '', r.twoSided ? '2 פנים' : '',
                    r.shaped ? 'מעוצב' : '', r.design ? 'חזית מעוצבת' : ''].filter(Boolean).join(' · ') || '—';
                return '<tr data-cnc-row="' + i + '" style="cursor:pointer;' + (i === UI.sel ? 'background:#eef2ff;' : '') + '">' +
                    '<td style="' + td + 'font-family:monospace;direction:ltr;text-align:right;">' + r.id + '</td>' +
                    '<td style="' + td + '">' + _esc(r.name) + (r.notes.length ? ' <i class="fa-solid fa-circle-info" style="color:#f59e0b;" title="' + _esc(r.notes.join(' | ')) + '"></i>' : '') + '</td>' +
                    '<td style="' + td + '">' + _fmt(r.L) + '</td><td style="' + td + '">' + _fmt(r.W) + '</td><td style="' + td + '">' + _fmt(r.T) + '</td>' +
                    '<td style="' + td + 'font-weight:700;">' + r.qty + '</td>' +
                    '<td style="' + td + '">' + _esc(r.matLabel) + '</td>' +
                    '<td style="' + td + 'color:#64748b;">' + work + '</td></tr>';
            }).join('') + '</tbody></table>';
    }
    function _previewHtml() {
        const res = UI.result, r = res.panels[UI.sel];
        if (!r) return '';
        if (UI.side === 'B' && !r.twoSided) UI.side = 'A';
        const tab = function(s, label) {
            const on = UI.side === s;
            return '<button type="button" data-cnc-side="' + s + '" style="border:0;border-radius:6px;padding:3px 10px;font:inherit;font-size:.74rem;font-weight:700;cursor:pointer;' +
                'background:' + (on ? '#4f46e5' : '#e2e8f0') + ';color:' + (on ? '#fff' : '#475569') + ';">' + label + '</button>';
        };
        const f = r.faces[UI.side];
        const legend = [];
        const seen = {};
        f.drills.forEach(function(d) { const k = _drillLayer(d); if (!seen[k]) { seen[k] = 0; legend.push(k); } seen[k]++; });
        f.grooves.forEach(function(g) { const k = _grooveLayer(g); if (!seen[k]) { seen[k] = 0; legend.push(k); } seen[k]++; });
        f.pockets.forEach(function(pk) { const k = _pocketLayer(pk); if (!seen[k]) { seen[k] = 0; legend.push(k); } seen[k]++; });
        const bands = [r.band.y0, r.band.y1, r.band.x0, r.band.x1].filter(Boolean).length;
        return '<div style="flex:1;min-width:0;display:flex;flex-direction:column;">' +
                '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;">' +
                    '<b style="font-size:.86rem;color:#0f172a;">' + r.id + ' · ' + _esc(r.name) +
                        ' <span style="font-weight:500;color:#64748b;">אורך ' + _fmt(r.L) + ' · רוחב ' + _fmt(r.W) + ' · עובי ' + _fmt(r.T) + '</span></b>' +
                    (r.twoSided ? '<span style="display:flex;gap:4px;">' + tab('A', 'פנים A') + tab('B', 'פנים B') + '</span>' : '') +
                '</div>' +
                '<div style="flex:1;min-height:0;background:#fff;border:1px solid #e2e8f0;border-radius:8px;padding:6px;">' + _svg(r, UI.side) + '</div>' +
            '</div>' +
            '<div style="width:250px;flex-shrink:0;overflow:auto;font-size:.74rem;color:#475569;line-height:1.7;">' +
                '<div>כמות: <b>' + r.qty + '</b>' + (r.wings.length ? ' · ' + _esc(r.wings.map(_wingLabel).join(' + ')) : '') + '</div>' +
                (r.roomPos ? '<div>מיקום בחדר: X ' + r.roomPos.x + ' · Y ' + r.roomPos.y + ' · Z ' + r.roomPos.z + ' מ״מ</div>' : '') +
                ((r.spaceJoins && r.spaceJoins.length) ? '<div>חיבור התקנה: ' + _esc(r.spaceJoins.map(function(j) { return (j.partnerUnit || '') + (j.screws ? (' · ' + j.screws + ' ברגים') : ''); }).join(' | ')) + '</div>' : '') +
                '<div>חומר: ' + _esc(r.matLabel) + '</div>' +
                '<div>קנט: ' + (bands ? bands + ' קצוות' : 'ללא') + '</div>' +
                (legend.length ? '<div style="direction:ltr;text-align:right;font-family:monospace;font-size:.7rem;">' +
                    legend.map(function(k) { return '<div><span style="color:' + _svgColor(k) + ';">' + k + '</span> ×' + seen[k] + '</div>'; }).join('') + '</div>' : '') +
                (r.notes.length ? '<div style="color:#b45309;">' + r.notes.map(_esc).join('<br>') + '</div>' : '') +
                '<div style="color:#94a3b8;font-size:.7rem;">X לאורך הסיבים · ראשית בפינה השמאלית-תחתונה · מבט על הפנים המעובדות</div>' +
                _warningsHtml() +
            '</div>';
    }
    function _warningsHtml() {
        const res = UI.result;
        const items = res.warnings.concat(res.skipped.map(function(s) { return 'לא יוצא: ' + s; }));
        if (!items.length) return '<div style="font-size:.76rem;color:#16a34a;margin-top:10px;"><i class="fa-solid fa-circle-check"></i> לא נמצאו אזהרות</div>';
        return '<div style="margin-top:10px;background:#fffbeb;border:1px solid #fde68a;border-radius:8px;padding:8px 10px;max-height:150px;overflow:auto;">' +
            '<div style="font-weight:800;font-size:.76rem;color:#b45309;margin-bottom:4px;"><i class="fa-solid fa-triangle-exclamation"></i> ' + items.length + ' אזהרות (נכתבות גם ל-README)</div>' +
            items.map(function(s) { return '<div style="font-size:.72rem;color:#92400e;line-height:1.5;">• ' + _esc(s) + '</div>'; }).join('') + '</div>';
    }
    function _render(part) {
        const m = document.getElementById('cnc-export-modal');
        if (!m) return;
        const res = UI.result;
        if (!part || part === 'settings') m.querySelector('#cnc-settings').innerHTML = _settingsHtml();
        m.querySelector('#cnc-list').innerHTML = _listHtml();
        m.querySelector('#cnc-preview').innerHTML = _previewHtml() || _warningsHtml();
        const ops = res.panels.reduce(function(s, r) {
            return s + r.qty * (r.faces.A.drills.length + r.faces.B.drills.length + r.faces.A.grooves.length + r.faces.B.grooves.length +
                r.faces.A.pockets.length + r.faces.B.pockets.length);
        }, 0);
        const nestN = (res.nests && res.nests.length) ? (' · ' + res.nests.length + ' פלטות קינון') : '';
        const scopeHint = (UI.cfg && UI.cfg.exportScope === 'order')
            ? ' · ייצוא: כל ההזמנה'
            : ((UI.cfg && UI.cfg.exportScope === 'spaceGroup') ? ' · ייצוא: קבוצת מרחב כיחידה אחת' : '');
        m.querySelector('#cnc-summary').textContent = res.total + ' לוחות · ' + res.panels.length + ' ייחודיים · ' + ops + ' פעולות עיבוד' + nestN + scopeHint + ' · ' +
            res.stock.map(function(s) { return s.matLabel + ' ' + s.T + ' מ"מ: ' + s.area.toFixed(2) + ' מ"ר'; }).join(' · ');
        m.querySelector('#cnc-download').disabled = !res.panels.length;
        _sync3d();
    }
    function _mount3d() {
        if (UI.view || typeof THREE === 'undefined') return;
        const wrap = document.getElementById('cnc-3d-wrap');
        const canvas = document.getElementById('cnc-3d');
        if (!wrap || !canvas) return;
        const renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true, alpha: true });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        renderer.setClearColor(0x000000, 0);
        renderer.shadowMap.enabled = true;
        renderer.shadowMap.type = THREE.PCFSoftShadowMap;
        const scene = new THREE.Scene();
        const camera = new THREE.PerspectiveCamera(35, 1, 1, 5000);
        scene.add(new THREE.HemisphereLight(0xfff6ea, 0xd5dee8, 0.72));
        const key = new THREE.DirectionalLight(0xfff7ee, 0.85);
        key.castShadow = true;
        key.shadow.mapSize.set(2048, 2048);
        key.shadow.bias = -0.0008;
        key.shadow.normalBias = 1.2;
        scene.add(key);
        scene.add(key.target);
        const fill = new THREE.DirectionalLight(0xe7eef6, 0.45);
        fill.position.set(-80, 30, 40);
        scene.add(fill);
        const controls = (typeof THREE.OrbitControls === 'function')
            ? new THREE.OrbitControls(camera, canvas) : null;
        if (controls) {
            controls.enableDamping = true;
            controls.dampingFactor = 0.12;
            controls.addEventListener('start', function() { if (UI.view) UI.view.userMoved = true; });
            controls.addEventListener('change', function() {
                const view = UI.view;
                if (!view || view.framing) return;
                view.viewDir = view.camera.position.clone().sub(controls.target);
                if (view.viewDir.lengthSq() > 1e-6) view.viewDir.normalize();
            });
        }
        const board = { roughness: 0.72, metalness: 0.02 };
        const mats = {
            idle: new THREE.MeshStandardMaterial(Object.assign({ color: 0xf3eee6 }, board)),
            door: new THREE.MeshStandardMaterial(Object.assign({ color: 0xf7f4ee }, board)),
            top: new THREE.MeshStandardMaterial(Object.assign({ color: 0xe7d7c0, roughness: 0.8, metalness: 0.02 })),
            back: new THREE.MeshStandardMaterial(Object.assign({ color: 0xe4dcd2 }, board)),
            sel: new THREE.MeshStandardMaterial({ color: 0x4f46e5, emissive: 0x312e81, roughness: 0.42, metalness: 0.04 }),
            hover: new THREE.MeshStandardMaterial({ color: 0xf59e0b, emissive: 0xb45309, roughness: 0.4, metalness: 0.02 }),
            edge: new THREE.LineBasicMaterial({ color: 0x8d8274, transparent: true, opacity: 0.9 })
        };
        const group = new THREE.Group();
        scene.add(group);
        UI.view = { renderer: renderer, scene: scene, camera: camera, controls: controls, group: group, mats: mats, key: key, token: '', meshes: [] };
        const fit = function() {
            const w = wrap.clientWidth || 340, h = wrap.clientHeight || 400;
            renderer.setSize(w, h, false);
            camera.aspect = w / Math.max(1, h);
            camera.updateProjectionMatrix();
            _frame3d(UI.view, false);
        };
        fit();
        UI.view.fit = fit;
        if (window.ResizeObserver) UI.view.ro = new ResizeObserver(fit);
        if (UI.view.ro) UI.view.ro.observe(wrap);
        const loop = function() {
            if (!UI.view) return;
            UI.view.raf = requestAnimationFrame(loop);
            if (controls) controls.update();
            if (UI.view.labels && UI.view.labels.length) {
                const dist = camera.position.distanceTo(controls ? controls.target : new THREE.Vector3());
                const k = Math.max(8, dist * 0.035);
                UI.view.labels.forEach(function(s) {
                    const w = s.userData.wide ? 3.4 : 2.2;
                    s.scale.set(k * w, k * 0.85, 1);
                });
            }
            renderer.render(scene, camera);
        };
        loop();
        let down = null;
        canvas.addEventListener('pointerdown', function(e) { down = [e.clientX, e.clientY]; });
        canvas.addEventListener('pointerup', function(e) {
            if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5) return;
            const rect = canvas.getBoundingClientRect();
            const ndc = new THREE.Vector2(
                ((e.clientX - rect.left) / rect.width) * 2 - 1,
                -((e.clientY - rect.top) / rect.height) * 2 + 1
            );
            const ray = new THREE.Raycaster();
            ray.setFromCamera(ndc, camera);
            const hits = ray.intersectObjects(UI.view.meshes.filter(function(mesh) { return mesh.visible; }), false);
            if (!hits.length) return;
            UI.sel = hits[0].object.userData.row;
            UI.side = 'A';
            UI.hover = -1;
            _render('data');
            const tr = document.querySelector('#cnc-list [data-cnc-row="' + UI.sel + '"]');
            if (tr && tr.scrollIntoView) tr.scrollIntoView({ block: 'nearest' });
        });
    }
    function _poseMatrix(pose) {
        const m = new THREE.Matrix4();
        const ax = pose.ax, h = pose.half;
        m.makeBasis(
            new THREE.Vector3(ax[0][0], ax[0][1], ax[0][2]).multiplyScalar(h[0] / 5),
            new THREE.Vector3(ax[1][0], ax[1][1], ax[1][2]).multiplyScalar(h[1] / 5),
            new THREE.Vector3(ax[2][0], ax[2][1], ax[2][2]).multiplyScalar(h[2] / 5)
        );
        m.setPosition(pose.c[0] / 10, pose.c[1] / 10, pose.c[2] / 10);
        return m;
    }
    // Frame the cabinet to the 3D pane. Keeps the current viewing angle after the first fit.
    function _frame3d(v, resetDir) {
        if (!v || !v.meshes.length) return;
        const box = new THREE.Box3();
        v.meshes.forEach(function(mesh) { box.expandByObject(mesh); });
        box.expandByScalar(14);
        if (box.isEmpty()) return;
        const center = box.getCenter(new THREE.Vector3());
        const radius = Math.max(box.getBoundingSphere(new THREE.Sphere()).radius, 8);
        const fov = v.camera.fov * Math.PI / 180;
        const aspect = v.camera.aspect || 1;
        const distV = radius / Math.sin(fov / 2);
        const hfov = 2 * Math.atan(Math.tan(fov / 2) * aspect);
        const distH = radius / Math.sin(Math.max(hfov, 0.2) / 2);
        const dist = Math.max(distV, distH) * 1.16;
        let dir = (!resetDir && v.viewDir && v.viewDir.lengthSq() > 1e-6) ? v.viewDir.clone() : new THREE.Vector3(0.72, 0.38, 1);
        dir.normalize();
        v.viewDir = dir.clone();
        v.framing = true;
        v.camera.position.copy(center).add(dir.multiplyScalar(dist));
        v.camera.near = Math.max(0.1, dist / 80);
        v.camera.far = dist + radius * 10;
        v.camera.lookAt(center);
        v.camera.updateProjectionMatrix();
        if (v.controls) { v.controls.target.copy(center); v.controls.update(); }
        v.framing = false;
        _fitShadow(v);
    }
    function _fitShadow(v) {
        if (!v.key || !v.meshes.length) return;
        const box = new THREE.Box3();
        v.meshes.forEach(function(mesh) { box.expandByObject(mesh); });
        if (box.isEmpty()) return;
        const c = box.getCenter(new THREE.Vector3());
        const s = box.getSize(new THREE.Vector3());
        const r = Math.max(s.x, s.y, s.z) * 0.72;
        v.key.position.set(c.x + s.x * 0.15, c.y + s.y * 0.9, c.z + s.z * 1.1);
        v.key.target.position.copy(c);
        v.key.target.updateMatrixWorld();
        const cam = v.key.shadow.camera;
        cam.left = cam.bottom = -r;
        cam.right = cam.top = r;
        cam.near = 1;
        cam.far = r * 5;
        cam.updateProjectionMatrix();
    }
    function _clearAnno(v) {
        if (!v || !v.anno) return;
        const seen = [];
        v.anno.traverse(function(o) {
            if (o.geometry && seen.indexOf(o.geometry) < 0) { seen.push(o.geometry); o.geometry.dispose(); }
            if (o.material) {
                const mats = Array.isArray(o.material) ? o.material : [o.material];
                mats.forEach(function(mat) {
                    if (seen.indexOf(mat) >= 0) return;
                    seen.push(mat);
                    if (mat.map) mat.map.dispose();
                    mat.dispose();
                });
            }
        });
        v.group.remove(v.anno);
        v.anno = null;
        v.labels = [];
    }
    function _annoLabel(text) {
        const canvas = document.createElement('canvas');
        canvas.width = 512;
        canvas.height = 128;
        const g = canvas.getContext('2d');
        g.clearRect(0, 0, canvas.width, canvas.height);
        g.font = '600 54px Arial, sans-serif';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.lineJoin = 'round';
        g.lineWidth = 14;
        g.strokeStyle = 'rgba(255,255,255,0.92)';
        g.strokeText(text, canvas.width / 2, canvas.height / 2);
        g.fillStyle = '#1c1917';
        g.fillText(text, canvas.width / 2, canvas.height / 2);
        const tex = new THREE.CanvasTexture(canvas);
        const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false }));
        sprite.renderOrder = 6;
        sprite.userData.wide = true;
        sprite.scale.set(18, 4.5, 1);
        return sprite;
    }
    function _annoLine(group, a, b, color) {
        const geo = new THREE.BufferGeometry().setFromPoints([a, b]);
        const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: color, depthTest: false }));
        line.renderOrder = 4;
        group.add(line);
    }
    function _add3dAnno(v) {
        _clearAnno(v);
        if (!v.meshes.length) return;
        const anno = new THREE.Group();
        v.group.add(anno);
        v.anno = anno;
        v.labels = [];
        const box = new THREE.Box3();
        v.meshes.forEach(function(mesh) { box.expandByObject(mesh); });
        if (box.isEmpty()) return;
        const min = box.min, max = box.max;
        const gap = 8;
        const dim = 0x44403c;
        const ext = 0x78716c;
        const put = function(a, b, label, extA, extB) {
            const dir = b.clone().sub(a);
            const len = dir.length() || 1;
            dir.multiplyScalar(1 / len);
            const opening = Math.min(9, len * 0.22);
            const mid = a.clone().lerp(b, 0.5);
            _annoLine(anno, a, mid.clone().addScaledVector(dir, -opening), dim);
            _annoLine(anno, mid.clone().addScaledVector(dir, opening), b, dim);
            const ref = Math.abs(dir.y) < 0.85 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 0, 1);
            const side = new THREE.Vector3().crossVectors(dir, ref).normalize().multiplyScalar(1.15);
            _annoLine(anno, a, a.clone().addScaledVector(dir, 2.6).add(side), dim);
            _annoLine(anno, a, a.clone().addScaledVector(dir, 2.6).sub(side), dim);
            _annoLine(anno, b, b.clone().addScaledVector(dir, -2.6).add(side), dim);
            _annoLine(anno, b, b.clone().addScaledVector(dir, -2.6).sub(side), dim);
            const extend = function(from, to) {
                const out = to.clone().sub(from);
                const n = out.length() || 1;
                _annoLine(anno, from, to.clone().addScaledVector(out, 1.8 / n), ext);
            };
            if (extA && extB) { extend(extA, a); extend(extB, b); }
            const sprite = _annoLabel(label);
            sprite.position.copy(mid);
            anno.add(sprite);
            v.labels.push(sprite);
        };
        const wMm = Math.round((max.x - min.x) * 10);
        const hMm = Math.round((max.y - min.y) * 10);
        const dMm = Math.round((max.z - min.z) * 10);
        put(new THREE.Vector3(min.x, min.y, max.z + gap), new THREE.Vector3(max.x, min.y, max.z + gap), wMm + '  רוחב',
            new THREE.Vector3(min.x, min.y, max.z), new THREE.Vector3(max.x, min.y, max.z));
        put(new THREE.Vector3(min.x - gap, min.y, max.z), new THREE.Vector3(min.x - gap, max.y, max.z), hMm + '  גובה',
            new THREE.Vector3(min.x, min.y, max.z), new THREE.Vector3(min.x, max.y, max.z));
        put(new THREE.Vector3(max.x + gap, min.y, min.z), new THREE.Vector3(max.x + gap, min.y, max.z), dMm + '  עומק',
            new THREE.Vector3(max.x, min.y, min.z), new THREE.Vector3(max.x, min.y, max.z));

        const shadow = new THREE.Mesh(
            new THREE.CircleGeometry(1, 48),
            new THREE.MeshBasicMaterial({ color: 0x64748b, transparent: true, opacity: 0.16, depthWrite: false })
        );
        shadow.rotation.x = -Math.PI / 2;
        shadow.position.set((min.x + max.x) / 2, min.y - 0.2, (min.z + max.z) / 2);
        shadow.scale.set(Math.max(8, (max.x - min.x) * 0.58), Math.max(6, (max.z - min.z) * 0.7), 1);
        shadow.renderOrder = 0;
        anno.add(shadow);

        const dotGeo = new THREE.SphereGeometry(0.55, 12, 8);
        const dotMat = new THREE.MeshBasicMaterial({ color: 0xc2410c, depthTest: false });
        UI.result.panels.forEach(function(r) {
            (r.hinges || []).forEach(function(h) {
                const dot = new THREE.Mesh(dotGeo, dotMat);
                dot.position.set(h[0] / 10, h[1] / 10, h[2] / 10);
                dot.renderOrder = 5;
                anno.add(dot);
            });
        });
    }
    function _clearFrontPreviews(v) {
        if (!v || !v.frontPreviews) return;
        v.frontPreviews.forEach(function(g) {
            g.traverse(function(c) {
                if (c.geometry) c.geometry.dispose();
                if (c.material && c.material !== v.mats.door) {
                    if (Array.isArray(c.material)) c.material.forEach(function(m) { if (m && m !== v.mats.door) m.dispose(); });
                    else c.material.dispose();
                }
            });
        });
        v.frontPreviews = [];
    }
    function _sync3d() {
        _mount3d();
        const v = UI.view;
        if (!v || !UI.result) return;
        const token = UI.result.panels.map(function(r) {
            return r.id + ':' + (r.design || '') + ':' + (r.poses || []).map(function(p) { return p.c.map(function(n) { return Math.round(n); }).join(','); }).join(';') +
                '#' + (r.hinges || []).map(function(h) { return h.map(function(n) { return Math.round(n); }).join(','); }).join(';');
        }).join('|');
        if (token !== v.token) {
            const refit = !v.token;
            v.token = token;
            _clearAnno(v);
            _clearFrontPreviews(v);
            while (v.group.children.length) v.group.remove(v.group.children[0]);
            v.meshes = [];
            v.frontPreviews = [];
            if (v.boxGeo) v.boxGeo.dispose();
            if (v.edgeGeo) v.edgeGeo.dispose();
            const geo = new THREE.BoxGeometry(1, 1, 1);
            const edgeGeo = new THREE.EdgesGeometry(geo, 1);
            v.boxGeo = geo;
            v.edgeGeo = edgeGeo;
            UI.result.panels.forEach(function(r, i) {
                (r.poses || []).forEach(function(pose) {
                    const base = (r.code === 'DOOR' || r.code === 'DRAWER_FRONT') ? v.mats.door
                        : (r.code === 'BACK' ? v.mats.back
                            : (r.code === 'DESK' || r.code === 'SHELF' || r.code === 'TOP' || r.code === 'BOTTOM' || r.code === 'SPLIT' ? v.mats.top : v.mats.idle));
                    const mesh = new THREE.Mesh(geo, base);
                    mesh.matrix.copy(_poseMatrix(pose));
                    mesh.matrixAutoUpdate = false;
                    mesh.castShadow = true;
                    mesh.receiveShadow = true;
                    mesh.userData.row = i;
                    mesh.userData.door = r.code === 'DOOR';
                    mesh.userData.baseMat = base;
                    const edge = new THREE.LineSegments(edgeGeo, v.mats.edge);
                    edge.userData.edge = true;
                    mesh.add(edge);
                    v.group.add(mesh);
                    v.meshes.push(mesh);
                    if (pose.fd && window.FrontDesign && typeof window.FrontDesign.buildPreview === 'function') {
                        try {
                            const fd = pose.fd;
                            const prev = window.FrontDesign.buildPreview(THREE, fd.spec, fd.w, fd.h,
                                { openSide: fd.openSide, tile: fd.tile || undefined }, v.mats.door);
                            const fm = new THREE.Matrix4().makeBasis(
                                new THREE.Vector3(fd.r[0], fd.r[1], fd.r[2]),
                                new THREE.Vector3(fd.u[0], fd.u[1], fd.u[2]),
                                new THREE.Vector3(fd.f[0], fd.f[1], fd.f[2])
                            ).setPosition(fd.o[0], fd.o[1], fd.o[2]);
                            prev.matrix.copy(fm);
                            prev.matrixAutoUpdate = false;
                            prev.userData.door = r.code === 'DOOR';
                            v.group.add(prev);
                            v.frontPreviews.push(prev);
                        } catch (e) { console.warn('[cnc 3d frontDesign]', e); }
                    }
                });
            });
            _add3dAnno(v);
            if (v.meshes.length) _frame3d(v, refit || !v.userMoved);
        }
        _highlight3d();
        _apply3dDoors();
    }
    function _apply3dDoors() {
        const v = UI.view;
        if (!v) return;
        v.meshes.forEach(function(mesh) { mesh.visible = !(UI.hideDoors && mesh.userData.door); });
        (v.frontPreviews || []).forEach(function(g) { g.visible = !(UI.hideDoors && g.userData.door); });
        const btn = document.getElementById('cnc-3d-doors');
        if (!btn) return;
        btn.innerHTML = '<i class="fa-solid fa-door-open" style="margin-left:6px;"></i>' + (UI.hideDoors ? 'הצג דלתות' : 'הסתר דלתות');
        btn.style.background = UI.hideDoors ? '#4f46e5' : 'rgba(255,255,255,.94)';
        btn.style.color = UI.hideDoors ? '#fff' : '#44403c';
    }
    function _highlight3d() {
        const v = UI.view;
        if (!v) return;
        v.meshes.forEach(function(mesh) {
            const row = mesh.userData.row;
            mesh.material = row === UI.hover ? v.mats.hover : (row === UI.sel ? v.mats.sel : (mesh.userData.baseMat || v.mats.idle));
        });
    }
    function _dispose3d() {
        const v = UI.view;
        if (!v) return;
        _clearAnno(v);
        _clearFrontPreviews(v);
        if (v.raf) cancelAnimationFrame(v.raf);
        if (v.ro) v.ro.disconnect();
        if (v.boxGeo) v.boxGeo.dispose();
        if (v.edgeGeo) v.edgeGeo.dispose();
        if (v.controls) v.controls.dispose();
        v.renderer.dispose();
        Object.keys(v.mats).forEach(function(k) { v.mats[k].dispose(); });
        UI.view = null;
    }
    function _recompute(part) {
        try {
            UI.result = _build(UI.cfg);
            if (UI.sel >= UI.result.panels.length) UI.sel = 0;
            _render(part);
        } catch (e) {
            console.error('[cnc]', e);
            const m = document.getElementById('cnc-export-modal');
            if (m) m.querySelector('#cnc-list').innerHTML = '<div style="padding:30px;color:#b91c1c;">חישוב הלוחות נכשל: ' + _esc(e && e.message ? e.message : e) + '</div>';
        }
    }
    function _close() {
        _dispose3d();
        const m = document.getElementById('cnc-export-modal');
        if (m) m.remove();
        document.removeEventListener('keydown', _onKey, true);
    }
    function _onKey(e) { if (e.key === 'Escape') _close(); }

    window._canExportCnc = function() {
        if (window._isAppAdmin) return true;
        return !!(window._features && window._features.canExportCnc);
    };

    window._openCncExport = function() {
        if (X3().closeMenu) X3().closeMenu();
        // Default off for all plans; enable per-user via admin feature override (or app admin).
        if (!window._canExportCnc()) {
            _toast('ייצוא CNC אינו פתוח למשתמש זה. ניתן להפעיל אותו מפאנל האדמין.', 5000);
            return;
        }
        if (typeof state !== 'undefined' && state.viewMode === 'blueprint') {
            alert('ייצוא CNC זמין בתצוגת עריכה רגילה (לא בשרטוט ייצור).');
            return;
        }
        if (typeof state !== 'undefined' && state.wingEditMode) {
            alert('צאו ממצב עריכת כנף כדי לייצא את כל הארון.');
            return;
        }
        if (!X3().collect) { alert('ייצוא CNC אינו זמין — רכיב הייצוא לא נטען.'); return; }
        _close();
        UI.cfg = _loadSettings();
        if (!UI.cfg.runnerSystem) {
            UI.cfg.runnerSystem = CNC_DEFAULTS.runnerSystem;
            _applyRunnerSystemToCfg(UI.cfg);
        }
        // Prefer space-group export when the edited cabinet belongs to a shared space
        const _pairInfo = (typeof window._getSpacePairInfo === 'function') ? window._getSpacePairInfo() : null;
        if (_pairInfo && _pairInfo.count >= 2 && UI.cfg.exportScope === 'cabinet') {
            UI.cfg.exportScope = 'spaceGroup';
        }
        UI.sel = 0;
        UI.hover = -1;
        UI.hideDoors = false;
        UI.side = 'A';
        const m = document.createElement('div');
        m.id = 'cnc-export-modal';
        m.dir = 'rtl';
        m.style.cssText = 'position:fixed;inset:0;z-index:10060;background:rgba(15,23,42,.55);display:flex;align-items:center;justify-content:center;font-family:inherit;';
        m.innerHTML =
            '<div style="background:#fff;border-radius:14px;width:min(1380px,97vw);height:min(860px,94vh);display:flex;flex-direction:column;box-shadow:0 20px 60px rgba(15,23,42,.35);overflow:hidden;">' +
                '<div style="display:flex;align-items:center;justify-content:space-between;padding:12px 18px;border-bottom:1px solid #e2e8f0;">' +
                    '<div><b style="font-size:1rem;color:#0f172a;"><i class="fa-solid fa-gears" style="color:#4f46e5;margin-left:8px;"></i>ייצוא CNC — DXF, קינון ותוויות</b>' +
                    '<div style="font-size:.74rem;color:#64748b;margin-top:2px;">DXF לכל לוח · קינון פלטות · מדבקות · CSV · ארגזי מגירות / מיניפיקס · ללא G-code</div></div>' +
                    '<button type="button" id="cnc-close" title="סגור" style="border:0;background:none;font-size:1.3rem;color:#64748b;cursor:pointer;padding:4px 8px;">&times;</button>' +
                '</div>' +
                '<div style="flex:1;display:flex;min-height:0;">' +
                    '<div id="cnc-settings" style="width:280px;flex-shrink:0;padding:4px 14px 14px;border-left:1px solid #e2e8f0;overflow:auto;"></div>' +
                    '<div style="flex:1;min-width:0;display:flex;flex-direction:column;">' +
                        '<div id="cnc-preview" style="flex:0 0 46%;min-height:0;display:flex;gap:14px;padding:12px 14px;border-bottom:1px solid #e2e8f0;background:#f8fafc;"></div>' +
                        '<div id="cnc-list" style="flex:1;min-height:0;overflow:auto;"></div>' +
                    '</div>' +
                    '<div id="cnc-3d-wrap" style="width:460px;flex-shrink:0;position:relative;background:radial-gradient(120% 90% at 50% 12%, #f7f4ef 0%, #e7eef6 58%, #d5e0ec 100%);border-right:1px solid #e2e8f0;">' +
                        '<canvas id="cnc-3d" style="width:100%;height:100%;display:block;"></canvas>' +
                        '<div style="position:absolute;top:8px;right:10px;left:10px;font-size:.72rem;color:#44403c;pointer-events:none;">מידות כלליות במ״מ · נקודה כתומה = מיקום ציר</div>' +
                        '<button type="button" id="cnc-3d-doors" style="position:absolute;bottom:10px;left:10px;z-index:2;border:1px solid #d6d3d1;border-radius:8px;background:rgba(255,255,255,.94);color:#44403c;font:inherit;font-size:.74rem;font-weight:700;padding:6px 10px;cursor:pointer;">הסתר דלתות</button>' +
                    '</div>' +
                '</div>' +
                '<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 18px;border-top:1px solid #e2e8f0;background:#f8fafc;">' +
                    '<div id="cnc-summary" style="font-size:.78rem;color:#475569;"></div>' +
                    '<button type="button" id="cnc-download" style="flex-shrink:0;border:0;border-radius:9px;background:#4f46e5;color:#fff;font:inherit;font-weight:700;font-size:.9rem;padding:9px 20px;cursor:pointer;">' +
                        '<i class="fa-solid fa-download" style="margin-left:7px;"></i>הורד ZIP</button>' +
                '</div>' +
            '</div>';
        document.body.appendChild(m);
        document.addEventListener('keydown', _onKey, true);

        m.addEventListener('mousedown', function(e) { if (e.target === m) _close(); });
        m.addEventListener('mouseover', function(e) {
            const row = e.target.closest && e.target.closest('[data-cnc-row]');
            const next = row ? Number(row.getAttribute('data-cnc-row')) : -1;
            if (next === UI.hover) return;
            UI.hover = next;
            _highlight3d();
        });
        m.addEventListener('mouseout', function(e) {
            const row = e.target.closest && e.target.closest('[data-cnc-row]');
            if (!row) return;
            const to = e.relatedTarget && e.relatedTarget.closest && e.relatedTarget.closest('[data-cnc-row]');
            if (to === row) return;
            UI.hover = -1;
            _highlight3d();
        });
        m.querySelector('#cnc-close').onclick = _close;
        m.addEventListener('change', function(e) {
            const k = e.target.getAttribute && e.target.getAttribute('data-cnc');
            if (!k) return;
            const def = CNC_DEFAULTS[k];
            if (typeof def === 'boolean') UI.cfg[k] = !!e.target.checked;
            else if (typeof def === 'number') {
                const v = parseFloat(e.target.value);
                UI.cfg[k] = (isFinite(v) && v >= 0) ? v : def;
            } else UI.cfg[k] = e.target.value;
            if (k === 'runnerSystem') _applyRunnerSystemToCfg(UI.cfg);
            _saveSettings(UI.cfg);
            _recompute((k === 'backMode' || k === 'runnerSystem') ? 'settings' : 'data');
        });
        m.addEventListener('click', function(e) {
            const row = e.target.closest && e.target.closest('[data-cnc-row]');
            if (row) { UI.sel = Number(row.getAttribute('data-cnc-row')); UI.hover = -1; UI.side = 'A'; _render('data'); return; }
            const side = e.target.closest && e.target.closest('[data-cnc-side]');
            if (side) { UI.side = side.getAttribute('data-cnc-side'); _render('data'); return; }
            if (e.target.id === 'cnc-3d-doors' || (e.target.closest && e.target.closest('#cnc-3d-doors'))) {
                UI.hideDoors = !UI.hideDoors;
                _apply3dDoors();
                return;
            }
            if (e.target.id === 'cnc-reset') {
                UI.cfg = Object.assign({}, CNC_DEFAULTS);
                _saveSettings(UI.cfg);
                _recompute('settings');
            }
        });
        m.querySelector('#cnc-download').onclick = async function() {
            const btn = this, html = btn.innerHTML;
            btn.disabled = true;
            btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin" style="margin-left:7px;"></i>מכין קבצים...';
            try {
                if (UI.cfg.exportScope === 'order' && typeof window._cncBuildOrderZip === 'function') {
                    await window._cncBuildOrderZip(UI.cfg, _build, _download);
                } else {
                    UI.result = _build(UI.cfg);
                    await _download(UI.result);
                }
                _toast('קובצי ה-CNC ירדו בהצלחה');
            } catch (e) {
                console.error('[cnc]', e);
                alert('הייצוא נכשל: ' + (e && e.message ? e.message : e));
            }
            btn.disabled = false;
            btn.innerHTML = html;
        };
        _recompute('settings');
    };

    window._exportCncDebug = {
        defaults: CNC_DEFAULTS, collect: _collect, rules: _rules, ops: _ops, build: _build,
        dxf: _panelDxf, stockDxf: _stockDxf, csv: _csv, readme: _readme, svg: _svg,
        download: _download, entities: _entities, dxfFile: _dxfFile
    };
})();
