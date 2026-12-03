// ==========================================
// kitchen-corner.js
// Kitchen corner (ר) L carcasses — base corner (worktop, kick plinth) and the matching
// wall-cabinet corner above it. Used instead of the wardrobe buildFullCornerUnit
// when state.presetId === 'kitchen' and the arm is a kitchenCornerL full_corner.
// Loaded after engine-corners.js.
// ==========================================
//
// Local frame matches buildFullCornerUnit: origin at the BACK-OUTER corner of the L,
// `a` = distance from the outer edge toward the center run (local X = -sign·a),
// `z` = distance forward from the back wall.
//   Horizontal arm: a ∈ [0, cw],    z ∈ [0, frontD]
//   Side arm:       a ∈ [0, armD],  z ∈ [frontD, cd]
// Open faces: front of the horizontal arm (a ∈ [armD, cw]) and the inner side of the
// side arm (z ∈ [frontD, cd]), closed by a bi-fold door pair hinged at the inner corner.

(function() {
    const KC_WORKTOP_T = 2.8;
    const KC_KICK_T = 1.7;
    const KC_SHELF_SETBACK = 2;
    const KC_DOOR_GAP = 0.3;

    window._isKitchenCornerWing = function(wing) {
        return !!(state && state.presetId === 'kitchen' && wing &&
            wing.kitchenCornerL && wing.wingPosition === 'full_corner');
    };

    // Opaque clone — shared library materials may carry a temporary hover/dim opacity
    function _kcMat(key, fallbackKey) {
        const base = (key && materials[key]) || materials[fallbackKey || 'white_matte'] ||
            new THREE.MeshStandardMaterial({ color: 0xf4f4f2, roughness: 0.6 });
        const m = base.clone ? base.clone() : base;
        m.transparent = false;
        m.opacity = 1;
        m.depthWrite = true;
        return m;
    }

    // ExtrudeGeometry UVs are in cm — remap to 0..1 over the board footprint (top view)
    function _kcPlanarUV(geo) {
        geo.computeBoundingBox();
        const bb = geo.boundingBox;
        const pos = geo.attributes.position;
        const sx = Math.max(1e-3, bb.max.x - bb.min.x);
        const sz = Math.max(1e-3, bb.max.z - bb.min.z);
        const uv = new Float32Array(pos.count * 2);
        for (let i = 0; i < pos.count; i++) {
            uv[i * 2] = (pos.getX(i) - bb.min.x) / sx;
            uv[i * 2 + 1] = (pos.getZ(i) - bb.min.z) / sz;
        }
        geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    }

    function _kcShelfYs(fc, yB, yT, t, nDefault) {
        const minY = yB + t + 2, maxY = yT - t - 2;
        const n = Math.max(0, fc && fc.shelves != null ? fc.shelves : nDefault);
        let ys = ((fc && fc.shelvesY) || []).filter(y => y > minY && y < maxY);
        if (ys.length !== n) {
            ys = [];
            const innerH = (yT - t) - (yB + t);
            for (let i = 1; i <= n; i++) ys.push(yB + t + innerH * i / (n + 1));
        }
        return ys;
    }

    /**
     * Shared L carcass with a bi-fold door pair.
     * spec: { side, wing, cw, cd, frontD, armD, y0, y1, t, shelvesY, doors, handleAtBottom, tagPrefix }
     */
    function _kcBuildL(g, spec) {
        const sign = (spec.side === 'right') ? 1 : -1;
        const X = a => -sign * a;
        const wing = spec.wing;
        const t = spec.t, cw = spec.cw, cd = spec.cd, frontD = spec.frontD, armD = spec.armD;
        const eM = (typeof edgeMat !== 'undefined') ? edgeMat
            : new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.15 });
        const matBody = _kcMat(wing.materialBody);
        const matInt = _kcMat(wing.materialInternal || wing.materialBody);
        const pre = spec.tagPrefix || '';

        const box = (a0, a1, y0, y1, z0, z1, mat, tag) => {
            const w = a1 - a0, h = y1 - y0, d = z1 - z0;
            if (w <= 0.05 || h <= 0.05 || d <= 0.05) return null;
            const geo = new THREE.BoxGeometry(w, h, d);
            const m = new THREE.Mesh(geo, mat);
            m.position.set(X((a0 + a1) / 2), (y0 + y1) / 2, (z0 + z1) / 2);
            m.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo), eM));
            if (tag) m.userData.kitCornerPart = pre + tag;
            g.add(m);
            return m;
        };

        // L board: horizontal arm a∈[a0,a1] z∈[z0,zF], side arm a∈[a0,aIn] up to z1
        const lBoard = (r, y0, y1, mat, tag) => {
            const s = new THREE.Shape();
            s.moveTo(X(r.a0), r.z0);
            s.lineTo(X(r.a1), r.z0);
            s.lineTo(X(r.a1), r.zF);
            s.lineTo(X(r.aIn), r.zF);
            s.lineTo(X(r.aIn), r.z1);
            s.lineTo(X(r.a0), r.z1);
            s.lineTo(X(r.a0), r.z0);
            const geo = new THREE.ExtrudeGeometry(s, { depth: y1 - y0, bevelEnabled: false });
            geo.rotateX(Math.PI / 2);
            geo.translate(0, y1, 0);
            _kcPlanarUV(geo);
            const m = new THREE.Mesh(geo, mat);
            m.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo), eM));
            if (tag) m.userData.kitCornerPart = pre + tag;
            g.add(m);
            return m;
        };

        // Carcass: walls run full height, floor/top/shelves sit between them
        const yB = spec.y0, yT = spec.y1;
        box(0, cw, yB, yT, 0, t, matBody, 'back');
        box(0, t, yB, yT, t, cd, matBody, 'side_back');
        box(cw - t, cw, yB, yT, t, frontD, matBody, 'end_center');
        box(t, armD, yB, yT, cd - t, cd, matBody, 'end_return');
        const inner = { a0: t, a1: cw - t, aIn: armD, z0: t, zF: frontD, z1: cd - t };
        lBoard(inner, yB, yB + t, matBody, 'floor');
        lBoard(inner, yT - t, yT, matBody, 'top');

        const shelfR = {
            a0: t, a1: cw - t, aIn: armD - KC_SHELF_SETBACK,
            z0: t, zF: frontD - KC_SHELF_SETBACK, z1: cd - t
        };
        (spec.shelvesY || []).forEach(sy => lBoard(shelfR, sy - t / 2, sy + t / 2, matInt, 'shelf'));

        if (!spec.doors) return { box, lBoard, X };

        // Bi-fold pair: leaf A closes the front of the horizontal arm, leaf B the side arm;
        // they are hinged to each other at the inner corner and fold open together.
        const model = wing.cabinetModel || state.cabinetModel;
        const hStyle = (model === 'ab2') ? 'touch'
            : (wing.handleStyle || (typeof _getHandleStyle === 'function' ? _getHandleStyle() : 'pipe'));
        const variant = wing.handleVariant || 'pipe_silver';
        const handleMat = (typeof _handleMat3D === 'function') ? _handleMat3D(variant)
            : new THREE.MeshStandardMaterial({ color: 0xcccccc, metalness: 0.8, roughness: 0.3 });
        const doorMat = _kcMat(wing.materialExternal);
        const dT = t;
        const dy0 = spec.doorY0 + KC_DOOR_GAP, dy1 = spec.doorY1 - KC_DOOR_GAP;
        const dh = dy1 - dy0, dMidY = (dy0 + dy1) / 2;
        if (dh <= 2) return { box, lBoard, X };
        const addLeaf = (w, posX, posZ, alongZ, tag) => {
            if (w <= 1) return null;
            const dg = new THREE.Group();
            dg.position.set(posX, dMidY, posZ);
            const geo = alongZ ? new THREE.BoxGeometry(dT, dh, w) : new THREE.BoxGeometry(w, dh, dT);
            const mesh = new THREE.Mesh(geo, doorMat);
            mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo), eM));
            mesh.userData.kitCornerPart = pre + tag;
            dg.add(mesh);
            g.add(dg);
            if (typeof _registerDoorMesh === 'function') _registerDoorMesh(dg);
            return dg;
        };
        const aA0 = armD + KC_DOOR_GAP / 2, aA1 = cw - KC_DOOR_GAP / 2;
        const wA = aA1 - aA0;
        const leafA = addLeaf(wA, X((aA0 + aA1) / 2), frontD + dT / 2, false, 'door_a');
        const zB0 = frontD + dT + KC_DOOR_GAP / 2, zB1 = cd - KC_DOOR_GAP / 2;
        const wB = zB1 - zB0;
        addLeaf(wB, X(armD + dT / 2), (zB0 + zB1) / 2, true, 'door_b');

        // One pull on leaf A next to the fold — pulling it folds both leaves open
        if (leafA && hStyle !== 'touch' && hStyle !== 'none') {
            const len = Math.min(dh * 0.35, 15);
            const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, len, 16), handleMat);
            const hy = spec.handleAtBottom ? (-dh / 2 + 6 + len / 2) : (dh / 2 - 6 - len / 2);
            bar.position.set(sign * (wA / 2 - 4), hy, dT / 2 + 1.5);
            leafA.add(bar);
        }

        // Fold hinges between the two leaves
        const knMat = new THREE.MeshStandardMaterial({ color: 0xb8bcc0, metalness: 0.55, roughness: 0.35 });
        [dy0 + 10, dy1 - 10].forEach(function(hy) {
            if (dh < 25) return;
            const kn = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 4, 10), knMat);
            kn.position.set(X(armD + dT), hy, frontD + dT);
            g.add(kn);
        });
        return { box, lBoard, X };
    }

    function _kcOrigin(side, opts, cw, bodyD) {
        const sign = (side === 'right') ? 1 : -1;
        const centerWing = state.wings.center;
        const mainW = centerWing ? centerWing.width : state.width;
        return {
            x: (opts.originX != null) ? opts.originX : (sign * (mainW / 2 + cw) + (opts.offsetX || 0)),
            z: (opts.originZ != null) ? opts.originZ : (-bodyD / 2 + (opts.offsetZ || 0))
        };
    }

    /**
     * Build the kitchen L corner carcass + worktop + kick plinth.
     * opts.parent  — target group (default cabinetGroup)
     * opts.offsetX / opts.offsetZ — shift of the whole layout (wing edit mode keeps the arm at origin)
     */
    window.buildKitchenCornerUnit = function(side, wingData, opts) {
        opts = opts || {};
        const parent = opts.parent || cabinetGroup;
        const isBP = state.viewMode === 'blueprint';
        const centerWing = state.wings.center;
        const bodyD = centerWing ? centerWing.depth : state.depth;
        const t = wingData.thickness || state.thickness || 1.7;
        const P = (wingData.plinthHeight != null) ? wingData.plinthHeight : 10;
        const H = wingData.globalHeight || 88;
        const fc = wingData.fullCorner || { size: 90, shelves: 1, shelvesY: [], compartments: [] };
        const cw = fc.size || 90;
        const cd = cw;
        const frontD = Math.min(bodyD, cd - 2 * t);
        const wingD = Math.min(wingData.depth || 56, cw - 2 * t);
        const sign = (side === 'right') ? 1 : -1;
        const ks = (typeof window._kitSettings === 'function') ? window._kitSettings() : null;
        const WT = ks ? ks.worktopT : KC_WORKTOP_T;
        const ovF = (ks && ks.worktopOverhang != null && ks.worktopOverhang >= 0) ? (t + 0.1 + ks.worktopOverhang) : 0;
        const S = Math.max(0, (ks && ks.plinthSetback) || 0);
        const origin = _kcOrigin(side, opts, cw, bodyD);
        const X = a => -sign * a;

        if (isBP) {
            const bpMat = new THREE.MeshBasicMaterial({ color: 0xffffff, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
            const bpEdge = new THREE.LineBasicMaterial({ color: 0x000000 });
            const hh = H + WT;
            const geo = new THREE.PlaneGeometry(cw, hh);
            const mesh = new THREE.Mesh(geo, bpMat);
            mesh.position.set(origin.x - sign * cw / 2, hh / 2, opts.offsetZ || 0);
            mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo), bpEdge));
            parent.add(mesh);
            if (parent === cabinetGroup && state.bpData) {
                state.bpData.push({ type: 'width', val: Math.round(cw), x: origin.x - sign * cw / 2, y: -20, halfW: cw / 2 });
            }
            return mesh;
        }

        const g = new THREE.Group();
        g.position.set(origin.x, 0, origin.z);
        g.userData.isFullCorner = true;
        g.userData.isKitchenCorner = true;
        g.userData.side = side;

        const matBody = _kcMat(wingData.materialBody);
        const topBase = materials[wingData.materialTopPanel] || materials[wingData.materialBody] || materials['white_matte'];
        const matTop = (typeof window._kitchenCountertopMaterial === 'function')
            ? window._kitchenCountertopMaterial(topBase) : topBase;

        const L = _kcBuildL(g, {
            side: side, wing: wingData, cw: cw, cd: cd, frontD: frontD, armD: wingD, t: t,
            y0: P, y1: H,
            shelvesY: _kcShelfYs(fc, P, H, t, 1),
            doors: wingData.hasDoors !== false && fc.kitDoors !== false,
            doorY0: P, doorY1: H
        });
        const box = L.box, lBoard = L.lBoard;

        // ---- Leveling feet + external kick plinth (same system as kitchen base runs) ----
        if (P > 0) {
            const kT = KC_KICK_T;
            const footMat = new THREE.MeshStandardMaterial({ color: 0x2a2a2a, roughness: 0.55, metalness: 0.15 });
            const ins = 4;
            [
                [ins, ins], [wingD, ins], [cw - ins, ins],
                [cw - ins, frontD - S - kT - ins], [wingD - S - kT - ins, frontD - S - kT - ins],
                [ins, cd - kT - ins], [wingD - S - kT - ins, cd - kT - ins]
            ].forEach(function(p) {
                const foot = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.6, P, 12), footMat);
                foot.position.set(X(p[0]), P / 2, p[1]);
                g.add(foot);
            });
            // Kick boards are recessed S behind the door line on both open faces
            box(wingD - S - kT, cw, 0, P, frontD - S - kT, frontD - S, matBody, 'plinth_external');
            box(wingD - S - kT, wingD - S, 0, P, frontD - S, cd, matBody, 'plinth_external');
            box(cw - kT, cw, 0, P, 0, frontD - S - kT, matBody, 'plinth_external');
            box(0, wingD - S - kT, 0, P, cd - kT, cd, matBody, 'plinth_external');
        }

        // ---- Continuous L worktop on top of the carcass ----
        const wt = lBoard({ a0: 0, a1: cw, aIn: wingD + ovF, z0: 0, zF: frontD + ovF, z1: cd }, H, H + WT, matTop, 'worktop');
        wt.userData.cncSkip = 'kitWorktop';
        wt.userData.kitWorktop = { w: cw, d: cd, t: WT, cutouts: [], corner: true };
        if (window._kitWorktopUV) window._kitWorktopUV(wt);
        if (ks && ks.backsplash) {
            const bh = (ks.backsplash === 'full') ? ((window.KIT_UPPER_Y || 145) - (H + WT)) : ks.backsplash;
            if (bh > 0.5) {
                [box(0, cw, H + WT, H + WT + bh, 0, 1, matTop, 'backsplash'),
                    box(0, 1, H + WT, H + WT + bh, 1, cd, matTop, 'backsplash')].forEach(function(m) {
                    if (!m) return;
                    m.userData.cncSkip = 'kitWorktop';
                    if (window._kitWorktopUV) window._kitWorktopUV(m);
                });
            }
        }

        parent.add(g);
        if (parent === cabinetGroup) window[`_fullCornerGroup_${side}`] = g;
        return g;
    };

    /** Wall-cabinet row that defines the upper corner's height / depth / finish (center first, then the arm). */
    window._kitUpperCornerSource = function(side) {
        if (!state || !state.wings) return null;
        const fw = state.wings[side];
        if (!window._isKitchenCornerWing(fw)) return null;
        if (fw.kitUpperCorner === false) return null;
        const pick = ['upperUnit_center', 'upperUnit_' + side]
            .map(k => state.wings[k])
            .find(w => w && w._isUpperUnit && w.columns && w.columns.length);
        if (pick) return pick;
        return fw.kitUpperCorner === true ? fw : null;
    };

    /** Bottom Y of a kitchen wall-cabinet row (same rule as the engine's upper placement). */
    window._kitUpperBottomY = function(uu) {
        if (!uu || !uu._isUpperUnit) return window.KIT_UPPER_Y || 145;
        const parent = state.wings[uu._parentWingId || 'center'];
        let mainH = (parent && parent.globalHeight) || 88;
        if (parent && parent.columns && parent.columns.length) {
            const gh = parent.globalHeight || 88;
            const hs = parent.columns
                .filter(c => c && !c._kitFridgePrev && (c.height || gh) <= gh + 8)
                .map(c => c.height || gh);
            if (hs.length) mainH = Math.max.apply(null, hs);
        }
        return mainH + (uu._upperGap != null ? uu._upperGap : 60);
    };

    /** L wall cabinet above the base corner — bi-fold door pair, shelf, flush with both walls. */
    window.buildKitchenUpperCornerUnit = function(side, fw, opts) {
        opts = opts || {};
        if (state.viewMode === 'blueprint') return null;
        const src = window._kitUpperCornerSource(side);
        if (!src) return null;
        const parent = opts.parent || cabinetGroup;
        const centerWing = state.wings.center;
        const bodyD = centerWing ? centerWing.depth : state.depth;
        const fc = fw.fullCorner || { size: 90 };
        const cw = fc.size || 90;
        const t = src.thickness || fw.thickness || 1.7;
        const isRow = !!src._isUpperUnit;
        const uH = isRow
            ? Math.max.apply(null, src.columns.filter(c => c.kitUnitType !== 'openGap').map(c => c.height || src.globalHeight || 70).concat([0])) || (src.globalHeight || 70)
            : ((window._kitSettings && window._kitSettings().upperH) || window.KIT_UPPER_H || 70);
        const uD = Math.min(isRow ? (src.depth || 35) : (window.KIT_UPPER_D || 35), cw - 2 * t);
        const y0 = isRow ? window._kitUpperBottomY(src) : (window.KIT_UPPER_Y || 145);
        const origin = _kcOrigin(side, opts, cw, bodyD);

        const g = new THREE.Group();
        g.position.set(origin.x, 0, origin.z);
        g.userData.isKitchenUpperCorner = true;
        g.userData.side = side;
        const uc = fw.kitUpperCornerCfg || {};
        _kcBuildL(g, {
            side: side, wing: src, cw: cw, cd: cw, frontD: uD, armD: uD, t: t,
            y0: y0, y1: y0 + uH,
            shelvesY: _kcShelfYs({ shelves: uc.shelves != null ? uc.shelves : 1 }, y0, y0 + uH, t, 1),
            doors: src.hasDoors !== false,
            doorY0: y0, doorY1: y0 + uH,
            handleAtBottom: true,
            tagPrefix: 'upper_'
        });
        parent.add(g);
        if (parent === cabinetGroup) window[`_kitUpperCornerGroup_${side}`] = g;
        return g;
    };
})();
