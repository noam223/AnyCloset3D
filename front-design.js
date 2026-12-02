// ==========================================
// Designed fronts: routed groove patterns and integral (routed) pulls on door / drawer fronts.
// One geometry source for the 3D preview (engine-core.js) and the CNC export (export-cnc.js).
// All geometry is in mm, in the front's own plane, seen from OUTSIDE the cabinet:
// origin = bottom-left corner of the front, +x to the right, +y up.
//   grooves: { pts: [[x,y],...], closed, width, depth, tag }  — tool centreline, cut `width` wide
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
        { id: 'waves',    label: 'גלים' },
        { id: 'rings',      label: 'טבעות מעגליות (כמו גאיה)' },
        { id: 'arch_flutes',    label: 'קשת מלאה בחריצים (כמו אגם)' },
        { id: 'capsule_flutes', label: 'קפסולה מחורצת (ללא מסגרת)' },
        { id: 'capsule_beaded', label: 'קפסולה מחורצת + מסגרת בולטת' },
        { id: 'arch_open',      label: 'קשת פתוחה לתחתית (כמו עדי)' },
        { id: 'v_band',         label: 'רצועת חריצים מרכזית (כמו ברק)' }
    ];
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
        handleY: 0          // vertical position from bottom of door (mm); 0 = auto center (or 52% for bottom_recess)
    };
    const MIN_FRONT = 80;   // fronts narrower / shorter than this get no pattern

    function _num(v, d) { const n = Number(v); return isFinite(n) ? n : d; }

    function normalize(spec) {
        const s = Object.assign({}, DEFAULTS, spec || {});
        if (!PATTERNS.some(function(p) { return p.id === s.pattern; })) s.pattern = 'none';
        if (!HANDLES.some(function(h) { return h.id === s.handle; })) s.handle = 'none';
        s.pitch = Math.max(12, _num(s.pitch, DEFAULTS.pitch));
        s.grooveWidth = Math.max(2, Math.min(20, _num(s.grooveWidth, DEFAULTS.grooveWidth)));
        s.grooveDepth = Math.max(1, Math.min(12, _num(s.grooveDepth, DEFAULTS.grooveDepth)));
        s.margin = Math.max(0, _num(s.margin, DEFAULTS.margin));
        s.frame = Math.max(20, _num(s.frame, DEFAULTS.frame));
        s.handleDepth = Math.max(3, Math.min(14, _num(s.handleDepth, DEFAULTS.handleDepth)));
        s.handleInset = Math.max(0, _num(s.handleInset, DEFAULTS.handleInset));
        s.handleLen = Math.max(60, Math.min(2000, _num(s.handleLen, DEFAULTS.handleLen)));
        s.handleY = Math.max(0, Math.min(2600, _num(s.handleY, DEFAULTS.handleY)));
        return s;
    }

    function isActive(spec) {
        return !!spec && ((spec.pattern && spec.pattern !== 'none') || (spec.handle && spec.handle !== 'none'));
    }

    function patternLabel(id) { const p = PATTERNS.find(function(x) { return x.id === id; }); return p ? p.label : ''; }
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
        if (w < MIN_FRONT || h < MIN_FRONT) return { grooves: grooves, pockets: pockets, reliefs: reliefs };
        if (s.pattern === 'v_flutes') {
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
        } else if (s.pattern === 'waves') {
            const amp = Math.min(s.pitch * 0.3, 15), wave = 140, step = 10;
            const y0 = s.margin, y1 = h - s.margin;
            _spread(w, s.pitch).forEach(function(x) {
                if (x - amp < 0 || x + amp > w) return;
                const pts = [];
                for (let y = y0; y < y1; y += step) pts.push([x + amp * Math.sin(2 * Math.PI * y / wave), y]);
                pts.push([x + amp * Math.sin(2 * Math.PI * y1 / wave), y1]);
                add(pts);
            });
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
            const R = Math.min(40, along * 0.25), N = 24, pts = [];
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
                        closed: piece.closed, width: g.width, depth: g.depth, tag: g.tag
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
        return {
            grooves: pat.grooves,
            pockets: pat.pockets.concat(_handlePockets(s, wMm, hMm, opts.openSide)),
            reliefs: pat.reliefs
        };
    }

    function _ribbonGeo(THREE, items, zVal, widthScale) {
        const pos = [];
        items.forEach(function(gr) {
            const pts = gr.closed ? gr.pts.concat([gr.pts[0]]) : gr.pts;
            const hw = (gr.width / 20) * (widthScale || 1);
            for (let i = 0; i + 1 < pts.length; i++) {
                const ax = pts[i][0] / 10, ay = pts[i][1] / 10, bx = pts[i + 1][0] / 10, by = pts[i + 1][1] / 10;
                const dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy);
                if (L < 1e-6) continue;
                // Extend each segment by half a width so polyline joints stay closed
                const ux = dx / L, uy = dy / L, nx = -uy * hw, ny = ux * hw, ex = ux * hw, ey = uy * hw;
                const p0 = [ax - ex + nx, ay - ey + ny], p1 = [ax - ex - nx, ay - ey - ny];
                const p2 = [bx + ex - nx, by + ey - ny], p3 = [bx + ex + nx, by + ey + ny];
                pos.push(p0[0], p0[1], zVal, p1[0], p1[1], zVal, p2[0], p2[1], zVal,
                         p0[0], p0[1], zVal, p2[0], p2[1], zVal, p3[0], p3[1], zVal);
            }
        });
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        geo.computeVertexNormals();
        return geo;
    }

    /**
     * 3D preview of the routing on a front (Three.js). Returns a Group whose local origin is the front's
     * bottom-left corner on its outer face (engine cm). Pass the front's base material to tint the cuts.
     */
    function buildPreview(THREE, spec, wCm, hCm, opts, baseMat) {
        const g = new THREE.Group();
        const o = ops(spec, wCm * 10, hCm * 10, opts);
        if (!o.grooves.length && !o.pockets.length && !(o.reliefs && o.reliefs.length)) return g;
        const tint = function(k) {
            const m = new THREE.MeshStandardMaterial({ color: 0x777777, roughness: 0.85, metalness: 0 });
            if (baseMat && baseMat.color) m.color.copy(baseMat.color).multiplyScalar(k);
            m.polygonOffset = true; m.polygonOffsetFactor = -2; m.polygonOffsetUnits = -2;
            return m;
        };
        const Z = 0.03;
        // Surface pockets (shallow field pocketing for raised rim) sit underneath grooves
        o.pockets.forEach(function(pk) {
            const shape = new THREE.Shape(pk.pts.map(function(p) {
                return new THREE.Vector2(Math.max(0, Math.min(wCm, p[0] / 10)), Math.max(0, Math.min(hCm, p[1] / 10)));
            }));
            const isSurf = !!pk.surface;
            const m = new THREE.Mesh(new THREE.ShapeGeometry(shape), tint(isSurf ? 0.91 : 0.45));
            m.material.side = THREE.DoubleSide;
            m.position.z = isSurf ? (Z - 0.008) : (Z + 0.008);
            g.add(m);
        });
        if (o.grooves.length) {
            const mat = tint(0.62);
            mat.side = THREE.DoubleSide;
            g.add(new THREE.Mesh(_ribbonGeo(THREE, o.grooves, Z, 1), mat));
        }
        // Raised rim strips (e.g. capsule_beaded): shadow halo + proud bright bead
        if (o.reliefs && o.reliefs.length) {
            const shadowMat = tint(0.68);
            shadowMat.side = THREE.DoubleSide;
            g.add(new THREE.Mesh(_ribbonGeo(THREE, o.reliefs, Z + 0.04, 1.28), shadowMat));
            const rimMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.45, metalness: 0 });
            if (baseMat && baseMat.color) rimMat.color.copy(baseMat.color).lerp(new THREE.Color(0xffffff), 0.18);
            rimMat.side = THREE.DoubleSide;
            g.add(new THREE.Mesh(_ribbonGeo(THREE, o.reliefs, Z + 0.16, 1), rimMat));
        }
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
        const spec = { pattern: id, handle: 'none', pitch: 42, frame: 52, grooveWidth: 8 };
        const leaves = [
            { ox: pad, tile: { x0: 0, y0: 0, W: W, H: dh, unit: dw } },
            { ox: pad + dw + gap, tile: { x0: dw + gap, y0: 0, W: W, H: dh, unit: dw } }
        ];
        const paths = [], surfPolys = [], reliefPaths = [];
        leaves.forEach(function(lf) {
            const o = ops(spec, dw, dh, { tile: lf.tile });
            (o.pockets || []).forEach(function(pk) {
                if (!pk.surface || !pk.pts || pk.pts.length < 3) return;
                const s = _svgPts(pk.pts, lf.ox, pad, dh, dw, dh);
                surfPolys.push('<polygon points="' + s.join(' ') + '"/>');
            });
            o.grooves.forEach(function(g) {
                if (!g.pts || g.pts.length < 2) return;
                const s = _svgPts(g.pts, lf.ox, pad, dh, dw, dh);
                paths.push('<path d="M' + s.join('L') + (g.closed ? 'Z' : '') + '"/>');
            });
            (o.reliefs || []).forEach(function(rl) {
                if (!rl.pts || rl.pts.length < 2) return;
                const s = _svgPts(rl.pts, lf.ox, pad, dh, dw, dh);
                reliefPaths.push('<path d="M' + s.join('L') + (rl.closed ? 'Z' : '') + '"/>');
            });
        });
        return '<svg class="fd-thumb-svg" viewBox="0 0 ' + vw + ' ' + vh + '" aria-hidden="true">'
            + '<rect x="' + (pad - 6) + '" y="' + (pad - 6) + '" width="' + (W + 12) + '" height="' + (dh + 12) + '" rx="16" fill="#e2e8f0"/>'
            + '<rect x="' + pad + '" y="' + pad + '" width="' + dw + '" height="' + dh + '" rx="6" fill="#ffffff" stroke="#cbd5e1" stroke-width="5"/>'
            + '<rect x="' + (pad + dw + gap) + '" y="' + pad + '" width="' + dw + '" height="' + dh + '" rx="6" fill="#ffffff" stroke="#cbd5e1" stroke-width="5"/>'
            + (surfPolys.length ? '<g fill="#e2e8f0" opacity="0.75">' + surfPolys.join('') + '</g>' : '')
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
        PATTERNS: PATTERNS, HANDLES: HANDLES, DEFAULTS: DEFAULTS,
        normalize: normalize, isActive: isActive, label: label,
        patternLabel: patternLabel, handleLabel: handleLabel,
        ops: ops, buildPreview: buildPreview,
        patternSvg: patternSvg, handleSvg: handleSvg
    };
})();
