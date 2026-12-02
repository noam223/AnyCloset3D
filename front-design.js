// ==========================================
// Designed fronts: routed groove patterns and integral (routed) pulls on door / drawer fronts.
// One geometry source for the 3D preview (engine-core.js) and the CNC export (export-cnc.js).
// All geometry is in mm, in the front's own plane, seen from OUTSIDE the cabinet:
// origin = bottom-left corner of the front, +x to the right, +y up.
//   grooves: { pts: [[x,y],...], closed, width, depth, tag }  — tool centreline, cut `width` wide
//            profile: 'reed' — reeding (convex bead) tool: leaves a rounded hill `width` wide, `depth` high,
//            crest on the face; neighbouring reeds touch at their bases. `top` (sunk fields): the crest sits
//            `top` mm below the face, on the floor of a surface pocket; `depth` is still measured from the face
//   pockets: { pts: [[x,y],...], depth, tag }                  — closed outline, cleared to `depth`
// A pocket may run up to 1 mm past the board edge (open at the edge).
// ==========================================
(function() {
    'use strict';

    const PATTERNS = [
        { id: 'none',     label: 'חזית חלקה' },
        { id: 'v_flutes', label: 'חריצים אנכיים' },
        { id: 'h_grooves', label: 'חריצים אופקיים' },
        { id: 'shaker',   label: 'מסגרת שייקר' },
        { id: 'arch',     label: 'קשת (כמו ליה)' },
        { id: 'rings',      label: 'טבעות מעגליות (כמו גאיה)' },
        { id: 'arch_flutes',    label: 'קשת מלאה בחריצים (כמו אגם)' },
        { id: 'capsule_flutes', label: 'קפסולה מחורצת (ללא מסגרת)' },
        { id: 'capsule_beaded', label: 'קפסולה מחורצת + מסגרת בולטת' },
        { id: 'arch_open',      label: 'קשת פתוחה לתחתית (כמו עדי)' },
        { id: 'v_band',         label: 'רצועת חריצים מרכזית (כמו ברק)' },
        { id: 'reed_full',      label: 'חריצים גליים על כל החזית' },
        { id: 'u_reeded',       label: 'קפסולה גלית פתוחה למעלה' },
        { id: 'u_reeded_sunk',  label: 'קפסולה שקועה מלאה בגליים' }
    ];
    // Drawer fronts choose separately; 'auto' follows the door pattern through DRAWER_MATCH
    const DRAWER_PATTERNS = [
        { id: 'auto',             label: 'מתאים לדלתות (אוטומטי)' },
        { id: 'none',             label: 'מגירה חלקה' },
        { id: 'v_flutes',         label: 'חריצים אנכיים' },
        { id: 'h_grooves',        label: 'חריצים אופקיים' },
        { id: 'reed_full',        label: 'חריצים גליים' },
        { id: 'shaker',           label: 'מסגרת שייקר' },
        { id: 'v_band',           label: 'רצועת חריצים מרכזית' },
        { id: 'capsule_h_flutes', label: 'קפסולה שוכבת עם חריצים' },
        { id: 'capsule_h_reeded', label: 'קפסולה שוכבת גלית' },
        { id: 'capsule_h_reeded_sunk', label: 'קפסולה שוכבת שקועה גלית' }
    ];
    const DRAWER_MATCH = {
        none: 'none', v_flutes: 'v_flutes', h_grooves: 'h_grooves', shaker: 'shaker', arch: 'shaker',
        rings: 'none', arch_flutes: 'capsule_h_flutes', capsule_flutes: 'capsule_h_flutes',
        capsule_beaded: 'capsule_h_flutes', arch_open: 'shaker', v_band: 'v_band',
        reed_full: 'reed_full', u_reeded: 'capsule_h_reeded', u_reeded_sunk: 'capsule_h_reeded_sunk'
    };
    const _validPattern = function(id) {
        return PATTERNS.some(function(p) { return p.id === id; }) || (id !== 'auto' && DRAWER_PATTERNS.some(function(p) { return p.id === id; }));
    };
    const HANDLES = [
        { id: 'none',          label: 'ללא ידית מחורצת' },
        { id: 'bottom_recess', label: 'שקע קצה עד חצי גובה (מעוגל)' },
        { id: 'mid_recess',    label: 'שקע קצה באמצע (פתוח לקצה)' },
        { id: 'edge_slot',     label: 'חריץ אחיזה בקצה' },
        { id: 'full_edge',     label: 'חריץ לכל אורך הקצה' },
        { id: 'pill',          label: 'שקע קפסולה' },
        { id: 'half_moon',     label: 'שקע חצי ירח בקצה' }
    ];
    const DEFAULTS = {
        pattern: 'none',
        handle: 'none',
        pitch: 30,          // centre-to-centre spacing of flutes / grooves / waves
        grooveWidth: 6,     // tool width
        grooveDepth: 3,     // + 12.5 mm hinge cup on the inside stays under 18 − 2 mm
        margin: 0,          // 0 = flutes run out through the edges; >0 = stopped flutes
        frame: 70,          // shaker / arch inset from the edge (to the groove centreline)
        handleDepth: 10,
        handleInset: 15,    // pocket distance from the opening edge
        handleLen: 280,     // handle length along the edge (mm) for mid_recess / edge_slot / pill
        handleDia: 80,      // half_moon diameter along the edge (mm)
        handleClearance: 10, // flat face kept between an integral pull and the pattern's grooves (mm)
        reedWidth: 12,      // width of one reed (hill) for the reeded patterns
        reedSink: 2,        // sunk patterns: the field is pocketed this deep first, the reeds' crests sit on its floor
        restBall: 6,        // ball-nose finishing the reeds' ends up to a sunk field's wall
        drawerPattern: 'auto',
        handleY: 0          // vertical position from bottom of door (mm); 0 = auto center (or 52% for bottom_recess)
    };
    const MIN_FRONT = 80;   // fronts narrower / shorter than this get no pattern

    function _num(v, d) { const n = Number(v); return isFinite(n) ? n : d; }

    function normalize(spec) {
        const s = Object.assign({}, DEFAULTS, spec || {});
        if (!_validPattern(s.pattern)) s.pattern = 'none';
        if (!DRAWER_PATTERNS.some(function(p) { return p.id === s.drawerPattern; })) s.drawerPattern = 'auto';
        s.reedWidth = Math.max(6, Math.min(30, _num(s.reedWidth, DEFAULTS.reedWidth)));
        s.reedSink = Math.max(1, Math.min(4, _num(s.reedSink, DEFAULTS.reedSink)));
        s.restBall = Math.max(2, Math.min(12, _num(s.restBall, DEFAULTS.restBall)));
        if (!HANDLES.some(function(h) { return h.id === s.handle; })) s.handle = 'none';
        s.pitch = Math.max(12, _num(s.pitch, DEFAULTS.pitch));
        s.grooveWidth = Math.max(2, Math.min(20, _num(s.grooveWidth, DEFAULTS.grooveWidth)));
        s.grooveDepth = Math.max(1, Math.min(12, _num(s.grooveDepth, DEFAULTS.grooveDepth)));
        s.margin = Math.max(0, _num(s.margin, DEFAULTS.margin));
        s.frame = Math.max(20, _num(s.frame, DEFAULTS.frame));
        s.handleDepth = Math.max(3, Math.min(14, _num(s.handleDepth, DEFAULTS.handleDepth)));
        s.handleInset = Math.max(0, _num(s.handleInset, DEFAULTS.handleInset));
        s.handleLen = Math.max(60, Math.min(2000, _num(s.handleLen, DEFAULTS.handleLen)));
        s.handleDia = Math.max(40, Math.min(300, _num(s.handleDia, DEFAULTS.handleDia)));
        s.handleClearance = Math.max(0, Math.min(50, _num(s.handleClearance, DEFAULTS.handleClearance)));
        s.handleY = Math.max(0, Math.min(2600, _num(s.handleY, DEFAULTS.handleY)));
        return s;
    }

    function isActive(spec) {
        return !!spec && ((spec.pattern && spec.pattern !== 'none') || (spec.handle && spec.handle !== 'none')
            || (spec.drawerPattern && spec.drawerPattern !== 'auto' && spec.drawerPattern !== 'none'));
    }

    /** Pattern a drawer front gets: its own choice, or the match of the door pattern. */
    function drawerPatternOf(spec) {
        const s = normalize(spec);
        return s.drawerPattern === 'auto' ? (DRAWER_MATCH[s.pattern] || 'none') : s.drawerPattern;
    }

    /** Spec for one front kind ('door' | 'drawer'): the pattern resolved, or null when that front stays plain. */
    function forFront(spec, kind) {
        if (!spec) return null;
        const s = normalize(spec);
        const out = Object.assign({}, s, { pattern: kind === 'drawer' ? drawerPatternOf(s) : s.pattern, drawerPattern: 'auto' });
        return isActive(out) ? out : null;
    }

    function patternLabel(id) {
        const p = PATTERNS.find(function(x) { return x.id === id; }) || DRAWER_PATTERNS.find(function(x) { return x.id === id; });
        return p ? p.label : '';
    }
    function drawerPatternLabel(id) { const p = DRAWER_PATTERNS.find(function(x) { return x.id === id; }); return p ? p.label : ''; }
    function handleLabel(id) { const h = HANDLES.find(function(x) { return x.id === id; }); return h ? h.label : ''; }

    function label(spec) {
        if (!isActive(spec)) return '';
        const parts = [];
        if (spec.pattern && spec.pattern !== 'none') parts.push(patternLabel(spec.pattern));
        if (spec.handle && spec.handle !== 'none') parts.push('ידית אינטגרלית: ' + handleLabel(spec.handle));
        return parts.join(' · ');
    }

    // Evenly spread lines across `span`, at least half a pitch (and 20 mm) clear of both edges
    function _spread(span, pitch) {
        const clear = Math.max(pitch / 2, 20);
        const usable = span - 2 * clear;
        if (usable < 0) return [];
        const n = Math.floor(usable / pitch) + 1;
        const start = (span - (n - 1) * pitch) / 2;
        const out = [];
        for (let i = 0; i < n; i++) out.push(start + i * pitch);
        return out;
    }

    function _rectLoop(x0, y0, x1, y1) { return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]; }

    // Patterns that repeat across a tile (a pair of neighbouring doors) so one motif can straddle the seam
    // (arch_open stays per door: in the reference each door carries its own open arch)
    const TILE_PATTERNS = { rings: true, arch: true, arch_flutes: true, capsule_flutes: true, capsule_beaded: true };

    // Liang–Barsky: clip segment a→b to the rectangle. Returns { a, b, t0, t1 } or null when it misses.
    function _clipSeg(a, b, x0, y0, x1, y1) {
        const dx = b[0] - a[0], dy = b[1] - a[1];
        const p = [-dx, dx, -dy, dy], q = [a[0] - x0, x1 - a[0], a[1] - y0, y1 - a[1]];
        let t0 = 0, t1 = 1;
        for (let i = 0; i < 4; i++) {
            if (p[i] === 0) { if (q[i] < 0) return null; continue; }
            const t = q[i] / p[i];
            if (p[i] < 0) { if (t > t1) return null; if (t > t0) t0 = t; }
            else { if (t < t0) return null; if (t < t1) t1 = t; }
        }
        return { a: [a[0] + t0 * dx, a[1] + t0 * dy], b: [a[0] + t1 * dx, a[1] + t1 * dy], t0: t0, t1: t1 };
    }

    // Clip a polyline (or closed loop) to a rectangle. Returns open pieces: [{ pts, closed: false }].
    function _clipPath(pts, closed, x0, y0, x1, y1) {
        const inside = function(q) { return q[0] >= x0 && q[0] <= x1 && q[1] >= y0 && q[1] <= y1; };
        if (closed) {
            if (pts.every(inside)) return [{ pts: pts, closed: true }];
            // Start the loop at a point outside the rectangle so no piece wraps around the start
            let k = pts.findIndex(function(q) { return !inside(q); });
            if (k < 0) return [];
            const rot = pts.slice(k).concat(pts.slice(0, k));
            pts = rot.concat([rot[0]]);
            closed = false;
        }
        const out = [];
        let cur = null;
        for (let i = 0; i + 1 < pts.length; i++) {
            const c = _clipSeg(pts[i], pts[i + 1], x0, y0, x1, y1);
            if (!c) { if (cur) { out.push(cur); cur = null; } continue; }
            if (!cur || c.t0 > 0) { if (cur) out.push(cur); cur = [c.a]; }
            cur.push(c.b);
            if (c.t1 < 1) { out.push(cur); cur = null; }
        }
        if (cur) out.push(cur);
        return out.filter(function(p) {
            let L = 0;
            for (let i = 0; i + 1 < p.length; i++) L += Math.hypot(p[i + 1][0] - p[i][0], p[i + 1][1] - p[i][1]);
            return p.length >= 2 && L >= 1;
        }).map(function(p) { return { pts: p, closed: false }; });
    }

    // Sutherland–Hodgman: clip a closed polygon to the axis-aligned rectangle [x0, x1] × [y0, y1]
    function _clipPoly(pts, x0, y0, x1, y1) {
        const edges = [
            { ins: function(p) { return p[0] >= x0; }, inter: function(a, b) { const t = (x0 - a[0]) / (b[0] - a[0]); return [x0, a[1] + t * (b[1] - a[1])]; } },
            { ins: function(p) { return p[0] <= x1; }, inter: function(a, b) { const t = (x1 - a[0]) / (b[0] - a[0]); return [x1, a[1] + t * (b[1] - a[1])]; } },
            { ins: function(p) { return p[1] >= y0; }, inter: function(a, b) { const t = (y0 - a[1]) / (b[1] - a[1]); return [a[0] + t * (b[0] - a[0]), y0]; } },
            { ins: function(p) { return p[1] <= y1; }, inter: function(a, b) { const t = (y1 - a[1]) / (b[1] - a[1]); return [a[0] + t * (b[0] - a[0]), y1]; } }
        ];
        let poly = pts;
        for (let e = 0; e < edges.length; e++) {
            if (!poly.length) return [];
            const ed = edges[e], next = [];
            for (let i = 0; i < poly.length; i++) {
                const cur = poly[i], prev = poly[(i + poly.length - 1) % poly.length];
                const cIn = ed.ins(cur), pIn = ed.ins(prev);
                if (cIn) {
                    if (!pIn) next.push(ed.inter(prev, cur));
                    next.push(cur);
                } else if (pIn) {
                    next.push(ed.inter(prev, cur));
                }
            }
            poly = next;
        }
        // Drop degenerate / zero-area clips
        if (poly.length < 3) return [];
        let area = 0;
        for (let i = 0; i < poly.length; i++) {
            const a = poly[i], b = poly[(i + 1) % poly.length];
            area += a[0] * b[1] - b[0] * a[1];
        }
        return Math.abs(area) * 0.5 >= 10 ? poly : [];
    }

    // Closed vertical stadium (capsule) outline: semicircle top (yTop) + semicircle bottom (yBot), radius r
    function _stadiumLoop(cx, yBot, yTop, r, N) {
        const pts = [];
        for (let i = 0; i <= N; i++) {          // top semicircle: right (0) → left (PI)
            const a = Math.PI * i / N;
            pts.push([cx + r * Math.cos(a), yTop + r * Math.sin(a)]);
        }
        for (let i = 0; i <= N; i++) {          // bottom semicircle: left (PI) → right (2*PI)
            const a = Math.PI + Math.PI * i / N;
            pts.push([cx + r * Math.cos(a), yBot + r * Math.sin(a)]);
        }
        return pts;
    }

    function _capsule(cx, cy, len, wid, vertical) {
        const r = wid / 2, half = Math.max(0, len / 2 - r), pts = [], N = 12;
        for (let i = 0; i <= N; i++) {          // far end cap
            const a = -Math.PI / 2 + Math.PI * i / N;
            pts.push([half + r * Math.cos(a), r * Math.sin(a)]);
        }
        for (let i = 0; i <= N; i++) {          // near end cap
            const a = Math.PI / 2 + Math.PI * i / N;
            pts.push([-half + r * Math.cos(a), r * Math.sin(a)]);
        }
        return pts.map(function(p) { return vertical ? [cx + p[1], cy + p[0]] : [cx + p[0], cy + p[1]]; });
    }

    // unit: width of one door inside the tile (sizes the rings); defaults to the front's own width
    // Returns { grooves: [...], pockets: [...], reliefs: [...] }
    function _patternOps(s, w, h, unit) {
        const grooves = [], pockets = [], reliefs = [];
        const add = function(pts, closed, depthOverride) {
            grooves.push({ pts: pts, closed: !!closed, width: s.grooveWidth, depth: depthOverride != null ? depthOverride : s.grooveDepth, tag: s.pattern });
        };
        const sunk = /_sunk$/.test(s.pattern);
        let field = null;
        const addReed = function(pts, width) {
            const g = { pts: pts, closed: false, width: width, depth: s.grooveDepth, tag: s.pattern, profile: 'reed' };
            if (sunk) { g.top = s.reedSink; g.depth = s.reedSink + s.grooveDepth; g.field = field; }
            grooves.push(g);
        };
        // Reeds side by side, centred in [x0, x1]: as many as fit at reedWidth (the reeding tool has one fixed width)
        const reedRow = function(x0, x1) {
            const rw = s.reedWidth, n = Math.max(1, Math.floor((x1 - x0) / rw + 1e-6)), start = (x0 + x1) / 2 - n * rw / 2, out = [];
            for (let i = 0; i < n; i++) out.push({ x: start + (i + 0.5) * rw, w: rw });
            return out;
        };
        if (w < MIN_FRONT || h < MIN_FRONT) return { grooves: grooves, pockets: pockets, reliefs: reliefs };
        if (s.pattern === 'reed_full') {
            // Reeds run out through the top and bottom edges (tool centre on the edge cuts the full profile there)
            reedRow(0, w).forEach(function(rd) { addReed([[rd.x, s.margin], [rd.x, h - s.margin]], rd.w); });
        } else if (s.pattern === 'u_reeded' || s.pattern === 'u_reeded_sunk') {
            // Reeded field shaped like a U: round bottom, open through the top edge. The reeding tool stays inside
            // the U, so each reed's centre stops one tool radius short of the curve (rounded reed ends).
            // _sunk: a closed capsule pocketed reedSink deep first, so a step wall frames the reeds.
            const f = Math.min(s.frame, (w - 60) / 2);
            const rMax = Math.min((w - 2 * f) / 2, sunk ? (h - 2 * f) / 2 : h - 2 * f - 20);
            // U width = a whole number of reeds
            const r = Math.floor(2 * rMax / s.reedWidth + 1e-6) * s.reedWidth / 2;
            if (f < 15 || r < 30) return { grooves: grooves, pockets: pockets, reliefs: reliefs };
            const cx = w / 2, cy = f + r;
            // _sunk is a closed capsule: rounded at the top as well, framed on every side
            const yTop = sunk ? h - f - r : null;
            if (sunk) {
                if (yTop < cy) return { grooves: grooves, pockets: pockets, reliefs: reliefs };
                field = _stadiumLoop(cx, cy, yTop, r, 32);
                pockets.push({ pts: field, depth: s.reedSink, tag: 'reed_field', surface: true });
            }
            reedRow(cx - r, cx + r).forEach(function(rd) {
                const hw = rd.w / 2, dx = rd.x - cx, rr = r - hw, dy = Math.sqrt(Math.max(0, rr * rr - dx * dx));
                addReed([[rd.x, cy - dy], [rd.x, sunk ? yTop + dy : h]], rd.w);
            });
        } else if (s.pattern === 'capsule_h_flutes' || s.pattern === 'capsule_h_reeded' || s.pattern === 'capsule_h_reeded_sunk') {
            // Lying stadium (rounded left and right) for wide fronts such as drawers; vertical flutes / reeds inside
            const f = Math.max(15, Math.min(s.frame, Math.min(w, h) * 0.16));
            const r = (Math.min(w, h) - 2 * f) / 2;
            if (r < 20) return { grooves: grooves, pockets: pockets, reliefs: reliefs };
            const cy = h / 2, xL = Math.min(w / 2, f + r), xR = Math.max(w / 2, w - f - r);
            // Half height of the stadium at x, shrunk by `inset`
            const halfAt = function(x, inset) {
                const rr = r - inset;
                if (rr <= 0) return -1;
                if (x >= xL && x <= xR) return rr;
                const dx = x < xL ? x - xL : x - xR;
                return rr * rr - dx * dx >= 0 ? Math.sqrt(rr * rr - dx * dx) : -1;
            };
            if (s.pattern === 'capsule_h_flutes') {
                const N = 24, loop = [];
                for (let i = 0; i <= N; i++) { const a = -Math.PI / 2 + Math.PI * i / N; loop.push([xR + r * Math.cos(a), cy + r * Math.sin(a)]); }
                for (let i = 0; i <= N; i++) { const a = Math.PI / 2 + Math.PI * i / N; loop.push([xL + r * Math.cos(a), cy + r * Math.sin(a)]); }
                add(loop, true);
                const x0 = xL - r;
                _spread(xR - xL + 2 * r, s.pitch).forEach(function(x) {
                    const dy = halfAt(x0 + x, 0) - s.grooveWidth / 2;
                    if (dy >= 8) add([[x0 + x, cy - dy], [x0 + x, cy + dy]]);
                });
            } else {
                if (sunk) {
                    const N = 24, loop = [];
                    for (let i = 0; i <= N; i++) { const a = -Math.PI / 2 + Math.PI * i / N; loop.push([xR + r * Math.cos(a), cy + r * Math.sin(a)]); }
                    for (let i = 0; i <= N; i++) { const a = Math.PI / 2 + Math.PI * i / N; loop.push([xL + r * Math.cos(a), cy + r * Math.sin(a)]); }
                    field = loop;
                    pockets.push({ pts: loop, depth: s.reedSink, tag: 'reed_field', surface: true });
                }
                reedRow(xL - r, xR + r).forEach(function(rd) {
                    const dy = halfAt(rd.x, rd.w / 2);
                    if (dy >= 1) addReed([[rd.x, cy - dy], [rd.x, cy + dy]], rd.w);
                });
            }
        } else if (s.pattern === 'v_flutes') {
            _spread(w, s.pitch).forEach(function(x) { add([[x, s.margin], [x, h - s.margin]]); });
        } else if (s.pattern === 'h_grooves') {
            _spread(h, s.pitch).forEach(function(y) { add([[s.margin, y], [w - s.margin, y]]); });
        } else if (s.pattern === 'shaker' || s.pattern === 'arch') {
            const f = Math.min(s.frame, (Math.min(w, h) - 40) / 2);
            if (f < 20) return { grooves: grooves, pockets: pockets, reliefs: reliefs };
            const r = (w - 2 * f) / 2;
            // Arch needs room for the semicircle above a straight part at least as tall as the radius
            if (s.pattern === 'arch' && h - 2 * f >= r * 2) {
                const pts = [[f, f], [w - f, f], [w - f, h - f - r]];
                const N = 32;
                for (let i = 1; i < N; i++) {
                    const a = Math.PI * i / N;
                    pts.push([w / 2 + r * Math.cos(a), h - f - r + r * Math.sin(a)]);
                }
                pts.push([f, h - f - r]);
                add(pts, true);
            } else {
                add(_rectLoop(f, f, w - f, h - f), true);
            }
        } else if (s.pattern === 'rings') {
            // Concentric rings centred on the front (like a round integral pull in the middle)
            const R = Math.min(unit || w, h) * 0.3, step = Math.max(s.grooveWidth + 2, s.pitch / 3), N = 64;
            const cx = w / 2, cy = h / 2;
            for (let r = step; r <= R; r += step) {
                const pts = [];
                for (let i = 0; i < N; i++) {
                    const a = 2 * Math.PI * i / N;
                    pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
                }
                add(pts, true);
            }
        } else if (s.pattern === 'arch_flutes' || s.pattern === 'arch_open') {
            // Arch outline (closed for arch_flutes, open at the bottom for arch_open) with optional flutes inside
            const f = Math.min(s.frame, (Math.min(w, h) - 40) / 2);
            if (f < 20) return { grooves: grooves, pockets: pockets, reliefs: reliefs };
            const r = (w - 2 * f) / 2;
            const arched = h - 2 * f >= r * 2;          // otherwise the top is a straight line
            const spring = arched ? h - f - r : h - f;  // height where the arch starts
            const N = 32, arc = [];
            if (arched) {
                for (let i = 0; i <= N; i++) {          // from right side (a=0) over the top to left (a=PI)
                    const a = Math.PI * i / N;
                    arc.push([w / 2 + r * Math.cos(a), spring + r * Math.sin(a)]);
                }
            } else {
                arc.push([w - f, spring], [f, spring]);
            }
            const topAt = function(x) {
                if (!arched) return spring;
                const d = Math.abs(x - w / 2);
                return spring + Math.sqrt(Math.max(0, r * r - d * d));
            };
            if (s.pattern === 'arch_open') {
                add([[w - f, s.margin]].concat(arc, [[f, s.margin]]), false);
            } else {
                const outline = [[f, f], [w - f, f], [w - f, spring]].concat(arc.slice(1, -1), [[f, spring]]);
                add(outline, true);
                // Flutes run from the bottom of the outline up to the arch
                _spread(w - 2 * f, s.pitch).forEach(function(x) {
                    const xx = f + x;
                    add([[xx, f], [xx, topAt(xx) - s.grooveWidth / 2]]);
                });
            }
        } else if (s.pattern === 'capsule_flutes' || s.pattern === 'capsule_beaded') {
            // Full stadium (capsule) rounded at BOTH top and bottom, filled with vertical flutes.
            // capsule_beaded: pockets both the outer field and inner field (depth = grooveDepth) so a 14 mm raised rim stands proud.
            const f = Math.min(s.frame, (Math.min(w, h) - 40) / 2);
            if (f < 20) return { grooves: grooves, pockets: pockets, reliefs: reliefs };
            const cx = w / 2, N = 32;
            const rOut = Math.min((w - 2 * f) / 2, (h - 2 * f) / 2);
            if (rOut < 25) return { grooves: grooves, pockets: pockets, reliefs: reliefs };
            const yBot = f + rOut, yTop = h - f - rOut;
            const isBeaded = s.pattern === 'capsule_beaded';
            const RIM = isBeaded ? Math.min(14, rOut * 0.25) : 0;
            const rIn = rOut - RIM;
            const fluteDepth = isBeaded ? Math.min(10, s.grooveDepth + 2) : s.grooveDepth;
            if (!isBeaded) {
                add(_stadiumLoop(cx, yBot, yTop, rOut, N), true);
            } else {
                // Inner capsule pocket (inside the raised rim)
                pockets.push({ pts: _stadiumLoop(cx, yBot, yTop, rIn, N), depth: s.grooveDepth, tag: 'capsule_beaded_inner', surface: true });
                // Outer field pockets split into left [0..cx] and right [cx..w] hole-free polygons
                const leftOuter = [[cx, 0], [0, 0], [0, h], [cx, h]];
                for (let i = 0; i <= N / 2; i++) {      // top-left arc: top (PI/2) → left (PI)
                    const a = Math.PI / 2 + (Math.PI / 2) * i / (N / 2);
                    leftOuter.push([cx + rOut * Math.cos(a), yTop + rOut * Math.sin(a)]);
                }
                for (let i = 0; i <= N / 2; i++) {      // bottom-left arc: left (PI) → bottom (3*PI/2)
                    const a = Math.PI + (Math.PI / 2) * i / (N / 2);
                    leftOuter.push([cx + rOut * Math.cos(a), yBot + rOut * Math.sin(a)]);
                }
                pockets.push({ pts: leftOuter, depth: s.grooveDepth, tag: 'capsule_beaded_outer', surface: true });

                const rightOuter = [[cx, 0], [w, 0], [w, h], [cx, h]];
                for (let i = 0; i <= N / 2; i++) {      // top-right arc: top (PI/2) → right (0)
                    const a = Math.PI / 2 - (Math.PI / 2) * i / (N / 2);
                    rightOuter.push([cx + rOut * Math.cos(a), yTop + rOut * Math.sin(a)]);
                }
                for (let i = 0; i <= N / 2; i++) {      // bottom-right arc: right (0) → bottom (-PI/2)
                    const a = -(Math.PI / 2) * i / (N / 2);
                    rightOuter.push([cx + rOut * Math.cos(a), yBot + rOut * Math.sin(a)]);
                }
                pockets.push({ pts: rightOuter, depth: s.grooveDepth, tag: 'capsule_beaded_outer', surface: true });

                // Raised rim ribbon for 3D preview & SVG thumbnail (CNC leaves it proud via the pockets above)
                const rMid = (rOut + rIn) / 2;
                reliefs.push({ pts: _stadiumLoop(cx, yBot, yTop, rMid, N), closed: true, width: RIM, tag: 'capsule_beaded_rim' });
            }
            // Vertical flutes clipped to the inner capsule's top & bottom semicircles
            const innerLeft = cx - rIn;
            _spread(2 * rIn, s.pitch).forEach(function(x) {
                const xx = innerLeft + x;
                const d = Math.abs(xx - cx);
                if (d >= rIn - 1) return;
                const dy = Math.sqrt(Math.max(0, rIn * rIn - d * d));
                const y0 = yBot - dy + s.grooveWidth / 2;
                const y1 = yTop + dy - s.grooveWidth / 2;
                if (y1 - y0 >= 10) add([[xx, y0], [xx, y1]], false, fluteDepth);
            });
        } else if (s.pattern === 'v_band') {
            // Vertical flutes in a central band (rest of the front stays flat)
            const bw = w * 0.45, x0 = (w - bw) / 2;
            _spread(bw, s.pitch).forEach(function(x) {
                add([[x0 + x, s.margin], [x0 + x, h - s.margin]]);
            });
        }
        return { grooves: grooves, pockets: pockets, reliefs: reliefs };
    }

    // openSide: the edge the front is pulled from, seen from outside — 'left' | 'right' | 'top' | 'bottom'
    function _handlePockets(s, w, h, openSide) {
        const out = [];
        if (s.handle === 'none' || w < 60 || h < 60) return out;
        const side = openSide || 'right';
        const vertical = side === 'left' || side === 'right';
        const along = vertical ? h : w;               // length of the opening edge
        const SLOT_W = 20;
        // Position perpendicular to the edge: distance of the pocket centre from the board's x=0 / y=0
        const across = function(offsetFromEdge) {
            if (side === 'right') return w - offsetFromEdge;
            if (side === 'left') return offsetFromEdge;
            if (side === 'top') return h - offsetFromEdge;
            return offsetFromEdge;
        };
        const place = function(loopAlongAcross) {
            return loopAlongAcross.map(function(p) { return vertical ? [p[1], p[0]] : [p[0], p[1]]; });
        };
        const add = function(pts) { out.push({ pts: pts, depth: s.handleDepth, tag: 'handle_' + s.handle }); };
        const clampCenter = function(halfLen, pad) {
            const lo = halfLen + pad, hi = along - halfLen - pad;
            if (hi <= lo) return along / 2;
            const target = (vertical && s.handleY > 0) ? s.handleY : (along / 2);
            return Math.max(lo, Math.min(hi, target));
        };
        if (s.handle === 'edge_slot' || s.handle === 'full_edge') {
            const len = s.handle === 'full_edge'
                ? Math.max(40, along - 80)
                : Math.max(60, Math.min(s.handleLen, along - 40));
            const mid = s.handle === 'full_edge' ? along / 2 : clampCenter(len / 2, 20);
            const c = across(s.handleInset + SLOT_W / 2);
            const a0 = mid - len / 2, a1 = mid + len / 2;
            add(place(_rectLoop(a0, c - SLOT_W / 2, a1, c + SLOT_W / 2)));
        } else if (s.handle === 'pill') {
            const len = Math.max(60, Math.min(s.handleLen, along - 40)), wid = 30;
            const mid = clampCenter(len / 2, 20);
            const c = across(Math.max(s.handleInset, 10) + wid / 2);
            add(_capsule(vertical ? c : mid, vertical ? mid : c, len, wid, vertical));
        } else if (s.handle === 'half_moon') {
            // Half disc with its diameter on the opening edge, open 1 mm past the edge
            // Capped so the disc keeps 15 mm to the ends of the edge and stays within 45% of the front's depth
            const R = Math.max(10, Math.min(s.handleDia / 2, along / 2 - 15, (vertical ? w : h) * 0.45)), N = 32, pts = [];
            const mid = clampCenter(R, 15);
            const edge = across(-1), inward = (side === 'right' || side === 'top') ? -1 : 1;
            for (let i = 0; i <= N; i++) {
                const t = Math.PI * i / N;
                pts.push([mid + R * Math.cos(t), edge + inward * R * Math.sin(t)]);
            }
            add(place(pts));
        } else if (s.handle === 'mid_recess') {
            // Open-at-the-edge finger recess at mid-height (or custom handleY) with rounded inner corners
            const W = 22, R = 10, N = 10;
            const len = Math.max(W * 2 + 20, Math.min(s.handleLen, along - 40));
            const mid = clampCenter(len / 2, 20);
            const a0 = mid - len / 2, a1 = mid + len / 2;
            const edgeOut = across(-1), inner = across(W);
            const inward = (side === 'right' || side === 'top') ? -1 : 1;
            const pts = [[a0, edgeOut], [a0, inner - inward * R]];
            for (let i = 0; i <= N; i++) {
                const t = (Math.PI / 2) * i / N;
                pts.push([(a0 + R) - R * Math.cos(t), (inner - inward * R) + inward * R * Math.sin(t)]);
            }
            for (let i = 0; i <= N; i++) {
                const t = (Math.PI / 2) * i / N;
                pts.push([(a1 - R) + R * Math.sin(t), (inner - inward * R) + inward * R * Math.cos(t)]);
            }
            pts.push([a1, edgeOut]);
            add(place(pts));
        } else if (s.handle === 'bottom_recess') {
            // Open-at-the-edge routed finger channel: on doors runs from bottom edge up to mid-height
            // (or custom handleY) with a rounded quarter-circle top (forms a symmetrical arch across double doors);
            // on drawers/flaps runs centered along the opening edge with rounded ends.
            const W = 22, N = 16;
            const edgeOut = across(-1), edge0 = across(0), inner = across(W);
            const inward = (side === 'right' || side === 'top') ? -1 : 1;
            if (vertical) {
                const rawTop = s.handleY > 0 ? s.handleY : Math.min(1150, along * 0.52);
                const hTop = Math.max(W + 20, Math.min(along - 30, rawTop));
                const R = Math.min(W, hTop - 10);
                const pts = [[-1, edgeOut], [hTop, edgeOut]];
                for (let i = 0; i <= N; i++) {
                    const t = (Math.PI / 2) * i / N;
                    pts.push([(hTop - R) + R * Math.cos(t), edge0 + inward * R * Math.sin(t)]);
                }
                pts.push([-1, inner]);
                add(place(pts));
            } else {
                const mid = along / 2;
                const len = Math.max(W * 2 + 20, Math.min(s.handleLen, along - 40));
                const a0 = mid - len / 2, a1 = mid + len / 2;
                const R = W;
                const pts = [[a0, edgeOut]];
                for (let i = 0; i <= N; i++) {
                    const t = (Math.PI / 2) * i / N;
                    pts.push([(a0 + R) - R * Math.cos(t), edge0 + inward * R * Math.sin(t)]);
                }
                for (let i = 0; i <= N; i++) {
                    const t = (Math.PI / 2) * i / N;
                    pts.push([(a1 - R) + R * Math.sin(t), edge0 + inward * R * Math.cos(t)]);
                }
                pts.push([a1, edgeOut]);
                add(place(pts));
            }
        }
        return out;
    }

    /**
     * Routing operations for one front.
     * wMm / hMm: finished front size; opts.openSide: pull edge seen from outside.
     * Returns { grooves: [...], pockets: [...] } (empty when the spec is inactive).
     */
    // opts.tile (optional, mm, relative to the tile's bottom-left): { x0, y0, W, H, unit }
    //   the front sits at (x0, y0) inside a tile of size W×H. Tile patterns are laid out on the whole tile and
    //   only the part that falls on this front is kept, so the motif continues across the seam between doors.
    function _tilePatternOps(s, w, h, t) {
        const all = _patternOps(s, t.W, t.H, t.unit);
        const grooves = [], pockets = [], reliefs = [];
        const right = t.x0 + w, top = t.y0 + h;
        const clipPaths = function(list, target) {
            list.forEach(function(g) {
                _clipPath(g.pts, g.closed, t.x0, t.y0, right, top).forEach(function(piece) {
                    // A cut lying exactly on the right edge belongs to the door on the other side of the seam
                    if (piece.pts.every(function(q) { return Math.abs(q[0] - right) < 1e-6; })) return;
                    target.push({
                        pts: piece.pts.map(function(q) { return [q[0] - t.x0, q[1] - t.y0]; }),
                        closed: piece.closed, width: g.width, depth: g.depth, tag: g.tag, profile: g.profile
                    });
                });
            });
        };
        clipPaths(all.grooves, grooves);
        clipPaths(all.reliefs, reliefs);
        all.pockets.forEach(function(pk) {
            const clipped = _clipPoly(pk.pts, t.x0, t.y0, right, top);
            if (clipped.length >= 3) {
                pockets.push({
                    pts: clipped.map(function(q) { return [q[0] - t.x0, q[1] - t.y0]; }),
                    depth: pk.depth, tag: pk.tag, surface: !!pk.surface
                });
            }
        });
        return { grooves: grooves, pockets: pockets, reliefs: reliefs };
    }

    function ops(spec, wMm, hMm, opts) {
        opts = opts || {};
        const s = normalize(spec);
        const useTile = !!opts.tile && TILE_PATTERNS[s.pattern] && opts.tile.W > 0 && opts.tile.H > 0;
        const pat = useTile ? _tilePatternOps(s, wMm, hMm, opts.tile) : _patternOps(s, wMm, hMm);
        const handles = _handlePockets(s, wMm, hMm, opts.openSide);
        const grooves = handles.length ? _clearOfPockets(pat.grooves, handles.map(function(k) { return k.pts; }), s.handleClearance) : pat.grooves;
        const rest = [];
        grooves.forEach(function(g) {
            if (g.profile !== 'reed' || !g.field || g.pts.length < 2) return;
            [0, 1].forEach(function(side) {
                const sl = _reedRestSliver(g, side, wMm, hMm);
                if (sl) rest.push({ pts: sl, closed: true, width: s.restBall, depth: g.depth, tag: 'reed_rest', profile: 'rest3d' });
            });
        });
        return {
            grooves: grooves.concat(rest),
            pockets: pat.pockets.concat(handles),
            reliefs: pat.reliefs
        };
    }

    // Distance along ray p + u·t (t ≥ 0) to the first crossing of a closed polygon's outline (Infinity if none)
    function _rayExit(p, u, poly) {
        let best = Infinity;
        for (let i = 0; i < poly.length; i++) {
            const c = poly[i], d = poly[(i + 1) % poly.length], sx = d[0] - c[0], sy = d[1] - c[1];
            const den = u[0] * sy - u[1] * sx;
            if (Math.abs(den) < 1e-12) continue;
            const qx = c[0] - p[0], qy = c[1] - p[1];
            const t = (qx * sy - qy * sx) / den, v = (qx * u[1] - qy * u[0]) / den;
            if (t >= -1e-9 && v >= -1e-9 && v <= 1 + 1e-9 && t < best) best = Math.max(0, t);
        }
        return best;
    }

    // A reed end that the reeding tool stops one radius short of a sunk field's wall (not on the board edge).
    // side 0 = start, 1 = end. Returns { e, u (outward along the reed), nL (the reed's left normal) } or null.
    function _reedWallEnd(pts, side, hw, field, W, H, tol) {
        const n = pts.length, e = side ? pts[n - 1] : pts[0], prev = side ? pts[n - 2] : pts[1];
        if (e[0] < tol || e[1] < tol || e[0] > W - tol || e[1] > H - tol) return null;
        if (_distToPath(e, field, true) > hw + tol) return null;
        const dx = e[0] - prev[0], dy = e[1] - prev[1], L = Math.hypot(dx, dy) || 1, u = [dx / L, dy / L];
        const dir = side ? u : [-u[0], -u[1]];
        return { e: e, u: u, nL: [-dir[1], dir[0]] };
    }

    // What the reeding tool leaves between a reed's round tip and the field wall: closed outline for 3D finishing
    function _reedRestSliver(g, side, W, H) {
        const hw = g.width / 2, we = _reedWallEnd(g.pts, side, hw, g.field, W, H, 0.5);
        if (!we) return null;
        const K = 12, pts = [];
        let reach = 0;
        for (let k = 0; k <= K; k++) {
            const o = -hw + 2 * hw * k / K, q = [we.e[0] + we.nL[0] * o, we.e[1] + we.nL[1] * o];
            const t = _rayExit(q, we.u, g.field);
            if (!isFinite(t)) return null;
            reach = Math.max(reach, t);
            pts.push([q[0] + we.u[0] * t, q[1] + we.u[1] * t]);
        }
        for (let k = 0; k <= K; k++) {
            const phi = Math.PI / 2 - Math.PI * k / K;
            const ox = Math.sin(phi) * hw, ux = Math.cos(phi) * hw;
            pts.push([we.e[0] + we.nL[0] * ox + we.u[0] * ux, we.e[1] + we.nL[1] * ox + we.u[1] * ux]);
        }
        return reach > 0.3 ? _dedupe(pts, true) : null;
    }

    // Pattern grooves stop short of an integral pull: the cut's edge (tool centre + half its width, round end
    // included) keeps `clear` mm of flat face around every handle pocket.
    function _clearOfPockets(grooves, polys, clear) {
        const boxes = polys.map(function(poly) {
            const xs = poly.map(function(p) { return p[0]; }), ys = poly.map(function(p) { return p[1]; });
            return [Math.min.apply(null, xs), Math.min.apply(null, ys), Math.max.apply(null, xs), Math.max.apply(null, ys)];
        });
        const out = [];
        grooves.forEach(function(g) {
            const lim = clear + g.width / 2;
            const near = function(a, b) {
                return boxes.some(function(bx) {
                    return Math.max(a[0], b[0]) > bx[0] - lim && Math.min(a[0], b[0]) < bx[2] + lim
                        && Math.max(a[1], b[1]) > bx[1] - lim && Math.min(a[1], b[1]) < bx[3] + lim;
                });
            };
            const bad = function(p) {
                return polys.some(function(poly) { return _inPoly(p, poly) || _distToPath(p, poly, true) < lim; });
            };
            const path = g.closed ? g.pts.concat([g.pts[0]]) : g.pts;
            const runs = [];
            let cur = null, cutAny = false, startKept = false;
            for (let i = 0; i + 1 < path.length; i++) {
                const a = path[i], b = path[i + 1];
                const at = function(t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; };
                if (!near(a, b)) {
                    if (i === 0) startKept = true;
                    if (!cur) cur = [a];
                    cur.push(b);
                    continue;
                }
                const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1])));
                let prevT = 0, prevOk = !bad(a);
                if (i === 0) startKept = prevOk;
                if (prevOk && !cur) cur = [a];
                for (let k = 1; k <= n; k++) {
                    const t = k / n, ok = !bad(at(t));
                    if (ok !== prevOk) {
                        // Refine the boundary between the last kept and the first dropped sample
                        let lo = prevT, hi = t;
                        for (let it = 0; it < 12; it++) {
                            const m = (lo + hi) / 2;
                            if ((!bad(at(m))) === prevOk) lo = m; else hi = m;
                        }
                        cutAny = true;
                        if (prevOk) { cur.push(at(lo)); runs.push(cur); cur = null; }
                        else cur = [at(hi)];
                    }
                    prevT = t; prevOk = ok;
                }
                if (prevOk) { if (!cur) cur = [a]; cur.push(b); }
            }
            if (!cutAny && cur) { out.push(g); return; }
            if (cur) {
                // A loop cut open somewhere: its last run continues into the first one through the start point
                if (g.closed && startKept && runs.length) runs[0] = cur.concat(runs[0].slice(1));
                else runs.push(cur);
            }
            runs.forEach(function(r) {
                const pts = _dedupe(r, false);
                let L = 0;
                for (let i = 0; i + 1 < pts.length; i++) L += Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
                if (pts.length >= 2 && L >= 2) out.push(Object.assign({}, g, { pts: pts, closed: false }));
            });
        });
        return out;
    }

    // ---------- 3D preview: the cuts are real geometry below the outer face ----------
    // Preview space is cm, origin at the front's bottom-left corner, z = 0 on the outer face, -z into the board.
    // The board itself is a solid box whose face would hide anything below it, so the cut shader keeps each
    // fragment's true position for lighting but writes the depth of the point where its view ray crosses the face:
    // the cut wins over the face exactly where it is seen through it, and anything in front of the door still hides it.
    // Back faces of the cut walls are drawn as the surface they were cut from (lip colour, lit with the face normal),
    // which is what the lip of a real cut hides. Fragments seen through the face outside the board are dropped.
    const CUT_LIP = 0.04;           // cm: small round-over on every cut edge, catches the light
    const SURF_FLOOR_C = 0.96;      // shade of a wide pocketed field (capsule_beaded) relative to the paint
    const HANDLE_FLOOR_C = 0.74;    // shade of a deep handle recess floor

    const _CUT_VERT = [
        '#include <project_vertex>',
        'vFdL = transformed;',
        '{',
        '\tvec3 fdC0 = modelViewMatrix[0].xyz, fdC1 = modelViewMatrix[1].xyz, fdC2 = modelViewMatrix[2].xyz, fdT = modelViewMatrix[3].xyz;',
        '\tvec3 fdS = vec3(dot(fdC0, fdC0), dot(fdC1, fdC1), dot(fdC2, fdC2));',
        '\tbool fdOrtho = projectionMatrix[3][3] > 0.5;',
        '\tvec3 fdCam = -vec3(dot(fdC0, fdT), dot(fdC1, fdT), dot(fdC2, fdT)) / fdS;',
        '\tvec3 fdDir = -vec3(fdC0.z, fdC1.z, fdC2.z) / fdS;',
        '\tvFdRay = fdOrtho ? fdDir : transformed - fdCam;',
        '\tif ((fdOrtho || fdCam.z > 0.0) && vFdRay.z < -1e-6) {',
        // fdLift > 0: slide the vertex up its view ray by fdLift (the deepest cut lands on the face) — keeps the
        // true front-to-back order among the cuts, which convex reeds need (one hill hides the next)
        '\t\tvec3 fdP = fdLift > 0.0 ? transformed + vFdRay * (fdLift / vFdRay.z) : transformed - vFdRay * (transformed.z / vFdRay.z);',
        '\t\tvec4 fdClip = projectionMatrix * modelViewMatrix * vec4(fdP, 1.0);',
        '\t\tif (fdClip.w > 0.0) gl_Position.z = clamp(fdClip.z / fdClip.w, -1.0, 1.0) * gl_Position.w;',
        '\t}',
        '}'
    ].join('\n');
    const _CUT_WORLDPOS = [
        '#include <worldpos_vertex>',
        '#ifdef USE_SHADOWMAP',
        '\tworldPosition = modelMatrix * vec4(transformed.xy, 0.0, 1.0);',
        '#endif'
    ].join('\n');
    const _CUT_FRAG = [
        '{',
        '\tif (vFdRay.z > -1e-6) discard;',
        '\tvec2 fdHit = vFdL.xy - vFdRay.xy * (vFdL.z / vFdRay.z);',
        '\tif (fdHit.x < -0.02 || fdHit.y < -0.02 || fdHit.x > fdSize.x + 0.02 || fdHit.y > fdSize.y + 0.02) discard;',
        '}',
        '#include <clipping_planes_fragment>'
    ].join('\n');

    // Painted-board material for the cuts: the door's own material, shaded per vertex
    function _cutMaterial(THREE, baseMat, wCm, hCm, side, offset, envK, lift) {
        const m = (baseMat && !Array.isArray(baseMat) && baseMat.isMeshStandardMaterial && typeof baseMat.clone === 'function')
            ? baseMat.clone()
            : new THREE.MeshStandardMaterial({ color: (baseMat && baseMat.color) ? baseMat.color : 0xdddddd, roughness: 0.8, metalness: 0 });
        m.vertexColors = true;
        m.side = side;
        m.transparent = false;
        m.opacity = 1;
        m.polygonOffset = true;
        m.polygonOffsetFactor = -offset;
        m.polygonOffsetUnits = -offset;
        if (envK != null && typeof m.envMapIntensity === 'number') m.envMapIntensity *= envK;
        const sizeU = { value: new THREE.Vector2(wCm, hCm) }, liftU = { value: lift || 0 };
        m.onBeforeCompile = function(sh) {
            sh.uniforms.fdSize = sizeU;
            sh.uniforms.fdLift = liftU;
            sh.vertexShader = 'uniform float fdLift;\nvarying vec3 vFdL;\nvarying vec3 vFdRay;\n' + sh.vertexShader
                .replace('#include <project_vertex>', _CUT_VERT)
                .replace('#include <worldpos_vertex>', _CUT_WORLDPOS);
            sh.fragmentShader = 'uniform vec2 fdSize;\nvarying vec3 vFdL;\nvarying vec3 vFdRay;\n' + sh.fragmentShader
                .replace('#include <clipping_planes_fragment>', _CUT_FRAG);
        };
        return m;
    }

    // Geometry accumulator: position / normal / shade (c) / occluder shade (oc) / uv (front-relative, like the box face)
    function _cutBuf(wCm, hCm) { return { p: [], n: [], c: [], oc: [], uv: [], ix: [], W: wCm, H: hCm }; }

    function _cutVert(b, x, y, z, nx, ny, nz, c, oc) {
        const l = Math.hypot(nx, ny, nz) || 1;
        b.p.push(x, y, z);
        b.n.push(nx / l, ny / l, nz / l);
        b.c.push(c);
        b.oc.push(oc);
        b.uv.push(x / b.W, y / b.H);
        return b.p.length / 3 - 1;
    }

    // Wind every triangle so its front side faces along its vertex normals (into the cut / up out of the floor)
    function _cutTri(b, i0, i1, i2) {
        const p = b.p, n = b.n;
        const ax = p[3 * i1] - p[3 * i0], ay = p[3 * i1 + 1] - p[3 * i0 + 1], az = p[3 * i1 + 2] - p[3 * i0 + 2];
        const bx = p[3 * i2] - p[3 * i0], by = p[3 * i2 + 1] - p[3 * i0 + 1], bz = p[3 * i2 + 2] - p[3 * i0 + 2];
        const cx = ay * bz - az * by, cy = az * bx - ax * bz, cz = ax * by - ay * bx;
        if (Math.hypot(cx, cy, cz) < 1e-9) return;
        const sx = n[3 * i0] + n[3 * i1] + n[3 * i2], sy = n[3 * i0 + 1] + n[3 * i1 + 1] + n[3 * i2 + 1], sz = n[3 * i0 + 2] + n[3 * i1 + 2] + n[3 * i2 + 2];
        if (cx * sx + cy * sy + cz * sz >= 0) b.ix.push(i0, i1, i2);
        else b.ix.push(i0, i2, i1);
    }

    function _cutQuad(b, a, c, d, e) { _cutTri(b, a, c, d); _cutTri(b, a, d, e); }

    // Sweep a cross-section along a path. Profile points: { o (along the path's left normal), z, no, nz, c, oc }
    function _cutSweep(b, path, closed, prof) {
        const n = path.length;
        if (n < 2) return;
        const rows = [];
        for (let i = 0; i < n; i++) {
            const prev = i > 0 ? path[i - 1] : (closed ? path[n - 1] : null);
            const next = i < n - 1 ? path[i + 1] : (closed ? path[0] : null);
            const unitN = function(a, c) {
                const dx = c[0] - a[0], dy = c[1] - a[1], L = Math.hypot(dx, dy) || 1;
                return [-dy / L, dx / L];
            };
            const nIn = prev ? unitN(prev, path[i]) : null, nOut = next ? unitN(path[i], next) : null;
            const ref = nOut || nIn;
            let m = (nIn && nOut) ? [nIn[0] + nOut[0], nIn[1] + nOut[1]] : ref;
            let ml = Math.hypot(m[0], m[1]);
            if (ml < 1e-6) { m = ref; ml = 1; }
            m = [m[0] / ml, m[1] / ml];
            const sc = 1 / Math.max(0.35, m[0] * ref[0] + m[1] * ref[1]);
            const x = path[i][0], y = path[i][1];
            rows.push(prof.map(function(q) {
                return _cutVert(b, x + m[0] * q.o * sc, y + m[1] * q.o * sc, q.z, m[0] * q.no, m[1] * q.no, q.nz, q.c, q.oc);
            }));
        }
        const segs = closed ? n : n - 1;
        for (let i = 0; i < segs; i++) {
            const r0 = rows[i], r1 = rows[(i + 1) % n];
            for (let j = 0; j + 1 < prof.length; j++) _cutQuad(b, r0[j], r1[j], r1[j + 1], r0[j + 1]);
        }
    }

    // Round end of a stopped groove: the half profile (lip → centre) turned half a circle around the end point.
    // u = outward direction along the groove, nL = the groove's left normal at that end.
    function _cutCap(b, end, u, nL, half) {
        const K = 10, rows = [];
        for (let k = 0; k <= K; k++) {
            const phi = -Math.PI / 2 + Math.PI * k / K;
            const vx = u[0] * Math.cos(phi) + nL[0] * Math.sin(phi), vy = u[1] * Math.cos(phi) + nL[1] * Math.sin(phi);
            rows.push(half.map(function(q) {
                return _cutVert(b, end[0] + vx * q.o, end[1] + vy * q.o, q.z, vx * q.no, vy * q.no, q.nz, q.c, q.oc);
            }));
        }
        for (let k = 0; k < K; k++) {
            for (let j = 0; j + 1 < half.length; j++) _cutQuad(b, rows[k][j], rows[k + 1][j], rows[k + 1][j + 1], rows[k][j + 1]);
        }
    }

    // Groove cross-section (round-nose tool): lip round-over, straight wall, cove into the floor.
    // Returns { half: left lip → centre, full: left lip → right lip }. z0 = level of the surface it is cut from.
    function _grooveProfile(hw, d, z0, hostC) {
        const lip = Math.min(CUT_LIP, d * 0.3, hw * 0.3);
        const r = Math.max(0.01, Math.min(hw, d - lip));
        const shade = function(z) {
            const f = Math.max(0, Math.min(1, (z0 - z) / d));
            return hostC * (1 - 0.42 * Math.pow(f, 0.8));
        };
        const half = [{ o: hw + lip, z: z0, no: 0, nz: 1 }];
        for (let k = 1; k <= 2; k++) {
            const a = Math.PI / 2 + (Math.PI / 2) * k / 2;
            half.push({ o: hw + lip + lip * Math.cos(a), z: z0 - lip + lip * Math.sin(a), no: Math.cos(a), nz: Math.sin(a) });
        }
        if (d - r > lip + 1e-4) half.push({ o: hw, z: z0 - d + r, no: -1, nz: 0 });
        for (let k = 1; k <= 5; k++) {
            const a = -(Math.PI / 2) * k / 5;
            half.push({ o: hw - r + r * Math.cos(a), z: z0 - d + r + r * Math.sin(a), no: -Math.cos(a), nz: -Math.sin(a) });
        }
        if (hw - r > 1e-4) half.push({ o: 0, z: z0 - d, no: 0, nz: 1 });
        half.forEach(function(q) { q.c = shade(q.z); q.oc = hostC; });
        const right = half.filter(function(q) { return q.o > 1e-6; }).reverse().map(function(q) {
            return { o: -q.o, z: q.z, no: -q.no, nz: q.nz, c: q.c, oc: q.oc };
        });
        return { half: half, full: half.concat(right) };
    }

    // Reed cross-section: a circular hill, crest on z0, bases (shared with the neighbouring reeds) at z0 - d.
    // Same { half, full } layout as _grooveProfile; the half turned around a reed end gives its rounded tip.
    function _reedProfile(hw, d, z0, hostC) {
        const K = 8, half = [];
        const shade = function(z) { return hostC * (1 - 0.3 * Math.pow(Math.max(0, Math.min(1, (z0 - z) / d)), 1.2)); };
        if (d <= hw) {
            const R = (hw * hw + d * d) / (2 * d), phiMax = Math.asin(Math.min(1, hw / R));
            for (let k = K; k >= 0; k--) {
                const phi = phiMax * k / K;
                half.push({ o: R * Math.sin(phi), z: z0 - R + R * Math.cos(phi), no: Math.sin(phi), nz: Math.cos(phi) });
            }
        } else {
            for (let k = K; k >= 0; k--) {
                const t = (Math.PI / 2) * k / K;
                const no = d * Math.sin(t), nz = hw * Math.cos(t);
                half.push({ o: hw * Math.sin(t), z: z0 - d + d * Math.cos(t), no: no, nz: nz });
            }
        }
        half.forEach(function(q) { q.c = shade(q.z); q.oc = hostC; });
        const right = half.filter(function(q) { return q.o > 1e-6; }).reverse().map(function(q) {
            return { o: -q.o, z: q.z, no: -q.no, nz: q.nz, c: q.c, oc: q.oc };
        });
        return { half: half, full: half.concat(right) };
    }

    // Reed run a → b; at an end flagged in `wall` the reed runs on to the field outline (cut square by the wall)
    // instead of ending in the tool's round tip. Each profile point o gets its own end on the outline.
    function _reedSweepToWall(b, a, c, prof, wall, field) {
        const dx = c[0] - a[0], dy = c[1] - a[1], L = Math.hypot(dx, dy) || 1, u = [dx / L, dy / L], nL = [-u[1], u[0]];
        const r0 = [], r1 = [];
        prof.forEach(function(q) {
            const qa = [a[0] + nL[0] * q.o, a[1] + nL[1] * q.o], qc = [c[0] + nL[0] * q.o, c[1] + nL[1] * q.o];
            let ta = wall[0] ? _rayExit(qa, [-u[0], -u[1]], field) : 0, tc = wall[1] ? _rayExit(qc, u, field) : 0;
            if (!isFinite(ta)) ta = 0;
            if (!isFinite(tc)) tc = 0;
            r0.push(_cutVert(b, qa[0] - u[0] * ta, qa[1] - u[1] * ta, q.z, nL[0] * q.no, nL[1] * q.no, q.nz, q.c, q.oc));
            r1.push(_cutVert(b, qc[0] + u[0] * tc, qc[1] + u[1] * tc, q.z, nL[0] * q.no, nL[1] * q.no, q.nz, q.c, q.oc));
        });
        for (let j = 0; j + 1 < prof.length; j++) _cutQuad(b, r0[j], r1[j], r1[j + 1], r0[j + 1]);
    }

    // Plan outline of the material a reed removes: its run widened by hw, with round ends (CCW).
    // wall / field: ends that run on to the field outline (see _reedSweepToWall) follow the outline instead.
    function _reedFootprint(a, b, hw, wall, field) {
        if (wall && (wall[0] || wall[1])) {
            const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1, u = [dx / L, dy / L], nL = [-u[1], u[0]];
            const K = 10, out = [], base = Math.atan2(u[1], u[0]);
            const side = function(c, sgn, onWall, a0) {
                for (let k = 0; k <= K; k++) {
                    if (onWall) {
                        const o = sgn * (-hw + 2 * hw * k / K), q = [c[0] + nL[0] * o, c[1] + nL[1] * o];
                        const dir = sgn > 0 ? u : [-u[0], -u[1]];
                        let t = _rayExit(q, dir, field);
                        if (!isFinite(t)) t = 0;
                        out.push([q[0] + dir[0] * t, q[1] + dir[1] * t]);
                    } else {
                        const t = a0 + Math.PI * k / K;
                        out.push([c[0] + hw * Math.cos(t), c[1] + hw * Math.sin(t)]);
                    }
                }
            };
            side(b, 1, wall[1], base - Math.PI / 2);
            side(a, -1, wall[0], base + Math.PI / 2);
            return _signedArea(out) < 0 ? out.reverse() : out;
        }
        const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1, ux = dx / L, uy = dy / L, N = 8, pts = [];
        const arc = function(c, a0) {
            for (let i = 0; i <= N; i++) {
                const t = a0 + Math.PI * i / N;
                pts.push([c[0] + hw * Math.cos(t), c[1] + hw * Math.sin(t)]);
            }
        };
        const base = Math.atan2(uy, ux);
        arc(b, base - Math.PI / 2);
        arc(a, base + Math.PI / 2);
        return _signedArea(pts) < 0 ? pts.reverse() : pts;
    }

    // Pocket wall cross-section along the inward normal: lip round-over, wall, corner cove, shaded skirt on the floor
    // bare: straight wall down to -d, no corner cove / floor skirt (a reed field: the reeds meet the wall there)
    function _pocketProfile(d, wallC, floorC, bare) {
        const lip = Math.min(CUT_LIP + 0.01, d * 0.3);
        const rc = Math.max(0.01, Math.min(0.25, d * 0.4, d - lip));
        const skirt = Math.min(0.5, d);
        const shade = function(z) { return 1 - (1 - wallC) * Math.pow(Math.max(0, Math.min(1, -z / d)), 0.8); };
        const out = [{ o: -lip, z: 0, no: 0, nz: 1 }];
        for (let k = 1; k <= 2; k++) {
            const a = (Math.PI / 2) * (1 - k / 2);
            out.push({ o: -lip + lip * Math.cos(a), z: -lip + lip * Math.sin(a), no: Math.cos(a), nz: Math.sin(a) });
        }
        if (bare) {
            out.push({ o: 0, z: -d, no: 1, nz: 0 });
            out.forEach(function(q) { q.c = shade(q.z); q.oc = 1; });
            return out;
        }
        if (d - rc > lip + 1e-4) out.push({ o: 0, z: -d + rc, no: 1, nz: 0 });
        for (let k = 1; k <= 4; k++) {
            const a = Math.PI + (Math.PI / 2) * k / 4;
            out.push({ o: rc + rc * Math.cos(a), z: -d + rc + rc * Math.sin(a), no: -Math.cos(a), nz: -Math.sin(a) });
        }
        out.forEach(function(q) { q.c = shade(q.z); q.oc = 1; });
        out.push({ o: rc + skirt, z: -d, no: 0, nz: 1, c: floorC, oc: 1 });
        return out;
    }

    function _dedupe(pts, closed) {
        const out = [];
        pts.forEach(function(p) {
            const q = out[out.length - 1];
            if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-3) out.push(p);
        });
        if (closed && out.length > 2 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) <= 1e-3) out.pop();
        return out;
    }

    function _signedArea(pts) {
        let a = 0;
        for (let i = 0; i < pts.length; i++) {
            const p = pts[i], q = pts[(i + 1) % pts.length];
            a += p[0] * q[1] - q[0] * p[1];
        }
        return a / 2;
    }

    function _inPoly(p, poly) {
        let inside = false;
        for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
            const a = poly[i], c = poly[j];
            if ((a[1] > p[1]) !== (c[1] > p[1]) && p[0] < (c[0] - a[0]) * (p[1] - a[1]) / (c[1] - a[1]) + a[0]) inside = !inside;
        }
        return inside;
    }

    function _distToPath(p, pts, closed) {
        let best = Infinity;
        const n = closed ? pts.length : pts.length - 1;
        for (let i = 0; i < n; i++) {
            const a = pts[i], c = pts[(i + 1) % pts.length];
            const dx = c[0] - a[0], dy = c[1] - a[1], L2 = dx * dx + dy * dy;
            const t = L2 > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2)) : 0;
            best = Math.min(best, Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy));
        }
        return best;
    }

    // Parts of a groove path that lie outside every polygon (a deep handle recess removes the groove inside it)
    function _pathOutside(pts, closed, polys) {
        if (!polys.length) return [{ pts: pts, closed: closed }];
        const path = closed ? pts.concat([pts[0]]) : pts;
        const out = [];
        let cur = null, cutAny = false, firstKept = false;
        for (let i = 0; i + 1 < path.length; i++) {
            const a = path[i], b = path[i + 1], rx = b[0] - a[0], ry = b[1] - a[1];
            const ts = [0, 1];
            polys.forEach(function(poly) {
                for (let k = 0; k < poly.length; k++) {
                    const c = poly[k], d = poly[(k + 1) % poly.length], sx = d[0] - c[0], sy = d[1] - c[1];
                    const den = rx * sy - ry * sx;
                    if (Math.abs(den) < 1e-12) continue;
                    const qx = c[0] - a[0], qy = c[1] - a[1];
                    const t = (qx * sy - qy * sx) / den, u = (qx * ry - qy * rx) / den;
                    if (t > 0 && t < 1 && u >= 0 && u <= 1) ts.push(t);
                }
            });
            ts.sort(function(x, y) { return x - y; });
            const at = function(t) { return [a[0] + rx * t, a[1] + ry * t]; };
            for (let k = 0; k + 1 < ts.length; k++) {
                if (ts[k + 1] - ts[k] < 1e-9) continue;
                const mid = at((ts[k] + ts[k + 1]) / 2);
                if (polys.some(function(poly) { return _inPoly(mid, poly); })) {
                    cutAny = true;
                    if (cur) { out.push(cur); cur = null; }
                    continue;
                }
                if (i === 0 && ts[k] === 0) firstKept = true;
                if (!cur) cur = [at(ts[k])];
                cur.push(at(ts[k + 1]));
            }
        }
        if (!cutAny) return [{ pts: pts, closed: closed }];
        // A loop cut open somewhere: its last and first runs meet at the loop's start point
        if (closed && cur && firstKept && out.length) out[0] = cur.concat(out[0].slice(1));
        else if (cur) out.push(cur);
        return out.map(function(p) { return { pts: _dedupe(p, false), closed: false }; })
            .filter(function(p) { return p.pts.length >= 2; });
    }

    // Wall runs of a pocket: edges on the board edge or shared with a neighbouring pocket get no wall
    function _pocketWallRuns(pk, idx, pockets, wCm, hCm) {
        const pts = pk.pts, n = pts.length, keep = [];
        for (let i = 0; i < n; i++) {
            const a = pts[i], b = pts[(i + 1) % n], dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy);
            if (L < 1e-4) { keep.push(false); continue; }
            const probe = [(a[0] + b[0]) / 2 + (dy / L) * 0.05, (a[1] + b[1]) / 2 - (dx / L) * 0.05];
            let k = probe[0] > 0 && probe[0] < wCm && probe[1] > 0 && probe[1] < hCm;
            for (let j = 0; k && j < pockets.length; j++) {
                if (j !== idx && pockets[j].d >= pk.d - 1e-6 && _inPoly(probe, pockets[j].pts)) k = false;
            }
            keep.push(k);
        }
        const start = keep.indexOf(false);
        if (start < 0) return [{ pts: pts, closed: true }];
        const runs = [];
        let cur = null;
        for (let s = 1; s <= n; s++) {
            const i = (start + s) % n;
            if (keep[i]) {
                if (!cur) cur = [pts[i]];
                cur.push(pts[(i + 1) % n]);
            } else if (cur) { runs.push(cur); cur = null; }
        }
        if (cur) runs.push(cur);
        return runs.map(function(r) { return { pts: r, closed: false }; });
    }

    function _pocketFloor(THREE, b, pk, floorC) {
        const pts = _dedupe(pk.pts.map(function(p) {
            return [Math.max(0, Math.min(b.W, p[0])), Math.max(0, Math.min(b.H, p[1]))];
        }), true);
        if (pts.length < 3 || Math.abs(_signedArea(pts)) < 1e-4) return;
        const faces = THREE.ShapeUtils.triangulateShape(pts.map(function(p) { return new THREE.Vector2(p[0], p[1]); }), []);
        const ids = pts.map(function(p) { return _cutVert(b, p[0], p[1], -pk.d, 0, 0, 1, floorC, floorC); });
        faces.forEach(function(f) { _cutTri(b, ids[f[0]], ids[f[1]], ids[f[2]]); });
    }

    // occluder: same triangles, face normal (flipped by BackSide), shaded as the surface the cut was made in
    function _cutGeo(THREE, bufs, occluder) {
        const p = [], n = [], c = [], uv = [], ix = [];
        let base = 0;
        bufs.forEach(function(b) {
            for (let t = 0; t < b.ix.length; t += 3) {
                const i0 = b.ix[t], i1 = b.ix[t + 1], i2 = b.ix[t + 2];
                // Floors and flat lips face any viewer in front of the door, so they never act as an occluder
                if (occluder && b.n[3 * i0 + 2] + b.n[3 * i1 + 2] + b.n[3 * i2 + 2] > 2.85) continue;
                ix.push(i0 + base, i1 + base, i2 + base);
            }
            for (let i = 0; i < b.p.length; i++) p.push(b.p[i]);
            for (let i = 0; i < b.uv.length; i++) uv.push(b.uv[i]);
            const nv = b.p.length / 3;
            for (let i = 0; i < nv; i++) {
                if (occluder) n.push(0, 0, -1); else n.push(b.n[3 * i], b.n[3 * i + 1], b.n[3 * i + 2]);
                const k = occluder ? b.oc[i] : b.c[i];
                c.push(k, k, k);
            }
            base += nv;
        });
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
        geo.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
        geo.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
        geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
        geo.setIndex(ix);
        return geo;
    }

    /**
     * 3D preview of the routing on a front (Three.js). Returns a Group whose local origin is the front's
     * bottom-left corner on its outer face (engine cm). Pass the front's base material: the cuts use its paint.
     * Raised reliefs (capsule_beaded rim) need no geometry: the rim is the uncut face between its pockets.
     */
    function buildPreview(THREE, spec, wCm, hCm, opts, baseMat) {
        const g = new THREE.Group();
        const o = ops(spec, wCm * 10, hCm * 10, opts);
        if (!o.grooves.length && !o.pockets.length) return g;
        const toCm = function(pts) { return pts.map(function(p) { return [p[0] / 10, p[1] / 10]; }); };
        // Surface pockets (wide shallow fields) and handle recesses (deep, may sit inside a field) stay on separate layers
        const floorsS = _cutBuf(wCm, hCm), wallsS = _cutBuf(wCm, hCm);
        const floorsH = _cutBuf(wCm, hCm), wallsH = _cutBuf(wCm, hCm), cuts = _cutBuf(wCm, hCm);

        const pockets = o.pockets.map(function(pk) {
            let pts = _dedupe(toCm(pk.pts), true);
            if (_signedArea(pts) < 0) pts = pts.slice().reverse();
            return { pts: pts, d: pk.depth / 10, surface: !!pk.surface, reedField: pk.tag === 'reed_field' };
        }).filter(function(pk) { return pk.pts.length >= 3 && pk.d > 0 && Math.abs(_signedArea(pk.pts)) > 1e-3; });
        // A reed field's floor lies above the reed valleys: drawn first and without depth, the reeds paint over it
        const floorsF = _cutBuf(wCm, hCm);
        pockets.forEach(function(pk, i) {
            const floorC = pk.surface ? SURF_FLOOR_C : HANDLE_FLOOR_C;
            _pocketFloor(THREE, pk.reedField ? floorsF : (pk.surface ? floorsS : floorsH), pk, floorC);
            const prof = _pocketProfile(pk.d, pk.surface ? 0.8 : 0.6, floorC, pk.reedField);
            _pocketWallRuns(pk, i, pockets, wCm, hCm).forEach(function(run) {
                _cutSweep(pk.surface ? wallsS : wallsH, run.pts, run.closed, prof);
            });
        });

        const surf = pockets.filter(function(pk) { return pk.surface; });
        const handles = pockets.filter(function(pk) { return !pk.surface; }).map(function(pk) { return pk.pts; });
        const pieces = [];
        o.grooves.forEach(function(gr) {
            if (gr.profile === 'rest3d') return;
            const pts = _dedupe(toCm(gr.pts), gr.closed);
            if (pts.length < 2) return;
            const k = Math.floor((pts.length - 1) / 2), q = pts[k], r = pts[(k + 1) % pts.length];
            const mid = [(q[0] + r[0]) / 2, (q[1] + r[1]) / 2];
            let host = 0;
            surf.forEach(function(pk) { if (_inPoly(mid, pk.pts)) host = Math.max(host, pk.d); });
            const d = gr.depth / 10 - host;
            if (d < 0.02) return;
            const field = gr.field ? toCm(gr.field) : null;
            _pathOutside(pts, gr.closed, handles).forEach(function(pc) {
                const piece = { pts: pc.pts, closed: pc.closed, hw: gr.width / 20, d: d, host: host, reed: gr.profile === 'reed', field: field, wall: [false, false] };
                if (field && !pc.closed && pc.pts.length >= 2) {
                    piece.wall = [0, 1].map(function(sd) { return !!_reedWallEnd(pc.pts, sd, piece.hw, field, wCm, hCm, 0.05); });
                }
                pieces.push(piece);
            });
        });
        // Reeds: where the reeded field meets uncut face (sides of the outer reeds, round tips) a wall drops to the
        // reed bases. Footprints that touch each other or a deeper handle recess get no wall there.
        const reeds = pieces.filter(function(pc) { return pc.reed && !pc.closed && pc.pts.length >= 2; });
        const prints = reeds.map(function(pc) {
            return { pts: _reedFootprint(pc.pts[0], pc.pts[pc.pts.length - 1], pc.hw, pc.wall, pc.field), d: pc.d + pc.host, host: pc.host };
        });
        const printNeighbours = prints.concat(pockets.filter(function(pk) { return !pk.surface; }));
        prints.forEach(function(fp, i) {
            // In a sunk field the lip these walls fall from is the field floor (its shade when seen as an occluder)
            const prof = _pocketProfile(fp.d - fp.host, 0.8, 0.8).map(function(q) {
                return Object.assign({}, q, { z: q.z - fp.host, oc: fp.host > 0 ? SURF_FLOOR_C : q.oc });
            });
            _pocketWallRuns(fp, i, printNeighbours, wCm, hCm).forEach(function(run) {
                _cutSweep(wallsS, run.pts, run.closed, prof);
            });
        });
        let lift = 0;
        if (reeds.length) {
            pockets.forEach(function(pk) { lift = Math.max(lift, pk.d); });
            pieces.forEach(function(pc) { lift = Math.max(lift, pc.d + pc.host); });
        }
        const capWanted = function(p, self) {
            if (p[0] < 0.05 || p[1] < 0.05 || p[0] > wCm - 0.05 || p[1] > hCm - 0.05) return false;
            if (handles.some(function(poly) { return _inPoly(p, poly) || _distToPath(p, poly, true) < 0.05; })) return false;
            return !pieces.some(function(pc, j) { return j !== self && _distToPath(p, pc.pts, pc.closed) < pc.hw + 0.05; });
        };
        pieces.forEach(function(pc, i) {
            const prof = (pc.reed ? _reedProfile : _grooveProfile)(pc.hw, pc.d, -pc.host, pc.host > 0 ? SURF_FLOOR_C : 1);
            if (pc.wall[0] || pc.wall[1]) _reedSweepToWall(cuts, pc.pts[0], pc.pts[pc.pts.length - 1], prof.full, pc.wall, pc.field);
            else _cutSweep(cuts, pc.pts, pc.closed, prof.full);
            if (pc.closed) return;
            const n = pc.pts.length;
            [[pc.pts[0], pc.pts[1], -1, 0], [pc.pts[n - 1], pc.pts[n - 2], 1, 1]].forEach(function(e) {
                if (pc.wall[e[3]] || !capWanted(e[0], i)) return;
                const dx = e[0][0] - e[1][0], dy = e[0][1] - e[1][1], L = Math.hypot(dx, dy) || 1;
                const u = [dx / L, dy / L];
                // groove direction at this end, for its left normal
                const dir = e[2] > 0 ? u : [-u[0], -u[1]];
                _cutCap(cuts, e[0], u, [-dir[1], dir[0]], prof.half);
            });
        });

        const hasFieldFloor = floorsF.ix.length > 0;
        const add = function(bufs, side, offset, envK, occluder, noDepth) {
            const geo = _cutGeo(THREE, bufs, occluder);
            if (!geo.index || !geo.index.count) { geo.dispose(); return; }
            const mat = _cutMaterial(THREE, baseMat, wCm, hCm, side, offset, envK, lift);
            if (noDepth) mat.depthWrite = false;
            const m = new THREE.Mesh(geo, mat);
            m.receiveShadow = true;
            m.castShadow = false;
            // the depth-less field floor must land after the door box and before every other cut
            if (hasFieldFloor) m.renderOrder = noDepth ? 1 : 2;
            g.add(m);
        };
        // Larger polygon offset wins where cuts overlap: field < handle recess < grooves < lips (occluders)
        add([floorsF], THREE.FrontSide, 1, 0.75, false, true);
        add([floorsS], THREE.FrontSide, 1, 0.75, false);
        add([wallsS], THREE.FrontSide, 2, 0.6, false);
        add([floorsH], THREE.FrontSide, 3, 0.75, false);
        add([wallsH], THREE.FrontSide, 4, 0.6, false);
        add([cuts], THREE.FrontSide, 5, 0.6, false);
        add([wallsS, wallsH, cuts], THREE.BackSide, 6, 1, true);
        g.traverse(function(c) { c.userData.cncSkip = 'frontDesign'; c.userData.frontDesignPreview = true; });
        return g;
    }

    function _svgPts(pts, ox, oy, H, clampW, clampH) {
        return pts.map(function(p) {
            const x = clampW ? Math.max(0, Math.min(clampW, p[0])) : p[0];
            const y = clampH ? Math.max(0, Math.min(clampH, p[1])) : p[1];
            return (ox + x).toFixed(1) + ',' + (oy + (H - y)).toFixed(1);
        });
    }

    /** Crisp SVG thumbnail of a double-door front showing the given groove pattern (generated from ops()). */
    function patternSvg(id) {
        const dw = 300, dh = 660, gap = 8, pad = 26;
        const W = dw * 2 + gap, vw = W + pad * 2, vh = dh + pad * 2;
        const spec = { pattern: id, handle: 'none', pitch: 42, frame: 52, grooveWidth: 8, reedWidth: 24 };
        const leaves = [
            { ox: pad, oy: pad, w: dw, h: dh, tile: { x0: 0, y0: 0, W: W, H: dh, unit: dw } },
            { ox: pad + dw + gap, oy: pad, w: dw, h: dh, tile: { x0: dw + gap, y0: 0, W: W, H: dh, unit: dw } }
        ];
        const boards = '<rect x="' + (pad - 6) + '" y="' + (pad - 6) + '" width="' + (W + 12) + '" height="' + (dh + 12) + '" rx="16" fill="#e2e8f0"/>'
            + '<rect x="' + pad + '" y="' + pad + '" width="' + dw + '" height="' + dh + '" rx="6" fill="#ffffff" stroke="#cbd5e1" stroke-width="5"/>'
            + '<rect x="' + (pad + dw + gap) + '" y="' + pad + '" width="' + dw + '" height="' + dh + '" rx="6" fill="#ffffff" stroke="#cbd5e1" stroke-width="5"/>';
        return _frontsSvg(spec, leaves, vw, vh, boards);
    }

    /** Thumbnail of three stacked drawer fronts with the given drawer pattern ('auto' = plain fronts). */
    function drawerPatternSvg(id) {
        const dw = 620, dh = 190, gap = 10, pad = 24;
        const H = dh * 3 + gap * 2, vw = dw + pad * 2, vh = H + pad * 2;
        const spec = { pattern: id === 'auto' ? 'none' : id, handle: 'none', pitch: 42, frame: 52, grooveWidth: 8, reedWidth: 24 };
        const leaves = [0, 1, 2].map(function(i) { return { ox: pad, oy: pad + i * (dh + gap), w: dw, h: dh }; });
        let boards = '<rect x="' + (pad - 6) + '" y="' + (pad - 6) + '" width="' + (dw + 12) + '" height="' + (H + 12) + '" rx="16" fill="#e2e8f0"/>';
        leaves.forEach(function(lf) {
            boards += '<rect x="' + lf.ox + '" y="' + lf.oy + '" width="' + dw + '" height="' + dh + '" rx="6" fill="#ffffff" stroke="#cbd5e1" stroke-width="5"/>';
        });
        if (id === 'auto') {
            boards += '<text x="' + (vw / 2) + '" y="' + (vh / 2 + 34) + '" text-anchor="middle" font-size="110" font-weight="700" fill="#059669" font-family="sans-serif">=</text>';
        }
        return _frontsSvg(spec, leaves, vw, vh, boards);
    }

    function _frontsSvg(spec, leaves, vw, vh, boards) {
        const paths = [], surfPolys = [], reliefPaths = [], reedPaths = [];
        leaves.forEach(function(lf) {
            const dw = lf.w, dh = lf.h, pad = lf.oy;
            const o = ops(spec, dw, dh, lf.tile ? { tile: lf.tile } : {});
            (o.pockets || []).forEach(function(pk) {
                if (!pk.surface || !pk.pts || pk.pts.length < 3) return;
                const s = _svgPts(pk.pts, lf.ox, pad, dh, dw, dh);
                surfPolys.push('<polygon points="' + s.join(' ') + '"/>');
            });
            o.grooves.forEach(function(g) {
                if (!g.pts || g.pts.length < 2 || g.profile === 'rest3d') return;
                const s = _svgPts(g.pts, lf.ox, pad, dh, dw, dh);
                if (g.profile === 'reed') {
                    reedPaths.push('<path stroke-width="' + (g.width * 0.55).toFixed(1) + '" d="M' + s.join('L') + '"/>');
                    return;
                }
                paths.push('<path d="M' + s.join('L') + (g.closed ? 'Z' : '') + '"/>');
            });
            (o.reliefs || []).forEach(function(rl) {
                if (!rl.pts || rl.pts.length < 2) return;
                const s = _svgPts(rl.pts, lf.ox, pad, dh, dw, dh);
                reliefPaths.push('<path d="M' + s.join('L') + (rl.closed ? 'Z' : '') + '"/>');
            });
        });
        return '<svg class="fd-thumb-svg" viewBox="0 0 ' + vw + ' ' + vh + '" aria-hidden="true">'
            + boards
            + (surfPolys.length ? '<g fill="#e2e8f0" opacity="0.75">' + surfPolys.join('') + '</g>' : '')
            + (reedPaths.length ? '<g fill="none" stroke="#94a3b8" stroke-linecap="round">' + reedPaths.join('') + '</g>' : '')
            + '<g fill="none" stroke="#475569" stroke-width="11" stroke-linecap="round" stroke-linejoin="round">' + paths.join('') + '</g>'
            + (reliefPaths.length
                ? '<g fill="none" stroke="#64748b" stroke-width="26" stroke-linecap="round" stroke-linejoin="round">' + reliefPaths.join('') + '</g>'
                + '<g fill="none" stroke="#ffffff" stroke-width="16" stroke-linecap="round" stroke-linejoin="round">' + reliefPaths.join('') + '</g>'
                : '')
            + '</svg>';
    }

    /** Crisp SVG thumbnail of a double-door seam showing the given integral routed handle (generated from ops()). */
    function handleSvg(id) {
        const dw = 180, dh = 460, gap = 6, pad = 22;
        const W = dw * 2 + gap, vw = W + pad * 2, vh = dh + pad * 2;
        const spec = { pattern: 'none', handle: id, handleLen: 170, handleY: 0, handleInset: 16 };
        const leaves = [
            { ox: pad, openSide: 'right' },
            { ox: pad + dw + gap, openSide: 'left' }
        ];
        const polys = [];
        leaves.forEach(function(lf) {
            const o = ops(spec, dw, dh, { openSide: lf.openSide });
            o.pockets.forEach(function(pk) {
                if (!pk.pts || pk.pts.length < 3) return;
                const s = _svgPts(pk.pts, lf.ox, pad, dh, dw, dh);
                polys.push('<polygon points="' + s.join(' ') + '"/>');
            });
        });
        return '<svg class="fd-thumb-svg" viewBox="0 0 ' + vw + ' ' + vh + '" aria-hidden="true">'
            + '<rect x="' + (pad - 5) + '" y="' + (pad - 5) + '" width="' + (W + 10) + '" height="' + (dh + 10) + '" rx="12" fill="#e2e8f0"/>'
            + '<rect x="' + pad + '" y="' + pad + '" width="' + dw + '" height="' + dh + '" rx="5" fill="#ffffff" stroke="#cbd5e1" stroke-width="4"/>'
            + '<rect x="' + (pad + dw + gap) + '" y="' + pad + '" width="' + dw + '" height="' + dh + '" rx="5" fill="#ffffff" stroke="#cbd5e1" stroke-width="4"/>'
            + '<g fill="#334155" stroke="#0f172a" stroke-width="3" stroke-linejoin="round">' + polys.join('') + '</g>'
            + '</svg>';
    }

    window.FrontDesign = {
        PATTERNS: PATTERNS, HANDLES: HANDLES, DEFAULTS: DEFAULTS, DRAWER_PATTERNS: DRAWER_PATTERNS,
        normalize: normalize, isActive: isActive, label: label, forFront: forFront, drawerPatternOf: drawerPatternOf,
        patternLabel: patternLabel, handleLabel: handleLabel, drawerPatternLabel: drawerPatternLabel,
        ops: ops, buildPreview: buildPreview,
        patternSvg: patternSvg, drawerPatternSvg: drawerPatternSvg, handleSvg: handleSvg
    };
})();
