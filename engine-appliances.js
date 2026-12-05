// =====================================================================
// Laundry appliances (washer / dryer) placed inside cabinet cells.
// Ported from washing-machine-mockup.html for the system renderer:
// linear output (hex colours used as-is), studio env map, no shadow casting.
// Units: cm. Template origin: floor level, centred on width/depth; front faces +Z.
// =====================================================================
(function () {
const LA_TYPES = {
    washer: {
        W: 59.7, H: 84.5, D: 57, doorY: 42, doorR: 20.8, holeR: 15.5,
        drawerW: 17, label: '8 kg  ·  1400 rpm  ·  A', display: ['1:28', '40°', '1400'],
        glass: [[0, -6], [4, -5.7], [8, -4.7], [10.8, -3.0], [12.6, -1.0], [13.2, 0.8]]
    },
    dryer: {
        W: 59.7, H: 84.5, D: 61, doorY: 43, doorR: 21.5, holeR: 16.5,
        drawerW: 24, label: '8 kg  ·  Heat pump  ·  A+++', display: ['2:05', 'Cotton', 'Dry'],
        glass: [[0, -1.6], [6, -1.45], [10, -0.9], [12.6, -0.1], [13.2, 0.8]]
    }
};
const LA_COMMON = { feet: 1.2, topT: 1.8, panelY0: 71.5 };
const LA_FINISH = {
    body: 0xf2f3f1, bodyRough: 0.38,
    door: 0x1b1d1f, doorRough: 0.3, doorMetal: 0.35,
    dark: 0x26292c, button: 0xe2e5e7
};
const STACK_KIT = 1;
const DOOR_PROTRUSION = 3.7;

const LAUNDRY_RULES = {
    minWidth: 60,
    singleHeight: 85,
    stackHeight: 170,
    // Wide cell: washer + dryer side by side (≈2×59.7 + clearance)
    sideBySideWidth: 122,
    dims: { washer: { W: 59.7, H: 84.5, D: 57 }, dryer: { W: 59.7, H: 84.5, D: 61 } }
};

function _laRoundedRect(w, h, r, cx = 0, cy = 0) {
    const s = new THREE.Shape();
    const x0 = cx - w / 2, y0 = cy - h / 2;
    r = Math.min(r, w / 2, h / 2);
    s.moveTo(x0 + r, y0);
    s.lineTo(x0 + w - r, y0); s.quadraticCurveTo(x0 + w, y0, x0 + w, y0 + r);
    s.lineTo(x0 + w, y0 + h - r); s.quadraticCurveTo(x0 + w, y0 + h, x0 + w - r, y0 + h);
    s.lineTo(x0 + r, y0 + h); s.quadraticCurveTo(x0, y0 + h, x0, y0 + h - r);
    s.lineTo(x0, y0 + r); s.quadraticCurveTo(x0, y0, x0 + r, y0);
    return s;
}

function _laSlab(w, h, depth, r, bevel, mat) {
    const b = Math.min(bevel, depth / 2 - 0.01);
    const geo = new THREE.ExtrudeGeometry(_laRoundedRect(w - 2 * b, h - 2 * b, Math.max(r - b, 0.05)), {
        depth: depth - 2 * b, bevelEnabled: b > 0, bevelThickness: b, bevelSize: b, bevelSegments: 2, curveSegments: 5
    });
    geo.translate(0, 0, b);
    return new THREE.Mesh(geo, mat);
}

function _laLathe(pts, segs, mat) {
    const geo = new THREE.LatheGeometry(pts.map(p => new THREE.Vector2(p[0], p[1])), segs);
    geo.rotateX(Math.PI / 2);
    return new THREE.Mesh(geo, mat);
}

function _laCanvasTex(w, h, draw) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    draw(c.getContext('2d'), w, h);
    const t = new THREE.CanvasTexture(c);
    t.anisotropy = 4;
    return t;
}

const _laTexCache = {};
function _laTex(name, make) { return _laTexCache[name] || (_laTexCache[name] = make()); }

function _laDrumTex(type) {
    return _laTex('drum-' + type, () => {
        const t = _laCanvasTex(128, 128, (x, w, h) => {
            x.fillStyle = '#c3c8cc'; x.fillRect(0, 0, w, h);
            const pts = [[32, 32], [96, 32], [0, 96], [64, 96], [128, 96]];
            pts.forEach(([cx, cy]) => {
                if (type === 'washer') {
                    x.fillStyle = '#e6e9eb'; x.beginPath(); x.arc(cx + 1.5, cy + 1.5, 9, 0, Math.PI * 2); x.fill();
                    x.fillStyle = '#2b3034'; x.beginPath(); x.arc(cx, cy, 7, 0, Math.PI * 2); x.fill();
                } else {
                    const gr = x.createRadialGradient(cx - 5, cy - 5, 2, cx, cy, 20);
                    gr.addColorStop(0, '#eef1f3'); gr.addColorStop(0.6, '#c3c8cc'); gr.addColorStop(1, '#a9afb4');
                    x.fillStyle = gr; x.beginPath(); x.arc(cx, cy, 20, 0, Math.PI * 2); x.fill();
                }
            });
        });
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        return t;
    });
}

function _laDisplayTex(lines) {
    return _laTex('disp-' + lines.join('|'), () => _laCanvasTex(512, 212, (x, w, h) => {
        x.fillStyle = '#0d1114'; x.fillRect(0, 0, w, h);
        x.textAlign = 'center'; x.textBaseline = 'middle';
        x.fillStyle = '#e8f6ff'; x.font = 'bold 110px "Segoe UI", Tahoma, sans-serif';
        x.fillText(lines[0], w * 0.4, h * 0.48);
        x.fillStyle = '#7fd3ff'; x.font = 'bold 32px "Segoe UI", Tahoma, sans-serif';
        x.fillText(lines[1], w * 0.85, h * 0.3);
        x.fillText(lines[2], w * 0.85, h * 0.68);
        x.fillStyle = '#4ade80';
        x.beginPath(); x.arc(w * 0.07, h * 0.25, 9, 0, Math.PI * 2); x.fill();
    }));
}

function _laDialTex() {
    return _laTex('dial', () => _laCanvasTex(256, 256, (x, w, h) => {
        x.translate(w / 2, h / 2);
        for (let i = 0; i < 14; i++) {
            const a = -Math.PI * 0.75 + i * (Math.PI * 1.5 / 13);
            x.strokeStyle = i % 2 ? '#9aa3aa' : '#5b646b';
            x.lineWidth = i % 2 ? 3 : 5;
            x.beginPath();
            x.moveTo(Math.cos(a) * 92, Math.sin(a) * 92);
            x.lineTo(Math.cos(a) * (i % 2 ? 104 : 112), Math.sin(a) * (i % 2 ? 104 : 112));
            x.stroke();
        }
    }));
}

function _laLabelTex(text) {
    return _laTex('label-' + text, () => _laCanvasTex(512, 64, (x, w, h) => {
        x.fillStyle = '#7c858c'; x.font = '600 32px "Segoe UI", Tahoma, sans-serif';
        x.textAlign = 'center'; x.textBaseline = 'middle';
        x.fillText(text, w / 2, h / 2);
    }));
}

function _laGrilleTex() {
    return _laTex('grille', () => _laCanvasTex(256, 64, (x, w, h) => {
        x.fillStyle = '#26292c';
        for (let i = 0; i < 14; i++) {
            const sx = 8 + i * 17.6;
            x.beginPath();
            x.roundRect ? x.roundRect(sx, 10, 8, 44, 4) : x.rect(sx, 10, 8, 44);
            x.fill();
        }
    }));
}

function buildLaundryAppliance(type) {
    const T = LA_TYPES[type] || LA_TYPES.washer;
    const { W, H, D, doorY, doorR, holeR } = T;
    const { feet, topT, panelY0 } = LA_COMMON;
    const f = LA_FINISH;
    const F = D / 2;
    const isDryer = type === 'dryer';
    const g = new THREE.Group();
    g.name = type;

    const env = window._studioEnvMap || null;
    const std = (color, rough, metal, extra) => new THREE.MeshStandardMaterial(Object.assign({
        color: color, roughness: rough, metalness: metal || 0, envMap: env, envMapIntensity: 0.8
    }, extra || {}));
    const drumTex = _laDrumTex(type);
    const drumBackTex = drumTex.clone();
    drumBackTex.needsUpdate = true;
    drumBackTex.repeat.set(7, 7);
    const M = {
        body: std(f.body, f.bodyRough, 0),
        door: std(f.door, f.doorRough, f.doorMetal),
        dark: std(f.dark, 0.55, 0.1),
        smoke: std(0x101214, 0.18, 0.1),
        rubber: std(0x2e3135, 0.85, 0),
        chrome: std(0xd8dcdf, 0.18, 1, { envMapIntensity: 1 }),
        button: std(f.button, 0.4, 0),
        glass: std(isDryer ? 0x39444b : 0x4f6470, 0.04, 0.1, { transparent: true, opacity: isDryer ? 0.5 : 0.36, depthWrite: false, side: THREE.DoubleSide, envMapIntensity: 1.7 }),
        drum: std(0xffffff, isDryer ? 0.28 : 0.35, 0.75, { map: drumTex, side: THREE.BackSide }),
        drumBack: std(0xffffff, 0.35, 0.75, { map: drumBackTex }),
        display: std(0x000000, 0.12, 0, { emissive: 0xffffff, emissiveMap: _laDisplayTex(T.display) }),
        dial: new THREE.MeshBasicMaterial({ map: _laDialTex(), transparent: true, depthWrite: false }),
        label: new THREE.MeshBasicMaterial({ map: _laLabelTex(T.label), transparent: true, depthWrite: false }),
        grille: new THREE.MeshBasicMaterial({ map: _laGrilleTex(), transparent: true, depthWrite: false }),
        led: new THREE.MeshBasicMaterial({ color: 0x4ade80 })
    };
    drumTex.repeat.set(Math.round(2 * Math.PI * (holeR - 0.9) / 4), 8);

    const add = (mesh, x, y, z) => { mesh.position.set(x || 0, y || 0, z || 0); g.add(mesh); return mesh; };

    // ---- Shell with the drum opening punched through ----
    const bodyH = H - feet - topT, b = 0.8;
    const shellShape = _laRoundedRect(W - 2 * b, bodyH - 2 * b, 0.6, 0, feet + bodyH / 2);
    const hole = new THREE.Path();
    hole.absarc(0, doorY, holeR + b, 0, Math.PI * 2, true);
    shellShape.holes.push(hole);
    const shellGeo = new THREE.ExtrudeGeometry(shellShape, { depth: D - 2 * b, bevelEnabled: true, bevelThickness: b, bevelSize: b, bevelSegments: 2, curveSegments: 10 });
    shellGeo.translate(0, 0, b - F);
    add(new THREE.Mesh(shellGeo, M.body));
    add(new THREE.Mesh(new THREE.CircleGeometry(holeR + 1, 32), M.body), 0, doorY, -F - 0.02).rotation.y = Math.PI;

    // ---- Worktop lid ----
    const lid = _laSlab(W + 0.2, D + 0.6, topT, 1.4, 0.45, M.body);
    lid.geometry.rotateX(-Math.PI / 2);
    add(lid, 0, H - topT, 0.3);

    // ---- Control panel ----
    const panelH = H - topT - 0.4 - panelY0, panelCY = panelY0 + panelH / 2;
    add(_laSlab(W - 1.6, panelH, 0.7, 1, 0.25, M.body), 0, panelCY, F);
    add(new THREE.Mesh(new THREE.BoxGeometry(W - 3, 0.22, 0.1), M.dark), 0, panelY0 - 0.25, F + 0.03);
    const PF = F + 0.7;
    const drawerX = -W / 2 + 2.4 + T.drawerW / 2;
    add(_laSlab(T.drawerW, 8.2, 0.5, 0.8, 0.15, M.body), drawerX, panelCY, PF);
    add(new THREE.Mesh(new THREE.BoxGeometry(T.drawerW * (isDryer ? 0.6 : 0.42), 0.7, 0.3), M.dark), drawerX, panelCY - 3.2, PF + 0.4);
    if (isDryer) {
        const drop = new THREE.Shape();
        drop.moveTo(0, 1.1); drop.quadraticCurveTo(0.75, 0.1, 0.55, -0.3); drop.absarc(0, -0.3, 0.55, 0, Math.PI, true); drop.quadraticCurveTo(-0.75, 0.1, 0, 1.1);
        add(new THREE.Mesh(new THREE.ShapeGeometry(drop, 6), M.dark), drawerX + T.drawerW / 2 - 2.4, panelCY + 1.8, PF + 0.52);
    }
    const knobX = isDryer ? 4 : 1.5;
    add(new THREE.Mesh(new THREE.PlaneGeometry(11, 11), M.dial), knobX, panelCY, PF + 0.02);
    add(new THREE.Mesh(new THREE.TorusGeometry(3.55, 0.3, 8, 40), M.chrome), knobX, panelCY, PF + 0.3);
    const knob = new THREE.Mesh(new THREE.CylinderGeometry(3.05, 3.2, 1.8, 36), M.button);
    knob.rotation.x = Math.PI / 2;
    add(knob, knobX, panelCY, PF + 0.9);
    add(new THREE.Mesh(new THREE.BoxGeometry(0.45, 1.7, 0.15), M.dark), knobX - 1.1, panelCY + 1.6, PF + 1.85).rotation.z = 0.6;
    const dispX = isDryer ? 16.5 : 15.5;
    add(new THREE.Mesh(new THREE.PlaneGeometry(isDryer ? 10.5 : 12.5, 5.2), M.display), dispX, panelCY + 1.3, PF + 0.02);
    (isDryer ? [12.5, 15.5, 18.5] : [10.5, 13.8, 17.1, 20.4]).forEach(x => {
        const btn = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.75, 0.35, 18), M.button);
        btn.rotation.x = Math.PI / 2;
        add(btn, x, panelCY - 3.1, PF + 0.17);
    });
    const pwr = new THREE.Mesh(new THREE.CylinderGeometry(1.25, 1.25, 0.5, 24), M.button);
    pwr.rotation.x = Math.PI / 2;
    add(pwr, 25.2, panelCY, PF + 0.25);
    add(new THREE.Mesh(new THREE.TorusGeometry(1.45, 0.12, 6, 28), M.chrome), 25.2, panelCY, PF + 0.1);
    add(new THREE.Mesh(new THREE.CircleGeometry(0.25, 12), M.led), 25.2, panelCY + 2.3, PF + 0.02);

    // ---- Drum opening: gasket, drum, lifters ----
    add(new THREE.Mesh(new THREE.TorusGeometry(holeR - 0.5, 1.0, 10, 48), M.rubber), 0, doorY, F - 0.6);
    const drumR = holeR - 0.9, drumL = isDryer ? 36 : 32, drumZ = F - 1.5 - drumL / 2;
    const drum = new THREE.Mesh(new THREE.CylinderGeometry(drumR, drumR, drumL, 40, 1, true), M.drum);
    drum.rotation.x = Math.PI / 2;
    add(drum, 0, doorY, drumZ);
    add(new THREE.Mesh(new THREE.CircleGeometry(drumR, 40), M.drumBack), 0, doorY, drumZ - drumL / 2);
    [Math.PI / 2, Math.PI / 2 + 2.094, Math.PI / 2 - 2.094].forEach(a => {
        const lifter = new THREE.Mesh(new THREE.BoxGeometry(isDryer ? 2.4 : 1.6, isDryer ? 2 : 2.6, drumL - 3), M.chrome);
        lifter.rotation.z = a - Math.PI / 2;
        add(lifter, Math.cos(a) * (drumR - 1.1), doorY + Math.sin(a) * (drumR - 1.1), drumZ);
    });
    if (isDryer) {
        add(_laSlab(11, 2.2, 1.2, 0.6, 0.2, M.button), 0, doorY - holeR + 1.6, F - 1.6);
        add(new THREE.Mesh(new THREE.BoxGeometry(4, 0.5, 0.2), M.dark), 0, doorY - holeR + 1.9, F - 0.35);
    }

    // ---- Door (hinged on the left): black ring, smoked bezel, tinted glass ----
    const door = new THREE.Group();
    door.name = 'laundryDoor';
    door.position.set(-doorR + 0.3, doorY, F + 0.3);
    g.add(door);
    const dg = new THREE.Group();
    dg.position.x = doorR - 0.3;
    door.add(dg);
    const s = doorR / 20.8;
    const ring = [[14.4, 0.2], [14.2, 1.2], [14.5, 2.4], [15.3, 3.1], [17.5, 3.35], [19.6, 3.0], [20.6, 2.1], [20.8, 1.0], [20.5, 0.2], [14.4, 0.2]];
    dg.add(_laLathe(ring.map(([r, z]) => [r * s, z]), 64, M.door));
    const accent = new THREE.Mesh(new THREE.TorusGeometry(17.4 * s, 0.12, 6, 64), M.chrome);
    accent.position.z = 3.38;
    dg.add(accent);
    dg.add(_laLathe([[13.0, -0.4], [12.9, 0.8], [13.4, 1.8], [14.4, 2.3], [14.5, 0.0], [13.0, -0.4]].map(([r, z]) => [r * s, z]), 48, M.smoke));
    const glass = _laLathe(T.glass.map(([r, z]) => [r * s, z]), 48, M.glass);
    glass.renderOrder = 2;
    dg.add(glass);
    const grip = _laSlab(1.1, 7, 1.1, 0.5, 0.25, M.smoke);
    grip.position.set(doorR - 1.9, 0, 2.6);
    dg.add(grip);
    [-5.5, 5.5].forEach(y => {
        const hinge = _laSlab(1.6, 3, 0.9, 0.4, 0.15, M.dark);
        hinge.position.set(-doorR + 0.9, y, -0.6);
        dg.add(hinge);
    });

    // ---- Front details ----
    add(new THREE.Mesh(new THREE.PlaneGeometry(18, 2.2), M.label), 0, panelY0 - 3.2, F + 0.02);
    if (isDryer) {
        const flapH = 9, flapY = feet + 0.6 + flapH / 2;
        add(new THREE.Mesh(new THREE.ShapeGeometry(_laRoundedRect(W - 3.4, flapH + 0.4, 1), 4), M.dark), 0, flapY, F + 0.02);
        add(_laSlab(W - 3.8, flapH, 0.25, 0.9, 0.08, M.body), 0, flapY, F + 0.02);
        add(new THREE.Mesh(new THREE.PlaneGeometry(22, 4.4), M.grille), -W / 2 + 15, flapY, F + 0.3);
        add(new THREE.Mesh(new THREE.BoxGeometry(6, 0.6, 0.2), M.dark), W / 2 - 8, flapY + flapH / 2 - 1.2, F + 0.3);
    } else {
        add(new THREE.Mesh(new THREE.BoxGeometry(W - 3, 0.18, 0.1), M.dark), 0, feet + 7.5, F + 0.03);
        const flapX = W / 2 - 8.5, flapY = feet + 3.9;
        add(new THREE.Mesh(new THREE.ShapeGeometry(_laRoundedRect(9.6, 5.6, 1), 4), M.dark), flapX, flapY, F + 0.02);
        add(_laSlab(9.2, 5.2, 0.2, 0.9, 0.06, M.body), flapX, flapY, F + 0.02);
    }

    // ---- Levelling feet ----
    const footGeo = new THREE.CylinderGeometry(2, 2.3, feet, 16);
    [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sz]) => add(new THREE.Mesh(footGeo, M.dark), sx * (W / 2 - 5), feet / 2, sz * (F - 5)));

    g.userData.dims = { W, H, D };
    return g;
}

// Templates are cloned per placement (clone shares geometry + materials), so
// cabinet rebuilds don't regenerate the extrusions or leak GPU buffers.
const _templates = {};
let _kitMat = null;
function _template(type) {
    const env = window._studioEnvMap || null;
    const cached = _templates[type];
    if (cached && cached.env === env) return cached.group;
    const group = buildLaundryAppliance(type);
    _templates[type] = { group, env };
    return group;
}

/** True when both machines fit next to each other (wide cell, single-machine height). */
function _laundryIsSideBySide(list, cellW, cellH) {
    const want = ['washer', 'dryer'].filter(t => Array.isArray(list) && list.includes(t));
    return want.length === 2
        && cellW >= LAUNDRY_RULES.sideBySideWidth
        && cellH >= LAUNDRY_RULES.singleHeight;
}

/** Which of the requested appliances fit a cell of the given size.
 *  Prefer side-by-side when the cell is wide enough; otherwise stack (washer below dryer). */
function _laundryFit(list, cellW, cellH) {
    const want = ['washer', 'dryer'].filter(t => Array.isArray(list) && list.includes(t));
    if (!want.length || cellW < LAUNDRY_RULES.minWidth) return [];
    if (want.length === 2) {
        if (_laundryIsSideBySide(want, cellW, cellH)) return want;
        if (cellH >= LAUNDRY_RULES.stackHeight) return want;
        return cellH >= LAUNDRY_RULES.singleHeight ? [want[0]] : [];
    }
    return cellH >= LAUNDRY_RULES.singleHeight ? [want[0]] : [];
}

/** Depth layout: front Z of the appliances and whether they stick out past the cabinet doors' plane. */
function _laundryLayout(list, cellW, cellH, bodyD, backT, frontInset) {
    const fit = _laundryFit(list, cellW, cellH);
    if (!fit.length) return null;
    const maxD = Math.max.apply(null, fit.map(t => LA_TYPES[t].D));
    const backFace = -bodyD / 2 + (backT || 0) + 0.3;
    const flushFront = bodyD / 2 - (frontInset || 0) - DOOR_PROTRUSION - 0.3;
    return {
        fit,
        sideBySide: _laundryIsSideBySide(list, cellW, cellH),
        frontZ: Math.max(flushFront, backFace + maxD),
        protrudes: backFace + maxD > flushFront + 1e-6
    };
}

function laundryProtrudes(list, cellW, cellH, bodyD, frontInset) {
    const L = _laundryLayout(list, cellW, cellH, bodyD, 0.5, frontInset);
    return !!(L && L.protrudes);
}

/**
 * Add the cell's appliances to `parent`.
 * opts: { list, x, bottomY, cellW, cellH, bodyD, backT, frontInset }
 */
function addLaundryAppliancesToCell(parent, opts) {
    const L = _laundryLayout(opts.list, opts.cellW, opts.cellH, opts.bodyD, opts.backT, opts.frontInset);
    if (!L) return;
    const { fit, frontZ, sideBySide } = L;

    if (sideBySide && fit.length === 2) {
        // Side-by-side: washer | dryer, centred in the cell with even outer/inner gaps
        const w0 = LA_TYPES[fit[0]].W;
        const w1 = LA_TYPES[fit[1]].W;
        const free = Math.max(0, opts.cellW - w0 - w1);
        const gap = free / 3; // left margin, middle gap, right margin
        const leftX = opts.x - opts.cellW / 2 + gap + w0 / 2;
        const rightX = opts.x + opts.cellW / 2 - gap - w1 / 2;
        [leftX, rightX].forEach(function(px, i) {
            const type = fit[i];
            const m = _template(type).clone();
            m.position.set(px, opts.bottomY, frontZ - LA_TYPES[type].D / 2);
            m.userData.isLaundryAppliance = true;
            parent.add(m);
        });
        return;
    }

    // Stacked: dryer on a stacking kit above the washer
    let y = opts.bottomY;
    fit.forEach((type, i) => {
        if (i > 0) {
            if (!_kitMat) _kitMat = new THREE.MeshStandardMaterial({ color: LA_FINISH.dark, roughness: 0.6 });
            const kitD = Math.min(LA_TYPES.washer.D, LA_TYPES[type].D) + 1;
            const kit = new THREE.Mesh(new THREE.BoxGeometry(LA_TYPES[type].W, STACK_KIT, kitD), _kitMat);
            kit.position.set(opts.x, y + STACK_KIT / 2, frontZ - kitD / 2);
            parent.add(kit);
            y += STACK_KIT;
        }
        const m = _template(type).clone();
        m.position.set(opts.x, y, frontZ - LA_TYPES[type].D / 2);
        m.userData.isLaundryAppliance = true;
        parent.add(m);
        y += LA_TYPES[type].H;
    });
}

// =====================================================================
// Flat TV on two splayed blade feet (16:9, sizes in inches).
// Template origin: floor level under the panel centre; screen faces +Z.
// =====================================================================
const TV_SIZES = [32, 40, 43, 48, 50, 55, 60];
const TV_DEFAULT_INCH = 43;

function tvDims(inch) {
    const diag = inch * 2.54, k = Math.sqrt(337);
    const sw = diag * 16 / k, sh = diag * 9 / k;
    const side = 0.6, top = 0.6, bottom = 1.1;
    const W = sw + 2 * side, H = sh + top + bottom;
    const standH = 4.5 + inch * 0.05;
    const footD = Math.min(26, Math.max(16, inch * 0.42));
    const panelT = 1.2, housingT = 2.2 + inch * 0.02;
    // Z of the panel+housing centre relative to the template origin
    const centerZ = -housingT / 2;
    return { inch, sw, sh, side, top, bottom, W, H, standH, footD, panelT, housingT, centerZ, totalH: standH + H };
}

/** Space a TV needs inside a cell: 0.5 cm side clearance, 0.5 cm above. */
function tvFits(inch, cellW, cellH) {
    const d = tvDims(inch);
    return cellW >= d.W + 1 && cellH >= d.totalH + 0.5;
}

function tvLargestFit(cellW, cellH) {
    let best = null;
    TV_SIZES.forEach(s => { if (tvFits(s, cellW, cellH)) best = s; });
    return best;
}

// 16:9 crop of images/TV.jpg
function _tvScreenTex() {
    return _laTex('tv-screen', () => {
        const t = new THREE.TextureLoader().load('textures/tv-screen.jpg?v=2');
        t.anisotropy = 4;
        return t;
    });
}

// View-dependent glass gloss: soft "room window" shapes are looked up by the reflection direction
// (in the TV's own frame, so it works for any cabinet orientation) and slide across the glass as the camera orbits.
let _tvGlossMatCache = null;
function _tvGlossMat() {
    if (_tvGlossMatCache) return _tvGlossMatCache;
    _tvGlossMatCache = new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
        polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
        vertexShader: [
            'varying vec3 vWorldPos; varying vec3 vRight; varying vec3 vUp; varying vec3 vFwd;',
            'void main() {',
            '  vec4 wp = modelMatrix * vec4(position, 1.0);',
            '  vWorldPos = wp.xyz;',
            '  vRight = normalize(modelMatrix[0].xyz); vUp = normalize(modelMatrix[1].xyz); vFwd = normalize(modelMatrix[2].xyz);',
            '  gl_Position = projectionMatrix * viewMatrix * wp;',
            '}'
        ].join('\n'),
        fragmentShader: [
            'varying vec3 vWorldPos; varying vec3 vRight; varying vec3 vUp; varying vec3 vFwd;',
            'float win(vec2 p, vec2 c, vec2 hs, float soft) { vec2 d = abs(p - c) - hs; return 1.0 - smoothstep(0.0, soft, max(d.x, d.y)); }',
            'void main() {',
            '  vec3 Vw = normalize(cameraPosition - vWorldPos);',
            '  vec3 V = vec3(dot(Vw, vRight), dot(Vw, vUp), dot(Vw, vFwd));',
            '  vec3 R = reflect(-V, vec3(0.0, 0.0, 1.0));',
            '  vec2 a = vec2(atan(R.x, R.z), asin(clamp(R.y, -1.0, 1.0)));',
            '  float fres = 0.04 + 0.96 * pow(1.0 - clamp(V.z, 0.0, 1.0), 5.0);',
            '  float w = win(a, vec2(-0.30, -0.05), vec2(0.10, 0.45), 0.04)',
            '          + win(a, vec2(-0.11, -0.05), vec2(0.022, 0.45), 0.02) * 0.9',
            '          + win(a, vec2(0.34, 0.05), vec2(0.12, 0.35), 0.06) * 0.75;',
            '  float g = (w * (0.42 + fres) + fres * 0.45 + smoothstep(-0.6, 0.5, a.y) * 0.05) * 0.5;',
            '  gl_FragColor = vec4(vec3(1.0), clamp(g, 0.0, 0.45));',
            '}'
        ].join('\n')
    });
    return _tvGlossMatCache;
}

/** floating: wall-arm look — no feet, panel stays at the same height. */
function buildTv(inch, floating) {
    const d = tvDims(inch);
    const g = new THREE.Group();
    g.name = 'tv' + inch + (floating ? 'f' : '');
    const env = window._studioEnvMap || null;
    const frameMat = new THREE.MeshStandardMaterial({ color: 0x141518, roughness: 0.35, metalness: 0.4, envMap: env, envMapIntensity: 0.8 });
    const backMat = new THREE.MeshStandardMaterial({ color: 0x1d1f23, roughness: 0.6, metalness: 0.1, envMap: env, envMapIntensity: 0.5 });
    const footMat = new THREE.MeshStandardMaterial({ color: 0x1a1b1e, roughness: 0.3, metalness: 0.6, envMap: env, envMapIntensity: 0.9 });
    // Unlit so the cabinet shadow pass never flags it: shadow acne on a glossy lit screen shimmers when orbiting
    const screenMat = new THREE.MeshBasicMaterial({ map: _tvScreenTex(), envMap: env, combine: THREE.AddOperation, reflectivity: 0.08, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });

    const panelT = d.panelT;
    const y0 = d.standH;
    const frame = _laSlab(d.W, d.H, panelT, 0.4, 0.15, frameMat);
    frame.position.set(0, y0 + d.H / 2, -panelT / 2);
    g.add(frame);
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(d.sw, d.sh), screenMat);
    // Frame front face is at z = panelT / 2; gaps below ~0.2 cm z-fight at room viewing distance (near plane = 1)
    screen.position.set(0, y0 + d.bottom + d.sh / 2, panelT / 2 + 0.3);
    g.add(screen);
    const gloss = new THREE.Mesh(new THREE.PlaneGeometry(d.sw, d.sh), _tvGlossMat());
    gloss.position.set(0, screen.position.y, panelT / 2 + 0.45);
    gloss.renderOrder = 2;
    g.add(gloss);
    // Thicker electronics housing on the back, lower two thirds
    const backW = d.W * 0.78, backH = d.H * 0.62, backT = d.housingT;
    const back = _laSlab(backW, backH, backT, 1.5, 0.6, backMat);
    back.position.set(0, y0 + d.H * 0.42, -panelT / 2 - backT);
    g.add(back);

    // Blade feet: short A-frames under the panel, tucked 0.5 cm into the bottom bezel so they never cross the screen
    const footT = 1.1, attachY = y0 + 0.5, zc = -panelT / 2;
    const prof = new THREE.Shape();
    const fz = d.footD / 2, bz = d.footD / 2;
    prof.moveTo(-bz, 0); prof.lineTo(-bz + 2.2, 0); prof.lineTo(0, y0 * 0.55); prof.lineTo(fz - 2.2, 0);
    prof.lineTo(fz, 0); prof.lineTo(0.55, attachY); prof.lineTo(-0.55, attachY); prof.lineTo(-bz, 0);
    if (!floating) [-1, 1].forEach(sideSign => {
        const geo = new THREE.ExtrudeGeometry(prof, { depth: footT, bevelEnabled: true, bevelThickness: 0.15, bevelSize: 0.15, bevelSegments: 1, curveSegments: 1 });
        geo.rotateY(-Math.PI / 2);
        geo.translate(footT / 2, 0, 0);
        const pos = geo.attributes.position;
        for (let i = 0; i < pos.count; i++) pos.setX(i, pos.getX(i) + sideSign * (attachY - pos.getY(i)) * 0.32);
        geo.computeVertexNormals();
        const foot = new THREE.Mesh(geo, footMat);
        foot.position.set(sideSign * (d.W / 2 - Math.max(6, d.W * 0.07) - attachY * 0.32), 0, zc);
        g.add(foot);
    });

    g.userData.dims = d;
    return g;
}

const _tvTemplates = {};
function _tvTemplate(inch, floating) {
    const env = window._studioEnvMap || null;
    const key = inch + (floating ? 'f' : '');
    const cached = _tvTemplates[key];
    if (cached && cached.env === env) return cached.group;
    const group = buildTv(inch, floating);
    _tvTemplates[key] = { group, env };
    return group;
}

/**
 * Add a TV to `parent`. Uses the stored size, or the largest that fits when the cell shrank.
 * opts: { inch, floating, x, bottomY, cellW, cellH, bodyD, backT, frontInset }
 * Returns { inch, x, topY, rightX } for the size badge, or null when nothing fits.
 */
function addTvToCell(parent, opts) {
    let inch = TV_SIZES.includes(opts.inch) ? opts.inch : TV_DEFAULT_INCH;
    if (!tvFits(inch, opts.cellW, opts.cellH)) inch = tvLargestFit(opts.cellW, opts.cellH);
    if (!inch) return null;
    const d = tvDims(inch);
    const m = _tvTemplate(inch, !!opts.floating).clone();
    const cellMidZ = ((opts.backT || 0) - (opts.frontInset || 0)) / 2;
    m.position.set(opts.x, opts.bottomY, cellMidZ - d.centerZ);
    m.userData.isTv = true;
    parent.add(m);
    return { inch, x: opts.x, topY: opts.bottomY + d.totalH, rightX: opts.x + d.W / 2 };
}

window.TV_SIZES = TV_SIZES;
window.TV_DEFAULT_INCH = TV_DEFAULT_INCH;
window._tvDims = tvDims;
window._tvFits = tvFits;
window._tvLargestFit = tvLargestFit;
window.addTvToCell = addTvToCell;

window.LAUNDRY_RULES = LAUNDRY_RULES;
window.LA_TYPES = LA_TYPES;
window.buildLaundryAppliance = buildLaundryAppliance;

/** Freestanding appliance catalog for shared-space placement (not cell-bound). */
window.SPACE_APPLIANCE_CATALOG = [
    { id: 'washer', label: 'מכונת כביסה', group: 'laundry', icon: 'fa-solid fa-soap' },
    { id: 'dryer', label: 'מייבש', group: 'laundry', icon: 'fa-solid fa-wind' },
    { id: 'dishwasher', label: 'מדיח כלים', group: 'kitchen', icon: 'fa-solid fa-droplet' },
    { id: 'oven', label: 'תנור', group: 'kitchen', icon: 'fa-solid fa-fire-burner' },
    { id: 'fridge', label: 'מקרר', group: 'kitchen', icon: 'fa-solid fa-snowflake' },
    { id: 'tv', label: 'טלוויזיה', group: 'media', icon: 'fa-solid fa-tv' }
];

window._spaceApplianceDims = function(type, opts) {
    opts = opts || {};
    if (type === 'tv') {
        const inch = opts.inch || TV_DEFAULT_INCH;
        const d = tvDims(inch);
        return { W: d.W, H: d.totalH, D: Math.max(d.footD || 20, d.panelT + d.housingT + 4), inch: inch };
    }
    if (LA_TYPES[type]) {
        const t = LA_TYPES[type];
        return { W: t.W, H: t.H, D: t.D };
    }
    if (KIT_APPLIANCE_TYPES[type]) {
        const t = KIT_APPLIANCE_TYPES[type];
        return { W: t.W, H: t.H, D: t.D };
    }
    return { W: 60, H: 85, D: 60 };
};

window._buildSpaceApplianceMesh = function(type, opts) {
    opts = opts || {};
    if (type === 'tv') {
        const inch = opts.inch || TV_DEFAULT_INCH;
        const m = _tvTemplate(inch, false).clone();
        m.userData.isTv = true;
        m.userData.applianceType = 'tv';
        m.userData.isSpaceAppliance = true;
        return m;
    }
    if (LA_TYPES[type]) {
        const m = _template(type).clone();
        m.userData.isLaundryAppliance = true;
        m.userData.applianceType = type;
        m.userData.isSpaceAppliance = true;
        return m;
    }
    if (KIT_APPLIANCE_TYPES[type] && type !== 'sink') {
        const m = _kitTemplate(type).clone();
        m.userData.isKitchenAppliance = true;
        m.userData.applianceType = type;
        m.userData.isSpaceAppliance = true;
        return m;
    }
    return null;
};
window._laundryFit = _laundryFit;
window._laundryIsSideBySide = _laundryIsSideBySide;
window._laundryProtrudes = laundryProtrudes;
window.addLaundryAppliancesToCell = addLaundryAppliancesToCell;

// =====================================================================
// Robot vacuum + docking station (Dreame X50) — bottom cell only.
// Dock sits on the floor inside the carcass; the robot is a separate mesh
// half outside the front so it can leave through a 13 cm door gap.
// Applying the appliance cancels the column plinth / bottom board.
// =====================================================================
const ROBOTVAC = {
    id: 'robotvac',
    label: 'שואב רובוטי',
    // Overall assembly target (cm). Updated GLB already includes the robot
    // protruding past the dock — depth covers station (45.7) + nose outside.
    dockW: 34, dockD: 63, dockH: 60, // default station height (customer can change)
    minDockH: 40,
    maxDockH: 120,
    heightPresets: [45, 50, 55, 60, 65, 70, 75, 80, 85, 90, 100],
    robotW: 35, robotD: 35, robotH: 11.1, robotHFolded: 8.9,
    doorGap: 13,
    minWidth: 36,
    minHeight: 40, // minimum floor→cell-top clearance to place a station
    glbPath: 'images/dreamex50.glb?v=20261127c',
    // Raw mesh: robot/dock face along an axis; cabinet front is +Z.
    // +90° left the station back facing the camera — use −90° so the dock faces out.
    glbYaw: -Math.PI / 2
};
window.ROBOTVAC = ROBOTVAC;
window.ROBOTVAC_RULES = {
    minWidth: ROBOTVAC.minWidth,
    singleHeight: ROBOTVAC.minHeight,
    defaultHeight: ROBOTVAC.dockH,
    doorGap: ROBOTVAC.doorGap,
    dims: {
        robotvac: {
            W: Math.max(ROBOTVAC.dockW, ROBOTVAC.robotW),
            H: ROBOTVAC.dockH,
            D: ROBOTVAC.dockD
        }
    }
};

let _robotVacGlbRoot = null;   // normalized (yaw fixed, bottom y=0, centred xz), unit size = raw after yaw
let _robotVacGlbSize = null;   // THREE.Vector3 after yaw (before cm scale)
let _robotVacGlbLoading = false;
let _robotVacHasSeparateRobot = false; // true only when FBX/GLB exposes a distinct robot mesh
const _robotVacDockCache = { key: '', group: null };

function _robotVacPrepMaterials(root) {
    root.traverse(function(ch) {
        if (!ch.isMesh) return;
        ch.castShadow = true;
        ch.receiveShadow = true;
        if (!ch.material) return;
        const mats = Array.isArray(ch.material) ? ch.material : [ch.material];
        mats.forEach(function(m) {
            if (!m) return;
            if (m.envMap == null && window._studioEnvMap) {
                m.envMap = window._studioEnvMap;
                m.envMapIntensity = m.envMapIntensity != null ? m.envMapIntensity : 0.7;
                m.needsUpdate = true;
            }
        });
    });
}

/** Centre XZ, sit on y=0, return size of the (already oriented) object. */
function _robotVacNormalizeRoot(obj) {
    obj.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(obj);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);
    const root = new THREE.Group();
    obj.position.x -= center.x;
    obj.position.z -= center.z;
    obj.position.y -= box.min.y;
    root.add(obj);
    root.updateMatrixWorld(true);
    const size2 = new THREE.Vector3();
    new THREE.Box3().setFromObject(root).getSize(size2);
    return { root: root, size: size2 };
}

function _robotVacEnsureGlb(onReady) {
    if (_robotVacGlbRoot) {
        if (onReady) onReady(_robotVacGlbRoot);
        return;
    }
    if (_robotVacGlbLoading) return;
    if (typeof THREE === 'undefined' || typeof THREE.GLTFLoader === 'undefined') {
        setTimeout(function() { _robotVacEnsureGlb(onReady); }, 200);
        return;
    }
    _robotVacGlbLoading = true;
    new THREE.GLTFLoader().load(ROBOTVAC.glbPath, function(gltf) {
        const raw = gltf.scene || gltf.scenes[0];
        // Pivot yaw so the station faces cabinet front (+Z), then remeasure
        const oriented = new THREE.Group();
        oriented.add(raw);
        oriented.rotation.y = ROBOTVAC.glbYaw;
        oriented.updateMatrixWorld(true);
        const norm = _robotVacNormalizeRoot(oriented);
        _robotVacPrepMaterials(norm.root);
        _robotVacGlbRoot = norm.root;
        _robotVacGlbSize = norm.size;
        _robotVacGlbLoading = false;
        _robotVacDockCache.key = '';
        _robotVacDockCache.group = null;
        if (typeof buildCabinet === 'function') buildCabinet();
        if (onReady) onReady(norm.root);
    }, undefined, function(err) {
        console.warn('[robotvac] glb load error:', err);
        _robotVacGlbLoading = false;
    });
}

/**
 * Optional separate robot mesh — only used when an FBX/GLB provides a distinct
 * robot object (set via _robotVacRegisterParts). Until then we show the combined
 * dock+robot GLB only (no duplicate procedural robot).
 */
function buildRobotVacBody() {
    const W = ROBOTVAC.robotW, D = ROBOTVAC.robotD, H = ROBOTVAC.robotH;
    const r = Math.min(W, D) / 2;
    const bodyH = ROBOTVAC.robotHFolded;
    const bumpH = Math.max(0.4, H - bodyH);
    const g = new THREE.Group();
    g.name = 'robotvac-body';
    const env = window._studioEnvMap || null;
    const bodyMat = new THREE.MeshStandardMaterial({
        color: 0x2a2d31, roughness: 0.42, metalness: 0.35,
        envMap: env, envMapIntensity: 0.85
    });
    const lidMat = new THREE.MeshStandardMaterial({
        color: 0x3a3e44, roughness: 0.35, metalness: 0.45,
        envMap: env, envMapIntensity: 0.9
    });
    const accentMat = new THREE.MeshStandardMaterial({
        color: 0xd0d4d8, roughness: 0.25, metalness: 0.6,
        envMap: env, envMapIntensity: 1
    });
    const bumperMat = new THREE.MeshStandardMaterial({
        color: 0x1a1c1e, roughness: 0.7, metalness: 0.1
    });

    const body = new THREE.Mesh(new THREE.CylinderGeometry(r - 0.4, r - 0.15, bodyH - 0.6, 48), bodyMat);
    body.position.y = (bodyH - 0.6) / 2 + 0.15;
    g.add(body);

    const lid = new THREE.Mesh(new THREE.CylinderGeometry(r - 0.9, r - 0.55, 0.55, 48), lidMat);
    lid.position.y = bodyH - 0.35;
    g.add(lid);

    const bumper = new THREE.Mesh(new THREE.TorusGeometry(r - 0.55, 0.55, 10, 48), bumperMat);
    bumper.rotation.x = Math.PI / 2;
    bumper.position.y = 1.1;
    g.add(bumper);

    const strip = new THREE.Mesh(new THREE.BoxGeometry(r * 1.1, 1.2, 0.35), accentMat);
    strip.position.set(0, bodyH * 0.45, r - 0.85);
    g.add(strip);

    const tower = new THREE.Mesh(new THREE.CylinderGeometry(2.4, 2.8, bumpH + 0.3, 24), lidMat);
    tower.position.set(0, bodyH + bumpH / 2 - 0.05, -r * 0.15);
    g.add(tower);
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 2.2, 0.35, 20), accentMat);
    cap.position.set(0, bodyH + bumpH - 0.05, -r * 0.15);
    g.add(cap);

    g.userData.dims = { W, H, D };
    return g;
}

/** Clamp a preferred dock height (cm) into the allowed range. */
window._robotVacClampH = function(h, maxClearance) {
    let v = Math.round(Number(h) || ROBOTVAC.dockH);
    v = Math.max(ROBOTVAC.minDockH, Math.min(ROBOTVAC.maxDockH, v));
    if (maxClearance != null && isFinite(maxClearance) && maxClearance > 0) {
        v = Math.min(v, Math.max(ROBOTVAC.minDockH, Math.floor(maxClearance * 10) / 10));
    }
    return v;
};

/** Preferred height stored on the cell, default 60. */
window._robotVacPreferredH = function(comp) {
    const raw = comp && comp.robotVacH;
    if (raw == null || raw === '') return ROBOTVAC.dockH;
    return window._robotVacClampH(raw);
};

/**
 * Build (or reuse) a dock mesh scaled to height `dockH` cm.
 * Width/depth stay at the catalog footprint; only Y scales with the customer station.
 */
function _robotVacDockTemplate(dockH) {
    dockH = window._robotVacClampH(dockH);
    const env = window._studioEnvMap || null;
    const glbReady = !!( _robotVacGlbRoot && _robotVacGlbSize );
    const key = (env ? env.uuid : 'noenv') + '|' + (glbReady ? 'glb2' : 'ph') +
        '|yaw' + ROBOTVAC.glbYaw + '|h' + dockH;
    if (_robotVacDockCache.group && _robotVacDockCache.key === key) return _robotVacDockCache.group;

    const wrap = new THREE.Group();
    wrap.name = 'robotvac-dock';
    if (glbReady) {
        const clone = _robotVacGlbRoot.clone(true);
        const sx = ROBOTVAC.dockW / Math.max(1e-6, _robotVacGlbSize.x);
        const sy = dockH / Math.max(1e-6, _robotVacGlbSize.y);
        const sz = ROBOTVAC.dockD / Math.max(1e-6, _robotVacGlbSize.z);
        clone.scale.set(sx, sy, sz);
        wrap.add(clone);
    } else {
        _robotVacEnsureGlb();
        const mat = new THREE.MeshStandardMaterial({
            color: 0x2c3036, roughness: 0.45, metalness: 0.3,
            envMap: env, envMapIntensity: 0.7
        });
        const body = new THREE.Mesh(
            new THREE.BoxGeometry(ROBOTVAC.dockW, dockH, ROBOTVAC.dockD),
            mat
        );
        body.position.y = dockH / 2;
        wrap.add(body);
    }
    wrap.userData.dims = { W: ROBOTVAC.dockW, H: dockH, D: ROBOTVAC.dockD };
    _robotVacDockCache.key = key;
    _robotVacDockCache.group = wrap;
    return wrap;
}

window._colHasRobotVac = function(col) {
    const comps = col && col.compartments;
    if (!comps || !comps.length) return false;
    const bottom = comps[0];
    return !!(bottom && !bottom.partition && Array.isArray(bottom.appliances) && bottom.appliances.includes('robotvac'));
};

/**
 * Clear height from the room floor (y=0) up to the top of the bottom cell.
 * Used for fit checks so a hanging cabinet still measures to the floor below,
 * not only to its bottom board / floorOffset.
 */
window._robotVacFloorClearanceH = function(col) {
    if (!col) return 0;
    if (typeof window._compartmentBounds === 'function') {
        return Math.round(window._compartmentBounds(col, 0).topY * 100) / 100;
    }
    const t = (state && state.thickness) || 1.7;
    if (col.shelvesY && col.shelvesY.length) {
        return Math.round((col.shelvesY[0] - t / 2) * 100) / 100;
    }
    return Math.round(((col.height || 0) - t) * 100) / 100;
};

/**
 * Door bottom Y (cm from floor) when robot-vac is present.
 * Hanging cabinets already open below floorOffset — only raise the door when
 * that gap is shorter than the 13 cm exit opening.
 */
window._robotVacDoorGapCm = function(col) {
    if (!window._colHasRobotVac(col)) return 0;
    const fo = (col && col.floorOffset) || 0;
    if (fo >= ROBOTVAC.doorGap) return 0; // under-carcass gap is enough
    return ROBOTVAC.doorGap;
};

/**
 * Place the Dreame assembly on the room floor (y = 0), back against the
 * carcass. Height follows opts.dockH (customer station), capped by floor→cell clearance.
 * opts: { x, bodyD, backT, frontInset, dockH, maxH }
 * Returns { dockH, x, topY } for the size badge, or null.
 */
function addRobotVacToCell(parent, opts) {
    opts = opts || {};
    _robotVacEnsureGlb();
    const bodyD = opts.bodyD || 54;
    const backT = opts.backT || 0.5;
    const x = opts.x || 0;
    const backFaceZ = -bodyD / 2 + backT + 0.4;
    const dockH = window._robotVacClampH(opts.dockH != null ? opts.dockH : ROBOTVAC.dockH, opts.maxH);

    // If the cabinet group was lifted via spaceOffset.y, compensate so the dock
    // still sits on the room floor (local y = -spaceY).
    let floorY = 0;
    if (typeof window._getSpacePairInfo === 'function' && typeof window._spaceOffsetForSlot === 'function') {
        const info = window._getSpacePairInfo();
        if (info && info.activeSlot != null) {
            const off = window._spaceOffsetForSlot(info.activeSlot) || {};
            floorY = -Math.max(0, off.y || 0);
        }
    }

    const dock = _robotVacDockTemplate(dockH).clone();
    // Sit on the room floor; back flush to carcass so the built-in robot nose exits +Z.
    dock.position.set(x, floorY, backFaceZ + ROBOTVAC.dockD / 2);
    dock.userData.isRobotVac = true;
    dock.userData.applianceType = 'robotvac';
    dock.userData.robotVacPart = 'dock';
    dock.userData.dockH = dockH;
    parent.add(dock);

    if (_robotVacHasSeparateRobot) {
        const frontFaceZ = bodyD / 2 - (opts.frontInset || 0);
        const robot = buildRobotVacBody();
        robot.position.set(x, floorY, frontFaceZ);
        robot.userData.isRobotVac = true;
        robot.userData.applianceType = 'robotvac';
        robot.userData.robotVacPart = 'robot';
        parent.add(robot);
    }
    return { dockH: dockH, x: x, topY: floorY + dockH, rightX: x + ROBOTVAC.dockW / 2 };
}
window.addRobotVacToCell = addRobotVacToCell;
window.buildRobotVacBody = buildRobotVacBody;
/** Hook for a future FBX with separate dock / robot objects. */
window._robotVacRegisterParts = function(parts) {
    parts = parts || {};
    if (parts.dockRoot && parts.dockSize) {
        _robotVacGlbRoot = parts.dockRoot;
        _robotVacGlbSize = parts.dockSize;
        _robotVacDockCache.key = '';
        _robotVacDockCache.group = null;
    }
    _robotVacHasSeparateRobot = !!parts.separateRobot;
    if (typeof buildCabinet === 'function') buildCabinet();
};
_robotVacEnsureGlb();

// =====================================================================
// Kitchen appliances (sink / dishwasher / oven / fridge)
// Bodies that use _laSlab extrude +Z from local 0 — place at z = frontZ - D.
// =====================================================================
const KIT_APPLIANCE_TYPES = {
    sink:        { W: 56, H: 20, D: 48, label: 'כיור' },
    dishwasher:  { W: 59.5, H: 86.5, D: 55, label: 'מדיח כלים' },
    oven:        { W: 59.5, H: 60, D: 55, label: 'תנור' },
    fridge:      { W: 59.5, H: 177, D: 55, label: 'מקרר' }
};
const KITCHEN_RULES = {
    minWidth: 60,
    dims: {
        sink: { W: 56, H: 20, D: 48 },
        dishwasher: { W: 59.5, H: 86.5, D: 55 },
        oven: { W: 59.5, H: 60, D: 55 },
        fridge: { W: 59.5, H: 177, D: 55 }
    },
    // fridge / dishwasher / oven block a front door
    blocksDoor: { sink: false, dishwasher: true, oven: true, fridge: true },
    // Floor-standing appliances grow the bay / sit on the room floor
    floorStanding: { dishwasher: true, fridge: true }
};
window.KITCHEN_RULES = KITCHEN_RULES;
window.KIT_APPLIANCE_TYPES = KIT_APPLIANCE_TYPES;
window._isKitchenApplianceType = function(type) {
    return !!(type && KIT_APPLIANCE_TYPES[type]);
};
window._kitchenListHasDoorBlocker = function(list) {
    if (!Array.isArray(list)) return false;
    return list.some(t => KITCHEN_RULES.blocksDoor[t]);
};

function _kitApplianceMat(hex, rough) {
    return new THREE.MeshStandardMaterial({
        color: hex, roughness: rough == null ? 0.45 : rough, metalness: 0.15,
        envMap: window._studioEnvMap || null
    });
}

function _kitStdMat(color, rough, metal, extra) {
    return new THREE.MeshStandardMaterial(Object.assign({
        color: color, roughness: rough, metalness: metal || 0,
        envMap: window._studioEnvMap || null, envMapIntensity: 0.9
    }, extra || {}));
}

function _kitOvenDisplayTex() {
    return _laTex('kit-oven-disp', () => _laCanvasTex(512, 180, (x, w, h) => {
        x.fillStyle = '#07090c'; x.fillRect(0, 0, w, h);
        x.fillStyle = '#1a222c'; x.fillRect(10, 10, w - 20, h - 20);
        x.textAlign = 'left'; x.textBaseline = 'middle';
        x.fillStyle = '#f0f7ff'; x.font = 'bold 78px "Segoe UI", Tahoma, sans-serif';
        x.fillText('180°', 28, h * 0.48);
        x.fillStyle = '#7fd3ff'; x.font = 'bold 28px "Segoe UI", Tahoma, sans-serif';
        x.fillText('Hot Air', 250, h * 0.32);
        x.fillText('01:20', 250, h * 0.68);
        x.fillStyle = '#4ade80';
        x.beginPath(); x.arc(w - 36, 28, 8, 0, Math.PI * 2); x.fill();
        // mode icons
        [[380, 55], [420, 55], [460, 55]].forEach(([cx, cy], i) => {
            x.strokeStyle = i === 1 ? '#e8f6ff' : '#5b6a78';
            x.lineWidth = 3;
            x.beginPath();
            if (i === 0) { x.moveTo(cx - 8, cy + 6); x.lineTo(cx, cy - 8); x.lineTo(cx + 8, cy + 6); }
            else if (i === 1) { x.arc(cx, cy, 7, 0, Math.PI * 2); }
            else { x.moveTo(cx - 8, cy); x.lineTo(cx + 8, cy); x.moveTo(cx, cy - 8); x.lineTo(cx, cy + 8); }
            x.stroke();
        });
    }));
}

function _kitFridgeDisplayTex() {
    return _laTex('kit-fridge-disp', () => _laCanvasTex(256, 160, (x, w, h) => {
        x.fillStyle = '#0a0e12'; x.fillRect(0, 0, w, h);
        x.fillStyle = '#e8f6ff'; x.font = 'bold 52px "Segoe UI", Tahoma, sans-serif';
        x.textAlign = 'center'; x.textBaseline = 'middle';
        x.fillText('4°', w * 0.35, h * 0.42);
        x.fillStyle = '#7fd3ff'; x.font = 'bold 26px "Segoe UI", Tahoma, sans-serif';
        x.fillText('−18°', w * 0.72, h * 0.42);
        x.fillStyle = '#4ade80';
        x.beginPath(); x.arc(22, 22, 7, 0, Math.PI * 2); x.fill();
        x.fillStyle = '#8a96a2'; x.font = '600 18px "Segoe UI", Tahoma, sans-serif';
        x.fillText('Fridge', w * 0.35, h * 0.78);
        x.fillText('Freezer', w * 0.72, h * 0.78);
    }));
}

function _kitAddRoundBtn(add, M, x, y, z, r) {
    const btn = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 0.35, 18), M.button);
    btn.rotation.x = Math.PI / 2;
    add(btn, x, y, z);
    return btn;
}

/** Same depth convention as laundry: origin centred, front face at +F = D/2. */
function _kitAddFeetCentered(add, M, W, D, feet) {
    const footGeo = new THREE.CylinderGeometry(1.8, 2.1, feet, 14);
    const F = D / 2;
    [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sz]) => {
        add(new THREE.Mesh(footGeo, M.dark), sx * (W / 2 - 5), feet / 2, sz * (F - 5));
    });
}

/** Rounded-rect Path with opposite winding for ExtrudeGeometry holes. */
function _kitRectHole(w, h, r, cx, cy) {
    const shape = _laRoundedRect(w, h, r, cx, cy);
    const pts = shape.getPoints(12);
    pts.reverse();
    const hole = new THREE.Path();
    hole.setFromPoints(pts);
    return hole;
}

/**
 * Under-counter dishwasher — same construction language as washer/dryer:
 * bevelled extruded shell (centred on depth), fascia with dial + glowing screen + buttons.
 */
function buildKitchenDishwasher() {
    const T = KIT_APPLIANCE_TYPES.dishwasher;
    const W = T.W, H = T.H, D = T.D;
    const feet = 1.2;
    const F = D / 2;
    const g = new THREE.Group();
    g.name = 'kitchenAppliance_dishwasher';

    const M = {
        body: _kitStdMat(0xf2f3f1, 0.36, 0.05),
        door: _kitStdMat(0xe8eaec, 0.3, 0.08),
        dark: _kitStdMat(0x26292c, 0.55, 0.12),
        chrome: _kitStdMat(0xd8dcdf, 0.18, 1, { envMapIntensity: 1.1 }),
        button: _kitStdMat(0xe2e5e7, 0.4, 0),
        display: _kitStdMat(0x000000, 0.12, 0, {
            emissive: 0xffffff,
            emissiveMap: _laDisplayTex(['1:45', 'Eco', '45°'])
        }),
        dial: new THREE.MeshBasicMaterial({ map: _laDialTex(), transparent: true, depthWrite: false }),
        grille: new THREE.MeshBasicMaterial({ map: _laGrilleTex(), transparent: true, depthWrite: false }),
        led: new THREE.MeshBasicMaterial({ color: 0x4ade80 }),
        label: new THREE.MeshBasicMaterial({
            map: _laLabelTex('14 place  ·  A+++  ·  Silent'),
            transparent: true, depthWrite: false
        })
    };
    const add = (mesh, x, y, z) => { mesh.position.set(x || 0, y || 0, z || 0); g.add(mesh); return mesh; };

    // ---- Shell (laundry-style: extruded, centred on depth) ----
    const bodyH = H - feet;
    const b = 0.7;
    const shellShape = _laRoundedRect(W - 2 * b, bodyH - 2 * b, 0.55, 0, feet + bodyH / 2);
    const shellGeo = new THREE.ExtrudeGeometry(shellShape, {
        depth: D - 2 * b, bevelEnabled: true, bevelThickness: b, bevelSize: b, bevelSegments: 2, curveSegments: 8
    });
    shellGeo.translate(0, 0, b - F);
    add(new THREE.Mesh(shellGeo, M.body));

    // ---- Top control fascia (same recipe as washer) ----
    const panelH = 9.5;
    const panelCY = H - panelH / 2 - 0.4;
    const PF = F + 0.7;
    add(_laSlab(W - 1.6, panelH, 0.7, 1, 0.25, M.body), 0, panelCY, F);
    add(new THREE.Mesh(new THREE.BoxGeometry(W - 3, 0.22, 0.1), M.dark), 0, panelCY - panelH / 2 + 0.15, F + 0.03);

    // Program dial + chrome ring (like washer knob)
    const knobX = -12;
    add(new THREE.Mesh(new THREE.PlaneGeometry(9.5, 9.5), M.dial), knobX, panelCY + 0.3, PF + 0.02);
    add(new THREE.Mesh(new THREE.TorusGeometry(3.1, 0.28, 8, 36), M.chrome), knobX, panelCY + 0.3, PF + 0.28);
    const knob = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 2.75, 1.5, 32), M.button);
    knob.rotation.x = Math.PI / 2;
    add(knob, knobX, panelCY + 0.3, PF + 0.85);
    add(new THREE.Mesh(new THREE.BoxGeometry(0.4, 1.4, 0.12), M.dark), knobX - 0.9, panelCY + 1.7, PF + 1.55).rotation.z = 0.55;

    // Glowing display
    add(new THREE.Mesh(new THREE.PlaneGeometry(14, 5.2), M.display), 6, panelCY + 1.2, PF + 0.02);
    [2.5, 6, 9.5, 13].forEach(x => _kitAddRoundBtn(add, M, x, panelCY - 2.8, PF + 0.17, 0.75));
    const pwr = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.2, 0.45, 22), M.button);
    pwr.rotation.x = Math.PI / 2;
    add(pwr, 23, panelCY + 0.2, PF + 0.25);
    add(new THREE.Mesh(new THREE.TorusGeometry(1.4, 0.1, 6, 24), M.chrome), 23, panelCY + 0.2, PF + 0.1);
    add(new THREE.Mesh(new THREE.CircleGeometry(0.22, 12), M.led), 23, panelCY + 2.4, PF + 0.02);
    add(new THREE.Mesh(new THREE.PlaneGeometry(22, 1.6), M.label), 0, panelCY - panelH / 2 + 1.1, F + 0.05);

    // ---- Main door + recessed grip ----
    const doorTop = H - panelH - 0.8;
    const doorBot = feet + 9.2;
    const doorH = Math.max(22, doorTop - doorBot);
    const doorCy = (doorTop + doorBot) / 2;
    add(_laSlab(W - 1.8, doorH, 0.65, 0.9, 0.2, M.door), 0, doorCy, F + 0.05);
    [-doorH * 0.18, doorH * 0.12].forEach(dy => {
        add(new THREE.Mesh(new THREE.BoxGeometry(W - 5, 0.12, 0.08), M.dark), 0, doorCy + dy, F + 0.4);
    });
    const gripY = doorTop - 1.5;
    add(new THREE.Mesh(new THREE.BoxGeometry(W - 8, 1.9, 0.55), M.dark), 0, gripY, F + 0.5);
    add(_laSlab(W - 9, 1.15, 0.35, 0.4, 0.1, M.chrome), 0, gripY, F + 0.8);

    // ---- Toe grille ----
    const ventH = 7.2;
    const ventY = feet + 0.7 + ventH / 2;
    add(new THREE.Mesh(new THREE.ShapeGeometry(_laRoundedRect(W - 2.8, ventH + 0.3, 0.8), 4), M.dark), 0, ventY, F + 0.02);
    add(_laSlab(W - 3.2, ventH, 0.25, 0.7, 0.08, M.body), 0, ventY, F + 0.02);
    add(new THREE.Mesh(new THREE.PlaneGeometry(28, 4.2), M.grille), 0, ventY, F + 0.28);

    [-1, 1].forEach(sx => {
        add(new THREE.Mesh(new THREE.BoxGeometry(0.12, doorH * 0.9, 0.08), M.chrome),
            sx * (W / 2 - 1.2), doorCy, F + 0.4);
    });
    _kitAddFeetCentered(add, M, W, D, feet);

    g.userData.dims = { W, H, D };
    g.userData.kitCenteredDepth = true;
    return g;
}

/**
 * Built-in oven — laundry-style shell with a punched rectangular glass window
 * on the door (ריבוע זכוכית), control knobs + glowing screen on the fascia.
 */
function buildKitchenOven() {
    const T = KIT_APPLIANCE_TYPES.oven;
    const W = T.W, H = T.H, D = T.D;
    const F = D / 2;
    const g = new THREE.Group();
    g.name = 'kitchenAppliance_oven';

    const M = {
        body: _kitStdMat(0x1b1e23, 0.4, 0.28),
        frame: _kitStdMat(0x2a2e34, 0.38, 0.4),
        dark: _kitStdMat(0x101214, 0.55, 0.15),
        smoke: _kitStdMat(0x0c0e12, 0.2, 0.2),
        chrome: _kitStdMat(0xd8dcdf, 0.18, 1, { envMapIntensity: 1.2 }),
        button: _kitStdMat(0x2e333a, 0.35, 0.4),
        // Clear smoked glass — low opacity so racks/cavity read as a real window
        glass: _kitStdMat(0x6a8496, 0.02, 0.05, {
            transparent: true, opacity: 0.22, depthWrite: false,
            side: THREE.DoubleSide, envMapIntensity: 2.2
        }),
        // Dark oven interior — BackSide so the open window looks INTO the cavity
        cavity: _kitStdMat(0x181a1e, 0.7, 0.25, {
            emissive: 0x2a1810, emissiveIntensity: 0.35, side: THREE.BackSide
        }),
        cavityBack: _kitStdMat(0x101214, 0.65, 0.2),
        rack: _kitStdMat(0xc8ccd0, 0.25, 0.9, { envMapIntensity: 1.1 }),
        display: _kitStdMat(0x000000, 0.12, 0, {
            emissive: 0xffffff, emissiveMap: _kitOvenDisplayTex()
        }),
        dial: new THREE.MeshBasicMaterial({ map: _laDialTex(), transparent: true, depthWrite: false }),
        led: new THREE.MeshBasicMaterial({ color: 0xff6b3d }),
        label: new THREE.MeshBasicMaterial({
            map: _laLabelTex('Hot Air  ·  Pyro  ·  A+'),
            transparent: true, depthWrite: false
        })
    };
    const add = (mesh, x, y, z) => { mesh.position.set(x || 0, y || 0, z || 0); g.add(mesh); return mesh; };

    // Window (glass square) — large and centred on the door
    const winW = W * 0.78;
    const winH = H * 0.52;
    const winCy = H * 0.40;
    const panelH = 11.5;
    const panelCY = H - panelH / 2 - 0.25;

    // ---- Body shell with rectangular window punched through (washer drum technique) ----
    const b = 0.55;
    const shellShape = _laRoundedRect(W - 2 * b, H - 2 * b, 0.45, 0, H / 2);
    shellShape.holes.push(_kitRectHole(winW, winH, 1.2, 0, winCy));
    const shellGeo = new THREE.ExtrudeGeometry(shellShape, {
        depth: D - 2 * b, bevelEnabled: true, bevelThickness: b, bevelSize: b, bevelSegments: 2, curveSegments: 8
    });
    shellGeo.translate(0, 0, b - F);
    add(new THREE.Mesh(shellGeo, M.body));
    // Back plate behind the cavity
    add(new THREE.Mesh(new THREE.PlaneGeometry(winW + 2, winH + 2), M.cavity), 0, winCy, -F - 0.02).rotation.y = Math.PI;

    // ---- Control fascia (washer-style dial + screen + buttons) ----
    const PF = F + 0.7;
    add(_laSlab(W - 1.4, panelH, 0.75, 0.8, 0.2, M.frame), 0, panelCY, F);
    add(new THREE.Mesh(new THREE.BoxGeometry(W - 3, 0.18, 0.08), M.dark), 0, panelCY - panelH / 2 + 0.12, F + 0.03);

    // Left mode dial
    const dialX = -18;
    add(new THREE.Mesh(new THREE.PlaneGeometry(8.5, 8.5), M.dial), dialX, panelCY + 0.4, PF + 0.02);
    add(new THREE.Mesh(new THREE.TorusGeometry(2.75, 0.25, 8, 32), M.chrome), dialX, panelCY + 0.4, PF + 0.28);
    const dialKnob = new THREE.Mesh(new THREE.CylinderGeometry(2.25, 2.35, 1.35, 28), M.button);
    dialKnob.rotation.x = Math.PI / 2;
    add(dialKnob, dialX, panelCY + 0.4, PF + 0.8);
    add(new THREE.Mesh(new THREE.BoxGeometry(0.35, 1.2, 0.12), M.chrome), dialX - 0.75, panelCY + 1.55, PF + 1.4);

    // Centre glowing display
    add(new THREE.Mesh(new THREE.BoxGeometry(18.5, 5.8, 0.2), M.dark), 2, panelCY + 1.1, PF + 0.05);
    add(new THREE.Mesh(new THREE.PlaneGeometry(17.5, 5), M.display), 2, panelCY + 1.1, PF + 0.18);

    // Right temp dial
    const dialX2 = 22;
    add(new THREE.Mesh(new THREE.PlaneGeometry(7.5, 7.5), M.dial), dialX2, panelCY + 0.4, PF + 0.02);
    add(new THREE.Mesh(new THREE.TorusGeometry(2.4, 0.22, 8, 28), M.chrome), dialX2, panelCY + 0.4, PF + 0.28);
    const dialKnob2 = new THREE.Mesh(new THREE.CylinderGeometry(1.95, 2.05, 1.2, 26), M.button);
    dialKnob2.rotation.x = Math.PI / 2;
    add(dialKnob2, dialX2, panelCY + 0.4, PF + 0.75);

    [-6, -2, 2, 6, 10].forEach(x => _kitAddRoundBtn(add, M, x, panelCY - 3.2, PF + 0.17, 0.7));
    add(new THREE.Mesh(new THREE.CircleGeometry(0.22, 10), M.led), 22, panelCY + 3.2, PF + 0.05);
    add(new THREE.Mesh(new THREE.PlaneGeometry(20, 1.35), M.label), 0, panelCY - panelH / 2 + 1.0, F + 0.05);

    // ---- Door face with the same glass square punched out (must not cover the window) ----
    const doorH = H - panelH - 2.2;
    const doorCy = (H - panelH - 0.4) / 2;
    const doorB = 0.35;
    const doorShape = _laRoundedRect(W - 1.6 - 2 * doorB, doorH - 2 * doorB, 0.55, 0, doorCy);
    doorShape.holes.push(_kitRectHole(winW, winH, 1.1, 0, winCy));
    const doorGeo = new THREE.ExtrudeGeometry(doorShape, {
        depth: 0.55 - 2 * doorB, bevelEnabled: true, bevelThickness: doorB, bevelSize: doorB,
        bevelSegments: 1, curveSegments: 6
    });
    doorGeo.translate(0, 0, doorB + F + 0.05);
    add(new THREE.Mesh(doorGeo, M.frame));

    // Dark bezel sitting just behind the glass plane
    const frameT = 1.8;
    add(new THREE.Mesh(new THREE.BoxGeometry(winW + frameT * 2, frameT, 0.4), M.smoke), 0, winCy + winH / 2 + frameT / 2, F + 0.4);
    add(new THREE.Mesh(new THREE.BoxGeometry(winW + frameT * 2, frameT, 0.4), M.smoke), 0, winCy - winH / 2 - frameT / 2, F + 0.4);
    add(new THREE.Mesh(new THREE.BoxGeometry(frameT, winH, 0.4), M.smoke), -(winW / 2 + frameT / 2), winCy, F + 0.4);
    add(new THREE.Mesh(new THREE.BoxGeometry(frameT, winH, 0.4), M.smoke), winW / 2 + frameT / 2, winCy, F + 0.4);

    // Dark cavity box + back wall (reads as depth behind glass, not a flat grey plate)
    add(new THREE.Mesh(new THREE.BoxGeometry(winW - 0.8, winH - 0.8, 22), M.cavity), 0, winCy, F - 15);
    add(new THREE.Mesh(new THREE.PlaneGeometry(winW - 2, winH - 2), M.cavityBack), 0, winCy, F - 25.5);
    // Wire racks (front bars + depth bars) so the glass square clearly shows an oven interior
    [-1, 0, 1].forEach(i => {
        const ry = winCy + i * (winH * 0.24);
        add(new THREE.Mesh(new THREE.BoxGeometry(winW - 6, 0.18, 18), M.rack), 0, ry, F - 15);
        for (let k = -3; k <= 3; k++) {
            add(new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.15, 18), M.rack), k * ((winW - 8) / 6), ry, F - 15);
        }
    });

    // The glass square itself — large translucent pane with chrome frame (washer-door language)
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(winW, winH), M.glass);
    glass.renderOrder = 2;
    add(glass, 0, winCy, F + 0.72);
    // Soft specular highlight strip on the glass (reads as glass even at a glance)
    const gloss = new THREE.Mesh(
        new THREE.PlaneGeometry(winW * 0.22, winH * 0.85),
        new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.14, depthWrite: false })
    );
    gloss.renderOrder = 3;
    add(gloss, -winW * 0.28, winCy, F + 0.74);
    // Thick chrome lip around the glass square
    const lip = 0.55;
    [
        [0, winCy + winH / 2 + lip / 2, winW + lip * 2, lip],
        [0, winCy - winH / 2 - lip / 2, winW + lip * 2, lip],
        [-(winW / 2 + lip / 2), winCy, lip, winH],
        [winW / 2 + lip / 2, winCy, lip, winH]
    ].forEach(([x, y, ww, hh]) => {
        add(new THREE.Mesh(new THREE.BoxGeometry(ww, hh, 0.22), M.chrome), x, y, F + 0.82);
    });

    // ---- Chrome bar handle above the glass ----
    const handleY = winCy + winH / 2 + 2.8;
    [-1, 1].forEach(sx => {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.4, 1.5, 12), M.chrome);
        post.rotation.x = Math.PI / 2;
        add(post, sx * (W * 0.24), handleY, F + 0.55);
    });
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.58, 0.58, W * 0.52, 18), M.chrome);
    bar.rotation.z = Math.PI / 2;
    add(bar, 0, handleY, F + 1.2);

    // Bottom trim strip
    add(_laSlab(W - 1.8, 1.8, 0.4, 0.3, 0.1, M.dark), 0, 1.2, F + 0.05);

    g.userData.dims = { W, H, D };
    g.userData.kitCenteredDepth = true;
    return g;
}

/** Freestanding fridge-freezer with doors, handles, display and buttons. */
function buildKitchenFridge() {
    const T = KIT_APPLIANCE_TYPES.fridge;
    const W = T.W, H = T.H, D = T.D;
    const feet = 1.4;
    const g = new THREE.Group();
    g.name = 'kitchenAppliance_fridge';

    const M = {
        body: _kitStdMat(0xf2f3f1, 0.34, 0.06),
        door: _kitStdMat(0xeef0f2, 0.3, 0.08),
        dark: _kitStdMat(0x2a2d31, 0.55, 0.12),
        chrome: _kitStdMat(0xd5d9dc, 0.2, 0.95, { envMapIntensity: 1.15 }),
        button: _kitStdMat(0xe6e8ea, 0.4, 0.05),
        seal: _kitStdMat(0x1a1c1e, 0.7, 0.05),
        display: _kitStdMat(0x000000, 0.12, 0, {
            emissive: 0xffffff, emissiveMap: _kitFridgeDisplayTex()
        }),
        grille: new THREE.MeshBasicMaterial({ map: _laGrilleTex(), transparent: true, depthWrite: false }),
        led: new THREE.MeshBasicMaterial({ color: 0x4ade80 }),
        label: new THREE.MeshBasicMaterial({
            map: _laLabelTex('NoFrost  ·  A+++  ·  360 L'),
            transparent: true, depthWrite: false
        })
    };
    const add = (mesh, x, y, z) => { mesh.position.set(x || 0, y || 0, z || 0); g.add(mesh); return mesh; };

    const bodyH = H - feet;
    add(_laSlab(W, bodyH, D, 0.7, 0.3, M.body), 0, feet + bodyH / 2, 0);

    // Top freezer door (~1/3)
    const freezeH = 52;
    const freezeCy = H - freezeH / 2 - 0.6;
    add(_laSlab(W - 1.2, freezeH, 0.8, 0.85, 0.2, M.door), 0, freezeCy, D - 0.08);
    add(new THREE.Mesh(new THREE.BoxGeometry(W - 2.4, 0.35, 0.12), M.seal), 0, freezeCy - freezeH / 2 + 0.2, D + 0.55);

    // Fridge door
    const fridgeTop = freezeCy - freezeH / 2 - 0.35;
    const fridgeBot = feet + 9;
    const fridgeH = fridgeTop - fridgeBot;
    const fridgeCy = (fridgeTop + fridgeBot) / 2;
    add(_laSlab(W - 1.2, fridgeH, 0.8, 0.85, 0.2, M.door), 0, fridgeCy, D - 0.08);
    add(new THREE.Mesh(new THREE.BoxGeometry(W - 2.4, 0.35, 0.12), M.seal), 0, fridgeCy + fridgeH / 2 - 0.2, D + 0.55);

    // Vertical chrome handles (right side)
    const hx = W / 2 - 3.2;
    [[freezeCy, freezeH * 0.55], [fridgeCy, fridgeH * 0.55]].forEach(([hy, hh]) => {
        add(new THREE.Mesh(new THREE.BoxGeometry(1.1, hh, 1.1), M.chrome), hx, hy, D + 1.0);
        add(new THREE.Mesh(new THREE.BoxGeometry(0.35, hh - 1.5, 0.2), M.dark), hx, hy, D + 1.55);
    });

    // Control cluster on freezer door
    const panelY = freezeCy + 8;
    const PF = D + 0.75;
    add(new THREE.Mesh(new THREE.BoxGeometry(18, 7.2, 0.3), M.dark), 0, panelY, PF);
    add(new THREE.Mesh(new THREE.PlaneGeometry(12.5, 5.2), M.display), -1.5, panelY + 0.3, PF + 0.2);
    [[7.5, 1.6], [10.5, 1.6], [7.5, -1.5], [10.5, -1.5]].forEach(([bx, by]) => {
        _kitAddRoundBtn(add, M, bx, panelY + by, PF + 0.35, 0.72);
    });
    add(new THREE.Mesh(new THREE.CircleGeometry(0.2, 10), M.led), -8.2, panelY + 2.4, PF + 0.18);
    add(new THREE.Mesh(new THREE.PlaneGeometry(22, 1.5), M.label), 0, freezeCy - 8, PF + 0.05);

    // Water-dispenser niche hint on fridge door
    const nicheY = fridgeCy + fridgeH * 0.18;
    add(new THREE.Mesh(new THREE.BoxGeometry(12, 16, 0.55), M.dark), 0, nicheY, D + 0.55);
    add(_laSlab(10.5, 14.5, 0.25, 0.6, 0.08, M.body), 0, nicheY, D + 0.75);
    add(new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.55, 2.2, 12), M.chrome), 0, nicheY + 4.2, D + 1.05);
    add(new THREE.Mesh(new THREE.BoxGeometry(5.5, 1.1, 0.35), M.chrome), 0, nicheY - 5.2, D + 1.0);

    // Toe grille
    const ventH = 7;
    const ventY = feet + 0.7 + ventH / 2;
    add(new THREE.Mesh(new THREE.ShapeGeometry(_laRoundedRect(W - 2.6, ventH + 0.3, 0.8), 4), M.dark), 0, ventY, D + 0.02);
    add(new THREE.Mesh(new THREE.PlaneGeometry(28, 4), M.grille), 0, ventY, D + 0.28);

    // Fridge body still uses +Z-from-0 slabs — feet sit near front/back of that span
    const footGeo = new THREE.CylinderGeometry(1.8, 2.1, feet, 14);
    [[-1, 8], [1, 8], [-1, D - 8], [1, D - 8]].forEach(([sx, z]) => {
        add(new THREE.Mesh(footGeo, M.dark), sx * (W / 2 - 5), feet / 2, z);
    });
    g.userData.dims = { W, H, D };
    return g;
}

/** Stainless inset sink (rim + open basin + drain) with a chrome gooseneck mixer on the back strip. */
function _buildKitchenSinkInto(g, T) {
    // Moderate metalness: the studio env map is dim, full metal renders near-black
    const steel = _kitStdMat(0xdfe3e7, 0.32, 0.45);
    const basinMat = _kitStdMat(0xc7ccd1, 0.4, 0.4, { side: THREE.DoubleSide });
    const chrome = _kitStdMat(0xf4f6f8, 0.16, 0.55);
    const dark = _kitStdMat(0x2b2f33, 0.5, 0.4);
    const rimW = T.W + 3, rimD = T.D + 3, rimT = 0.4;
    const bw = T.W - 6, bd = T.D - 10, basinH = 20;
    const bz = 2; // basin sits forward; faucet deck strip at the back

    const rimShape = _laRoundedRect(rimW, rimD, 2);
    const hs = _laRoundedRect(bw, bd, 3.5, 0, -bz);
    rimShape.holes.push(new THREE.Path(hs.getPoints(6)));
    const rimGeo = new THREE.ExtrudeGeometry(rimShape, {
        depth: rimT, bevelEnabled: true, bevelThickness: 0.15, bevelSize: 0.3, bevelSegments: 2, curveSegments: 6
    });
    rimGeo.rotateX(-Math.PI / 2);
    g.add(new THREE.Mesh(rimGeo, steel));

    // Basin walls follow the rounded opening; open top, flat floor
    const wallGeo = new THREE.ExtrudeGeometry(_laRoundedRect(bw, bd, 3.5), { depth: basinH, bevelEnabled: false, curveSegments: 6 });
    wallGeo.rotateX(Math.PI / 2);
    const walls = new THREE.Mesh(wallGeo, basinMat);
    walls.geometry.groups = walls.geometry.groups.filter(function(gr) { return gr.materialIndex === 1; });
    walls.position.set(0, 0, bz);
    g.add(walls);
    const floor = new THREE.Mesh(new THREE.ShapeGeometry(_laRoundedRect(bw, bd, 3.5), 6), basinMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(0, -basinH + 0.05, bz);
    g.add(floor);
    const drain = new THREE.Mesh(new THREE.CylinderGeometry(4, 4, 0.3, 28), steel);
    drain.position.set(0, -basinH + 0.2, bz + bd * 0.15);
    g.add(drain);
    const drainHole = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.6, 0.32, 20), dark);
    drainHole.position.copy(drain.position);
    g.add(drainHole);

    // Gooseneck mixer on the rim's back strip
    const fz = bz - bd / 2 - (rimD / 2 - bd / 2 + bz) / 2 - 0.5;
    const base = new THREE.Mesh(new THREE.CylinderGeometry(2.4, 2.7, 1.2, 28), chrome);
    base.position.set(0, rimT + 0.6, fz);
    g.add(base);
    const bodyH = 22;
    const body = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.7, bodyH, 24), chrome);
    body.position.set(0, rimT + 1.2 + bodyH / 2, fz);
    g.add(body);
    const top = rimT + 1.2 + bodyH;
    const reach = Math.min(18, bd / 2 + bz - fz - 2);
    const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, top - 1, fz),
        new THREE.Vector3(0, top + 6, fz + 0.5),
        new THREE.Vector3(0, top + 9, fz + reach * 0.45),
        new THREE.Vector3(0, top + 6, fz + reach * 0.9),
        new THREE.Vector3(0, top + 1, fz + reach)
    ]);
    g.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 40, 1.05, 16, false), chrome));
    const aer = new THREE.Mesh(new THREE.CylinderGeometry(1.25, 1.15, 1.6, 20), chrome);
    aer.position.set(0, top + 0.3, fz + reach);
    g.add(aer);
    const aerIn = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 0.8, 0.1, 16), dark);
    aerIn.position.set(0, top - 0.5, fz + reach);
    g.add(aerIn);
    // Side lever
    const lever = new THREE.Group();
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.1, 1.6, 20), chrome);
    hub.rotation.z = Math.PI / 2;
    lever.add(hub);
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.6, 7, 14), chrome);
    arm.rotation.z = Math.PI / 2;
    arm.position.x = 4;
    lever.add(arm);
    lever.rotation.z = 0.25;
    lever.position.set(1.9, rimT + 1.2 + bodyH * 0.62, fz);
    g.add(lever);
}

function buildKitchenAppliance(type) {
    const T = KIT_APPLIANCE_TYPES[type] || KIT_APPLIANCE_TYPES.dishwasher;
    const g = new THREE.Group();
    g.name = 'kitchenAppliance_' + type;

    if (type === 'sink') {
        // Origin = worktop top surface: inset rim on the worktop, basin drops through the cutout
        _buildKitchenSinkInto(g, T);
        g.userData.sinkRimLocalY = 0;
        g.userData.sinkCutoutW = T.W;
        g.userData.sinkCutoutD = T.D;
    } else if (type === 'dishwasher') {
        return buildKitchenDishwasher();
    } else if (type === 'oven') {
        return buildKitchenOven();
    } else if (type === 'fridge') {
        return buildKitchenFridge();
    } else {
        const body = new THREE.Mesh(
            new THREE.BoxGeometry(T.W, T.H, T.D),
            _kitApplianceMat(0xf0f2f4, 0.42)
        );
        body.position.y = T.H / 2;
        g.add(body);
    }
    g.userData.isKitchenAppliance = true;
    g.userData.applianceType = type;
    return g;
}

const _kitTemplates = {};
const _KIT_TMPL_VER = { dishwasher: 'dw-laund-3', sink: 'sink-3', oven: 'oven-glass-5', fridge: 'fridge-1' };
function _kitTemplate(type) {
    const key = type + ':' + (_KIT_TMPL_VER[type] || 'v1');
    if (!_kitTemplates[key]) {
        const built = buildKitchenAppliance(type);
        built.userData = built.userData || {};
        built.userData.isKitchenAppliance = true;
        built.userData.applianceType = type;
        _kitTemplates[key] = built;
    }
    return _kitTemplates[key];
}

function kitchenApplianceProtrudes(list, cellW, cellH, bodyD, frontInset) {
    if (!Array.isArray(list) || !list.length) return false;
    const usableD = Math.max(1, (bodyD || 56) - (frontInset || 0) - 0.5);
    return list.some(t => {
        const d = KIT_APPLIANCE_TYPES[t];
        return d && d.D > usableD + 0.5;
    });
}

/**
 * Add kitchen appliances into a cell.
 * opts: { list, x, bottomY, cellW, cellH, bodyD, backT, frontInset, colTopY }
 * Sink sits at colTopY (carcass top / worktop line) with rim at קו אפס.
 */
function addKitchenAppliancesToCell(parent, opts) {
    const list = (opts.list || []).filter(t => KIT_APPLIANCE_TYPES[t]);
    if (!list.length) return;
    const frontZ = ((opts.bodyD || 56) / 2) - (opts.frontInset || 0);
    // One appliance per cell in v1 — take first kitchen type
    const type = list[0];
    const T = KIT_APPLIANCE_TYPES[type];
    const m = _kitTemplate(type).clone();
    let y = opts.bottomY;
    let z = frontZ - T.D / 2;
    const colTop = (opts.colTopY != null)
        ? opts.colTopY
        : (opts.bottomY + (opts.cellH || 80));
    if (type === 'sink') {
        // Inset rim rests on the worktop surface (carcass top + worktop thickness)
        const ks = (typeof window._kitSettings === 'function') ? window._kitSettings() : null;
        y = colTop + (ks ? ks.worktopT : 2.8);
        z = frontZ - T.D / 2 - 1; // slight inset from front face
        m.userData.kitchenSinkAtCounter = true;
        m.userData.sinkCutout = {
            x: opts.x,
            z: z,
            w: T.W,
            d: T.D
        };
    } else if (type === 'dishwasher') {
        // Floor-standing, laundry-style centred depth (front at +D/2)
        y = 0;
        z = frontZ - T.D / 2;
        const targetH = Math.max(T.H, Math.min(T.H + 2, (colTop || T.H) - 1.2));
        if (targetH > T.H + 0.15) m.scale.y = targetH / T.H;
    } else if (type === 'fridge') {
        // Floor-standing, +Z-from-0 slabs → front at carcass front
        y = 0;
        z = frontZ - T.D;
    } else if (type === 'oven') {
        // Built-in oven mesh origin = bottom of appliance.
        // Under-counter (cell reaches carcass top): hang just under the worktop.
        // Tall oven-tower niche (middle/upper cell): sit on that cell's floor (eye level).
        const cellBot = opts.bottomY || 0;
        const cellTop = cellBot + (opts.cellH || 0);
        const underCounter = opts.colTopY != null && cellTop >= (opts.colTopY - 2);
        if (underCounter) {
            y = Math.max(cellBot, colTop - T.H);
        } else {
            y = cellBot;
            if ((opts.cellH || 0) > 1 && T.H > opts.cellH + 0.5) {
                m.scale.y = opts.cellH / T.H;
            }
        }
        z = frontZ - T.D / 2;
    }
    m.position.set(opts.x, y, z);
    parent.add(m);
}

/** True if a kitchen column has a sink appliance in any compartment. */
window._kitchenColHasSink = function(col) {
    if (!col || !Array.isArray(col.compartments)) return false;
    return col.compartments.some(function(comp) {
        return comp && Array.isArray(comp.appliances) && comp.appliances.indexOf('sink') >= 0;
    });
};

/**
 * Worktop board with rectangular sink cutouts (ExtrudeGeometry).
 * cutouts: [{ x, z, w, d }] in panel-local coords (origin = panel center, z forward +).
 */
window._createKitchenWorktopWithCutouts = function(panelW, panelT, panelD, mat, cutouts, edgeMat) {
    const hw = panelW / 2;
    const hd = panelD / 2;
    const shape = new THREE.Shape();
    shape.moveTo(-hw, -hd);
    shape.lineTo(hw, -hd);
    shape.lineTo(hw, hd);
    shape.lineTo(-hw, hd);
    shape.lineTo(-hw, -hd);

    (cutouts || []).forEach(function(c) {
        if (!c || !(c.w > 1) || !(c.d > 1)) return;
        const hole = new THREE.Path();
        // Shape Y maps to world -Z after rotateX(-90°), so use y = -z for cutout centers
        const x0 = c.x - c.w / 2;
        const y0 = (-c.z) - c.d / 2;
        const x1 = Math.max(-hw + 0.5, Math.min(hw - 0.5, x0));
        const x2 = Math.max(-hw + 0.5, Math.min(hw - 0.5, x0 + c.w));
        const y1 = Math.max(-hd + 0.5, Math.min(hd - 0.5, y0));
        const y2 = Math.max(-hd + 0.5, Math.min(hd - 0.5, y0 + c.d));
        if (x2 - x1 < 2 || y2 - y1 < 2) return;
        hole.moveTo(x1, y1);
        hole.lineTo(x2, y1);
        hole.lineTo(x2, y2);
        hole.lineTo(x1, y2);
        hole.lineTo(x1, y1);
        shape.holes.push(hole);
    });

    const geo = new THREE.ExtrudeGeometry(shape, {
        depth: panelT,
        bevelEnabled: false,
        curveSegments: 1
    });
    // Shape is X/Z (as X/Y); extrude along +Z → rotate so thickness is +Y
    // After rotateX(-90°): bottom of slab at y=0, top at y=panelT (center at panelT/2).
    // Do NOT translate up — that lifted the worktop off the carcass and left a gap.
    geo.rotateX(-Math.PI / 2);
    geo.computeVertexNormals();

    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    if (edgeMat) {
        try {
            mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo), edgeMat));
        } catch (e) { /* ignore */ }
    }
    return mesh;
};

/** Built-in induction cooktop (glass) sitting on the worktop; cutout is cutW×cutD. */
window.KIT_COOKTOP = { W: 58, D: 51, cutW: 56, cutD: 49 };
window._buildKitchenCooktop = function(w) {
    const T = window.KIT_COOKTOP;
    const W = Math.max(30, w || T.W), D = T.D, glassT = 0.6;
    const g = new THREE.Group();
    g.name = 'kitchenCooktop';
    const glass = new THREE.Mesh(
        new THREE.BoxGeometry(W, glassT, D),
        new THREE.MeshStandardMaterial({ color: 0x0b0c0e, roughness: 0.12, metalness: 0.35 })
    );
    glass.position.y = glassT / 2;
    g.add(glass);
    const ringMat = new THREE.MeshBasicMaterial({ color: 0x5b6168 });
    const rings = [[-W / 4, -D / 4, 9], [W / 4, -D / 4, 7.5], [-W / 4, D / 4, 7.5], [W / 4, D / 4, 9]];
    rings.forEach(function(r) {
        const ring = new THREE.Mesh(new THREE.RingGeometry(r[2] - 0.35, r[2], 40), ringMat);
        ring.rotation.x = -Math.PI / 2;
        ring.position.set(r[0], glassT + 0.02, r[1]);
        g.add(ring);
    });
    const panel = new THREE.Mesh(new THREE.PlaneGeometry(W * 0.4, 2.2), new THREE.MeshBasicMaterial({ color: 0x2a2e33 }));
    panel.rotation.x = -Math.PI / 2;
    panel.position.set(0, glassT + 0.02, D / 2 - 2.4);
    g.add(panel);
    g.userData.isKitchenAppliance = true;
    g.userData.applianceType = 'cooktop';
    return g;
};

window._kitchenApplianceProtrudes = kitchenApplianceProtrudes;
window.addKitchenAppliancesToCell = addKitchenAppliancesToCell;
})();
