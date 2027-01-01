// ==========================================
// 2. הגדרת סצנה (Three.js) ומנוע הרינדור
// ==========================================
const container = document.getElementById('canvas-container');
const dimLayer = document.getElementById('dimensions-layer');
const buttonsLayer = document.getElementById('buttons-layer');
const dragLayer = document.getElementById('drag-handles-layer');

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xeceff1);

const camera = new THREE.PerspectiveCamera(45, container.clientWidth / container.clientHeight, 1, 20000);
// Viewer + mobile Safari: high DPR + preserveDrawingBuffer + shadows often OOM-crash a few seconds in.
const _isViewerPage = /\/viewer\.html/i.test(location.pathname || '') || /\bviewer\.html\b/i.test(location.href || '');
const _ua = navigator.userAgent || '';
const _isIOS = /iPad|iPhone|iPod/.test(_ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const _isIPhone = /iPhone/.test(_ua);
const _isCoarsePointer = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
const _isMobileGPU = _isIOS || _isCoarsePointer || /Android/i.test(_ua);
window._isViewerPage = _isViewerPage;
window._isIOSDevice = _isIOS;
window._isIPhoneDevice = _isIPhone;
window._isMobileGPU = _isMobileGPU;
// Stability (no crash): no preserveDrawingBuffer, no shadows on mobile viewer, no poll storm.
// Quality: keep antialias + Retina-ish DPR (2×) — full 3× was a major OOM contributor on iPhone.
const renderer = new THREE.WebGLRenderer({
    antialias: true,
    // Same-frame toDataURL still works after render(); keeping this true on iOS balloons GPU memory.
    preserveDrawingBuffer: !_isViewerPage && !_isIOS,
    powerPreference: _isViewerPage ? 'default' : (_isMobileGPU ? 'low-power' : 'high-performance'),
    alpha: false
});
const _dprCap = _isViewerPage ? (_isIOS ? 2 : 1.75) : (_isMobileGPU ? 1.75 : 2);
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, _dprCap));
renderer.setSize(container.clientWidth, container.clientHeight);
renderer.shadowMap.enabled = !(_isViewerPage && _isMobileGPU);
renderer.shadowMap.type = THREE.PCFSoftShadowMap; // softer shadow edges
container.appendChild(renderer.domElement);
window.renderer = renderer;
window.camera = camera;
window.scene = scene;
try {
    renderer.domElement.addEventListener('webglcontextlost', function(ev) {
        try { ev.preventDefault(); } catch (e) { /* ignore */ }
        console.error('[WebGL] context lost');
        window._webglContextLost = true;
        if (typeof window._viewerDebugLog === 'function') {
            window._viewerDebugLog('WebGL context lost — likely GPU memory pressure');
        }
    }, false);
    renderer.domElement.addEventListener('webglcontextrestored', function() {
        window._webglContextLost = false;
        if (typeof window._viewerDebugLog === 'function') {
            window._viewerDebugLog('WebGL context restored');
        }
        if (typeof buildCabinet === 'function') {
            try { buildCabinet(); } catch (e) { /* ignore */ }
        }
    }, false);
} catch (e) { /* ignore */ }

const controls = new THREE.OrbitControls(camera, renderer.domElement);
controls.enableDamping = true; controls.maxPolarAngle = Math.PI / 2;
window.controls = controls;

// Track whether user has manually orbited (so we don't reset camera on every rebuild)
window._orbitFree = false;
controls.addEventListener('change', () => {
    if (state.viewMode === '3d') {
        window._orbitFree = true;
        const btn = document.getElementById('btn-reset-view');
        if (btn) btn.style.display = 'inline-flex';
    }
});

/** Shared materials for LED strips set into a side-wall groove (channel, diffuser, glow on the wall). */
function _ledGrooveMats() {
    if (window._ledGrooveMatsCache) return window._ledGrooveMatsCache;
    const cv = document.createElement('canvas');
    cv.width = 64; cv.height = 4;
    const g = cv.getContext('2d');
    const grad = g.createLinearGradient(0, 0, 64, 0);
    grad.addColorStop(0, 'rgba(255,205,90,0)');
    grad.addColorStop(0.5, 'rgba(255,215,120,0.6)');
    grad.addColorStop(1, 'rgba(255,205,90,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 4);
    // Warm wash the strips throw onto the back of the cell: strongest beside each strip, fading to the
    // middle and feathered at the ends of the run
    const wcv = document.createElement('canvas');
    wcv.width = 64; wcv.height = 64;
    const wg = wcv.getContext('2d');
    const across = wg.createLinearGradient(0, 0, 64, 0);
    across.addColorStop(0, 'rgba(255,196,105,0.62)');
    across.addColorStop(0.5, 'rgba(255,196,105,0.22)');
    across.addColorStop(1, 'rgba(255,196,105,0.62)');
    wg.fillStyle = across;
    wg.fillRect(0, 0, 64, 64);
    const along = wg.createLinearGradient(0, 0, 0, 64);
    along.addColorStop(0, 'rgba(0,0,0,0)');
    along.addColorStop(0.1, 'rgba(0,0,0,1)');
    along.addColorStop(0.9, 'rgba(0,0,0,1)');
    along.addColorStop(1, 'rgba(0,0,0,0)');
    wg.globalCompositeOperation = 'destination-in';
    wg.fillStyle = along;
    wg.fillRect(0, 0, 64, 64);
    window._ledGrooveMatsCache = {
        groove: new THREE.MeshBasicMaterial({ color: 0x1e1e1e }),
        lens: new THREE.MeshBasicMaterial({ color: 0xffd36b }),
        glow: new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(cv), transparent: true, depthWrite: false, side: THREE.DoubleSide }),
        wash: new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(wcv), transparent: true, depthWrite: false })
    };
    return window._ledGrooveMatsCache;
}
window._ledGrooveMats = _ledGrooveMats;

/**
 * LED-lit zones behind a glass panel, in the panel's UV space. boxes = [{x0,x1,y0,y1}] in the same
 * coordinates as the panel rect (x0/x1 null = the whole panel width). ux0/ux1 are unclamped so the
 * brightness stays anchored to the strips even when the panel covers only part of the cell.
 */
function _ledLitUV(boxes, px0, px1, py0, py1) {
    const pw = px1 - px0, ph = py1 - py0;
    if (!boxes || !boxes.length || pw <= 0 || ph <= 0) return [];
    const out = [];
    boxes.forEach(b => {
        const bx0 = b.x0 == null ? px0 : b.x0, bx1 = b.x1 == null ? px1 : b.x1;
        const y0 = Math.max(b.y0, py0), y1 = Math.min(b.y1, py1);
        if (y1 - y0 < 1 || Math.min(bx1, px1) - Math.max(bx0, px0) < 1) return;
        out.push({ ux0: (bx0 - px0) / pw, ux1: (bx1 - px0) / pw, v0: (y0 - py0) / ph, v1: (y1 - py0) / ph });
    });
    return out;
}
window._ledLitUV = _ledLitUV;

/**
 * Tint a glass panel material (שקופה / אנטי סאן) and light it where LEDs burn behind it:
 * warm glow on the glass, and anti-sun glass turns more see-through there so the lit cell reads through.
 * Optional tintKeyOverride: per-door sliding tint ('clear' | 'smoked').
 */
function _applyGlassTint(mat, wing, lit, tintKeyOverride) {
    const key = (tintKeyOverride && window.GLASS_TINTS && window.GLASS_TINTS[tintKeyOverride])
        ? tintKeyOverride
        : window._glassTintKey(wing);
    const tint = window.GLASS_TINTS && window.GLASS_TINTS[key];
    if (!tint) return mat;
    if (tint.color != null) mat.color.setHex(tint.color);
    if (tint.opacity != null) mat.opacity = tint.opacity;
    if (lit && lit.length) {
        const W = 32, H = 64;
        const glowCv = document.createElement('canvas'), alphaCv = document.createElement('canvas');
        glowCv.width = alphaCv.width = W;
        glowCv.height = alphaCv.height = H;
        const gg = glowCv.getContext('2d'), ag = alphaCv.getContext('2d');
        gg.fillStyle = '#000'; gg.fillRect(0, 0, W, H);
        ag.fillStyle = '#fff'; ag.fillRect(0, 0, W, H);
        const rv = Math.round(255 * tint.reveal);
        lit.forEach(r => {
            const x0 = Math.max(0, r.ux0) * W, x1 = Math.min(1, r.ux1) * W;
            const y = (1 - r.v1) * H, h = (r.v1 - r.v0) * H;
            const grad = gg.createLinearGradient(r.ux0 * W, 0, r.ux1 * W, 0);
            grad.addColorStop(0, '#fff');
            grad.addColorStop(0.5, '#8a8a8a');
            grad.addColorStop(1, '#fff');
            gg.fillStyle = grad;
            gg.fillRect(x0, y, x1 - x0, h);
            ag.fillStyle = `rgb(${rv},${rv},${rv})`;
            ag.fillRect(x0, y, x1 - x0, h);
        });
        mat.emissive = new THREE.Color(0xffc46b);
        mat.emissiveMap = new THREE.CanvasTexture(glowCv);
        mat.emissiveIntensity = tint.glow;
        if (tint.reveal < 1) mat.alphaMap = new THREE.CanvasTexture(alphaCv);
    }
    mat.needsUpdate = true;
    return mat;
}
window._applyGlassTint = _applyGlassTint;

const ambientLight = new THREE.AmbientLight(0xffffff, 0.95);
scene.add(ambientLight);
const dirLight = new THREE.DirectionalLight(0xffffff, 0.20);
dirLight.position.set(120, 510, 600);
dirLight.castShadow = true;
// Expand shadow camera to cover the full room (500cm deep, 600cm wide)
dirLight.shadow.camera.left   = -400;
dirLight.shadow.camera.right  =  400;
dirLight.shadow.camera.top    =  400;
dirLight.shadow.camera.bottom = -100;
dirLight.shadow.camera.near   =   10;
dirLight.shadow.camera.far    = 1200;
dirLight.shadow.mapSize.width  = 2048;
dirLight.shadow.mapSize.height = 2048;
dirLight.shadow.bias = -0.0005;
dirLight.shadow.normalBias = 0.5;
scene.add(dirLight);
const hemiLight = new THREE.HemisphereLight(0xffffff, 0xb0b6ba, 0);
scene.add(hemiLight);
const fillLight = new THREE.DirectionalLight(0xffffff, 0);
fillLight.position.set(-300, 200, 200);
scene.add(fillLight);

// Front faces must still sum to ~1.0 so melamine colors match the catalog swatches.
window._LIGHT_PRESETS = {
    studio:    { ambient: 0.25, hemi: 0.42, key: 0.45, fill: 0.15 },
    front:     { ambient: 0.4,  hemi: 0.35, key: 0.35, fill: 0.1 },
    blueprint: { ambient: 0.6,  hemi: 0,    key: 0.2, fill: 0 }
};
// Room shown around the cabinet: recessed ceiling spots carry the light and the sky-like key/hemi lights are
// dimmed. The spot count is fixed (intensity 0 when off) so showing/hiding the room never recompiles materials.
// Fill comes in low from the front here, lifting fronts and walls without brightening the floor.
window._LIGHT_PRESETS.room = { ambient: 0.45, hemi: 0.16, key: 0.22, fill: 0.2, spot: 0.35 };
const _ROOM_SPOT_COUNT = 6;
const _roomSpots = [];
for (let i = 0; i < _ROOM_SPOT_COUNT; i++) {
    // Downlight cone: walls and tall fronts next to a spot sit outside the cone instead of burning out
    const l = new THREE.SpotLight(0xfff8f0, 0, 650, Math.PI / 3, 0.8, 2);
    scene.add(l);
    scene.add(l.target);
    _roomSpots.push(l);
}
// Sun through up to two room windows: a shadowed cone from outside the glass, so the walls frame it into a
// window-shaped patch and furniture in its path catches it. Shadow maps only refresh while a window uses them.
const _ROOM_DAYLIGHT_COUNT = 2;
const _ROOM_DAYLIGHT = 0.45;
const _roomDaylights = [];
for (let i = 0; i < _ROOM_DAYLIGHT_COUNT; i++) {
    const l = new THREE.SpotLight(0xfff4e2, 0, 0, 0.5, 0.35, 1);
    l.castShadow = true;
    l.shadow.mapSize.set(1024, 1024);
    l.shadow.camera.near = 50;
    l.shadow.camera.far = 1200;
    l.shadow.bias = -0.0008;
    l.shadow.radius = 4;
    l.shadow.autoUpdate = false;
    scene.add(l);
    scene.add(l.target);
    _roomDaylights.push(l);
}
window._roomSpotsPlaced = false;
function _roomLightingWanted() {
    return window._lightPresetName === 'studio' && window._roomSpotsPlaced &&
        !!(window._roomGroup && window._roomGroup.visible);
}
window._applyLighting = function(name) {
    window._lightPresetName = name;
    const room = _roomLightingWanted();
    window._roomLightActive = room;
    const p = room ? window._LIGHT_PRESETS.room : (window._LIGHT_PRESETS[name] || window._LIGHT_PRESETS.studio);
    ambientLight.intensity = p.ambient;
    hemiLight.intensity = p.hemi;
    dirLight.intensity = p.key;
    fillLight.intensity = p.fill;
    if (room) fillLight.position.set(0, 120, 600);
    else fillLight.position.set(-300, 200, 200);
    _roomSpots.forEach(function(l) { l.intensity = p.spot || 0; });
    _roomDaylights.forEach(function(l) { l.intensity = room && l.userData.placed ? _ROOM_DAYLIGHT : 0; });
};
/** Called every drawn frame: follows the room being shown/hidden without touching each toggle path. */
window._syncRoomLighting = function() {
    if (_roomLightingWanted() !== !!window._roomLightActive) window._applyLighting(window._lightPresetName || 'studio');
    // Room on/off nudges wood sheen (env intensity) — only when the flag flips
    const roomOn = !!window._roomVisible;
    if (window._texEnvRoomBoost !== roomOn) {
        window._texEnvRoomBoost = roomOn;
        if (typeof window._syncTexturedMatEnvIntensity === 'function') window._syncTexturedMatEnvIntensity();
    }
};
/** Spot positions in room coordinates → world (room group already placed). */
function _placeRoomSpots(rg, pts) {
    _roomSpots.forEach(function(l, i) {
        const p = pts[i];
        if (!p) { l.position.set(0, -1000, 0); l.target.position.set(0, -1100, 0); return; }
        l.position.copy(rg.localToWorld(new THREE.Vector3(p.x, p.y, p.z)));
        l.target.position.set(l.position.x, l.position.y - 100, l.position.z);
        l.target.updateMatrixWorld();
    });
    window._roomSpotsPlaced = pts.length > 0;
    window._roomLightActive = null;
}

/** Daylight sources for the room windows ({ pos, target } in room coordinates) → world. */
function _placeRoomDaylights(rg, list) {
    _roomDaylights.forEach(function(l, i) {
        const d = list[i];
        l.userData.placed = !!d;
        l.shadow.autoUpdate = !!d;
        l.shadow.needsUpdate = true;
        if (!d) { l.position.set(0, -1000, 0); l.target.position.set(0, -1100, 0); l.target.updateMatrixWorld(); return; }
        l.position.copy(rg.localToWorld(new THREE.Vector3(d.pos.x, d.pos.y, d.pos.z)));
        l.target.position.copy(rg.localToWorld(new THREE.Vector3(d.target.x, d.target.y, d.target.z)));
        l.target.updateMatrixWorld();
    });
    window._roomLightActive = null;
}
window._applyLighting('studio');

// Soft contact shadows (SSAO) in the orbit 3D views. Post-processing only — material colors and the
// front/blueprint views are untouched, and captures (print, AI) keep calling renderer.render directly.
const _AO_BASE = 'https://cdn.jsdelivr.net/npm/three@0.128.0/examples/js/';
const _AO_SCRIPTS = ['shaders/CopyShader.js', 'shaders/SSAOShader.js', 'math/SimplexNoise.js',
    'postprocessing/Pass.js', 'postprocessing/EffectComposer.js', 'postprocessing/ShaderPass.js', 'postprocessing/SSAOPass.js'];
window._aoEnabled = !(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
let _ao = null, _aoLoading = null;
const _aoSize = new THREE.Vector2();

function _aoLoad() {
    if (_aoLoading) return _aoLoading;
    _aoLoading = _AO_SCRIPTS.reduce(function(p, s) {
        return p.then(function() {
            return new Promise(function(res, rej) {
                const el = document.createElement('script');
                el.src = _AO_BASE + s;
                el.onload = res;
                el.onerror = rej;
                document.head.appendChild(el);
            });
        });
    }, Promise.resolve()).then(function() {
        const sz = renderer.getSize(_aoSize);
        const composer = new THREE.EffectComposer(renderer);
        const pass = new THREE.SSAOPass(scene, camera, sz.x, sz.y);
        // Lower minDistance self-occludes large flat surfaces seen at grazing angles (blocky streaks on walls and doors)
        pass.kernelRadius = 24;
        pass.minDistance = 0.003;
        pass.maxDistance = 0.03;
        // Glass, ghost walls, overlays and glows must not occlude what is behind them in the normal pass
        let hidden = [];
        pass.overrideVisibility = function() {
            hidden = [];
            scene.traverseVisible(function(o) {
                if (!(o.isMesh || o.isLine || o.isPoints || o.isSprite)) return;
                const m = Array.isArray(o.material) ? o.material[0] : o.material;
                if (o.isMesh && m && !m.transparent && !m.isMeshBasicMaterial) return;
                hidden.push(o);
            });
            hidden.forEach(function(o) { o.visible = false; });
        };
        pass.restoreVisibility = function() {
            hidden.forEach(function(o) { o.visible = true; });
            hidden = [];
        };
        composer.addPass(pass);
        _ao = { composer: composer, w: 0, h: 0 };
        window._requestRender(false);
    }).catch(function(e) {
        console.warn('[ao] failed to load', e);
        window._aoEnabled = false;
    });
    return _aoLoading;
}

function _aoWanted() {
    if (!window._aoEnabled || window._aoAutoOff) return false;
    const m = state.viewMode;
    return m === '3d' || (m === 'room-plan' && window._roomPlanSubview !== '2d');
}

window._renderMain = function() {
    window._inMainRender = true;
    try {
        _renderFloorReflection();
        _renderMirrorRoomReflection();
        _renderMainInner();
    } finally {
        window._inMainRender = false;
        _floorRefl.strength.value = 0;
        _clearAllMirrorRoomStrength();
    }
};

/** Offscreen captures (print, thumbnails) call renderer.render directly.
 *  Run the planar mirror pass first so mirror doors keep their reflection in those frames. */
window._renderCaptureFrame = function(ren, scn, cam, times) {
    ren = ren || renderer;
    scn = scn || scene;
    cam = cam || camera;
    const n = Math.max(1, times || 1);
    const canMirror = ren === renderer && scn === scene && cam === camera &&
        typeof _renderMirrorRoomReflection === 'function';
    try {
        if (canMirror) {
            cam.updateMatrixWorld(true);
            _renderMirrorRoomReflection();
        }
        for (let i = 0; i < n; i++) ren.render(scn, cam);
    } finally {
        if (canMirror) _clearAllMirrorRoomStrength();
    }
};

function _renderMainInner() {
    if (_aoWanted()) {
        if (_ao) {
            const sz = renderer.getSize(_aoSize);
            if (sz.x !== _ao.w || sz.y !== _ao.h) {
                _ao.composer.setSize(sz.x, sz.y);
                _ao.w = sz.x;
                _ao.h = sz.y;
            }
            // The app's 1..20000 depth range is too coarse for SSAO — flat walls band. Tighten it per frame.
            const n = camera.near, f = camera.far;
            const d = camera.position.distanceTo(controls.target);
            camera.near = Math.max(n, Math.min(10, d * 0.05));
            camera.far = Math.min(f, d * 3 + 1500);
            camera.updateProjectionMatrix();
            let ok = true;
            try {
                _ao.composer.render();
            } catch (e) {
                ok = false;
                console.warn('[ao] render failed — disabling', e);
                window._aoEnabled = false;
            } finally {
                camera.near = n;
                camera.far = f;
                camera.updateProjectionMatrix();
            }
            if (ok) return;
        }
        _aoLoad();
    }
    renderer.render(scene, camera);
}

// Render on demand: animate() in ui.js draws only while the camera moves, after a rebuild, during user
// input, and once a second as a safety net — an idle editor leaves the GPU alone. The key light never
// follows the camera, so the shadow map is redrawn only when the scene itself may have changed.
// Escape hatch: localStorage ac_rod = '0' draws every frame again
window._renderOnDemandOff = (function() { try { return localStorage.getItem('ac_rod') === '0'; } catch (e) { return false; } })();
renderer.shadowMap.autoUpdate = window._renderOnDemandOff;
renderer.shadowMap.needsUpdate = true;
window._renderUntil = 0;
window._requestRender = function(sceneChanged) {
    window._renderUntil = Math.max(window._renderUntil || 0, performance.now() + 250);
    if (sceneChanged !== false) renderer.shadowMap.needsUpdate = true;
};
(function() {
    let orbiting = false;
    controls.addEventListener('start', function() { orbiting = true; });
    controls.addEventListener('end', function() { orbiting = false; window._requestRender(false); });
    const opts = { capture: true, passive: true };
    // A held button that is not orbiting the camera is dragging something in the scene
    window.addEventListener('pointermove', function(e) { window._requestRender(!!e.buttons && !orbiting); }, opts);
    ['wheel', 'resize'].forEach(function(t) {
        window.addEventListener(t, function() { window._requestRender(false); }, opts);
    });
    ['pointerdown', 'pointerup', 'click', 'keydown', 'keyup', 'input', 'change'].forEach(function(t) {
        window.addEventListener(t, function() { window._requestRender(true); }, opts);
    });
    const lm = THREE.DefaultLoadingManager;
    const prevProgress = lm.onProgress;
    lm.onProgress = function() {
        window._requestRender(true);
        if (typeof prevProgress === 'function') return prevProgress.apply(this, arguments);
    };
})();

// Weak GPUs: when continuous rendering stays slow, drop the soft shadows first, then the shadow-map
// resolution. Frames right after a rebuild are CPU-bound and not counted.
window._aoAutoOff = false;
let _perfSamples = 0, _perfSlow = 0, _perfDone = false;
window._noteFrameTime = function(dt) {
    if (_perfDone || !(dt > 0) || dt > 0.5) return;
    if (performance.now() - (window._lastBuildAt || 0) < 150) return;
    _perfSamples++;
    if (dt > 0.045) _perfSlow++;
    if (_perfSamples < 90) return;
    const slow = _perfSlow / _perfSamples > 0.6;
    _perfSamples = 0;
    _perfSlow = 0;
    if (!slow) return;
    if (_aoWanted()) {
        window._aoAutoOff = true;
        console.info('[perf] slow frames — soft shadows and floor reflection turned off');
        return;
    }
    if (dirLight.shadow.mapSize.x > 1024) {
        dirLight.shadow.mapSize.set(1024, 1024);
        if (dirLight.shadow.map) { dirLight.shadow.map.dispose(); dirLight.shadow.map = null; }
        renderer.shadowMap.needsUpdate = true;
        console.info('[perf] slow frames — shadow map lowered to 1024');
        return;
    }
    _perfDone = true;
};

// Studio reflections (same layout as handle-halfmoon-mockup.html).
// preEncoded: for materials rendered by this linear-output renderer; raw: for the handle shader,
// which does its own tone mapping + sRGB encoding exactly like the mockup.
function _buildStudioEnvMap(preEncoded) {
    const C = hex => preEncoded ? new THREE.Color(hex).convertLinearToSRGB() : new THREE.Color(hex);
    const env = new THREE.Scene();
    env.add(new THREE.Mesh(new THREE.BoxGeometry(100, 60, 100), new THREE.MeshBasicMaterial({ color: C(0x3a4044), side: THREE.BackSide })));
    const panel = (w, h, x, y, z, hex) => {
        const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: C(hex), side: THREE.DoubleSide }));
        m.position.set(x, y, z);
        m.lookAt(0, 0, 0);
        env.add(m);
    };
    panel(40, 20, 0, 25, 30, 0xffffff);
    panel(25, 30, -45, 5, 0, 0xf2f2f2);
    panel(25, 30, 45, 5, 10, 0xdedede);
    panel(60, 8, 0, -25, 20, 0x777777);
    const pm = new THREE.PMREMGenerator(renderer);
    const tex = pm.fromScene(env, 0.04).texture;
    pm.dispose();
    return tex;
}
window._studioEnvMap = _buildStudioEnvMap(true);
window._studioEnvMapRaw = _buildStudioEnvMap(false);

// Handle materials get the mockup's pipeline (ACES, exposure 1.05, sRGB output) inside their own
// shader, so metal highlights roll off naturally without changing how melamine colors render.
const _HANDLE_TONEMAP_GLSL = `
vec3 hmRRTAndODTFit(vec3 v) {
    vec3 a = v * (v + 0.0245786) - 0.000090537;
    vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
    return a / b;
}
vec3 hmACESFilmic(vec3 color) {
    const mat3 inM = mat3(vec3(0.59719, 0.07600, 0.02840), vec3(0.35458, 0.90834, 0.13383), vec3(0.04823, 0.01566, 0.83777));
    const mat3 outM = mat3(vec3(1.60475, -0.10208, -0.00327), vec3(-0.53108, 1.10813, -0.07276), vec3(-0.07367, -0.00605, 1.07602));
    color *= 1.05 / 0.6;
    color = outM * hmRRTAndODTFit(inM * color);
    return clamp(color, 0.0, 1.0);
}
void main() {`;
function _handleShaderPipeline(shader) {
    shader.fragmentShader = shader.fragmentShader
        .replace('void main() {', _HANDLE_TONEMAP_GLSL)
        .replace('#include <tonemapping_fragment>', 'gl_FragColor.rgb = hmACESFilmic(gl_FragColor.rgb);')
        .replace('#include <encodings_fragment>', 'gl_FragColor = LinearTosRGB(gl_FragColor);');
}
window._makeMockupMetalMat = function(spec) {
    const mat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(spec.color).convertSRGBToLinear(),
        metalness: spec.metalness, roughness: spec.roughness,
        envMap: window._studioEnvMapRaw, envMapIntensity: spec.envIntensity || 1
    });
    mat.onBeforeCompile = _handleShaderPipeline;
    return mat;
};

// Shadow flags are applied once per rebuild, right before the shadow pass.
window._shadowFlagsDirty = true;
const _SHADOW_ROOM_FRUSTUM = { left: -400, right: 400, top: 400, bottom: -100, near: 10, far: 1200 };
const _shadowFitCam = new THREE.OrthographicCamera();
const _shadowFitBox = new THREE.Box3();
const _shadowFitPt = new THREE.Vector3();
let _shadowFitKey = '';

/** Without the room, fit the shadow frustum tightly around the cabinet so small parts get sharp shadows. */
function _fitShadowFrustum() {
    const sc = dirLight.shadow.camera;
    const p = dirLight.position;
    const roomShown = !!(window._roomVisible && window._roomGroup && window._roomGroup.visible);
    const key = (roomShown ? 'room' : 'cab') + '|' + p.x + ',' + p.y + ',' + p.z;
    if (key === _shadowFitKey && !window._shadowFrustumDirty) return;
    _shadowFitKey = key;
    window._shadowFrustumDirty = false;
    renderer.shadowMap.needsUpdate = true;
    let f = _SHADOW_ROOM_FRUSTUM;
    if (!roomShown) {
        _shadowFitBox.setFromObject(cabinetGroup);
        if (!_shadowFitBox.isEmpty()) {
            _shadowFitBox.expandByScalar(10);
            _shadowFitCam.position.copy(p);
            _shadowFitCam.lookAt(dirLight.target.position);
            _shadowFitCam.updateMatrixWorld();
            const inv = _shadowFitCam.matrixWorldInverse.copy(_shadowFitCam.matrixWorld).invert();
            const mn = new THREE.Vector3(Infinity, Infinity, Infinity), mx = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
            const b = _shadowFitBox;
            for (let i = 0; i < 8; i++) {
                _shadowFitPt.set(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z).applyMatrix4(inv);
                mn.min(_shadowFitPt); mx.max(_shadowFitPt);
            }
            f = { left: mn.x, right: mx.x, top: mx.y, bottom: mn.y, near: Math.max(1, -mx.z - 50), far: -mn.z + 50 };
        }
    }
    sc.left = f.left; sc.right = f.right; sc.top = f.top; sc.bottom = f.bottom;
    sc.near = f.near; sc.far = f.far;
    sc.updateProjectionMatrix();
}

const _roomBackdropDir = new THREE.Vector3();
/**
 * Hide door/window props on a wall when the camera is outside that wall.
 * Walls use FrontSide (inward) so they auto-cull from behind; openings would otherwise float.
 */
const _roomOutsideTmp = new THREE.Vector3();
const _roomOutsideN = new THREE.Vector3();
const _roomOutsideCam = new THREE.Vector3();
function _syncRoomOutsideOpenings(cam) {
    const rg = window._roomGroup;
    if (!rg || !rg.visible || !cam) return;
    rg.updateWorldMatrix(true, false);
    const lists = [window._roomWindowMeshes, window._roomDoorMeshes];
    for (let li = 0; li < lists.length; li++) {
        const arr = lists[li];
        if (!arr || !arr.length) continue;
        for (let i = 0; i < arr.length; i++) {
            const g = arr[i];
            if (!g) continue;
            const wall = g.userData && g.userData.roomWall;
            if (!wall) { g.visible = true; continue; }
            const n = _roomWallNormal(wall);
            _roomOutsideN.set(n.x, 0, n.z).transformDirection(rg.matrixWorld).normalize();
            g.getWorldPosition(_roomOutsideTmp);
            // Outside = camera is on the outward side of the inward wall normal
            _roomOutsideCam.copy(cam.position).sub(_roomOutsideTmp);
            g.visible = _roomOutsideCam.dot(_roomOutsideN) >= -2;
        }
    }
}

/**
 * Editor room backdrop: shown on screen in 3D / orbited front. Off-screen captures stay room-free
 * unless `_captureShowRoom` is set (AI הדמיה when «הצג חדר» is on).
 */
function _syncRoomBackdrop(cam) {
    const rg = window._roomGroup;
    // Reflection RTs use off-axis cameras; never let their view-dir hide the room.
    if (window._mirrorRoomPass || window._floorReflPass) {
        if (rg) rg.visible = true;
        if (typeof window._syncRoomEditorChrome === 'function') window._syncRoomEditorChrome();
        return;
    }
    // Room toggle off: keep geometry for mirrors, but never show it in the main view.
    if (rg && !window._roomVisible) {
        rg.visible = false;
        if (typeof window._syncRoomEditorChrome === 'function') window._syncRoomEditorChrome();
        return;
    }
    if (!rg || !window._roomIsBackdrop()) {
        if (typeof window._syncRoomEditorChrome === 'function') window._syncRoomEditorChrome();
        return;
    }
    let show = (!!window._inMainRender || !!window._captureShowRoom) && !state.wingEditMode;
    if (show && state.viewMode === 'front' && !window._captureShowRoom) {
        cam.getWorldDirection(_roomBackdropDir);
        show = _roomBackdropDir.z > -0.97;
    }
    rg.visible = show;
    if (show) _syncRoomOutsideOpenings(cam);
    if (typeof window._syncRoomEditorChrome === 'function') window._syncRoomEditorChrome();
}

scene.onBeforeRender = function(r, s, cam) {
    _syncRoomBackdrop(cam);
    // Mirror pass must keep walls/openings that the main camera culled (FrontSide / outside).
    if (window._mirrorRoomPass || window._floorReflPass) return;
    // Also when room is the subject (תצוגת חדר / presentation), not only backdrop mode
    if (window._roomGroup && window._roomGroup.visible && !window._roomIsBackdrop()) {
        _syncRoomOutsideOpenings(cam);
    }
    // Captures may toggle doors or views without a rebuild — always give them a fresh shadow map
    if (!window._inMainRender) renderer.shadowMap.needsUpdate = true;
    if (window._shadowFlagsDirty) {
        window._shadowFlagsDirty = false;
        window._shadowFrustumDirty = true;
        renderer.shadowMap.needsUpdate = true;
        cabinetGroup.traverse(o => {
            if (!o.isMesh || !o.material || Array.isArray(o.material)) return;
            const m = o.material;
            if (!m.transparent && !m.isMeshBasicMaterial && !o.receiveShadow) o.receiveShadow = true;
        });
    }
    _fitShadowFrustum();
};

// Satin floor: the scene mirrored in the floor plane at half resolution, blurred through its mipmaps by
// the floor's gloss map. Only main renders get it — captures see the floor without the reflection.
const _floorRefl = {
    rt: null,
    cam: new THREE.PerspectiveCamera(),
    map: { value: null },
    mtx: { value: new THREE.Matrix4() },
    strength: { value: 0 }
};
window._floorReflectStrength = 2.2;
window._floorReflectOff = (function() { try { return localStorage.getItem('ac_floorrefl') === '0'; } catch (e) { return false; } })();
const _frPos = new THREE.Vector3(), _frTarget = new THREE.Vector3(), _frUp = new THREE.Vector3();
const _frRot = new THREE.Matrix4(), _frSize = new THREE.Vector2();
const _frBias = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);

window._floorReflectMaterial = function(mat) {
    mat.onBeforeCompile = function(sh) {
        sh.uniforms.floorReflMap = _floorRefl.map;
        sh.uniforms.floorReflMtx = _floorRefl.mtx;
        sh.uniforms.floorReflStrength = _floorRefl.strength;
        sh.vertexShader = 'uniform mat4 floorReflMtx;\nvarying vec4 vFloorReflUv;\n' + sh.vertexShader.replace(
            '#include <project_vertex>',
            '#include <project_vertex>\n\tvFloorReflUv = floorReflMtx * modelMatrix * vec4( transformed, 1.0 );');
        sh.fragmentShader = 'uniform sampler2D floorReflMap;\nuniform float floorReflStrength;\nvarying vec4 vFloorReflUv;\n' + sh.fragmentShader.replace(
            '#include <tonemapping_fragment>', [
                'if ( floorReflStrength > 0.0 ) {',
                // The plank relief ripples the reflection the way a real lacquered floor does
                '\tvec2 floorReflUv = vFloorReflUv.xy / vFloorReflUv.w + ( normal.xy - geometryNormal.xy ) * 0.06;',
                '\tfloat floorRough = clamp( roughnessFactor, 0.0, 1.0 );',
                '\tvec3 floorRefl = texture2D( floorReflMap, floorReflUv, floorRough * 10.0 ).rgb;',
                '\tfloat floorFresnel = pow( 1.0 - clamp( dot( normalize( vViewPosition ), normal ), 0.0, 1.0 ), 5.0 );',
                '\tfloat floorK = floorReflStrength * mix( 0.05, 1.0, floorFresnel ) * ( 1.0 - floorRough );',
                '\tgl_FragColor.rgb = mix( gl_FragColor.rgb, floorRefl, floorK );',
                '}',
                '#include <tonemapping_fragment>'
            ].join('\n'));
    };
};

/** Offscreen room reflections must not bake the shadow map.
 *  Those passes force the room (and the hidden chair/laptop) visible, and a
 *  shadow update there would stick on the desk after the main view hides the room. */
function _renderKeepingShadowMap(draw) {
    const sm = renderer.shadowMap;
    const prevAuto = sm.autoUpdate;
    const prevNeeds = sm.needsUpdate;
    sm.autoUpdate = false;
    sm.needsUpdate = false;
    try {
        draw();
    } finally {
        sm.autoUpdate = prevAuto;
        sm.needsUpdate = prevNeeds;
    }
}

function _renderFloorReflection() {
    _floorRefl.strength.value = 0;
    const fm = window._roomFloorMesh;
    if (!fm || window._floorReflectOff || window._aoAutoOff || window._floorReflectStrength <= 0) return;
    _syncRoomBackdrop(camera);
    let root = fm;
    for (; root.parent; root = root.parent) if (!root.visible) return;
    if (root !== scene || !fm.visible) return;
    fm.updateWorldMatrix(true, false);
    const floorY = fm.matrixWorld.elements[13];
    camera.updateMatrixWorld();
    if (camera.position.y <= floorY + 1) return;

    renderer.getDrawingBufferSize(_frSize);
    const w = Math.max(1, Math.floor(_frSize.x / 2)), h = Math.max(1, Math.floor(_frSize.y / 2));
    if (!_floorRefl.rt) {
        _floorRefl.rt = new THREE.WebGLRenderTarget(w, h, {
            minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true
        });
    } else if (_floorRefl.rt.width !== w || _floorRefl.rt.height !== h) {
        _floorRefl.rt.setSize(w, h);
    }

    // Mirror the camera's position, aim point and up vector across the floor plane
    const rc = _floorRefl.cam;
    _frRot.extractRotation(camera.matrixWorld);
    _frTarget.set(0, 0, -1).applyMatrix4(_frRot).add(camera.position);
    _frUp.set(0, 1, 0).applyMatrix4(_frRot);
    _frPos.copy(camera.position);
    _frPos.y = 2 * floorY - _frPos.y;
    _frTarget.y = 2 * floorY - _frTarget.y;
    _frUp.y = -_frUp.y;
    rc.position.copy(_frPos);
    rc.up.copy(_frUp);
    rc.lookAt(_frTarget);
    rc.updateMatrixWorld();
    rc.projectionMatrix.copy(camera.projectionMatrix);
    rc.projectionMatrixInverse.copy(camera.projectionMatrixInverse);
    _floorRefl.mtx.value.copy(_frBias).multiply(rc.projectionMatrix).multiply(rc.matrixWorldInverse);

    // Dimension lines, labels, handles and glows are UI, not part of the room
    const hidden = [fm];
    scene.traverseVisible(function(o) {
        if (o.isLine || o.isPoints || o.isSprite) hidden.push(o);
        else if (o.isMesh && o.material && !Array.isArray(o.material) && o.material.isMeshBasicMaterial) hidden.push(o);
    });
    hidden.forEach(function(o) { o.visible = false; });
    const prevRT = renderer.getRenderTarget();
    window._floorReflPass = true;
    try {
        renderer.setRenderTarget(_floorRefl.rt);
        renderer.clear();
        _renderKeepingShadowMap(function() { renderer.render(scene, rc); });
    } finally {
        window._floorReflPass = false;
        renderer.setRenderTarget(prevRT);
        hidden.forEach(function(o) { o.visible = true; });
        // Restore editor backdrop from the real camera (floor cam may have toggled it).
        _syncRoomBackdrop(camera);
    }
    _floorRefl.map.value = _floorRefl.rt.texture;
    _floorRefl.strength.value = window._floorReflectStrength;
}

// ---- Room planar reflection for wardrobe mirror doors (HDRI fallback when room off) ----
const _mirrorRoomRefl = {
    rts: [],
    cam: new THREE.PerspectiveCamera(),
    // Legacy shared refs kept for older materials; new mats own their uniforms.
    map: { value: null },
    mtx: { value: new THREE.Matrix4() },
    strength: { value: 0 }
};
window._roomMirrorMeshes = [];
window._mirrorRoomReflectOff = false;
const _mrPos = new THREE.Vector3(), _mrTarget = new THREE.Vector3(), _mrUp = new THREE.Vector3();
const _mrN = new THREE.Vector3(), _mrP = new THREE.Vector3(), _mrTmp = new THREE.Vector3();
const _mrRot = new THREE.Matrix4();
const _mrMtxTmp = new THREE.Matrix4();
const _MAX_MIRROR_PLANES = 2;

window._registerRoomMirrorMesh = function(mesh) {
    if (!mesh || !mesh.isMesh) return;
    mesh.userData.isRoomMirror = true;
    if (!window._roomMirrorMeshes) window._roomMirrorMeshes = [];
    window._roomMirrorMeshes.push(mesh);
};

window._clearRoomMirrorMeshes = function() {
    window._roomMirrorMeshes = [];
};

function _mirrorMeshFullyVisible(m) {
    if (!m || !m.parent) return false;
    let p = m;
    while (p) {
        if (!p.visible) return false;
        p = p.parent;
    }
    return true;
}

function _clearAllMirrorRoomStrength() {
    if (_mirrorRoomRefl) _mirrorRoomRefl.strength.value = 0;
    const list = window._roomMirrorMeshes;
    if (!list) return;
    for (let i = 0; i < list.length; i++) {
        const mat = list[i] && list[i].material;
        if (mat && mat.uniforms && mat.uniforms.roomReflStrength) {
            mat.uniforms.roomReflStrength.value = 0;
        }
    }
}

function _ensureMirrorRoomRT(index, w, h) {
    if (!_mirrorRoomRefl.rts) _mirrorRoomRefl.rts = [];
    let rt = _mirrorRoomRefl.rts[index];
    if (!rt) {
        rt = new THREE.WebGLRenderTarget(w, h, {
            minFilter: THREE.LinearFilter,
            magFilter: THREE.LinearFilter,
            generateMipmaps: false
        });
        _mirrorRoomRefl.rts[index] = rt;
    } else if (rt.width !== w || rt.height !== h) {
        rt.setSize(w, h);
    }
    if (index === 0) _mirrorRoomRefl.rt = rt;
    return rt;
}

/** World-space mirror face (local +Z) facing the camera; null if unusable. */
function _mirrorFaceTowardCamera(mirror) {
    mirror.updateWorldMatrix(true, false);
    const depth = (mirror.geometry && mirror.geometry.parameters && mirror.geometry.parameters.depth != null)
        ? mirror.geometry.parameters.depth
        : 1.8;
    const P = new THREE.Vector3(0, 0, depth * 0.5);
    mirror.localToWorld(P);
    const N = new THREE.Vector3(0, 0, 1).transformDirection(mirror.matrixWorld).normalize();
    _mrTmp.copy(camera.position).sub(P);
    if (N.dot(_mrTmp) < 0) N.negate();
    if (N.dot(_mrTmp) < 0.5) return null;
    return { P: P, N: N, d: N.dot(P), interior: !!(mirror.userData && mirror.userData.interiorMirror) };
}

/** Coplanar clusters so door sheets share one RT; desk niche gets its own. */
function _collectMirrorPlanes() {
    const list = window._roomMirrorMeshes;
    if (!list || !list.length) return [];
    camera.updateMatrixWorld();
    const planes = [];
    for (let i = 0; i < list.length; i++) {
        const m = list[i];
        if (!_mirrorMeshFullyVisible(m)) continue;
        const face = _mirrorFaceTowardCamera(m);
        if (!face) continue;
        let cluster = null;
        for (let p = 0; p < planes.length; p++) {
            const pl = planes[p];
            if (pl.N.dot(face.N) > 0.98 && Math.abs(pl.d - face.d) < 3) {
                cluster = pl;
                break;
            }
        }
        if (!cluster) {
            cluster = { N: face.N.clone(), P: face.P.clone(), d: face.d, interior: face.interior, meshes: [] };
            planes.push(cluster);
        }
        cluster.meshes.push(m);
        if (face.interior) cluster.interior = true;
    }
    // Prefer door-front planes first, then interior desk niches (cap at _MAX_MIRROR_PLANES).
    planes.sort(function(a, b) { return (a.interior ? 1 : 0) - (b.interior ? 1 : 0); });
    return planes.slice(0, _MAX_MIRROR_PLANES);
}

function _ensureRoomGeometryForMirror() {
    if (!window._roomGroup) return false;
    if (window._roomGroup.children.length > 0) return true;
    // Build even when the room toggle is off — mirrors still need the scene.
    const prev = window._roomVisible;
    window._roomVisible = true;
    try {
        if (typeof _buildRoom === 'function') _buildRoom();
    } finally {
        window._roomVisible = prev;
        if (!prev) window._roomGroup.visible = false;
    }
    return window._roomGroup.children.length > 0;
}

const _mrClipPlane = new THREE.Plane();

function _renderOneMirrorPlane(plane, rt) {
    _mrN.copy(plane.N);
    _mrP.copy(plane.P);

    const rc = _mirrorRoomRefl.cam;
    function reflectDir(out, v) {
        out.copy(v).addScaledVector(_mrN, -2 * _mrN.dot(v));
    }
    function reflectPoint(out, v) {
        const d = _mrN.dot(_mrTmp.copy(v).sub(_mrP));
        out.copy(v).addScaledVector(_mrN, -2 * d);
    }
    const e = camera.matrixWorld.elements;
    const xAxis = new THREE.Vector3(e[0], e[1], e[2]);
    const yAxis = new THREE.Vector3(e[4], e[5], e[6]);
    const zAxis = new THREE.Vector3(e[8], e[9], e[10]);
    reflectDir(xAxis, xAxis); xAxis.negate();
    reflectDir(yAxis, yAxis);
    reflectDir(zAxis, zAxis);
    reflectPoint(_mrPos, camera.position);

    rc.matrixAutoUpdate = false;
    rc.matrix.makeBasis(xAxis, yAxis, zAxis);
    rc.matrix.setPosition(_mrPos);
    rc.matrixWorld.copy(rc.matrix);
    rc.matrixWorldInverse.copy(rc.matrixWorld).invert();
    rc.position.copy(_mrPos);
    rc.projectionMatrix.copy(camera.projectionMatrix);
    rc.projectionMatrixInverse.copy(camera.projectionMatrixInverse);
    _mrMtxTmp.copy(_frBias).multiply(rc.projectionMatrix).multiply(rc.matrixWorldInverse);

    const hidden = [];
    const sideRestore = [];
    const openingShown = [];
    function hideObj(o) {
        if (!o || !o.visible) return;
        o.visible = false;
        hidden.push(o);
    }
    function underRoom(o) {
        for (let p = o; p; p = p.parent) if (p === window._roomGroup) return true;
        return false;
    }
    if (typeof cabinetGroup !== 'undefined' && cabinetGroup) hideObj(cabinetGroup);
    (window._roomMirrorMeshes || []).forEach(hideObj);
    scene.traverseVisible(function(o) {
        if (underRoom(o)) {
            if (o.isLine || o.isPoints || o.isSprite) hideObj(o);
            return;
        }
        if (o.isLine || o.isPoints || o.isSprite) { hideObj(o); return; }
        if (!o.isMesh || !o.material) return;
        const mat0 = Array.isArray(o.material) ? o.material[0] : o.material;
        if (!mat0) return;
        if (mat0.isMeshBasicMaterial) hideObj(o);
        else if (o.userData && o.userData.isRoomMirror) hideObj(o);
        else if (mat0.userData && mat0.userData.isHdrMirror && mat0.userData.hdrMirrorKind !== 'glass') hideObj(o);
    });
    for (let i = 0; i < scene.children.length; i++) {
        const c = scene.children[i];
        if (!c || !c.visible || c === window._roomGroup) continue;
        if (c.isLight || c.isCamera || c === cabinetGroup) continue;
        if (c.isGroup && c.children && c.children.length && c.userData &&
            (c.userData.isSpaceCabinet || c.userData.isWingRoot || c.userData.isCabinetRoot)) {
            hideObj(c);
        }
    }

    const rgMtx = window._roomGroup.matrixWorld;
    window._roomGroup.traverse(function(o) {
        if (!o.isMesh) return;
        const wallId = o.userData && o.userData.roomWall;
        if (!wallId) return;
        const ln = _roomWallNormal(wallId);
        _mrTmp.set(ln.x, 0, ln.z).transformDirection(rgMtx).normalize();
        if (_mrTmp.dot(_mrN) > 0.5) hideObj(o);
    });

    [window._roomDoorMeshes, window._roomWindowMeshes].forEach(function(arr) {
        if (!arr) return;
        for (let i = 0; i < arr.length; i++) {
            const g = arr[i];
            if (!g || g.visible) continue;
            g.visible = true;
            openingShown.push(g);
        }
    });

    window._roomGroup.traverse(function(o) {
        if (!o.isMesh || !o.visible || !o.material) return;
        if (o.userData && o.userData.roomWall) {
            const mats = Array.isArray(o.material) ? o.material : [o.material];
            for (let mi = 0; mi < mats.length; mi++) {
                const mat = mats[mi];
                if (!mat || mat.side !== THREE.FrontSide) continue;
                sideRestore.push({ mat: mat, side: mat.side });
                mat.side = THREE.DoubleSide;
            }
        }
    });
    window._roomGroup.visible = true;

    _mrClipPlane.setFromNormalAndCoplanarPoint(_mrN, _mrP);
    const prevRT = renderer.getRenderTarget();
    const prevClip = renderer.clippingPlanes;
    const prevLocalClip = renderer.localClippingEnabled;
    window._mirrorRoomPass = true;
    try {
        renderer.clippingPlanes = [_mrClipPlane];
        renderer.localClippingEnabled = true;
        renderer.setRenderTarget(rt);
        renderer.clear();
        _renderKeepingShadowMap(function() { renderer.render(scene, rc); });
    } finally {
        window._mirrorRoomPass = false;
        renderer.clippingPlanes = prevClip;
        renderer.localClippingEnabled = prevLocalClip;
        renderer.setRenderTarget(prevRT);
        hidden.forEach(function(o) { o.visible = true; });
        sideRestore.forEach(function(e) { e.mat.side = e.side; });
        openingShown.forEach(function(o) { o.visible = false; });
    }
    return _mrMtxTmp;
}

function _renderMirrorRoomReflection() {
    _clearAllMirrorRoomStrength();
    if (window._mirrorRoomReflectOff || window._aoAutoOff) return;
    if (!window._roomGroup) return;
    if (!_ensureRoomGeometryForMirror()) return;
    const planes = _collectMirrorPlanes();
    if (!planes.length) return;

    const roomWasVisible = window._roomGroup.visible;
    window._roomGroup.visible = true;
    _syncRoomBackdrop(camera);
    window._roomGroup.visible = true;

    renderer.getDrawingBufferSize(_frSize);
    const div = window._isIPhoneDevice ? 4 : 2;
    const w = Math.max(1, Math.floor(_frSize.x / div));
    const h = Math.max(1, Math.floor(_frSize.y / div));

    try {
        for (let pi = 0; pi < planes.length; pi++) {
            const plane = planes[pi];
            const rt = _ensureMirrorRoomRT(pi, w, h);
            const mtx = _renderOneMirrorPlane(plane, rt);
            for (let mi = 0; mi < plane.meshes.length; mi++) {
                const mesh = plane.meshes[mi];
                const mat = mesh.material;
                if (!mat || !mat.uniforms) continue;
                if (mat.uniforms.roomReflMap) mat.uniforms.roomReflMap.value = rt.texture;
                if (mat.uniforms.roomReflMtx) mat.uniforms.roomReflMtx.value.copy(mtx);
                if (mat.uniforms.roomReflStrength) mat.uniforms.roomReflStrength.value = 1.0;
            }
            // Keep legacy shared refs pointing at the door-front (first) plane.
            if (pi === 0) {
                _mirrorRoomRefl.map.value = rt.texture;
                _mirrorRoomRefl.mtx.value.copy(mtx);
                _mirrorRoomRefl.strength.value = 1.0;
            }
        }
    } finally {
        if (!window._roomVisible && window._roomGroup) window._roomGroup.visible = false;
        else {
            window._roomGroup.visible = roomWasVisible;
            _syncRoomBackdrop(camera);
        }
    }
}

// ---- HDR Environment Map (mirrors / glass / metal reflections) ----
// Stored in window._hdrEnvMap; assigned explicitly to profileMat in buildSlidingDoorCabinet.
window._hdrEnvMap = null;
window._hdrRawTexture = null;   // raw equirectangular texture kept alive for rotation
window._hdrPmremGen = null;
window._hdrSource = 'images/hdri-new-room.jpg';
window._hdrRotation = 0.22;    // horizontal position vs mirror (0..1 wraps)
window._hdrOffsetV = 0.01;     // vertical position vs mirror (-0.45..0.45)
window._hdrScale = 0.29;       // 1 = native; lower = wider
window._hdrIsRadiance = false; // true when source is .hdr (linear), false for sRGB jpg
window._hdrExposure = 1.11;
window._hdrCompress = 0.25;    // 0 = no highlight crush, 1 = strong Reinhard
window._hdrGamma = 0.94;       // PMREM bake midtone curve
window._hdrMirrorRoughness = 0.0;
window._hdrIntensity = {
    profile: 1.1,
    mirror: 1.16,
    glass: 0.56
};
window._HDR_SETTINGS_KEY = 'anycloset_hdr_settings';
window._HDR_SETTINGS_POST = 'http://127.0.0.1:8766/';

/** Profiles / wood: baked equirect or PMREM. Mirrors use _createHdrMirrorMaterial (raw sample). */
window._hdrReflectionMap = function() {
    return window._hdrEnvMapSharp || window._hdrEnvMap || window._hdrRawTexture || null;
};

/**
 * Sharp mirror/glass: sample the RAW HDR equirect by reflection ray.
 * No PMREM / no Uint8 bake — that path crushed colors and softened detail.
 */
window._createHdrMirrorMaterial = function(opts) {
    opts = opts || {};
    const map = window._hdrRawTexture || window._hdrEnvMapSharp || window._hdrEnvMap || null;
    const intensity = (opts.intensity != null)
        ? opts.intensity
        : ((window._hdrIntensity && window._hdrIntensity.mirror != null) ? window._hdrIntensity.mirror : 1.16);
    const tint = (opts.tint != null) ? opts.tint : new THREE.Color(0xffffff);
    const opacity = (opts.opacity != null) ? opts.opacity : 1.0;
    const transparent = !!opts.transparent || opacity < 0.999;

    const kind = opts.kind || 'mirror';
    const useRoomRefl = (kind !== 'glass');
    // Mirrors (door + desk): planar room reflection only — never the HDRI photo. Glass keeps equirect.
    const mirrorOnly = useRoomRefl;

    if (!map && !mirrorOnly) {
        return new THREE.MeshStandardMaterial({
            color: tint, metalness: 1, roughness: 0,
            envMapIntensity: intensity, transparent: transparent, opacity: opacity,
            side: opts.side != null ? opts.side : THREE.FrontSide,
            depthWrite: opacity >= 0.999
        });
    }

    if (map) {
        if (map.wrapS !== THREE.RepeatWrapping) map.wrapS = THREE.RepeatWrapping;
        if (map.wrapT !== THREE.ClampToEdgeWrapping) map.wrapT = THREE.ClampToEdgeWrapping;
        map.minFilter = THREE.LinearFilter;
        map.magFilter = THREE.LinearFilter;
        map.generateMipmaps = false;
    }
    const mat = new THREE.ShaderMaterial({
        uniforms: {
            envMap: { value: map },
            intensity: { value: intensity },
            exposure: { value: (window._hdrExposure != null) ? window._hdrExposure : 1.11 },
            offsetU: { value: window._hdrRotation || 0 },
            offsetV: { value: (window._hdrOffsetV != null) ? window._hdrOffsetV : 0 },
            scale: { value: (window._hdrScale != null && window._hdrScale > 0) ? window._hdrScale : 1 },
            compress: { value: (window._hdrCompress != null) ? window._hdrCompress : 0.2 },
            tint: { value: tint.clone ? tint.clone() : new THREE.Color(tint) },
            opacity: { value: opacity },
            // Per-material room refl — door front and desk niche are different planes.
            roomReflMap: { value: null },
            roomReflMtx: { value: new THREE.Matrix4() },
            roomReflStrength: { value: 0 },
            useRoomRefl: { value: useRoomRefl ? 1.0 : 0.0 },
            noHdri: { value: mirrorOnly ? 1.0 : 0.0 }
        },
        vertexShader: [
            'uniform mat4 roomReflMtx;',
            'varying vec3 vWorldPos;',
            'varying vec3 vNormalW;',
            'varying vec4 vRoomReflUv;',
            'void main(){',
            '  vec4 wp = modelMatrix * vec4(position, 1.0);',
            '  vWorldPos = wp.xyz;',
            '  vNormalW = normalize(mat3(modelMatrix) * normal);',
            '  vRoomReflUv = roomReflMtx * wp;',
            '  gl_Position = projectionMatrix * viewMatrix * wp;',
            '}'
        ].join('\n'),
        fragmentShader: [
            'uniform sampler2D envMap;',
            'uniform sampler2D roomReflMap;',
            'uniform float intensity, exposure, offsetU, offsetV, scale, compress, opacity;',
            'uniform float roomReflStrength, useRoomRefl, noHdri;',
            'uniform vec3 tint;',
            'varying vec3 vWorldPos;',
            'varying vec3 vNormalW;',
            'varying vec4 vRoomReflUv;',
            'const float PI = 3.14159265359;',
            'vec2 equirectUv(vec3 dir){',
            '  dir = normalize(dir);',
            '  float phi = atan(dir.z, dir.x);',
            '  float theta = asin(clamp(dir.y, -1.0, 1.0));',
            '  vec2 uv = vec2(phi / (2.0 * PI) + 0.5, theta / PI + 0.5);',
            '  float sc = max(scale, 0.05);',
            '  vec2 c = (uv - 0.5) / sc + 0.5;',
            '  return vec2(fract(c.x + offsetU), clamp(c.y + offsetV, 0.0, 1.0));',
            '}',
            'vec3 hdriSample(){',
            '  vec3 n = normalize(vNormalW);',
            '  vec3 v = normalize(cameraPosition - vWorldPos);',
            '  vec3 r = reflect(-v, n);',
            '  vec3 c = texture2D(envMap, equirectUv(r)).rgb * exposure;',
            '  float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));',
            '  float k = max(compress, 0.0);',
            '  float mapped = lum * (1.0 + lum * 0.08 * k) / (1.0 + lum * k);',
            '  c *= (lum > 1e-5) ? (mapped / lum) : 1.0;',
            '  return c * tint * intensity;',
            '}',
            'void main(){',
            '  vec3 col;',
            '  bool usedRoom = false;',
            '  if (useRoomRefl > 0.5 && roomReflStrength > 0.0 && vRoomReflUv.w > 1e-4) {',
            '    vec2 ruv = vRoomReflUv.xy / vRoomReflUv.w;',
            '    if (ruv.x >= 0.0 && ruv.x <= 1.0 && ruv.y >= 0.0 && ruv.y <= 1.0) {',
            '      col = texture2D(roomReflMap, ruv).rgb * tint;',
            '      usedRoom = true;',
            '    }',
            '  }',
            '  if (!usedRoom) {',
            // Mirrors: soft plaster fallback — never the HDRI photo
            '    if (noHdri > 0.5) col = tint * vec3(0.92, 0.91, 0.89) * intensity;',
            '    else col = hdriSample();',
            '  }',
            '  gl_FragColor = vec4(col, opacity);',
            '}'
        ].join('\n'),
        transparent: transparent,
        depthWrite: opacity >= 0.999,
        side: opts.side != null ? opts.side : THREE.FrontSide
    });
    mat.userData.isHdrMirror = true;
    mat.userData.hdrMirrorKind = kind;
    mat.userData.usesRoomRefl = useRoomRefl;
    mat.userData.noHdri = mirrorOnly;
    return mat;
};

/** Push current HDR slider values into live mirror/glass shader materials (no rebake). */
window._syncHdrMirrorMaterials = function() {
    if (!scene) return;
    const exp = (window._hdrExposure != null) ? window._hdrExposure : 1.11;
    const rot = window._hdrRotation || 0;
    const offV = (window._hdrOffsetV != null) ? window._hdrOffsetV : 0;
    const scale = (window._hdrScale != null && window._hdrScale > 0) ? window._hdrScale : 1;
    const compress = (window._hdrCompress != null) ? window._hdrCompress : 0.25;
    const mirrorI = (window._hdrIntensity && window._hdrIntensity.mirror != null) ? window._hdrIntensity.mirror : 1.16;
    const glassI = (window._hdrIntensity && window._hdrIntensity.glass != null) ? window._hdrIntensity.glass : 0.56;
    const map = window._hdrRawTexture || window._hdrEnvMapSharp || null;

    scene.traverse(function(o) {
        if (!o.isMesh || !o.material) return;
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (let i = 0; i < mats.length; i++) {
            const m = mats[i];
            if (!m || !m.userData || !m.userData.isHdrMirror || !m.uniforms) continue;
            if (map) m.uniforms.envMap.value = map;
            m.uniforms.exposure.value = exp;
            m.uniforms.offsetU.value = rot;
            m.uniforms.offsetV.value = offV;
            m.uniforms.scale.value = scale;
            m.uniforms.compress.value = compress;
            const kind = m.userData.hdrMirrorKind || 'mirror';
            m.uniforms.intensity.value = (kind === 'glass') ? glassI : mirrorI;
            if (kind === 'mirror_dark') m.uniforms.intensity.value = mirrorI * 0.95;
        }
    });
};

/** Copy bake RT → Uint8 DataTexture for PMREM / profiles. LinearEncoding (no double sRGB). */
window._hdrRtToDataTexture = function(rt) {
    const w = rt.width, h = rt.height;
    const rt8 = new THREE.WebGLRenderTarget(w, h, {
        type: THREE.UnsignedByteType,
        format: THREE.RGBAFormat,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        generateMipmaps: false,
        depthBuffer: false,
        stencilBuffer: false
    });
    const scene2 = new THREE.Scene();
    const cam2 = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const matClamp = new THREE.ShaderMaterial({
        uniforms: { map: { value: rt.texture } },
        vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position,1.0); }',
        fragmentShader: 'uniform sampler2D map; varying vec2 vUv; void main(){ vec3 c=texture2D(map,vUv).rgb; gl_FragColor=vec4(clamp(c,0.0,1.0),1.0); }'
    });
    scene2.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), matClamp));
    renderer.setRenderTarget(rt8);
    renderer.render(scene2, cam2);
    renderer.setRenderTarget(null);
    matClamp.dispose();

    const pixels = new Uint8Array(w * h * 4);
    renderer.readRenderTargetPixels(rt8, 0, 0, w, h, pixels);
    const flipped = new Uint8Array(w * h * 4);
    const stride = w * 4;
    for (let y = 0; y < h; y++) {
        flipped.set(pixels.subarray(y * stride, (y + 1) * stride), (h - 1 - y) * stride);
    }
    rt8.dispose();

    const tex = new THREE.DataTexture(flipped, w, h, THREE.RGBAFormat, THREE.UnsignedByteType);
    tex.mapping = THREE.EquirectangularReflectionMapping;
    tex.encoding = THREE.LinearEncoding;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = false;
    tex.flipY = false;
    tex.needsUpdate = true;
    return tex;
};

window._getHdrSettings = function() {
    return {
        exposure: window._hdrExposure,
        scale: window._hdrScale,
        rotation: window._hdrRotation,
        offsetV: window._hdrOffsetV,
        compress: window._hdrCompress,
        gamma: window._hdrGamma,
        mirrorRoughness: window._hdrMirrorRoughness,
        profile: (window._hdrIntensity && window._hdrIntensity.profile != null) ? window._hdrIntensity.profile : 1.1,
        mirror: (window._hdrIntensity && window._hdrIntensity.mirror != null) ? window._hdrIntensity.mirror : 1.16,
        glass: (window._hdrIntensity && window._hdrIntensity.glass != null) ? window._hdrIntensity.glass : 0.56,
        source: window._hdrSource || 'images/hdri-new-room.jpg'
    };
};

window._applyHdrSettings = function(s, opts) {
    if (!s || typeof s !== 'object') return;
    if (s.exposure != null) window._hdrExposure = +s.exposure;
    if (s.scale != null) window._hdrScale = +s.scale;
    if (s.rotation != null) window._hdrRotation = +s.rotation;
    if (s.offsetV != null) window._hdrOffsetV = +s.offsetV;
    if (s.compress != null) window._hdrCompress = +s.compress;
    if (s.gamma != null) window._hdrGamma = +s.gamma;
    if (s.mirrorRoughness != null) window._hdrMirrorRoughness = +s.mirrorRoughness;
    if (s.source) window._hdrSource = String(s.source);
    if (!window._hdrIntensity) window._hdrIntensity = {};
    if (s.profile != null) window._hdrIntensity.profile = +s.profile;
    if (s.mirror != null) window._hdrIntensity.mirror = +s.mirror;
    if (s.glass != null) window._hdrIntensity.glass = +s.glass;
    if (!(opts && opts.skipRebuild) && typeof window._rebuildHdrEnvMap === 'function') {
        window._rebuildHdrEnvMap();
    }
    if (typeof window._syncHdrPanelUI === 'function') window._syncHdrPanelUI();
};

window._loadHdrSettingsFromStorage = function() {
    try {
        const raw = localStorage.getItem(window._HDR_SETTINGS_KEY);
        if (!raw) return false;
        const s = JSON.parse(raw);
        window._applyHdrSettings(s, { skipRebuild: true });
        return true;
    } catch (e) { return false; }
};

window._scheduleHdrRebuild = function() {
    if (window._hdrRebuildTimer) clearTimeout(window._hdrRebuildTimer);
    window._hdrRebuildTimer = setTimeout(function() {
        window._hdrRebuildTimer = null;
        if (typeof window._rebuildHdrEnvMap === 'function') window._rebuildHdrEnvMap();
    }, 120);
};

window._saveHdrSettings = async function() {
    const settings = window._getHdrSettings();
    settings._savedAt = new Date().toISOString();
    try { localStorage.setItem(window._HDR_SETTINGS_KEY, JSON.stringify(settings)); } catch (e) { /* ignore */ }

    let posted = false;
    try {
        const res = await fetch(window._HDR_SETTINGS_POST, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(settings)
        });
        posted = !!(res && res.ok);
    } catch (e) { posted = false; }

    try {
        const blob = new Blob([JSON.stringify(settings, null, 2)], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'hdr-settings.json';
        document.body.appendChild(a);
        a.click();
        setTimeout(function() { URL.revokeObjectURL(a.href); a.remove(); }, 500);
    } catch (e) { /* ignore */ }

    return { ok: true, posted: posted, settings: settings };
};

// Rotate + scale equirectangular HDR via an offscreen render
// offsetU: 0..1 horizontal; offsetV: vertical pan; scale: >1 zoom in, <1 zoom out
window._rotateEquirect = function(srcTex, offsetU, scale, exposure, offsetV) {
    const sc = (scale && scale > 0) ? scale : 1.0;
    const exp = (exposure != null && exposure > 0) ? exposure : 1.0;
    const offV = (offsetV != null && isFinite(offsetV)) ? offsetV : 0.0;
    const compress = (window._hdrCompress != null) ? window._hdrCompress : 0.55;
    const gamma = (window._hdrGamma != null && window._hdrGamma > 0) ? window._hdrGamma : 0.92;
    const img = srcTex.image;
    let w = (img && img.width)  ? img.width  : 2048;
    let h = (img && img.height) ? img.height : 1024;
    // Full 4K on desktop/Android/iPad; iPhone only uses a lighter bake to avoid OOM
    const iphoneLite = !!(window._isIPhoneDevice);
    const maxW = iphoneLite ? 1536 : 4096;
    if (w > maxW) {
        h = Math.max(1, Math.round(h * (maxW / w)));
        w = maxW;
    }
    // HalfFloat render targets + mipmaps often sample black on WebGL — keep Linear only
    const rt = new THREE.WebGLRenderTarget(w, h, {
        type: THREE.HalfFloatType,
        format: THREE.RGBAFormat,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        generateMipmaps: false,
        depthBuffer: false,
        stencilBuffer: false
    });
    const scene2 = new THREE.Scene();
    const cam2 = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const geo2 = new THREE.PlaneGeometry(2, 2);
    const prevWrapS = srcTex.wrapS;
    const prevWrapT = srcTex.wrapT;
    const prevMin = srcTex.minFilter;
    const prevMag = srcTex.magFilter;
    // Do NOT set needsUpdate on RGBE DataTexture — forces a broken texImage2D re-upload in WebGL2
    srcTex.wrapS = THREE.RepeatWrapping;
    srcTex.wrapT = THREE.ClampToEdgeWrapping;
    srcTex.minFilter = THREE.LinearFilter;
    srcTex.magFilter = THREE.LinearFilter;
    const mat2 = new THREE.ShaderMaterial({
        uniforms: {
            map: { value: srcTex },
            offsetU: { value: offsetU || 0 },
            offsetV: { value: offV },
            scale: { value: sc },
            exposure: { value: exp },
            compress: { value: compress },
            gamma: { value: gamma }
        },
        vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position,1.0); }`,
        fragmentShader: `uniform sampler2D map; uniform float offsetU; uniform float offsetV; uniform float scale; uniform float exposure; uniform float compress; uniform float gamma; varying vec2 vUv;
            void main(){
                vec2 centered = (vUv - 0.5) / scale + 0.5;
                vec2 uv = vec2(fract(centered.x + offsetU), clamp(centered.y + offsetV, 0.0, 1.0));
                vec3 c = texture2D(map, uv).rgb * exposure;
                // Luminance Reinhard — preserve hue (old peak-based crush shifted colors)
                float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
                float k = max(compress, 0.0);
                float mapped = lum * (1.0 + lum * 0.08 * k) / (1.0 + lum * k);
                c *= (lum > 1e-5) ? (mapped / lum) : 1.0;
                if (abs(gamma - 1.0) > 0.001) c = pow(max(c, vec3(0.0)), vec3(gamma));
                gl_FragColor = vec4(c, 1.0);
            }`
    });
    scene2.add(new THREE.Mesh(geo2, mat2));
    renderer.setRenderTarget(rt);
    renderer.render(scene2, cam2);
    renderer.setRenderTarget(null);
    srcTex.wrapS = prevWrapS;
    srcTex.wrapT = prevWrapT;
    srcTex.minFilter = prevMin;
    srcTex.magFilter = prevMag;
    mat2.dispose(); geo2.dispose();
    rt.texture.minFilter = THREE.LinearFilter;
    rt.texture.magFilter = THREE.LinearFilter;
    rt.texture.generateMipmaps = false;
    // Never set needsUpdate on RT textures — Three will try texImage2D and fail (black mirrors)
    // Keep the RT alive — GC of the RenderTarget would dispose the texture and black out mirrors
    if (window._hdrBakeRT && window._hdrBakeRT !== rt && window._hdrBakeRT.dispose) {
        try { window._hdrBakeRT.dispose(); } catch (e) { /* ignore */ }
    }
    window._hdrBakeRT = rt;
    return rt.texture;
};

// Re-generate env maps:
//   _hdrEnvMapSharp = sharp Float DataTexture equirect for mirrors (old look, not soft PMREM)
//   _hdrEnvMap      = PMREM for wood/floor sheen only
window._rebuildHdrEnvMap = function() {
    if (!window._hdrRawTexture || !window._hdrPmremGen) return;
    const rotOffset = window._hdrRotation || 0;
    const offsetV = (window._hdrOffsetV != null) ? window._hdrOffsetV : 0;
    const scale = (window._hdrScale != null && window._hdrScale > 0) ? window._hdrScale : 1.0;
    const exposure = window._hdrIsRadiance
        ? ((window._hdrExposure != null && window._hdrExposure > 0) ? window._hdrExposure : 1.0)
        : 1.0;

    if (window._hdrEnvMap && window._hdrEnvMap !== window._hdrEnvMapSharp && window._hdrEnvMap.dispose) {
        try { window._hdrEnvMap.dispose(); } catch (e) { /* ignore */ }
    }
    if (window._hdrEnvMapSharp && window._hdrEnvMapSharp.dispose) {
        try { window._hdrEnvMapSharp.dispose(); } catch (e) { /* ignore */ }
    }
    window._hdrEnvMapSharp = null;
    window._hdrEnvMap = null;

    // Bake settings into an RT, then copy to a real DataTexture (sharp + safe for r128 cube convert)
    window._rotateEquirect(window._hdrRawTexture, rotOffset, scale, exposure, offsetV);
    const bakeRT = window._hdrBakeRT;
    let sharp = null;
    try {
        sharp = window._hdrRtToDataTexture(bakeRT);
    } catch (e) {
        console.warn('[HDR] RT→DataTexture failed, falling back to raw HDR', e);
        sharp = window._hdrRawTexture;
        sharp.mapping = THREE.EquirectangularReflectionMapping;
    }
    window._hdrEnvMapSharp = sharp;

    try {
        const envMap = window._hdrPmremGen.fromEquirectangular(sharp).texture;
        window._hdrEnvMap = envMap;
    } catch (e) {
        console.warn('[HDR] PMREM failed', e);
        window._hdrEnvMap = sharp;
    }

    if (typeof window._syncHdrMirrorMaterials === 'function') window._syncHdrMirrorMaterials();
    if (typeof window._polishAllTexturedMaterials === 'function') window._polishAllTexturedMaterials();
    if (typeof buildCabinet === 'function') buildCabinet();
};

(function _loadHDREnv() {
    window._loadHdrSettingsFromStorage();
    const pmremGen = new THREE.PMREMGenerator(renderer);
    pmremGen.compileEquirectangularShader();
    window._hdrPmremGen = pmremGen;
    const srcPath = window._hdrSource || 'images/hdri-new-room.jpg';
    const hdrUrl = srcPath + '?v=20261207newroom1';
    const isRadianceFile = /\.hdr(\?|$)/i.test(srcPath);
    const onReady = function(hdrTexture, isRadiance) {
        window._hdrIsRadiance = !!isRadiance;
        window._hdrRawTexture = hdrTexture;
        fetch('hdr-settings.json?v=' + Date.now()).then(function(r) {
            return r.ok ? r.json() : null;
        }).then(function(s) {
            if (s && typeof s === 'object' && s.exposure != null) {
                window._applyHdrSettings(s, { skipRebuild: true });
                try { localStorage.setItem(window._HDR_SETTINGS_KEY, JSON.stringify(window._getHdrSettings())); } catch (e) { /* ignore */ }
            }
            window._rebuildHdrEnvMap();
            if (typeof window._syncHdrPanelUI === 'function') window._syncHdrPanelUI();
        }).catch(function() {
            window._rebuildHdrEnvMap();
            if (typeof window._syncHdrPanelUI === 'function') window._syncHdrPanelUI();
        });
    };
    const loadJpg = function(url) {
        new THREE.TextureLoader().load(url, function(tex) {
            tex.mapping = THREE.EquirectangularReflectionMapping;
            tex.encoding = THREE.sRGBEncoding;
            onReady(tex, false);
        }, undefined, function(err) {
            console.warn('[HDR] JPG load failed, falling back to hdri.jpg', err);
            new THREE.TextureLoader().load('images/hdri.jpg', function(tex) {
                tex.mapping = THREE.EquirectangularReflectionMapping;
                tex.encoding = THREE.sRGBEncoding;
                onReady(tex, false);
            });
        });
    };
    if (isRadianceFile && typeof THREE.RGBELoader === 'function') {
        const loader = new THREE.RGBELoader();
        if (THREE.HalfFloatType && loader.setDataType) loader.setDataType(THREE.HalfFloatType);
        loader.load(hdrUrl, function(hdrTexture) {
            hdrTexture.mapping = THREE.EquirectangularReflectionMapping;
            onReady(hdrTexture, true);
        }, undefined, function(err) {
            console.warn('[HDR] RGBE load failed, falling back to JPG', err);
            loadJpg('images/hdri-new-room.jpg?v=20261207newroom1');
        });
    } else {
        loadJpg(hdrUrl);
    }
})();

/** Floating HDRI tweak panel — sit to the right of the accessibility FAB (left:16px) */
(function _installHdrPanel() {
    function el(tag, attrs, html) {
        const n = document.createElement(tag);
        if (attrs) Object.keys(attrs).forEach(function(k) { n.setAttribute(k, attrs[k]); });
        if (html != null) n.innerHTML = html;
        return n;
    }
    function mount() {
        if (document.getElementById('hdr-tune-panel')) return;
        // Accessibility FAB is ~56px at left:16px — place HDRI just to its right
        const style = el('style', { id: 'hdr-tune-style' }, [
            '#hdr-tune-toggle{position:fixed;bottom:18px;left:84px;z-index:99991;border:0;border-radius:999px;',
            'padding:10px 14px;background:#1f2937;color:#fff;font:600 13px/1.2 Heebo,Arial,sans-serif;',
            'box-shadow:0 8px 24px rgba(0,0,0,.25);cursor:pointer;}',
            '#hdr-tune-panel{position:fixed;bottom:64px;left:84px;z-index:99991;width:300px;max-height:min(72vh,560px);',
            'overflow:auto;background:rgba(17,24,39,.94);color:#f3f4f6;border-radius:14px;padding:14px 14px 12px;',
            'box-shadow:0 16px 40px rgba(0,0,0,.35);font:13px/1.35 Heebo,Arial,sans-serif;display:none;direction:rtl;}',
            '#hdr-tune-panel.open{display:block;}',
            '#hdr-tune-panel h3{margin:0 0 10px;font-size:14px;font-weight:700;}',
            '#hdr-tune-panel .hdr-row{margin:0 0 10px;}',
            '#hdr-tune-panel label{display:flex;justify-content:space-between;gap:8px;margin-bottom:4px;color:#d1d5db;}',
            '#hdr-tune-panel label b{color:#fff;font-variant-numeric:tabular-nums;}',
            '#hdr-tune-panel input[type=range]{width:100%;accent-color:#38bdf8;}',
            '#hdr-tune-panel .hdr-actions{display:flex;gap:8px;margin-top:12px;}',
            '#hdr-tune-panel .hdr-actions button{flex:1;border:0;border-radius:10px;padding:10px 8px;cursor:pointer;',
            'font:700 13px Heebo,Arial,sans-serif;}',
            '#hdr-tune-save{background:#0ea5e9;color:#fff;}',
            '#hdr-tune-reset{background:#374151;color:#fff;}',
            '#hdr-tune-status{margin-top:8px;min-height:1.2em;color:#93c5fd;font-size:12px;}',
            '@media(max-width:480px){#hdr-tune-toggle,#hdr-tune-panel{left:72px;}}'
        ].join(''));
        document.head.appendChild(style);

        const btn = el('button', { id: 'hdr-tune-toggle', type: 'button', title: 'כוונון HDRI' }, 'HDRI');
        const panel = el('div', { id: 'hdr-tune-panel' });
        panel.innerHTML = [
            '<h3>כוונון השתקפות HDRI</h3>',
            row('exposure', 'חשיפה', 0.2, 3, 0.01),
            row('scale', 'זום (קטן=רחוק יותר)', 0.2, 1.5, 0.01),
            row('rotation', 'מיקום אופקי מול המראה', 0, 1, 0.01),
            row('offsetV', 'מיקום אנכי מול המראה', -0.45, 0.45, 0.01),
            row('compress', 'דחיסת בהירויות', 0, 1, 0.01),
            row('gamma', 'גמא / אמצע', 0.6, 1.4, 0.01),
            row('mirror', 'עוצמת מראה', 0, 3, 0.01),
            row('glass', 'עוצמת זכוכית', 0, 2, 0.01),
            row('profile', 'עוצמת פרופיל', 0, 3, 0.01),
            row('mirrorRoughness', 'חספוס מראה', 0, 0.25, 0.005),
            '<div class="hdr-actions">',
            '<button type="button" id="hdr-tune-save">שמור הגדרות</button>',
            '<button type="button" id="hdr-tune-reset">איפוס</button>',
            '</div>',
            '<div id="hdr-tune-status"></div>'
        ].join('');
        document.body.appendChild(btn);
        document.body.appendChild(panel);

        btn.addEventListener('click', function() {
            panel.classList.toggle('open');
            if (panel.classList.contains('open')) window._syncHdrPanelUI();
        });

        const defaults = {
            exposure: 1.11, scale: 0.29, rotation: 0.22, offsetV: 0.01,
            compress: 0.25, gamma: 0.94,
            mirror: 1.16, glass: 0.56, profile: 1.1, mirrorRoughness: 0,
            source: 'images/hdri-new-room.jpg'
        };

        panel.querySelectorAll('input[type=range]').forEach(function(inp) {
            inp.addEventListener('input', function() {
                const key = inp.getAttribute('data-key');
                const val = parseFloat(inp.value);
                const lab = panel.querySelector('label[data-key="' + key + '"] b');
                if (lab) lab.textContent = fmt(val);
                const patch = {};
                patch[key] = val;
                window._applyHdrSettings(patch, { skipRebuild: true });
                if (typeof window._syncHdrMirrorMaterials === 'function') window._syncHdrMirrorMaterials();
                if (key === 'profile' || key === 'mirrorRoughness') {
                    if (typeof buildCabinet === 'function') {
                        if (window._hdrMatTimer) clearTimeout(window._hdrMatTimer);
                        window._hdrMatTimer = setTimeout(function() { buildCabinet(); }, 80);
                    }
                } else if (key !== 'mirror' && key !== 'glass') {
                    window._scheduleHdrRebuild();
                }
            });
        });

        panel.querySelector('#hdr-tune-reset').addEventListener('click', function() {
            window._applyHdrSettings(defaults);
            window._syncHdrPanelUI();
            setStatus('אופסו לברירת מחדל');
        });

        panel.querySelector('#hdr-tune-save').addEventListener('click', async function() {
            setStatus('שומר…');
            const res = await window._saveHdrSettings();
            if (res.posted) setStatus('נשמר ל־hdr-settings.json');
            else setStatus('נשמר מקומית + הורדה');
        });

        window._syncHdrPanelUI = function() {
            const s = window._getHdrSettings();
            Object.keys(s).forEach(function(key) {
                const inp = panel.querySelector('input[data-key="' + key + '"]');
                if (!inp) return;
                inp.value = s[key];
                const lab = panel.querySelector('label[data-key="' + key + '"] b');
                if (lab) lab.textContent = fmt(s[key]);
            });
        };
        window._syncHdrPanelUI();

        function setStatus(msg) {
            const st = document.getElementById('hdr-tune-status');
            if (st) st.textContent = msg || '';
        }
        function fmt(v) {
            const n = +v;
            if (!isFinite(n)) return String(v);
            return (Math.abs(n) >= 10) ? n.toFixed(1) : n.toFixed(2);
        }
        function row(key, label, min, max, step) {
            return '<div class="hdr-row">' +
                '<label data-key="' + key + '"><span>' + label + '</span><b>0</b></label>' +
                '<input type="range" data-key="' + key + '" min="' + min + '" max="' + max + '" step="' + step + '" value="0">' +
                '</div>';
        }
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
    else mount();
})();

// ---- Room group (floor + walls) — rebuilt in _buildRoom() on each buildCabinet call ----
window._roomGroup = new THREE.Group();
scene.add(window._roomGroup);
// Proxy so legacy floor.visible = true/false controls the room group visibility
const floor = new Proxy({}, {
    set(obj, prop, val) {
        obj[prop] = val;
        if (prop === 'visible' && window._roomGroup) window._roomGroup.visible = val;
        return true;
    }
});

// ---- Room debug ----
// Verbose logs: run window._roomDebug(true) in the console (persists via localStorage).
// Unexpected room loss while תצוגת חדר is open is always reported with console.warn.
window._DEBUG_ROOM = (function() {
    try { return localStorage.getItem('debugRoom') === '1'; } catch (e) { return false; }
})();
window._roomDebug = function(on) {
    window._DEBUG_ROOM = on !== false;
    try { localStorage.setItem('debugRoom', window._DEBUG_ROOM ? '1' : '0'); } catch (e) { /* ignore */ }
    console.log('[room] debug ' + (window._DEBUG_ROOM ? 'ON' : 'OFF'), window._roomDbgState());
};
function _roomUiActive() {
    const b = document.body;
    return !!(b && (b.classList.contains('room-plan-mode') || b.classList.contains('presentation-mode')));
}
window._roomDbgState = function() {
    const rg = window._roomGroup;
    return {
        viewMode: state.viewMode,
        subview: window._roomPlanSubview,
        roomPlanUi: !!(document.body && document.body.classList.contains('room-plan-mode')),
        presentation: !!(document.body && document.body.classList.contains('presentation-mode')),
        roomVisible: window._roomVisible,
        isDragging: !!window._isDragging,
        wingEditMode: !!state.wingEditMode,
        pending3D: !!window._roomPlanPending3D,
        groupVisible: rg ? rg.visible : null,
        groupChildren: rg ? rg.children.length : null
    };
};
function _roomDbg(msg, extra) {
    if (!window._DEBUG_ROOM) return;
    console.log('[room] ' + msg, extra !== undefined ? extra : window._roomDbgState());
}
window._roomDbg = _roomDbg;

// ---- Room visibility toggle ----
let _roomVisibleVal = false;
Object.defineProperty(window, '_roomVisible', {
    configurable: true,
    get: function() { return _roomVisibleVal; },
    set: function(v) {
        if (v === false && _roomVisibleVal !== false && document.body && document.body.classList.contains('room-plan-mode')) {
            console.warn('[room] _roomVisible set to false while תצוגת חדר is open — room will disappear', window._roomDbgState(), new Error('who turned the room off').stack);
        } else if (v !== _roomVisibleVal) {
            _roomDbg('_roomVisible ' + _roomVisibleVal + ' → ' + v);
        }
        _roomVisibleVal = v;
    }
});
window._toggleRoom = function() {
    if (typeof window._toggleRoomPlanMode === 'function' && document.getElementById('btn-room-plan')) {
        window._toggleRoomPlanMode();
        return;
    }
    window._roomVisible = !window._roomVisible;
    if (window._roomVisible) {
        // Rebuild / show — mirrors keep using the same room geometry when toggled off.
        if (typeof _buildRoom === 'function') _buildRoom();
    } else if (window._roomGroup) {
        // Hide only — keep children so wardrobe mirrors still reflect the room.
        window._roomGroup.visible = false;
    }
    const btn = document.getElementById('btn-toggle-room') || document.getElementById('btn-room-plan');
    if (btn) {
        btn.innerHTML = window._roomVisible
            ? '<i class="fa-solid fa-house"></i> הסתר חדר'
            : '<i class="fa-solid fa-house"></i> הצג חדר';
        btn.classList.toggle('toggled-off', !window._roomVisible);
    }
    // Show/hide room wall selector based on room visibility
    if (typeof window._updateRoomWallUI === 'function') window._updateRoomWallUI();
    // Show/hide bed handles based on room visibility
    if (typeof window._updateBedHandles === 'function') window._updateBedHandles();
    if (typeof window._updateRoomPropsUI === 'function') window._updateRoomPropsUI();
    if (typeof window._syncEditorFloorGrid === 'function') window._syncEditorFloorGrid();
    if (typeof window._requestRender === 'function') window._requestRender(true);
};

// ---- Room as a backdrop behind the cabinet in the editor (toolbar toggle, remembered per browser) ----
window._room3dPref = (function() {
    try { return localStorage.getItem('ac_room3d_v2') === '1'; } catch (e) { return false; }
})();
/** Room shown in the editor only as scenery — not תצוגת חדר / presentation, where it is the subject. */
window._roomIsBackdrop = function() {
    return !!window._roomVisible && state.viewMode !== 'room-plan' && !_roomUiActive();
};

/** True when the editor room is actually on-screen (3D always; front after orbit). */
window._editorRoomCurrentlyShown = function() {
    if (!window._roomVisible || state.wingEditMode) return false;
    if (state.presetId === 'kitchen') return false;
    if (state.viewMode === 'room-plan') return true;
    if (state.viewMode === '3d') return true;
    if (state.viewMode !== 'front') return false;
    if (typeof camera === 'undefined' || !camera || typeof camera.getWorldDirection !== 'function') return false;
    camera.getWorldDirection(_roomBackdropDir);
    return _roomBackdropDir.z > -0.97;
};

/**
 * Bottom room toolbar (מיטה/כסא/2D↔3D): visible in room-plan 2D, and in cabinet edit
 * whenever the room is actually shown (הצג חדר + camera orbit / 3D).
 */
window._syncRoomEditorChrome = function() {
    const furnBar = document.getElementById('room-furniture-toolbar');
    const toggleBtn = document.getElementById('btn-room-plan-view-toggle');
    const inPlan = state.viewMode === 'room-plan';
    const inEdit = state.viewMode === 'front' || state.viewMode === '3d';
    let showFurnBar = false;
    if (inPlan) {
        showFurnBar = true;
    } else if (inEdit && window._roomVisible && !state.wingEditMode && state.presetId !== 'kitchen') {
        showFurnBar = !!window._editorRoomCurrentlyShown();
    }
    if (furnBar) {
        const next = showFurnBar ? '' : 'none';
        if (furnBar.style.display !== next) furnBar.style.display = next;
    }
    const toggleMode = inPlan ? 'to3d' : 'to2d';
    if (toggleBtn && window._roomToggleBtnMode !== toggleMode) {
        window._roomToggleBtnMode = toggleMode;
        if (inPlan) {
            toggleBtn.innerHTML = '<i class="fa-solid fa-cube"></i><span>3D</span>';
            toggleBtn.title = 'חזרה לעריכת ארון עם חדר מוצג';
        } else {
            toggleBtn.innerHTML = '<i class="fa-solid fa-vector-square"></i><span>2D</span>';
            toggleBtn.title = 'ערוך חדר 2D — מבט על';
        }
    }
};

/** Slight yaw from straight-on front so the room backdrop becomes visible right away. */
window._nudgeCameraForRoomBackdrop = function() {
    if (state.viewMode !== 'front') return;
    if (typeof camera === 'undefined' || typeof controls === 'undefined' || !camera || !controls) return;
    if (window._editorRoomCurrentlyShown && window._editorRoomCurrentlyShown()) return;
    window._orbitFree = true;
    const resetBtn = document.getElementById('btn-reset-view');
    if (resetBtn) resetBtn.style.display = '';
    const target = controls.target.clone();
    const ox = camera.position.x - target.x;
    const oz = camera.position.z - target.z;
    const ang = 0.38;
    const c = Math.cos(ang);
    const s = Math.sin(ang);
    camera.position.x = target.x + ox * c - oz * s;
    camera.position.z = target.z + ox * s + oz * c;
    controls.update();
    if (typeof window._syncRoomEditorChrome === 'function') window._syncRoomEditorChrome();
};
function _editorRoomWanted() {
    if (!window._room3dPref || state.wingEditMode) return false;
    if (state.viewMode !== 'front' && state.viewMode !== '3d') return false;
    // Kitchen already has denser carcass meshes; room backdrop + lighting makes orbit feel sluggish
    if (state.presetId === 'kitchen') return false;
    // Editor page only (the viewer has its own scene)
    if (!document.getElementById('btn-toggle-room3d')) return false;
    // Shared-space pairs are allowed — room width/depth expand to fit companions (see _getRoomRect)
    return true;
}
window._syncEditorRoomButton = function() {
    const btn = document.getElementById('btn-toggle-room3d');
    if (!btn) return;
    btn.classList.toggle('toggled-off', !window._room3dPref);
    btn.title = window._room3dPref ? 'חדר ברקע בתלת־מימד: מוצג (לחץ להסתרה)' : 'חדר ברקע בתלת־מימד: מוסתר (לחץ להצגה)';
};
window._toggleEditorRoom = function() {
    window._room3dPref = !window._room3dPref;
    try { localStorage.setItem('ac_room3d_v2', window._room3dPref ? '1' : '0'); } catch (e) { /* ignore */ }
    window._syncEditorRoomButton();
    // Apply immediately — don't wait for an incidental rebuild (was flaky in shared-space)
    if (state.viewMode === 'front' || state.viewMode === '3d') {
        window._roomVisible = !!window._room3dPref && !state.wingEditMode && state.presetId !== 'kitchen';
    }
    if (typeof buildCabinet === 'function') buildCabinet();
    if (window._roomVisible && typeof _buildRoom === 'function') _buildRoom();
    if (typeof window._syncEditorFloorGrid === 'function') window._syncEditorFloorGrid();
    if (typeof window._syncRoomEditorChrome === 'function') window._syncRoomEditorChrome();
};
window._syncEditorRoomButton();

// ---- Doors visibility toggle ----
window._doorsVisible = true;
window._isHideableDoorFront = function(m) {
    return !!(m && !m.userData.keepVisibleWhenDoorsHidden);
};
window._spaceCompanionDoorMeshes = window._spaceCompanionDoorMeshes || [];
window._setDoorsVisible = function(wantVisible) {
    window._doorsVisible = !!wantVisible;
    var meshes = (typeof doorMeshes !== 'undefined' && doorMeshes) ? doorMeshes : (window.doorMeshes || []);
    meshes.forEach(function(m) {
        if (!m || (m.userData && m.userData.isHingeHardware)) return;
        if (!window._isHideableDoorFront(m)) return;
        m.visible = window._doorsVisible;
    });
    // Also apply to companion cabinets in space/room view (their doors are tracked separately)
    (window._spaceCompanionDoorMeshes || []).concat(window._roomExtraDoorMeshes || []).forEach(function(m) {
        if (!m || (m.userData && m.userData.isHingeHardware)) return;
        if (!window._isHideableDoorFront(m)) return;
        m.visible = window._doorsVisible;
    });
    const btn = document.getElementById('btn-toggle-doors');
    if (btn) {
        if (btn.classList.contains('toggle-btn')) {
            const ic = btn.querySelector('i');
            if (ic) ic.className = window._doorsVisible ? 'fa-solid fa-door-closed' : 'fa-solid fa-door-open';
        } else if (btn.classList.contains('icon-btn')) {
            btn.innerHTML = window._doorsVisible
                ? '<i class="fa-solid fa-door-closed"></i>'
                : '<i class="fa-solid fa-door-open"></i>';
        } else {
        btn.innerHTML = window._doorsVisible
            ? '<i class="fa-solid fa-door-closed"></i> הסתר חזיתות'
            : '<i class="fa-solid fa-door-open"></i> הצג חזיתות';
        }
        btn.classList.toggle('toggled-off', !window._doorsVisible);
        btn.title = window._doorsVisible ? 'הסתר חזיתות (תצוגה בלבד)' : 'הצג חזיתות (תצוגה בלבד)';
    }
    const mobileChk = document.getElementById('mobile-inp-has-doors');
    if (mobileChk) mobileChk.checked = window._doorsVisible;
    if (typeof window._applyHingeVisibility === 'function') window._applyHingeVisibility();
};
window._toggleDoors = function() {
    window._setDoorsVisible(!window._doorsVisible);
};

// ---- Hinge hardware visibility toggle ----
window._hingesVisible = false;
window._collectDoorMeshLists = function() {
    var main = (typeof doorMeshes !== 'undefined' && doorMeshes) ? doorMeshes : (window.doorMeshes || []);
    return [main, window._spaceCompanionDoorMeshes || [], window._roomExtraDoorMeshes || []];
};
window._applyHingeVisibility = function() {
    var hingesOn = window._hingesVisible !== false;
    window._collectDoorMeshLists().forEach(function(list) {
        list.forEach(function(m) {
            if (!m || !m.userData || !m.userData.isHingeHardware) return;
            // Only carcass mounting plates are shown — independent of door fronts
            m.visible = hingesOn;
        });
    });
    var btn = document.getElementById('btn-toggle-hinges');
    if (btn) {
        btn.classList.toggle('toggled-off', !hingesOn);
        btn.title = hingesOn ? 'הסתר צירי דלתות בהדמיה' : 'הצג צירי דלתות בהדמיה';
        var ic = btn.querySelector('i');
        if (ic) ic.style.opacity = hingesOn ? '' : '0.45';
    }
};
window._setHingesVisible = function(wantVisible) {
    window._hingesVisible = !!wantVisible;
    window._applyHingeVisibility();
};
window._toggleHinges = function() {
    window._setHingesVisible(!window._hingesVisible);
};

// LED lamp badge for preview captures — mirrors the editor's HTML .led-cell-icon
let _ledIconTex = null;
window._ledIconSprite = function() {
    if (!_ledIconTex) {
        const cv = document.createElement('canvas');
        cv.width = cv.height = 128;
        const g = cv.getContext('2d');
        g.beginPath(); g.arc(64, 64, 60, 0, Math.PI * 2); g.fillStyle = '#ffffff'; g.fill();
        const grad = g.createRadialGradient(64, 52, 6, 64, 64, 54);
        grad.addColorStop(0, '#fef3c7'); grad.addColorStop(0.7, '#fbbf24'); grad.addColorStop(1, '#f59e0b');
        g.beginPath(); g.arc(64, 64, 52, 0, Math.PI * 2); g.fillStyle = grad; g.fill();
        g.fillStyle = '#78350f';
        g.beginPath(); g.arc(64, 54, 19, Math.PI * 0.8, Math.PI * 2.2); g.lineTo(73, 80); g.lineTo(55, 80); g.closePath(); g.fill();
        g.fillRect(55, 84, 18, 5);
        g.fillRect(58, 92, 12, 5);
        _ledIconTex = new THREE.CanvasTexture(cv);
    }
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: _ledIconTex, transparent: true, depthTest: false }));
    sprite.scale.set(11, 11, 1);
    sprite.renderOrder = 999;
    return sprite;
};

let _touchIconTex = null;
/** Print capture (closed doors): Carbon "touch-1" hand icon + טאצ' label on push-to-open doors (no badge frame). */
window._touchIconSprite = function() {
    if (!_touchIconTex) {
        const cv = document.createElement('canvas');
        cv.width = 200; cv.height = 260;
        const g = cv.getContext('2d');
        const navy = '#1e3a5f';
        const cx = 100;
        // Carbon Icons "touch-1" (Apache-2.0), 32×32 viewBox
        const paths = [
            'M20 8h-2A5 5 0 0 0 8 8H6a7 7 0 0 1 14 0',
            'M25 15a2.94 2.94 0 0 0-1.47.4A3 3 0 0 0 21 14a2.94 2.94 0 0 0-1.47.4A3 3 0 0 0 16 13.18V8a3 3 0 0 0-6 0v11.1l-2.23-1.52A2.93 2.93 0 0 0 6 17a3 3 0 0 0-2.12 5.13l8 7.3A6.16 6.16 0 0 0 16 31h5a7 7 0 0 0 7-7v-6a3 3 0 0 0-3-3m1 9a5 5 0 0 1-5 5h-5a4.17 4.17 0 0 1-2.76-1l-7.95-7.3A1 1 0 0 1 5 20a1 1 0 0 1 1.6-.8l5.4 3.7V8a1 1 0 0 1 2 0v11h2v-3a1 1 0 0 1 2 0v3h2v-2a1 1 0 0 1 2 0v2h2v-1a1 1 0 0 1 2 0Z'
        ];
        g.save();
        g.translate(cx - 16 * 5.6, 2); g.scale(5.6, 5.6);
        g.fillStyle = navy;
        paths.forEach(function(d) { g.fill(new Path2D(d)); });
        g.restore();
        g.fillStyle = navy;
        g.font = 'bold 46px Heebo, Arial, sans-serif';
        g.textAlign = 'center';
        g.direction = 'rtl';
        g.fillText('טאצ\'', cx, 240);
        _touchIconTex = new THREE.CanvasTexture(cv);
    }
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: _touchIconTex, transparent: true, depthTest: false }));
    sprite.scale.set(20, 26, 1);
    sprite.renderOrder = 999;
    return sprite;
};

const _mirrorIconTex = {};
/** Print capture: framed-mirror glyph + label on mirror doors ('door' full mirror door / 'out' glued front / 'in' inner face). */
window._mirrorIconSprite = function(kind) {
    const inner = kind === 'in';
    const label = inner ? 'מראה פנימית' : (kind === 'dark' ? 'מראה חומה' : 'דלת מראה');
    if (!_mirrorIconTex[kind]) {
        const cv = document.createElement('canvas');
        cv.width = 320; cv.height = 260;
        const g = cv.getContext('2d');
        const navy = '#1e3a5f';
        const cx = 160;
        // Light card behind glyph and label so they stay readable on the reflective sheet
        g.fillStyle = 'rgba(255,255,255,0.88)';
        g.beginPath(); g.roundRect(4, 4, 312, 252, 28); g.fill();
        g.strokeStyle = navy; g.lineWidth = 9; g.lineJoin = 'round';
        g.beginPath(); g.roundRect(cx - 52, 14, 104, 142, 12); g.stroke();
        g.lineWidth = 7; g.lineCap = 'round';
        g.beginPath(); g.moveTo(cx - 28, 70); g.lineTo(cx + 2, 40); g.stroke();
        g.beginPath(); g.moveTo(cx - 28, 104); g.lineTo(cx + 26, 50); g.stroke();
        if (inner) { g.setLineDash([10, 9]); g.lineWidth = 5; g.beginPath(); g.roundRect(cx - 36, 30, 72, 110, 6); g.stroke(); g.setLineDash([]); }
        g.fillStyle = navy;
        g.font = 'bold 40px Heebo, Arial, sans-serif';
        g.textAlign = 'center';
        g.direction = 'rtl';
        g.fillText(label, cx, 214);
        _mirrorIconTex[kind] = new THREE.CanvasTexture(cv);
    }
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: _mirrorIconTex[kind], transparent: true, depthTest: false }));
    sprite.scale.set(34, 27.6, 1);
    sprite.renderOrder = 999;
    sprite.userData.mirrorLabel = label;
    return sprite;
};

window._showCaptureMirrorLabels = function() {
    return !!window._captureTouchIcons && (window._spaceBuildSlot == null || !!window._captureMirrorOnCompanions);
};

// Load room textures once
window._woodFloorTex = null;
window._wallTex = null;
window._brickWallTex = null;
(function() {
    const tl = new THREE.TextureLoader();
    // Oak parquet: ambientCG WoodFloor051 (CC0), 2 m tile. Left linear: the renderer outputs linear, so an
    // sRGB decode would turn this mid-tone oak dark red.
    tl.load('images/oak-floor.jpg', function(t) {
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        // Keeps the planks crisp at the grazing angles a floor is mostly seen from
        t.anisotropy = renderer.capabilities.getMaxAnisotropy();
        window._woodFloorTex = t;
        if (typeof buildCabinet === 'function') buildCabinet();
    });
    tl.load('images/wall.jpg', function(t) {
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.encoding = THREE.sRGBEncoding;
        window._wallTex = t;
        if (typeof buildCabinet === 'function') buildCabinet();
    });
    tl.load('images/brick-wall.jpg', function(t) {
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.encoding = THREE.sRGBEncoding;
        window._brickWallTex = t;
        if (typeof buildCabinet === 'function') buildCabinet();
    });
    // Relief / gloss maps (linear data): floor maps follow the floor color map's repeat, the plaster
    // relief tiles on its own (walls have no color map)
    const aniso = renderer.capabilities.getMaxAnisotropy();
    [['images/oak-floor-normal.jpg', '_woodFloorNormalTex'], ['images/oak-floor-rough.jpg', '_woodFloorRoughTex'],
     ['images/wall-plaster-normal.jpg', '_wallPlasterNormalTex']].forEach(function(e) {
        tl.load(e[0], function(t) {
            t.wrapS = t.wrapT = THREE.RepeatWrapping;
            t.anisotropy = aniso;
            window[e[1]] = t;
            if (typeof buildCabinet === 'function') buildCabinet();
        });
    });
})();

// ---- Bed GLB model ----
// ── Bed GLB ──────────────────────────────────────────────────────────────────
// Loaded once; re-added to _roomGroup each time _buildRoom() runs.
// Position is stored in window._bedPos {x, z} in cm (world space).
window._bedGroup     = null;
window._bedPos       = window._bedPos      || { x: 150, z: 222.6 };  // default position (cm)
window._bedScale     = window._bedScale    || null;                    // null = auto-scale to ~200cm long
window._bedAutoScale = null;                                           // computed once after load
window._bedRotation  = window._bedRotation || 270;                    // default rotation in degrees
window._bedWidthCm   = window._bedWidthCm  || 160;                    // bed width preset (cm)
window._bedVisible   = window._bedVisible  !== false;                 // show/hide bed in room view
window._BED_WIDTHS   = [160, 140, 120, 90];

// ── Nightstand (שידה) — optional room furniture ─────────────────────────────
window._nightstandVisible  = window._nightstandVisible  || false;
window._nightstandPos      = window._nightstandPos      || { x: 60, z: 280 };
window._nightstandRotation = window._nightstandRotation || 0;
window._NIGHTSTAND_W       = 50;
window._NIGHTSTAND_D       = 40;
window._NIGHTSTAND_H       = 55;

// ── Standalone work desk (שולחן עבודה) — optional room furniture ────────────
window._roomDeskVisible    = window._roomDeskVisible    || false;
window._roomDeskPos        = window._roomDeskPos        || { x: 130, z: 130 };
window._roomDeskRotation   = window._roomDeskRotation   || 0;
window._ROOM_DESK_W        = 120;
window._ROOM_DESK_D        = 60;
window._ROOM_DESK_H        = 75;

// ── Custom room items (user-added boxes) ─────────────────────────────────────
window._customRoomItems    = window._customRoomItems    || [];
window._customRoomItemSeq  = window._customRoomItemSeq  || 0;
window._CUSTOM_ITEM_COLORS = [0xdce4ef, 0xe8e0f0, 0xe0f0e8, 0xf0e8dc, 0xe4ecf4];

// ── Extra project cabinets placed as room props (not the active editor cabinet) ─
window._roomExtraCabinets   = window._roomExtraCabinets   || [];
window._roomExtraCabinetSeq = window._roomExtraCabinetSeq || 0;

window._getCartCabinetDims = function(item) {
    const rs = (item && item.rawState) || {};
    const wing = rs.wings && rs.wings.center;
    let w = rs.width || (wing && wing.width) || 160;
    let d = rs.depth || (wing && wing.depth) || 54;
    const h = rs.globalHeight || (wing && wing.globalHeight) ||
        (wing && wing.columns && wing.columns.length
            ? Math.max.apply(null, wing.columns.map(function(c) { return c.height || 0; }))
            : 240);
    // Corner / walk-in: AABB of the L/U plan, not only the center run
    if (rs.wings && typeof window._spaceCabinetPlanRects === 'function' &&
        (rs.wings.left || rs.wings.right || (wing && wing.kitchenCornerL))) {
        const rects = window._spaceCabinetPlanRects(rs.wings);
        if (rects && rects.length > 1) {
            let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
            rects.forEach(function(r) {
                x0 = Math.min(x0, r[0]); x1 = Math.max(x1, r[1]);
                z0 = Math.min(z0, r[2]); z1 = Math.max(z1, r[3]);
            });
            w = Math.max(1, x1 - x0);
            d = Math.max(1, z1 - z0);
        }
    }
    return { w: w, d: d, h: h };
};

window._getCartCabinetLabel = function(item, index) {
    if (!item) return 'ארון ' + ((index || 0) + 1);
    const rs = item.rawState || {};
    return (item.spec && item.spec.customName) || rs.cabinetName ||
        (item.spec && item.spec.modelName) || ('ארון ' + ((index || 0) + 1));
};

// ── Shared rooms between project items ──────────────────────────────────────
// Room coordinates: back wall at z = 0, room centered on x = 0 (see _getRoomRect).
// _roomLinks: [{ poses: { "<cartIndex>": { x, z, rotation } } }] — poses are room coordinates.
// A group = items that appear together in one room; a single-member group only remembers where
// that item stands in its own room. The open cabinet stays at the scene origin and the whole
// room group is placed at the inverse of its pose, so every member sees the same layout.
window._roomLinks = window._roomLinks || [];
window._ROOM_LINKS_VERSION = 2;
window._roomExtraHostIdx = (typeof window._roomExtraHostIdx === 'number') ? window._roomExtraHostIdx : -1;

function _rlNormRot(r) {
    r = Math.round(Number(r) || 0) % 360;
    return r < 0 ? r + 360 : r;
}
/** a ∘ b — pose b (expressed in a's frame) mapped into a's parent frame. Matches Object3D rotation.y. */
function _rlCompose(a, b) {
    const th = (a.rotation || 0) * Math.PI / 180;
    const c = Math.cos(th), s = Math.sin(th);
    return {
        x: a.x + (b.x * c + b.z * s),
        z: a.z + (-b.x * s + b.z * c),
        rotation: _rlNormRot((a.rotation || 0) + (b.rotation || 0))
    };
}
function _rlInverse(a) {
    const th = (a.rotation || 0) * Math.PI / 180;
    const c = Math.cos(th), s = Math.sin(th);
    return {
        x: -(a.x * c - a.z * s),
        z: -(a.x * s + a.z * c),
        rotation: _rlNormRot(-(a.rotation || 0))
    };
}
function _rlHas(g, idx) {
    return !!(g && g.poses && Object.prototype.hasOwnProperty.call(g.poses, String(idx)));
}
function _rlGroupOf(idx) {
    return (window._roomLinks || []).find(function(g) { return _rlHas(g, idx); }) || null;
}
function _rlPose(g, idx) {
    const p = g && g.poses && g.poses[String(idx)];
    return p ? { x: Number(p.x) || 0, z: Number(p.z) || 0, rotation: _rlNormRot(p.rotation) } : null;
}
function _rlCleanup() {
    window._roomLinks = (window._roomLinks || []).filter(function(g) {
        return g && g.poses && Object.keys(g.poses).length >= 1;
    });
}

// ── Room rectangle + open cabinet pose ─────────────────────────────────────
/** Footprint of the open cabinet (incl. side / corner wings) in its own frame. */
function _roomHostFootprint() {
    const wings = state.wings || {};
    const cw = wings.center ? wings.center.width : (state.width || 160);
    const cabD = wings.center ? (wings.center.depth || 54) : (state.depth || 54);
    function outer(side) {
        const w = wings[side];
        if (!w) return null;
        const pos = w.wingPosition || 'side';
        const edge = cw / 2;
        let ext;
        if (pos === 'full_corner') ext = edge + ((w.fullCorner && w.fullCorner.size) || 100);
        else if (pos === 'side') ext = edge + (w.depth || 0);
        else if (pos === 'front') ext = edge;
        else return null;
        return ext;
    }
    const r = outer('right'), l = outer('left');
    return {
        minX: l != null ? -l : -cw / 2,
        maxX: r != null ? r : cw / 2,
        depth: cabD,
        hasLeft: l != null,
        hasRight: r != null
    };
}

const _ROOM_DEFAULT_HEIGHT = 275;

/** Top (cm from the floor) of a cabinet's wings: tallest column, plus a stacked upper unit. */
function _roomWingsTop(wings) {
    if (!wings) return 0;
    let top = 0;
    Object.keys(wings).forEach(function(k) {
        const w = wings[k];
        if (!w || typeof w !== 'object' || w._isUpperUnit || /^upperUnit_/.test(k)) return;
        let h = w.globalHeight || 0;
        (w.columns || []).forEach(function(c) { h = Math.max(h, c.height || 0); });
        const uu = wings['upperUnit_' + k];
        if (uu && uu._isUpperUnit) {
            let uuH = uu.globalHeight || 40;
            (uu.columns || []).forEach(function(c) { uuH = Math.max(uuH, c.height || 0); });
            h += (uu._upperGap || 0) + uuH;
        }
        top = Math.max(top, h);
    });
    return top;
}

/** Tallest cabinet top in the room: the open cabinet, its shared-space members and room extras. */
function _roomCabinetsTop() {
    let top = Math.max(_roomWingsTop(state.wings), state.globalHeight || 0);
    (state.columns || []).forEach(function(c) { top = Math.max(top, c.height || 0); });
    const info = typeof window._getSpacePairInfo === 'function' ? window._getSpacePairInfo() : null;
    if (info) {
        info.members.forEach(function(m) {
            const off = window._spaceOffsetForSlot(m.slot);
            top = Math.max(top, (off.y || 0) + _roomWingsTop(window._spaceWingsForSlot(m.slot)));
        });
    }
    (window._roomExtraCabinets || []).forEach(function(p) {
        const item = state.orderCart && state.orderCart[p.cartIndex];
        if (item) top = Math.max(top, window._getCartCabinetDims(item).h);
    });
    return top;
}

/** Room height when the user never set one: 275 cm, raised to the tallest cabinet when it is higher. */
window._autoRoomHeight = function() {
    return Math.max(_ROOM_DEFAULT_HEIGHT, Math.ceil(_roomCabinetsTop() - 0.01));
};

/** Room rectangle in room coordinates. Independent of the left/center/right wall setting. */
window._getRoomRect = function() {
    let D = (window._roomDepth && window._roomDepth > 0) ? window._roomDepth : 500;
    const H = (window._roomHeight && window._roomHeight > 0) ? window._roomHeight : window._autoRoomHeight();
    let W = (window._roomWidth && window._roomWidth > 0) ? window._roomWidth : 0;
    if (!W) {
        const fp = _roomHostFootprint();
        const fpW = fp.maxX - fp.minX;
        const others = window._roomExtraCabinets || [];
        if ((state.presetId === 'walkin') && fp.hasLeft && fp.hasRight && !others.length) {
            W = fpW;
        } else {
            W = Math.max(500, fpW + 100);
            others.forEach(function(p) {
                const item = state.orderCart && state.orderCart[p.cartIndex];
                if (item) W = Math.max(W, window._getCartCabinetDims(item).w + 100);
            });
        }
    }
    // Shared space: an auto room keeps a margin around every cabinet. A width the user set
    // may shrink down to the combined span — never below it, or a cabinet would cross a wall.
    const spaceBox = _spaceSceneBounds();
    if (spaceBox) {
        if (window._roomWidth > 0) W = Math.max(W, Math.ceil(spaceBox.spanX - 0.01));
        else W = Math.max(W, spaceBox.spanX + 120);
        if (!(window._roomDepth > 0) && spaceBox.maxFront > 0) {
            D = Math.max(D, Math.ceil(spaceBox.maxFront + 80));
        }
    }
    return { leftX: -W / 2, rightX: W / 2, backZ: 0, frontZ: D, height: H };
};

/** Where the open cabinet stands in the room when it was never moved. */
function _roomDefaultHostPose() {
    const fp = _roomHostFootprint();
    const rect = window._getRoomRect();
    let x = 0;
    const preset = state.presetId || 'linear';
    if (preset === 'corner-right' && fp.hasRight) x = rect.rightX - fp.maxX;
    else if (preset === 'corner-left' && fp.hasLeft) x = rect.leftX - fp.minX;
    else if (preset === 'walkin') x = -(fp.minX + fp.maxX) / 2;
    return { x: x, z: fp.depth / 2 + 0.5, rotation: 0 };
}

window._getRoomHostPose = function() {
    const h = state.editingCartIndex;
    if (typeof h === 'number' && h >= 0) {
        const g = _rlGroupOf(h);
        const p = g ? _rlPose(g, h) : null;
        if (p) return p;
    } else if (window._roomLooseHostPose) {
        return Object.assign({}, window._roomLooseHostPose);
    }
    return _roomDefaultHostPose();
};

/** Scene offset of the open cabinet. Shared-space units are not drawn at the origin. */
function _roomHostSceneOffset() {
    const info = (typeof window._getSpacePairInfo === 'function') ? window._getSpacePairInfo() : null;
    if (!info || info.count < 2) return { x: 0, z: 0, rotation: 0 };
    if (typeof cabinetGroup !== 'undefined' && cabinetGroup) {
        return {
            x: cabinetGroup.position.x || 0,
            z: cabinetGroup.position.z || 0,
            rotation: _rlNormRot((cabinetGroup.rotation.y || 0) * 180 / Math.PI)
        };
    }
    const off = (typeof window._spaceOffsetForSlot === 'function')
        ? (window._spaceOffsetForSlot(info.activeSlot) || {}) : {};
    return { x: off.x || 0, z: off.z || 0, rotation: _rlNormRot(-(off.rot || 0)) };
}

/** Room pose of the open cabinet itself (host pose composed with its scene offset). */
window._roomHostEffectivePose = function() {
    return _rlCompose(window._getRoomHostPose(), _roomHostSceneOffset());
};

/** Host pose that puts the open cabinet at `eff` in the room. */
function _roomHostPoseFromEffective(eff) {
    return _rlCompose(eff, _rlInverse(_roomHostSceneOffset()));
}

/** Scene AABB of every cabinet in the open shared space, or null when there is no pair. */
function _spaceSceneBounds() {
    const info = (typeof window._getSpacePairInfo === 'function') ? window._getSpacePairInfo() : null;
    if (!info || info.count < 2 || typeof window._spaceCabinetFootprint !== 'function') return null;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity, maxFront = 0;
    info.members.forEach(function(m) {
        const fp = window._spaceCabinetFootprint(m.slot) || { w: 160, d: 54, cx: 0, cz: 0 };
        const off = (typeof window._spaceOffsetForSlot === 'function')
            ? window._spaceOffsetForSlot(m.slot) : { x: 0, y: 0, z: 0 };
        const cx = (off.x || 0) + (fp.cx || 0);
        const cz = (off.z || 0) + (fp.cz || 0);
        minX = Math.min(minX, cx - (fp.w || 160) / 2);
        maxX = Math.max(maxX, cx + (fp.w || 160) / 2);
        minZ = Math.min(minZ, cz - (fp.d || 54) / 2);
        maxZ = Math.max(maxZ, cz + (fp.d || 54) / 2);
        maxFront = Math.max(maxFront, cz + (fp.d || 54) / 2);
    });
    if (!Number.isFinite(minX) || !Number.isFinite(maxX)) return null;
    return { minX: minX, maxX: maxX, minZ: minZ, maxZ: maxZ, maxFront: maxFront, spanX: maxX - minX };
}

/** Room-space AABB of the shared-space cabinets for a host pose. */
function _spaceRoomUnionAt(pose) {
    const b = _spaceSceneBounds();
    if (!b) return null;
    const pts = [[b.minX, b.minZ], [b.maxX, b.minZ], [b.minX, b.maxZ], [b.maxX, b.maxZ]].map(function(p) {
        return _rlCompose(pose, { x: p[0], z: p[1], rotation: 0 });
    });
    const xs = pts.map(function(p) { return p.x; });
    const zs = pts.map(function(p) { return p.z; });
    return {
        minX: Math.min.apply(null, xs), maxX: Math.max.apply(null, xs),
        minZ: Math.min.apply(null, zs), maxZ: Math.max.apply(null, zs)
    };
}

window._setRoomHostPose = function(pose) {
    const p = { x: Number(pose.x) || 0, z: Number(pose.z) || 0, rotation: _rlNormRot(pose.rotation) };
    // The room moves around the cabinet in the scene — re-aim the room-view camera next time
    window._forceCameraAnim = true;
    window._isDirty = true;
    const h = state.editingCartIndex;
    if (typeof h !== 'number' || h < 0) { window._roomLooseHostPose = p; return; }
    let g = _rlGroupOf(h);
    if (!g) { g = { poses: {} }; window._roomLinks.push(g); }
    g.poses[String(h)] = p;
};

// ── Auto closures (order option "סגירות: כן") ───────────────────────────────
// A cabinet side standing against a wall is kept _AUTO_CLOSURE_GAP from it and the gap is closed with a
// front strip; a top strip closes cabinet → ceiling (order option closureCeiling). The old room-wall
// side/ceiling panels are skipped while this is active.
const _AUTO_CLOSURE_GAP = 5;
const _AUTO_CLOSURE_NEAR = 15;
const _AUTO_CLOSURE_T = 1.8;
window._autoClosureStrips = [];

window._autoClosuresActive = function() {
    if (typeof state === 'undefined' || !state.wings || !state.wings.center) return false;
    return window._orderOpts(state.wings).closures === 'yes';
};

function _autoClosureCabHeight() {
    let h = 0;
    const scan = function(cols) { (cols || []).forEach(function(c) { h = Math.max(h, Number(c && c.height) || 0); }); };
    ['center', 'left', 'right'].forEach(function(s) { if (state.wings && state.wings[s]) scan(state.wings[s].columns); });
    scan(state.columns);
    return h || state.globalHeight || 240;
}

/** Where each local side (±x) of the cabinet meets the room: outward axis/sign and the gap to that wall. */
function _autoClosureSides(pose, rect, fp) {
    const out = {};
    [['left', fp.minX, -1], ['right', fp.maxX, 1]].forEach(function(e) {
        const p = _rlCompose(pose, { x: e[1], z: 0, rotation: 0 });
        const q = _rlCompose(pose, { x: e[1] + e[2], z: 0, rotation: 0 });
        const ux = q.x - p.x, uz = q.z - p.z;
        let s = null;
        if (ux < -0.9) s = { ax: 'x', sign: -1, gap: p.x - rect.leftX };
        else if (ux > 0.9) s = { ax: 'x', sign: 1, gap: rect.rightX - p.x };
        else if (uz < -0.9) s = { ax: 'z', sign: -1, gap: p.z - rect.backZ };
        else if (uz > 0.9) s = { ax: 'z', sign: 1, gap: rect.frontZ - p.z };
        out[e[0]] = s;
    });
    return out;
}

/** Room-wall niche the open cabinet stands in (beyond the wall line), with the cabinet's room rect. */
function _autoClosureNiche(pose, rect, fp) {
    const pts = [[fp.minX, -fp.depth / 2], [fp.maxX, -fp.depth / 2], [fp.minX, fp.depth / 2], [fp.maxX, fp.depth / 2]]
        .map(function(c) { return _rlCompose(pose, { x: c[0], z: c[1], rotation: 0 }); });
    const r = {
        minX: Math.min.apply(null, pts.map(function(q) { return q.x; })), maxX: Math.max.apply(null, pts.map(function(q) { return q.x; })),
        minZ: Math.min.apply(null, pts.map(function(q) { return q.z; })), maxZ: Math.max.apply(null, pts.map(function(q) { return q.z; }))
    };
    const n = window._getRoomWallFeaturePoses(rect).find(function(f) { return f.type === 'niche' && _rectInNiche(f, r); });
    return n ? { niche: n, rect: r } : null;
}

function _writeAutoClosurePose(p, pose) {
    if (Math.abs(p.x - pose.x) <= 0.05 && Math.abs(p.z - pose.z) <= 0.05) return;
    // `p` is the cabinet's room pose; the stored host pose is the scene origin.
    const stored = _roomHostPoseFromEffective(p);
    const h = state.editingCartIndex;
    if (typeof h !== 'number' || h < 0) {
        window._roomLooseHostPose = stored;
    } else {
        let g = _rlGroupOf(h);
        if (!g) { g = { poses: {} }; window._roomLinks.push(g); }
        g.poses[String(h)] = stored;
    }
}

/**
 * In a niche the cabinet is centred between the niche walls with _AUTO_CLOSURE_GAP on each side; a niche
 * narrower than cabinet + two gaps is widened. Returns the layout, or null when not standing in a niche.
 */
function _applyAutoClosureNiche(pose, rect, fp) {
    const hit = _autoClosureNiche(pose, rect, fp);
    if (!hit) return null;
    const alongX = hit.niche.wall === 'front' || hit.niche.wall === 'back';
    const sides = _autoClosureSides(pose, rect, fp);
    const ax = alongX ? 'x' : 'z';
    if (!sides.left || !sides.right || sides.left.ax !== ax || sides.right.ax !== ax) return null;
    const aLo = alongX ? hit.rect.minX : hit.rect.minZ, aHi = alongX ? hit.rect.maxX : hit.rect.maxZ;
    const cabW = aHi - aLo;
    let n = hit.niche;
    if (n.width < cabW + 2 * _AUTO_CLOSURE_GAP - 0.5) {
        const f = window._findRoomWallFeature(n.id);
        const c = alongX ? n.cx : n.cz;
        if (f) {
            _roomWallFeatureSetSpan(f, rect, c - cabW / 2 - _AUTO_CLOSURE_GAP, c + cabW / 2 + _AUTO_CLOSURE_GAP);
            n = window._getRoomWallFeaturePoses(rect).find(function(q) { return q.id === n.id; }) || n;
        }
    }
    const d = (alongX ? n.cx : n.cz) - (aLo + aHi) / 2;
    _writeAutoClosurePose({ x: pose.x + (alongX ? d : 0), z: pose.z + (alongX ? 0 : d), rotation: pose.rotation }, pose);
    const g = Math.max(0, (n.width - cabW) / 2);
    return { left: g, right: g };
}

/**
 * Keeps the open cabinet _AUTO_CLOSURE_GAP from the walls it stands against (or is pinned to by the
 * left/right/between-walls buttons). Writes the pose quietly — it is derived, so no dirty flag/camera move.
 * Returns { left, right } gaps (cm) of the sides that get a closure strip.
 */
window._applyAutoClosurePose = function() {
    window._autoClosureLayout = null;
    if (!window._autoClosuresActive()) return null;
    const fp = _roomHostFootprint();
    const preset = state.presetId || 'linear';
    const rw = (preset === 'linear' || preset === 'sliding') ? (window._roomWall || state.roomWall || 'center') : 'center';
    const pose = window._roomHostEffectivePose();
    let rect = window._getRoomRect();
    const inNiche = _applyAutoClosureNiche(pose, rect, fp);
    if (inNiche) return (window._autoClosureLayout = inNiche);
    let sides = _autoClosureSides(pose, rect, fp);
    const forced = { left: rw === 'left' || rw === 'both', right: rw === 'right' || rw === 'both' };

    // "בין קירות": the room spans exactly cabinet + two gaps along the sides' axis
    if (rw === 'both' && sides.left && sides.right && sides.left.ax === sides.right.ax) {
        const span = Math.round(fp.maxX - fp.minX + 2 * _AUTO_CLOSURE_GAP);
        const key = sides.left.ax === 'x' ? '_roomWidth' : '_roomDepth';
        const cur = sides.left.ax === 'x' ? rect.rightX - rect.leftX : rect.frontZ - rect.backZ;
        if (Math.abs(cur - span) > 0.5) {
            window[key] = span;
            const which = key === '_roomWidth' ? 'width' : 'depth';
            const sl = document.getElementById('inp-room-' + which);
            const nm = document.getElementById('inp-num-room-' + which);
            if (sl) sl.value = span;
            if (nm) nm.value = span;
            rect = window._getRoomRect();
            sides = _autoClosureSides(pose, rect, fp);
        }
    }

    const p = { x: pose.x, z: pose.z, rotation: pose.rotation };
    const move = function(s, d) { if (s.ax === 'x') p.x += s.sign * d; else p.z += s.sign * d; };
    const near = { left: false, right: false };
    const gaps = { left: 0, right: 0 };
    // Second pass: pulling one side to its wall can bring the opposite side within reach of the other wall
    for (let pass = 0; pass < 2; pass++) {
        sides = _autoClosureSides(p, rect, fp);
        ['left', 'right'].forEach(function(k) {
            near[k] = !!(sides[k] && (forced[k] || sides[k].gap <= _AUTO_CLOSURE_NEAR));
        });
        if (near.left && near.right && sides.left.ax === sides.right.ax) {
            const L = sides.left.gap, R = sides.right.gap, total = L + R;
            let nl = L;
            if (total < 2 * _AUTO_CLOSURE_GAP) nl = total / 2;
            else if (L < _AUTO_CLOSURE_GAP) nl = _AUTO_CLOSURE_GAP;
            else if (R < _AUTO_CLOSURE_GAP) nl = total - _AUTO_CLOSURE_GAP;
            move(sides.left, L - nl);
            gaps.left = nl;
            gaps.right = total - nl;
            break;
        }
        ['left', 'right'].forEach(function(k) {
            if (!near[k]) return;
            move(sides[k], sides[k].gap - _AUTO_CLOSURE_GAP);
            gaps[k] = _AUTO_CLOSURE_GAP;
        });
    }
    _writeAutoClosurePose(p, pose);
    window._autoClosureLayout = { left: near.left ? gaps.left : 0, right: near.right ? gaps.right : 0 };
    return window._autoClosureLayout;
};

/** Local footprint of a saved cabinet, same convention as the open-cabinet footprint. */
function _closureFootprintFromRaw(rs) {
    const wings = (rs && rs.wings) || {};
    const cw = wings.center ? wings.center.width : ((rs && rs.width) || 160);
    const cabD = wings.center ? (wings.center.depth || 54) : ((rs && rs.depth) || 54);
    function outer(side) {
        const w = wings[side];
        if (!w) return null;
        const pos = w.wingPosition || 'side';
        const edge = cw / 2;
        if (pos === 'full_corner') return edge + ((w.fullCorner && w.fullCorner.size) || 100);
        if (pos === 'side') return edge + (w.depth || 0);
        if (pos === 'front') return edge;
        return null;
    }
    const r = outer('right'), l = outer('left');
    return {
        minX: l != null ? -l : -cw / 2,
        maxX: r != null ? r : cw / 2,
        depth: cabD
    };
}

function _closureHeightFromRaw(rs) {
    let h = 0;
    const wings = (rs && rs.wings) || {};
    const scan = function(cols) { (cols || []).forEach(function(c) { h = Math.max(h, Number(c && c.height) || 0); }); };
    ['center', 'left', 'right'].forEach(function(s) { if (wings[s]) scan(wings[s].columns); });
    scan(rs && rs.columns);
    return h || (wings.center && wings.center.globalHeight) || (rs && rs.globalHeight) || 240;
}

/** Side gaps of a cabinet that stays where it is. Nearby walls get a strip across the real gap. */
function _closureLayoutAtPose(pose, fp) {
    const rect = window._getRoomRect();
    const sides = _autoClosureSides(pose, rect, fp);
    const gaps = { left: 0, right: 0 };
    ['left', 'right'].forEach(function(k) {
        const s = sides[k];
        if (s && s.gap <= _AUTO_CLOSURE_NEAR && s.gap > 0.3) gaps[k] = s.gap;
    });
    return gaps;
}

function _appendClosureStripRecord(strips, pose, frontZ, baseMat) {
    strips.forEach(function(s) {
        const a = _rlCompose(pose, { x: s.x0, z: frontZ - _AUTO_CLOSURE_T, rotation: 0 });
        const b = _rlCompose(pose, { x: s.x1, z: frontZ, rotation: 0 });
        window._autoClosureStrips.push({
            kind: s.kind,
            minX: Math.min(a.x, b.x), maxX: Math.max(a.x, b.x),
            minZ: Math.min(a.z, b.z), maxZ: Math.max(a.z, b.z),
            color: baseMat && baseMat.color ? '#' + baseMat.color.getHexString() : '#b8a888'
        });
    });
}

/** Closures of the other cabinets in the shared space. The open cabinet is drawn separately. */
function _buildCompanionClosureStrips(rg, roomH) {
    const info = (typeof window._getSpacePairInfo === 'function') ? window._getSpacePairInfo() : null;
    if (!info || info.count < 2 || !info.others || !info.others.length) return;
    const hostPose = window._getRoomHostPose();
    info.others.forEach(function(member) {
        const item = state.orderCart && state.orderCart[member.index];
        const rs = item && item.rawState;
        if (!rs) return;
        const opts = window._orderOpts(rs.wings || {});
        if (opts.closures !== 'yes') return;
        const fp = _closureFootprintFromRaw(rs);
        const off = (typeof window._spaceOffsetForSlot === 'function')
            ? (window._spaceOffsetForSlot(member.slot) || {}) : {};
        const pose = _rlCompose(hostPose, {
            x: off.x || 0,
            z: off.z || 0,
            rotation: _rlNormRot(-(off.rot || 0))
        });
        const lay = _closureLayoutAtPose(pose, fp);
        const cabH = _closureHeightFromRaw(rs);
        const frontStyle = rs.frontStyle || (typeof window._inferFrontStyle === 'function' ? window._inferFrontStyle(rs) : 'external');
        const inset = frontStyle === 'internal' || rs.cabinetModel === 'ab2' || rs.cabinetModel === 'ab2_nohoney';
        const frontZ = fp.depth / 2 + (inset ? 0 : 1.8);
        const zc = frontZ - _AUTO_CLOSURE_T / 2;
        const c = rs.wings && rs.wings.center;
        const matKey = (c && (c.materialBody || c.boardMaterial)) || rs.materialBody || rs.boardMaterial;
        const baseMat = (typeof materials !== 'undefined' && materials && materials[matKey]) ? materials[matKey] : null;
        const mat = baseMat ? baseMat.clone() : new THREE.MeshStandardMaterial({ color: 0xd4c5b0, roughness: 0.7 });
        const grp = new THREE.Group();
        grp.position.set(pose.x, 0, pose.z);
        grp.rotation.y = (pose.rotation || 0) * Math.PI / 180;
        grp.userData._roomOwned = true;
        const strips = [];
        const add = function(kind, x0, x1, y0, y1) {
            if (x1 - x0 < 0.3 || y1 - y0 < 0.3) return;
            const m = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, y1 - y0, _AUTO_CLOSURE_T), mat);
            m.position.set((x0 + x1) / 2, (y0 + y1) / 2, zc);
            m.castShadow = true;
            m.receiveShadow = true;
            m.userData._roomOwned = true;
            m.userData.roomPart = 'closure';
            m.userData.closureKind = kind;
            grp.add(m);
            strips.push({ kind: kind, x0: x0, x1: x1 });
        };
        if (lay.left > 0) add('left', fp.minX - lay.left, fp.minX, 0, cabH);
        if (lay.right > 0) add('right', fp.maxX, fp.maxX + lay.right, 0, cabH);
        if (opts.closureCeiling !== 'no') {
            add('top', fp.minX - lay.left, fp.maxX + lay.right, cabH, roomH);
        }
        if (!grp.children.length) { mat.dispose(); return; }
        rg.add(grp);
        _appendClosureStripRecord(strips, pose, frontZ, baseMat);
    });
}

/** Closure strips in the room group (room coordinates), after _applyAutoClosurePose. */
function _buildAutoClosureStrips(rg, roomH) {
    window._autoClosureStrips = [];
    const lay = window._autoClosureLayout;
    if (!lay) {
        _buildCompanionClosureStrips(rg, roomH);
        return;
    }
    const fp = _roomHostFootprint();
    const pose = window._roomHostEffectivePose();
    const cabH = _autoClosureCabHeight();
    const _fs = state.frontStyle || (typeof window._inferFrontStyle === 'function' ? window._inferFrontStyle(state) : 'external');
    const inset = _fs === 'internal' || state.cabinetModel === 'ab2' || state.cabinetModel === 'ab2_nohoney';
    const frontZ = fp.depth / 2 + (inset ? 0 : 1.8);
    const zc = frontZ - _AUTO_CLOSURE_T / 2;
    const c = state.wings.center;
    const matKey = c.materialBody || c.boardMaterial || state.materialBody || state.boardMaterial;
    const baseMat = (typeof materials !== 'undefined' && materials && materials[matKey]) ? materials[matKey] : null;
    const mat = baseMat ? baseMat.clone() : new THREE.MeshStandardMaterial({ color: 0xd4c5b0, roughness: 0.7 });

    const grp = new THREE.Group();
    grp.position.set(pose.x, 0, pose.z);
    grp.rotation.y = (pose.rotation || 0) * Math.PI / 180;
    grp.userData._roomOwned = true;
    const strips = [];
    const add = function(kind, x0, x1, y0, y1) {
        if (x1 - x0 < 0.3 || y1 - y0 < 0.3) return;
        const m = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, y1 - y0, _AUTO_CLOSURE_T), mat);
        m.position.set((x0 + x1) / 2, (y0 + y1) / 2, zc);
        m.castShadow = true;
        m.receiveShadow = true;
        m.userData._roomOwned = true;
        m.userData.roomPart = 'closure';
        m.userData.closureKind = kind;
        grp.add(m);
        strips.push({ kind: kind, x0: x0, x1: x1 });
    };
    if (lay.left > 0) add('left', fp.minX - lay.left, fp.minX, 0, cabH);
    if (lay.right > 0) add('right', fp.maxX, fp.maxX + lay.right, 0, cabH);
    if (window._orderOpts(state.wings).closureCeiling !== 'no') {
        add('top', fp.minX - lay.left, fp.maxX + lay.right, cabH, roomH);
    }
    if (!grp.children.length) { mat.dispose(); }
    else {
        rg.add(grp);
        // Room-coordinate footprints for the 2D plan
        _appendClosureStripRecord(strips, pose, frontZ, baseMat);
    }
    _buildCompanionClosureStrips(rg, roomH);
}

/** Scene (open cabinet frame) → room coordinates. */
window._worldToRoomXZ = function(x, z) {
    const r = _rlCompose(window._getRoomHostPose(), { x: x, z: z, rotation: 0 });
    return { x: r.x, z: r.z };
};

/** Room → scene (open cabinet frame) coordinates. */
window._roomToWorldXZ = function(x, z) {
    const r = _rlCompose(_rlInverse(window._getRoomHostPose()), { x: x, z: z, rotation: 0 });
    return { x: r.x, z: r.z };
};

/** Direction vector scene → room (rotation only). */
window._worldToRoomDir = function(dx, dz) {
    const th = (window._getRoomHostPose().rotation || 0) * Math.PI / 180;
    const c = Math.cos(th), s = Math.sin(th);
    return { x: dx * c + dz * s, z: -dx * s + dz * c };
};

/** Axis-aligned rect (scene frame, e.g. from Box3) → axis-aligned rect in room coordinates. */
window._worldRectToRoom = function(minX, maxX, minZ, maxZ) {
    const pts = [[minX, minZ], [maxX, minZ], [maxX, maxZ], [minX, maxZ]].map(function(p) {
        return window._worldToRoomXZ(p[0], p[1]);
    });
    const xs = pts.map(function(p) { return p.x; }), zs = pts.map(function(p) { return p.z; });
    return { minX: Math.min.apply(null, xs), maxX: Math.max.apply(null, xs), minZ: Math.min.apply(null, zs), maxZ: Math.max.apply(null, zs) };
};

/** Box of a room-group child in room coordinates (uses the group's actual placement). */
window._roomLocalBox = function(obj) {
    const rg = window._roomGroup;
    if (rg) rg.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(obj);
    if (!rg) return box;
    return box.applyMatrix4(new THREE.Matrix4().copy(rg.matrixWorld).invert());
};

/** Extra members of the open item's room (room coordinates). */
window._roomLinksLoadForHost = function(hostIdx) {
    const h = (typeof hostIdx === 'number') ? hostIdx : state.editingCartIndex;
    window._roomExtraHostIdx = (typeof h === 'number' && h >= 0) ? h : -1;
    const g = window._roomExtraHostIdx >= 0 ? _rlGroupOf(h) : null;
    if (!g) {
        window._roomExtraCabinets = [];
        return;
    }
    const cartLen = (state.orderCart || []).length;
    window._roomExtraCabinets = Object.keys(g.poses).map(Number).filter(function(i) {
        return i !== h && i >= 0 && i < cartLen;
    }).map(function(i) {
        const p = _rlPose(g, i);
        return { id: 'room-cab-' + i, cartIndex: i, x: p.x, z: p.z, rotation: p.rotation };
    });
    if (typeof _roomDbg === 'function') _roomDbg('shared room loaded for item ' + h, window._roomExtraCabinets.slice());
};

/** Write _roomExtraCabinets back into the shared group of the open item. */
window._roomLinksCommit = function() {
    const h = state.editingCartIndex;
    if (typeof h !== 'number' || h < 0) return;
    if (window._roomExtraHostIdx !== h) {
        if (typeof _roomDbg === 'function') _roomDbg('shared room commit skipped: list belongs to item ' + window._roomExtraHostIdx + ', open item is ' + h);
        return;
    }
    const props = (window._roomExtraCabinets || []).filter(function(p) {
        return p && typeof p.cartIndex === 'number' && p.cartIndex >= 0 && p.cartIndex !== h;
    });
    let g = _rlGroupOf(h);
    const listed = {};
    props.forEach(function(p) { listed[p.cartIndex] = true; });
    if (g) {
        Object.keys(g.poses).forEach(function(k) {
            const i = Number(k);
            if (i === h || listed[i]) return;
            // Leaves this room but keeps its own spot for its own room view
            const solo = { poses: {} };
            solo.poses[k] = g.poses[k];
            window._roomLinks.push(solo);
            delete g.poses[k];
        });
    } else {
        if (!props.length) return;
        g = { poses: {} };
        g.poses[String(h)] = window._getRoomHostPose();
        window._roomLinks.push(g);
    }
    let merged = false;
    props.forEach(function(p) {
        const other = _rlGroupOf(p.cartIndex);
        if (other && other !== g) {
            // Item already shares a room with others — they join too, keeping their spots
            Object.keys(other.poses).forEach(function(k) {
                if (!_rlHas(g, k)) {
                    g.poses[k] = other.poses[k];
                    if (Number(k) !== p.cartIndex) merged = true;
                }
            });
            other.poses = {};
        }
        g.poses[String(p.cartIndex)] = {
            x: Number(p.x) || 0, z: Number(p.z) || 0, rotation: _rlNormRot(p.rotation)
        };
    });
    _rlCleanup();
    if (merged) window._roomLinksLoadForHost(h);
};

/** Saves before room coordinates: each group was relative to the item at its origin. */
window._roomLinksMigrateV1 = function() {
    (window._roomLinks || []).forEach(function(g) {
        Object.keys(g.poses || {}).forEach(function(k) {
            const p = g.poses[k];
            p.z = (Number(p.z) || 0) + 27.5;
        });
    });
};

window._roomLinksReset = function() {
    window._roomLinks = [];
    window._roomExtraCabinets = [];
    window._roomExtraHostIdx = (typeof state.editingCartIndex === 'number') ? state.editingCartIndex : -1;
};

function _rlRemapIndices(mapFn) {
    (window._roomLinks || []).forEach(function(g) {
        const next = {};
        Object.keys(g.poses || {}).forEach(function(k) {
            const ni = mapFn(Number(k));
            if (ni >= 0) next[String(ni)] = g.poses[k];
        });
        g.poses = next;
    });
    _rlCleanup();
    // Host view is stale until the open item is re-derived
    window._roomExtraHostIdx = -1;
}

/** Cart item inserted at `index` (items at index.. shift up by one). */
window._roomLinksOnCartInsert = function(index) {
    if (typeof index !== 'number') return;
    _rlRemapIndices(function(i) { return i >= index ? i + 1 : i; });
};

/** Legacy saves: one global list of props relative to the item that was open when saved. */
window._roomLinksFromLegacy = function(list, hostIdx) {
    window._roomLinks = [];
    if (!Array.isArray(list) || !list.length || typeof hostIdx !== 'number' || hostIdx < 0) return;
    const g = { poses: {} };
    g.poses[String(hostIdx)] = { x: 0, z: 0, rotation: 0 };
    list.forEach(function(p) {
        if (!p || typeof p.cartIndex !== 'number' || p.cartIndex < 0 || p.cartIndex === hostIdx) return;
        g.poses[String(p.cartIndex)] = {
            x: Number(p.x) || 0, z: Number(p.z) || 0, rotation: _rlNormRot(p.rotation)
        };
    });
    window._roomLinks.push(g);
    _rlCleanup();
};

window._pruneRoomExtraCabinets = function() {
    // Self-heal: list must belong to the open item (skip while cart media capture swaps items)
    if (!window._cartMediaRefreshRunning && typeof state.editingCartIndex === 'number' &&
        state.editingCartIndex >= 0 && window._roomExtraHostIdx !== state.editingCartIndex) {
        window._roomLinksLoadForHost(state.editingCartIndex);
    }
    const cartLen = (state.orderCart || []).length;
    const host = state.editingCartIndex;
    window._roomExtraCabinets = (window._roomExtraCabinets || []).filter(function(p) {
        return p && typeof p.cartIndex === 'number' && p.cartIndex >= 0 && p.cartIndex < cartLen && p.cartIndex !== host;
    });
};

/** After a cart item is deleted at `deletedIndex`, drop/reindex shared-room members. */
window._onCartItemDeletedForRoomProps = function(deletedIndex) {
    if (typeof deletedIndex !== 'number') return;
    _rlRemapIndices(function(i) {
        if (i === deletedIndex) return -1;
        return i > deletedIndex ? i - 1 : i;
    });
    window._roomExtraCabinets = [];
};

window._findRoomExtraCabinet = function(id) {
    return (window._roomExtraCabinets || []).find(function(p) { return p && p.id === id; }) || null;
};

window._addRoomExtraCabinetFromCart = function(cartIndex) {
    const cart = state.orderCart || [];
    if (typeof cartIndex !== 'number' || cartIndex < 0 || cartIndex >= cart.length) return null;
    if (cartIndex === state.editingCartIndex) return null;
    window._pruneRoomExtraCabinets();
    if ((window._roomExtraCabinets || []).some(function(p) { return p.cartIndex === cartIndex; })) return null;

    const item = cart[cartIndex];
    const dims = window._getCartCabinetDims(item);
    const b = window._getRoomRect();
    const ownGroup = _rlGroupOf(cartIndex);
    const ownPose = ownGroup ? _rlPose(ownGroup, cartIndex) : null;
    let cx = (b.leftX + b.rightX) / 2;
    let cz = (b.backZ + b.frontZ) * 0.55;
    cx = Math.max(b.leftX + dims.w / 2, Math.min(b.rightX - dims.w / 2, cx));
    cz = Math.max(b.backZ + dims.d / 2, Math.min(b.frontZ - dims.d / 2, cz));
    const prop = {
        id: 'room-cab-' + cartIndex,
        cartIndex: cartIndex,
        x: ownPose ? ownPose.x : cx,
        z: ownPose ? ownPose.z : cz,
        rotation: ownPose ? ownPose.rotation : 0
    };
    window._roomExtraCabinets.push(prop);
    window._roomLinksCommit();
    if (typeof window._roomPlanFurnitureChanged === 'function') {
        window._roomPlanFurnitureChanged();
    } else if (typeof _buildRoom === 'function') {
        _buildRoom();
    }
    return prop;
};

window._removeRoomExtraCabinet = function(id) {
    const before = (window._roomExtraCabinets || []).length;
    window._roomExtraCabinets = (window._roomExtraCabinets || []).filter(function(p) {
        return !p || p.id !== id;
    });
    if (window._roomExtraCabinets.length === before) return;
    window._roomLinksCommit();
    if (typeof window._roomPlanFurnitureChanged === 'function') {
        window._roomPlanFurnitureChanged();
    } else if (typeof _buildRoom === 'function') {
        _buildRoom();
    }
};

window._rotateRoomExtraCabinet = function(id) {
    const prop = window._findRoomExtraCabinet(id);
    if (!prop) return;
    prop.rotation = ((prop.rotation || 0) + 90) % 360;
    window._roomLinksCommit();
    if (typeof window._roomPlanFurnitureChanged === 'function') {
        window._roomPlanFurnitureChanged();
    } else if (typeof _buildRoom === 'function') {
        _buildRoom();
    }
};

/** Room-space AABB of the open cabinet if it stood at `pose` (defaults to its current pose). */
window._roomHostRectAt = function(pose) {
    pose = pose || window._getRoomHostPose();
    let minX, maxX, minZ, maxZ;
    if (typeof cabinetGroup !== 'undefined' && cabinetGroup && cabinetGroup.children.length) {
        cabinetGroup.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(cabinetGroup);
        minX = box.min.x; maxX = box.max.x; minZ = box.min.z; maxZ = box.max.z;
    } else {
        const fp = _roomHostFootprint();
        minX = fp.minX; maxX = fp.maxX; minZ = -fp.depth / 2; maxZ = fp.depth / 2;
    }
    const pts = [[minX, minZ], [maxX, minZ], [maxX, maxZ], [minX, maxZ]].map(function(p) {
        return _rlCompose(pose, { x: p[0], z: p[1], rotation: 0 });
    });
    const xs = pts.map(function(p) { return p.x; }), zs = pts.map(function(p) { return p.z; });
    return { minX: Math.min.apply(null, xs), maxX: Math.max.apply(null, xs), minZ: Math.min.apply(null, zs), maxZ: Math.max.apply(null, zs) };
};

const _ROOM_HOST_WALL_MAGNET = 15;

/** Keep the open cabinet inside the room; edges close to a wall snap flush to it. */
window._clampRoomHostPose = function(pose) {
    const b = window._getRoomRect();
    const r = window._roomHostRectAt(pose);
    const out = { x: pose.x, z: pose.z, rotation: _rlNormRot(pose.rotation) };
    const s = window._roomFitShift(r, _ROOM_HOST_WALL_MAGNET,
        { leftX: b.leftX, rightX: b.rightX, backZ: b.backZ + 0.5, frontZ: b.frontZ, height: b.height });
    out.x += s.dx;
    out.z += s.dz;
    return out;
};

/** Footprint span along room X (cm) — used as min room width. Shared space uses every cabinet. */
window._cabinetRoomSpanX = function() {
    const union = _spaceRoomUnionAt(window._getRoomHostPose());
    if (union) return Math.max(1, Math.ceil(union.maxX - union.minX - 0.01));
    const fp = _roomHostFootprint();
    const rot = _rlNormRot((window._getRoomHostPose() || {}).rotation);
    // 90° / 270°: depth faces the side walls
    if (rot % 180 === 90) return Math.max(1, Math.ceil(fp.depth));
    return Math.max(1, Math.ceil(fp.maxX - fp.minX));
};

/**
 * After the room shrinks, push the open cabinet back inside (and keep flush sides flush).
 * Quiet write — no camera jump on every slider tick.
 */
window._fitRoomHostAfterRoomResize = function() {
    if (!window._roomVisible) return;
    const cur = window._getRoomHostPose();
    let next = window._clampRoomHostPose(cur);
    const union = _spaceRoomUnionAt(next);
    if (union && typeof window._roomFitShift === 'function') {
        const b = window._getRoomRect();
        const s = window._roomFitShift(union, 0, b);
        next = { x: next.x + s.dx, z: next.z + s.dz, rotation: next.rotation };
    }
    if (Math.abs(next.x - cur.x) <= 0.05 && Math.abs(next.z - cur.z) <= 0.05) return;
    const h = state.editingCartIndex;
    if (typeof h !== 'number' || h < 0) {
        window._roomLooseHostPose = next;
        return;
    }
    let g = _rlGroupOf(h);
    if (!g) { g = { poses: {} }; window._roomLinks.push(g); }
    g.poses[String(h)] = next;
};

/** Keep the shared-space cabinets inside the room without snapping a closure gap shut. */
window._fitSpaceUnionInsideRoom = function() {
    if (!window._roomVisible) return;
    const cur = window._getRoomHostPose();
    const union = _spaceRoomUnionAt(cur);
    if (!union || typeof window._roomFitShift !== 'function') return;
    const s = window._roomFitShift(union, 0, window._getRoomRect());
    if (Math.abs(s.dx) <= 0.05 && Math.abs(s.dz) <= 0.05) return;
    const next = { x: cur.x + s.dx, z: cur.z + s.dz, rotation: cur.rotation };
    const h = state.editingCartIndex;
    if (typeof h !== 'number' || h < 0) {
        window._roomLooseHostPose = next;
        return;
    }
    let g = _rlGroupOf(h);
    if (!g) { g = { poses: {} }; window._roomLinks.push(g); }
    g.poses[String(h)] = next;
};

window._moveRoomHost = function(x, z) {
    const cur = window._getRoomHostPose();
    window._setRoomHostPose(window._clampRoomHostPose({ x: x, z: z, rotation: cur.rotation }));
};

window._rotateRoomHost = function() {
    const cur = window._getRoomHostPose();
    const before = window._roomHostRectAt(cur);
    const cx = (before.minX + before.maxX) / 2, cz = (before.minZ + before.maxZ) / 2;
    const next = { x: cur.x, z: cur.z, rotation: (cur.rotation + 90) % 360 };
    const after = window._roomHostRectAt(next);
    // Rotate around the footprint center, not the cabinet origin
    next.x += cx - (after.minX + after.maxX) / 2;
    next.z += cz - (after.minZ + after.maxZ) / 2;
    window._setRoomHostPose(window._clampRoomHostPose(next));
    if (typeof window._roomPlanFurnitureChanged === 'function') window._roomPlanFurnitureChanged();
    else if (typeof _buildRoom === 'function') _buildRoom();
};

window._rebuildRoomExtraCabinets = function(rg) {
    window._pruneRoomExtraCabinets();
    const root = new THREE.Group();
    root.name = 'roomExtraCabinets';
    window._roomExtraCabinetGroup = root;
    window._roomExtraDoorMeshes = [];
    if (!rg) return root;

    const props = window._roomExtraCabinets || [];
    if (!props.length || typeof window.buildCabinetIntoGroup !== 'function') {
        _roomExtraCache.forEach(function(entry) {
            entry.group.traverse(function(o) { if (o.geometry) o.geometry.dispose(); });
        });
        _roomExtraCache.clear();
        rg.add(root);
        return root;
    }

    // Built cabinets are reused until their saved state (or the shared part paint) changes, so editing
    // the open cabinet does not rebuild every other cabinet standing in the room
    const paintKey = JSON.stringify(state.partColors || null);
    const plan = props.map(function(prop) {
        const item = state.orderCart && state.orderCart[prop.cartIndex];
        if (!item || !item.rawState) return null;
        const id = prop.id || ('room-cab-' + prop.cartIndex);
        const key = prop.cartIndex + '|' + paintKey + '|' + JSON.stringify(item.rawState);
        const hit = _roomExtraCache.get(id);
        return { prop: prop, rs: item.rawState, id: id, key: key, hit: (hit && hit.key === key) ? hit : null };
    }).filter(Boolean);
    const misses = plan.filter(function(p) { return !p.hit; });
    if (misses.length) _buildRoomExtraCabinets(misses);

    const live = {};
    const extraDoors = [];
    plan.forEach(function(p) {
        const entry = _roomExtraCache.get(p.id);
        if (!entry || entry.key !== p.key) return;
        live[p.id] = true;
        const g = entry.group;
        g.position.set(p.prop.x || 0, 0, p.prop.z || 0);
        g.rotation.y = ((p.prop.rotation || 0) * Math.PI) / 180;
        root.add(g);
        entry.doors.forEach(function(m) {
            extraDoors.push(m);
            if (m.userData && m.userData.isHingeHardware) return;
            if (window._isHideableDoorFront(m)) m.visible = window._doorsVisible !== false;
        });
    });
    // Kept out of doorMeshes so hover / door editing never targets a cabinet that is not open
    window._roomExtraDoorMeshes = extraDoors;
    if (typeof window._applyHingeVisibility === 'function') window._applyHingeVisibility();
    _roomExtraCache.forEach(function(entry, id) {
        if (live[id]) return;
        entry.group.traverse(function(o) { if (o.geometry) o.geometry.dispose(); });
        _roomExtraCache.delete(id);
    });

    rg.add(root);
    return root;
};

const _roomExtraCache = new Map();

function _buildRoomExtraCabinets(misses) {
    // Deep-clone active editor state so prop builds cannot mutate it
    const saved = {
        wings: JSON.parse(JSON.stringify(state.wings || {})),
        activeWing: state.activeWing,
        presetId: state.presetId,
        materialBody: state.materialBody,
        materialDoors: state.materialDoors,
        materialInternal: state.materialInternal,
        materialExternal: state.materialExternal,
        materialOpenCell: state.materialOpenCell,
        materialBack: state.materialBack,
        materialBackByType: state.materialBackByType
            ? JSON.parse(JSON.stringify(state.materialBackByType))
            : { mezuzah: null, back8: null, back17: null, stretcher: null },
        boardMaterial: state.boardMaterial,
        width: state.width,
        globalHeight: state.globalHeight,
        depth: state.depth,
        thickness: state.thickness,
        plinthHeight: state.plinthHeight,
        hasDoors: state.hasDoors,
        columns: state.columns ? JSON.parse(JSON.stringify(state.columns)) : state.columns,
        desk: state.desk ? JSON.parse(JSON.stringify(state.desk)) : state.desk,
        partColors: state.partColors,
        _activeUpperUnit: state._activeUpperUnit,
        ppScope: window._ppColorScope,
        // Room cabinets are scenery: their dimensions, hit boxes and handles must not join the open cabinet's
        dimData: state.dimData ? state.dimData.slice() : [],
        bpData: state.bpData ? state.bpData.slice() : [],
        hitBoxes: hitBoxes.slice(),
        wingHitBoxes: wingHitBoxes.slice(),
        deskHitBoxes: deskHitBoxes.slice(),
        partMeshes: (window.partMeshes || []).slice(),
        shelfPickMeshes: (window.shelfPickMeshes || []).slice(),
        shelfWallOccluders: (window.shelfWallOccluders || []).slice(),
        doorHandleObjs: (window._doorHandleObjs || []).slice(),
        dragHandlesData: Object.keys(dragHandlesData).reduce(function(o, k) {
            o[k] = Array.isArray(dragHandlesData[k]) ? dragHandlesData[k].slice() : dragHandlesData[k];
            return o;
        }, {})
    };

    misses.forEach(function(p) {
        const prop = p.prop;
        const rs = p.rs;
        const old = _roomExtraCache.get(p.id);
        if (old) {
            old.group.traverse(function(o) { if (o.geometry) o.geometry.dispose(); });
            _roomExtraCache.delete(p.id);
        }
        try {
            if (rs.wings) {
                const wingsCopy = JSON.parse(JSON.stringify(rs.wings));
                if (typeof window._restoreWingsFromSaved === 'function') {
                    window._restoreWingsFromSaved(wingsCopy);
                } else {
                    state.wings = { center: wingsCopy.center || null, left: wingsCopy.left || null, right: wingsCopy.right || null };
                }
            }
            state.activeWing = rs.activeWing || 'center';
            state.presetId = rs.presetId || 'linear';
            state._activeUpperUnit = null;
            ['materialBody', 'materialDoors', 'materialInternal', 'materialExternal',
             'materialOpenCell', 'materialBack', 'materialBackByType', 'boardMaterial', 'width', 'globalHeight',
             'depth', 'thickness', 'plinthHeight', 'hasDoors', 'columns', 'desk'].forEach(function(k) {
                if (rs[k] !== undefined) state[k] = rs[k];
            });

            // Scope part-paint IDs to this cart item so shelves/boards don't share colors across cabinets
            window._ppColorScope = 'cart' + prop.cartIndex;

            const g = new THREE.Group();
            g.name = prop.id || ('room-cab-' + prop.cartIndex);
            g.userData.roomProp = prop.id;
            g.userData.roomExtraCabinet = true;
            g.userData.cartIndex = prop.cartIndex;
            const doorsBefore = doorMeshes.length;
            window.buildCabinetIntoGroup(g);
            _roomExtraCache.set(p.id, { key: p.key, group: g, doors: doorMeshes.splice(doorsBefore) });
        } catch (e) {
            console.warn('[roomExtraCabinets] failed to build cartIndex', prop.cartIndex, e);
        }
    });

    // Restore active editor cabinet
    if (typeof window._restoreWingsFromSaved === 'function') {
        window._restoreWingsFromSaved(saved.wings);
    } else {
        state.wings = saved.wings;
    }
    state.activeWing = saved.activeWing;
    state.presetId = saved.presetId;
    state.materialBody = saved.materialBody;
    state.materialDoors = saved.materialDoors;
    state.materialInternal = saved.materialInternal;
    state.materialExternal = saved.materialExternal;
    state.materialOpenCell = saved.materialOpenCell;
    state.materialBack = saved.materialBack;
    if (saved.materialBackByType) state.materialBackByType = saved.materialBackByType;
    state.boardMaterial = saved.boardMaterial;
    state.width = saved.width;
    state.globalHeight = saved.globalHeight;
    state.depth = saved.depth;
    state.thickness = saved.thickness;
    state.plinthHeight = saved.plinthHeight;
    state.hasDoors = saved.hasDoors;
    state.columns = saved.columns;
    state.desk = saved.desk;
    state.partColors = saved.partColors;
    state._activeUpperUnit = saved._activeUpperUnit;
    window._ppColorScope = saved.ppScope;
    state.dimData = saved.dimData;
    state.bpData = saved.bpData;
    hitBoxes.length = 0;
    saved.hitBoxes.forEach(function(h) { hitBoxes.push(h); });
    wingHitBoxes.length = 0;
    saved.wingHitBoxes.forEach(function(h) { wingHitBoxes.push(h); });
    deskHitBoxes.length = 0;
    saved.deskHitBoxes.forEach(function(h) { deskHitBoxes.push(h); });
    window.partMeshes = saved.partMeshes;
    window.shelfPickMeshes = saved.shelfPickMeshes;
    window.shelfWallOccluders = saved.shelfWallOccluders;
    window._doorHandleObjs = saved.doorHandleObjs;
    Object.keys(saved.dragHandlesData).forEach(function(k) { dragHandlesData[k] = saved.dragHandlesData[k]; });
}

// ── Room entrance door + windows (movable on walls in 2D plan) ──────────────
window._ROOM_DOOR_W = window._ROOM_DOOR_W || 90;
window._ROOM_DOOR_H = window._ROOM_DOOR_H || 210;
window._roomDoor = window._roomDoor || {
    wall: 'front', // front | back | left | right
    t: 0.5,        // 0..1 along wall
    width: 90,
    height: 210,
    hinge: 'left', // hinge side as seen from inside the room facing the wall
    swing: 'in',   // in = opens into the room, out = opens outward
    visible: true
};
window._roomWindows = Array.isArray(window._roomWindows) ? window._roomWindows : [];
window._roomWindowSeq = window._roomWindowSeq || 0;
window._ROOM_WINDOW_WIDTHS = [60, 90, 120, 150, 180, 240];

const _ROOM_WALLS = ['front', 'back', 'left', 'right'];

/** Inward unit normal of a wall (x,z). Local +X of a wall-mounted group = right-hand side seen from inside. */
function _roomWallNormal(wall) {
    if (wall === 'front') return { x: 0, z: -1 };
    if (wall === 'back') return { x: 0, z: 1 };
    if (wall === 'left') return { x: 1, z: 0 };
    return { x: -1, z: 0 };
}
window._roomWallNormal = _roomWallNormal;

function _roomWallRotY(wall) {
    if (wall === 'front') return Math.PI;
    if (wall === 'back') return 0;
    if (wall === 'left') return Math.PI / 2;
    return -Math.PI / 2;
}

/** Center of an opening of `width` at fraction `t` along `wall`. */
function _roomWallPoint(b, wall, t, width) {
    const half = width / 2;
    if (_ROOM_WALLS.indexOf(wall) < 0) wall = 'front';
    t = Number(t);
    t = Math.max(0, Math.min(1, isFinite(t) ? t : 0.5));
    let cx, cz;
    if (wall === 'front' || wall === 'back') {
        const minC = b.leftX + half, maxC = b.rightX - half;
        cx = (maxC <= minC) ? (b.leftX + b.rightX) / 2 : minC + (maxC - minC) * t;
        cz = wall === 'front' ? b.frontZ : b.backZ;
    } else {
        const minC = b.backZ + half, maxC = b.frontZ - half;
        cz = (maxC <= minC) ? (b.backZ + b.frontZ) / 2 : minC + (maxC - minC) * t;
        cx = wall === 'left' ? b.leftX : b.rightX;
    }
    return { wall: wall, cx: cx, cz: cz, t: t };
}

/** Snap a world point to the nearest wall; returns {wall, t} for an opening of `width`. */
function _roomSnapToWall(b, x, z, width, walls) {
    const half = width / 2;
    const left = b.leftX, right = b.rightX, back = b.backZ, front = b.frontZ;
    function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
    const outX = (x < left || x > right) ? Math.min(Math.abs(x - left), Math.abs(x - right)) : 0;
    const outZ = (z < back || z > front) ? Math.min(Math.abs(z - back), Math.abs(z - front)) : 0;
    const candidates = [
        { wall: 'front', along: clamp(x, left + half, right - half), dist: Math.abs(z - front) + outX },
        { wall: 'back', along: clamp(x, left + half, right - half), dist: Math.abs(z - back) + outX },
        { wall: 'left', along: clamp(z, back + half, front - half), dist: Math.abs(x - left) + outZ },
        { wall: 'right', along: clamp(z, back + half, front - half), dist: Math.abs(x - right) + outZ }
    ].filter(function(c) { return !walls || walls.indexOf(c.wall) >= 0; });
    candidates.sort(function(a, c) { return a.dist - c.dist; });
    const best = candidates[0];
    let t;
    if (best.wall === 'front' || best.wall === 'back') {
        const minC = left + half, maxC = right - half;
        t = (maxC <= minC) ? 0.5 : (best.along - minC) / (maxC - minC);
    } else {
        const minC = back + half, maxC = front - half;
        t = (maxC <= minC) ? 0.5 : (best.along - minC) / (maxC - minC);
    }
    return { wall: best.wall, t: Math.max(0, Math.min(1, t)) };
}

// Additional doors beyond the main entrance (`_roomDoor` keeps id 'room-door').
window._roomExtraDoors = Array.isArray(window._roomExtraDoors) ? window._roomExtraDoors : [];
window._roomDoorSeq = window._roomDoorSeq || 0;

function _findRoomDoor(id) {
    if (!id || id === 'room-door') return window._roomDoor || null;
    return (window._roomExtraDoors || []).find(function(d) { return d && d.id === id; }) || null;
}
window._findRoomDoor = _findRoomDoor;

function _roomDoorPoseOf(door, b, id) {
    if (!door || !b || door.visible === false) return null;
    const width = Math.max(60, Math.min(120, parseFloat(door.width) || window._ROOM_DOOR_W || 90));
    const height = Math.max(180, Math.min(240, parseFloat(door.height) || window._ROOM_DOOR_H || 210));
    const p = _roomWallPoint(b, door.wall || 'front', door.t, width);
    return {
        id: id, wall: p.wall, cx: p.cx, cz: p.cz, width: width, height: height, t: p.t,
        hinge: door.hinge === 'right' ? 'right' : 'left',
        swing: door.swing === 'out' ? 'out' : 'in'
    };
}

/** World pose for the main room door on the current room bounds. */
window._getRoomDoorPose = function(bounds) {
    const b = bounds || window._roomBounds;
    if (!b) return null;
    return _roomDoorPoseOf(window._roomDoor || {}, b, 'room-door');
};

/** Poses of every visible door (main + extra). */
window._getRoomDoorPoses = function(bounds) {
    const b = bounds || window._roomBounds;
    if (!b) return [];
    const out = [];
    const main = window._getRoomDoorPose(b);
    if (main) out.push(main);
    (window._roomExtraDoors || []).forEach(function(d) {
        const p = _roomDoorPoseOf(d, b, d.id);
        if (p) out.push(p);
    });
    return out;
};

/** Snap a world point onto the room perimeter and update the door `id` (default: main door). */
window._setRoomDoorFromPoint = function(x, z, bounds, id) {
    const b = bounds || window._roomBounds;
    if (!b) return null;
    let door = _findRoomDoor(id);
    if (!door) {
        if (id && id !== 'room-door') return null;
        door = window._roomDoor = {
            wall: 'front', t: 0.5, width: 90, height: 210, hinge: 'left', swing: 'in', visible: true
        };
    }
    const width = Math.max(60, Math.min(120, parseFloat(door.width) || 90));
    const snap = _roomSnapToWall(b, x, z, width);
    door.wall = snap.wall;
    door.t = snap.t;
    door.width = width;
    return _roomDoorPoseOf(door, b, id || 'room-door');
};

function _roomOpeningsChanged() {
    if (typeof window._roomPlanFurnitureChanged === 'function') window._roomPlanFurnitureChanged();
    else if (typeof _buildRoom === 'function') _buildRoom();
    if (typeof window._updateRoomPropsUI === 'function') window._updateRoomPropsUI();
    window._isDirty = true;
}

window._toggleRoomDoorHinge = function(id) {
    const door = _findRoomDoor(id);
    if (!door) return;
    door.hinge = door.hinge === 'right' ? 'left' : 'right';
    _roomOpeningsChanged();
};

window._toggleRoomDoorSwing = function(id) {
    const door = _findRoomDoor(id);
    if (!door) return;
    door.swing = door.swing === 'out' ? 'in' : 'out';
    _roomOpeningsChanged();
};

/** Add a door on a wall without one; re-shows the main door first if it was removed. */
window._addRoomDoor = function() {
    if (!Array.isArray(window._roomExtraDoors)) window._roomExtraDoors = [];
    const used = {};
    window._getRoomDoorPoses().forEach(function(p) { used[p.wall] = true; });
    const order = ['right', 'left', 'back', 'front'];
    const wall = order.find(function(w) { return !used[w]; }) || 'right';
    let id;
    const main = window._roomDoor;
    if (main && main.visible === false) {
        main.visible = true;
        main.wall = wall;
        main.t = 0.5;
        id = 'room-door';
    } else {
        window._roomDoorSeq = (window._roomDoorSeq || 0) + 1;
        id = 'room-door-' + window._roomDoorSeq;
        window._roomExtraDoors.push({
            id: id, wall: wall, t: 0.5, width: 90, height: 210, hinge: 'left', swing: 'in'
        });
    }
    window._roomPlanSelected = id;
    if (typeof state !== 'undefined' && state.viewMode !== 'room-plan' && window._roomVisible === false) {
        window._roomVisible = true;
    }
    _roomOpeningsChanged();
};

window._removeRoomDoor = function(id) {
    if (!id || id === 'room-door') {
        if (window._roomDoor) window._roomDoor.visible = false;
    } else {
        window._roomExtraDoors = (window._roomExtraDoors || []).filter(function(d) { return d && d.id !== id; });
    }
    if (window._roomPlanSelected === (id || 'room-door')) window._roomPlanSelected = null;
    _roomOpeningsChanged();
};

// ── Windows ─────────────────────────────────────────────────────────────────
function _roomWindowDims(win, b) {
    const roomH = (b && b.height) || window._roomHeight || 270;
    const width = Math.max(40, Math.min(300, parseFloat(win.width) || 120));
    const height = Math.max(40, Math.min(roomH - 10, parseFloat(win.height) || 120));
    const rawSill = parseFloat(win.sill);
    const sill = Math.max(0, Math.min(roomH - height - 5, isNaN(rawSill) ? 90 : rawSill));
    return { width: width, height: height, sill: sill };
}

window._getRoomWindowPoses = function(bounds) {
    const b = bounds || window._roomBounds;
    if (!b) return [];
    return (window._roomWindows || []).map(function(win) {
        const d = _roomWindowDims(win, b);
        const p = _roomWallPoint(b, win.wall || 'left', win.t, d.width);
        return {
            id: win.id, wall: p.wall, cx: p.cx, cz: p.cz, t: p.t,
            width: d.width, height: d.height, sill: d.sill
        };
    });
};

window._findRoomWindow = function(id) {
    return (window._roomWindows || []).find(function(w) { return w && w.id === id; }) || null;
};

window._addRoomWindow = function() {
    if (!Array.isArray(window._roomWindows)) window._roomWindows = [];
    const doorWalls = window._getRoomDoorPoses().map(function(p) { return p.wall; });
    const used = {};
    window._roomWindows.forEach(function(w) { used[w.wall] = (used[w.wall] || 0) + 1; });
    const order = ['left', 'right', 'front', 'back'];
    let wall = order.find(function(w) { return doorWalls.indexOf(w) < 0 && !used[w]; })
        || order.find(function(w) { return doorWalls.indexOf(w) < 0; }) || 'left';
    window._roomWindowSeq = (window._roomWindowSeq || 0) + 1;
    window._roomWindows.push({
        id: 'room-win-' + window._roomWindowSeq,
        wall: wall, t: 0.5, width: 120, height: 120, sill: 90
    });
    if (typeof state !== 'undefined' && state.viewMode !== 'room-plan' && window._roomVisible === false) {
        window._roomVisible = true;
    }
    _roomOpeningsChanged();
};

window._removeRoomWindow = function(id) {
    window._roomWindows = (window._roomWindows || []).filter(function(w) { return w && w.id !== id; });
    _roomOpeningsChanged();
};

window._cycleRoomWindowWidth = function(id) {
    const win = window._findRoomWindow(id);
    if (!win) return;
    const list = window._ROOM_WINDOW_WIDTHS;
    const cur = parseFloat(win.width) || 120;
    const idx = list.findIndex(function(v) { return v > cur + 0.5; });
    win.width = idx >= 0 ? list[idx] : list[0];
    _roomOpeningsChanged();
};

window._setRoomWindowFromPoint = function(id, x, z, bounds) {
    const b = bounds || window._roomBounds;
    const win = window._findRoomWindow(id);
    if (!b || !win) return null;
    const d = _roomWindowDims(win, b);
    const snap = _roomSnapToWall(b, x, z, d.width);
    win.wall = snap.wall;
    win.t = snap.t;
    return snap;
};

/** Wall openings (door + windows) in world coords, used to cut holes into wall planes. */
window._getRoomWallOpenings = function(bounds) {
    const b = bounds || window._roomBounds;
    if (!b) return [];
    const out = [];
    window._getRoomDoorPoses(b).forEach(function(door) {
        out.push({ wall: door.wall, cx: door.cx, cz: door.cz, width: door.width + 10, bottom: 0, top: door.height + 5 });
    });
    window._getRoomWindowPoses(b).forEach(function(w) {
        out.push({ wall: w.wall, cx: w.cx, cz: w.cz, width: w.width, bottom: w.sill, top: w.sill + w.height });
    });
    window._getRoomWallFeaturePoses(b).forEach(function(f) {
        if (f.type === 'niche') {
            const roomH = b.height || window._roomHeight || 270;
            const top = (f.sill < 0.5 && f.height >= roomH - 0.5) ? roomH + 1 : (f.sill + f.height);
            out.push({
                wall: f.wall, cx: f.cx, cz: f.cz, width: f.width,
                bottom: f.sill, top: top
            });
        }
    });
    return out;
};

// ── Wall features: pillars protruding into the room, niches recessed into the wall ──
window._roomWallFeatures = Array.isArray(window._roomWallFeatures) ? window._roomWallFeatures : [];
window._roomWallFeatureSeq = window._roomWallFeatureSeq || 0;
const _WALL_FEATURE_MIN = 10;

function _roomWallSpan(b, wall) {
    return (wall === 'front' || wall === 'back')
        ? { lo: b.leftX, hi: b.rightX }
        : { lo: b.backZ, hi: b.frontZ };
}

function _roomWallFeatureDims(f, b) {
    const span = _roomWallSpan(b, f.wall);
    const roomH = (b && b.height) || window._roomHeight || 270;
    const across = (f.wall === 'front' || f.wall === 'back') ? (b.frontZ - b.backZ) : (b.rightX - b.leftX);
    const width = Math.max(_WALL_FEATURE_MIN, Math.min(span.hi - span.lo, parseFloat(f.width) || 40));
    const maxDepth = f.type === 'niche' ? 150 : Math.max(_WALL_FEATURE_MIN, across - 20);
    const depth = Math.max(5, Math.min(maxDepth, parseFloat(f.depth) || 30));
    const rawSill = parseFloat(f.sill);
    const sill = Math.max(0, Math.min(roomH - 10, isNaN(rawSill) ? 0 : rawSill));
    const rawH = parseFloat(f.height);
    const maxH = Math.max(10, roomH - sill);
    const height = Math.max(10, Math.min(maxH, isNaN(rawH) ? maxH : rawH));
    return { width: width, depth: depth, sill: sill, height: height };
}

window._getRoomWallFeaturePoses = function(bounds) {
    const b = bounds || window._roomBounds;
    if (!b) return [];
    return (window._roomWallFeatures || []).map(function(f) {
        const d = _roomWallFeatureDims(f, b);
        const p = _roomWallPoint(b, f.wall || 'back', f.t, d.width);
        const n = _roomWallNormal(p.wall);
        // Pillars extend inward (along the normal), niches outward behind the wall line
        const sign = f.type === 'niche' ? -1 : 1;
        const ex = n.x * d.depth * sign, ez = n.z * d.depth * sign;
        const alongX = p.wall === 'front' || p.wall === 'back';
        const ax = alongX ? d.width / 2 : 0, az = alongX ? 0 : d.width / 2;
        return {
            id: f.id, type: f.type === 'niche' ? 'niche' : 'pillar', wall: p.wall, t: p.t,
            cx: p.cx, cz: p.cz, width: d.width, depth: d.depth, sill: d.sill, height: d.height,
            minX: Math.min(p.cx - ax, p.cx + ex - ax), maxX: Math.max(p.cx + ax, p.cx + ex + ax),
            minZ: Math.min(p.cz - az, p.cz + ez - az), maxZ: Math.max(p.cz + az, p.cz + ez + az)
        };
    });
};

window._findRoomWallFeature = function(id) {
    return (window._roomWallFeatures || []).find(function(f) { return f && f.id === id; }) || null;
};

window._addRoomWallFeature = function(type) {
    if (!Array.isArray(window._roomWallFeatures)) window._roomWallFeatures = [];
    window._roomWallFeatureSeq = (window._roomWallFeatureSeq || 0) + 1;
    const niche = type === 'niche';
    const id = 'room-feat-' + window._roomWallFeatureSeq;
    window._roomWallFeatures.push({
        id: id, type: niche ? 'niche' : 'pillar', wall: 'left', t: niche ? 0.65 : 0.25,
        width: niche ? 80 : 40, depth: niche ? 40 : 30, sill: 0, height: null
    });
    window._roomPlanSelected = id;
    _roomOpeningsChanged();
};

window._removeRoomWallFeature = function(id) {
    window._roomWallFeatures = (window._roomWallFeatures || []).filter(function(f) { return f && f.id !== id; });
    if (window._roomPlanSelected === id) window._roomPlanSelected = null;
    _roomOpeningsChanged();
};

window._toggleRoomWallFeatureType = function(id) {
    const f = window._findRoomWallFeature(id);
    if (!f) return;
    f.type = f.type === 'niche' ? 'pillar' : 'niche';
    _roomOpeningsChanged();
};

/** Set center fraction `t` so the feature spans [lo, hi] along its wall. */
function _roomWallFeatureSetSpan(f, b, lo, hi) {
    const span = _roomWallSpan(b, f.wall);
    lo = Math.max(span.lo, lo);
    hi = Math.min(span.hi, hi);
    const width = Math.round(Math.max(_WALL_FEATURE_MIN, hi - lo) * 10) / 10;
    const range = (span.hi - span.lo) - width;
    f.width = width;
    f.t = range > 0 ? Math.max(0, Math.min(1, (lo - span.lo) / range)) : 0.5;
}

/** Drag a feature to the wall nearest to (x, z); snaps flush to a corner within 6 cm. */
window._setRoomWallFeatureFromPoint = function(id, x, z, bounds) {
    const b = bounds || window._roomBounds;
    const f = window._findRoomWallFeature(id);
    if (!b || !f) return null;
    const d = _roomWallFeatureDims(f, b);
    const snap = _roomSnapToWall(b, x, z, d.width);
    f.wall = snap.wall;
    const span = _roomWallSpan(b, f.wall);
    const range = (span.hi - span.lo) - d.width;
    let t = snap.t;
    if (range > 0) {
        if (t * range < 6) t = 0;
        else if ((1 - t) * range < 6) t = 1;
    }
    f.t = t;
    f.width = d.width;
    return snap;
};

/**
 * Shift {dx, dz} that brings `rect` inside the room or into one of its niches, whichever needs the
 * smaller move. Within `magnet` cm of a wall (room or niche) the rect is pulled flush against it.
 */
window._roomFitShift = function(rect, magnet, bounds) {
    const b = bounds || window._roomBounds;
    if (!b) return { dx: 0, dz: 0 };
    magnet = magnet || 0;
    function axis(lo, hi, min, max) {
        if (hi - lo >= max - min) return (min + max) / 2 - (lo + hi) / 2;
        if (lo < min) return min - lo;
        if (hi > max) return max - hi;
        if (lo - min < magnet) return min - lo;
        if (max - hi < magnet) return max - hi;
        return 0;
    }
    const regions = [{ minX: b.leftX, maxX: b.rightX, minZ: b.backZ, maxZ: b.frontZ }];
    window._getRoomWallFeaturePoses(b).forEach(function(f) {
        if (f.type !== 'niche') return;
        const alongX = f.wall === 'front' || f.wall === 'back';
        if ((alongX ? rect.maxX - rect.minX : rect.maxZ - rect.minZ) > f.width + 0.5) return;
        const r = { minX: b.leftX, maxX: b.rightX, minZ: b.backZ, maxZ: b.frontZ };
        if (f.wall === 'back') r.minZ -= f.depth;
        else if (f.wall === 'front') r.maxZ += f.depth;
        else if (f.wall === 'left') r.minX -= f.depth;
        else r.maxX += f.depth;
        if (alongX) { r.minX = f.minX; r.maxX = f.maxX; } else { r.minZ = f.minZ; r.maxZ = f.maxZ; }
        regions.push(r);
    });
    let best = null;
    regions.forEach(function(r) {
        const s = { dx: axis(rect.minX, rect.maxX, r.minX, r.maxX), dz: axis(rect.minZ, rect.maxZ, r.minZ, r.maxZ) };
        s.cost = Math.abs(s.dx) + Math.abs(s.dz);
        if (!best || s.cost < best.cost - 1e-6) best = s;
    });
    return { dx: best.dx, dz: best.dz };
};

/** Room-space rects of a niche's free interior that `rect` occupies beyond the wall line, or null. */
function _rectInNiche(f, rect) {
    const alongX = f.wall === 'front' || f.wall === 'back';
    const aLo = alongX ? rect.minX : rect.minZ, aHi = alongX ? rect.maxX : rect.maxZ;
    const nLo = alongX ? f.minX : f.minZ, nHi = alongX ? f.maxX : f.maxZ;
    if (aHi <= nLo + 0.5 || aLo >= nHi - 0.5) return null;
    let protrude;
    if (f.wall === 'back') protrude = f.cz - rect.minZ;
    else if (f.wall === 'front') protrude = rect.maxZ - f.cz;
    else if (f.wall === 'left') protrude = f.cx - rect.minX;
    else protrude = rect.maxX - f.cx;
    if (protrude <= 0.5) return null;
    return { lo: aLo, hi: aHi, protrude: protrude };
}
window._roomRectInNiche = _rectInNiche;

/** Limits that keep a niche's walls from cutting through `obstacles` standing inside it. */
function _nicheLimits(pose, obstacles) {
    const lim = { loMax: Infinity, hiMin: -Infinity, depthMin: 0 };
    if (pose.type !== 'niche') return lim;
    (obstacles || []).forEach(function(r) {
        const hit = _rectInNiche(pose, r);
        if (!hit) return;
        // With closures the cabinet keeps its gap (and closure strip) to both niche walls
        const gap = r.id === 'cabinet' && window._autoClosuresActive() ? _AUTO_CLOSURE_GAP : 0;
        lim.loMax = Math.min(lim.loMax, hit.lo - gap);
        lim.hiMin = Math.max(lim.hiMin, hit.hi + gap);
        lim.depthMin = Math.max(lim.depthMin, Math.ceil(hit.protrude));
    });
    return lim;
}

/** Resize from a handle: 'lo' / 'hi' move an end along the wall, 'depth' moves the face off the wall. */
window._resizeRoomWallFeature = function(id, handle, x, z, bounds, obstacles) {
    const b = bounds || window._roomBounds;
    const f = window._findRoomWallFeature(id);
    if (!b || !f) return;
    const pose = window._getRoomWallFeaturePoses(b).find(function(p) { return p.id === id; });
    if (!pose) return;
    const alongX = pose.wall === 'front' || pose.wall === 'back';
    const along = Math.round(alongX ? x : z);
    const lo = (alongX ? pose.cx : pose.cz) - pose.width / 2;
    const hi = lo + pose.width;
    // Niche walls stop at furniture standing inside the niche, so they can be closed flush on it
    const lim = _nicheLimits(pose, obstacles);
    if (handle === 'lo') {
        _roomWallFeatureSetSpan(f, b, Math.min(along, hi - _WALL_FEATURE_MIN, lim.loMax), hi);
    } else if (handle === 'hi') {
        _roomWallFeatureSetSpan(f, b, lo, Math.max(along, lo + _WALL_FEATURE_MIN, lim.hiMin));
    } else if (handle === 'depth') {
        const n = _roomWallNormal(pose.wall);
        const off = (x - pose.cx) * n.x + (z - pose.cz) * n.z;
        f.depth = Math.max(Math.round(Math.abs(off)), lim.depthMin);
        f.depth = _roomWallFeatureDims(f, b).depth;
    }
};

/** Typed value from a 2D dimension label: width / depth, or the gap to the lo / hi corner of the wall. */
window._setRoomWallFeatureDim = function(id, key, value, obstacles) {
    const b = window._roomBounds;
    const f = window._findRoomWallFeature(id);
    if (!b || !f || !isFinite(value) || value < 0) return;
    const pose = window._getRoomWallFeaturePoses(b).find(function(p) { return p.id === id; });
    if (!pose) return;
    const alongX = pose.wall === 'front' || pose.wall === 'back';
    const span = _roomWallSpan(b, pose.wall);
    const lo = (alongX ? pose.cx : pose.cz) - pose.width / 2;
    const w = pose.width;
    const lim = _nicheLimits(pose, obstacles);
    if (key === 'width') {
        const nw = Math.max(_WALL_FEATURE_MIN, Math.min(value, span.hi - span.lo), lim.hiMin - lo);
        const start = Math.min(lo, span.hi - nw);
        _roomWallFeatureSetSpan(f, b, start, start + nw);
    } else if (key === 'depth') {
        f.depth = Math.max(value, lim.depthMin);
        f.depth = _roomWallFeatureDims(f, b).depth;
    } else if (key === 'from-lo') {
        const start = Math.max(span.lo, Math.min(span.hi - w, span.lo + value));
        _roomWallFeatureSetSpan(f, b, start, start + w);
    } else if (key === 'from-hi') {
        const end = Math.min(span.hi, Math.max(span.lo + w, span.hi - value));
        _roomWallFeatureSetSpan(f, b, end - w, end);
    } else if (key === 'sill') {
        const roomH = b.height || window._roomHeight || 270;
        const cur = _roomWallFeatureDims(f, b);
        f.sill = Math.max(0, Math.min(roomH - 10, value));
        // Keep current feature height when raising/lowering from the floor
        f.height = Math.min(cur.height, roomH - f.sill);
    } else if (key === 'height') {
        const roomH = b.height || window._roomHeight || 270;
        const cur = _roomWallFeatureDims(f, b);
        f.height = Math.max(10, Math.min(roomH - cur.sill, value));
        f.sill = cur.sill;
    }
    _roomOpeningsChanged();
};

window._roomWallFeaturesChanged = _roomOpeningsChanged;

/** `floor`: the room floor mesh, its size and its back-left corner, so niche floors continue its planks. */
function _buildRoomWallFeatures(rg, makeWallMat, roomH, floor) {
    const b = window._roomBounds;
    if (!b) return;
    window._getRoomWallFeaturePoses(b).forEach(function(f) {
        const sill = f.sill || 0;
        const h = Math.max(10, Math.min(roomH - sill, f.height || (roomH - sill)));
        const midY = sill + h / 2;
        if (f.type === 'niche' && floor && sill < 1) {
            const geo = new THREE.PlaneGeometry(f.maxX - f.minX, f.maxZ - f.minZ);
            geo.rotateX(-Math.PI / 2);
            geo.translate((f.minX + f.maxX) / 2, 0.05, (f.minZ + f.maxZ) / 2);
            // Same UV mapping as the room floor plane (u along +x, v toward −z), extended past its edges
            const pos = geo.attributes.position, uv = geo.attributes.uv;
            for (let i = 0; i < pos.count; i++) {
                uv.setXY(i, (pos.getX(i) - floor.minX) / floor.w, (floor.maxZ - pos.getZ(i)) / floor.d);
            }
            const m = new THREE.Mesh(geo, floor.mesh.material);
            m.receiveShadow = true;
            m.userData._roomOwned = true;
            m.userData.roomPart = 'wall-feature';
            rg.add(m);
        }
        const g = new THREE.Group();
        _placeOnRoomWall(g, f.wall, f.cx, f.cz);
        const add = function(geo, mat, x, y, z, ry, rx) {
            const m = new THREE.Mesh(geo, mat);
            m.position.set(x, y, z);
            if (ry) m.rotation.y = ry;
            if (rx) m.rotation.x = rx;
            m.castShadow = true;
            m.receiveShadow = true;
            m.userData._roomOwned = true;
            m.userData.roomPart = 'wall-feature';
            g.add(m);
        };
        if (f.type === 'pillar') {
            add(new THREE.BoxGeometry(f.width, h, f.depth), makeWallMat(f.width, h), 0, midY, f.depth / 2);
        } else {
            // Recess faces looking into the room: back, both sides (and floor when sill≈0)
            add(new THREE.PlaneGeometry(f.width, h), makeWallMat(f.width, h), 0, midY, -f.depth);
            add(new THREE.PlaneGeometry(f.depth, h), makeWallMat(f.depth, h), -f.width / 2, midY, -f.depth / 2, Math.PI / 2);
            add(new THREE.PlaneGeometry(f.depth, h), makeWallMat(f.depth, h), f.width / 2, midY, -f.depth / 2, -Math.PI / 2);
            if (sill > 0.5) {
                // Raised niche: floor of the recess at sill height
                add(new THREE.PlaneGeometry(f.width, f.depth), makeWallMat(f.width, f.depth), 0, sill, -f.depth / 2, 0, -Math.PI / 2);
            }
            if (sill + h < roomH - 0.5) {
                // Ceiling of a partial-height niche
                add(new THREE.PlaneGeometry(f.width, f.depth), makeWallMat(f.width, f.depth), 0, sill + h, -f.depth / 2, 0, Math.PI / 2);
            }
        }
        rg.add(g);
    });
}

/** Plane geometry (w×h, facing +Z, UV 0..1) with rectangular holes {x0,x1,y0,y1} in local coords. */
/**
 * Painted-wall falloff the scene lights can't produce: the inner corners, the floor line and the ceiling
 * line sit in soft shade and the wall dims slightly away from the ceiling spots. Works on the wall's
 * local plane (centred, x along the wall, y up), so it needs the wall size.
 */
function _roomWallShading(mat, wallW, wallH) {
    mat.onBeforeCompile = function(sh) {
        sh.uniforms.wallHalf = { value: new THREE.Vector2(wallW / 2, wallH / 2) };
        sh.vertexShader = 'varying vec2 vWallP;\n' + sh.vertexShader.replace(
            '#include <begin_vertex>', '#include <begin_vertex>\n\tvWallP = position.xy;');
        sh.fragmentShader = 'uniform vec2 wallHalf;\nvarying vec2 vWallP;\n' + sh.fragmentShader.replace(
            '#include <emissivemap_fragment>', [
                '#include <emissivemap_fragment>',
                // Soft ambient occlusion only — keep silk paint reading smooth, not chalky plaster
                '\tfloat wallCorner = min( vWallP.x + wallHalf.x, wallHalf.x - vWallP.x );',
                '\tfloat wallUp = clamp( ( vWallP.y + wallHalf.y ) / ( 2.0 * wallHalf.y ), 0.0, 1.0 );',
                '\tfloat wallShade = mix( 0.94, 1.0, smoothstep( 0.0, 0.9, wallUp ) )',
                '\t\t* ( 1.0 - 0.07 * exp( -wallCorner / 55.0 ) )',
                '\t\t* ( 1.0 - 0.04 * exp( -( vWallP.y + wallHalf.y ) / 35.0 ) )',
                '\t\t* ( 1.0 - 0.05 * exp( -( wallHalf.y - vWallP.y ) / 40.0 ) );',
                '\tdiffuseColor.rgb *= wallShade;',
                '\ttotalEmissiveRadiance *= wallShade;'
            ].join('\n'));
    };
    mat.customProgramCacheKey = function() { return 'roomWallShadeSilk1'; };
}

function _roomWallGeometry(w, h, holes) {
    if (!holes || !holes.length) return new THREE.PlaneGeometry(w, h);
    const hw = w / 2, hh = h / 2;
    const clipped = holes.map(function(o) {
        return {
            x0: Math.max(-hw, Math.min(hw, o.x0)), x1: Math.max(-hw, Math.min(hw, o.x1)),
            y0: Math.max(-hh, Math.min(hh, o.y0)), y1: Math.max(-hh, Math.min(hh, o.y1))
        };
    }).filter(function(o) { return o.x1 - o.x0 > 0.5 && o.y1 - o.y0 > 0.5; });
    if (!clipped.length) return new THREE.PlaneGeometry(w, h);
    const xs = [-hw, hw];
    clipped.forEach(function(o) { xs.push(o.x0, o.x1); });
    xs.sort(function(a, c) { return a - c; });
    const pos = [], uv = [], nrm = [], idx = [];
    function quad(xa, xb, ya, yb) {
        const base = pos.length / 3;
        [[xa, ya], [xb, ya], [xa, yb], [xb, yb]].forEach(function(p) {
            pos.push(p[0], p[1], 0);
            nrm.push(0, 0, 1);
            uv.push((p[0] + hw) / w, (p[1] + hh) / h);
        });
        idx.push(base, base + 1, base + 2, base + 2, base + 1, base + 3);
    }
    for (let i = 0; i < xs.length - 1; i++) {
        const xa = xs[i], xb = xs[i + 1];
        if (xb - xa < 1e-3) continue;
        const xm = (xa + xb) / 2;
        const cuts = clipped.filter(function(o) { return o.x0 <= xm && o.x1 >= xm; })
            .map(function(o) { return [o.y0, o.y1]; })
            .sort(function(a, c) { return a[0] - c[0]; });
        let y = -hh;
        cuts.forEach(function(c) {
            if (c[0] > y + 1e-3) quad(xa, xb, y, c[0]);
            y = Math.max(y, c[1]);
        });
        if (hh > y + 1e-3) quad(xa, xb, y, hh);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    return geo;
}

/**
 * Holes in local coords of a wall mesh built with `_roomWallGeometry`.
 * back: rotation 0; left: +π/2 (local X = world −Z); right: −π/2 (local X = world +Z).
 */
function _roomWallHoles(wall, openings, centerX, centerZ, roomH) {
    return (openings || []).filter(function(o) { return o.wall === wall; }).map(function(o) {
        let lx;
        if (wall === 'back') lx = o.cx - centerX;
        else if (wall === 'front') lx = centerX - o.cx; // wall faces −Z (rot Y=π) → local +X = world −X
        else if (wall === 'left') lx = -(o.cz - centerZ);
        else lx = o.cz - centerZ; // right
        return {
            x0: lx - o.width / 2, x1: lx + o.width / 2,
            y0: o.bottom - roomH / 2, y1: o.top - roomH / 2
        };
    });
}

let _roomSkyTex = null;
function _getRoomSkyTexture() {
    if (_roomSkyTex) return _roomSkyTex;
    const c = document.createElement('canvas');
    c.width = 4; c.height = 128;
    const ctx = c.getContext('2d');
    const g = ctx.createLinearGradient(0, 0, 0, 128);
    g.addColorStop(0, '#9fcbf0');
    g.addColorStop(0.6, '#d6ebfa');
    g.addColorStop(1, '#eef6fb');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 4, 128);
    _roomSkyTex = new THREE.CanvasTexture(c);
    return _roomSkyTex;
}

function _placeOnRoomWall(group, wall, cx, cz) {
    group.position.set(cx, 0, cz);
    group.rotation.y = _roomWallRotY(wall);
}

function _buildRoomDoorMeshes(rg) {
    window._roomDoorMesh = null;
    window._roomDoorMeshes = [];
    if (!rg) return;
    window._getRoomDoorPoses().forEach(function(pose) {
        const mesh = _buildRoomDoorMesh(rg, pose);
        window._roomDoorMeshes.push(mesh);
        if (pose.id === 'room-door') window._roomDoorMesh = mesh;
    });
}

function _buildRoomDoorMesh(rg, pose) {
    if (!pose || !rg) return null;
    const propId = pose.id || 'room-door';
    const doorW = pose.width;
    const doorH = pose.height;
    const frameT = 5;
    const frameD = 14;
    const leafT = 4;
    const openAngle = Math.PI * 0.28;

    const frameMat = new THREE.MeshStandardMaterial({ color: 0xf2f2ef, roughness: 0.6, metalness: 0.02 });
    const leafMat = new THREE.MeshStandardMaterial({ color: 0xfbfbf9, roughness: 0.5, metalness: 0.02 });
    const panelMat = new THREE.MeshStandardMaterial({ color: 0xf0f0ec, roughness: 0.55, metalness: 0.02 });
    const handleMat = new THREE.MeshStandardMaterial({ color: 0xb8b8b8, metalness: 0.8, roughness: 0.3, envMap: window._studioEnvMap });

    // Local frame: +X = right seen from inside, +Z = into the room, origin on the wall plane.
    const group = new THREE.Group();
    group.userData.roomProp = propId;

    const leftJamb = new THREE.Mesh(new THREE.BoxGeometry(frameT, doorH, frameD), frameMat);
    const rightJamb = new THREE.Mesh(new THREE.BoxGeometry(frameT, doorH, frameD), frameMat);
    const head = new THREE.Mesh(new THREE.BoxGeometry(doorW + frameT * 2, frameT, frameD), frameMat);
    leftJamb.position.set(-doorW / 2 - frameT / 2, doorH / 2, 0);
    rightJamb.position.set(doorW / 2 + frameT / 2, doorH / 2, 0);
    head.position.set(0, doorH + frameT / 2, 0);
    group.add(leftJamb, rightJamb, head);

    const hingeRight = pose.hinge === 'right';
    const dirX = hingeRight ? -1 : 1;           // leaf extends from hinge toward the other jamb
    const swingSign = pose.swing === 'out' ? -1 : 1;
    const hinge = new THREE.Group();
    hinge.position.set(hingeRight ? doorW / 2 : -doorW / 2, 0, 0);
    // rotation.y = φ maps local (dirX,0) to z = −dirX·sin φ → choose φ so the leaf swings toward swingSign·Z
    hinge.rotation.y = -dirX * swingSign * openAngle;

    const leafW = doorW - 1;
    const leaf = new THREE.Mesh(new THREE.BoxGeometry(leafW, doorH - 2, leafT), leafMat);
    leaf.position.set(dirX * leafW / 2, doorH / 2, 0);
    leaf.castShadow = true;
    hinge.add(leaf);

    // Raised panels on both faces
    [1, -1].forEach(function(face) {
        [[doorH * 0.70, doorH * 0.38], [doorH * 0.27, doorH * 0.36]].forEach(function(pp) {
            const panel = new THREE.Mesh(new THREE.BoxGeometry(leafW * 0.68, pp[1], 0.8), panelMat);
            panel.position.set(dirX * leafW / 2, pp[0], face * (leafT / 2 + 0.4));
            hinge.add(panel);
        });
        const handle = new THREE.Mesh(new THREE.BoxGeometry(12, 2.2, 2.5), handleMat);
        handle.position.set(dirX * (leafW - 12), doorH * 0.47, face * (leafT / 2 + 2));
        hinge.add(handle);
        const rose = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 2.6, 1, 16), handleMat);
        rose.rotation.x = Math.PI / 2;
        rose.position.set(dirX * (leafW - 7), doorH * 0.47, face * (leafT / 2 + 0.5));
        hinge.add(rose);
    });
    group.add(hinge);

    // Neutral "corridor" behind the opening so an outward-opening leaf reads against something
    if (pose.wall !== 'front') {
        const back = new THREE.Mesh(
            new THREE.PlaneGeometry(doorW + 160, doorH + 60),
            new THREE.MeshStandardMaterial({ color: 0xe6e2dc, roughness: 0.95 })
        );
        back.position.set(0, (doorH + 60) / 2, -120);
        group.add(back);
    }

    _placeOnRoomWall(group, pose.wall, pose.cx, pose.cz);
    group.userData.roomWall = pose.wall;
    group.traverse(function(child) {
        if (child.isMesh) {
            child.userData.roomProp = propId;
            child.userData.roomWall = pose.wall;
        }
    });
    rg.add(group);
    return group;
}

function _buildRoomWindowMeshes(rg) {
    window._roomWindowMeshes = [];
    window._roomDaylightPts = [];
    if (!rg || typeof window._getRoomWindowPoses !== 'function') return;
    const frameMat = new THREE.MeshStandardMaterial({ color: 0xf4f4f2, roughness: 0.5, metalness: 0.05 });
    const glassMat = new THREE.MeshStandardMaterial({
        color: 0xd8ecf8, roughness: 0.08, metalness: 0.2, transparent: true, opacity: 0.22, depthWrite: false
    });
    window._getRoomWindowPoses().forEach(function(p) {
        const w = p.width, h = p.height, sill = p.sill;
        const fT = 6, fD = 14;
        const group = new THREE.Group();
        group.userData.roomProp = p.id;

        const top = new THREE.Mesh(new THREE.BoxGeometry(w, fT, fD), frameMat);
        top.position.set(0, sill + h - fT / 2, 0);
        const bot = new THREE.Mesh(new THREE.BoxGeometry(w, fT, fD), frameMat);
        bot.position.set(0, sill + fT / 2, 0);
        const l = new THREE.Mesh(new THREE.BoxGeometry(fT, h, fD), frameMat);
        l.position.set(-w / 2 + fT / 2, sill + h / 2, 0);
        const r = new THREE.Mesh(new THREE.BoxGeometry(fT, h, fD), frameMat);
        r.position.set(w / 2 - fT / 2, sill + h / 2, 0);
        group.add(top, bot, l, r);
        if (w >= 100) {
            const mid = new THREE.Mesh(new THREE.BoxGeometry(fT * 0.8, h - fT * 2, fD * 0.7), frameMat);
            mid.position.set(0, sill + h / 2, 0);
            group.add(mid);
        }
        const ledge = new THREE.Mesh(new THREE.BoxGeometry(w + 10, 3, 18), frameMat);
        ledge.position.set(0, sill - 1.5, 6);
        group.add(ledge);

        const glass = new THREE.Mesh(new THREE.PlaneGeometry(w - fT * 2, h - fT * 2), glassMat);
        glass.position.set(0, sill + h / 2, 0);
        group.add(glass);

        if (p.wall !== 'front') {
            const sky = new THREE.Mesh(
                new THREE.PlaneGeometry(w, h),
                new THREE.MeshBasicMaterial({ map: _getRoomSkyTexture() })
            );
            sky.position.set(0, sill + h / 2, -fD / 2 - 0.5);
            group.add(sky);
        }

        _placeOnRoomWall(group, p.wall, p.cx, p.cz);
        group.userData.roomWall = p.wall;
        group.traverse(function(child) {
            if (child.isMesh) {
                child.userData.roomProp = p.id;
                child.userData.roomWall = p.wall;
            }
        });
        rg.add(group);
        window._roomWindowMeshes.push(group);
        _addRoomWindowDaylight(rg, p);
    });
}

// Sun slanting in through the windows: 40° above the horizon, a little off the wall normal
const _SUN_ELEV = 40 * Math.PI / 180;
const _SUN_SKEW = 0.3;

/** Where the sun for window `p` sits (window._roomDaylightPts, room coordinates): outside, aimed through the glass. */
function _addRoomWindowDaylight(rg, p) {
    const n = _roomWallNormal(p.wall);
    const hl = Math.hypot(1, _SUN_SKEW);
    const hx = (n.x + n.z * _SUN_SKEW) / hl, hz = (n.z - n.x * _SUN_SKEW) / hl;
    const c = Math.cos(_SUN_ELEV), s = Math.sin(_SUN_ELEV);
    const cy = p.sill + p.height / 2;
    const back = 320, ahead = cy / s;
    window._roomDaylightPts.push({
        pos: { x: p.cx - hx * c * back, y: cy + s * back, z: p.cz - hz * c * back },
        target: { x: p.cx + hx * c * ahead, y: 0, z: p.cz + hz * c * ahead }
    });
}
window._addCustomRoomItem = function(opts) {
    opts = opts || {};
    const b = window._roomBounds;
    const name = String(opts.name || 'פריט').trim() || 'פריט';
    const w = Math.max(10, Math.min(400, parseInt(opts.w, 10) || 80));
    const d = Math.max(10, Math.min(400, parseInt(opts.d, 10) || 60));
    const h = Math.max(10, Math.min(300, parseInt(opts.h, 10) || 75));
    window._customRoomItemSeq = (window._customRoomItemSeq || 0) + 1;
    const id = 'custom-' + window._customRoomItemSeq;
    const colors = window._CUSTOM_ITEM_COLORS || [0xdce4ef];
    const color = colors[(window._customRoomItemSeq - 1) % colors.length];
    let cx = b ? (b.leftX + b.rightX) / 2 : 250;
    let cz = b ? (b.backZ + b.frontZ) / 2 : 250;
    if (b) {
        cx = Math.max(b.leftX + w / 2, Math.min(b.rightX - w / 2, cx));
        cz = Math.max(b.backZ + d / 2, Math.min(b.frontZ - d / 2, cz));
    }
    window._customRoomItems.push({
        id: id, name: name, w: w, d: d, h: h,
        x: cx, z: cz, rotation: 0, color: color
    });
    if (typeof window._closeCustomRoomItemModal === 'function') {
        window._closeCustomRoomItemModal();
    }
    if (typeof window._roomPlanFurnitureChanged === 'function') {
        window._roomPlanFurnitureChanged();
    } else if (typeof _buildRoom === 'function') {
        _buildRoom();
    }
    if (typeof window._updateRoomPropsUI === 'function') window._updateRoomPropsUI();
};

function _customRoomItemChanged() {
    if (typeof window._roomPlanFurnitureChanged === 'function') {
        window._roomPlanFurnitureChanged();
    } else if (typeof _buildRoom === 'function') {
        _buildRoom();
    }
    if (typeof window._updateRoomPropsUI === 'function') window._updateRoomPropsUI();
}

window._removeCustomRoomItem = function(id) {
    const before = window._customRoomItems.length;
    window._customRoomItems = window._customRoomItems.filter(function(item) { return item.id !== id; });
    if (window._customRoomItems.length === before) return;
    if (window._roomPlanSelected === id) window._roomPlanSelected = null;
    _customRoomItemChanged();
};

window._rotateCustomRoomItem = function(id) {
    const item = window._customRoomItems.find(function(it) { return it.id === id; });
    if (!item) return;
    item.rotation = ((item.rotation || 0) + 90) % 360;
    const b = window._roomBounds;
    if (b) {
        const side = Math.round(item.rotation / 90) % 2 === 1;
        const hw = (side ? item.d : item.w) / 2, hd = (side ? item.w : item.d) / 2;
        item.x = Math.max(b.leftX + hw, Math.min(b.rightX - hw, item.x));
        item.z = Math.max(b.backZ + hd, Math.min(b.frontZ - hd, item.z));
    }
    _customRoomItemChanged();
};

// ── Office Chair GLB ─────────────────────────────────────────────────────────
window._CHAIR_OPTIONS = [
    { id: 'chair1', path: 'images/office_chair.glb',  shortName: 'משרדי',  targetHeightCm: 120 },
    { id: 'chair2', path: 'images/office_chair2.glb', shortName: 'שרפרף', targetHeightCm: 50 }
];
window._chairVariantIdx = window._chairVariantIdx || 0;
window._chairModels     = {};   // id → { group, autoScale }
window._chairGroup      = null; // active variant (backward compat)
window._chairAutoScale  = null;
window._chairVisible    = window._chairVisible !== false;
window._chairMesh       = null;

function _prepareChairGroup(grp, targetH) {
    grp.traverse(function(child) {
        if (child.isMesh) {
            child.castShadow = true;
            child.receiveShadow = true;
            if (child.material) {
                const mats = Array.isArray(child.material) ? child.material : [child.material];
                mats.forEach(function(mat) {
                    if (mat.transparent && mat.opacity < 0.95) {
                        mat.transparent = false;
                        mat.opacity = 1;
                    }
                });
            }
        }
    });
    const box = new THREE.Box3().setFromObject(grp);
    const size = new THREE.Vector3();
    box.getSize(size);
    const h = targetH || 120;
    const autoScale = size.y > 0 ? h / size.y : 100;
    return { group: grp, autoScale: autoScale };
}

function _getActiveChairModel() {
    const opt = window._CHAIR_OPTIONS[window._chairVariantIdx || 0];
    return opt ? window._chairModels[opt.id] : null;
}

function _isStoolVariant() {
    const opt = window._CHAIR_OPTIONS[window._chairVariantIdx || 0];
    return opt && opt.id === 'chair2';
}

function _syncActiveChairRefs() {
    const m = _getActiveChairModel();
    window._chairGroup = m ? m.group : null;
    window._chairAutoScale = m ? m.autoScale : null;
}

window._cycleChairVariant = function() {
    const n = window._CHAIR_OPTIONS.length;
    if (n <= 1) return;
    window._chairVariantIdx = ((window._chairVariantIdx || 0) + 1) % n;
    _syncActiveChairRefs();
    if (typeof window._roomPlanFurnitureChanged === 'function') {
        window._roomPlanFurnitureChanged();
    } else {
        if (typeof _buildRoom === 'function') _buildRoom();
    }
    if (typeof window._updateRoomPropsUI === 'function') window._updateRoomPropsUI();
};

(function _loadChairs() {
    if (typeof THREE.GLTFLoader === 'undefined') { setTimeout(_loadChairs, 200); return; }
    const loader = new THREE.GLTFLoader();
    let pending = window._CHAIR_OPTIONS.length;

    window._CHAIR_OPTIONS.forEach(function(opt, idx) {
        loader.load(opt.path, function(gltf) {
            window._chairModels[opt.id] = _prepareChairGroup(gltf.scene, opt.targetHeightCm);
            pending--;
            const activeOpt = window._CHAIR_OPTIONS[window._chairVariantIdx || 0];
            if (activeOpt && activeOpt.id === opt.id) _syncActiveChairRefs();
            if (pending === 0 && window._roomVisible && typeof _buildRoom === 'function') _buildRoom();
        }, undefined, function(err) {
            console.warn(opt.path + ' load error:', err);
            pending--;
        });
    });
})();

// ── Laptop GLB ───────────────────────────────────────────────────────────────
// Loaded once; placed on top of the desk surface when room is shown.
window._laptopGroup     = null;
window._laptopAutoScale = null;
window._laptopYOffset   = window._laptopYOffset !== undefined ? window._laptopYOffset : -5;  // manual Y correction (cm): -5 snaps laptop to desk surface
window._laptopMeshRef   = null;  // live reference to the placed laptop clone for real-time Y updates
window._laptopBaseY     = 0;     // Y position before offset is applied (set each _buildRoom call)

(function _loadLaptop() {
    if (typeof THREE.GLTFLoader === 'undefined') { setTimeout(_loadLaptop, 200); return; }
    const loader = new THREE.GLTFLoader();
    loader.load('images/laptop.glb', function(gltf) {
        const grp = gltf.scene;

        grp.traverse(function(child) {
            if (child.isMesh) {
                child.castShadow = true;
                child.receiveShadow = true;
                if (child.material) {
                    const mats = Array.isArray(child.material) ? child.material : [child.material];
                    mats.forEach(function(mat) {
                        // Fix transparent materials
                        if (mat.transparent && mat.opacity < 0.95) {
                            mat.transparent = false;
                            mat.opacity = 1;
                        }
                        // The GLB uses a single shared material with metalness=1, roughness=1
                        // which appears black. Override to aluminum: silver color, low roughness.
                        // Keep existing maps (color map, normal map, roughness map) intact.
                        mat.color.setHex(0xf0f0f0);   // light silver-gray base color
                        mat.metalness = 0.55;
                        mat.roughness = 0.18;
                        mat.emissive.setHex(0x000000); // remove emissive glow from body
                        mat.emissiveIntensity = 0;
                        if (window._hdrEnvMap) { mat.envMap = window._hdrEnvMap; }
                        mat.envMapIntensity = 1.0;
                        mat.needsUpdate = true;
                    });
                }
            }
        });

        // Scale by width: target 35cm (typical laptop width)
        const box = new THREE.Box3().setFromObject(grp);
        const size = new THREE.Vector3();
        box.getSize(size);
        const maxHoriz = Math.max(size.x, size.z);
        window._laptopAutoScale = maxHoriz > 0 ? 35 / maxHoriz : 1;
        window._laptopGroup = grp;
        if (window._roomVisible && typeof _buildRoom === 'function') _buildRoom();
    }, undefined, function(err) { console.warn('laptop.glb load error:', err); });
})();

// Returns active corner-desk config (linear state.corner or wing.corner), or null.
function _getActiveCornerDesk() {
    if (state.corner && state.corner.side !== 'none' && state.corner.type === 'desk') return state.corner;
    const wing = state.wings && state.wings.center;
    if (wing && wing.corner && wing.corner.side !== 'none' && wing.corner.type === 'desk') return wing.corner;
    return null;
}

// World-space placement for corner desk surface (matches buildCornerUnit geometry).
function _getCornerDeskPlacement() {
    const corner = _getActiveCornerDesk();
    if (!corner) return null;
    const cabOffX = cabinetGroup.position.x || 0;
    const wing = state.wings && state.wings.center;
    const mainW = (wing && wing.width) || state.width || 160;
    const bodyD = (wing && wing.depth) || state.depth || 54;
    const sign = corner.side === 'right' ? 1 : -1;
    const cuW = corner.width || 60;
    const cuD = corner.depth || bodyD;
    const deskH = corner.height || 75;
    const standalone = state.presetId === 'corner-unit';
    const cuCenterX = standalone ? 0 : sign * (mainW / 2 - cuD / 2);
    const cuCenterZ = standalone ? 0 : bodyD / 2 + cuW / 2;
    return { cabOffX, cuCenterX, cuCenterZ, deskH, sign, cuW, cuD };
}

/** Cabinet display height when columns may be empty (e.g. writing desk). */
function _wingCabinetHeight(wing, fallback) {
    if (!wing) return fallback != null ? fallback : 240;
    if (wing.columns && wing.columns.length > 0) {
        const maxH = Math.max(...wing.columns.map(c => c.height || 0));
        if (Number.isFinite(maxH) && maxH > 0) return maxH;
    }
    if (wing.writingDesk && wing.writingDesk.height != null) return wing.writingDesk.height;
    if (wing.globalHeight != null) return wing.globalHeight;
    return fallback != null ? fallback : 240;
}

// Returns {x, y, z} for laptop placement on desk surface, or null if no desk.
function _getLaptopPos() {
    const cabOffX = cabinetGroup.position.x || 0;
    const laptopZ = 0;

    // Desk-relative (cabinet frame); room walls are in room coordinates, so no wall clamp here
    const _clampX = (x) => x;

    const wing = state.wings && state.wings.center;

    // 0. Standalone writing desk
    if (state.presetId === 'writing-desk' && wing) {
        const wd = wing.writingDesk || {};
        const deskH = wd.height != null ? wd.height : 75;
        return { x: _clampX(cabOffX), y: deskH, z: laptopZ };
    }
    // 0b. Standalone corner desk (rotated to face the front like a writing desk)
    if (state.presetId === 'corner-unit') {
        const cd = _getActiveCornerDesk();
        return cd ? { x: _clampX(cabOffX), y: cd.height || 75, z: laptopZ } : null;
    }

    // 1. Side desk
    if (wing && wing.desk && wing.desk.side !== 'none') {
        const dSide  = wing.desk.side;
        const dW     = wing.desk.width || 100;
        const cabW   = wing.width || state.width || 160;
        const deskH  = wing.desk.height || state.desk && state.desk.height || 75;
        const rawX   = dSide === 'right'
            ? cabOffX + cabW / 2 + dW / 2
            : cabOffX - cabW / 2 - dW / 2;
        return { x: _clampX(rawX), y: deskH, z: laptopZ };
    }

    // 2. Internal desk column
    const cols = wing ? wing.columns : (state.columns || []);
    if (cols && cols.length) {
        let currentX = cabOffX - (wing ? wing.width : (state.width || 160)) / 2;
        for (let i = 0; i < cols.length; i++) {
            const col = cols[i];
            if (col.type === 'desk') {
                const colCenterX = currentX + col.width / 2;
                const deskH = col.deskHeight || 75;
                return { x: _clampX(colCenterX), y: deskH, z: laptopZ };
            }
            currentX += col.width;
        }
    }

    // 3. Corner desk — rotate so screen faces the user (same side as chair)
    const cp = _getCornerDeskPlacement();
    if (cp) {
        return {
            x: _clampX(cp.cabOffX + cp.cuCenterX),
            y: cp.deskH,
            z: cp.cuCenterZ,
            rotY: cp.sign === -1 ? Math.PI / 2 : -Math.PI / 2
        };
    }

    return null;
}

// Compute where to place the chair (world-space X, Z, rotY) based on current desk config.
// Returns {x, z, rotY, deskFrontZ?, deskPlaneX?, corner?} or null if no desk is present.
function _getChairPos() {
    if (window._chairPosOverride) {
        const o = window._chairPosOverride;
        return {
            x: o.x,
            z: o.z,
            rotY: o.rotY !== undefined ? o.rotY : -Math.PI / 2,
            deskFrontZ: o.deskFrontZ
        };
    }
    const cabD = state.wings && state.wings.center ? (state.wings.center.depth || 54) : (state.depth || 54);
    const cabOffX = cabinetGroup.position.x || 0;
    const isStool = _isStoolVariant();
    const chairZ = isStool ? cabD / 2 : cabD / 2 + 33;
    const deskFrontZ = cabD / 2;

    // Desk-relative (cabinet frame); room walls are in room coordinates, so no wall clamp here
    const _clampX = (x) => x;

    // 1. Side desk (wing.desk.side !== 'none')
    const wing = state.wings && state.wings.center;

    // 0. Standalone writing desk
    if (state.presetId === 'writing-desk' && wing) {
        return { x: _clampX(cabOffX), z: chairZ, rotY: -Math.PI / 2, deskFrontZ: deskFrontZ };
    }
    if (state.presetId === 'corner-unit') {
        return _getActiveCornerDesk() ? { x: _clampX(cabOffX), z: chairZ, rotY: -Math.PI / 2, deskFrontZ: deskFrontZ } : null;
    }

    if (wing && wing.desk && wing.desk.side !== 'none') {
        const dSide = wing.desk.side;
        const dW    = wing.desk.width || 100;
        const cabW  = wing.width || state.width || 160;
        const rawX  = dSide === 'right'
            ? cabOffX + cabW / 2 + dW / 2
            : cabOffX - cabW / 2 - dW / 2;
        return { x: _clampX(rawX), z: chairZ, rotY: -Math.PI / 2, deskFrontZ: deskFrontZ };
    }

    // 2. Internal desk column
    const cols = wing ? wing.columns : (state.columns || []);
    if (cols && cols.length) {
        let currentX = cabOffX - (wing ? wing.width : (state.width || 160)) / 2;
        for (let i = 0; i < cols.length; i++) {
            const col = cols[i];
            if (col.type === 'desk') {
                const colCenterX = currentX + col.width / 2;
                return { x: _clampX(colCenterX), z: chairZ, rotY: -Math.PI / 2, deskFrontZ: deskFrontZ };
            }
            currentX += col.width;
        }
    }

    // 3. Corner desk — sit beside desk, face opening + laptop
    const cp = _getCornerDeskPlacement();
    if (cp) {
        const chairOffset = isStool ? 21 : 42;
        const rawX = cp.cabOffX + cp.cuCenterX + (-cp.sign) * chairOffset;
        const rotY = cp.sign === -1 ? 0 : Math.PI;
        return {
            x: _clampX(rawX),
            z: cp.cuCenterZ,
            rotY: rotY,
            corner: true,
            deskCenterZ: cp.cuCenterZ,
            deskPlaneX: cp.cabOffX + cp.cuCenterX + (-cp.sign) * (cp.cuD / 2)
        };
    }

    return null;
}

// Stool: align bbox center on desk front plane so half is under desk, half outside.
function _alignStoolHalfUnderDesk(chair, cp) {
    if (!_isStoolVariant() || !cp) return;
    chair.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(chair);
    const cx = (box.min.x + box.max.x) / 2;
    const cz = (box.min.z + box.max.z) / 2;
    if (cp.corner) {
        if (cp.deskCenterZ != null) chair.position.z += cp.deskCenterZ - cz;
        if (cp.deskPlaneX != null) {
            chair.updateMatrixWorld(true);
            const box2 = new THREE.Box3().setFromObject(chair);
            const cx2 = (box2.min.x + box2.max.x) / 2;
            chair.position.x += cp.deskPlaneX - cx2;
        }
    } else if (cp.deskFrontZ != null) {
        chair.position.z += cp.deskFrontZ - cz;
    }
}

// Snap any bed edge that is near a room wall flush to that wall (persists through width changes).
const _BED_WALL_SNAP = 35; // cm — edge within this distance is treated as "at wall"

function _snapBedNearWalls(bed, bp) {
    const b = window._roomBounds;
    if (!b || !bed || !bp) return;

    bed.updateMatrixWorld(true);
    let box = new THREE.Box3().setFromObject(bed);
    let moved = false;

    if (Math.abs(box.max.x - b.rightX) < _BED_WALL_SNAP) {
        bed.position.x += b.rightX - box.max.x;
        moved = true;
    } else if (Math.abs(box.min.x - b.leftX) < _BED_WALL_SNAP) {
        bed.position.x += b.leftX - box.min.x;
        moved = true;
    }

    if (moved) {
        bed.updateMatrixWorld(true);
        box = new THREE.Box3().setFromObject(bed);
    }

    if (Math.abs(box.max.z - b.frontZ) < _BED_WALL_SNAP) {
        bed.position.z += b.frontZ - box.max.z;
        moved = true;
    } else if (Math.abs(box.min.z - b.backZ) < _BED_WALL_SNAP) {
        bed.position.z += b.backZ - box.min.z;
        moved = true;
    }

    if (moved) {
        box = new THREE.Box3().setFromObject(bed);
        const c = new THREE.Vector3();
        box.getCenter(c);
        bp.x = c.x;
        bp.z = c.z;
        window._bedPos = bp;
    }
}

window._getBedClampHalfExtents = function() {
    if (window._bedMesh) {
        const box = window._roomLocalBox(window._bedMesh);
        return {
            halfX: (box.max.x - box.min.x) / 2,
            halfZ: (box.max.z - box.min.z) / 2
        };
    }
    return { halfX: 100, halfZ: 100 };
};

window._cycleBedWidth = function() {
    const opts = window._BED_WIDTHS || [160, 140, 120, 90];
    const cur = window._bedWidthCm || 160;
    const i = opts.indexOf(cur);
    window._bedWidthCm = opts[(i + 1) % opts.length];
    if (typeof window._roomPlanFurnitureChanged === 'function') {
        window._roomPlanFurnitureChanged();
    } else {
        if (typeof _buildRoom === 'function') _buildRoom();
    }
    if (typeof window._updateRoomPropsUI === 'function') window._updateRoomPropsUI();
    if (typeof window._updateBedHandles === 'function') window._updateBedHandles();
};

function _markRoomFurnitureDirty() {
    window._isDirty = true;
    if (typeof window._scheduleProjectSave === 'function') window._scheduleProjectSave();
}

window._toggleBedVisible = function() {
    window._bedVisible = !window._bedVisible;
    _markRoomFurnitureDirty();
    if (typeof window._roomPlanFurnitureChanged === 'function') {
        window._roomPlanFurnitureChanged();
    } else {
        if (typeof _buildRoom === 'function') _buildRoom();
    }
    if (typeof window._updateRoomPropsUI === 'function') window._updateRoomPropsUI();
    if (typeof window._updateBedHandles === 'function') window._updateBedHandles();
};

window._toggleChairVisible = function() {
    window._chairVisible = !window._chairVisible;
    _markRoomFurnitureDirty();
    if (typeof window._roomPlanFurnitureChanged === 'function') {
        window._roomPlanFurnitureChanged();
    } else {
        if (typeof _buildRoom === 'function') _buildRoom();
    }
    if (typeof window._updateRoomPropsUI === 'function') window._updateRoomPropsUI();
};

window._toggleNightstandVisible = function() {
    window._nightstandVisible = !window._nightstandVisible;
    _markRoomFurnitureDirty();
    if (typeof window._roomPlanFurnitureChanged === 'function') {
        window._roomPlanFurnitureChanged();
    } else if (typeof _buildRoom === 'function') {
        _buildRoom();
    }
    if (typeof window._updateRoomPropsUI === 'function') window._updateRoomPropsUI();
};

window._toggleRoomDeskVisible = function() {
    window._roomDeskVisible = !window._roomDeskVisible;
    _markRoomFurnitureDirty();
    if (typeof window._roomPlanFurnitureChanged === 'function') {
        window._roomPlanFurnitureChanged();
    } else if (typeof _buildRoom === 'function') {
        _buildRoom();
    }
    if (typeof window._updateRoomPropsUI === 'function') window._updateRoomPropsUI();
};

function _placeRoomBoxFurniture(rg, cx, cz, w, d, h, rotDeg, color, propId) {
    const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(w, h, d),
        new THREE.MeshStandardMaterial({ color: color || 0xd4c4a8, roughness: 0.88, metalness: 0.02 })
    );
    mesh.rotation.y = ((rotDeg || 0) * Math.PI) / 180;
    mesh.position.set(cx, h / 2, cz);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.roomProp = propId;
    rg.add(mesh);
    return mesh;
}

window._updateRoomPropsUI = function() {
    const _syncToggleBtn = (id, show, hideLabel, showLabel, icon) => {
        const btn = document.getElementById(id);
        if (!btn) return;
        btn.classList.toggle('active', show);
        btn.innerHTML = show
            ? '<i class="fa-solid fa-' + icon + '"></i><span>' + hideLabel + '</span>'
            : '<i class="fa-solid fa-' + icon + '"></i><span>' + showLabel + '</span>';
    };
    const bedShow = window._bedVisible !== false;
    const chairShow = window._chairVisible !== false;
    _syncToggleBtn('room-btn-toggle-bed', bedShow, 'הסתר מיטה', 'הצג מיטה', 'bed');
    _syncToggleBtn('room-btn-toggle-chair', chairShow, 'הסתר כסא', 'הצג כסא', 'chair');
    const chairVarLbl = document.getElementById('room-chair-variant-label');
    if (chairVarLbl) {
        const opt = window._CHAIR_OPTIONS[window._chairVariantIdx || 0];
        chairVarLbl.textContent = opt ? opt.shortName : 'משרדי';
    }

    const widthLbl = document.getElementById('bed-width-label');
    if (widthLbl) widthLbl.textContent = (window._bedWidthCm || 160) + ' ס"מ';
    const tbWidth = document.getElementById('bed-tb-width-label');
    if (tbWidth) tbWidth.textContent = (window._bedWidthCm || 160);

    const roomEditable = (window._roomVisible && !window._roomIsBackdrop()) || state.viewMode === 'room-plan';
    const propsRow = document.getElementById('room-props-row');
    if (propsRow) propsRow.style.display = roomEditable ? '' : 'none';
    if (typeof window._syncRoomEditorChrome === 'function') {
        window._syncRoomEditorChrome();
    } else {
        const furnBar = document.getElementById('room-furniture-toolbar');
        if (furnBar) furnBar.style.display = roomEditable ? '' : 'none';
    }
};

// Rotate bed 90° clockwise on each call
window._rotateBed = function() {
    window._bedRotation = (window._bedRotation + 90) % 360;
    if (typeof window._roomPlanFurnitureChanged === 'function') {
        window._roomPlanFurnitureChanged();
    } else {
    if (typeof _buildRoom === 'function') _buildRoom();
    }
    if (typeof window._updateBedHandles === 'function') window._updateBedHandles();
};
(function _loadBed() {
    if (typeof THREE.GLTFLoader === 'undefined') {
        // GLTFLoader not yet available — retry after a short delay
        setTimeout(_loadBed, 200);
        return;
    }
    const loader = new THREE.GLTFLoader();
    loader.load('images/model-bed.glb?v=20261208c', function(gltf) {
        const raw = gltf.scene;
        // Tripo bed: headboard on local -X, length along +X. Plan/2D expect headboard on
        // local -Z (length along Z) — nest a -90° yaw so rotate/footprint stay in sync.
        raw.rotation.y = -Math.PI / 2;
        const grp = new THREE.Group();
        grp.add(raw);

        grp.traverse(function(child) {
            if (!child.isMesh) return;
            child.castShadow = true;
            child.receiveShadow = true;
            if (!child.material) return;
            const mats = Array.isArray(child.material) ? child.material : [child.material];
            mats.forEach(function(mat) {
                // Renderer is linear (r128 default). GLTF sRGB maps decode midtones into walnut.
                [mat.map, mat.emissiveMap].forEach(function(tex) {
                    if (!tex || THREE.LinearEncoding === undefined) return;
                    tex.encoding = THREE.LinearEncoding;
                    tex.needsUpdate = true;
                });
                // Keep the albedo close to natural oak (model texture), not darkened by env sheen.
                if (mat.color) mat.color.setRGB(1, 1, 1);
                mat.metalness = 0;
                if (mat.roughness == null || mat.roughness > 0.75) mat.roughness = 0.62;
                mat.envMapIntensity = 0.2;
                mat.needsUpdate = true;
            });
        });

        // Auto-compute scale: measure bounding box after yaw, then scale so the
        // longest horizontal dimension = 200cm (a typical bed length).
        grp.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(grp);
        const size = new THREE.Vector3();
        box.getSize(size);
        const maxDim = Math.max(size.x, size.z); // longest horizontal dimension
        console.log('[model-bed.glb] raw size:', size.x.toFixed(3), size.y.toFixed(3), size.z.toFixed(3));
        if (maxDim > 0) {
            const targetCm = 200;
            window._bedAutoScale = targetCm / maxDim;
        } else {
            window._bedAutoScale = 100;
        }
        // Shorter horizontal axis = bed width (for width-only scaling)
        window._bedWidthAxis = size.x <= size.z ? 'x' : 'z';
        console.log('[model-bed.glb] autoScale:', window._bedAutoScale.toFixed(3), 'widthAxis:', window._bedWidthAxis);

        window._bedGroup = grp;
        // Trigger a room rebuild so the bed appears immediately if room is visible
        if (window._roomVisible && typeof _buildRoom === 'function') _buildRoom();
        if (typeof window._updateBedHandles === 'function') window._updateBedHandles();
    }, undefined, function(err) {
        console.warn('model-bed.glb load error:', err);
    });
})();

// Repeat/offset variants of the room textures, kept so a rebuild does not re-upload the image to the GPU
const _roomTexCache = new Map();
function _roomTexVariant(base, rx, ry, ox, oy) {
    const key = base.uuid + '|' + rx.toFixed(4) + '|' + ry.toFixed(4) + '|' + ox.toFixed(4) + '|' + oy.toFixed(4);
    let t = _roomTexCache.get(key);
    if (!t) {
        if (_roomTexCache.size > 24) {
            _roomTexCache.forEach(function(v) { v.dispose(); });
            _roomTexCache.clear();
        }
        t = base.clone();
        t.needsUpdate = true;
        t.repeat.set(rx, ry);
        t.offset.set(ox, oy);
        _roomTexCache.set(key, t);
    }
    return t;
}

function _buildRoom() {
    const rg = window._roomGroup;
    rg.traverse(function(o) {
        if (!o.userData._roomOwned) return;
        if (o.geometry) o.geometry.dispose();
        // During a bed drag the walls wear shared stand-in materials (ui.js _stripRoomTextures)
        if (o.material && !Array.isArray(o.material) && !window._roomMatBackup) o.material.dispose();
    });
    while (rg.children.length > 0) rg.remove(rg.children[0]);
    window._shadowFlagsDirty = true;
    if (typeof window._requestRender === 'function') window._requestRender();
    const _inRoomPlan = !!(document.body && document.body.classList.contains('room-plan-mode'));
    if (state.viewMode === 'blueprint') { _roomDbg('skip: blueprint view'); return; }
    // Temporary non-room view inside תצוגת חדר (thumbnail / capture) — hide for this build only
    if (_inRoomPlan && state.viewMode !== 'room-plan') { _roomDbg('skip: temporary ' + state.viewMode + ' view inside room plan (capture)'); return; }
    // Skip rebuild during drag — room is hidden by buildCabinetDragging(), restored by _endDrag()
    if (window._isDragging) {
        if (_inRoomPlan) console.warn('[room] _buildRoom skipped: _isDragging is still true — room stays empty until the drag ends', window._roomDbgState());
        else _roomDbg('skip: dragging');
        return;
    }
    // Skip rebuild when room is toggled off by user
    if (window._roomVisible === false) {
        if (_inRoomPlan) console.warn('[room] _buildRoom skipped: _roomVisible is false inside room plan', window._roomDbgState());
        else _roomDbg('skip: room hidden');
        return;
    }
    // Hide room when in wing edit mode
    if (state.wingEditMode) {
        rg.visible = false;
        if (_inRoomPlan) console.warn('[room] _buildRoom hidden: wingEditMode is on inside room plan', window._roomDbgState());
        else _roomDbg('skip: wing edit mode');
        return;
    }
    rg.visible = true;
    _roomDbg('build');

    const wallT = 1;     // wall thickness (thin plane)

    // Room rectangle in room coordinates (back wall at z = 0). The open cabinet stays at the scene
    // origin; the room group is placed at the inverse of the cabinet's room pose at the end.
    rg.position.set(0, 0, 0);
    rg.rotation.set(0, 0, 0);
    rg.updateMatrixWorld(true);
    // Fit the shared space first, then snap closure gaps. A second magnet fit would pull
    // the 5 cm closure gap flush to the wall and leave the strip outside the room.
    if (typeof window._fitRoomHostAfterRoomResize === 'function') window._fitRoomHostAfterRoomResize();
    window._applyAutoClosurePose();
    if (typeof window._fitSpaceUnionInsideRoom === 'function') window._fitSpaceUnionInsideRoom();
    if (typeof window._syncRoomWidthMinUI === 'function') window._syncRoomWidthMinUI();
    const _rect = window._getRoomRect();
    const _hostPose = window._getRoomHostPose();
    const roomD = _rect.frontZ - _rect.backZ;
    const roomH = _rect.height;
    const leftWallX = _rect.leftX;
    const rightWallX = _rect.rightX;
    const roomW = rightWallX - leftWallX;
    const roomCenterX = (leftWallX + rightWallX) / 2;
    const backZ = _rect.backZ;

    window._roomBounds = {
        leftX:  leftWallX,
        rightX: rightWallX,
        backZ:  backZ,
        frontZ: backZ + roomD,
        height: roomH
    };

    // ── Texture helper: skip textures during drag for performance ──────────
    const _skipTex = !!window._roomTexDragging;

    // ── Materials ──────────────────────────────────────────────────────────
    // Interior paint: soft eggshell by default; Tambour picks get a smooth silk sheen (not roller plaster).
    const PLASTER_TILE_CM = 220;
    const _wallPaint = window._roomWallColor && window._roomWallColor.hex ? new THREE.Color(window._roomWallColor.hex) : null;
    const _wallSilk = !!_wallPaint;
    const makeWallMat = (wallW, wallH) => {
        // Emissive stands in for bounce light the scene lights don't model
        const mat = new THREE.MeshStandardMaterial({
            color: 0xfaf8f4,
            emissive: 0x0c0b0a,
            roughness: _wallSilk ? 0.38 : 0.62,
            metalness: 0.0,
            side: THREE.FrontSide
        });
        if (_wallPaint) {
            mat.color.copy(_wallPaint);
            mat.emissive.copy(_wallPaint).multiplyScalar(0.035);
        }
        _roomWallShading(mat, wallW, wallH);
        // Silk paint: no plaster normal. Default white: only a whisper of fine grain.
        if (!_skipTex && !_wallSilk && window._wallPlasterNormalTex) {
            mat.normalMap = _roomTexVariant(window._wallPlasterNormalTex, wallW / PLASTER_TILE_CM, wallH / PLASTER_TILE_CM, 0, 0);
            mat.normalScale.set(0.1, 0.1);
        }
        return mat;
    };
    const makeBrickMat = makeWallMat;

    // ── Floor ──────────────────────────────────────────────────────────────
    // Satin-lacquered oak: plank joints and grain in relief, gloss varying with the grain, and a blurred
    // reflection of the room. Relief/gloss maps share the color map's repeat.
    // Porcelain tiles (room-finishes.js) use a generated tile-block texture without the plank relief maps.
    const _floorTex = typeof window._roomFloorTexInfo === 'function' ? window._roomFloorTexInfo()
        : (window._woodFloorTex ? { map: window._woodFloorTex, wCm: 200, hCm: 200, parquet: true } : null);
    const floorMat = new THREE.MeshStandardMaterial({ color: 0xd4a96a, roughness: 0.8, metalness: 0.0 });
    if (!_skipTex && _floorTex) {
        floorMat.map = _roomTexVariant(_floorTex.map, roomW / _floorTex.wCm, roomD / _floorTex.hCm, 0, 0);
        floorMat.color.set(0xffffff);
        if (_floorTex.parquet && window._woodFloorNormalTex) {
            floorMat.normalMap = window._woodFloorNormalTex;
            floorMat.normalScale.set(0.7, 0.7);
        }
        if (_floorTex.parquet && _floorTex.matte) {
            floorMat.roughness = 0.9;
        } else if (_floorTex.parquet && window._woodFloorRoughTex) {
            floorMat.roughnessMap = window._woodFloorRoughTex;
            floorMat.roughness = 1.0;
        } else if (!_floorTex.parquet) {
            floorMat.roughness = _floorTex.roughness;
            // Very light slabs blow out under the room lights; a tint keeps the veining readable
            if (_floorTex.tint != null) floorMat.color.set(_floorTex.tint);
        }
        if (window._hdrEnvMap) {
            floorMat.envMap = window._hdrEnvMap;
            floorMat.envMapIntensity = _floorTex.env != null ? _floorTex.env : (_floorTex.matte ? 0.15 : 0.5);
        }
        window._floorReflectMaterial(floorMat);
    }
    const floorMesh = new THREE.Mesh(new THREE.PlaneGeometry(roomW, roomD), floorMat);
    floorMesh.rotation.x = -Math.PI / 2;
    floorMesh.position.set(roomCenterX, 0, backZ + roomD / 2 - wallT);
    floorMesh.receiveShadow = true;
    floorMesh.userData.roomPart = 'floor';
    floorMesh.userData._roomOwned = true;
    rg.add(floorMesh);
    window._roomFloorMesh = floorMesh;

    // Door + window openings cut into the wall planes
    const _sideWallCZ = backZ + roomD / 2 - wallT;
    const _openings = window._getRoomWallOpenings(window._roomBounds);

    // ── Back wall ──────────────────────────────────────────────────────────
    const backWall = new THREE.Mesh(
        _roomWallGeometry(roomW, roomH, _roomWallHoles('back', _openings, roomCenterX, _sideWallCZ, roomH)),
        makeWallMat(roomW, roomH));
    backWall.position.set(roomCenterX, roomH / 2, backZ);
    backWall.userData._roomOwned = true;
    backWall.userData.roomPart = 'wall';
    backWall.userData.roomWall = 'back';
    rg.add(backWall);

    // ── Left wall ──────────────────────────────────────────────────────────
    // Always brick texture
    const leftWall = new THREE.Mesh(
        _roomWallGeometry(roomD, roomH, _roomWallHoles('left', _openings, roomCenterX, _sideWallCZ, roomH)),
        makeBrickMat(roomD, roomH));
    leftWall.rotation.y = Math.PI / 2;
    leftWall.position.set(leftWallX, roomH / 2, _sideWallCZ);
    leftWall.userData._roomOwned = true;
    leftWall.userData.roomPart = 'wall';
    leftWall.userData.roomWall = 'left';
    rg.add(leftWall);

    // ── Right wall ─────────────────────────────────────────────────────────
    // Always use wall.jpg (same texture as back wall)
    const rightWall = new THREE.Mesh(
        _roomWallGeometry(roomD, roomH, _roomWallHoles('right', _openings, roomCenterX, _sideWallCZ, roomH)),
        makeWallMat(roomD, roomH));
    rightWall.rotation.y = -Math.PI / 2;
    rightWall.position.set(rightWallX, roomH / 2, _sideWallCZ);
    rightWall.userData._roomOwned = true;
    rightWall.userData.roomPart = 'wall';
    rightWall.userData.roomWall = 'right';
    rg.add(rightWall);

    // ── Front wall (door wall) — was missing; door defaults to wall:'front' ──
    const frontZ = backZ + roomD;
    const frontWall = new THREE.Mesh(
        _roomWallGeometry(roomW, roomH, _roomWallHoles('front', _openings, roomCenterX, _sideWallCZ, roomH)),
        makeWallMat(roomW, roomH));
    frontWall.rotation.y = Math.PI;
    frontWall.position.set(roomCenterX, roomH / 2, frontZ - wallT);
    frontWall.userData._roomOwned = true;
    frontWall.userData.roomPart = 'wall';
    frontWall.userData.roomWall = 'front';
    rg.add(frontWall);

    // ── Skirting boards (interrupted at floor-level openings such as the door) ──
    {
        const SK_H = 8, SK_T = 1.2;
        const skMat = new THREE.MeshStandardMaterial({ color: 0xf3f1ec, roughness: 0.45, metalness: 0.0 });
        [[backWall, roomW, 'back'], [frontWall, roomW, 'front'], [leftWall, roomD, 'left'], [rightWall, roomD, 'right']].forEach(function(e) {
            const wall = e[0], len = e[1];
            const cuts = _roomWallHoles(e[2], _openings, roomCenterX, _sideWallCZ, roomH)
                .filter(function(o) { return o.y0 <= -roomH / 2 + 1; })
                .map(function(o) { return [o.x0, o.x1]; })
                .sort(function(a, b) { return a[0] - b[0]; });
            const segs = [];
            let x = -len / 2;
            cuts.forEach(function(c) {
                if (c[0] > x) segs.push([x, Math.min(c[0], len / 2)]);
                x = Math.max(x, c[1]);
            });
            if (len / 2 > x) segs.push([x, len / 2]);
            segs.forEach(function(s) {
                const w = s[1] - s[0];
                if (w < 1) return;
                const sk = new THREE.Mesh(new THREE.BoxGeometry(w, SK_H, SK_T), skMat);
                sk.position.set((s[0] + s[1]) / 2, SK_H / 2 - roomH / 2, SK_T / 2);
                sk.receiveShadow = true;
                sk.userData._roomOwned = true;
                wall.add(sk);
            });
        });
    }

    _buildRoomWallFeatures(rg, makeWallMat, roomH, {
        mesh: floorMesh, w: roomW, d: roomD,
        minX: roomCenterX - roomW / 2, maxZ: backZ + roomD - wallT
    });

    // ── Ceiling ────────────────────────────────────────────────────────────
    // When closure panels are active, the room ceiling plane snaps to the top of the closure ceiling panel
    // (_cabH + _ceilThick), so the room ceiling and the closure ceiling panel appear as one unified ceiling.
    // When no closures, it sits at roomH (room height slider).
    {
        const _ceilPreset = state.presetId || 'linear';
        const _ceilIsLS = (_ceilPreset === 'linear' || _ceilPreset === 'sliding');
        const _ceilRW = _ceilIsLS ? (window._roomWall || state.roomWall || 'center') : 'center';
        const _ceilOn = (window._closureEnabled !== false);
        let _ceilPlaneY = roomH;
        if (_ceilRW !== 'center' && _ceilIsLS && _ceilOn && !window._autoClosuresActive()) {
            const _cabHc = state.columns && state.columns.length > 0
                ? Math.max(...state.columns.map(c => c.height))
                : (state.globalHeight || 240);
            const _ceilThickC = Math.max(1.8, parseFloat(window._closureCeilWidth) || 1.8);
            _ceilPlaneY = _cabHc + _ceilThickC;
        }
        // Emissive stands in for light bounced off the floor and walls, which the downward spots don't reach
        const ceilMat = new THREE.MeshStandardMaterial({ color: 0xf5f5f0, emissive: 0x4a4946, roughness: 0.9, metalness: 0.0, side: THREE.FrontSide });
        const ceilMesh = new THREE.Mesh(new THREE.PlaneGeometry(roomW, roomD), ceilMat);
        ceilMesh.rotation.x = Math.PI / 2;
        ceilMesh.position.set(roomCenterX, _ceilPlaneY, backZ + roomD / 2 - wallT);
        ceilMesh.userData._roomOwned = true;
        ceilMesh.userData.roomPart = 'ceiling';
        rg.add(ceilMesh);

        // Recessed spots: 3 × 2 grid; the fixtures face down so they vanish from a bird's-eye view
        window._roomSpotPts = [];
        const rimMat = new THREE.MeshStandardMaterial({ color: 0xd9d9d6, roughness: 0.5, side: THREE.FrontSide });
        const lensMat = new THREE.MeshBasicMaterial({ color: 0xfffbf2 });
        [0.3, 0.7].forEach(function(fz) {
            [0.22, 0.5, 0.78].forEach(function(fx) {
                const x = leftWallX + roomW * fx, z = backZ + roomD * fz;
                window._roomSpotPts.push({ x: x, y: _ceilPlaneY - 4, z: z });
                const rim = new THREE.Mesh(new THREE.CircleGeometry(5, 24), rimMat);
                rim.rotation.x = Math.PI / 2;
                rim.position.set(x, _ceilPlaneY - 0.2, z);
                rim.userData._roomOwned = true;
                rim.userData.roomPart = 'ceiling';
                rg.add(rim);
                const lens = new THREE.Mesh(new THREE.CircleGeometry(3.4, 24), lensMat);
                lens.rotation.x = Math.PI / 2;
                lens.position.set(x, _ceilPlaneY - 0.3, z);
                lens.userData._roomOwned = true;
                lens.userData.roomPart = 'ceiling';
                rg.add(lens);
            });
        });
    }
    _buildAutoClosureStrips(rg, roomH);

    // ── Bed model ──────────────────────────────────────────────────────────────
    window._bedMesh = null;
    if (window._bedGroup && window._bedVisible !== false) {
        const bp = window._bedPos || { x: 100, z: 200 };
        const bs = (window._bedScale !== null && window._bedScale !== undefined)
            ? window._bedScale
            : (window._bedAutoScale || 100);
        const bedRotRad = ((window._bedRotation || 0) * Math.PI) / 180;
        const widthFactor = (window._bedWidthCm || 160) / 160;
        const wAx = window._bedWidthAxis || 'x';

        const bed = window._bedGroup.clone();
        bed.traverse(function(child) {
            if (child.isMesh) {
                child.castShadow = true;
                child.receiveShadow = true;
                child.userData.roomProp = 'bed';
            }
        });
        bed.scale.set(
            wAx === 'x' ? bs * widthFactor : bs,
            bs,
            wAx === 'z' ? bs * widthFactor : bs
        );
        bed.rotation.y = bedRotRad;
        bed.updateMatrixWorld(true);
        const bedBox = new THREE.Box3().setFromObject(bed);
        const bedCenter = new THREE.Vector3();
        bedBox.getCenter(bedCenter);
        // Unrotated frame footprint, so the 2D plan draws the bed at the model's real size
        const bedSide = Math.round((window._bedRotation || 0) / 90) % 2 === 1;
        const bedEx = bedBox.max.x - bedBox.min.x, bedEz = bedBox.max.z - bedBox.min.z;
        window._bedFootprintCm = {
            w: bedSide ? bedEz : bedEx,
            l: bedSide ? bedEx : bedEz,
            forWidth: window._bedWidthCm || 160
        };
        bed.position.set(
            bp.x - bedCenter.x,
            -bedBox.min.y,
            bp.z - bedCenter.z
        );
        bed.userData.roomProp = 'bed';
        rg.add(bed);
        window._bedMesh = bed;
        _snapBedNearWalls(bed, bp);
    }

    // Desk accessories follow the open cabinet: this frame sits at its room pose
    const hostFrame = new THREE.Group();
    hostFrame.name = 'roomHostFrame';
    hostFrame.position.set(_hostPose.x, 0, _hostPose.z);
    hostFrame.rotation.y = (_hostPose.rotation || 0) * Math.PI / 180;
    rg.add(hostFrame);

    // ── Office Chair model ────────────────────────────────────────────────────
    window._chairMesh = null;
    const chairModel = _getActiveChairModel();
    if (chairModel && chairModel.group && window._chairVisible !== false) {
        const cp = _getChairPos();
        if (cp) {
            const chair = chairModel.group.clone();
            const cs = chairModel.autoScale || 100;
            const rotY = cp.rotY !== undefined ? cp.rotY : -Math.PI / 2;

            chair.position.set(0, 0, 0);
            chair.rotation.set(0, 0, 0);
            chair.scale.setScalar(cs);
            chair.rotation.y = rotY;
            chair.updateMatrixWorld(true);

            const box = new THREE.Box3().setFromObject(chair);
            const center = new THREE.Vector3();
            box.getCenter(center);

            chair.position.set(
                cp.x - center.x,
                -box.min.y,
                cp.z - center.z
            );
            _alignStoolHalfUnderDesk(chair, cp);
            chair.traverse(function(child) {
                if (child.isMesh) child.userData.roomProp = 'chair';
            });
            chair.userData.roomProp = 'chair';
            // Chair dragged in the 2D plan is in room coordinates; the automatic spot is desk-relative
            (window._chairPosOverride ? rg : hostFrame).add(chair);
            window._chairMesh = chair;
        }
    }

    // ── Laptop model ─────────────────────────────────────────────────────────────
    // Placed on top of the desk surface (hidden when chair is hidden).
    window._laptopMeshRef = null;
    if (window._laptopGroup && window._chairVisible !== false) {
        const lp = _getLaptopPos();
        if (lp) {
            const laptop = window._laptopGroup.clone();
            const ls = window._laptopAutoScale || 1;
            const rotY = lp.rotY !== undefined ? lp.rotY : 0;

            // Reset transform, apply scale + rotation at origin
            laptop.position.set(0, 0, 0);
            laptop.rotation.set(0, 0, 0);
            laptop.scale.setScalar(ls);
            laptop.rotation.y = rotY;
            laptop.updateMatrixWorld(true);

            // Measure bbox to find bottom and center
            const lbox = new THREE.Box3().setFromObject(laptop);
            const lcenter = new THREE.Vector3();
            lbox.getCenter(lcenter);

            // Step 1: place XZ centered on desk, Y at desk surface
            laptop.position.set(
                lp.x - lcenter.x,
                lp.y - lbox.min.y,
                lp.z - lcenter.z
            );
            // Step 2: add to scene, re-measure in world space, snap bottom exactly to lp.y
            // (handles GLB built-in Y offsets that cause floating)
            hostFrame.add(laptop);
            laptop.updateMatrixWorld(true);
            const lbox2 = new THREE.Box3().setFromObject(laptop);
            laptop.position.y += lp.y - lbox2.min.y;

            // Step 3: apply manual Y offset (from move tool; negative = lower)
            laptop.position.y += (window._laptopYOffset || 0);

            // Store live reference so the move tool can update Y without full rebuild
            window._laptopMeshRef = laptop;
            window._laptopBaseY   = laptop.position.y - (window._laptopYOffset || 0);
        }
    }

    // ── Nightstand (שידה) ───────────────────────────────────────────────────
    window._nightstandMesh = null;
    if (window._nightstandVisible) {
        const np = window._nightstandPos || { x: 60, z: 280 };
        window._nightstandMesh = _placeRoomBoxFurniture(
            rg, np.x, np.z,
            window._NIGHTSTAND_W, window._NIGHTSTAND_D, window._NIGHTSTAND_H,
            window._nightstandRotation, 0xe8dfd0, 'nightstand'
        );
    }

    // ── Standalone work desk (שולחן עבודה) ─────────────────────────────────
    window._roomDeskMesh = null;
    if (window._roomDeskVisible) {
        const dp = window._roomDeskPos || { x: 130, z: 130 };
        window._roomDeskMesh = _placeRoomBoxFurniture(
            rg, dp.x, dp.z,
            window._ROOM_DESK_W, window._ROOM_DESK_D, window._ROOM_DESK_H,
            window._roomDeskRotation, 0xc9a96e, 'room-desk'
        );
    }

    // ── Custom room items ─────────────────────────────────────────────────────
    window._customRoomMeshes = [];
    (window._customRoomItems || []).forEach(function(item) {
        const mesh = _placeRoomBoxFurniture(
            rg, item.x, item.z,
            item.w, item.d, item.h,
            item.rotation || 0, item.color || 0xdce4ef, item.id
        );
        window._customRoomMeshes.push(mesh);
    });

    // ── Entrance door (movable on walls via 2D plan) ──────────────────────────
    _buildRoomDoorMeshes(rg);
    _buildRoomWindowMeshes(rg);

    // ── Extra project cabinets as room props ─────────────────────────────────
    window._rebuildRoomExtraCabinets(rg);

    // Place the whole room around the open cabinet (inverse of its room pose)
    const _invTh = -(_hostPose.rotation || 0) * Math.PI / 180;
    const _ic = Math.cos(_invTh), _is = Math.sin(_invTh);
    rg.rotation.y = _invTh;
    rg.position.set(-(_hostPose.x * _ic + _hostPose.z * _is), 0, -(-_hostPose.x * _is + _hostPose.z * _ic));
    rg.updateMatrixWorld(true);
    _placeRoomSpots(rg, window._roomSpotPts || []);
    // Walls, window frames and furniture block the window sun (the ceiling never casts: the key light sits above it)
    [backWall, leftWall, rightWall].forEach(function(w) { w.castShadow = true; });
    rg.traverse(function(o) {
        if (o.isMesh && o.userData.roomProp && !o.material.transparent && !o.material.isMeshBasicMaterial) o.castShadow = true;
    });
    _placeRoomDaylights(rg, window._roomDaylightPts || []);

    // Notify UI to reposition bed handles
    if (typeof window._updateBedHandles === 'function') window._updateBedHandles();
    if (typeof window._updateRoomPropsUI === 'function') window._updateRoomPropsUI();

    // Apply doors visibility to room-extra-cabinet doors (added after main-cabinet check)
    if (window._doorsVisible === false) {
        var _allDoorMeshes = (typeof doorMeshes !== 'undefined' && doorMeshes) ? doorMeshes : (window.doorMeshes || []);
        _allDoorMeshes.forEach(function(m) {
            if (m && window._isHideableDoorFront(m)) m.visible = false;
        });
    }
    if (typeof window._syncEditorFloorGrid === 'function') window._syncEditorFloorGrid();
}

const materials = {
    white_matte: new THREE.MeshStandardMaterial({ color: 0xf7f7f7, roughness: 0.6 }),
    c3110: new THREE.MeshStandardMaterial({ color: 0xf0ede9, roughness: 0.6 }),
    c795:  new THREE.MeshStandardMaterial({ color: 0xece0d4, roughness: 0.6 }),
    c705:  new THREE.MeshStandardMaterial({ color: 0xdbd6c6, roughness: 0.6 }),
    u727:  new THREE.MeshStandardMaterial({ color: 0xa79786, roughness: 0.6 }),
    w1200: new THREE.MeshStandardMaterial({ color: 0xe7e1da, roughness: 0.6 }),
    u232:  new THREE.MeshStandardMaterial({ color: 0xc59578, roughness: 0.6 }),
    u604:  new THREE.MeshStandardMaterial({ color: 0x8f8e76, roughness: 0.6 }),
    u638:  new THREE.MeshStandardMaterial({ color: 0xc0b598, roughness: 0.6 }),
    c3207: new THREE.MeshStandardMaterial({ color: 0xF7ECD9, roughness: 0.6 }),
    black_matte: new THREE.MeshStandardMaterial({ color: 0x2a2a2a, roughness: 0.6 }),
    custom: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8 })
};

window.materials = materials;

window._tambourMatKey = function(colorId) {
    return 'tambour_' + String(colorId || '').replace(/[^a-zA-Z0-9]/g, '_');
};

window._registerTambourMaterial = function(colorId, hex) {
    const key = window._tambourMatKey(colorId);
    const color = new THREE.Color(hex);
    if (!materials[key]) {
        materials[key] = new THREE.MeshStandardMaterial({ color: color, roughness: 0.6 });
    } else {
        materials[key].color.copy(color);
        materials[key].needsUpdate = true;
    }
    return key;
};

window._syncTambourPalette = function(palette) {
    if (!palette || typeof palette !== 'object') return;
    Object.keys(palette).forEach(function(key) {
        const entry = palette[key];
        if (entry && entry.hex) {
            window._registerTambourMaterial(entry.id || key.replace(/^tambour_/, ''), entry.hex);
        }
    });
};

const textureLoader = new THREE.TextureLoader();

// ── Textured cabinet materials: mild env sheen (keep albedo close to the source JPG) ──
// Renderer outputs linear (r128 default). Albedo JPGs must stay LinearEncoding — same as oak
// floor — or sRGB decode darkens midtones and the grain looks burnt / over-gamma.
// Finishes:
//   egger     — real wood relief (bump from albedo grain)
//   matteWood — printed/matte melamine (fine shared grain, chalkier roughness)
const _TEX_ENV_BASE = 0.16;
const _TEX_ENV_ROOM = 0.24;
const _TEX_ENV_EGGER_BASE = 0.22;
const _TEX_ENV_EGGER_ROOM = 0.34;
const _TEX_ENV_MATTE_BASE = 0.10;
const _TEX_ENV_MATTE_ROOM = 0.16;
const _bumpFromAlbedoCache = typeof WeakMap !== 'undefined' ? new WeakMap() : null;

/** Physical size (cm) one wood JPG represents — larger than a typical shelf so boards crop, not tile. */
window._WOOD_SHEET_CM = 250;

window._isEggerTexturedKey = function(key) {
    if (!key) return false;
    if (typeof window._isEggerColor === 'function' && window._isEggerColor(key)) {
        // Only textured EGGER decors get wood bump (solids stay flat)
        const m = materials[key];
        if (m && m.map) return true;
        if (/^eg_/i.test(String(key))) return true;
        if (/^H\d+/i.test(String(key))) return true;
    }
    return /^(H1367|H1307|H1227)$/i.test(String(key)) || /^eg_/i.test(String(key));
};

function _bumpFromAlbedo(map) {
    if (!map || !map.image || !(map.image.width > 0)) return null;
    if (_bumpFromAlbedoCache && _bumpFromAlbedoCache.has(map)) return _bumpFromAlbedoCache.get(map);
    try {
        const img = map.image;
        const w = Math.min(img.width || 256, 512);
        const h = Math.min(img.height || 256, 512);
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) return null;
        ctx.drawImage(img, 0, 0, w, h);
        const data = ctx.getImageData(0, 0, w, h);
        const d = data.data;
        // Mild contrast stretch on luminance so pores/grain catch light without looking burnt
        let minY = 255, maxY = 0;
        const ys = new Uint8Array(d.length / 4);
        for (let i = 0, p = 0; i < d.length; i += 4, p++) {
            const y = (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) | 0;
            ys[p] = y;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
        }
        const span = Math.max(1, maxY - minY);
        for (let i = 0, p = 0; i < d.length; i += 4, p++) {
            const y = (((ys[p] - minY) / span) * 220 + 18) | 0;
            d[i] = d[i + 1] = d[i + 2] = y;
        }
        ctx.putImageData(data, 0, 0);
        const bump = new THREE.CanvasTexture(canvas);
        bump.wrapS = map.wrapS;
        bump.wrapT = map.wrapT;
        if (map.repeat) bump.repeat.copy(map.repeat);
        bump.anisotropy = map.anisotropy || 1;
        bump.needsUpdate = true;
        if (_bumpFromAlbedoCache) _bumpFromAlbedoCache.set(map, bump);
        return bump;
    } catch (e) {
        return null;
    }
}

/** Shared fine melamine pore/grain for non-EGGER printed woods (tiles independently of albedo UVs). */
function _getMatteGrainBump() {
    if (window._matteGrainBump) return window._matteGrainBump;
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const img = ctx.createImageData(size, size);
    const d = img.data;
    for (let y = 0; y < size; y++) {
        // Slow vertical variation + fine horizontal pores → matte melamine feel
        const rowBias = Math.sin(y * 0.11) * 8;
        for (let x = 0; x < size; x++) {
            const n = Math.sin(x * 2.3 + y * 0.17) * 10
                + Math.sin(x * 7.1 + y * 0.4) * 6
                + (Math.random() * 18 - 9)
                + rowBias;
            const v = Math.max(0, Math.min(255, 128 + n));
            const i = (y * size + x) * 4;
            d[i] = d[i + 1] = d[i + 2] = v;
            d[i + 3] = 255;
        }
    }
    ctx.putImageData(img, 0, 0);
    const t = new THREE.CanvasTexture(canvas);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(6, 6);
    t.needsUpdate = true;
    window._matteGrainBump = t;
    return t;
}

window._boardUvRand = function(a, b, c, d, e, f) {
    const n = Math.sin((a || 0) * 12.9898 + (b || 0) * 78.233 + (c || 0) * 37.719
        + (d || 0) * 4.141 + (e || 0) * 9.193 + (f || 0) * 2.718) * 43758.5453;
    return n - Math.floor(n);
};

/** Soft edge radius (cm). ~2mm — catches light without looking soft/blobby. */
window._BOARD_BEVEL_CM = 0.2;
window._BOARD_BEVEL_SEGMENTS = 1;

/** Face-group size for BoxGeometry (4) or RoundedBoxGeometry (many). Order: ±X, ±Y, ±Z. */
window._boxFaceSize = function(geometry) {
    const uv = geometry && geometry.attributes && geometry.attributes.uv;
    if (!uv || !uv.count) return 4;
    return Math.max(1, Math.floor(uv.count / 6));
};

/**
 * Board / door / rail box with a subtle edge chamfer.
 * Built by mutating a real BoxGeometry (Three r128+ uses ES6 classes — no .call inherit).
 * Face groups stay in BoxGeometry order so wood UV helpers still work.
 * Falls back to a sharp box on tiny parts or any construction error.
 */
window._beveledBoxGeometry = function(w, h, d, bevelCm, segments) {
    const ww = Math.max(w || 0.01, 0.01);
    const hh = Math.max(h || 0.01, 0.01);
    const dd = Math.max(d || 0.01, 0.01);
    const sharp = function() {
        const g = new THREE.BoxGeometry(ww, hh, dd);
        g.parameters = { width: ww, height: hh, depth: dd };
        g.userData.beveled = false;
        return g;
    };
    const minSide = Math.min(ww, hh, dd);
    let r = (bevelCm != null) ? bevelCm : (window._BOARD_BEVEL_CM || 0.2);
    r = Math.min(r, minSide * 0.28, 0.35);
    const segIn = (segments != null) ? segments : (window._BOARD_BEVEL_SEGMENTS || 1);
    if (r < 0.05 || minSide < 0.85) return sharp();

    try {
        // Odd segment count so a flat center plane connects the rounded corners
        const segments = segIn * 2 + 1;
        const radius = Math.min(ww / 2, hh / 2, dd / 2, r);
        const geo = new THREE.BoxGeometry(1, 1, 1, segments, segments, segments);
        const geometry2 = geo.toNonIndexed();
        geo.index = null;
        geo.attributes.position = geometry2.attributes.position;
        geo.attributes.normal = geometry2.attributes.normal;
        geo.attributes.uv = geometry2.attributes.uv;

        const _tempNormal = new THREE.Vector3();
        const position = new THREE.Vector3();
        const normal = new THREE.Vector3();
        const faceDirVector = new THREE.Vector3();
        const box = new THREE.Vector3(ww, hh, dd).divideScalar(2).subScalar(radius);
        const positions = geo.attributes.position.array;
        const normals = geo.attributes.normal.array;
        const uvs = geo.attributes.uv.array;
        const faceTris = positions.length / 6;
        const halfSegmentSize = 0.5 / segments;

        function getUv(faceDir, nrm, uvAxis, projectionAxis, rad, sideLength) {
            const totArcLength = 2 * Math.PI * rad / 4;
            const centerLength = Math.max(sideLength - 2 * rad, 0);
            const halfArc = Math.PI / 4;
            _tempNormal.copy(nrm);
            _tempNormal[projectionAxis] = 0;
            const len = _tempNormal.length();
            if (len < 1e-8) return 0.5;
            _tempNormal.multiplyScalar(1 / len);
            const arcUvRatio = 0.5 * totArcLength / (totArcLength + centerLength || 1);
            const arcAngleRatio = 1.0 - _tempNormal.angleTo(faceDir) / halfArc;
            if (Math.sign(_tempNormal[uvAxis]) === 1) return arcAngleRatio * arcUvRatio;
            const lenUv = centerLength / (totArcLength + centerLength || 1);
            return lenUv + arcUvRatio + arcUvRatio * (1.0 - arcAngleRatio);
        }

        for (let i = 0, j = 0; i < positions.length; i += 3, j += 2) {
            position.fromArray(positions, i);
            normal.copy(position);
            normal.x -= Math.sign(normal.x) * halfSegmentSize;
            normal.y -= Math.sign(normal.y) * halfSegmentSize;
            normal.z -= Math.sign(normal.z) * halfSegmentSize;
            normal.normalize();
            positions[i] = box.x * Math.sign(position.x) + normal.x * radius;
            positions[i + 1] = box.y * Math.sign(position.y) + normal.y * radius;
            positions[i + 2] = box.z * Math.sign(position.z) + normal.z * radius;
            normals[i] = normal.x;
            normals[i + 1] = normal.y;
            normals[i + 2] = normal.z;
            const side = Math.floor(i / faceTris);
            switch (side) {
                case 0:
                    faceDirVector.set(1, 0, 0);
                    uvs[j] = getUv(faceDirVector, normal, 'z', 'y', radius, dd);
                    uvs[j + 1] = 1.0 - getUv(faceDirVector, normal, 'y', 'z', radius, hh);
                    break;
                case 1:
                    faceDirVector.set(-1, 0, 0);
                    uvs[j] = 1.0 - getUv(faceDirVector, normal, 'z', 'y', radius, dd);
                    uvs[j + 1] = 1.0 - getUv(faceDirVector, normal, 'y', 'z', radius, hh);
                    break;
                case 2:
                    faceDirVector.set(0, 1, 0);
                    uvs[j] = 1.0 - getUv(faceDirVector, normal, 'x', 'z', radius, ww);
                    uvs[j + 1] = getUv(faceDirVector, normal, 'z', 'x', radius, dd);
                    break;
                case 3:
                    faceDirVector.set(0, -1, 0);
                    uvs[j] = 1.0 - getUv(faceDirVector, normal, 'x', 'z', radius, ww);
                    uvs[j + 1] = 1.0 - getUv(faceDirVector, normal, 'z', 'x', radius, dd);
                    break;
                case 4:
                    faceDirVector.set(0, 0, 1);
                    uvs[j] = 1.0 - getUv(faceDirVector, normal, 'x', 'y', radius, ww);
                    uvs[j + 1] = 1.0 - getUv(faceDirVector, normal, 'y', 'x', radius, hh);
                    break;
                case 5:
                    faceDirVector.set(0, 0, -1);
                    uvs[j] = getUv(faceDirVector, normal, 'x', 'y', radius, ww);
                    uvs[j + 1] = 1.0 - getUv(faceDirVector, normal, 'y', 'x', radius, hh);
                    break;
            }
        }
        geo.attributes.position.needsUpdate = true;
        geo.attributes.normal.needsUpdate = true;
        geo.attributes.uv.needsUpdate = true;
        geo.parameters = { width: ww, height: hh, depth: dd, bevelRadius: radius, segments: segIn };
        geo.userData.beveled = true;
        return geo;
    } catch (err) {
        console.warn('[bevel] fallback to sharp box', err && err.message);
        return sharp();
    }
};

/** Edge outline that ignores soft chamfer seams (keeps the board silhouette). */
window._boardEdgeLines = function(geometry, material) {
    return new THREE.LineSegments(new THREE.EdgesGeometry(geometry, 26), material);
};

/**
 * Box / rounded-box face UVs: each board is a random crop of the sheet (optional 0/90/180/270).
 * Spans are capped so a single face never wraps mid-board (no seam / repeat cut).
 */
window._applyWoodBoardUVs = function(geometry, w, h, d, seedX, seedY, seedZ) {
    const sheet = window._WOOD_SHEET_CM || 250;
    const uv = geometry && geometry.attributes && geometry.attributes.uv;
    if (!uv) return;
    const fs = window._boxFaceSize(geometry);
    const r0 = window._boardUvRand(seedX, seedY, seedZ, w, h, d);
    const r1 = window._boardUvRand(seedX + 1.7, seedY + 2.3, seedZ + 3.1, w, h, d);
    const r2 = window._boardUvRand(seedX + 4.9, seedY + 5.2, seedZ + 6.8, w, h, d);

    function face(i0, i1, fu, fv, rot, ru, rv) {
        let su = Math.max(fu, 0.01) / sheet;
        let sv = Math.max(fv, 0.01) / sheet;
        if (rot === 1 || rot === 3) {
            const t = su; su = sv; sv = t;
        }
        if (su > 1 || sv > 1) {
            const s = Math.max(su, sv);
            su /= s;
            sv /= s;
        }
        const ou = (1 - su) * ru;
        const ov = (1 - sv) * rv;
        for (let i = i0; i < i1; i++) {
            let u0 = uv.getX(i), v0 = uv.getY(i);
            if (rot === 1) { const t = u0; u0 = v0; v0 = 1 - t; }
            else if (rot === 2) { u0 = 1 - u0; v0 = 1 - v0; }
            else if (rot === 3) { const t = u0; u0 = 1 - v0; v0 = t; }
            uv.setXY(i, ou + u0 * su, ov + v0 * sv);
        }
    }

    // Stock wood albedos have grain along V (vertical in the image).
    // Rotate so V follows the longer edge — on thin faces that is along the קנט.
    const topRot = (w >= d) ? (r0 < 0.5 ? 1 : 3) : (r0 < 0.5 ? 0 : 2);
    const sideRot = (d >= h) ? (r1 < 0.5 ? 1 : 3) : (r1 < 0.5 ? 0 : 2);
    const frontRot = (w >= h) ? (r2 < 0.5 ? 1 : 3) : (r2 < 0.5 ? 0 : 2);
    face(0, fs * 2, d, h, sideRot, r0, r1);
    face(fs * 2, fs * 4, w, d, topRot, r1, r2);
    face(fs * 4, fs * 6, w, h, frontRot, r2, r0);
    uv.needsUpdate = true;
};

/**
 * Glass/framed melamine door profiles: scale UVs to the wood sheet
 * so grain size matches boards, and rotate so vertical grain runs along each rail.
 */
window._applyWoodProfileUVs = function(geometry, w, h, d) {
    const sheet = window._WOOD_SHEET_CM || 250;
    const uv = geometry && geometry.attributes && geometry.attributes.uv;
    if (!uv) return;
    const fs = window._boxFaceSize(geometry);
    function face(i0, i1, fu, fv) {
        // Grain along V in albedo → put longer edge on V
        const rot = (fu >= fv) ? 1 : 0;
        let su = Math.max(fu, 0.01) / sheet;
        let sv = Math.max(fv, 0.01) / sheet;
        if (rot === 1) { const t = su; su = sv; sv = t; }
        if (su > 1 || sv > 1) {
            const s = Math.max(su, sv);
            su /= s;
            sv /= s;
        }
        const ou = (1 - su) * 0.5;
        const ov = (1 - sv) * 0.5;
        for (let i = i0; i < i1; i++) {
            let u0 = uv.getX(i), v0 = uv.getY(i);
            if (rot === 1) { const t = u0; u0 = v0; v0 = 1 - t; }
            uv.setXY(i, ou + u0 * su, ov + v0 * sv);
        }
    }
    face(0, fs * 2, d, h);
    face(fs * 2, fs * 4, w, d);
    face(fs * 4, fs * 6, w, h);
    uv.needsUpdate = true;
};

/**
 * Soft sheen for albedo-only wood/melamine without rewriting the texture colors.
 * finish: 'egger' (wood bump from albedo) | 'matteWood' (fine grain) | default generic.
 * Finish-aware mats (bluran gloss etc.) keep their roughness when already < 0.62.
 */
window._polishTexturedMaterial = function(mat, opts) {
    if (!mat || !mat.map) return mat;
    opts = opts || {};
    if (!mat.userData) mat.userData = {};
    const finish = opts.finish || mat.userData._woodFinish || 'matteWood';
    mat.userData._woodFinish = finish;
    const map = mat.map;
    try {
        const aniso = (typeof renderer !== 'undefined' && renderer.capabilities)
            ? renderer.capabilities.getMaxAnisotropy() : 8;
        map.anisotropy = Math.max(map.anisotropy || 1, aniso);
        // Do NOT set sRGBEncoding — linear pipeline + JPG bytes ≈ source swatch colors
        if (typeof THREE !== 'undefined' && THREE.LinearEncoding !== undefined) {
            map.encoding = THREE.LinearEncoding;
        }
    } catch (e) { /* ignore */ }

    const env = window._hdrEnvMap || window._studioEnvMap || null;
    if (env) mat.envMap = env;
    const roomOn = !!window._roomVisible;
    const envBase = finish === 'egger' ? _TEX_ENV_EGGER_BASE
        : (finish === 'matteWood' ? _TEX_ENV_MATTE_BASE : _TEX_ENV_BASE);
    const envRoom = finish === 'egger' ? _TEX_ENV_EGGER_ROOM
        : (finish === 'matteWood' ? _TEX_ENV_MATTE_ROOM : _TEX_ENV_ROOM);
    mat.envMapIntensity = roomOn
        ? (opts.envRoom != null ? opts.envRoom : envRoom)
        : (opts.envBase != null ? opts.envBase : envBase);

    if (opts.roughness != null) mat.roughness = opts.roughness;
    else if (finish === 'egger') mat.roughness = 0.58;
    else if (finish === 'matteWood') mat.roughness = 0.82;
    else if (!(mat.roughness < 0.62)) mat.roughness = 0.68;
    if (opts.metalness != null) mat.metalness = opts.metalness;
    else if (!(mat.metalness > 0.05)) mat.metalness = 0.0;

    if (finish === 'egger') {
        const bumpScale = opts.bumpScale != null ? opts.bumpScale : 0.02;
        const applyBump = function() {
            const bump = _bumpFromAlbedo(map);
            if (!bump) return;
            mat.bumpMap = bump;
            mat.bumpScale = bumpScale;
            mat.needsUpdate = true;
        };
        if (map.image && map.image.width) applyBump();
        else {
            let tries = 0;
            const poll = function() {
                if (map.image && map.image.width) { applyBump(); return; }
                if (++tries < 50) setTimeout(poll, 100);
            };
            if (map.image && typeof map.image.addEventListener === 'function') {
                map.image.addEventListener('load', applyBump, { once: true });
            }
            setTimeout(poll, 50);
        }
    } else if (finish === 'matteWood') {
        const grain = _getMatteGrainBump();
        mat.bumpMap = grain || null;
        mat.bumpScale = grain ? (opts.bumpScale != null ? opts.bumpScale : 0.005) : 0;
    } else {
        mat.bumpMap = null;
        mat.bumpScale = 0;
    }

    mat.userData._texturedPolished = true;
    mat.needsUpdate = true;
    return mat;
};

window._polishAllTexturedMaterials = function() {
    Object.keys(materials).forEach(function(k) {
        const m = materials[k];
        if (!m || !m.map) return;
        const finish = (m.userData && m.userData._woodFinish)
            || (window._isEggerTexturedKey(k) ? 'egger' : 'matteWood');
        window._polishTexturedMaterial(m, { finish: finish });
    });
};

/** Room view: slightly stronger env sheen on polished textured mats. */
window._syncTexturedMatEnvIntensity = function() {
    const roomOn = !!window._roomVisible;
    const env = window._hdrEnvMap || window._studioEnvMap || null;
    Object.keys(materials).forEach(function(k) {
        const m = materials[k];
        if (!m || !m.map || !m.userData || !m.userData._texturedPolished) return;
        if (env && m.envMap !== env) m.envMap = env;
        const finish = m.userData._woodFinish || 'matteWood';
        m.envMapIntensity = roomOn
            ? (finish === 'egger' ? _TEX_ENV_EGGER_ROOM : (finish === 'matteWood' ? _TEX_ENV_MATTE_ROOM : _TEX_ENV_ROOM))
            : (finish === 'egger' ? _TEX_ENV_EGGER_BASE : (finish === 'matteWood' ? _TEX_ENV_MATTE_BASE : _TEX_ENV_BASE));
    });
};

window._bluranMatKey = function(colorId) {
    return 'bluran_' + String(colorId || '').replace(/[^a-zA-Z0-9]/g, '_');
};

window._bluranFinishProps = function(finish) {
    const f = String(finish || 'matte').toLowerCase();
    if (f === 'gloss' || f === 'dg') return { roughness: 0.18, metalness: 0.05 };
    if (f === 'silk' || f === 'dm') return { roughness: 0.38, metalness: 0.02 };
    if (f === 'metal') return { roughness: 0.32, metalness: 0.72 };
    if (f === 'glass') return { roughness: 0.12, metalness: 0.1 };
    return { roughness: 0.62, metalness: 0.0 };
};

window._registerBluranMaterial = function(colorOrId, hexMaybe) {
    let color = colorOrId;
    if (typeof colorOrId === 'string') {
        color = { id: colorOrId, hex: hexMaybe, finish: 'matte', type: 'solid' };
    }
    if (!color || !color.id) return null;
    const key = window._bluranMatKey(color.id);
    const props = window._bluranFinishProps(color.finish);
    if (color.img || color.type === 'texture') {
        if (!materials[key] || !materials[key].map) {
            const tex = textureLoader.load(color.img);
            tex.wrapS = THREE.RepeatWrapping;
            tex.wrapT = THREE.RepeatWrapping;
            tex.repeat.set(1, 1);
            if (materials[key]) materials[key].dispose();
            materials[key] = new THREE.MeshStandardMaterial({
                map: tex,
                roughness: props.roughness,
                metalness: props.metalness
            });
            window._polishTexturedMaterial(materials[key]);
        }
    } else {
        const threeColor = new THREE.Color(color.hex || '#cccccc');
        if (!materials[key]) {
            materials[key] = new THREE.MeshStandardMaterial({
                color: threeColor,
                roughness: props.roughness,
                metalness: props.metalness
            });
        } else {
            materials[key].color.copy(threeColor);
            materials[key].roughness = props.roughness;
            materials[key].metalness = props.metalness;
            materials[key].map = null;
            materials[key].needsUpdate = true;
        }
    }
    return key;
};

window._syncBluranPalette = function(palette) {
    if (!palette || typeof palette !== 'object') return;
    Object.keys(palette).forEach(function(key) {
        const entry = palette[key];
        if (!entry) return;
        window._registerBluranMaterial({
            id: entry.id || key.replace(/^bluran_/, ''),
            hex: entry.hex,
            img: entry.img,
            finish: entry.finish,
            type: entry.type || (entry.img ? 'texture' : 'solid')
        });
    });
};

window._formexMatKey = function(colorId) {
    return 'formex_' + String(colorId || '').replace(/[^a-zA-Z0-9]/g, '_');
};

window._registerFormexMaterial = function(colorOrId, hexMaybe) {
    let color = colorOrId;
    if (typeof colorOrId === 'string') {
        color = { id: colorOrId, hex: hexMaybe, finish: 'matte', type: 'solid' };
    }
    if (!color || !color.id) return null;
    const key = window._formexMatKey(color.id);
    const props = window._bluranFinishProps(color.finish);
    if (color.img || color.type === 'texture') {
        if (!materials[key] || !materials[key].map) {
            const tex = textureLoader.load(color.img);
            tex.wrapS = THREE.RepeatWrapping;
            tex.wrapT = THREE.RepeatWrapping;
            tex.repeat.set(1, 1);
            if (materials[key]) materials[key].dispose();
            materials[key] = new THREE.MeshStandardMaterial({
                map: tex,
                roughness: props.roughness,
                metalness: props.metalness
            });
            window._polishTexturedMaterial(materials[key]);
        }
    } else {
        const threeColor = new THREE.Color(color.hex || '#cccccc');
        if (!materials[key]) {
            materials[key] = new THREE.MeshStandardMaterial({
                color: threeColor,
                roughness: props.roughness,
                metalness: props.metalness
            });
        } else {
            materials[key].color.copy(threeColor);
            materials[key].roughness = props.roughness;
            materials[key].metalness = props.metalness;
            materials[key].map = null;
            materials[key].needsUpdate = true;
        }
    }
    return key;
};

window._syncFormexPalette = function(palette) {
    if (!palette || typeof palette !== 'object') return;
    Object.keys(palette).forEach(function(key) {
        const entry = palette[key];
        if (!entry) return;
        window._registerFormexMaterial({
            id: entry.id || key.replace(/^formex_/, ''),
            hex: entry.hex,
            img: entry.img,
            finish: entry.finish,
            type: entry.type || (entry.img ? 'texture' : 'solid')
        });
    });
};

const textureNames = ['2020', '2024', 'H1367', 'H1307', 'H1227', 'A427', '2025', '2040', '2041', '2044', '2047', '2049', '2062', '5600', '7180', '456', '462', '463', '464', '480'];

const _stockTexVer = '20261130t462';
textureNames.forEach(name => {
    const tex = textureLoader.load(`textures/${name}.jpg?v=${_stockTexVer}`);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(1, 1);
    const isEgger = window._isEggerTexturedKey(name);
    const finish = isEgger ? 'egger' : 'matteWood';
    const rough = isEgger ? 0.58 : 0.82;
    materials[name] = new THREE.MeshStandardMaterial({ map: tex, roughness: rough, metalness: 0.0 });
    window._polishTexturedMaterial(materials[name], { finish: finish, roughness: rough, metalness: 0.0 });
});
(window.EGGER_EXTRA_COLORS || []).forEach(c => {
    const tex = textureLoader.load(c.img);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(1, 1);
    materials[c.key] = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.58, metalness: 0.0 });
    window._polishTexturedMaterial(materials[c.key], { finish: 'egger', roughness: 0.58, metalness: 0.0 });
});

const edgeMat = new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.15 });
const matSnapHighlight = new THREE.MeshStandardMaterial({ color: 0x22c55e, roughness: 0.4, emissive: 0x16a34a, emissiveIntensity: 0.25 });
const SPLIT_JOINT_SEAM_H = 0.34;
const splitJointSeamMat = new THREE.MeshBasicMaterial({ color: 0x1c1712 });

/** Dark outline only at the meeting plane of the two קושרת boards. */
function _addSplitJointSeam(parent, boardW, boardD, boardX, y, boardZ) {
    if (!parent) return;
    const seamH = SPLIT_JOINT_SEAM_H;
    const seamFrontD = 0.42;
    const seamSideW = 0.34;
    const frontZ = boardZ + boardD / 2 - seamFrontD / 2 + 0.05;
    const front = new THREE.Mesh(new THREE.BoxGeometry(boardW, seamH, seamFrontD), splitJointSeamMat);
    front.position.set(boardX, y, frontZ);
    parent.add(front);
    const left = new THREE.Mesh(new THREE.BoxGeometry(seamSideW, seamH, boardD), splitJointSeamMat);
    left.position.set(boardX - boardW / 2 + seamSideW / 2, y, boardZ);
    parent.add(left);
    const right = new THREE.Mesh(new THREE.BoxGeometry(seamSideW, seamH, boardD), splitJointSeamMat);
    right.position.set(boardX + boardW / 2 - seamSideW / 2, y, boardZ);
    parent.add(right);
}
window._addSplitJointSeam = _addSplitJointSeam;
window.SPLIT_JOINT_SEAM_H = SPLIT_JOINT_SEAM_H;
window.splitJointSeamMat = splitJointSeamMat;

const cabinetGroup = new THREE.Group();
scene.add(cabinetGroup);

// ── Fixed editor floor grid (like Blender / SketchUp / 3ds Max) ──────────────
// Always on the room floor (y ≈ 0). Minor cells = 10 cm, major lines every 100 cm.
(function _initEditorFloorGrid() {
    const SIZE = 1000; // cm span
    const grp = new THREE.Group();
    grp.name = 'editorFloorGrid';
    function _styleGrid(helper, opacity) {
        const mats = Array.isArray(helper.material) ? helper.material : [helper.material];
        mats.forEach(function(m) {
            if (!m) return;
            m.transparent = true;
            m.opacity = opacity;
            m.depthWrite = false;
        });
    }
    // Fine 10 cm grid
    const minor = new THREE.GridHelper(SIZE, 100, 0xd0d5dd, 0xe8ebf0);
    _styleGrid(minor, 0.7);
    // Major 100 cm grid (stronger)
    const major = new THREE.GridHelper(SIZE, 10, 0x64748b, 0x94a3b8);
    _styleGrid(major, 0.9);
    // Slightly above y=0 to avoid z-fighting with the room floor mesh
    minor.position.y = 0.08;
    major.position.y = 0.1;
    grp.add(minor);
    grp.add(major);
    // Don't cast/receive shadows
    grp.traverse(function(o) {
        o.castShadow = false;
        o.receiveShadow = false;
        o.frustumCulled = false;
    });
    scene.add(grp);
    window._editorFloorGrid = grp;
})();

window._syncEditorFloorGrid = function() {
    const g = window._editorFloorGrid;
    if (!g) return;
    // Separate from parquet texture: this Blender-style GridHelper sits ON the floor.
    // Hide whenever the room/parquet is showing so squares don't cover the flooring.
    const roomOn = !!(window._roomVisible
        && window._roomGroup
        && window._roomGroup.visible
        && window._roomGroup.children
        && window._roomGroup.children.length);
    const hide = !!(window._VIEWER_MODE)
        || (typeof state !== 'undefined' && (state.viewMode === 'blueprint' || state.viewMode === 'room-plan'))
        || !!window._hideEditorGridForCapture
        || roomOn;
    g.visible = !hide;
};

// Current build target group (set before each wing render)
let _buildGroup = cabinetGroup;
// Whether the current wing being built is the active (interactive) wing
let _isActiveWingBuild = true;
// The THREE.Group of the currently active wing (null = center, which is cabinetGroup itself)
window._activeWingGroup = null;

// Part-paint mode: array of { mesh, partId } — populated during buildCabinet when partPaintMode is on
window.partMeshes = [];
// Current wing prefix for part IDs (set before each _buildWingGeometry call)
let _ppWingId = 'center';
// Current part ID being built (set before each createBoard call in part-paint mode)
let _ppPartId = '';

/** Scope prefix so per-part colors apply to one cabinet only (draft / cart0 / cart1 …). */
window._ppColorScope = window._ppColorScope || 'draft';

window._syncPartColorScope = function() {
    window._ppColorScope = (typeof state !== 'undefined' && state.editingCartIndex >= 0)
        ? ('cart' + state.editingCartIndex)
        : 'draft';
};

window._scopedPartColorId = function(wingId, partSuffix) {
    const scope = window._ppColorScope || 'draft';
    return scope + '::' + wingId + '_' + partSuffix;
};

window._getPartColorOverride = function(wingId, partSuffix) {
    const pc = state.partColors || {};
    const scoped = window._scopedPartColorId(wingId, partSuffix);
    if (pc[scoped]) return pc[scoped];
    const legacy = wingId + '_' + partSuffix;
    if (pc[legacy]) return pc[legacy];
    return null;
};

window._exportLocalPartColors = function(scope) {
    const prefix = (scope || window._ppColorScope || 'draft') + '::';
    const local = {};
    Object.keys(state.partColors || {}).forEach(function(k) {
        if (k.indexOf(prefix) === 0) local[k.slice(prefix.length)] = state.partColors[k];
    });
    return local;
};

window._importLocalPartColors = function(scope, localColors) {
    if (!localColors || typeof localColors !== 'object') return;
    if (!state.partColors) state.partColors = {};
    const prefix = (scope || 'draft') + '::';
    Object.keys(localColors).forEach(function(k) {
        if (localColors[k]) state.partColors[prefix + k] = localColors[k];
    });
};

window._migrateDraftPartColorsToCart = function(cartIndex) {
    const fromPrefix = 'draft::';
    const toPrefix = 'cart' + cartIndex + '::';
    if (!state.partColors) return;
    Object.keys(state.partColors).forEach(function(k) {
        if (k.indexOf(fromPrefix) === 0) {
            const newKey = toPrefix + k.slice(fromPrefix.length);
            if (!state.partColors[newKey]) state.partColors[newKey] = state.partColors[k];
            delete state.partColors[k];
        }
    });
    window._ppColorScope = 'cart' + cartIndex;
};

let hitBoxes = [];
let wingHitBoxes = [];
let deskHitBoxes = [];
window.deskHitBoxes = deskHitBoxes;
let doorMeshes = [];
window.doorMeshes = doorMeshes;

function _registerDoorMesh(mesh) {
    if (!mesh) return;
    // In wing-edit mode only the active wing's doors should be tracked (picking/tools).
    // Outside edit mode register every rendered door — needed for corner/multi-wing open↔close.
    if (state.wingEditMode && !_isActiveWingBuild) return;
    mesh.userData.isCabinetDoor = true;
    doorMeshes.push(mesh);
    window.doorMeshes = doorMeshes;
}

/** CNC-aligned hinge count / spread (lengths in cm). */
function _hingeCountCm(lenCm) {
    const mm = lenCm * 10;
    return mm <= 900 ? 2 : (mm <= 1600 ? 3 : (mm <= 2000 ? 4 : 5));
}
function _hingeSpreadCm(lo, hi, n, edgeCm) {
    const e = Math.min(edgeCm, (hi - lo) / 4);
    const out = [];
    for (let i = 0; i < n; i++) out.push(lo + e + (hi - lo - 2 * e) * (n === 1 ? 0.5 : i / (n - 1)));
    return out;
}

/** Loaded once from images/hinge-plate.glb (scaled to cm, neck along +Y, thickness along +X). */
let _hingePlateTemplate = null;
function _prepareHingePlateTemplate(root) {
    const inner = root.clone(true);
    // Source model is thin on Z and wide on X. Turn the flat face onto the wall (+X out).
    inner.rotation.y = Math.PI / 2;
    inner.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(inner);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);
    const span = Math.max(size.z, 0.001);
    const scale = 4.1 / span;
    inner.scale.setScalar(scale);
    inner.position.set(-box.min.x * scale, -center.y * scale, -center.z * scale);
    inner.traverse(function(o) {
        if (!o.isMesh) return;
        o.castShadow = false;
        o.receiveShadow = false;
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        mats.forEach(function(m) {
            if (!m) return;
            // The source render is near-black metal. Force a satin nickel that
            // stays light even when the scene has no reflection map.
            m.map = null;
            m.metalnessMap = null;
            m.roughnessMap = null;
            m.emissiveMap = null;
            if (m.color) m.color.set(0xd8dce1);
            m.metalness = 0.62;
            m.roughness = 0.32;
            m.envMap = window._hdrEnvMap || window._studioEnvMap || null;
            m.envMapIntensity = 1.15;
            m.polygonOffset = true;
            m.polygonOffsetFactor = -2;
            m.polygonOffsetUnits = -2;
            m.needsUpdate = true;
        });
    });
    const wrap = new THREE.Group();
    wrap.add(inner);
    wrap.userData.outExtent = Math.max(0.2, (box.max.x - box.min.x) * scale);
    _hingePlateTemplate = wrap;
}
function _loadHingePlateModel() {
    if (typeof THREE === 'undefined' || typeof THREE.GLTFLoader === 'undefined') {
        setTimeout(_loadHingePlateModel, 200);
        return;
    }
    new THREE.GLTFLoader().load('images/hinge-plate.glb', function(gltf) {
        _prepareHingePlateTemplate(gltf.scene);
        if (!window._hingePlateRebuilt && typeof buildCabinet === 'function'
            && typeof cabinetGroup !== 'undefined' && cabinetGroup && cabinetGroup.children.length) {
            window._hingePlateRebuilt = true;
            buildCabinet();
        }
    }, undefined, function(err) {
        console.warn('[hinge] plate model failed to load', err);
    });
}
_loadHingePlateModel();

/**
 * Cabinet mounting-plate silhouette: two mirrored wings side by side,
 * with a short neck rising from the center. Shape XY (X = width, Y = length).
 */
function _hingePlateShape() {
    const s = new THREE.Shape();
    // CCW. Wide mirrored wings, then a short neck on top.
    s.moveTo(2.05, -1.15);
    s.quadraticCurveTo(2.05, -1.55, 1.65, -1.55);
    s.lineTo(-1.65, -1.55);
    s.quadraticCurveTo(-2.05, -1.55, -2.05, -1.15);
    s.lineTo(-2.05, 0.45);
    s.quadraticCurveTo(-2.05, 0.88, -1.62, 0.88);
    s.lineTo(-0.95, 0.88);
    s.quadraticCurveTo(-0.55, 0.88, -0.55, 1.28);
    s.lineTo(-0.55, 2.2);
    s.lineTo(0.55, 2.2);
    s.lineTo(0.55, 1.28);
    s.quadraticCurveTo(0.55, 0.88, 0.95, 0.88);
    s.lineTo(1.62, 0.88);
    s.quadraticCurveTo(2.05, 0.88, 2.05, 0.45);
    s.lineTo(2.05, -1.15);
    const h1 = new THREE.Path();
    h1.absarc(-1.15, -0.25, 0.32, 0, Math.PI * 2, true);
    s.holes.push(h1);
    const h2 = new THREE.Path();
    h2.absarc(1.15, -0.25, 0.32, 0, Math.PI * 2, true);
    s.holes.push(h2);
    return s;
}

/**
 * 3D cabinet hinge mounting plate. Local +X is out from the wall.
 * Mirrored wings with a short neck; screws and slots are omitted.
 */
function _buildHingeMountPlate() {
    if (_hingePlateTemplate) return _hingePlateTemplate.clone(true);
    let mat = _addHingeHardware._matNi;
    if (!mat) {
        mat = new THREE.MeshStandardMaterial({
            color: 0xdfe3e8, metalness: 0.72, roughness: 0.32,
            polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2
        });
        _addHingeHardware._matNi = mat;
    }

    const g = new THREE.Group();
    const baseDepth = 0.16;
    const geo = new THREE.ExtrudeGeometry(_hingePlateShape(), {
        depth: baseDepth,
        bevelEnabled: true,
        bevelThickness: 0.03,
        bevelSize: 0.035,
        bevelSegments: 2,
        curveSegments: 10
    });
    geo.rotateY(-Math.PI / 2);
    geo.translate(baseDepth / 2 + 0.02, 0, 0);
    g.add(new THREE.Mesh(geo, mat));

    // Short raised neck in the center — the part the hinge clips onto
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.26, 2.15, 0.62), mat);
    rail.position.set(baseDepth + 0.15, 0.85, 0);
    g.add(rail);

    g.userData.outExtent = baseDepth + 0.32;
    return g;
}

/**
 * Mounting plates only on the inner carcass face (CNC plateFront / cup heights).
 * No door-side cup or arm — just the cruciform plate from the hardware reference.
 */
function _addHingeHardware(parent, opts) {
    if (!parent || !opts || opts.isBP) return;
    const hinge = opts.hinge; // 'left' | 'right' | 'top'
    if (hinge !== 'left' && hinge !== 'right' && hinge !== 'top') return;
    const w = opts.w, h = opts.h;
    if (!(w > 4) || !(h > 4)) return;
    const cx = opts.cx, cy = opts.cy, cz = opts.cz;
    const doorT = opts.doorT != null ? opts.doorT : 1.7;
    const boardT = opts.boardT != null ? opts.boardT : doorT;
    const bodyD = opts.bodyD != null ? opts.bodyD : 35;
    const isInset = !!opts.isInset;
    const doorGap = opts.doorGap != null ? opts.doorGap : 0.2;
    const cupCenter = 2.15;
    const hingeEdge = 10;
    const plateFront = 3.7;
    const doorLeft = cx - w / 2, doorRight = cx + w / 2;
    const doorBot = cy - h / 2, doorTop = cy + h / 2;
    const carcassFrontZ = isInset ? (bodyD / 2 - boardT) : (bodyD / 2);
    const plateZ = carcassFrontZ - plateFront;
    const wallClear = 0.08;

    const plateGroup = new THREE.Group();
    plateGroup.userData.skipPartPaint = true;
    plateGroup.userData.isHingeHardware = true;
    plateGroup.userData.keepVisibleWhenDoorsHidden = true;
    plateGroup.renderOrder = 2;

    const placePlate = (wx, wy, wz, orient) => {
        const plate = _buildHingeMountPlate();
        // Plate is built neck-up. Turn it 90° so the neck points to the cabinet front,
        // and the wings sit one above the other on the inner face.
        if (orient === 'left') {
            plate.rotation.x = Math.PI / 2;
            plate.position.set(wx + wallClear, wy, wz);
        } else if (orient === 'right') {
            plate.rotation.set(-Math.PI / 2, Math.PI, 0);
            plate.position.set(wx - wallClear, wy, wz);
        } else {
            plate.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(
                new THREE.Vector3(0, -1, 0),
                new THREE.Vector3(0, 0, 1),
                new THREE.Vector3(-1, 0, 0)
            ));
            plate.position.set(wx, wy - wallClear, wz);
        }
        plateGroup.add(plate);
    };

    if (hinge === 'top') {
        const xs = _hingeSpreadCm(doorLeft, doorRight, _hingeCountCm(w), hingeEdge);
        const wallFaceY = doorTop + (isInset ? doorGap / 2 : 0);
        xs.forEach(function(x) {
            placePlate(x, wallFaceY, plateZ, 'top');
        });
    } else {
        const ys = _hingeSpreadCm(doorBot, doorTop, _hingeCountCm(h), hingeEdge);
        const wallFaceX = isInset
            ? (hinge === 'left' ? doorLeft - doorGap / 2 : doorRight + doorGap / 2)
            : (hinge === 'left' ? doorLeft + boardT - doorGap / 2 : doorRight - boardT + doorGap / 2);
        ys.forEach(function(y) {
            placePlate(wallFaceX, y, plateZ, hinge);
        });
    }

    parent.add(plateGroup);
    if (typeof _registerDoorMesh === 'function') _registerDoorMesh(plateGroup);
    if (typeof window._applyHingeVisibility === 'function') window._applyHingeVisibility();
    else if (window._hingesVisible === false) plateGroup.visible = false;
    return plateGroup;
}
window._addHingeHardware = _addHingeHardware;
window._buildHingeMountPlate = _buildHingeMountPlate;

/** External drawer fronts stay visible when "הסתר חזיתות" hides door panels. */
function _registerExternalDrawerFront(mesh) {
    if (!mesh) return;
    mesh.userData.keepVisibleWhenDoorsHidden = true;
    if (typeof _registerDoorMesh === 'function') _registerDoorMesh(mesh);
}

/** True if mat is one of the shared library materials (must not mutate opacity on hover). */
function _isSharedLibraryMaterial(mat) {
    if (!mat) return false;
    if (typeof edgeMat !== 'undefined' && mat === edgeMat) return true;
    if (typeof materials !== 'object') return false;
    for (const key in materials) {
        if (materials[key] === mat) return true;
    }
    return false;
}

/** Door hover must only target solid panel meshes — never edge LineSegments (shared edgeMat). */
function _isDoorHoverTarget(obj) {
    return !!(obj && obj.isMesh && obj.material && !obj.isLine && !obj.isLineSegments);
}

/** Pick the first raycast hit that is a door panel mesh (skip edges/handles lines). */
function _pickDoorHoverMesh(intersects) {
    if (!intersects || !intersects.length) return null;
    for (let i = 0; i < intersects.length; i++) {
        const obj = intersects[i] && intersects[i].object;
        if (_isDoorHoverTarget(obj) && !_doorHandleRoot(obj)) return obj;
    }
    return null;
}

/** The draggable door-handle object (pipe / half-moon group / riding bar) containing obj, if any. */
function _doorHandleRoot(obj) {
    for (let o = obj; o; o = o.parent) {
        if (o.userData && o.userData.doorHandle) return o;
    }
    return null;
}
window._doorHandleRoot = _doorHandleRoot;

/** Restore a door mesh after hover preview — never leave shared materials translucent. */
function _clearDoorHoverOpacity(mesh) {
    if (!_isDoorHoverTarget(mesh)) return;
    if (mesh.userData) mesh.userData._doorHoverActive = false;
    if (mesh.userData && mesh.userData._doorHoverCloned) {
        const orig = mesh.userData._doorHoverOrigMat;
        if (orig) mesh.material = orig;
        mesh.userData._doorHoverCloned = false;
        mesh.userData._doorHoverOrigMat = null;
        return;
    }
    const mat = mesh.material;
    if (!mat || _isSharedLibraryMaterial(mat)) return;
    mat.transparent = false;
    mat.opacity = 1;
}

/** Hover preview: clone shared library materials first so c795/759 etc. are never polluted. */
function _applyDoorHoverOpacity(mesh) {
    if (!_isDoorHoverTarget(mesh)) return;
    if (_isSharedLibraryMaterial(mesh.material)) {
        mesh.userData._doorHoverOrigMat = mesh.material;
        mesh.material = mesh.material.clone();
        mesh.userData._doorHoverCloned = true;
    }
    if (mesh.userData) mesh.userData._doorHoverActive = true;
    mesh.material.transparent = true;
    mesh.material.opacity = 0.15;
}

/** Clear any active door hover transparency (e.g. before CNC / 3D export). */
function _clearAllDoorHover() {
    if (currentHoveredDoor) {
        _clearDoorHoverOpacity(currentHoveredDoor);
        currentHoveredDoor = null;
    }
    if (Array.isArray(doorMeshes)) {
        doorMeshes.forEach(function(m) {
            if (m && m.userData && (m.userData._doorHoverActive || m.userData._doorHoverCloned)) {
                _clearDoorHoverOpacity(m);
            }
        });
    }
}

/** Reset shared library materials that were left translucent (e.g. after rebuild mid-hover). */
function _resetSharedMaterialOpacity() {
    if (typeof materials === 'object') {
        Object.keys(materials).forEach(function(key) {
            const mat = materials[key];
            if (!mat) return;
            if (mat.transparent || (mat.opacity != null && mat.opacity < 0.99)) {
                mat.transparent = false;
                mat.opacity = 1;
                mat.needsUpdate = true;
            }
        });
    }
    // Edge outlines use a shared LineBasicMaterial (opacity 0.15). Door-hover used to
    // accidentally set it to opacity 1, making the whole cabinet look "illustrated".
    if (typeof edgeMat !== 'undefined' && edgeMat) {
        edgeMat.transparent = true;
        edgeMat.opacity = 0.15;
        edgeMat.needsUpdate = true;
    }
}

window._clearDoorHoverOpacity = _clearDoorHoverOpacity;
window._clearAllDoorHover = _clearAllDoorHover;
window._applyDoorHoverOpacity = _applyDoorHoverOpacity;
window._resetSharedMaterialOpacity = _resetSharedMaterialOpacity;
window._pickDoorHoverMesh = _pickDoorHoverMesh;
window._isDoorHoverTarget = _isDoorHoverTarget;

let currentHoveredDoor = null;
let dragHandlesData = { horizontal: [], vertical: [], roofs: [], desk: [] };
const raycaster = new THREE.Raycaster(); const mouse = new THREE.Vector2();

function updateCameraView() {
    if (typeof window._syncEditorFloorGrid === 'function') window._syncEditorFloorGrid();
    // ---- Inline upper unit edit mode: keep camera stable (don't re-animate to lower cabinet) ----
    if (state._activeUpperUnit) {
        // Just rebuild drag handles and overlays without moving the camera
        if (typeof buildDragHandlesUI === 'function') buildDragHandlesUI();
        if (typeof updateQuickEditPanelUI === 'function') updateQuickEditPanelUI();
        return;
    }

    // ---- Room plan mode: 2D SVG overlay or top-down 3D orbit ----
    if (state.viewMode === 'room-plan') {
        const sub2d = window._roomPlanSubview === '2d';
        controls.enableRotate = !sub2d;
        container.classList.remove('front-mode');
        scene.background = new THREE.Color(0xeceff1);
        dirLight.position.set(120, 510, 600);
        window._applyLighting('studio');
        dimLayer.style.display = 'none';
        buttonsLayer.style.display = 'none';
        if (typeof dragHandlesLayer !== 'undefined' && dragHandlesLayer) dragHandlesLayer.style.display = 'none';
        floor.visible = true;

        if (!sub2d) {
            const rb = window._roomBounds;
            if (rb && !window._camAnim && (window._forceCameraAnim || !window._roomPlan3dCamSet)) {
                window._forceCameraAnim = false;
                window._roomPlan3dCamSet = true;
                // Room bounds are room coordinates; the camera works in the scene (open cabinet) frame.
                // The small offset toward the room front keeps the back wall at the top, like the 2D plan.
                const rcx = (rb.leftX + rb.rightX) / 2;
                const rcz = (rb.backZ + rb.frontZ) / 2;
                const c0 = window._roomToWorldXZ(rcx, rcz);
                const c1 = window._roomToWorldXZ(rcx, rcz + 0.01);
                const cx = c0.x;
                const cz = c0.z;
                const span = Math.max(rb.rightX - rb.leftX, rb.frontZ - rb.backZ);
                const dist = span * 1.15;
                const oldPos = camera.position.clone();
                const oldTarget = controls.target.clone();
                controls.enabled = false;
                controls.enableDamping = false;
                window._camAnim = {
                    fromPos: oldPos,
                    fromTarget: oldTarget,
                    toPos: new THREE.Vector3(c1.x, dist, c1.z),
                    toTarget: new THREE.Vector3(cx, 0, cz),
                    t: 0,
                    duration: 0.5,
                    onDone: null
                };
            } else if (!window._camAnim) {
                controls.enabled = true;
            }
        } else {
            controls.enabled = false;
        }
        controls.update();
        if (typeof buildDragHandlesUI === 'function') buildDragHandlesUI();
        if (typeof updateQuickEditPanelUI === 'function') updateQuickEditPanelUI();
        return;
    }

    // ---- Wing edit mode: focus camera on the active wing's front face ----
    if (state.wingEditMode && state.activeWing !== 'center') {
        // Resolve the actual wing data — handle full_corner_right / full_corner_left / sideCabinetRight / sideCabinetLeft
        const isFCEdit = state.activeWing === 'full_corner_right' || state.activeWing === 'full_corner_left';
        const isSCEdit = state.activeWing === 'sideCabinetRight' || state.activeWing === 'sideCabinetLeft';
        const fcSide = isFCEdit ? state.activeWing.replace('full_corner_', '') : null;
        let activeWingData;
        if (isSCEdit) {
            // Side cabinet edit mode: use the side cabinet data with overridden width = centerD
            const sc = state.wings.center ? state.wings.center.sideCabinet : null;
            if (sc) {
                const centerD_cam = state.wings.center ? state.wings.center.depth : 54;
                activeWingData = Object.assign({}, sc, { width: centerD_cam });
            }
        } else {
            activeWingData = isFCEdit ? state.wings[fcSide] : state.wings[state.activeWing];
        }
        if (activeWingData) {
            const wingW = activeWingData.width || 80;
            const wingH = activeWingData.columns && activeWingData.columns.length
                ? Math.max(...activeWingData.columns.map(c => c.height))
                : (activeWingData.globalHeight || 240);
            const fitH = wingH + 120;
            const fitW = wingW + 150;
            camera.fov = 45;
            camera.updateProjectionMatrix();
            const distY = fitH / (2 * Math.tan(Math.PI * camera.fov / 360));
            const distX = fitW / (2 * Math.tan(Math.PI * camera.fov / 360)) / camera.aspect;
            const dist = Math.max(distY, distX);
            const midY = wingH / 2;
            let toPosArr, toTargetArr, lightPos;

            // Full corner edit mode: camera at 45° diagonal (front-side) to see both openings
            // Only use FC camera when editing the L-unit directly (isFCEdit), NOT when editing
            // the side wing that happens to have wingPosition === 'full_corner'
            if (isFCEdit) {
                const side = fcSide || state.activeWing;
                const fcSize = (activeWingData.fullCorner && activeWingData.fullCorner.size) || 100;
                const centerWingData = state.wings.center;
                const mainW = centerWingData ? centerWingData.width : (state.width || 200);
                const bodyD = centerWingData ? centerWingData.depth : (state.depth || 60);
                const sign = (side === 'right') ? 1 : -1;
                // L origin: back-outer corner at (sign*(mainW/2+fcSize), 0, -bodyD/2)
                // Target = center of L unit
                const fcCenterX = sign * (mainW / 2 + fcSize / 2);
                const fcCenterZ = bodyD / 2;  // roughly center of L in Z
                // Camera: in front of L (positive Z) and to the opposite side (negative sign*X)
                // Calibrated from user capture: offset ~[-281, +69, +310] from target for right side
                const camOffX = -sign * 280;
                const camOffY = 70;
                const camOffZ = 310;
                toPosArr   = [fcCenterX + camOffX, midY + camOffY, fcCenterZ + camOffZ];
                toTargetArr = [fcCenterX, midY, fcCenterZ];
                // Light calibrated by user: [-90, 259, 176] relative to scene origin
                lightPos   = [-90, 259, 176];
            } else if (state.activeWing === 'left') {
                // Left wing: camera to the RIGHT (+X), looking left
                toPosArr = [dist, midY, 0];
                toTargetArr = [0, midY, 0];
                lightPos = [dist * 0.8, dist * 0.6, dist * 0.1];
            } else if (state.activeWing === 'sideCabinetRight' || state.activeWing === 'sideCabinetLeft') {
                // Side cabinet edit mode: cabinet rendered at origin facing forward (no rotation in edit mode)
                // Camera at +Z looking toward origin — standard front view
                toPosArr = [0, midY, dist];
                toTargetArr = [0, midY, 0];
                lightPos = [200, 400, 300];
            } else {
                // Right wing: camera to the LEFT (-X), looking right
                toPosArr = [-dist, midY, 0];
                toTargetArr = [0, midY, 0];
                lightPos = [-dist * 0.8, dist * 0.6, dist * 0.1];
            }
            dirLight.position.set(...lightPos);
            window._applyLighting('front');
            controls.enableRotate = true;
            container.classList.add('front-mode');
            scene.background = new THREE.Color(0xeceff1);
            dimLayer.style.display = 'block';
            buttonsLayer.style.display = 'block';
            floor.visible = true;
            const bpLayer = document.getElementById('blueprint-layer');
            if (bpLayer) { bpLayer.style.display = 'none'; bpLayer.innerHTML = ''; }

            // Only snap camera on first entry to wing edit — not on every rebuild/edit action
            const shouldAnimWingEditCam = !!window._wingEditCamInit;
            if (shouldAnimWingEditCam) window._wingEditCamInit = false;

            if (!shouldAnimWingEditCam) {
                if (!window._camAnim) controls.enabled = true;
                if (typeof buildDragHandlesUI === 'function') buildDragHandlesUI();
                if (typeof updateQuickEditPanelUI === 'function') updateQuickEditPanelUI();
                return;
            }

            // Animate smoothly from current camera position to the wing's front view
            const oldCamPos = camera.position.clone();
            const oldTarget = controls.target.clone();
            controls.enabled = false;
            controls.enableDamping = false;
            window._camAnim = {
                fromPos: oldCamPos,
                fromTarget: oldTarget,
                toPos: new THREE.Vector3(...toPosArr),
                toTarget: new THREE.Vector3(...toTargetArr),
                t: 0,
                duration: 0.6,
                onDone: null
            };
            if(typeof buildDragHandlesUI === 'function') buildDragHandlesUI();
            if(typeof updateQuickEditPanelUI === 'function') updateQuickEditPanelUI();
            return;
        }
    }

    // Compute total scene footprint across all active wings
    const centerWing = state.wings.center;
    const leftWing = state.wings.left;
    const rightWing = state.wings.right;

    const centerW = centerWing ? centerWing.width : state.width;
    const centerD = centerWing ? centerWing.depth : state.depth;
    const centerH = _wingCabinetHeight(centerWing, state.globalHeight || 240);

    // Left wing protrudes in -Z direction by its width
    const leftProtrusion = leftWing ? leftWing.width : 0;
    // Right wing protrudes in -Z direction by its width
    const rightProtrusion = rightWing ? rightWing.width : 0;
    const sideProtrusion = Math.max(leftProtrusion, rightProtrusion);

    let totalWidth = centerW;
    let targetX = 0;
    if (state.desk && state.desk.side !== 'none') {
        totalWidth += state.desk.width;
        targetX = (state.desk.side === 'left') ? -state.desk.width/2 : state.desk.width/2;
    }
    // Account for side cabinet(s) in camera framing.
    // The side cabinet protrudes sideways by scData.width (the slider value).
    const centerWingForSC = state.wings.center;
    const sc = centerWingForSC ? centerWingForSC.sideCabinet : null;
    if (sc && sc.side !== 'none') {
        const scProtrusion = sc.width || 40; // world X extent = protrusion
        const scSideVal = sc.side;
        if (scSideVal === 'right' || scSideVal === 'both') {
            totalWidth += scProtrusion;
            targetX += scProtrusion / 2;
        }
        if (scSideVal === 'left' || scSideVal === 'both') {
            totalWidth += scProtrusion;
            targetX -= scProtrusion / 2;
        }
        // For 'both', the two adjustments cancel out in targetX (symmetric), totalWidth += 2*scProtrusion
        if (scSideVal === 'both') {
            // Undo the double targetX shift — symmetric, so center stays at 0
            targetX = 0;
        }
    }

    const hasAnyWing = leftWing || rightWing;
    const hasCorner = state.corner && state.corner.side !== 'none';

    // Shared-space: frame every part together (not just the active host).
    // Skip when isolating one unit for edit (mirror corner wing-edit).
    // Also used in 3d overview — corner+linear spaces must not use single-cabinet corner cams.
    const _spacePairInfo = (typeof window._getSpacePairInfo === 'function')
        ? window._getSpacePairInfo() : null;
    const _spaceCombinedView = (_spacePairInfo && _spacePairInfo.count >= 2
        && !window._spaceIsolateMode
        && typeof window._computeSpacePairCaptureView === 'function')
        ? window._computeSpacePairCaptureView(_spacePairInfo) : null;

    if (state.viewMode === 'blueprint' && !_spaceCombinedView) {
        // Single-cabinet blueprint: shift for side elevation
        totalWidth += centerD + 120;
        targetX += (centerD + 60) / 2;
    }

    const maxColH = centerH;
    let fitHeight = maxColH + 120;
    let fitWidth = totalWidth + sideProtrusion + 150;

    if (state.viewMode === 'blueprint' && !_spaceCombinedView) {
        fitHeight += 80;
        fitWidth += 80;
    }

    let targetY = maxColH / 2;
    if (state.viewMode === 'blueprint' && !_spaceCombinedView) targetY -= 25;

    if (_spaceCombinedView) {
        targetX = _spaceCombinedView.camTarget[0];
        targetY = _spaceCombinedView.camTarget[1];
        fitHeight = _spaceCombinedView.fitH;
        fitWidth = _spaceCombinedView.fitW;
        if (state.viewMode === 'blueprint') {
            fitHeight += 40;
            fitWidth += 40;
        }
    }

    // Isolate: frame the active unit at its space offset (not scene origin)
    let _spaceIsoOff = null;
    let _spaceIsoFront = null;
    if (window._spaceIsolateMode && _spacePairInfo && typeof window._spaceOffsetForSlot === 'function') {
        _spaceIsoOff = window._spaceOffsetForSlot(_spacePairInfo.activeSlot) || { x: 0, y: 0, z: 0, rot: 0 };
        const _isoTh = _spaceRotY(_spaceIsoOff);
        _spaceIsoFront = { x: Math.sin(_isoTh), z: Math.cos(_isoTh) };
        targetX += (_spaceIsoOff.x || 0);
        targetY += (_spaceIsoOff.y || 0);
    }
    
    camera.fov = 45;
    camera.updateProjectionMatrix();

    const distY = fitHeight / (2 * Math.tan(Math.PI * camera.fov / 360));
    const distX = fitWidth / (2 * Math.tan(Math.PI * camera.fov / 360)) / camera.aspect;
    const targetDistance = Math.max(distY, distX);

    // 3D mode with wings or corner: use preset-specific camera positions
    if ((hasAnyWing || hasCorner) && state.viewMode !== 'front' && state.viewMode !== 'blueprint') {
        controls.enableRotate = true;
        // Kitchen L still edits cells in 3D — keep arrow cursor + dim/button overlays.
        // (Removing front-mode here was restoring the OrbitControls grab hand between units.)
        const _kitKeepEditCursor = state.presetId === 'kitchen';
        if (_kitKeepEditCursor) {
            container.classList.add('front-mode');
            dimLayer.style.display = 'block';
            buttonsLayer.style.display = 'block';
        } else {
            container.classList.remove('front-mode');
            dimLayer.style.display = 'none';
            buttonsLayer.style.display = 'none';
        }
        scene.background = new THREE.Color(0xeceff1);
        dirLight.position.set(120, 510, 600);
        window._applyLighting('studio');
        floor.visible = true;

        // User already orbited — keep their camera angle, just refresh overlays
        if (window._orbitFree) {
            if (_kitKeepEditCursor) container.classList.add('front-mode');
            controls.enabled = true;
            controls.update();
            if (typeof buildDragHandlesUI === 'function') buildDragHandlesUI();
            if (typeof updateQuickEditPanelUI === 'function') updateQuickEditPanelUI();
            return;
        }

        // Snap to preset camera only once — don't restart animation on every dimension change
        if (!window._camAnim && (window._forceCameraAnim || !window._corner3dCamPositioned)) {
            window._forceCameraAnim = false;
            window._corner3dCamPositioned = true;
            const pid = state.presetId || '';
            let camPos, camTarget;
            // Multi-cabinet space overview: frame the whole pair AABB (corner L + companions)
            if (_spaceCombinedView && _spaceCombinedView.camPos && _spaceCombinedView.camTarget) {
                camPos = new THREE.Vector3(
                    _spaceCombinedView.camPos[0],
                    _spaceCombinedView.camPos[1],
                    _spaceCombinedView.camPos[2]
                );
                camTarget = new THREE.Vector3(
                    _spaceCombinedView.camTarget[0],
                    _spaceCombinedView.camTarget[1],
                    _spaceCombinedView.camTarget[2]
                );
            } else {
            const _kitL = pid === 'kitchen' && state.wings && state.wings.center && state.wings.center.kitchenCornerL
                && (state.wings.left || state.wings.right);
            if (_kitL) {
                // Frame both L arms + uppers from the open corner
                const _kitSide = state.wings.right ? 'right' : 'left';
                if (_kitSide === 'right') {
                    camPos    = new THREE.Vector3(420, 320, 520);
                    camTarget = new THREE.Vector3(40, 90, 120);
                } else {
                    camPos    = new THREE.Vector3(-420, 320, 520);
                    camTarget = new THREE.Vector3(-40, 90, 120);
                }
            } else if (pid === 'corner-right') {
                camPos    = new THREE.Vector3(-221.1, 283.8, 368.5);
                camTarget = new THREE.Vector3(0, 120, 0);
            } else if (pid === 'corner-left') {
                camPos    = new THREE.Vector3(271.9, 249.1, 375);
                camTarget = new THREE.Vector3(-43.2, 117.9, 31.7);
            } else if (pid === 'walkin') {
                camPos    = new THREE.Vector3(-248.77, 336.74, 494.33);
                camTarget = new THREE.Vector3(107.54, 109.88, 32.81);
            } else {
                camPos    = new THREE.Vector3(-273.30, 268.26, 509.30);
                camTarget = new THREE.Vector3(85.38, 124.15, 68.29);
            }
            }
            const oldCamPos2  = camera.position.clone();
            const oldTarget2  = controls.target.clone();
            controls.enabled       = false;
            controls.enableDamping = false;
            window._camAnim = {
                fromPos:    oldCamPos2,
                fromTarget: oldTarget2,
                toPos:      camPos,
                toTarget:   camTarget,
                t:        0,
                duration: 0.6,
                onDone:   null
            };
        } else if (!window._camAnim) {
            controls.enabled = true;
        }
        controls.update();
        if(typeof buildDragHandlesUI === 'function') buildDragHandlesUI();
        if(typeof updateQuickEditPanelUI === 'function') updateQuickEditPanelUI();
        return;
    }

    if (state.viewMode === 'front' || state.viewMode === 'blueprint') {
        let toPosArr = [targetX, targetY, targetDistance];
        let toTargetArr = [targetX, targetY, 0];
        // Approach the unit along its local front so rotated / offset slots frame correctly
        if (_spaceIsoOff && _spaceIsoFront) {
            const cz = _spaceIsoOff.z || 0;
            toTargetArr = [targetX, targetY, cz];
            toPosArr = [
                targetX + _spaceIsoFront.x * targetDistance,
                targetY,
                cz + _spaceIsoFront.z * targetDistance
            ];
        }
        controls.enableRotate = (state.viewMode === 'front'); container.classList.add('front-mode');
        dirLight.position.set(120, 510, 600);
        
        if (state.viewMode === 'blueprint') {
            scene.background = new THREE.Color(0xffffff);
            window._applyLighting('blueprint');
            dimLayer.style.display = 'none';
            buttonsLayer.style.display = 'none';
            floor.visible = false;
        } else {
            scene.background = new THREE.Color(0xeceff1);
            window._applyLighting('front');
            dimLayer.style.display = 'block';
            buttonsLayer.style.display = 'block';
            floor.visible = true;
            // Clear blueprint overlay when leaving blueprint mode
            const bpLayer = document.getElementById('blueprint-layer');
            if (bpLayer) { bpLayer.style.display = 'none'; bpLayer.innerHTML = ''; }
        }

        // Don't restart camera animation on every dimension change — only when explicitly requested
        const shouldAnimFrontCam = !window._camAnim && (window._forceCameraAnim || !window._frontCamPositioned);
        if (shouldAnimFrontCam) {
            window._forceCameraAnim = false;
            window._frontCamPositioned = true;
        const oldCamPos = camera.position.clone();
        const oldTarget = controls.target.clone();
        controls.enabled = false;
        controls.enableDamping = false;
        window._camAnim = {
            fromPos: oldCamPos,
            fromTarget: oldTarget,
            toPos: new THREE.Vector3(...toPosArr),
            toTarget: new THREE.Vector3(...toTargetArr),
            t: 0,
            duration: 0.6,
            onDone: null
        };
        } else if (!window._camAnim) {
            controls.enabled = true;
        }
    } else {
        // 3D mode — only reset camera if user hasn't manually orbited
        if (!window._orbitFree) {
            if (_spaceCombinedView && _spaceCombinedView.camPos && _spaceCombinedView.camTarget) {
                // Shared-space overview while editing a linear unit next to a corner/L
                camera.position.set(
                    _spaceCombinedView.camPos[0],
                    _spaceCombinedView.camPos[1],
                    _spaceCombinedView.camPos[2]
                );
                controls.target.set(
                    _spaceCombinedView.camTarget[0],
                    _spaceCombinedView.camTarget[1],
                    _spaceCombinedView.camTarget[2]
                );
            } else {
            const _isoCz = (_spaceIsoOff && _spaceIsoOff.z) || 0;
            if (_spaceIsoFront) {
                camera.position.set(
                    targetX + _spaceIsoFront.x * targetDistance * 0.8 + _spaceIsoFront.z * targetDistance * 0.6,
                    maxColH * 0.8 + ((_spaceIsoOff && _spaceIsoOff.y) || 0),
                    _isoCz + _spaceIsoFront.z * targetDistance * 0.8 - _spaceIsoFront.x * targetDistance * 0.6
                );
            } else {
                camera.position.set(targetX + targetDistance * 0.6, maxColH * 0.8, targetDistance * 0.8);
            }
            controls.target.set(targetX, maxColH / 2 + ((_spaceIsoOff && _spaceIsoOff.y) || 0), _isoCz);
            }
        }
        controls.enableRotate = true;
        scene.background = new THREE.Color(0xeceff1);
        dirLight.position.set(120, 510, 600);
        window._applyLighting('studio');
        // Kitchen (incl. ר corner) still needs cell pills / + buttons while in 3d.
        // front-mode here is only for the arrow cursor — rotate stays enabled above.
        if (state.presetId === 'kitchen') {
            container.classList.add('front-mode');
            dimLayer.style.display = 'block';
            buttonsLayer.style.display = 'block';
        } else {
            container.classList.remove('front-mode');
            dimLayer.style.display = 'none';
            buttonsLayer.style.display = 'none';
        }
        floor.visible = true;
        controls.enabled = true;
        controls.update();
    }
    if(typeof buildDragHandlesUI === 'function') buildDragHandlesUI();
    if(typeof updateQuickEditPanelUI === 'function') updateQuickEditPanelUI();
}

function buildCabinet() {
    if (typeof window._syncPartColorScope === 'function') window._syncPartColorScope();
    // Order options panel: LED auto-mark and per-cabinet values follow every rebuild
    if (typeof window._syncOrderOptsUI === 'function') window._syncOrderOptsUI();
    if (typeof window._ensureAllStretcherShelfIdxs === 'function') window._ensureAllStretcherShelfIdxs();
    // Robot-vac keeps צוקל cancelled; restore plinth if the appliance was cleared elsewhere
    if (typeof window._syncAllRobotVacPlinths === 'function') window._syncAllRobotVacPlinths();
    if (typeof window._syncEditorFloorGrid === 'function') window._syncEditorFloorGrid();
    if (typeof window._kitSyncFollowingUppers === 'function') window._kitSyncFollowingUppers();

    // Outside תכנון חדר / תצוגה חופשית the room is only an editor backdrop (see _syncRoomBackdrop).
    // While room-plan UI is open, a temporary front view (autosave thumbnail) must not turn
    // the room off permanently — _buildRoom skips that build instead.
    window._lastBuildAt = performance.now();
    if (state.viewMode !== 'room-plan' && !_roomUiActive()) {
        window._roomVisible = _editorRoomWanted();
    } else if (state.viewMode === 'room-plan' && window._roomVisible === false) {
        _roomDbg('buildCabinet: re-enabling room inside room plan');
        window._roomVisible = true;
    }

    while(cabinetGroup.children.length > 0) cabinetGroup.remove(cabinetGroup.children[0]);
    if (typeof window._clearRoomMirrorMeshes === 'function') window._clearRoomMirrorMeshes();
    window._shadowFlagsDirty = true;
    hitBoxes = [];
    wingHitBoxes = [];
    deskHitBoxes = [];
    window.deskHitBoxes = deskHitBoxes;
    doorMeshes = [];
    window.doorMeshes = doorMeshes;
    window._doorHandleObjs = [];
    _handleCtx = null;
    if (currentHoveredDoor) {
        if (typeof _clearDoorHoverOpacity === 'function') _clearDoorHoverOpacity(currentHoveredDoor);
        else if (currentHoveredDoor.material) {
            currentHoveredDoor.material.transparent = false;
            currentHoveredDoor.material.opacity = 1;
        }
    }
    currentHoveredDoor = null;
    if (typeof _resetSharedMaterialOpacity === 'function') _resetSharedMaterialOpacity();
    state.dimData = []; state.bpData = [];
    dragHandlesData = { horizontal: [], vertical: [], roofs: [], desk: [], partitions: [], floors: [], selectAll: [], upperUnit: [] };
    // Reset part-paint / shelf-pick mesh lists
    window.partMeshes = [];
    window.shelfPickMeshes = [];
    window.shelfWallOccluders = [];
    // Remove wing hover highlight (it lives on scene, not cabinetGroup)
    if (typeof window._removeWingHighlight === 'function') window._removeWingHighlight();

    // Render all active wings
    // We temporarily swap activeWing to read each wing's data via the proxy.
    // IMPORTANT: clear _activeUpperUnit during rendering so the proxy reads the correct wing data
    // (not the upper unit data) when rendering the lower cabinet.
    const savedActiveUpperUnit = state._activeUpperUnit;
    state._activeUpperUnit = null;

    const savedActiveWing = state.activeWing;
    const centerWing = state.wings.center;
    const inEditMode = state.wingEditMode;

    // Legacy kitchen corner stubs were KIT_DEPTH wide and left a visible gap beside adjacent runs
    if (!window._spaceCompanionBuilding && typeof window._normalizeKitchenCornerStub === 'function') {
        window._normalizeKitchenCornerStub();
    }

    // Always render center wing from center data
    state.activeWing = 'center';
    _buildGroup = cabinetGroup;
    // When editing an upper unit inline (savedActiveUpperUnit is set), the lower cabinet is NOT active
    // (no cell overlays / drag handles on the lower cabinet while editing the upper unit)
    _isActiveWingBuild = (savedActiveWing === 'center') && !savedActiveUpperUnit;
    // In edit mode, only render the active wing (center cabinet is NOT rendered when editing a side/front wing)
    // Kitchen corner stub with 0 columns: hide carcass — only the full-corner L should show
    const _skipEmptyKitCornerCenter = !!(
        state.presetId === 'kitchen' &&
        centerWing && centerWing.kitchenCornerL &&
        (!centerWing.columns || !centerWing.columns.length)
    );
    if ((!inEditMode || savedActiveWing === 'center') && !_skipEmptyKitCornerCenter) {
        // For sliding wardrobes: render at full depth. Door system added by buildSlidingDoorCabinet().
        const _isSliding = state.presetId === 'sliding' && centerWing && centerWing.slidingDoor && centerWing.slidingDoor.enabled;
        _ppWingId = 'center';
        _buildWingGeometry(cabinetGroup, 0, 0, 0, _isActiveWingBuild);
    }

    // ---- Upper Units: render each upperUnit_* wing above its parent ----
    // Each wing (center, left, right) can have its own upper unit stored as state.wings['upperUnit_'+wingId]
    // state._activeUpperUnit (e.g. 'upperUnit_center') controls which upper unit gets cell-selection overlays.
    // state.activeWing is NEVER set to an upperUnit_* key — it always stays as the parent wing.
    Object.keys(state.wings).forEach(function(uuKey) {
        if (!uuKey.startsWith('upperUnit_')) return;
        const uuWing = state.wings[uuKey];
        if (!uuWing || !uuWing._isUpperUnit) return;
        const parentId = uuWing._parentWingId || 'center';
        const parentWing = state.wings[parentId];
        if (!parentWing) return;

        // In edit mode: only render if we're editing this upper unit's parent
        if (inEditMode && savedActiveWing !== parentId) return;

        // Compute Y offset above parent wing.
        // Kitchen: sit on the worktop line (globalHeight) — ignore tall fridge niches.
        let mainH = parentWing.globalHeight || 240;
        if (parentWing.columns && parentWing.columns.length > 0) {
            if (state.presetId === 'kitchen') {
                const baseHs = parentWing.columns
                    .filter(function(c) {
                        if (!c) return false;
                        if (c._kitFridgePrev) return false;
                        const gh = parentWing.globalHeight || 88;
                        return (c.height || gh) <= gh + 8;
                    })
                    .map(function(c) { return c.height || parentWing.globalHeight || 88; });
                mainH = baseHs.length ? Math.max.apply(null, baseHs) : (parentWing.globalHeight || 88);
            } else {
                mainH = Math.max(...parentWing.columns.map(c => c.height));
            }
        }

        const upperGroup = new THREE.Group();
        upperGroup.position.y = mainH + (uuWing._upperGap || 60);

        // Optional crown fascia from wall-cabinet top to room ceiling (kitchen upperMode=crown)
        if (state.presetId === 'kitchen' && uuWing._kitCrownH > 2) {
            try {
                const crownH = uuWing._kitCrownH;
                const crownW = uuWing.width || parentWing.width || 60;
                const crownD = Math.min(uuWing.depth || 35, 35);
                const crownMat = new THREE.MeshStandardMaterial({
                    color: 0xe8eef5, roughness: 0.78, metalness: 0.02
                });
                const crown = new THREE.Mesh(new THREE.BoxGeometry(crownW, crownH, crownD), crownMat);
                crown.position.set(0, (uuWing.globalHeight || 70) + crownH / 2, -(parentWing.depth || 56) / 2 + crownD / 2 + 1);
                crown.userData = { noSelect: true, kitCrown: true };
                upperGroup.add(crown);
            } catch (eCrown) { /* ignore */ }
        }

        // For left/right wings, the upper unit must be offset to match the parent wing's X/Z position
        if (parentId === 'left') {
            const leftEdgeX = centerWing ? -centerWing.width / 2 : -80;
            const parentD = parentWing.depth || 54;
            const parentW = parentWing.width || 80;
            const centerD = centerWing ? centerWing.depth : 54;
            const leftPos = parentWing.wingPosition || 'side';
            const leftFcSize = (parentWing.fullCorner && parentWing.fullCorner.size) || 100;
            let leftX, leftZ;
            if (leftPos === 'side') {
                leftX = leftEdgeX - parentD / 2;
                leftZ = -centerD / 2 + parentW / 2;
            } else if (leftPos === 'full_corner') {
                leftX = leftEdgeX - leftFcSize + parentD / 2;
                leftZ = -centerD / 2 + leftFcSize + parentW / 2;
            } else {
                leftX = leftEdgeX + parentD / 2;
                leftZ = centerD / 2 + parentW / 2;
            }
            if (inEditMode) {
                // In edit mode the left wing is rendered at origin — upper unit follows
                upperGroup.position.x = (uuWing._upperOffsetX || 0);
                upperGroup.position.z = 0;
            } else {
                upperGroup.position.x = leftX + (uuWing._upperOffsetX || 0);
                upperGroup.position.z = leftZ;
            }
            upperGroup.rotation.y = Math.PI / 2;
        } else if (parentId === 'right') {
            const rightEdgeX = centerWing ? centerWing.width / 2 : 80;
            const parentD = parentWing.depth || 54;
            const parentW = parentWing.width || 80;
            const centerD = centerWing ? centerWing.depth : 54;
            const rightPos = parentWing.wingPosition || 'side';
            const rightFcSize = (parentWing.fullCorner && parentWing.fullCorner.size) || 100;
            let rightX, rightZ;
            if (rightPos === 'side') {
                rightX = rightEdgeX + parentD / 2;
                rightZ = -centerD / 2 + parentW / 2;
            } else if (rightPos === 'full_corner') {
                rightX = rightEdgeX + rightFcSize - parentD / 2;
                rightZ = -centerD / 2 + rightFcSize + parentW / 2;
            } else {
                rightX = rightEdgeX - parentD / 2;
                rightZ = centerD / 2 + parentW / 2;
            }
            if (inEditMode) {
                // In edit mode the right wing is rendered at origin — upper unit follows
                upperGroup.position.x = (uuWing._upperOffsetX || 0);
                upperGroup.position.z = 0;
            } else {
                upperGroup.position.x = rightX + (uuWing._upperOffsetX || 0);
                upperGroup.position.z = rightZ;
            }
            upperGroup.rotation.y = -Math.PI / 2;
        } else {
            // center: apply horizontal offset only
            upperGroup.position.x = (uuWing._upperOffsetX || 0);
        }
        // Kitchen wall cabinets hang on the wall: shallower than the base, so push them back
        // along the parent's local −Z until both backs are flush.
        if (state.presetId === 'kitchen') {
            const _uuBack = ((parentWing.depth || 56) - (uuWing.depth || 35)) / 2;
            if (_uuBack > 0) {
                const _rotY = upperGroup.rotation.y;
                upperGroup.position.x += -Math.sin(_rotY) * _uuBack;
                upperGroup.position.z += -Math.cos(_rotY) * _uuBack;
            }
        }

        // Temporarily set activeWing to uuKey so _buildWingGeometry renders it correctly
        // (cell overlays, drag handles, etc. only appear when _isActiveWingBuild = true)
        // Use savedActiveUpperUnit (not state._activeUpperUnit which was cleared above)
        const _isUUActive = (savedActiveUpperUnit === uuKey);
        state.activeWing = uuKey;
        _buildGroup = upperGroup;
        _isActiveWingBuild = _isUUActive;
        _ppWingId = uuKey;
        upperGroup.userData.wingId = uuKey;
        // Upper units never have a decorative plinth — force noPlinth on all columns
        // (handles both newly created and existing saved upper units)
        uuWing.columns.forEach(col => { col.noPlinth = true; });
        // Legacy upper units defaulted to wingPosition:'side' via createWingData — that made
        // door clipping treat them as side wings. Normalize to front (not a lateral wing).
        if (!uuWing.wingPosition || uuWing.wingPosition === 'side') {
            uuWing.wingPosition = 'front';
        }
        _buildWingGeometry(upperGroup, 0, 0, 0, _isUUActive);

        // Restore
        state.activeWing = savedActiveWing;
        _buildGroup = cabinetGroup;
        _isActiveWingBuild = (savedActiveWing === 'center') && !savedActiveUpperUnit;

        cabinetGroup.add(upperGroup);

        // When this upper unit is the active one, expose its group for overlay coordinate transforms
        // so that updateDragHandlesPosition correctly maps local Y coords to world space
        if (_isUUActive) {
            window._activeWingGroup = upperGroup;
        }

        // Add drag handle data for repositioning the upper unit left/right
        // worldX = center of upper unit in world space; worldY = top of upper unit + 8cm above
        {
            const uuH = Math.max(...uuWing.columns.map(c => c.height));
            const worldX = upperGroup.position.x; // already includes _upperOffsetX
            const worldY = upperGroup.position.y + uuH + 8;
            dragHandlesData.upperUnit.push({ uuKey, worldX, worldY });
        }

        // Add a wing-level hit box for the upper unit so clicking it enters inline edit mode.
        // For left/right wing upper units: only add the hit box when in edit mode for that parent wing
        // (so in free mode you can't accidentally click the side-wing upper unit).
        // For center wing upper units: add in free mode as before.
        // Kitchen stays in free mode, so every arm's wall cabinets must be clickable there.
        const _uuHitAllowed = !savedActiveUpperUnit && (
            (parentId === 'center' || state.presetId === 'kitchen')
                ? !inEditMode
                : (inEditMode && savedActiveWing === parentId)
        );
        if (_uuHitAllowed) {
            const uuW = uuWing.width || 160;
            const uuH = Math.max(...uuWing.columns.map(c => c.height));
            const uuD = uuWing.depth || 54;
            // For left/right wings the upper unit is rotated ±90° around Y,
            // so the hit box must also be rotated to match the visual geometry.
            const uuHitGeo = new THREE.BoxGeometry(uuW + 2, uuH + 2, uuD + 2);
            const uuHitMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, depthTest: false });
            const uuHit = new THREE.Mesh(uuHitGeo, uuHitMat);
            uuHit.renderOrder = 999;
            uuHit.position.set(upperGroup.position.x, upperGroup.position.y + uuH / 2, upperGroup.position.z);
            // Copy the same rotation as the upper unit group so raycasting and highlight match
            uuHit.rotation.copy(upperGroup.rotation);
            uuHit.userData = { wingId: uuKey };
            cabinetGroup.add(uuHit);
            wingHitBoxes.push(uuHit);
        }
    });

    // NOTE: _activeUpperUnit is restored AFTER all lower-cabinet wings are rendered.
    // Restoring it here (before left/right wing rendering) would cause the proxy to read
    // the upper unit's data (e.g. height=40) instead of the wing's data (height=240).
    // See restore point below, after left/right wing rendering.

    // In free mode: add hit box for center wing (for hover detection) when other wings or side cabinet exist
    const _hasSC = centerWing && centerWing.sideCabinet && centerWing.sideCabinet.side !== 'none';
    if (!inEditMode && (state.wings.left || state.wings.right || _hasSC) && !_skipEmptyKitCornerCenter) {
        const cW = centerWing ? centerWing.width : 160;
        const cD = centerWing ? centerWing.depth : 54;
        const cCols = centerWing && centerWing.columns;
        const cH = (cCols && cCols.length)
            ? Math.max(...cCols.map(c => c.height))
            : (centerWing && centerWing.globalHeight) || 240;
        const whbGeo = new THREE.BoxGeometry(cW + 2, cH + 2, cD + 2);
        const whbMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, depthTest: false });
        const whb = new THREE.Mesh(whbGeo, whbMat);
        whb.renderOrder = 999;
        whb.position.set(0, cH / 2, 0);
        whb.userData = { wingId: 'center' };
        cabinetGroup.add(whb);
        wingHitBoxes.push(whb);
    }

    // Render left wing: positioned at left edge of center, rotated 90° around Y
    if (state.wings.left && (!inEditMode || savedActiveWing === 'left')) {
        const leftGroup = new THREE.Group();
        const leftEdgeX = centerWing ? -centerWing.width / 2 : -80;
        const leftWing = state.wings.left;
        const centerD = centerWing ? centerWing.depth : 54;
        const leftWingD = leftWing.depth || 54;
        const leftWingW = leftWing.width || 80;
        const leftPos = leftWing.wingPosition || 'side';
        const leftFcSize = (leftWing.fullCorner && leftWing.fullCorner.size) || 100;
        let leftX, leftZ, leftRotY;
        if (leftPos === 'side') {
            leftX = leftEdgeX - leftWingD / 2;
            leftZ = -centerD / 2 + leftWingW / 2;
            leftRotY = Math.PI / 2;
        } else if (leftPos === 'full_corner') {
            // Wing sits beyond the L unit's full depth (rotated +PI/2)
            // L total depth = leftFcSize (cd = 100). Wing starts at Z = -centerD/2 + leftFcSize
            // Wing back aligns with L left outer edge: leftX - leftWingD/2 = leftEdgeX - leftFcSize
            leftX = leftEdgeX - leftFcSize + leftWingD / 2;
            // Wing Z center: L back face at -centerD/2, L front face at -centerD/2 + leftFcSize
            // Wing runs from -centerD/2 + leftFcSize onward
            leftZ = -centerD / 2 + leftFcSize + leftWingW / 2;
            leftRotY = Math.PI / 2;
        } else {
            // front
            leftX = leftEdgeX + leftWingD / 2;
            leftZ = centerD / 2 + leftWingW / 2;
            leftRotY = Math.PI / 2;
        }
        leftGroup.rotation.y = leftRotY;
        // In edit mode, render at origin (no offset) so front view works correctly
        leftGroup.position.set(inEditMode ? 0 : leftX, 0, inEditMode ? 0 : leftZ);
        leftGroup.userData.wingId = 'left';
        cabinetGroup.add(leftGroup);
        // full_corner with no return units: only buildFullCornerUnit draws the L — skip empty arm carcass
        const _skipEmptyLeftFC = leftPos === 'full_corner' && (!leftWing.columns || !leftWing.columns.length);
        if (!_skipEmptyLeftFC) {
            state.activeWing = 'left';
            _buildGroup = leftGroup;
            // When editing the upper unit of this wing, the lower wing is NOT the active build
            // (no cell overlays / drag handles on the lower cabinet while editing the upper unit)
            _isActiveWingBuild = (savedActiveWing === 'left') && !savedActiveUpperUnit;
            _ppWingId = 'left';
            _buildWingGeometry(leftGroup, 0, 0, 0, _isActiveWingBuild);
            _buildGroup = cabinetGroup;
            // In free mode: add hit box for hover detection (no opacity change here)
            if (!inEditMode && leftWing.columns && leftWing.columns.length) {
                const wingH = Math.max(...leftWing.columns.map(c => c.height));
                const whbGeo = new THREE.BoxGeometry(leftWingD + 2, wingH + 2, leftWingW + 2);
                const whbMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, depthTest: false });
                const whb = new THREE.Mesh(whbGeo, whbMat);
                whb.renderOrder = 999;
                whb.position.set(leftX, wingH / 2, leftZ);
                whb.userData = { wingId: 'left' };
                cabinetGroup.add(whb);
                wingHitBoxes.push(whb);
            }
        }
    }

    // Render right wing: positioned at right edge of center, rotated -90° around Y
    if (state.wings.right && (!inEditMode || savedActiveWing === 'right')) {
        const rightGroup = new THREE.Group();
        const rightEdgeX = centerWing ? centerWing.width / 2 : 80;
        const rightWing = state.wings.right;
        const centerD = centerWing ? centerWing.depth : 54;
        const rightWingD = rightWing.depth || 54;
        const rightWingW = rightWing.width || 80;
        const rightPos = rightWing.wingPosition || 'side';
        const rightFcSize = (rightWing.fullCorner && rightWing.fullCorner.size) || 100;
        let rightX, rightZ, rightRotY;
        if (rightPos === 'side') {
            rightX = rightEdgeX + rightWingD / 2;
            rightZ = -centerD / 2 + rightWingW / 2;
            rightRotY = -Math.PI / 2;
        } else if (rightPos === 'full_corner') {
            // Wing sits beyond the L unit's full depth (rotated -PI/2)
            // L total depth = rightFcSize (cd = 100). Wing starts at Z = -centerD/2 + rightFcSize
            // Wing back aligns with L right outer edge: rightX + rightWingD/2 = rightEdgeX + rightFcSize
            rightX = rightEdgeX + rightFcSize - rightWingD / 2;
            // Wing Z center: L back face at -centerD/2, L front face at -centerD/2 + rightFcSize
            // Wing runs from -centerD/2 + rightFcSize onward
            rightZ = -centerD / 2 + rightFcSize + rightWingW / 2;
            rightRotY = -Math.PI / 2;
        } else {
            // front
            rightX = rightEdgeX - rightWingD / 2;
            rightZ = centerD / 2 + rightWingW / 2;
            rightRotY = -Math.PI / 2;
        }
        rightGroup.rotation.y = rightRotY;
        // In edit mode, render at origin (no offset) so front view works correctly
        rightGroup.position.set(inEditMode ? 0 : rightX, 0, inEditMode ? 0 : rightZ);
        rightGroup.userData.wingId = 'right';
        cabinetGroup.add(rightGroup);
        // full_corner with no return units: only buildFullCornerUnit draws the L — skip empty arm carcass
        const _skipEmptyRightFC = rightPos === 'full_corner' && (!rightWing.columns || !rightWing.columns.length);
        if (!_skipEmptyRightFC) {
            state.activeWing = 'right';
            _buildGroup = rightGroup;
            // When editing the upper unit of this wing, the lower wing is NOT the active build
            _isActiveWingBuild = (savedActiveWing === 'right') && !savedActiveUpperUnit;
            _ppWingId = 'right';
            _buildWingGeometry(rightGroup, 0, 0, 0, _isActiveWingBuild);
            _buildGroup = cabinetGroup;
            // In free mode: add hit box for hover detection (no opacity change here)
            if (!inEditMode && rightWing.columns && rightWing.columns.length) {
                const wingH = Math.max(...rightWing.columns.map(c => c.height));
                const whbGeo = new THREE.BoxGeometry(rightWingD + 2, wingH + 2, rightWingW + 2);
                const whbMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, depthTest: false });
                const whb = new THREE.Mesh(whbGeo, whbMat);
                whb.renderOrder = 999;
                whb.position.set(rightX, wingH / 2, rightZ);
                whb.userData = { wingId: 'right' };
                cabinetGroup.add(whb);
                wingHitBoxes.push(whb);
            }
        }
    }

    // Restore _activeUpperUnit now that all lower-cabinet wings have been rendered.
    // This must happen AFTER left/right wing rendering so the proxy reads the correct
    // wing data (not the upper unit data) during _buildWingGeometry calls above.
    state._activeUpperUnit = savedActiveUpperUnit;

    // ---- Render side cabinet(s) (ארון צד הפוך) if configured on center wing ----
    // The side cabinet is an INVERTED side cabinet — its open face points OUTWARD (left or right).
    // Its back panel is against the main cabinet's side wall.
    //
    // sc.side can be 'right', 'left', or 'both' — renders on one or both sides.
    //
    // Geometry design:
    //   - scData.width  = main cabinet depth (fixed, e.g. 54cm) → this is the cabinet's local WIDTH (X)
    //   - scData.depth  = protrusion from wall (slider, e.g. 40cm) → this is the cabinet's local DEPTH (Z)
    //
    // After rotation by +PI/2 (right side) or -PI/2 (left side):
    //   Right side (+PI/2): local +Z → world +X (open face points right ✓), local +X → world +Z
    //   Left side  (-PI/2): local +Z → world -X (open face points left ✓), local +X → world -Z
    //
    // World position:
    //   X: right → mainW/2 + scProtrusion/2; left → -mainW/2 - scProtrusion/2
    //   Z: cabinet spans full main cabinet depth, centered at 0
    //   When doorExtra > 0: width grows toward the front only (inner local-X shift), back stays flush

    function _sideCabDoorExtraForSide(centerWing, scSide) {
        if (!centerWing || !centerWing.hasDoors) return 0;
        const cols = centerWing.columns;
        if (!cols || !cols.length) return 0;
        const edgeCol = (scSide === 'right') ? cols[cols.length - 1] : cols[0];
        if (!edgeCol.doors || !edgeCol.doors.length) return 0;
        // Main cabinet's depth already includes its doors (body shortened) — side cabinet matches at plain depth
        if (_centerDepthIncludesFronts()) return 0;
        return centerWing.thickness || state.thickness || 1.7;
    }

    const _renderOneSideCabinet = (scData, scSide, wingIdStr, isActive) => {
        const mainW = centerWing ? centerWing.width : 160;
        const centerD = centerWing ? centerWing.depth : 54;
        const doorExtra = _sideCabDoorExtraForSide(centerWing, scSide);
        const scLocalW = centerD + doorExtra;
        // Asymmetric width: extend toward front (door line), keep rear flush with main cabinet.
        // +PI/2 maps local X→world -Z; -PI/2 maps local X→world +Z — opposite build offsets.
        const scBuildOx = doorExtra > 0
            ? ((scSide === 'right') ? -doorExtra / 2 : doorExtra / 2)
            : 0;
        const scHitZ = doorExtra / 2;
        // X seam at top/back corner: after +PI/2, local z of top edge ≈ -depth/2+t/2 → world X = scX + z
        // sits t/2 past mainW/2; shift inward by half panel thickness (not full doorExtra).
        const scT = (centerWing && centerWing.thickness) || scData.thickness || state.thickness || 1.7;
        const scXFlush = doorExtra > 0 ? scT / 2 : 0;
        // Use per-side width; fall back to shared width for backward compat
        const scProtrusion = (scSide === 'right')
            ? (scData.widthRight || scData.width || 40)
            : (scData.widthLeft  || scData.width || 40);

        const origWidth = scData.width;
        const origDepth = scData.depth;
        const origColWidth = scData.columns[0] ? scData.columns[0].width : null;
        scData.width = scLocalW;
        scData.depth = scProtrusion;
        if (scData.columns[0]) {
            scData.columns[0].width = scLocalW - (scData.thickness || 1.7) * 2;
        }

        const scGroup = new THREE.Group();
        const scRotY = (scSide === 'right') ? Math.PI / 2 : -Math.PI / 2;
        scGroup.rotation.y = scRotY;
        const scX = (scSide === 'right')
            ? (mainW / 2 + scProtrusion / 2 - scXFlush)
            : (-mainW / 2 - scProtrusion / 2 + scXFlush);
        scGroup.position.set(scX, 0, 0);
        scGroup.userData.wingId = wingIdStr;
        cabinetGroup.add(scGroup);

        const prevActiveWing = state.activeWing;
        state.activeWing = wingIdStr;
        _buildGroup = scGroup;
        _isActiveWingBuild = isActive;
        _ppWingId = wingIdStr;
        _buildWingGeometry(scGroup, scBuildOx, 0, 0, isActive);
        _ppWingId = 'center';
        _buildGroup = cabinetGroup;
        state.activeWing = prevActiveWing;

        scData.width = origWidth;
        scData.depth = origDepth;
        if (scData.columns[0] && origColWidth !== null) scData.columns[0].width = origColWidth;

        // Add hit box for hover/click detection (only in free mode)
        if (!inEditMode) {
            const scH = scData.columns && scData.columns.length > 0
                ? Math.max(...scData.columns.map(c => c.height))
                : (scData.globalHeight || 240);
            // In world space after rotation: local X (centerD) → world Z, local Z (scProtrusion) → world X
            const whbGeo = new THREE.BoxGeometry(scProtrusion + 2, scH + 2, centerD + doorExtra + 2);
            const whbMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, depthTest: false });
            const whb = new THREE.Mesh(whbGeo, whbMat);
            whb.renderOrder = 999;
            whb.position.set(scX, scH / 2, scHitZ);
            whb.userData = { wingId: wingIdStr };
            cabinetGroup.add(whb);
            wingHitBoxes.push(whb);
        }
    };

    if (!inEditMode || savedActiveWing === 'center') {
        const scData = centerWing ? centerWing.sideCabinet : null;
        if (scData && scData.side !== 'none' && scData.columns && scData.columns.length > 0) {
            const scSideVal = scData.side;
            if (scSideVal === 'right' || scSideVal === 'both') {
                _renderOneSideCabinet(scData, 'right', 'sideCabinetRight', false);
            }
            if (scSideVal === 'left' || scSideVal === 'both') {
                _renderOneSideCabinet(scData, 'left', 'sideCabinetLeft', false);
            }
        }
    }

    // In sideCabinet edit mode: render only the active side cabinet at origin for front-view editing
    if (inEditMode && (savedActiveWing === 'sideCabinetRight' || savedActiveWing === 'sideCabinetLeft')) {
        const scData = centerWing ? centerWing.sideCabinet : null;
        if (scData && scData.columns && scData.columns.length > 0) {
            const centerD2 = centerWing ? centerWing.depth : 54;
            const _editSide2 = (savedActiveWing === 'sideCabinetRight') ? 'right' : 'left';
            const doorExtra2 = _sideCabDoorExtraForSide(centerWing, _editSide2);
            const scProtrusion2 = (_editSide2 === 'right')
                ? (scData.widthRight || scData.width || 40)
                : (scData.widthLeft  || scData.width || 40);
            const origWidth2 = scData.width;
            const origDepth2 = scData.depth;
            const origColWidth2 = scData.columns[0] ? scData.columns[0].width : null;
            scData.width = centerD2 + doorExtra2;
            scData.depth = scProtrusion2;
            if (scData.columns[0]) {
                scData.columns[0].width = (centerD2 + doorExtra2) - (scData.thickness || 1.7) * 2;
            }

            const scBuildOx2 = doorExtra2 > 0
                ? ((_editSide2 === 'right') ? -doorExtra2 / 2 : doorExtra2 / 2)
                : 0;

            const scEditGroup = new THREE.Group();
            cabinetGroup.add(scEditGroup);
            state.activeWing = savedActiveWing;
            _buildGroup = scEditGroup;
            _isActiveWingBuild = true;
            _buildWingGeometry(scEditGroup, scBuildOx2, 0, 0, true);
            _buildGroup = cabinetGroup;

            scData.width = origWidth2;
            scData.depth = origDepth2;
            if (scData.columns[0] && origColWidth2 !== null) scData.columns[0].width = origColWidth2;
        }
    }

    // Restore active wing
    state.activeWing = savedActiveWing;
    _isActiveWingBuild = true;
    // Expose the active wing's THREE.Group for overlay coordinate transforms.
    // When editing an upper unit inline, _activeWingGroup was already set to the upper unit's group
    // in the upper unit render loop above — don't overwrite it here.
    if (!savedActiveUpperUnit) {
        window._activeWingGroup = null;
        if (savedActiveWing !== 'center') {
            cabinetGroup.children.forEach(child => {
                if (child.isGroup && child.userData && child.userData.wingId === savedActiveWing) {
                    window._activeWingGroup = child;
                }
            });
        }
    }

    // Kitchen G-leg (3rd corner): L at return tip + optional run inward parallel to center
    Object.keys(state.wings).forEach(function(gKey) {
        if (!gKey || gKey.indexOf('gLeg_') !== 0) return;
        const gWing = state.wings[gKey];
        if (!gWing || gWing.wingPosition !== 'g_leg') return;
        if (state.presetId !== 'kitchen') return;
        const parentSide = gWing.parentWingId || gKey.replace(/^gLeg_/, '');
        const tip = (typeof window._kitchenGLegTipPose === 'function')
            ? window._kitchenGLegTipPose(parentSide) : null;
        if (!tip) return;

        // Tip L corner
        if (typeof window.buildKitchenCornerUnit === 'function') {
            const gCorner = window.buildKitchenCornerUnit(tip.cornerSide, gWing, {
                originX: tip.originX,
                originZ: tip.originZ
            });
            if (gCorner && gCorner.isGroup) {
                gCorner.userData.wingId = gKey;
                window[`_fullCornerGroup_${gKey}`] = gCorner;
            }
        }

        const gCols = gWing.columns || [];
        if (!gCols.length) return;

        const gGroup = new THREE.Group();
        const gW = gWing.width || 0;
        const dir = -tip.sign; // inward
        const legCenterX = tip.legStartX + dir * (gW / 2);
        gGroup.position.set(legCenterX, 0, tip.legZ);
        // Doors face into the U (world −Z): right tip uses π, left tip uses 0
        gGroup.rotation.y = (parentSide === 'right') ? Math.PI : 0;
        gGroup.userData.wingId = gKey;
        cabinetGroup.add(gGroup);

        state.activeWing = gKey;
        _buildGroup = gGroup;
        _isActiveWingBuild = (savedActiveWing === gKey) && !savedActiveUpperUnit;
        _ppWingId = gKey;
        _buildWingGeometry(gGroup, 0, 0, 0, _isActiveWingBuild);
        _buildGroup = cabinetGroup;

        if (!inEditMode && gCols.length) {
            const wingH = Math.max.apply(null, gCols.map(function(c) { return c.height; }));
            const gD = gWing.depth || 56;
            const whb = new THREE.Mesh(
                new THREE.BoxGeometry(gW + 2, wingH + 2, gD + 2),
                new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, depthTest: false })
            );
            whb.renderOrder = 999;
            whb.position.set(legCenterX, wingH / 2, tip.legZ);
            whb.userData = { wingId: gKey };
            cabinetGroup.add(whb);
            wingHitBoxes.push(whb);
        }

        if (_isActiveWingBuild && !savedActiveUpperUnit) {
            window._activeWingGroup = gGroup;
        }
        state.activeWing = savedActiveWing;
        _isActiveWingBuild = (savedActiveWing === 'center') && !savedActiveUpperUnit;
    });

    // Build full corner unit(s) if any wing has wingPosition === 'full_corner'
    // In edit mode: hide full corner when editing a side wing; show ONLY full corner when editing it
    const isFCEditMode = inEditMode && (savedActiveWing === 'full_corner_right' || savedActiveWing === 'full_corner_left');
    ['left','right'].forEach(side => {
        const fw = state.wings[side];
        if (!fw || fw.wingPosition !== 'full_corner') return;
        // Kitchen ר: the L is the main body — keep it visible while editing the stub or its return arm
        if (typeof window._isKitchenCornerWing === 'function' && window._isKitchenCornerWing(fw) &&
            typeof window.buildKitchenCornerUnit === 'function') {
            if (isFCEditMode && savedActiveWing !== `full_corner_${side}`) return;
            if (inEditMode && !isFCEditMode && savedActiveWing !== 'center' && savedActiveWing !== side) return;
            let kOffX = 0, kOffZ = 0;
            if (inEditMode && savedActiveWing === side) {
                // The return arm is drawn at the origin in edit mode — shift the L by the same amount
                const kEdge = centerWing ? centerWing.width / 2 : 80;
                const kCenterD = centerWing ? centerWing.depth : 54;
                const kFc = (fw.fullCorner && fw.fullCorner.size) || 100;
                const kSign = (side === 'right') ? 1 : -1;
                kOffX = -kSign * (kEdge + kFc - (fw.depth || 54) / 2);
                kOffZ = -(-kCenterD / 2 + kFc + (fw.width || 80) / 2);
            }
            const kGroup = window.buildKitchenCornerUnit(side, fw, { offsetX: kOffX, offsetZ: kOffZ });
            if (!inEditMode && typeof window.buildKitchenUpperCornerUnit === 'function') {
                window.buildKitchenUpperCornerUnit(side, fw, { offsetX: kOffX, offsetZ: kOffZ });
            }
            if (!inEditMode && kGroup && kGroup.isGroup) {
                const kSign = (side === 'right') ? 1 : -1;
                const kW = (fw.fullCorner && fw.fullCorner.size) || 90;
                const kH = (fw.globalHeight || 88) + 2.8;
                const kHit = new THREE.Mesh(
                    new THREE.BoxGeometry(kW + 2, kH + 2, kW + 2),
                    new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, depthTest: false })
                );
                kHit.renderOrder = 999;
                kHit.position.set(kGroup.position.x - kSign * kW / 2, kH / 2, kGroup.position.z + kW / 2);
                kHit.userData = { wingId: `full_corner_${side}` };
                cabinetGroup.add(kHit);
                wingHitBoxes.push(kHit);
            }
            return;
        }
        // In wing edit mode (editing the side wing): hide the full corner unit
        if (inEditMode && !isFCEditMode) return;
        // In full corner edit mode: only show the matching side's L-unit
        if (isFCEditMode && savedActiveWing !== `full_corner_${side}`) return;
        buildFullCornerUnit(side, fw);
        // Add hit box for the L-unit (only in free mode, not in any edit mode)
        if (!inEditMode) {
            const fcGroup = window[`_fullCornerGroup_${side}`];
            if (fcGroup) {
                const fcSign = (side === 'right') ? 1 : -1;
                const fcW = (fw.fullCorner && fw.fullCorner.size) || 100;
                const fcBodyD = centerWing ? centerWing.depth : state.depth;
                const fcWingD = fw.depth || 54;
                const fcD = fcBodyD + fcWingD; // total L depth
                const fcH = fw.globalHeight || state.globalHeight;
                // L origin (fcGroup.position): back-outer corner
                // L center: -sign*cw/2 in X, +cd/2 in Z from origin
                const fcHitGeo = new THREE.BoxGeometry(fcW + 2, fcH + 2, fcD + 2);
                const fcHitMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, depthTest: false });
                const fcHit = new THREE.Mesh(fcHitGeo, fcHitMat);
                fcHit.renderOrder = 999;
                fcHit.position.set(
                    fcGroup.position.x - fcSign * fcW / 2,
                    fcH / 2,
                    fcGroup.position.z + fcD / 2
                );
                fcHit.userData = { wingId: `full_corner_${side}` };
                cabinetGroup.add(fcHit);
                wingHitBoxes.push(fcHit);
            }
        }
    });

    // ── Room wall position: shift cabinetGroup X and add closure panels ──────
    // Only for linear/sliding presets (not corner/walkin)
    //
    // Closure panels form a thin-board surround (like a frame) around the gap:
    //   Side panel  : thin board (_closureW wide, _panelH tall, _cabD deep) — fills gap between wall and cabinet
    //   Ceiling panel: thin board (_ceilTotalW wide, _ceilThick tall, _cabD deep) — caps the top
    //   Depth panel : thin board (_closureW wide, _panelH tall, _depthThick deep) — closes the front face of gap
    //
    // Cabinet shifts by _closureW so its edge touches the side panel.
    // Each panel has its own width slider.
    {
        const _preset = state.presetId || 'linear';
        const _isLinearOrSliding = (_preset === 'linear' || _preset === 'sliding');
        const _spaceInfoRW = (typeof window._getSpacePairInfo === 'function') ? window._getSpacePairInfo() : null;
        const _skipRoomWallForCompanion = !!(!_spaceInfoRW ? false : _spaceInfoRW.activeSlot !== 0);
        const _rw = (_isLinearOrSliding && !_skipRoomWallForCompanion) ? (window._roomWall || state.roomWall || 'center') : 'center';

        // Reset ceiling mesh tracking
        window._closureCeilMeshes = [];

        if (_rw !== 'center' && _isLinearOrSliding && !window._autoClosuresActive()) {
            const _closureOn   = (window._closureEnabled !== false);
            // Left side panel width
            const _closureW    = _closureOn ? Math.max(1.8, parseFloat(window._closureWidth)      || 1.8) : 0;
            // Right side panel width (used in 'right' and 'both' modes)
            const _closureWR   = _closureOn ? Math.max(1.8, parseFloat(window._closureWidthRight) || 1.8) : 0;
            // Ceiling panel thickness (height of horizontal top panel)
            const _ceilThick   = _closureOn ? Math.max(1.8, parseFloat(window._closureCeilWidth)  || 1.8) : 0;
            // Depth panel thickness (thickness of front-face panel)
            const _depthThick  = _closureOn ? Math.max(1.8, parseFloat(window._closureDepthWidth) || 1.8) : 0;
            // Front-line offset: 'door' extends panels 1.7cm forward to reach door front face
            const _frontOffset = (_closureOn && window._closureFrontLine === 'door') ? 1.7 : 0;

            const _cwFull = state.wings && state.wings.center ? state.wings.center.width : (state.width || 160);
            const _cabD   = state.wings && state.wings.center ? (state.wings.center.depth || 54) : 54;
            const _cabH   = state.columns && state.columns.length > 0
                ? Math.max(...state.columns.map(c => c.height))
                : (state.globalHeight || 240);
            const _thick  = state.thickness || 1.8;
            const _plinth = (state.wings && state.wings.center ? state.wings.center.plinthHeight : state.plinthHeight) || 0;
            const SIDE_MARGIN = 50;
            const MIN_ROOM    = 500;

            // Cabinet stays at X=0 — closure panels are placed to the left/right of the cabinet.
            // Wall positions account for closure panel widths (wall is at outer edge of closure panel).
            // 'left':  left wall  at -_cwFull/2 - _closureW,  right wall at auto/custom
            // 'right': right wall at +_cwFull/2 + _closureWR, left wall  at auto/custom
            // 'both':  left wall  at -_cwFull/2 - _closureW,  right wall at +_cwFull/2 + _closureWR
            cabinetGroup.position.x = 0;

            // Body material for all closure panels
            const _bodyMatKey = (state.wings && state.wings.center)
                ? (state.wings.center.materialBody || state.wings.center.boardMaterial)
                : (state.materialBody || state.boardMaterial);
            const _closureMat = (materials && materials[_bodyMatKey])
                ? materials[_bodyMatKey]
                : new THREE.MeshStandardMaterial({ color: 0xd4c5b0, roughness: 0.7, metalness: 0.0 });

            if (_closureOn) {
                // Cabinet height (top of cabinet in local Y, plinth is already included in _cabH)
                const _panelH = _cabH;
                const _panelY = _panelH / 2;

                // Cabinet stays at X=0. Closure panels are placed adjacent to cabinet edges:
                //   Left panel:  center at -_cwFull/2 - _closureW/2  (fills gap left of cabinet)
                //   Right panel: center at +_cwFull/2 + _closureWR/2 (fills gap right of cabinet)

                // Panel depth: extend by _frontOffset when 'door' front-line is selected
                const _panelD = _cabD + _frontOffset;
                // Panel Z center: shift forward by half the extra depth so back face stays flush
                const _panelDZ = _frontOffset / 2;

                // ── 1a. Left side closure panel ──────────────────────────────────
                const _needLeftPanel = (_rw === 'left' || _rw === 'both');
                const _leftPanelW    = _closureW;
                if (_needLeftPanel && _leftPanelW > 0) {
                    const _sidePanelX = -_cwFull / 2 - _leftPanelW / 2;
                    const _sideMesh = new THREE.Mesh(
                        new THREE.BoxGeometry(_leftPanelW, _panelH, _panelD),
                        _closureMat
                    );
                    _sideMesh.position.set(_sidePanelX, _panelY, _panelDZ);
                    _sideMesh.castShadow = false;
                    _sideMesh.userData = { isClosurePanel: true, side: 'left' };
                    cabinetGroup.add(_sideMesh);
                    state.bpData.push({
                        type: 'closure_panel', subtype: 'side',
                        side: 'left',
                        w: _leftPanelW, h: _panelH, d: _panelD,
                        x: _sidePanelX, y: _panelY
                    });
                }

                // ── 1b. Right side closure panel ─────────────────────────────────
                const _needRightPanel = (_rw === 'right' || _rw === 'both');
                const _rightPanelW    = _closureWR;
                if (_needRightPanel && _rightPanelW > 0) {
                    const _sidePanelXR = _cwFull / 2 + _rightPanelW / 2;
                    const _sideMeshR = new THREE.Mesh(
                        new THREE.BoxGeometry(_rightPanelW, _panelH, _panelD),
                        _closureMat
                    );
                    _sideMeshR.position.set(_sidePanelXR, _panelY, _panelDZ);
                    _sideMeshR.castShadow = false;
                    _sideMeshR.userData = { isClosurePanel: true, side: 'right' };
                    cabinetGroup.add(_sideMeshR);
                    state.bpData.push({
                        type: 'closure_panel', subtype: 'side',
                        side: 'right',
                        w: _rightPanelW, h: _panelH, d: _panelD,
                        x: _sidePanelXR, y: _panelY
                    });
                }

                // ── 2. Ceiling closure panel (thin horizontal board above cabinet) ──
                if (_ceilThick > 0) {
                    let _ceilTotalW, _ceilX;
                    if (_rw === 'both') {
                        // Ceiling spans full width: left gap + cabinet + right gap
                        // Center X = midpoint between left outer edge and right outer edge
                        // Left outer edge:  -_cwFull/2 - _closureW
                        // Right outer edge: +_cwFull/2 + _closureWR
                        // Center: (-_cwFull/2 - _closureW + _cwFull/2 + _closureWR) / 2 = (_closureWR - _closureW) / 2
                        _ceilTotalW = _leftPanelW + _cwFull + _rightPanelW;
                        _ceilX = (_closureWR - _closureW) / 2;
                    } else if (_rw === 'left') {
                        // Ceiling spans: left gap + full cabinet width
                        // Left outer edge: -_cwFull/2 - _closureW, right edge: +_cwFull/2
                        _ceilTotalW = _closureW + _cwFull;
                        _ceilX = -_closureW / 2;
                    } else {
                        // Ceiling spans: full cabinet width + right gap
                        // Left edge: -_cwFull/2, right outer edge: +_cwFull/2 + _closureWR
                        _ceilTotalW = _cwFull + _closureWR;
                        _ceilX = _closureWR / 2;
                    }
                    const _ceilY = _panelH + _ceilThick / 2;
                    const _ceilMesh = new THREE.Mesh(
                        new THREE.BoxGeometry(_ceilTotalW, _ceilThick, _panelD),
                        _closureMat
                    );
                    _ceilMesh.position.set(_ceilX, _ceilY, _panelDZ);
                    _ceilMesh.castShadow = false;
                    _ceilMesh.userData = { isClosurePanel: true, side: 'ceiling' };
                    cabinetGroup.add(_ceilMesh);
                    window._closureCeilMeshes.push(_ceilMesh);
                    state.bpData.push({
                        type: 'closure_panel', subtype: 'ceiling',
                        side: 'ceiling',
                        w: _ceilTotalW, h: _ceilThick, d: _panelD,
                        x: _ceilX, y: _ceilY
                    });
                }
            }

        } else {
            // No wall snap — reset cabinet X offset
            cabinetGroup.position.x = 0;
        }


    }

    // Sliding wardrobe overlay (aluminum frame + doors)
    if (state.presetId === 'sliding') {
        buildSlidingDoorCabinet();
    }

    if (typeof window._rebuildSpaceCompanion === 'function') window._rebuildSpaceCompanion();
    if (typeof window._applySpacePairPositions === 'function') window._applySpacePairPositions();
    if (typeof window._rebuildSpaceProps === 'function') window._rebuildSpaceProps();

    if (typeof addBlueprintSprites === 'function') addBlueprintSprites();
    if(typeof buildDimensionsAndButtonsUI === 'function') buildDimensionsAndButtonsUI();
    if(typeof buildDragHandlesUI === 'function') buildDragHandlesUI();
    if(typeof updateQuickEditPanelUI === 'function') updateQuickEditPanelUI();
    if(typeof updateToolbarState === 'function') updateToolbarState();
    if(typeof window._updateMaterialTabVisibility === 'function') window._updateMaterialTabVisibility();
    if (typeof window.reapplyShelfSelectionAfterBuild === 'function') window.reapplyShelfSelectionAfterBuild();

    // Sync height inputs in right sidebar to the tallest column of the active wing
    {
        const _maxH = state.columns && state.columns.length > 0
            ? Math.max(...state.columns.map(c => Math.round(c.height)))
            : Math.round(state.globalHeight);
        const _hSlider = document.getElementById('inp-height');
        const _hNum    = document.getElementById('inp-num-height');
        const _hMobile = document.getElementById('mtb-inp-height');
        const _hMobileNum = document.getElementById('mobile-inp-num-height');
        if (_hSlider)    _hSlider.value    = _maxH;
        if (_hNum)       _hNum.value       = _maxH;
        if (_hMobile)    { if (_hMobile.tagName === 'INPUT') _hMobile.value = _maxH; else _hMobile.textContent = _maxH; }
        if (_hMobileNum) _hMobileNum.value = _maxH;
    }

    // Apply doors visibility after rebuild (viewer סגור/פתוח + designer toggle)
    window.doorMeshes = doorMeshes;
    if (window._doorsVisible === false) {
        doorMeshes.forEach(function(m) {
            if (m && window._isHideableDoorFront(m)) m.visible = false;
        });
    } else if (typeof window._setDoorsVisible === 'function' && window._viewerDoorsMode === 'doors-open') {
        window._setDoorsVisible(false);
    }

    // When closure panels are active, auto-set room height = cabinet height + ceiling panel thickness
    // This must happen BEFORE _buildRoom() so the ceiling plane is placed at the correct height
    {
        const _presetH = state.presetId || 'linear';
        const _isLSH = (_presetH === 'linear' || _presetH === 'sliding');
        const _rwH = _isLSH ? (window._roomWall || state.roomWall || 'center') : 'center';
        const _closureOnH = (window._closureEnabled !== false);
        if (_rwH !== 'center' && _isLSH && _closureOnH && !window._autoClosuresActive()) {
            const _cabHH = state.columns && state.columns.length > 0
                ? Math.max(...state.columns.map(c => c.height))
                : (state.globalHeight || 240);
            const _ceilThickH = Math.max(1.8, parseFloat(window._closureCeilWidth) || 1.8);
            const _autoRoomH = Math.round(_cabHH + _ceilThickH);
            window._roomHeight = _autoRoomH;
            const _rhSlider = document.getElementById('inp-room-height');
            const _rhNum    = document.getElementById('inp-num-room-height');
            if (_rhSlider) _rhSlider.value = _autoRoomH;
            if (_rhNum)    _rhNum.value    = _autoRoomH;
        } else if (!(window._roomHeight > 0)) {
            const _autoH = window._autoRoomHeight();
            const _rhSlider = document.getElementById('inp-room-height');
            const _rhNum    = document.getElementById('inp-num-room-height');
            if (_rhSlider) _rhSlider.value = _autoH;
            if (_rhNum)    _rhNum.value    = _autoH;
        }
    }

    // Rebuild room (floor + walls) to match current cabinet size
    _buildRoom();

    // Sync room width slider to actual computed room width (including closure panels)
    {
        const _preset2 = state.presetId || 'linear';
        const _isLS2 = (_preset2 === 'linear' || _preset2 === 'sliding');
        const _rw2 = _isLS2 ? (window._roomWall || state.roomWall || 'center') : 'center';
        if (_rw2 !== 'center' && _isLS2 && !window._autoClosuresActive()) {
            const _cw2 = state.wings && state.wings.center ? state.wings.center.width : (state.width || 160);
            const _closureOn2 = (window._closureEnabled !== false);
            const _clW2  = _closureOn2 ? Math.max(1.8, parseFloat(window._closureWidth)      || 1.8) : 0;
            const _clWR2 = _closureOn2 ? Math.max(1.8, parseFloat(window._closureWidthRight) || 1.8) : 0;
            const SIDE_MARGIN2 = 50;
            const MIN_ROOM2 = 500;
            const _customRoomW2 = (window._roomWidth && window._roomWidth > 0) ? window._roomWidth : 0;
            let _leftWall2, _rightWall2;
            if (_rw2 === 'left') {
                _leftWall2  = -_cw2 / 2 - _clW2;
                _rightWall2 = _customRoomW2 > 0 ? (_leftWall2 + _customRoomW2) : Math.max(_cw2 / 2 + SIDE_MARGIN2 * 2, MIN_ROOM2 / 2);
            } else if (_rw2 === 'right') {
                _rightWall2 = _cw2 / 2 + _clWR2;
                _leftWall2  = _customRoomW2 > 0 ? (_rightWall2 - _customRoomW2) : Math.min(-_cw2 / 2 - SIDE_MARGIN2 * 2, -MIN_ROOM2 / 2);
            } else {
                _leftWall2  = -_cw2 / 2 - _clW2;
                _rightWall2 =  _cw2 / 2 + _clWR2;
            }
            const _actualRoomW2 = Math.round(_rightWall2 - _leftWall2);
            const _rwSlider = document.getElementById('inp-room-width');
            const _rwNum    = document.getElementById('inp-num-room-width');
            if (_rwSlider) _rwSlider.value = _actualRoomW2;
            if (_rwNum)    _rwNum.value    = _actualRoomW2;
        }
    }

    if (state.viewMode === 'room-plan' && window._roomPlanSubview === '2d' && typeof window._renderRoomPlan2D === 'function') {
        window._renderRoomPlan2D();
    }

    if (typeof window._dnRefreshClientPins === 'function') {
        try { window._dnRefreshClientPins(); } catch (e) { /* ignore */ }
    }

    if (typeof window._kitValidateAndShow === 'function') {
        try { window._kitValidateAndShow(); } catch (e) { console.warn('[kit-validate]', e); }
    }

}

// Build a single linear cabinet snapshot into an arbitrary THREE.Group (layout / compare mode).
/** Kitchen ר arms (L carcass + optional return units) into an off-screen group (space companions). */
function _buildKitchenCornerArmsInto(targetGroup, centerWing) {
    const edge = centerWing.width / 2;
    const centerD = centerWing.depth || 54;
    ['left', 'right'].forEach(function(side) {
        const fw = state.wings[side];
        if (!fw || !window._isKitchenCornerWing(fw)) return;
        window.buildKitchenCornerUnit(side, fw, { parent: targetGroup });
        if (typeof window.buildKitchenUpperCornerUnit === 'function') {
            window.buildKitchenUpperCornerUnit(side, fw, { parent: targetGroup });
        }
        if (!fw.columns || !fw.columns.length) return;
        const sign = (side === 'right') ? 1 : -1;
        const fcSize = (fw.fullCorner && fw.fullCorner.size) || 100;
        const wg = new THREE.Group();
        wg.rotation.y = -sign * Math.PI / 2;
        wg.position.set(sign * (edge + fcSize - (fw.depth || 54) / 2), 0,
            -centerD / 2 + fcSize + (fw.width || 80) / 2);
        wg.userData.wingId = side;
        targetGroup.add(wg);
        state.activeWing = side;
        _buildGroup = wg;
        _isActiveWingBuild = false;
        _ppWingId = side;
        _buildWingGeometry(wg, 0, 0, 0, false);
        state.activeWing = 'center';
        _buildGroup = targetGroup;
        _ppWingId = 'center';
    });
}

window.buildCabinetIntoGroup = function(targetGroup) {
    while (targetGroup.children.length > 0) targetGroup.remove(targetGroup.children[0]);

    const savedBuildGroup = _buildGroup;
    const savedIsActive = _isActiveWingBuild;
    const savedActiveWing = state.activeWing;
    const savedActiveUpperUnit = state._activeUpperUnit;

    state._activeUpperUnit = null;
    state.activeWing = 'center';

    const centerWing = state.wings.center;
    const _kitCornerStub = !!(state.presetId === 'kitchen' && centerWing && centerWing.kitchenCornerL &&
        (!centerWing.columns || !centerWing.columns.length));
    if (centerWing && !_kitCornerStub) {
        _buildGroup = targetGroup;
        _isActiveWingBuild = false;
        _ppWingId = 'center';
        _buildWingGeometry(targetGroup, 0, 0, 0, false);

        const uuKey = 'upperUnit_center';
        const uuWing = state.wings[uuKey];
        if (uuWing && uuWing._isUpperUnit) {
            let mainH = centerWing.globalHeight || 240;
            if (centerWing.columns && centerWing.columns.length > 0) {
                if (state.presetId === 'kitchen') {
                    const baseHs = centerWing.columns
                        .filter(function(c) {
                            if (!c) return false;
                            if (c._kitFridgePrev) return false;
                            const gh = centerWing.globalHeight || 88;
                            return (c.height || gh) <= gh + 8;
                        })
                        .map(function(c) { return c.height || centerWing.globalHeight || 88; });
                    mainH = baseHs.length ? Math.max.apply(null, baseHs) : (centerWing.globalHeight || 88);
                } else {
                    mainH = Math.max(...centerWing.columns.map(c => c.height));
                }
            }
            const upperGroup = new THREE.Group();
            upperGroup.position.y = mainH + (uuWing._upperGap || 60);
            upperGroup.position.x = (uuWing._upperOffsetX || 0);
            if (state.presetId === 'kitchen') {
                upperGroup.position.z = -Math.max(0, ((centerWing.depth || 56) - (uuWing.depth || 35)) / 2);
            }
            state.activeWing = uuKey;
            _buildGroup = upperGroup;
            _isActiveWingBuild = false;
            _ppWingId = uuKey;
            uuWing.columns.forEach(col => { col.noPlinth = true; });
            if (!uuWing.wingPosition || uuWing.wingPosition === 'side') {
                uuWing.wingPosition = 'front';
            }
            _buildWingGeometry(upperGroup, 0, 0, 0, false);
            targetGroup.add(upperGroup);
        }
    }

    if (state.presetId === 'sliding' && typeof buildSlidingDoorCabinet === 'function') {
        buildSlidingDoorCabinet(targetGroup);
    }

    // Kitchen ר part: draw the L carcass + return units (the center is only an anchor stub)
    if (state.presetId === 'kitchen' && centerWing && centerWing.kitchenCornerL &&
        typeof window.buildKitchenCornerUnit === 'function') {
        _buildKitchenCornerArmsInto(targetGroup, centerWing);
    }

    state.activeWing = savedActiveWing;
    state._activeUpperUnit = savedActiveUpperUnit;
    _buildGroup = savedBuildGroup;
    _isActiveWingBuild = savedIsActive;
};

window._clearSpaceCompanion = function() {
    const groups = (window._spaceCompanionGroups && window._spaceCompanionGroups.length)
        ? window._spaceCompanionGroups.slice()
        : (window._spaceCompanionGroup ? [window._spaceCompanionGroup] : []);
    groups.forEach(function(g) {
        if (g && g.parent) g.parent.remove(g);
    });
    (window._spaceHostHits || []).forEach(function(h) {
        if (h && h.parent) h.parent.remove(h);
    });
    if (window._spaceHostHit && window._spaceHostHit.parent) {
        window._spaceHostHit.parent.remove(window._spaceHostHit);
    }
    window._spaceHostHits = [];
    window._spaceHostHit = null;
    window._spaceCompanionGroups = [];
    window._spaceCompanionHits = [];
    window._spaceCompanionGroup = null;
    window._spaceCompanionHit = null;
    window._spaceCompanionDoorMeshes = [];
    const info = (typeof window._getSpacePairInfo === 'function') ? window._getSpacePairInfo() : null;
    // No space pair → reset. With a pair, host keeps its spaceOffset (may be non-zero).
    if (cabinetGroup && !info && !window._spaceIsolateMode) {
        cabinetGroup.position.set(0, 0, 0);
        cabinetGroup.rotation.y = 0;
    } else if (info && typeof window._applySpacePairPositions === 'function') {
        window._applySpacePairPositions();
    }
};

/** Hit meshes matching a writing-desk's solid parts so space underneath stays click-through. */
function _createWritingDeskSpaceHits(g, slot, cartIndex, isHost) {
    const cw = state.wings && state.wings.center;
    const wd = (cw && cw.writingDesk) || state.writingDesk || {};
    const dWidth = (cw && cw.width) || state.width || 120;
    const dDepth = (cw && cw.depth) || state.depth || 60;
    const dHeight = (wd.height != null) ? wd.height : ((cw && cw.globalHeight) || state.globalHeight || 75);
    const t = Math.max(0.5, state.thickness || 1.7);
    const hasDrawers = wd.hasDrawers !== false;
    const drawerH = (wd.drawerHeight != null) ? wd.drawerHeight : 12;
    const deskT = (typeof window._deskSurfaceThickness === 'function')
        ? window._deskSurfaceThickness(hasDrawers, t)
        : (hasDrawers ? t : 2.8);
    const floating = (typeof window._writingDeskOmitLeg === 'function')
        ? (window._writingDeskOmitLeg(wd) === 'both')
        : !!wd.floating;
    const bandBottom = Math.max(0, dHeight - deskT - (hasDrawers ? drawerH : 0));
    const bandH = Math.max(6, dHeight - bandBottom);
    const hitMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false });
    const hits = [];
    function addPart(pw, ph, pd, px, py) {
        const m = new THREE.Mesh(new THREE.BoxGeometry(pw, ph, pd), hitMat);
        m.position.set(px, py, 0);
        m.userData.spaceCompanion = true;
        if (isHost) m.userData.spaceHost = true;
        m.userData.spaceSlot = slot;
        m.userData.cartIndex = cartIndex;
        g.add(m);
        hits.push(m);
    }
    addPart(dWidth, bandH, dDepth, 0, dHeight - bandH / 2);
    if (!floating && bandBottom > 0.5) {
        addPart(t, bandBottom, dDepth, -dWidth / 2 + t / 2, bandBottom / 2);
        addPart(t, bandBottom, dDepth, dWidth / 2 - t / 2, bandBottom / 2);
    }
    return hits;
}

/** Invisible hit volume on the active host so overview click isolates that unit. */
window._ensureSpaceHostHit = function(info) {
    info = info || ((typeof window._getSpacePairInfo === 'function') ? window._getSpacePairInfo() : null);
    (window._spaceHostHits || []).forEach(function(h) {
        if (h && h.parent) h.parent.remove(h);
    });
    if (window._spaceHostHit && window._spaceHostHit.parent) {
        window._spaceHostHit.parent.remove(window._spaceHostHit);
    }
    window._spaceHostHits = [];
    window._spaceHostHit = null;
    if (!info || info.count < 2 || window._spaceIsolateMode || !cabinetGroup) return;
    if (!window._spaceCompanionHits) window._spaceCompanionHits = [];
    if (state.presetId === 'writing-desk') {
        const hits = _createWritingDeskSpaceHits(cabinetGroup, info.activeSlot, info.activeIndex, true);
        window._spaceHostHits = hits;
        window._spaceHostHit = hits[0] || null;
        hits.forEach(function(h) { window._spaceCompanionHits.push(h); });
        return;
    }
    const cw = state.wings && state.wings.center;
    let hitW = (cw && cw.width) || state.width || 160;
    let hitH = (cw && cw.globalHeight) || state.globalHeight || 240;
    let hitD = (cw && cw.depth) || state.depth || 54;
    const hitMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false });
    const hit = new THREE.Mesh(new THREE.BoxGeometry(hitW, hitH, hitD), hitMat);
    hit.position.set(0, hitH / 2, 0);
    try {
        const box = new THREE.Box3().setFromObject(cabinetGroup);
        if (!box.isEmpty()) {
            const size = box.getSize(new THREE.Vector3());
            const ctr = box.getCenter(new THREE.Vector3()).sub(cabinetGroup.position);
            hit.geometry.dispose();
            hit.geometry = new THREE.BoxGeometry(
                Math.max(size.x, 40),
                Math.max(size.y, 40),
                Math.max(size.z, 20)
            );
            hit.position.copy(ctr);
        }
    } catch (e) { /* keep fallback size */ }
    hit.userData.spaceCompanion = true;
    hit.userData.spaceHost = true;
    hit.userData.spaceSlot = info.activeSlot;
    hit.userData.cartIndex = info.activeIndex;
    cabinetGroup.add(hit);
    window._spaceHostHits = [hit];
    window._spaceHostHit = hit;
    window._spaceCompanionHits.push(hit);
};

/**
 * Material of a host board merged with a standalone corner desk (window._cuMergeBoards,
 * filled by corner-unit-preset.js per host space slot), or null.
 */
function _cuMergedBoardMat(colIndex, kind, idx) {
    const map = window._cuMergeBoards;
    if (!map) return null;
    // Companion / space-slot build
    const info = (typeof window._getSpacePairInfo === 'function') ? window._getSpacePairInfo() : null;
    if (info) {
        const slot = window._spaceBuildSlot != null ? window._spaceBuildSlot : info.activeSlot;
        const list = map[slot];
        if (list) {
            const hit = list.find(function(e) { return e.colIndex === colIndex && e.kind === kind && e.idx === idx; });
            if (hit) return materials[hit.mat] || materials['white_matte'] || null;
        }
    }
    // Embedded corner desk on the live cabinet (same carcass)
    if (window._spaceBuildSlot == null && map.self) {
        const hitSelf = map.self.find(function(e) { return e.colIndex === colIndex && e.kind === kind && e.idx === idx; });
        if (hitSelf) return materials[hitSelf.mat] || materials['white_matte'] || null;
    }
    return null;
}

/**
 * Door top in a host column behind a merged corner desk with drawers: a door reaching into the
 * desk's drawer band stops below it (window._cuDeskDoorClamps, cabinet-local drawer bottom Y).
 */
function _cuClampDoorTopUnderDesk(colIndex, bottomY, topY, gap) {
    const map = window._cuDeskDoorClamps;
    if (!map) return topY;
    let hit = null;
    const info = (typeof window._getSpacePairInfo === 'function') ? window._getSpacePairInfo() : null;
    if (info) {
        const slot = window._spaceBuildSlot != null ? window._spaceBuildSlot : info.activeSlot;
        hit = (map[slot] || []).find(function(e) { return e.colIndex === colIndex; });
    }
    if (!hit && window._spaceBuildSlot == null && map.self) {
        hit = map.self.find(function(e) { return e.colIndex === colIndex; });
    }
    if (!hit || topY <= hit.y || bottomY >= hit.y - 2) return topY;
    return hit.y - gap / 2;
}

/** Space rotation (degrees, clockwise from above) → Object3D.rotation.y. */
function _spaceRotY(off) {
    return -((off && off.rot) || 0) * Math.PI / 180;
}

/** Floating writing desk drops both floor legs. Drawer side cheeks stay. */
window._writingDeskOmitLeg = function(wd) {
    if (!wd || !wd.floating) return null;
    return 'both';
};

/** True when blueprint should show the whole shared space as a front elevation (no side profiles). */
window._isSpaceBlueprintFrontOnly = function() {
    if (!state || state.viewMode !== 'blueprint') return false;
    if (window._spaceBuildSlot != null) return true;
    const info = (typeof window._getSpacePairInfo === 'function') ? window._getSpacePairInfo() : null;
    return !!(info && info.count >= 2);
};

window._applySpacePairPositions = function() {
    const info = (typeof window._getSpacePairInfo === 'function') ? window._getSpacePairInfo() : null;
    if (!info) {
        if (cabinetGroup) { cabinetGroup.position.set(0, 0, 0); cabinetGroup.rotation.y = 0; }
        return;
    }
    // Blueprint front elevation: flatten Z so depth offsets don't create ghost double-lines
    const flattenZ = !!(state && state.viewMode === 'blueprint');
    const activeOff = (typeof window._spaceOffsetForSlot === 'function')
        ? window._spaceOffsetForSlot(info.activeSlot)
        : { x: 0, y: 0 };
    // Isolate keeps the unit at its space pose so the camera flies TO that unit
    // (not to origin / ארון 1). Ghost companions stay visible at low opacity.
    if (cabinetGroup) {
        cabinetGroup.position.x = activeOff.x;
        cabinetGroup.position.y = activeOff.y;
        cabinetGroup.position.z = flattenZ ? 0 : (activeOff.z || 0);
        cabinetGroup.rotation.y = flattenZ ? 0 : _spaceRotY(activeOff);
    }
    const groups = window._spaceCompanionGroups || [];
    groups.forEach(function(g) {
        if (!g || g.userData.spaceSlot == null) return;
        const off = (typeof window._spaceOffsetForSlot === 'function')
            ? window._spaceOffsetForSlot(g.userData.spaceSlot)
            : { x: 0, y: 0 };
        g.position.set(off.x, off.y, flattenZ ? 0 : (off.z || 0));
        g.rotation.y = flattenZ ? 0 : _spaceRotY(off);
    });
    // Legacy single-group fallback
    if ((!groups.length) && window._spaceCompanionGroup) {
        const otherSlot = info.otherSlot;
        const off = (typeof window._spaceOffsetForSlot === 'function')
            ? window._spaceOffsetForSlot(otherSlot)
            : { x: 0, y: 0 };
        window._spaceCompanionGroup.position.set(off.x, off.y, flattenZ ? 0 : (off.z || 0));
    }
};

/** Opacity of other space units while editing one (isolate mode). */
window._SPACE_ISOLATE_COMPANION_OPACITY = 0.1;

window._rebuildSpaceCompanion = function() {
    if (window._spaceCompanionBuilding) return;
    const info = (typeof window._getSpacePairInfo === 'function') ? window._getSpacePairInfo() : null;
    // Blueprint used to clear companions (single-cabinet side elevation). For shared-space
    // cabinets we keep companions so front/blueprint show every part together.
    // Isolate mode: keep companions as disabled ghosts (see fade below).
    if (!info) {
        window._clearSpaceCompanion();
        return;
    }
    if (!info.others || !info.others.length || typeof window.buildCabinetIntoGroup !== 'function') {
        window._clearSpaceCompanion();
        if (window._spaceIsolateMode && typeof window._applySpacePairPositions === 'function') {
            window._applySpacePairPositions();
        }
        return;
    }

    window._spaceCompanionBuilding = true;
    const saved = {
        wings: JSON.parse(JSON.stringify(state.wings || {})),
        activeWing: state.activeWing,
        presetId: state.presetId,
        materialBody: state.materialBody,
        materialDoors: state.materialDoors,
        materialInternal: state.materialInternal,
        materialExternal: state.materialExternal,
        materialOpenCell: state.materialOpenCell,
        materialBack: state.materialBack,
        materialBackByType: state.materialBackByType
            ? JSON.parse(JSON.stringify(state.materialBackByType))
            : { mezuzah: null, back8: null, back17: null, stretcher: null },
        boardMaterial: state.boardMaterial,
        width: state.width,
        globalHeight: state.globalHeight,
        depth: state.depth,
        thickness: state.thickness,
        plinthHeight: state.plinthHeight,
        hasDoors: state.hasDoors,
        columns: state.columns ? JSON.parse(JSON.stringify(state.columns)) : state.columns,
        desk: state.desk ? JSON.parse(JSON.stringify(state.desk)) : state.desk,
        partColors: state.partColors,
        _activeUpperUnit: state._activeUpperUnit,
        ppScope: window._ppColorScope,
        dimData: state.dimData ? state.dimData.slice() : [],
        bpData: state.bpData ? state.bpData.slice() : [],
        hitBoxes: hitBoxes.slice(),
        doorMeshes: doorMeshes.slice(),
        partMeshes: (window.partMeshes || []).slice(),
        shelfPickMeshes: (window.shelfPickMeshes || []).slice(),
        shelfWallOccluders: (window.shelfWallOccluders || []).slice(),
        dragHandlesData: {
            horizontal: (dragHandlesData.horizontal || []).slice(),
            vertical: (dragHandlesData.vertical || []).slice(),
            roofs: (dragHandlesData.roofs || []).slice(),
            desk: (dragHandlesData.desk || []).slice(),
            partitions: (dragHandlesData.partitions || []).slice(),
            floors: (dragHandlesData.floors || []).slice(),
            selectAll: (dragHandlesData.selectAll || []).slice(),
            upperUnit: (dragHandlesData.upperUnit || []).slice()
        }
    };

    window._clearSpaceCompanion();
    window._spaceCompanionGroups = [];
    window._spaceCompanionHits = [];

    try {
        info.others.forEach(function(member) {
            const otherItem = state.orderCart && state.orderCart[member.index];
            if (!otherItem || !otherItem.rawState) return;
            const rs = otherItem.rawState;
            if (rs.wings) {
                const wingsCopy = JSON.parse(JSON.stringify(rs.wings));
                if (typeof window._restoreWingsFromSaved === 'function') {
                    window._restoreWingsFromSaved(wingsCopy);
                } else {
                    state.wings = { center: wingsCopy.center || null, left: wingsCopy.left || null, right: wingsCopy.right || null };
                }
            }
            state.activeWing = rs.activeWing || 'center';
            state.presetId = rs.presetId || 'linear';
            state._activeUpperUnit = null;
            ['materialBody', 'materialDoors', 'materialInternal', 'materialExternal',
             'materialOpenCell', 'materialBack', 'materialBackByType', 'boardMaterial', 'width', 'globalHeight',
             'depth', 'thickness', 'plinthHeight', 'hasDoors', 'columns', 'desk'].forEach(function(k) {
                if (rs[k] !== undefined) state[k] = rs[k];
            });
            // During open/closed preview capture, force companion doors to match the shot
            if (window._spaceCaptureForceDoors != null) {
                state.hasDoors = !!window._spaceCaptureForceDoors;
                if (state.wings && state.wings.center) state.wings.center.hasDoors = !!window._spaceCaptureForceDoors;
                if (state.wings && state.wings.left) state.wings.left.hasDoors = !!window._spaceCaptureForceDoors;
                if (state.wings && state.wings.right) state.wings.right.hasDoors = !!window._spaceCaptureForceDoors;
            }
            window._ppColorScope = 'cart' + member.index;

            const g = new THREE.Group();
            g.name = 'spaceCompanion_' + member.slot;
            g.userData.spaceSlot = member.slot;
            g.userData.cartIndex = member.index;
            scene.add(g);
            // Track door count before building so we can capture companion's own door meshes
            var _doorsBeforeCompanion = doorMeshes.length;
            window._spaceBuildSlot = member.slot;
            try { window.buildCabinetIntoGroup(g); } finally { window._spaceBuildSlot = null; }
            // Capture companion door meshes BEFORE they get wiped in finally's restore
            var _companionNewDoors = doorMeshes.slice(_doorsBeforeCompanion);
            if (!window._spaceCompanionDoorMeshes) window._spaceCompanionDoorMeshes = [];
            window._spaceCompanionDoorMeshes = window._spaceCompanionDoorMeshes.concat(_companionNewDoors);

            let compHits;
            if (state.presetId === 'writing-desk') {
                compHits = _createWritingDeskSpaceHits(g, member.slot, member.index, false);
            } else {
                const cw = state.wings && state.wings.center;
                const hitW = (cw && cw.width) || state.width || 160;
                let hitH = (cw && cw.globalHeight) || state.globalHeight || 240;
                const hitD = (cw && cw.depth) || state.depth || 54;
                // Hit only the remaining carcass — empty floorOffset below must stay click-through
                let hitFo = 0;
                const hitCols = (cw && cw.columns) || state.columns || [];
                if (hitCols.length) {
                    hitH = Math.max.apply(null, hitCols.map(function(col) { return (col && col.height) || hitH; }));
                    hitFo = Math.min.apply(null, hitCols.map(function(col) { return (col && col.floorOffset) || 0; }));
                }
                const carcassH = Math.max(20, hitH - hitFo);
                const hitMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false });
                const hit = new THREE.Mesh(new THREE.BoxGeometry(hitW, carcassH, hitD), hitMat);
                hit.position.set(0, hitFo + carcassH / 2, 0);
                {
                    // Prefer real mesh AABB so raised/shortened units match what you see
                    const kBox = new THREE.Box3().setFromObject(g);
                    if (!kBox.isEmpty()) {
                        const kSize = kBox.getSize(new THREE.Vector3());
                        const kCtr = kBox.getCenter(new THREE.Vector3()).sub(g.position);
                        hit.geometry.dispose();
                        hit.geometry = new THREE.BoxGeometry(
                            Math.max(kSize.x, 40),
                            Math.max(kSize.y, 20),
                            Math.max(kSize.z, 20)
                        );
                        hit.position.copy(kCtr);
                    }
                }
                hit.userData.spaceCompanion = true;
                hit.userData.spaceSlot = member.slot;
                hit.userData.cartIndex = member.index;
                g.add(hit);
                compHits = [hit];
            }

            window._spaceCompanionGroups.push(g);
            // Isolate: keep ghosts visible but not clickable
            compHits.forEach(function(h) {
                if (!window._spaceIsolateMode) {
                    window._spaceCompanionHits.push(h);
                } else {
                    h.raycast = function() {};
                }
            });
        });
        // Legacy pointers → first companion (older click paths)
        window._spaceCompanionGroup = window._spaceCompanionGroups[0] || null;
        window._spaceCompanionHit = window._spaceCompanionHits[0] || null;
        if (typeof window._applySpacePairPositions === 'function') window._applySpacePairPositions();
        // Host hit so clicking the active unit in overview also enters isolate mode
        if (typeof window._ensureSpaceHostHit === 'function') window._ensureSpaceHostHit(info);
        // Apply current door / hinge visibility to companion meshes immediately
        if (window._doorsVisible === false) {
            (window._spaceCompanionDoorMeshes || []).forEach(function(m) {
                if (!m || (m.userData && m.userData.isHingeHardware)) return;
                if (window._isHideableDoorFront(m)) m.visible = false;
            });
        }
        if (typeof window._applyHingeVisibility === 'function') window._applyHingeVisibility();
        // Isolate edit: other cabinets at ~10% opacity, disabled
        if (window._spaceIsolateMode) {
            window._spaceCompanionHits = [];
            window._spaceCompanionHit = null;
            const ghostOp = window._SPACE_ISOLATE_COMPANION_OPACITY != null
                ? window._SPACE_ISOLATE_COMPANION_OPACITY : 0.1;
            if (typeof window._fadeSpaceCompanionsForCapture === 'function') {
                window._fadeSpaceCompanionsForCapture(ghostOp);
            }
        }
    } catch (e) {
        console.warn('[spaceCompanion] failed to build', e);
        window._clearSpaceCompanion();
    } finally {
    if (saved && typeof window._restoreWingsFromSaved === 'function') {
        window._restoreWingsFromSaved(saved.wings);
    } else if (saved) {
        state.wings = saved.wings;
    }
    if (saved) {
    state.activeWing = saved.activeWing;
    state.presetId = saved.presetId;
    state._activeUpperUnit = saved._activeUpperUnit;
    ['materialBody', 'materialDoors', 'materialInternal', 'materialExternal',
     'materialOpenCell', 'materialBack', 'boardMaterial', 'width', 'globalHeight',
     'depth', 'thickness', 'plinthHeight', 'hasDoors', 'columns', 'desk'].forEach(function(k) {
        if (saved[k] !== undefined) state[k] = saved[k];
    });
    window._ppColorScope = saved.ppScope;
    state.dimData = saved.dimData;
    state.bpData = saved.bpData;
    hitBoxes.length = 0;
    saved.hitBoxes.forEach(function(h) { hitBoxes.push(h); });
    doorMeshes.length = 0;
    saved.doorMeshes.forEach(function(m) { doorMeshes.push(m); });
    // Only the cabinet being edited is pickable (shelves / part-paint)
    window.partMeshes = saved.partMeshes;
    window.shelfPickMeshes = saved.shelfPickMeshes;
    window.shelfWallOccluders = saved.shelfWallOccluders;
    dragHandlesData.horizontal = saved.dragHandlesData.horizontal;
    dragHandlesData.vertical = saved.dragHandlesData.vertical;
    dragHandlesData.roofs = saved.dragHandlesData.roofs;
    dragHandlesData.desk = saved.dragHandlesData.desk;
    dragHandlesData.partitions = saved.dragHandlesData.partitions;
    dragHandlesData.floors = saved.dragHandlesData.floors;
    dragHandlesData.selectAll = saved.dragHandlesData.selectAll;
    dragHandlesData.upperUnit = saved.dragHandlesData.upperUnit;
    }
    window._spaceCompanionBuilding = false;
    }
};

window.cabinetGroup = cabinetGroup;

// ==========================================
// Framed-melamine profile rails on a panel mesh (doors / drawer fronts).
// Rails are children of `parent` in local space (origin = panel center).
// ==========================================
function _addFramedMelamineProfile(parent, panelW, panelH, panelT, panelMat) {
    if (!parent || panelW < 4 || panelH < 4) return;
    const fw = Math.min(8, Math.max(1.8, Math.min(panelW, panelH) * 0.22));
    const fd = 1.5;
    const fz = panelT / 2 + fd / 2;
    const frameMat = panelMat && panelMat.clone ? panelMat.clone() : new THREE.MeshStandardMaterial({ color: 0xd8cfc4 });
    const mk = function(gw, gh, gd) {
        const geo = (typeof window._beveledBoxGeometry === 'function')
            ? window._beveledBoxGeometry(gw, gh, gd)
            : new THREE.BoxGeometry(gw, gh, gd);
        if (frameMat.map && typeof window._applyWoodProfileUVs === 'function') {
            window._applyWoodProfileUVs(geo, gw, gh, gd);
        }
        return new THREE.Mesh(geo, frameMat);
    };
    const top = mk(panelW, fw, fd);
    top.position.set(0, panelH / 2 - fw / 2, fz);
    parent.add(top);
    const bot = mk(panelW, fw, fd);
    bot.position.set(0, -panelH / 2 + fw / 2, fz);
    parent.add(bot);
    const sideH = Math.max(0.5, panelH - fw * 2);
    const left = mk(fw, sideH, fd);
    left.position.set(-panelW / 2 + fw / 2, 0, fz);
    parent.add(left);
    const right = mk(fw, sideH, fd);
    right.position.set(panelW / 2 - fw / 2, 0, fz);
    parent.add(right);
}
window._addFramedMelamineProfile = _addFramedMelamineProfile;

// ==========================================
// _drawGroovesOnPanel — bathroom door/drawer fluted rib overlay
// grooveStyle: 'h_grooves' | 'v_grooves' | 'waves'
// Renders dense rounded cylinder ribs protruding from the panel face.
// ==========================================
function _drawGroovesOnPanel(group, grooveStyle, panelW, panelH, panelT, cx, cy, frontZ, panelMat) {
    const _cx = (cx !== undefined) ? cx : 0;
    const _cy = (cy !== undefined) ? cy : 0;
    const _fz = (frontZ !== undefined) ? frontZ : (panelT / 2 + 0.05);

    // Clone the panel material so ribs match the door/drawer appearance exactly.
    const grooveMat = panelMat ? panelMat.clone() : new THREE.MeshStandardMaterial({
        color: 0xd8cfc4, roughness: 0.55, metalness: 0.0
    });

    // All styles use cylinder ribs — radius and pitch vary by style.
    // Each cylinder runs the full length of the panel (vertical or horizontal).
    // Positioned so the cylinder center is AT the panel front face → half protrudes out, half is inside.
    const RIB_SEGS = 12; // radial segments for smooth cylinder

    if (grooveStyle === 'v_grooves') {
        // Vertical flat stripes — BoxGeometry, 2cm wide, 3mm protrusion, 3mm gap between stripes
        const STRIPE_W   = 2.0;  // cm — stripe width
        const STRIPE_D   = 0.3;  // cm — protrusion depth (3mm)
        const STRIPE_GAP = 0.3;  // cm — gap between stripes (3mm)
        const STRIPE_PITCH = STRIPE_W + STRIPE_GAP; // 2.3cm center-to-center
        const numStripes = Math.floor(panelW / STRIPE_PITCH);
        const startX     = _cx - ((numStripes - 1) * STRIPE_PITCH) / 2;
        const stripeGeo  = new THREE.BoxGeometry(STRIPE_W, panelH, STRIPE_D);
        for (let i = 0; i < numStripes; i++) {
            const stripe = new THREE.Mesh(stripeGeo, grooveMat);
            stripe.position.set(startX + i * STRIPE_PITCH, _cy, _fz + STRIPE_D / 2);
            group.add(stripe);
        }

    } else if (grooveStyle === 'h_grooves') {
        // Horizontal flat stripes — BoxGeometry, 2cm tall, 3mm protrusion, 3mm gap between stripes
        const STRIPE_H   = 2.0;  // cm — stripe height
        const STRIPE_D   = 0.3;  // cm — protrusion depth (3mm)
        const STRIPE_GAP = 0.3;  // cm — gap between stripes (3mm)
        const STRIPE_PITCH = STRIPE_H + STRIPE_GAP; // 2.3cm center-to-center
        const numStripes = Math.floor(panelH / STRIPE_PITCH);
        const startY     = _cy - ((numStripes - 1) * STRIPE_PITCH) / 2;
        const stripeGeo  = new THREE.BoxGeometry(panelW, STRIPE_H, STRIPE_D);
        for (let i = 0; i < numStripes; i++) {
            const stripe = new THREE.Mesh(stripeGeo, grooveMat);
            stripe.position.set(_cx, startY + i * STRIPE_PITCH, _fz + STRIPE_D / 2);
            group.add(stripe);
        }

    } else if (grooveStyle === 'waves') {
        // Rounded fluted ribs — cylinder bumps, 0.5cm radius, 1.1cm pitch
        const RIB_R     = 0.5;
        const RIB_PITCH = 1.1;
        const numRibs   = Math.floor(panelW / RIB_PITCH);
        const startX    = _cx - ((numRibs - 1) * RIB_PITCH) / 2;
        const ribGeo    = new THREE.CylinderGeometry(RIB_R, RIB_R, panelH, RIB_SEGS);
        for (let i = 0; i < numRibs; i++) {
            const rib = new THREE.Mesh(ribGeo, grooveMat);
            rib.position.set(startX + i * RIB_PITCH, _cy, _fz);
            group.add(rib);
        }
    }
}

/** כוורת צד: when both sides are free (e.g. a single column) the column's sideOpenSide picks the side. */
function _pickSideOpenDir(c, opensLeft, opensRight) {
    if (opensLeft && opensRight) {
        if (_isActiveWingBuild && window._sideOpenAmbiguousCols) window._sideOpenAmbiguousCols[c] = true;
        const pref = state.columns[c] && state.columns[c].sideOpenSide;
        if (pref === 'left' || pref === 'right') return pref;
        return (c < state.columns.length / 2) ? 'left' : 'right';
    }
    if (opensLeft) return 'left';
    if (opensRight) return 'right';
    return 'none';
}

/** Double doors can make one leaf push-to-open (door.touchLeaf); the other keeps the door's handle. */
function _doorTouchLeaf(door) {
    return (door && door.type === 'double' && (door.touchLeaf === 'left' || door.touchLeaf === 'right')) ? door.touchLeaf : null;
}
window._doorTouchLeaf = _doorTouchLeaf;

/**
 * Per-leaf mirrors dropped on a door: door.mirrorOut / door.mirrorIn list the leaves ('left' | 'right';
 * a single door uses its own type) carrying a glued full-front mirror / a mirror on the inner face.
 */
function _doorLeafMirror(door, kind, leaf) {
    const list = door && (kind === 'in' ? door.mirrorIn : door.mirrorOut);
    return Array.isArray(list) && list.indexOf(leaf) >= 0;
}
window._doorLeafMirror = _doorLeafMirror;

function _mirrorMaterial() {
    const intensity = (window._hdrIntensity && window._hdrIntensity.mirror != null) ? window._hdrIntensity.mirror : 1.16;
    if (typeof window._createHdrMirrorMaterial === 'function') {
        return window._createHdrMirrorMaterial({ intensity: intensity, kind: 'mirror' });
    }
    const m = new THREE.MeshStandardMaterial({
        color: 0xffffff, metalness: 1.0, roughness: 0.0,
        envMapIntensity: intensity, side: THREE.FrontSide
    });
    const map = (typeof window._hdrReflectionMap === 'function')
        ? window._hdrReflectionMap()
        : (window._hdrEnvMapSharp || window._hdrEnvMap);
    if (map) { m.envMap = map; m.needsUpdate = true; }
    return m;
}

/**
 * Routed front design of the wing being built (front-design.js) — MDF fronts only; null when off.
 * kind 'door' | 'drawer': the spec for that front, with its own pattern (drawers choose separately).
 */
function _activeFrontDesign(kind) {
    const FD = window.FrontDesign;
    if (!FD || state.presetId === 'bathroom') return null;
    if (state.boardMaterial !== 'schleiflack') return null;
    if (!FD.isActive(state.frontDesign)) return null;
    if (kind && typeof FD.forFront === 'function') return FD.forFront(state.frontDesign, kind);
    return FD.normalize(state.frontDesign);
}
window._activeFrontDesign = _activeFrontDesign;

/** An integral routed pull replaces every hardware handle on the wing. */
function _hasIntegralPull() {
    const fd = _activeFrontDesign();
    return !!fd && fd.handle !== 'none';
}

/** Routed fronts are cut from thicker MDF so a hinge cup under a groove keeps enough material (cm). */
const ROUTED_FRONT_T = 2.2;

/** Grow a centred front board to ROUTED_FRONT_T outward: its back face stays on the carcass, hardware moves with the face. */
function _thickenRoutedFront(mesh, wCm, hCm, t) {
    const delta = ROUTED_FRONT_T - t;
    if (!(delta > 0.001) || !mesh.geometry) return t;
    const geo = (typeof window._beveledBoxGeometry === 'function')
        ? window._beveledBoxGeometry(wCm, hCm, ROUTED_FRONT_T)
        : new THREE.BoxGeometry(wCm, hCm, ROUTED_FRONT_T);
    const old = mesh.geometry;
    mesh.geometry = geo;
    old.dispose();
    const half = delta / 2;
    mesh.children.slice().forEach(function(c) {
        if (c.isLineSegments) {
            const mat = c.material;
            mesh.remove(c);
            if (c.geometry) c.geometry.dispose();
            mesh.add(typeof window._boardEdgeLines === 'function'
                ? window._boardEdgeLines(geo, mat)
                : new THREE.LineSegments(new THREE.EdgesGeometry(geo), mat));
        } else {
            c.position.z += half;
        }
    });
    mesh.position.add(new THREE.Vector3(0, 0, half).applyQuaternion(mesh.quaternion));
    return ROUTED_FRONT_T;
}

/** Tag a front board for the CNC export and draw the routing preview on its outer face (mesh is centred, w×h×t). */
function _applyFrontDesign(mesh, spec, wCm, hCm, t, openSide, baseMat) {
    if (!mesh || !window.FrontDesign) return;
    // Every front of a routed cabinet is cut from the same thicker MDF, plain drawers included
    if (_activeFrontDesign()) t = _thickenRoutedFront(mesh, wCm, hCm, t);
    if (!spec) return;
    mesh.userData.frontDesign = spec;
    mesh.userData.frontOpenSide = openSide;
    mesh.userData.frontDesignSize = { w: wCm, h: hCm, t: t };
    mesh.userData.frontBaseMat = baseMat;
    _refreshFrontPreview(mesh, null);
}

/** (Re)draw the routing preview of a designed front. tile (mm) = motif layout across neighbouring doors, or null. */
function _refreshFrontPreview(mesh, tile) {
    const ud = mesh.userData;
    ud.frontTile = tile || null;
    if (ud.frontPreview) {
        mesh.remove(ud.frontPreview);
        ud.frontPreview.traverse(function(c) {
            if (c.geometry) c.geometry.dispose();
            if (c.material) c.material.dispose();
        });
        ud.frontPreview = null;
    }
    const sz = ud.frontDesignSize;
    const g = window.FrontDesign.buildPreview(THREE, ud.frontDesign, sz.w, sz.h,
        { openSide: ud.frontOpenSide, tile: tile || undefined }, ud.frontBaseMat);
    g.position.set(-sz.w / 2, -sz.h / 2, sz.t / 2);
    mesh.add(g);
    ud.frontPreview = g;
}

/**
 * Routed fronts whose motif repeats across a row (rings, arches) are laid out per pair of neighbouring doors,
 * so one motif straddles the seam between two doors. Runs once per wing, after its geometry exists.
 */
function _assignFrontTiles(group, firstNew) {
    if (!group || !window.FrontDesign || typeof THREE === 'undefined') return;
    if (!_activeFrontDesign()) return;
    group.updateMatrixWorld(true);
    const items = [], v = new THREE.Vector3();
    for (let i = firstNew; i < group.children.length; i++) {
        group.children[i].traverse(function(o) {
            const ud = o.userData;
            if (!o.isMesh || !ud || !ud.frontDesign || !ud.frontDesignSize) return;
            o.getWorldPosition(v);
            const sz = ud.frontDesignSize;
            items.push({ mesh: o, left: v.x - sz.w / 2, right: v.x + sz.w / 2, bottom: v.y - sz.h / 2, top: v.y + sz.h / 2, z: v.z, w: sz.w, h: sz.h });
        });
    }
    // Fronts in the same row: same plane, same bottom and height
    const rows = new Map();
    items.forEach(function(it) {
        const key = [Math.round(it.z * 10), Math.round(it.bottom * 5), Math.round(it.h * 5)].join('|');
        if (!rows.has(key)) rows.set(key, []);
        rows.get(key).push(it);
    });
    const GAP = 3; // cm: fronts closer than this are neighbours
    rows.forEach(function(list) {
        list.sort(function(a, b) { return a.left - b.left; });
        let i = 0;
        while (i < list.length) {
            const a = list[i], b = list[i + 1];
            const pair = (b && b.left - a.right < GAP) ? [a, b] : [a];
            i += pair.length;
            if (pair.length < 2) continue;   // a lone front is laid out on its own
            const L = pair[0].left, R = pair[pair.length - 1].right;
            const B = Math.min.apply(null, pair.map(function(m) { return m.bottom; }));
            const T = Math.max.apply(null, pair.map(function(m) { return m.top; }));
            const unit = pair[0].w * 10;
            pair.forEach(function(m) {
                _refreshFrontPreview(m.mesh, {
                    x0: (m.left - L) * 10, y0: (m.bottom - B) * 10,
                    W: (R - L) * 10, H: (T - B) * 10, unit: unit
                });
            });
        }
    });
}

function _doorLeafHandleStyle(door, leaf) {
    if (_hasIntegralPull()) return 'none';
    if (_doorTouchLeaf(door) === leaf) return 'touch';
    return (door && door.handleStyle) || _getHandleStyle();
}

function _getHandleStyle() {
    if (_hasIntegralPull()) return 'none';
    if (state.cabinetModel === 'ab2') return 'touch';
    const s = state.handleStyle || 'pipe';
    // 'none' = no handle chosen yet: fronts are drawn without handles
    return (s === 'touch' || s === 'riding' || s === 'pipe' || s === 'none') ? s : 'pipe';
}

/** Per-door / per-cell handle finish ({ handleVariant, ridingColor }) for the panel being built. */
let _handleCtx = null;

function _handleVariantSpec(variantId) {
    const V = window.HANDLE_VARIANTS || {};
    const id = variantId || (_handleCtx && _handleCtx.handleVariant) || state.handleVariant;
    return V[id] || V.pipe_silver || { shape: 'pipe', color: 0xaaaaaa, metalness: 0.8, roughness: 0.2 };
}

function _isHalfMoonHandle(variantId) {
    return _handleVariantSpec(variantId).shape === 'halfmoon';
}

function _handleMat3D(variantId) {
    const v = _handleVariantSpec(variantId);
    return window._makeMockupMetalMat(v);
}

// Half-moon pull: 15 × 7.5 cm half ring on two standoff legs
const HALFMOON = { R: 7.5, band: 1.9, plateT: 0.8, standoff: 2.0, legW: 1.3, legH: 1.1, bevel: 0.07 };
let _halfMoonGeoCache = null;
function _halfMoonGeos() {
    if (_halfMoonGeoCache) return _halfMoonGeoCache;
    const b = HALFMOON.bevel;
    const ro = HALFMOON.R - b, ri = HALFMOON.R - HALFMOON.band + b;
    const s = new THREE.Shape();
    s.moveTo(ro, b);
    s.absarc(0, b, ro, 0, Math.PI, false);
    s.lineTo(-ri, b);
    s.absarc(0, b, ri, Math.PI, 0, true);
    s.lineTo(ro, b);
    const plate = new THREE.ExtrudeGeometry(s, {
        depth: HALFMOON.plateT - b * 2, bevelEnabled: true, bevelThickness: b, bevelSize: b,
        bevelSegments: 2, curveSegments: 48
    });
    plate.translate(0, -b, HALFMOON.standoff + b);
    const leg = new THREE.BoxGeometry(HALFMOON.legW, HALFMOON.legH, HALFMOON.standoff);
    _halfMoonGeoCache = { plate, leg };
    return _halfMoonGeoCache;
}

/** Local frame: flat edge on the X axis (y = 0), arc toward +Y, z = 0 on the front face, projecting toward +Z. */
function _buildHalfMoonHandle(mat) {
    const g = new THREE.Group();
    const geos = _halfMoonGeos();
    g.add(new THREE.Mesh(geos.plate, mat));
    const legX = HALFMOON.R - HALFMOON.band / 2;
    [-legX, legX].forEach(x => {
        const leg = new THREE.Mesh(geos.leg, mat);
        leg.position.set(x, HALFMOON.legH / 2, HALFMOON.standoff / 2);
        g.add(leg);
    });
    return g;
}

/** Half-moon with its flat edge on a panel edge at (x, y); `inward` = direction the arc points ('up'|'down'|'left'|'right'). */
function _placeHalfMoon(parent, mat, x, y, faceZ, inward) {
    const h = _buildHalfMoonHandle(mat);
    h.rotation.z = { up: 0, left: Math.PI / 2, down: Math.PI, right: -Math.PI / 2 }[inward] || 0;
    const nudge = 0.1;
    h.position.set(
        x + (inward === 'right' ? nudge : inward === 'left' ? -nudge : 0),
        y + (inward === 'up' ? nudge : inward === 'down' ? -nudge : 0),
        faceZ
    );
    parent.add(h);
    return h;
}

const RIDING_HANDLE_LEN = 30; // cm — standard riding-handle length

function _ridingHandleMat(colorId) {
    const C = window.RIDING_COLORS || {};
    const id = colorId || (_handleCtx && _handleCtx.ridingColor) || state.ridingColor;
    const spec = C[id] || C.black || { color: 0x1d1d1f, metalness: 0.55, roughness: 0.55 };
    return window._makeMockupMetalMat(spec);
}

/** Legacy partition zone doors keep their handle finish in parallel per-zone arrays. */
function _zoneDoorHandleCtx(sub, z) {
    return {
        handleVariant: (Array.isArray(sub.zonesDoorHandleVariant) && sub.zonesDoorHandleVariant[z]) || null,
        ridingColor: (Array.isArray(sub.zonesDoorRidingColor) && sub.zonesDoorRidingColor[z]) || null
    };
}

/**
 * Door handles can be dragged along Y (door.handleOffsetY, cm from the default centre).
 * Tags the handle for picking and applies the clamped offset.
 */
function _tagDoorHandle(obj, door, doorH, halfLen) {
    const maxOff = Math.max(0, doorH / 2 - halfLen - 2);
    const off = Math.max(-maxOff, Math.min(maxOff, door.handleOffsetY || 0));
    obj.userData.doorHandle = { door, baseY: obj.position.y, maxOff };
    obj.position.y += off;
    if (!window._spaceCompanionBuilding && (!state.wingEditMode || _isActiveWingBuild)) {
        (window._doorHandleObjs = window._doorHandleObjs || []).push(obj);
    }
    return obj;
}

/** Riding handle on doors: tall vertical profile on the seam between door leaves. */
function _addRidingDoorHandle(group, x, y, zFace, doorH) {
    const mat = _ridingHandleMat();
    const handleH = Math.min(RIDING_HANDLE_LEN, Math.max(8, (doorH || 60) - 2));
    const profileW = 1.0;
    const profileD = 1.1;
    const handle = new THREE.Mesh(new THREE.BoxGeometry(profileW, handleH, profileD), mat);
    handle.position.set(x, y, zFace + profileD / 2);
    group.add(handle);
    // Must track handles separately when parent is cabinet root (not a door group)
    if (typeof _registerDoorMesh === 'function') _registerDoorMesh(handle);
    return handle;
}

/** Riding handle on drawers: slim horizontal profile on the top edge of the front. */
function _addRidingDrawerHandle(mesh, panelW, panelH) {
    const mat = _ridingHandleMat();
    const t = state.thickness;
    const barLen = Math.min(RIDING_HANDLE_LEN, Math.max(8, (panelW || 40) - 3));
    const barH = 0.75;
    const barD = 0.9;
    const bar = new THREE.Mesh(new THREE.BoxGeometry(barLen, barH, barD), mat);
    bar.position.set(0, panelH / 2 - barH / 2 - 0.15, t / 2 + barD / 2);
    mesh.add(bar);
}

/** pairRole 'upper' = upper drawer of a stacked pair: its half-moon sits on the bottom edge so the pair forms a circle. */
function _addPanelHandleLocal(mesh, panelW, panelH, style, pairRole) {
    if (style === 'touch' || style === 'none' || _hasIntegralPull()) return;
    const t = state.thickness;
    if (style === 'riding') {
        _addRidingDrawerHandle(mesh, panelW, panelH);
    } else if (_isHalfMoonHandle()) {
        const upper = pairRole === 'upper';
        _placeHalfMoon(mesh, _handleMat3D(), 0, upper ? -panelH / 2 : panelH / 2, t / 2, upper ? 'up' : 'down');
    } else {
        const handleH = Math.min((panelH || 40) * 0.35, 15);
        const handle = new THREE.Mesh(
            new THREE.CylinderGeometry(0.5, 0.5, handleH, 16).rotateZ(Math.PI / 2),
            _handleMat3D()
        );
        handle.position.set(0, 0, t / 2 + 1.5);
        mesh.add(handle);
    }
}

/** Internal drawer cell: visible carcass frame + recessed drawer boxes (sliding wardrobe style). */
/** Continuous framed drawer band joining a side desk with adjacent wardrobe drawers. */
/**
 * Merged desk-drawer frame rails are thicker than a normal shelf and sit at the
 * same Z as overlay doors. Pull adjacent door edges clear of those rails to
 * avoid z-fighting at the seam.
 */
function _clearDoorsFromDeskMergeFrame(col, door, doorBottomY, doorTopY, doorGap, deskT) {
    if (!col || !door || !state.desk || !state.desk.mergeDrawers) {
        return { doorBottomY, doorTopY };
    }
    const comps = col.compartments || [];
    const gap = (doorGap != null) ? doorGap : 0.3;
    const dT = (deskT != null) ? deskT : ((typeof window._deskSurfaceThickness === 'function')
        ? window._deskSurfaceThickness(true) : 1.7);
    const bandTop = state.desk.height;
    const bandBot = state.desk.height - dT - (state.desk.drawerHeight || 12);

    const startR = Math.max(0, door.startRow | 0);
    const endR = Math.max(0, door.endRow | 0);

    // Door sits directly above a merge cell → clear the thick top rail
    if (startR > 0 && comps[startR - 1] && comps[startR - 1].mergeWithDesk) {
        doorBottomY = Math.max(doorBottomY, bandTop + gap / 2);
    }
    // Door sits directly below a merge cell → clear the bottom rail
    if (endR + 1 < comps.length && comps[endR + 1] && comps[endR + 1].mergeWithDesk) {
        doorTopY = Math.min(doorTopY, bandBot - gap / 2);
    }
    return { doorBottomY, doorTopY };
}

function _renderMergedDeskDrawerBand(opts) {
    const {
        createBoard, matDesk, matExternal,
        deskT, t, bodyD, isInset, isBP,
        bandBottomY, bandTopY,
        wardrobeLeftX, wardrobeRightX,
        handleStyle,
        wardrobeDrawerCount
    } = opts;
    const desk = state.desk;
    if (!desk || desk.side === 'none') return;

    const dSide = desk.side;
    const dWidth = desk.width;
    const startX = (dSide === 'left') ? (-state.width / 2) : (state.width / 2);
    const dir = (dSide === 'left') ? -1 : 1;
    const deskOuterX = startX + dir * dWidth;
    const deskInnerX = startX;

    const frameLeft = (dSide === 'left')
        ? Math.min(deskOuterX, wardrobeLeftX)
        : Math.min(wardrobeLeftX, deskOuterX);
    const frameRight = (dSide === 'left')
        ? Math.max(wardrobeRightX, deskInnerX)
        : Math.max(deskOuterX, wardrobeRightX);

    const bandH = bandTopY - bandBottomY;
    if (bandH < 6 || frameRight - frameLeft < 10) return;

    const frameZ = isInset ? (bodyD / 2 - t / 2) : (bodyD / 2 + t / 2 + 0.1);
    const frameW = frameRight - frameLeft;
    const frameCenterX = (frameLeft + frameRight) / 2;
    const topRailH = t; // merge frame always 17mm (same as cabinet thickness)
    const botRailH = t;
    const sideInnerH = Math.max(0.5, bandH - topRailH - botRailH);
    const sideCenterY = bandBottomY + botRailH + sideInnerH / 2;
    const gap = 0.4;
    const insetClear = 0.35;
    const drawerFZ = frameZ - t / 2 - insetClear - t / 2; // recessed inside frame opening

    // Outer frame rails (desk material) — continuous across desk + wardrobe
    _ppPartId = 'desk_merge_frame_top';
    createBoard(frameW, topRailH, t, frameCenterX, bandTopY - topRailH / 2, frameZ, matDesk);
    _ppPartId = 'desk_merge_frame_bot';
    createBoard(frameW, botRailH, t, frameCenterX, bandBottomY + botRailH / 2, frameZ, matDesk);
    _ppPartId = 'desk_merge_frame_side_l';
    createBoard(t, sideInnerH, t, frameLeft + t / 2, sideCenterY, frameZ, matDesk);
    _ppPartId = 'desk_merge_frame_side_r';
    createBoard(t, sideInnerH, t, frameRight - t / 2, sideCenterY, frameZ, matDesk);
    _ppPartId = '';

    // Single vertical stile between desk drawer and wardrobe drawer (not a double wall —
    // the outer carcass wall is holed at this band so only this frame stile remains).
    const junctionX = deskInnerX;
    if (junctionX > frameLeft + t + 1 && junctionX < frameRight - t - 1) {
        _ppPartId = 'desk_merge_frame_junction';
        createBoard(t, sideInnerH, t, junctionX, sideCenterY, frameZ, matDesk);
        _ppPartId = '';
    }

    const openingBottom = bandBottomY + botRailH + gap;
    const openingTop = bandTopY - topRailH - gap;
    const openingH = Math.max(4, openingTop - openingBottom);
    const drawerCenterY = openingBottom + openingH / 2;

    // Desk-side drawers — stop at the single junction stile
    const deskSpanLeft = (dSide === 'left') ? deskOuterX + t : junctionX + t / 2;
    const deskSpanRight = (dSide === 'left') ? junctionX - t / 2 : deskOuterX - t;
    const deskInnerW = Math.max(0, deskSpanRight - deskSpanLeft);
    if (deskInnerW > 4) {
        const numDrawers = (desk.drawerCount != null) ? desk.drawerCount : (dWidth <= 80 ? 1 : 2);
        const drawerWidth = (deskInnerW - gap * (numDrawers + 1)) / numDrawers;
        for (let i = 0; i < numDrawers; i++) {
            const dx = deskSpanLeft + gap + drawerWidth / 2 + i * (drawerWidth + gap);
            _ppPartId = `desk_merge_desk_d${i}`;
            const mesh = createBoard(drawerWidth, openingH, t, dx, drawerCenterY, drawerFZ, matDesk);
            _ppPartId = '';
            if ((state.frontFaceStyle || 'solid') === 'profile') {
                _addFramedMelamineProfile(mesh, drawerWidth, openingH, t, matDesk);
            }
            if (!isBP) _addPanelHandleLocal(mesh, drawerWidth, openingH, handleStyle);
        }
    }

    // Wardrobe-side drawer(s) — start after the single junction stile
    const wardLeft = (dSide === 'left') ? junctionX + t / 2 : wardrobeLeftX;
    const wardRight = (dSide === 'left') ? wardrobeRightX : junctionX - t / 2;
    const wardW = Math.max(0, wardRight - wardLeft);
    const wardCenterX = (wardLeft + wardRight) / 2;
    const wCount = Math.max(1, wardrobeDrawerCount || 1);
    if (wardW > 4) {
        const stackGap = gap;
        const eachH = (openingH - stackGap * (wCount - 1)) / wCount;
        for (let d = 0; d < wCount; d++) {
            const dY = openingBottom + eachH / 2 + d * (eachH + stackGap);
            _ppPartId = `desk_merge_ward_d${d}`;
            const mesh = createBoard(Math.max(2, wardW - gap * 2), eachH, t, wardCenterX, dY, drawerFZ, matDesk);
            _ppPartId = '';
            if ((state.frontFaceStyle || 'solid') === 'profile') {
                _addFramedMelamineProfile(mesh, Math.max(2, wardW - gap * 2), eachH, t, matDesk);
            }
            if (!isBP) {
                _addPanelHandleLocal(mesh, Math.max(2, wardW - gap * 2), eachH, handleStyle, d % 2 === 1 ? 'upper' : 'lower');
                if (typeof _registerExternalDrawerFront === 'function') _registerExternalDrawerFront(mesh);
            }
        }
    }

    if (!isBP && opts.dragHandlesData && opts.dragHandlesData.desk) {
        const surfaceCenterX = startX + dir * (dWidth / 2);
        opts.dragHandlesData.desk.push({ type: 'deskDrawer', x: surfaceCenterX, y: bandBottomY });
    }
}

/**
 * External drawer front heights (cm), bottom → top.
 * Supports equal split, explicit heights[], or cutleryTop (shallow uppermost for cutlery tray).
 */
window._resolveExternalDrawerHeights = function(count, totalExtH, doorGap, compData) {
    const n = Math.max(1, count | 0);
    const gap = (doorGap != null) ? doorGap : 0.3;
    const usable = Math.max(n, (totalExtH || 0) - gap * (n - 1));
    const raw = (compData && Array.isArray(compData.heights)) ? compData.heights : null;
    if (raw && raw.length === n) {
        let sum = 0;
        for (let i = 0; i < n; i++) sum += Math.max(1, Number(raw[i]) || 1);
        return raw.map(function(h) { return usable * (Math.max(1, Number(h) || 1) / sum); });
    }
    if (compData && compData.cutleryTop && n >= 2) {
        // ~10cm top front for cutlery tray; remaining bank split equally below
        const topH = Math.min(12, Math.max(9, Math.min(usable * 0.16, usable - 14 * (n - 1))));
        const rest = (usable - topH) / (n - 1);
        const out = [];
        for (let i = 0; i < n - 1; i++) out.push(rest);
        out.push(topH);
        return out;
    }
    const eq = usable / n;
    const out = [];
    for (let i = 0; i < n; i++) out.push(eq);
    return out;
};

function _renderInternalDrawerBoxCell(opts) {
    const {
        createBoard, matInternal,
        centerX, cellWidth, cellBottomY, compH, count,
        shelfFrontZ, cabinetBackZ,
        partIdPrefix, group, isBP,
    } = opts;
    const externalHandle = opts.handleMode === 'external';

    const frameT = state.thickness;
    const sideSpacerT = 2.8; // 28mm — clearance panel beside column/partition wall
    const innerGap = 0.4;
    // Integral handle = finger slot above each front; an external handle doesn't need the slot.
    const fingerGap = externalHandle ? 0.4 : 2.5;
    const handleMat = (externalHandle && group && !isBP)
        ? new THREE.MeshStandardMaterial({ color: 0xb8b8b8, metalness: 0.5, roughness: 0.3, envMap: window._studioEnvMap || null })
        : null;
    const drawerH = (compH - innerGap * (count + 1)) / count;
    const actualDrawerH = drawerH - fingerGap;
    const cellCenterY = cellBottomY + compH / 2;
    const openingFrontZ = shelfFrontZ + 0.1; // back face of front frame rail
    const boxFrameFrontFaceZ = openingFrontZ + frameT; // shared front line for box + 28mm sides
    const frameZ = openingFrontZ + frameT / 2;

    // 28mm side panels — same front Z as drawer box frame
    const sideSpacerFrontZ = boxFrameFrontFaceZ;
    const sideSpacerD = sideSpacerFrontZ - cabinetBackZ;
    const sideSpacerCenterZ = cabinetBackZ + sideSpacerD / 2;

    const cellLeft = centerX - cellWidth / 2;
    const cellRight = centerX + cellWidth / 2;

    // cncRole / cncSkip: part name and "not a cut board" marks read by the CNC export
    createBoard(sideSpacerT, compH, sideSpacerD, cellLeft + sideSpacerT / 2, cellCenterY, sideSpacerCenterZ, matInternal).userData.cncRole = 'SPACER';
    createBoard(sideSpacerT, compH, sideSpacerD, cellRight - sideSpacerT / 2, cellCenterY, sideSpacerCenterZ, matInternal).userData.cncRole = 'SPACER';

    // Drawer box envelope (17mm frame) — inset in X after 28mm spacers, forward in Z
    const boxLeft = cellLeft + sideSpacerT;
    const boxRight = cellRight - sideSpacerT;
    const boxW = boxRight - boxLeft;
    const boxCenterX = centerX;

    createBoard(boxW, frameT, frameT, boxCenterX, cellBottomY + compH - frameT / 2, frameZ, matInternal);
    createBoard(boxW, frameT, frameT, boxCenterX, cellBottomY + frameT / 2, frameZ, matInternal);
    createBoard(frameT, compH - frameT * 2, frameT, boxLeft + frameT / 2, cellCenterY, frameZ, matInternal);
    createBoard(frameT, compH - frameT * 2, frameT, boxRight - frameT / 2, cellCenterY, frameZ, matInternal);

    const drawerFrontClearance = 0.3; // 3mm gap — drawer fronts not flush with frame opening
    const drawerFrontFaceZ = openingFrontZ - drawerFrontClearance;
    const drwFrontCenterZ = drawerFrontFaceZ - frameT / 2;
    const drwBackZ = cabinetBackZ;
    const drwD = (drawerFrontFaceZ - frameT) - drwBackZ;
    const drwCenterZ = drwBackZ + drwD / 2;
    const drwW = boxW - frameT * 2;

    for (let d = 0; d < count; d++) {
        const dY = cellBottomY + innerGap + drawerH / 2 + (d * (drawerH + innerGap));
        const boxH = actualDrawerH;
        const boxCenterY = dY - fingerGap / 2;
        const boxBottomY = boxCenterY - boxH / 2;

        if (partIdPrefix) {
            _ppPartId = `${partIdPrefix}_d${d}`;
        }
        createBoard(drwW, boxH, frameT, boxCenterX, boxCenterY, drwFrontCenterZ, matInternal);
        if (partIdPrefix) _ppPartId = '';
        if (handleMat) {
            const barLen = Math.max(4, Math.min(16, drwW * 0.35));
            const standoff = 2.2;
            const r = 0.55;
            const barZ = drawerFrontFaceZ + standoff;
            const bar = new THREE.Mesh(new THREE.CylinderGeometry(r, r, barLen, 14), handleMat);
            bar.rotation.z = Math.PI / 2;
            bar.position.set(boxCenterX, boxCenterY, barZ);
            bar.name = 'internalDrawerHandle';
            group.add(bar);
            [-1, 1].forEach(function(s) {
                const post = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.8, r * 0.8, standoff, 10), handleMat);
                post.rotation.x = Math.PI / 2;
                post.position.set(boxCenterX + s * (barLen / 2 - r), boxCenterY, drawerFrontFaceZ + standoff / 2);
                post.name = 'internalDrawerHandle';
                group.add(post);
            });
        }

        // Blueprint is a front elevation: box sides/bottom/back would only double the front outline
        if (isBP) continue;
        const _boxParts = [
            { mesh: createBoard(drwW, frameT, drwD, boxCenterX, boxBottomY + frameT / 2, drwCenterZ, matInternal), role: 'DRAWER_BOTTOM' },
            { mesh: createBoard(frameT, boxH, drwD, boxCenterX - drwW / 2 + frameT / 2, boxCenterY, drwCenterZ, matInternal), role: 'DRAWER_SIDE' },
            { mesh: createBoard(frameT, boxH, drwD, boxCenterX + drwW / 2 - frameT / 2, boxCenterY, drwCenterZ, matInternal), role: 'DRAWER_SIDE' },
            { mesh: createBoard(drwW - frameT * 2, boxH, frameT, boxCenterX, boxCenterY, drwBackZ + frameT / 2, matInternal), role: 'DRAWER_BACK' }
        ];
        _boxParts.forEach(function(bp) {
            bp.mesh.userData.cncSkip = 'drawerBox';
            bp.mesh.userData.cncRole = bp.role;
        });
    }
}

/** Shoe pull-out shelves: board on side runners with a metal rail fence on all 4 sides, rising from the shelf surface. */
function _renderShoeDrawerCell(opts) {
    const {
        createBoard, matInternal, group, isBP,
        centerX, cellWidth, cellBottomY, compH, count,
        frontZ, backZ,
        partIdPrefix,
    } = opts;
    const n = Math.max(1, count | 0);
    const boardT = state.thickness;
    const runnerT = 1.3; // 13mm runner clearance per side
    const unitH = compH / n;
    const shelfW = Math.max(4, cellWidth - runnerT * 2);
    const shelfD = Math.max(10, frontZ - backZ);
    const shelfCenterZ = backZ + shelfD / 2;
    const railR = 0.5;
    const fenceInset = 1.2;
    const fenceW = Math.max(2, shelfW - fenceInset * 2);
    const fenceD = Math.max(2, shelfD - fenceInset * 2);
    const fenceFrontZ = frontZ - fenceInset;
    const fenceBackZ = backZ + fenceInset;
    // Low metalness + envMap: a high-metalness material without reflections renders near-black.
    const metalMat = isBP ? matInternal : new THREE.MeshStandardMaterial({
        color: 0xa9adb2, metalness: 0.35, roughness: 0.4,
        envMap: window._studioEnvMap || null, envMapIntensity: 1.0
    });
    const runnerMat = isBP ? matInternal : new THREE.MeshStandardMaterial({
        color: 0x8a8a8a, metalness: 0.35, roughness: 0.45, envMap: window._studioEnvMap || null
    });

    for (let d = 0; d < n; d++) {
        const unitBottom = cellBottomY + d * unitH;
        const shelfY = unitBottom + Math.min(3, unitH * 0.15) + boardT / 2;
        const shelfTop = shelfY + boardT / 2;

        if (partIdPrefix) _ppPartId = `${partIdPrefix}_d${d}`;
        createBoard(shelfW, boardT, shelfD, centerX, shelfY, shelfCenterZ, matInternal);
        if (partIdPrefix) _ppPartId = '';

        if (!group) continue;
        [-1, 1].forEach(function(side) {
            const runner = new THREE.Mesh(new THREE.BoxGeometry(runnerT * 0.8, 3.5, shelfD), runnerMat);
            runner.position.set(centerX + side * (cellWidth / 2 - runnerT / 2), shelfY, shelfCenterZ);
            runner.name = 'shoeDrawerRunner';
            group.add(runner);
        });

        const fenceH = Math.max(1.5, Math.max(3, Math.min(8, unitH * 0.4, unitH - (shelfTop - unitBottom) - 3)) - 2);
        const railY = shelfTop + fenceH;
        const xL = centerX - fenceW / 2, xR = centerX + fenceW / 2;
        const zMid = (fenceFrontZ + fenceBackZ) / 2;
        const addRail = function(len, x, z, alongX) {
            const rail = new THREE.Mesh(new THREE.CylinderGeometry(railR, railR, len + railR * 2, 12), metalMat);
            if (alongX) rail.rotation.z = Math.PI / 2;
            else rail.rotation.x = Math.PI / 2;
            rail.position.set(x, railY, z);
            rail.name = 'shoeDrawerRail';
            group.add(rail);
        };
        addRail(fenceW, centerX, fenceFrontZ, true);
        addRail(fenceW, centerX, fenceBackZ, true);
        addRail(fenceD, xL, zMid, false);
        addRail(fenceD, xR, zMid, false);

        [xL, xR].forEach(function(x) {
            [fenceFrontZ, fenceBackZ].forEach(function(z) {
                const post = new THREE.Mesh(new THREE.CylinderGeometry(railR, railR, fenceH, 10), metalMat);
                post.position.set(x, shelfTop + fenceH / 2, z);
                post.name = 'shoeDrawerRailPost';
                group.add(post);
            });
        });
    }
}

/**
 * Doors / external drawer fronts mounted on the body face (not inset, not sliding): the wing's depth
 * includes them, so the body is this much shallower. Corner (L) cabinets keep body = depth for their joints.
 */
function _wingFrontOverlayCm(t) {
    if (!_centerDepthIncludesFronts()) return 0;
    if (state.presetId === 'writing-desk' || state.presetId === 'corner-unit' || state.presetId === 'floating-shelf' || state.presetId === 'space-appliance') return 0;
    const cols = state.columns || [];
    const hasDoorFronts = !!state.hasDoors && cols.some(c => c && c.doors && c.doors.length);
    const hasDrawerFronts = cols.some(c => c && (c.compartments || []).some(comp => comp && comp.type === 'external_drawers'));
    return (hasDoorFronts || hasDrawerFronts) ? (t || 1.7) + 0.1 : 0;
}

function _centerDepthIncludesFronts() {
    const fs = state.frontStyle || (typeof window._inferFrontStyle === 'function' ? window._inferFrontStyle(state) : 'external');
    if (fs === 'internal' || state.cabinetModel === 'ab2' || state.cabinetModel === 'ab2_nohoney') return false;
    if (state.presetId === 'sliding' && state.slidingDoor && state.slidingDoor.enabled) return false;
    return !(state.wings && (state.wings.left || state.wings.right));
}
window._centerDepthIncludesFronts = _centerDepthIncludesFronts;

/** Builds the wing, then slides its meshes back by half the front overlay so the back stays on the wall line and the fronts end at +depth/2. */
/**
 * Painted outer shell (double wall) around the wing just built: side / top / bottom boards in the fronts' colour,
 * deep enough to end flush with the front faces. Sized from the carcass boards added since `firstNew`.
 */
function _addOuterShell(group, firstNew) {
    const sh = state.outerShell;
    if (!sh || !sh.enabled || !group || state.viewMode === 'blueprint' || state.boardMaterial !== 'schleiflack') return;
    if (['writing-desk', 'corner-unit', 'floating-shelf', 'space-appliance'].indexOf(state.presetId) >= 0) return;
    const body = new THREE.Box3(), tmp = new THREE.Box3();
    let frontZ = -Infinity;
    group.updateMatrixWorld(true);
    for (let i = firstNew; i < group.children.length; i++) {
        const o = group.children[i];
        o.updateMatrixWorld(true);
        const pid = String((o.userData && o.userData.partId) || '');
        const isFront = /door|drawer_ext/.test(pid) || (o.userData && (o.userData.isCabinetDoor || o.userData.doorLeaf));
        if (isFront) {
            // The shell is flush with the door face: measure the front panel's own geometry only —
            // Box3.setFromObject recurses into child handle groups, which stand proud of the face
            o.traverse(function(c) {
                if (!c.isMesh || !c.geometry) return;
                const cp = String((c.userData && c.userData.partId) || '');
                if (!/door|drawer_ext/.test(cp) || /handle|knob|pull/.test(cp)) return;
                if (!c.geometry.boundingBox) c.geometry.computeBoundingBox();
                if (!c.geometry.boundingBox) return;
                tmp.copy(c.geometry.boundingBox).applyMatrix4(c.matrixWorld);
                if (isFinite(tmp.max.z)) frontZ = Math.max(frontZ, tmp.max.z);
            });
            continue;
        }
        // Desks and countertops overhang the carcass — the shell wraps the cabinet body only
        if (!o.isMesh || !pid || /desk|top_panel|countertop/.test(pid)) continue;
        tmp.setFromObject(o);
        body.union(tmp);
    }
    if (body.isEmpty()) return;
    // Box3 is in world space; the wing group may be offset — convert back to the group's local frame
    const inv = new THREE.Matrix4().copy(group.matrixWorld).invert();
    body.applyMatrix4(inv);
    if (isFinite(frontZ)) frontZ = new THREE.Vector3(0, 0, frontZ).applyMatrix4(inv).z;
    const zBack = body.min.z, zFront = Math.max(body.max.z, isFinite(frontZ) ? frontZ : body.max.z);
    const T = state.thickness || 1.7;
    const D = zFront - zBack, zC = (zBack + zFront) / 2;
    const left = sh.left !== false, right = sh.right !== false, top = sh.top !== false;
    // Sides run floor to top and cover the ends of the top / bottom panels
    const bottom = !!sh.bottom && body.min.y >= T - 0.01;   // only under a raised / hanging cabinet
    const yLo = bottom ? body.min.y - T : body.min.y, yHi = top ? body.max.y + T : body.max.y;
    const extKey = (state.activeWing === 'sideCabinetRight' || state.activeWing === 'sideCabinetLeft') && state.wings && state.wings.center
        ? (state.wings.center.materialExternal || 'white_matte') : state.materialExternal;
    const add = function(name, w, h, d, x, y, z) {
        if (w <= 0 || h <= 0 || d <= 0) return;
        let mat = materials[extKey] || materials['white_matte'];
        const over = typeof window._getPartColorOverride === 'function' ? window._getPartColorOverride(_ppWingId, name) : null;
        if (over && materials[over]) mat = materials[over];
        const geo = (typeof window._beveledBoxGeometry === 'function') ? window._beveledBoxGeometry(w, h, d) : new THREE.BoxGeometry(w, h, d);
        if (mat.map && typeof window._applyWoodBoardUVs === 'function') window._applyWoodBoardUVs(geo, w, h, d, x, y, z);
        const m = new THREE.Mesh(geo, mat);
        m.position.set(x, y, z);
        m.receiveShadow = true;
        m.add(typeof window._boardEdgeLines === 'function' ? window._boardEdgeLines(geo, edgeMat) : new THREE.LineSegments(new THREE.EdgesGeometry(geo), edgeMat));
        m.userData.cncRole = 'SHELL_PANEL';
        m.userData.partId = typeof window._scopedPartColorId === 'function' ? window._scopedPartColorId(_ppWingId, name) : name;
        if (window.partMeshes) window.partMeshes.push(m);
        group.add(m);
    };
    if (left) add('shell_left', T, yHi - yLo, D, body.min.x - T / 2, (yLo + yHi) / 2, zC);
    if (right) add('shell_right', T, yHi - yLo, D, body.max.x + T / 2, (yLo + yHi) / 2, zC);
    if (top) add('shell_top', body.max.x - body.min.x, T, D, (body.min.x + body.max.x) / 2, body.max.y + T / 2, zC);
    if (bottom) add('shell_bottom', body.max.x - body.min.x, T, D, (body.min.x + body.max.x) / 2, body.min.y - T / 2, zC);
}

function _buildWingGeometry(targetGroup, _offsetX, _offsetY, _offsetZ, isActiveWing) {
    const group = _buildGroup;
    const firstNew = group ? group.children.length : 0;
    _buildWingGeometryCore(targetGroup, _offsetX, _offsetY, _offsetZ, isActiveWing);
    _addOuterShell(group, firstNew);
    _assignFrontTiles(group, firstNew);
    const shift = _wingFrontOverlayCm(state.thickness) / 2;
    if (!shift || !group || state.viewMode === 'blueprint') return;
    for (let i = firstNew; i < group.children.length; i++) group.children[i].position.z -= shift;
}

function _buildWingGeometryCore(targetGroup, _offsetX, _offsetY, _offsetZ, isActiveWing) {
    const isBP = state.viewMode === 'blueprint';
    const bpMat = new THREE.MeshBasicMaterial({ color: 0xffffff, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
    
    if (isActiveWing && typeof window._revalidateDeskMerge === 'function') {
        window._revalidateDeskMerge();
    }
    const matBody = isBP ? bpMat : materials[state.materialBody];
    const matInternal = isBP ? bpMat : materials[state.materialInternal];
    const _awBuild = state.activeWing;
    const _isSideCabWing = (_awBuild === 'sideCabinetRight' || _awBuild === 'sideCabinetLeft');
    const _centerForDoors = state.wings && state.wings.center;
    const _externalMatKey = (_isSideCabWing && _centerForDoors)
        ? (_centerForDoors.materialExternal || 'white_matte')
        : state.materialExternal;
    const matExternal = isBP ? bpMat : (materials[_externalMatKey] || materials['white_matte']);
    const matDesk = isBP ? bpMat : materials[state.materialDesk];
    const matOpenCell = isBP ? bpMat : materials[state.materialOpenCell];
    const matBack = isBP ? bpMat : (materials[state.materialBack] || materials[state.materialBody]);
    const matTopPanel = isBP ? bpMat : (materials[state.materialTopPanel] || materials[state.materialBody]);
    const activeEdgeMat = isBP ? new THREE.LineBasicMaterial({ color: 0x000000 }) : edgeMat;
    if (typeof window._ensureMaterialBackByType === 'function') window._ensureMaterialBackByType();

    const _ox = _offsetX || 0;

    const t = state.thickness;
    const _frontOverlayD = isBP ? 0 : _wingFrontOverlayCm(t);
    const bodyD = state.depth - _frontOverlayD;
    // Side desk keeps the full depth (flush with the door faces); +overlay/2 cancels the wing's back-shift
    const _sideDeskD = state.depth;
    const _sideDeskZ = _frontOverlayD / 2;
    // Desk surface: 17mm with drawers, 28mm without (see _deskSurfaceThickness)
    const _deskT = (hasDrawers) => (typeof window._deskSurfaceThickness === 'function')
        ? window._deskSurfaceThickness(!!hasDrawers, t)
        : (hasDrawers ? t : 2.8);
    const deskTSide = _deskT(state.desk && state.desk.hasDrawers);
    // Default deskT used for merge band / side-desk-with-drawers geometry (17mm when drawers on)
    const deskT = deskTSide;
    const _deskDrawerFZ = bodyD / 2 - t / 2 - 1.5; // recessed inside frame (like internal drawers)
    const _sideDeskDrawerFZ = _sideDeskD / 2 - t / 2 - 1.5 + _sideDeskZ;
    // For sliding wardrobes: internal column partitions are set back 6cm from the front face
    const _isSlidingWardrobe = state.presetId === 'sliding' && state.slidingDoor && state.slidingDoor.enabled;
    const _slidingPartSetback = 6; // cm — front 6cm reserved for door track
    const _slidingPartD = _isSlidingWardrobe ? (bodyD - _slidingPartSetback) : bodyD;
    const _slidingPartZ = _isSlidingWardrobe ? (-_slidingPartSetback / 2) : 0; // shift back so front face is 6cm behind cabinet front
    const backT = 0.5; // default / fallback for hitboxes when column not yet known
    const _backMatForType = function(backType) {
        if (isBP) return bpMat;
        const key = (typeof window._getBackMaterialKey === 'function')
            ? window._getBackMaterialKey(backType || 'mezuzah')
            : state.materialBack;
        return materials[key] || matBack || materials[state.materialBody];
    };
    const _colBackInfo = function(col) {
        if (typeof window._ensureColumnBackFields === 'function') window._ensureColumnBackFields(col);
        const type = (col && col.backType) || 'mezuzah';
        const def = (window._BACK_TYPE_DEFS || []).find(function(d) { return d.id === type; })
            || { id: 'mezuzah', thicknessCm: 0.5, grooveInsetCm: 1 };
        const thick = def.thicknessCm || 0.5;
        const inset = def.grooveInsetCm || 0;
        return {
            type: type,
            thick: thick,
            inset: inset,
            z: -bodyD / 2 + inset + thick / 2,
            mat: _backMatForType(type),
            isStretcher: type === 'stretcher'
        };
    };
    const _addColumnBack = function(col, c, colCenterX, bottomY, topY, forceMat) {
        if (isBP) return backT;
        const info = _colBackInfo(col);
        const h = topY - bottomY;
        if (h < 1) return info.isStretcher ? t : info.thick;
        if (info.isStretcher) {
            if (typeof window._syncBackStretcherYs === 'function') window._syncBackStretcherYs(col);
            const bs = col.backStretchers;
            const sh = Math.max(5, bs.height || 10);
            const st = t; // stretcher board thickness = carcass
            const mat = forceMat || info.mat;
            (bs.ys || []).forEach(function(y, si) {
                let cy = y;
                // Keep stretchers inside the back span
                cy = Math.max(bottomY + sh / 2 + 0.2, Math.min(topY - sh / 2 - 0.2, cy));
                bs.ys[si] = Math.round(cy * 10) / 10;
                _ppPartId = `back_stretcher_c${c}_${si}`;
                createBoard(col.width, sh, st, colCenterX, bs.ys[si], -bodyD / 2 + st / 2, mat);
                _ppPartId = '';
                if (_isActiveWingBuild) {
                    // Offset handle toward the column edge so cell-height labels (center) don't cover it
                    dragHandlesData.vertical.push({
                        colIndex: c, stretcherIdx: si,
                        x: colCenterX + col.width * 0.38,
                        y: bs.ys[si],
                        isBackStretcher: true
                    });
                }
            });
            return st;
        }
        _ppPartId = `back_c${c}`;
        const mat = forceMat || info.mat;
        const backMesh = createBoard(col.width, h, info.thick, colCenterX, bottomY + h / 2, info.z, mat);
        _ppPartId = '';
        if (backMesh && mat && mat.map) {
            const uv = backMesh.geometry.attributes.uv;
            const pos = backMesh.geometry.attributes.position;
            const fs = window._boxFaceSize(backMesh.geometry);
            const uScale = col.width / h;
            const uOffset = (1 - uScale) / 2;
            for (let i = fs * 4; i < fs * 6; i++) {
                const u0 = Math.max(0, Math.min(1, pos.getX(i) / col.width + 0.5));
                const v0 = Math.max(0, Math.min(1, pos.getY(i) / h + 0.5));
                uv.setXY(i, uOffset + u0 * uScale, v0);
            }
            uv.needsUpdate = true;
        }
        return info.thick;
    };
    // LED-lit zones of this wing (build-group coords) — glass in front of them shows the light.
    // Kept per wing so the sliding-door overlay, built afterwards, can read the center wing's zones.
    const _ledLitBoxes = [];
    (window._ledLitBoxesByWing = window._ledLitBoxesByWing || {})[state.activeWing] = _ledLitBoxes;
    const _shelfFrontSetback = 2; // cm — shelves stop 2cm short of cabinet front
    const _frontStyle = state.frontStyle || (typeof window._inferFrontStyle === 'function' ? window._inferFrontStyle(state) : 'external');
    const _plinthStyle = state.plinthStyle || (typeof window._inferPlinthStyle === 'function' ? window._inferPlinthStyle(state) : 'regular');
    const isInset = (_frontStyle === 'internal') || (state.cabinetModel === 'ab2' || state.cabinetModel === 'ab2_nohoney');
    const _handleStyle = _getHandleStyle();
    const isTouch = (_handleStyle === 'touch');
    const isRegalim = (_plinthStyle === 'legs') || (state.cabinetModel === 'regalim');
    // Kitchen base/corner: carcass on leveling feet + continuous external kick plinth (not solid filled צוקל)
    const isKitchenBase = state.presetId === 'kitchen' &&
        !(typeof window._isKitchenUpper === 'function' && window._isKitchenUpper()) &&
        (state.plinthHeight > 0) &&
        !(state.activeWing && String(state.activeWing).indexOf('upperUnit_') === 0);
    // Schleiflack: the visible front of a REGULAR plinth gets the same painted coat as the fronts
    // (hidden / legs / floating plinths keep the carcass colour). Null → createBoard uses matBody.
    const _plinthPaintMat = (!isBP && state.boardMaterial === 'schleiflack' && _plinthStyle === 'regular')
        ? (materials[((state.activeWing === 'sideCabinetRight' || state.activeWing === 'sideCabinetLeft') && state.wings && state.wings.center)
            ? (state.wings.center.materialExternal || 'white_matte') : state.materialExternal] || null)
        : null;

    // ---- מטבח: רגלי פילוס + צוקל חיצוני רציף על כל הפס ----
    // Carcass sits on leveling feet; thin external kickboard covers the whole bottom strip.
    if (isKitchenBase) {
        const kitPlinthH = state.plinthHeight;
        const kitLegH = Math.max(2, kitPlinthH); // feet reach underside of carcass floor
        const kitPlinthT = Math.max(1.6, Math.min(t, 1.8)); // thin external kick board
        const cabinetW = state.width;
        const halfW = cabinetW / 2;
        const halfD = bodyD / 2;
        const _kitSet = (typeof window._kitSettings === 'function') ? window._kitSettings() : null;
        const kitSetback = Math.max(0, Math.min(bodyD / 3, (_kitSet && _kitSet.plinthSetback) || 0));

        if (!isBP) {
            // Leveling feet (black plastic) under each kitchen unit
            const footMat = new THREE.MeshStandardMaterial({
                color: 0x2a2a2a, roughness: 0.55, metalness: 0.15
            });
            const FOOT_TOP_R = 1.1;
            const FOOT_BOT_R = 1.6;
            const insetX = 4;
            const insetZ = 4;
            const footZs = [-halfD + insetZ, halfD - insetZ - kitPlinthT - kitSetback];
            const cols = state.columns || [];
            let xCursor = -halfW + t;
            const footXs = [];
            if (cols.length) {
                for (let ci = 0; ci < cols.length; ci++) {
                    const cw = cols[ci].width || 60;
                    const left = xCursor;
                    const right = xCursor + cw;
                    if (!(window._kitColIsCarcassless && window._kitColIsCarcassless(cols[ci]))) {
                        footXs.push(left + insetX, right - insetX);
                    }
                    xCursor = right + ((ci < cols.length - 1) ? (2 * t) : t);
                }
            } else {
                footXs.push(-halfW + insetX, halfW - insetX);
            }
            const uniqXs = [];
            footXs.forEach(function(x) {
                if (!uniqXs.some(function(u) { return Math.abs(u - x) < 1; })) uniqXs.push(x);
            });
            uniqXs.forEach(function(lx) {
                footZs.forEach(function(lz) {
                    const foot = new THREE.Mesh(
                        new THREE.CylinderGeometry(FOOT_TOP_R, FOOT_BOT_R, kitLegH, 12),
                        footMat
                    );
                    foot.position.set(lx, kitLegH / 2, lz);
                    foot.castShadow = false;
                    _buildGroup.add(foot);
                });
            });
        }

        // Continuous external plinth covering the whole bottom strip (front + side returns)
        const _kitEndWing = (typeof getWing === 'function') ? getWing() : state.wings[state.activeWing];
        const _kitEndL = !!(_kitEndWing && _kitEndWing.kitEndPanelLeft);
        const _kitEndR = !!(_kitEndWing && _kitEndWing.kitEndPanelRight);
        _ppPartId = 'plinth_external';
        createBoard(cabinetW, kitPlinthH, kitPlinthT, 0, kitPlinthH / 2, halfD - kitSetback - kitPlinthT / 2, _plinthPaintMat || matBody);
        const sidePlinthD = Math.max(4, bodyD - kitSetback - kitPlinthT);
        const sidePlinthZ = -halfD + sidePlinthD / 2;
        // A floor-length end panel closes that side, so no side kick return there
        if (!_kitEndL) createBoard(kitPlinthT, kitPlinthH, sidePlinthD, -halfW + kitPlinthT / 2, kitPlinthH / 2, sidePlinthZ);
        if (!_kitEndR) createBoard(kitPlinthT, kitPlinthH, sidePlinthD, halfW - kitPlinthT / 2, kitPlinthH / 2, sidePlinthZ);
        _ppPartId = '';

        // Per-unit carcass floor on top of the feet (matches CNC cut) — top at plinthH+t matches startShelvesY
        {
            const floorCols = state.columns || [];
            let floorX = -halfW + t;
            if (floorCols.length) {
                for (let fi = 0; fi < floorCols.length; fi++) {
                    const fw = floorCols[fi].width || 60;
                    if (!(window._kitColIsCarcassless && window._kitColIsCarcassless(floorCols[fi]))) {
                        _ppPartId = `plinth_floor_c${fi}`;
                        createBoard(fw, t, bodyD - kitPlinthT, floorX + fw / 2, kitPlinthH + t / 2, -kitPlinthT / 2);
                    }
                    floorX = floorX + fw + ((fi < floorCols.length - 1) ? (2 * t) : t);
                }
            } else {
                _ppPartId = 'plinth_floor';
                createBoard(cabinetW, t, bodyD - kitPlinthT, 0, kitPlinthH + t / 2, -kitPlinthT / 2);
            }
            _ppPartId = '';
        }
    }

    // ---- מטבח: פאנל צד (סיום) בחומר החזיתות ----
    // Base runs: floor to the top of the end unit. Upper runs: full unit height.
    // Depth runs to the door face so the panel hides the door edge too.
    if (state.presetId === 'kitchen') {
        const _epWing = (typeof getWing === 'function') ? getWing() : state.wings[state.activeWing];
        const _epCols = state.columns || [];
        if (_epWing && _epCols.length && (_epWing.kitEndPanelLeft || _epWing.kitEndPanelRight)) {
            const _epD = bodyD + t + 0.1;
            const _epZ = (t + 0.1) / 2;
            const _epBottom = 0;
            [['left', 0, -1], ['right', _epCols.length - 1, 1]].forEach(function(spec) {
                const side = spec[0];
                if (!(side === 'left' ? _epWing.kitEndPanelLeft : _epWing.kitEndPanelRight)) return;
                // The center end that a ר corner is attached to is not exposed
                const _epCorner = state.activeWing === 'center' && state.wings[side] &&
                    state.wings[side].kitchenCornerL && state.wings[side].wingPosition === 'full_corner';
                if (_epCorner) return;
                const endCol = _epCols[spec[1]];
                const topY = (endCol && endCol.height) || state.globalHeight;
                const h = topY - _epBottom;
                if (h < 1) return;
                const x = spec[2] * (state.width / 2 + t / 2) + _ox;
                _ppPartId = `kit_end_panel_${side}`;
                createBoard(t, h, _epD, x, _epBottom + h / 2, _epZ, matExternal);
                _ppPartId = '';
            });
        }
    }

    // ---- רגלי ניקל: מצויר פעם אחת לכל כנף (לא לכל עמודה) ----
    // פלטה: 1.7 ס"מ עובי, רוחב מלא, יושבת על הרגליים
    // רגליים: גליל קוטר 5 ס"מ, חומר ניקל
    // Blueprint: מצייר את הפלטה ואת הרגליים כמלבנים
    if (isRegalim && isBP) {
        const legH = state.plinthHeight - t;
        // פלטה
        const plateGeo = new THREE.PlaneGeometry(state.width, t);
        const plateMesh = new THREE.Mesh(plateGeo, bpMat);
        plateMesh.position.set(0, legH + t / 2, 0);
        plateMesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(plateGeo), activeEdgeMat));
        _buildGroup.add(plateMesh);
        // רגליים — מלבנים בגובה legH, רוחב = קוטר הרגל (5 ס"מ)
        const legR = 2.5;
        const legD = legR * 2; // קוטר = 5 ס"מ
        const cabinetW = state.width;
        const halfW = cabinetW / 2;
        const insetX = 3;
        let legPositionsX;
        if (cabinetW <= 110) {
            legPositionsX = [-halfW + insetX, halfW - insetX];
        } else if (cabinetW <= 180) {
            legPositionsX = [-halfW + insetX, 0, halfW - insetX];
        } else {
            const q = cabinetW / 3;
            legPositionsX = [-halfW + insetX, -halfW + q, halfW - q, halfW - insetX];
        }
        legPositionsX.forEach(lx => {
            const legGeo = new THREE.PlaneGeometry(legD, legH);
            const legMesh = new THREE.Mesh(legGeo, bpMat);
            legMesh.position.set(lx, legH / 2, 0);
            legMesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(legGeo), activeEdgeMat));
            _buildGroup.add(legMesh);
        });
    }

    if (isRegalim && !isBP) {
        const isBathroomStanding = (state.presetId === 'bathroom' &&
            state.wings.center && state.wings.center.bathroomStyle === 'standing');

        const legH = state.plinthHeight - t;
        const legMat = new THREE.MeshStandardMaterial({ color: 0xb0b8c1, metalness: 0.9, roughness: 0.2, envMapIntensity: 1.2 });
        if (window._hdrEnvMap) { legMat.envMap = window._hdrEnvMap; legMat.needsUpdate = true; }
        const cabinetW = state.width;
        const halfW = cabinetW / 2;
        const halfD = bodyD / 2;
        const insetX = 3;
        const insetZ = 3;
        const legZPositions = [-halfD + insetZ, halfD - insetZ];

        if (isBathroomStanding) {
            // ---- רגלי חרוט לארון אמבטיה: 4 פינות בלבד, מוטות החוצה ----
            // צורה: חרוט עם רדיוס עליון רחב ורדיוס תחתון צר (לא מחודד — כמו ברגל ריהוט)
            const LEG_TOP_R   = 2.2;  // רדיוס עליון (ס"מ) — רחב, מחובר לפלטה
            const LEG_BOT_R   = 0.9;  // רדיוס תחתון (ס"מ) — צר אך לא מחודד
            const LEG_SEGS    = 20;
            const SPLAY_ANGLE = 0.18; // ~10° הטיה החוצה
            const cornerPositionsX = [-halfW + insetX, halfW - insetX];

            cornerPositionsX.forEach((lx, xi) => {
                legZPositions.forEach((lz, zi) => {
                    const legGeo = new THREE.CylinderGeometry(LEG_TOP_R, LEG_BOT_R, legH, LEG_SEGS);
                    const legMesh = new THREE.Mesh(legGeo, legMat);
                    const signX = xi === 0 ? -1 : 1;  // left corner tilts left (outward), right tilts right
                    const signZ = zi === 0 ? 1 : -1;  // back corner tilts forward (outward), front tilts back
                    legMesh.rotation.x = signZ * SPLAY_ANGLE;
                    legMesh.rotation.z = signX * SPLAY_ANGLE;
                    legMesh.position.set(lx, legH / 2, lz);
                    legMesh.castShadow = false;
                    _buildGroup.add(legMesh);
                });
            });
        } else {
            // ---- רגלי ניקל רגילות: גליל, מספר לפי רוחב ----
            const legR = 2.5;
            let legPositionsX;
            if (cabinetW <= 110) {
                legPositionsX = [-halfW + insetX, halfW - insetX];
            } else if (cabinetW <= 180) {
                legPositionsX = [-halfW + insetX, 0, halfW - insetX];
            } else {
                const q = cabinetW / 3;
                legPositionsX = [-halfW + insetX, -halfW + q, halfW - q, halfW - insetX];
            }

            legPositionsX.forEach(lx => {
                legZPositions.forEach(lz => {
                    const legGeo = new THREE.CylinderGeometry(legR, legR, legH, 24);
                    const legMesh = new THREE.Mesh(legGeo, legMat);
                    legMesh.position.set(lx, legH / 2, lz);
                    legMesh.castShadow = false;
                    _buildGroup.add(legMesh);
                });
            });
        }

        // פלטה: לוח ברוחב מלא על גבי הרגליים
        const plateGeo = new THREE.BoxGeometry(cabinetW, t, bodyD);
        const plateMesh = new THREE.Mesh(plateGeo, matBody);
        plateMesh.position.set(0, legH + t / 2, 0);
        plateMesh.castShadow = false;
        plateMesh.receiveShadow = true;
        plateMesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(plateGeo), activeEdgeMat));
        _buildGroup.add(plateMesh);
    }

    function _ppResolveMat(baseMat, partIdSuffix) {
        if (isBP || !partIdSuffix) return baseMat;
        const overrideKey = window._getPartColorOverride(_ppWingId, partIdSuffix);
        if (overrideKey && materials[overrideKey]) return materials[overrideKey];
        return baseMat;
    }

    function _ppRegisterMesh(mesh, partIdSuffix) {
        if (isBP || !partIdSuffix || !mesh) return;
        mesh.userData.partId = window._scopedPartColorId(_ppWingId, partIdSuffix);
        window.partMeshes.push(mesh);
    }

    function createBoard(w, h, d, x, y, z, specificMat = matBody) {
        // Part-paint mode: apply per-part color override if one exists
        if (!isBP && _ppPartId) {
            const overrideKey = window._getPartColorOverride(_ppWingId, _ppPartId);
            if (overrideKey && materials[overrideKey]) {
                specificMat = materials[overrideKey];
            }
            if (document.body.classList.contains('part-paint-active') &&
                specificMat && _isSharedLibraryMaterial(specificMat)) {
                specificMat = specificMat.clone();
            }
        }

        let geometry;
        if (isBP) {
            geometry = new THREE.PlaneGeometry(w, h);
            z = 0;
        } else {
            geometry = (typeof window._beveledBoxGeometry === 'function')
                ? window._beveledBoxGeometry(w, h, d)
                : new THREE.BoxGeometry(w, h, d);
            // Crop from a large sheet + rotate/offset — no mid-board texture repeat seams
            if (specificMat.map && typeof window._applyWoodBoardUVs === 'function') {
                window._applyWoodBoardUVs(geometry, w, h, d, x, y, z);
            }
        }
        
        const mesh = new THREE.Mesh(geometry, specificMat);
        mesh.position.set(x, y, z);
        mesh.castShadow = false;       // cabinet boards don't cast shadows
        mesh.receiveShadow = !isBP;
        mesh.add(typeof window._boardEdgeLines === 'function'
            ? window._boardEdgeLines(geometry, activeEdgeMat)
            : new THREE.LineSegments(new THREE.EdgesGeometry(geometry), activeEdgeMat));
        _buildGroup.add(mesh);
        // Tag mesh for part-paint mode
        if (!isBP && _ppPartId) {
            mesh.userData.partId = window._scopedPartColorId(_ppWingId, _ppPartId);
            window.partMeshes.push(mesh);
            // Side walls / dividers used to block shelf picking through the cabinet side
            if (/^(wall_left|wall_right|divider_c)/.test(String(_ppPartId))) {
                mesh.userData.isShelfSideWall = true;
                if (!window.shelfWallOccluders) window.shelfWallOccluders = [];
                window.shelfWallOccluders.push(mesh);
            }
        }
        return mesh;
    }

    function _shoeShelfAlumMat() {
        if (!window._shoeShelfAlumMat) {
            window._shoeShelfAlumMat = new THREE.MeshStandardMaterial({
                color: 0xc5ccd4, metalness: 0.88, roughness: 0.28
            });
        }
        return window._shoeShelfAlumMat;
    }

    /**
     * Slant a shelf for shoes (~20°) with rear edge as pivot, and add a front aluminum lip
     * so shoes don't slide out. Front is +Z.
     */
    function _applyShoeShelfTransform(shelfMesh, boardW, shelfThick, boardD, boardX, shelfY, boardZ) {
        if (!shelfMesh || isBP) return;
        const angDeg = (window._SHOE_SHELF_ANGLE_DEG != null) ? window._SHOE_SHELF_ANGLE_DEG : 20;
        const ang = angDeg * Math.PI / 180;
        const rearZ = boardZ - boardD / 2;
        shelfMesh.position.set(
            boardX,
            shelfY - Math.sin(ang) * (boardD / 2),
            rearZ + Math.cos(ang) * (boardD / 2)
        );
        shelfMesh.rotation.x = ang;
        shelfMesh.userData.isShoeShelf = true;

        // Remove previous lip if rebuild reused a mesh (shouldn't) — keep one child lip
        for (let i = shelfMesh.children.length - 1; i >= 0; i--) {
            const ch = shelfMesh.children[i];
            if (ch && ch.userData && ch.userData.isShoeShelfLip) shelfMesh.remove(ch);
        }
        const lipH = 3.2;
        const lipD = 0.95;
        const lip = new THREE.Mesh(
            new THREE.BoxGeometry(Math.max(2, boardW - 0.6), lipH, lipD),
            _shoeShelfAlumMat()
        );
        // Local: sit on the top-front edge of the board (anti-slip fence)
        lip.position.set(0, shelfThick / 2 + lipH / 2 - 0.12, boardD / 2 - lipD / 2);
        lip.castShadow = false;
        lip.receiveShadow = false;
        lip.userData.isShoeShelfLip = true;
        shelfMesh.add(lip);
    }

    /** Invisible taller proxy so thin shelf boards are easy to hover/click from front view.
     *  Depth is inset toward the back so the proxy stays behind closed door faces. */
    function _registerShelfPickMesh(visualMesh, boardW, boardH, boardD) {
        if (isBP || !visualMesh || !visualMesh.userData || !visualMesh.userData.shelfRef) return;
        if (!window.shelfPickMeshes) window.shelfPickMeshes = [];
        // Always include the visual itself
        window.shelfPickMeshes.push(visualMesh);
        // Fat in Y for easier picking; keep Z shorter + pulled back so doors win the ray.
        // Slightly narrower than the board so side-wall rays hit the wall first.
        const isShoe = !!(visualMesh.userData && visualMesh.userData.isShoeShelf);
        const pickH = Math.max(boardH * 3.5, isShoe ? 10 : 5);
        const pickD = Math.max(Math.min(boardD * (isShoe ? 0.85 : 0.5), boardD - (isShoe ? 2 : 6)), 8);
        const pickW = Math.max(boardW - 3.5, boardW * 0.88, 1);
        const pickMat = new THREE.MeshBasicMaterial({
            transparent: true,
            opacity: 0,
            depthWrite: false,
            colorWrite: false
        });
        const proxy = new THREE.Mesh(
            new THREE.BoxGeometry(pickW, pickH, pickD),
            pickMat
        );
        proxy.position.copy(visualMesh.position);
        proxy.rotation.copy(visualMesh.rotation);
        // Cabinet front is +Z; pull proxy toward the back so it cannot outrank door panels
        if (!isShoe) {
            proxy.position.z -= Math.max(0, (boardD - pickD) * 0.5);
        }
        proxy.userData.shelfRef = visualMesh.userData.shelfRef;
        proxy.userData.shelfVisual = visualMesh;
        proxy.userData.isShelfPickProxy = true;
        _buildGroup.add(proxy);
        window.shelfPickMeshes.push(proxy);
    }

    // Helper: apply continuous aspect-ratio UV to top/bottom faces (indices 8-15) of a horizontal board
    // colLeftX = left edge X of this board in cabinet space; totalW = full cabinet width
    // boardW = width of this board; boardD = depth of this board
    // NOTE: createBoard already scales UV by (w/100, d/100) for top/bottom faces, so we use raw 0/1 values directly.
    function _applyHorizBoardUV(mesh, colLeftX, boardW, boardD, totalW) {
        if (!mesh || !mesh.geometry || !mesh.material || !mesh.material.map) return;
        const uv = mesh.geometry.attributes.uv;
        const pos = mesh.geometry.attributes.position;
        const fs = window._boxFaceSize(mesh.geometry);
        const uStart = (colLeftX + totalW / 2) / totalW;
        const uEnd = uStart + boardW / totalW;
        const vScale = boardD / totalW;
        const vOffset = (1 - vScale) / 2;
        for (let i = fs * 2; i < fs * 4; i++) {
            const origU = Math.max(0, Math.min(1, pos.getX(i) / boardW + 0.5));
            const origV = Math.max(0, Math.min(1, pos.getZ(i) / boardD + 0.5));
            uv.setXY(i, vOffset + origV * vScale, uStart + (1 - origU) * (uEnd - uStart));
        }
        uv.needsUpdate = true;
    }

    // Shelf top/bottom: same orientation on every shelf, texture rotated 90° CW
    // (grain/image landscape along shelf depth→U, width→V). Random crop offset only.
    // Front/side קנטים: grain along the strip length (width / depth).
    function _applyShelfUV(mesh, boardW, boardD, shelfIdx) {
        if (!mesh || !mesh.geometry || !mesh.material || !mesh.material.map) return;
        const sheet = window._WOOD_SHEET_CM || 250;
        const uv = mesh.geometry.attributes.uv;
        const pos = mesh.geometry.attributes.position;
        const fs = window._boxFaceSize(mesh.geometry);
        const r0 = window._boardUvRand(shelfIdx, boardW, boardD, 11, 22, 33);
        const r1 = window._boardUvRand(shelfIdx, boardW, boardD, 44, 55, 66);
        const boardT = (mesh.geometry.parameters && mesh.geometry.parameters.height) || 1.8;
        let su = Math.max(boardD, 0.01) / sheet;
        let sv = Math.max(boardW, 0.01) / sheet;
        if (su > 1 || sv > 1) {
            const s = Math.max(su, sv);
            su /= s;
            sv /= s;
        }
        const ou = (1 - su) * r0;
        const ov = (1 - sv) * r1;
        for (let i = fs * 2; i < fs * 4; i++) {
            const u0 = Math.max(0, Math.min(1, pos.getX(i) / boardW + 0.5));
            const v0 = Math.max(0, Math.min(1, pos.getZ(i) / boardD + 0.5));
            uv.setXY(i, ou + v0 * su, ov + (1 - u0) * sv);
        }
        let suF = Math.min(Math.max(boardT, 0.01) / sheet, 1);
        let svF = Math.min(Math.max(boardW, 0.01) / sheet, 1);
        const ouF = (1 - suF) * r0;
        const ovF = (1 - svF) * r1;
        for (let i = fs * 4; i < fs * 6; i++) {
            const u0 = Math.max(0, Math.min(1, pos.getX(i) / boardW + 0.5));
            const v0 = Math.max(0, Math.min(1, pos.getY(i) / boardT + 0.5));
            uv.setXY(i, ouF + v0 * suF, ovF + (1 - u0) * svF);
        }
        let suS = Math.min(Math.max(boardT, 0.01) / sheet, 1);
        let svS = Math.min(Math.max(boardD, 0.01) / sheet, 1);
        const ouS = (1 - suS) * r1;
        const ovS = (1 - svS) * r0;
        for (let i = 0; i < fs * 2; i++) {
            const u0 = Math.max(0, Math.min(1, pos.getZ(i) / boardD + 0.5));
            const v0 = Math.max(0, Math.min(1, pos.getY(i) / boardT + 0.5));
            uv.setXY(i, ouS + v0 * suS, ovS + (1 - u0) * svS);
        }
        uv.needsUpdate = true;
    }

    // Helper: apply continuous UV to ALL visible faces of a vertical wall/partition segment.
    // segBottomY: bottom Y of this segment; segH: height of this segment; totalH: full wall height
    // wallD: board depth (d = bodyD, the large visible dimension when viewed from the side)
    // wallT: board thickness (w = t, thin dimension)
    function _applyVertWallUV(mesh, segBottomY, segH, totalH, wallD, wallT) {
        if (!mesh || !mesh.geometry || !mesh.material || !mesh.material.map) return;
        const uv = mesh.geometry.attributes.uv;
        const pos = mesh.geometry.attributes.position;
        const fs = window._boxFaceSize(mesh.geometry);
        const sheet = window._WOOD_SHEET_CM || 250;

        // ±X large faces: U along depth, V continuous over full wall height
        for (let i = 0; i < fs * 2; i++) {
            const u0 = Math.max(0, Math.min(1, pos.getZ(i) / wallD + 0.5));
            const v0 = (segBottomY + pos.getY(i) + segH / 2) / totalH;
            uv.setXY(i, u0, v0);
        }

        // Front/back קנטים (±Z): grain along height, thin U across thickness
        const suKant = Math.min(Math.max(wallT, 0.01) / sheet, 1);
        const ouKant = (1 - suKant) * 0.5;
        for (let i = fs * 4; i < fs * 6; i++) {
            const u0 = Math.max(0, Math.min(1, pos.getX(i) / wallT + 0.5));
            const v0 = (segBottomY + pos.getY(i) + segH / 2) / totalH;
            uv.setXY(i, ouKant + u0 * suKant, v0);
        }

        // Top/bottom קנטים: grain along depth
        const suTop = Math.min(Math.max(wallT, 0.01) / sheet, 1);
        const svTop = Math.min(Math.max(wallD, 0.01) / sheet, 1);
        const ouTop = (1 - suTop) * 0.35;
        const ovTop = (1 - svTop) * 0.35;
        for (let i = fs * 2; i < fs * 4; i++) {
            const u0 = Math.max(0, Math.min(1, pos.getX(i) / wallT + 0.5));
            const v0 = Math.max(0, Math.min(1, pos.getZ(i) / wallD + 0.5));
            uv.setXY(i, ouTop + v0 * suTop, ovTop + (1 - u0) * svTop);
        }

        uv.needsUpdate = true;
    }

    if (state.presetId === 'space-appliance') {
        const cw = state.wings && state.wings.center;
        const sa = (cw && cw.spaceAppliance) || {};
        const type = sa.type || 'washer';
        const dims = (typeof window._spaceApplianceDims === 'function')
            ? window._spaceApplianceDims(type, { inch: sa.inch })
            : { W: state.width || 60, H: state.globalHeight || 85, D: state.depth || 60 };
        const dW = dims.W, dH = dims.H, dD = dims.D;
        if (isBP) {
            createBoard(dW, dH, dD, 0, dH / 2, 0, matBody);
            if (isActiveWing) {
                state.bpData.push({ type: 'width', val: Math.round(dW), x: 0, y: -20, halfW: dW / 2 });
                state.bpData.push({ type: 'height', val: Math.round(dH), x: dW / 2 + 18, y: dH / 2, halfH: dH / 2 });
            }
        } else if (typeof window._buildSpaceApplianceMesh === 'function') {
            const mesh = window._buildSpaceApplianceMesh(type, { inch: sa.inch });
            if (mesh) {
                // Laundry/kitchen templates sit on y=0 with front at +D/2; keep that convention
                _buildGroup.add(mesh);
            } else {
                createBoard(dW, dH, dD, 0, dH / 2, 0, matBody);
            }
            if (isActiveWing) {
                const hitMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.0, depthWrite: false });
                const hitBox = new THREE.Mesh(new THREE.BoxGeometry(dW + 2, dH + 2, dD + 2), hitMat);
                hitBox.position.set(0, dH / 2, 0);
                hitBox.userData = { isSpaceAppliance: true, applianceType: type };
                _buildGroup.add(hitBox);
                deskHitBoxes.push(hitBox);
                state.dimData.push({ isDeskWidth: true, x: 0, y: dH + 14, h: dW });
                state.dimData.push({ isDeskHeight: true, x: dW / 2 + 16, y: dH / 2, h: dH });
            }
        }
        return;
    }

    if (state.presetId === 'floating-shelf') {
        const cw = state.wings && state.wings.center;
        const dWidth = (cw && cw.width) || state.width || 80;
        const dDepth = bodyD;
        const thickCm = (typeof window._fsThicknessCm === 'function')
            ? window._fsThicknessCm(cw)
            : Math.max(1, (cw && cw.globalHeight) || state.globalHeight || 1.7);
        _ppPartId = 'fs_board';
        createBoard(dWidth, thickCm, dDepth, 0, thickCm / 2, 0, matBody);
        _ppPartId = '';
        if (isActiveWing) {
            state.dimData.push({ isDeskWidth: true, x: 0, y: thickCm + 12, h: dWidth });
            if (isBP) {
                state.bpData.push({ type: 'width', val: Math.round(dWidth), x: 0, y: -20, halfW: dWidth / 2 });
                state.bpData.push({ type: 'height', val: Math.round(thickCm * 10) / 10, x: dWidth / 2 + 18, y: thickCm / 2, halfH: thickCm / 2 });
                if (!window._isSpaceBlueprintFrontOnly || !window._isSpaceBlueprintFrontOnly()) {
                    state.bpData.push({ type: 'width', val: Math.round(state.depth), x: 0, y: -45, halfW: state.depth / 2 });
                }
            }
            if (!isBP) {
                const hitMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.0, depthWrite: false });
                const pickH = Math.max(thickCm * 4, 6);
                const hitBox = new THREE.Mesh(new THREE.BoxGeometry(dWidth, pickH, dDepth), hitMat);
                hitBox.position.set(0, thickCm / 2, 0);
                hitBox.userData = { isFloatingShelf: true };
                _buildGroup.add(hitBox);
                deskHitBoxes.push(hitBox);
            }
        }
        return;
    }

    if (state.presetId === 'writing-desk') {
        const wd = (state.wings && state.wings.center && state.wings.center.writingDesk) || state.writingDesk || {};
        const dWidth = state.width;
        const dHeight = wd.height != null ? wd.height : 75;
        const drawerH = wd.drawerHeight != null ? wd.drawerHeight : 12;
        const hasDrawers = wd.hasDrawers !== false;
        const deskT = _deskT(hasDrawers);
        const floating = window._writingDeskOmitLeg(wd) === 'both';
        const legLeftX = -dWidth / 2 + t / 2;
        const legRightX = dWidth / 2 - t / 2;
        const legH = dHeight - deskT;
        const outerEdgeX = legRightX;

        _ppPartId = 'wd_surface';
        createBoard(dWidth, deskT, bodyD, 0, dHeight - deskT / 2, 0, matBody);
        if (!floating) {
            _ppPartId = 'wd_leg_left';
            createBoard(t, legH, bodyD, legLeftX, legH / 2, 0, matBody);
            _ppPartId = 'wd_leg_right';
            createBoard(t, legH, bodyD, legRightX, legH / 2, 0, matBody);
        }
        _ppPartId = '';

        if (hasDrawers) {
            const numDrawers = (wd.drawerCount != null) ? wd.drawerCount : (dWidth <= 80 ? 1 : 2);
            const gap = 0.4;
            const innerLeft = -dWidth / 2 + t;
            const innerRight = dWidth / 2 - t;
            const innerWidth = innerRight - innerLeft;
            const drawerWidth = (innerWidth - gap * (numDrawers + 1)) / numDrawers;
            const drawerBottomY = dHeight - deskT - drawerH;
            const drawerCenterY = drawerBottomY + drawerH / 2;
            if (floating) {
                _ppPartId = 'wd_drawer_side_left';
                createBoard(t, drawerH, bodyD, legLeftX, drawerCenterY, 0, matBody);
                _ppPartId = 'wd_drawer_side_right';
                createBoard(t, drawerH, bodyD, legRightX, drawerCenterY, 0, matBody);
            }
            // No bottom rail under the drawer — the front hangs from the desktop only
            _ppPartId = '';
            for (let i = 0; i < numDrawers; i++) {
                const dx = innerLeft + gap + drawerWidth / 2 + i * (drawerWidth + gap);
                _ppPartId = `wd_drawer_d${i}`;
                const mesh = createBoard(drawerWidth, drawerH, t, dx, drawerCenterY, _deskDrawerFZ, matExternal);
                _ppPartId = '';
                if ((state.frontFaceStyle || 'solid') === 'profile') {
                    _addFramedMelamineProfile(mesh, drawerWidth, drawerH, t, matExternal);
                }
                if (!isBP) _addPanelHandleLocal(mesh, drawerWidth, drawerH, _handleStyle);
                if (!isBP) {
                    const backPanel = new THREE.Mesh(new THREE.BoxGeometry(drawerWidth - 2, 2.5, 0.5), new THREE.MeshStandardMaterial({ color: 0x222222 }));
                    backPanel.position.set(dx, drawerBottomY + drawerH - 1.25, _deskDrawerFZ - t / 2 - 0.25);
                    _buildGroup.add(backPanel);
                }
            }
        }

        if (isActiveWing) {
            state.dimData.push({ isDeskHeight: true, x: outerEdgeX + 20, y: dHeight / 2, h: dHeight });
            state.dimData.push({ isDeskWidth: true, x: 0, y: dHeight + 20, h: dWidth });
            if (isBP) {
                state.bpData.push({ type: 'width', val: Math.round(dWidth), x: 0, y: -20, halfW: dWidth / 2 });
                state.bpData.push({ type: 'height', val: Math.round(dHeight), x: outerEdgeX + 15, y: dHeight / 2, halfH: dHeight / 2 });
                // Depth dim belongs to single-cabinet side elevation — skip in shared-space front BP
                if (!window._isSpaceBlueprintFrontOnly || !window._isSpaceBlueprintFrontOnly()) {
                    state.bpData.push({ type: 'width', val: Math.round(state.depth), x: 0, y: -45, halfW: state.depth / 2 });
                }
            }
            if (!isBP) {
                const bandBottom = Math.max(0, dHeight - deskT - (hasDrawers ? drawerH : 0));
                const bandH = Math.max(4, dHeight - bandBottom);
                const bandCenterY = dHeight - bandH / 2;
                dragHandlesData.desk.push({ type: 'deskHeight', x: outerEdgeX, y: dHeight, writingDesk: true });
                dragHandlesData.desk.push({ type: 'deskWidth', side: 'right', x: outerEdgeX, y: floating ? bandCenterY : (dHeight / 2), writingDesk: true });
                if (hasDrawers) dragHandlesData.desk.push({ type: 'deskDrawer', x: 0, y: dHeight - deskT - drawerH, writingDesk: true });
                const deskHitMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.0, depthWrite: false });
                const addDeskHit = function(pw, ph, pd, px, py) {
                    const hb = new THREE.Mesh(new THREE.BoxGeometry(pw, ph, pd), deskHitMat);
                    hb.position.set(px, py, 0);
                    hb.userData = { isDesk: true };
                    _buildGroup.add(hb);
                    deskHitBoxes.push(hb);
                };
                addDeskHit(dWidth, bandH, bodyD, 0, bandCenterY);
                if (!floating && bandBottom > 0.5) {
                    addDeskHit(t, bandBottom, bodyD, legLeftX, bandBottom / 2);
                    addDeskHit(t, bandBottom, bodyD, legRightX, bandBottom / 2);
                }
            }
        }
        return;
    }

    if (state.presetId === 'corner-unit') {
        if (state.corner && state.corner.side !== 'none') buildCornerUnit();
        return;
    }

    if (state.desk.side !== 'none') {
        const dSide = state.desk.side;
        const dWidth = state.desk.width;
        const dHeight = state.desk.height;
        const drawerH = state.desk.drawerHeight;
        let startX = (dSide === 'left') ? (-state.width/2) : (state.width/2);
        let dir = (dSide === 'left') ? -1 : 1;
        const surfaceCenterX = startX + dir * (dWidth / 2);
        const sideDeskFloating = !!state.desk.floating;
        _ppPartId = 'side_desk_surface';
        createBoard(dWidth, deskT, _sideDeskD, surfaceCenterX, dHeight - deskT/2, _sideDeskZ, matDesk);
        const legX = startX + dir * (dWidth - t/2);
        if (!sideDeskFloating) {
            _ppPartId = 'side_desk_leg';
            createBoard(t, dHeight - deskT, _sideDeskD, legX, (dHeight - deskT)/2, _sideDeskZ, matDesk);
        }
        _ppPartId = '';
        if (state.desk.hasDrawers && !state.desk.mergeDrawers) {
            const numDrawers = (state.desk.drawerCount != null) ? state.desk.drawerCount : (dWidth <= 80 ? 1 : 2);
            const gap = 0.4;
            const innerWidth = sideDeskFloating ? (dWidth - 2 * t) : (dWidth - t);
            const drawerWidth = (innerWidth - gap*(numDrawers+1)) / numDrawers;
            const drawerBottomY = dHeight - deskT - drawerH;
            const drawerCenterY = drawerBottomY + drawerH/2;
            if (sideDeskFloating) {
                const innerCheekX = startX + dir * (t / 2);
                _ppPartId = 'side_desk_drawer_side_outer';
                createBoard(t, drawerH, _sideDeskD, legX, drawerCenterY, _sideDeskZ, matDesk);
                _ppPartId = 'side_desk_drawer_side_inner';
                createBoard(t, drawerH, _sideDeskD, innerCheekX, drawerCenterY, _sideDeskZ, matDesk);
                _ppPartId = '';
            }
            // No bottom rail under drawers — fronts hang from the desk surface frame only
            const drawerOrigin = (dSide === 'left')
                ? (startX - dWidth + t)
                : (startX + (sideDeskFloating ? t : 0));
            for(let i=0; i<numDrawers; i++) {
                let dx = drawerOrigin + gap + drawerWidth/2 + i * (drawerWidth + gap);
                _ppPartId = `desk_drawer_d${i}`;
                let mesh = createBoard(drawerWidth, drawerH, t, dx, drawerCenterY, _sideDeskDrawerFZ, matExternal);
                _ppPartId = '';
                if ((state.frontFaceStyle || 'solid') === 'profile') {
                    _addFramedMelamineProfile(mesh, drawerWidth, drawerH, t, matExternal);
                }
                if (!isBP) _addPanelHandleLocal(mesh, drawerWidth, drawerH, _handleStyle);
                if (!isBP) {
                    const backPanel = new THREE.Mesh(new THREE.BoxGeometry(drawerWidth - 2, 2.5, 0.5), new THREE.MeshStandardMaterial({ color: 0x222222 }));
                    backPanel.position.set(dx, drawerBottomY + drawerH - 1.25, _sideDeskDrawerFZ - t/2 - 0.25);
                    _buildGroup.add(backPanel);
                }
            }
        }
        if (_isActiveWingBuild || isBP) {
            state.dimData.push({ isDeskHeight: true, x: legX + (dSide==='left'? -20 : 20), y: dHeight/2, h: dHeight });
            state.dimData.push({ isDeskWidth: true, x: surfaceCenterX, y: dHeight + 20, h: dWidth });
            if (isBP) {
                // Add desk dimensions to blueprint overlay
                state.bpData.push({ type: 'width', val: Math.round(dWidth), x: surfaceCenterX, y: -20, halfW: dWidth / 2 });
                state.bpData.push({ type: 'height', val: Math.round(dHeight), x: legX + (dSide === 'left' ? -15 : 15), y: dHeight / 2, halfH: dHeight / 2 });
            }
            if(!isBP) dragHandlesData.desk.push({ type: 'deskHeight', x: legX, y: dHeight });
            if(!isBP) dragHandlesData.desk.push({ type: 'deskWidth', side: dSide, x: legX, y: dHeight/2 });
            if(!isBP && state.desk.hasDrawers && !state.desk.mergeDrawers) dragHandlesData.desk.push({ type: 'deskDrawer', x: surfaceCenterX, y: dHeight - deskT - drawerH });
            // Invisible hitbox covering the full desk area for hover detection
            if (!isBP) {
                const deskHitMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.0, depthWrite: false });
                const deskHitBox = new THREE.Mesh(new THREE.BoxGeometry(dWidth, dHeight, bodyD), deskHitMat);
                deskHitBox.position.set(surfaceCenterX, dHeight / 2, 0);
                deskHitBox.userData = { isDesk: true };
                _buildGroup.add(deskHitBox);
                deskHitBoxes.push(deskHitBox);
            }
        }
    }

    let _deskMergeBandInfo = null;
    if (_isActiveWingBuild) window._sideOpenAmbiguousCols = {};
    let leftWallHoles = [];
    let rightWallHoles = [];
    let internalHoles = Array(state.columns.length).fill().map(() => []); 
    let columnBlocks = [];

    for (let c = 0; c < state.columns.length; c++) {
        const col = state.columns[c];
        const _fo = col.floorOffset || 0;
        let startShelvesY = _fo > 0 ? _fo + t : state.plinthHeight + t;
        if (col.type === 'desk') startShelvesY = col.deskHeight + col.deskClearance + _deskT(!!col.hasDrawers);
        let dividers = [];
        col.shelvesY.forEach((y, idx) => {
            const st = (typeof window._shelfThicknessCmAt === 'function')
                ? window._shelfThicknessCmAt(col, idx, t)
                : (window._shelfThicknessCm ? window._shelfThicknessCm(t) : t);
            dividers.push({ y: y, type: 'shelf', thick: st, idx: idx });
        });
        if (col.splitY && col.splitY > startShelvesY) dividers.push({ y: col.splitY, type: 'split', thick: 2*t, idx: -1 });
        dividers.sort((a, b) => a.y - b.y);
        
        let blocks = [];
        let currentBlock = null;
        for (let r = 0; r <= dividers.length; r++) {
            const type = col.compartments[r] ? col.compartments[r].type : 'empty';
            if (type === 'open_cell' || type === 'side_open_cell') {
                if (!currentBlock || currentBlock.type !== type) {
                    if (currentBlock) blocks.push(currentBlock);
                    currentBlock = { type: type, startR: r, endR: r };
                } else {
                    currentBlock.endR = r;
                }
            } else {
                if (currentBlock) { blocks.push(currentBlock); currentBlock = null; }
            }
        }
        if (currentBlock) blocks.push(currentBlock);

        blocks.forEach(block => {
            block.bottomY = (block.startR === 0) ? startShelvesY : dividers[block.startR - 1].y + dividers[block.startR - 1].thick/2;
            block.topY = (block.endR === dividers.length) ? col.height - t : dividers[block.endR].y - dividers[block.endR].thick/2;
            block.h = block.topY - block.bottomY;
            block.centerY = block.bottomY + block.h / 2;
            
            if (block.type === 'side_open_cell') {
                // A side is "open" if:
                //   1. It's the outer wall (c===0 or c===last), OR
                //   2. The neighboring column's height is at or below the block bottom (short column), OR
                //   3. The neighboring column is a floating/hanging unit whose floorOffset is ABOVE
                //      the block's bottom — meaning there is no wall panel at that height.
                const leftNeighbor  = state.columns[c-1];
                const rightNeighbor = state.columns[c+1];
                let opensLeft = c === 0
                    || (leftNeighbor && leftNeighbor.height <= block.bottomY + 0.5)
                    || (leftNeighbor && (leftNeighbor.floorOffset || 0) > block.bottomY + 0.5);
                let opensRight = c === state.columns.length - 1
                    || (rightNeighbor && rightNeighbor.height <= block.bottomY + 0.5)
                    || (rightNeighbor && (rightNeighbor.floorOffset || 0) > block.bottomY + 0.5);
                
                block.openDir = _pickSideOpenDir(c, opensLeft, opensRight);

                if (block.openDir === 'left') {
                    if (c === 0) leftWallHoles.push({ bottom: block.bottomY, top: block.topY });
                    else internalHoles[c-1].push({ bottom: block.bottomY, top: block.topY });
                } else if (block.openDir === 'right') {
                    if (c === state.columns.length - 1) rightWallHoles.push({ bottom: block.bottomY, top: block.topY });
                    else internalHoles[c].push({ bottom: block.bottomY, top: block.topY });
                }
            }
        });

        // Partition sub-zones with side_open_cell: punch carcass wall on the exposed outer sub-cell
        for (let r = 0; r <= dividers.length; r++) {
            const compData = col.compartments[r];
            if (!compData || !compData.partition || !Array.isArray(compData.subCells) || !compData.subCells.length) continue;
            const bottomY = (r === 0) ? startShelvesY : dividers[r - 1].y + dividers[r - 1].thick / 2;
            const topY = (r === dividers.length) ? col.height - t : dividers[r].y - dividers[r].thick / 2;
            if (topY - bottomY <= 0) continue;
            const nSubs = compData.subCells.length;
            const leftNeighbor = state.columns[c - 1];
            const rightNeighbor = state.columns[c + 1];
            const _zoneIsSideOpen = (si, z) => {
                const zoneKey = `${si}:${z}`;
                const grp = (compData.zoneDoorGroups || []).find(g => g.keys && g.keys.includes(zoneKey));
                if (grp) return grp.type === 'side_open_cell';
                const sub = compData.subCells[si];
                if (!sub) return false;
                if (Array.isArray(sub.zonesType) && z < sub.zonesType.length && sub.zonesType[z] != null && sub.zonesType[z] !== '') {
                    return sub.zonesType[z] === 'side_open_cell';
                }
                return sub.type === 'side_open_cell';
            };
            for (let si = 0; si < nSubs; si++) {
                const sub = compData.subCells[si];
                if (!sub) continue;
                const numShelves = sub.shelves || 0;
                let subShelvesY = [];
                if (Array.isArray(sub.shelvesY) && sub.shelvesY.length === numShelves) {
                    subShelvesY = sub.shelvesY;
                } else if (numShelves > 0) {
                    const zoneH = (topY - bottomY) / (numShelves + 1);
                    for (let s = 1; s <= numShelves; s++) subShelvesY.push(bottomY + zoneH * s);
                }
                const zoneBounds = [bottomY, ...subShelvesY, topY];
                for (let z = 0; z < zoneBounds.length - 1; z++) {
                    if (!_zoneIsSideOpen(si, z)) continue;
                    const zBot = zoneBounds[z];
                    const zTop = zoneBounds[z + 1];
                    const opensLeft = c === 0
                        || (leftNeighbor && leftNeighbor.height <= zBot + 0.5)
                        || (leftNeighbor && (leftNeighbor.floorOffset || 0) > zBot + 0.5);
                    const opensRight = c === state.columns.length - 1
                        || (rightNeighbor && rightNeighbor.height <= zBot + 0.5)
                        || (rightNeighbor && (rightNeighbor.floorOffset || 0) > zBot + 0.5);
                    const openDir = _pickSideOpenDir(c, opensLeft, opensRight);
                    if (openDir === 'left' && si === 0) {
                        if (c === 0) leftWallHoles.push({ bottom: zBot, top: zTop });
                        else internalHoles[c - 1].push({ bottom: zBot, top: zTop });
                    } else if (openDir === 'right' && si === nSubs - 1) {
                        if (c === state.columns.length - 1) rightWallHoles.push({ bottom: zBot, top: zTop });
                        else internalHoles[c].push({ bottom: zBot, top: zTop });
                    }
                }
            }
        }
        
        columnBlocks.push(blocks);
    }
    if (_isActiveWingBuild && typeof window._refreshSideOpenDirRow === 'function') window._refreshSideOpenDirRow();

    // Adjacent כוורת columns at the same height → one continuous open frame
    // (skip shared side walls + punch carcass divider in that Y band).
    const _OC_Y_EPS = 0.5;
    const _isOpenLikeBlk = (tp) => tp === 'open_cell' || tp === 'side_open_cell';
    for (let c = 0; c < columnBlocks.length - 1; c++) {
        (columnBlocks[c] || []).forEach(leftB => {
            if (!_isOpenLikeBlk(leftB.type)) return;
            (columnBlocks[c + 1] || []).forEach(rightB => {
                if (rightB.type !== leftB.type) return;
                if (Math.abs(leftB.bottomY - rightB.bottomY) > _OC_Y_EPS) return;
                if (Math.abs(leftB.topY - rightB.topY) > _OC_Y_EPS) return;
                if (typeof window._honeycombBlockNoMergeRight === 'function' &&
                    window._honeycombBlockNoMergeRight(state.columns[c], leftB.startR, leftB.endR)) return;
                leftB.mergeRight = true;
                rightB.mergeLeft = true;
                const holeBot = Math.max(leftB.bottomY, rightB.bottomY);
                const holeTop = Math.min(leftB.topY, rightB.topY);
                if (holeTop - holeBot > 0.5) {
                    internalHoles[c].push({ bottom: holeBot, top: holeTop });
                }
            });
        });
    }

    // Shared part-paint ID per honeycomb unit (merged columns keep one color).
    for (let c = 0; c < columnBlocks.length; c++) {
        (columnBlocks[c] || []).forEach(b => {
            if (!b || !_isOpenLikeBlk(b.type) || b.mergeLeft) return;
            const paintId = `opencell_c${c}_b${b.startR}`;
            b.paintId = paintId;
            let endC = c;
            let walk = b;
            while (walk.mergeRight && endC < columnBlocks.length - 1) {
                const nextBlk = (columnBlocks[endC + 1] || []).find(nb =>
                    nb.type === b.type && nb.mergeLeft &&
                    Math.abs(nb.bottomY - b.bottomY) < _OC_Y_EPS &&
                    Math.abs(nb.topY - b.topY) < _OC_Y_EPS
                );
                if (!nextBlk) break;
                nextBlk.paintId = paintId;
                endC++;
                walk = nextBlk;
            }
        });
    }

    // When desk drawers are merged: cut a hole in the outer cabinet wall at the band
    // so there is no double partition between wardrobe drawer and desk drawer.
    if (state.desk && state.desk.mergeDrawers && state.desk.side !== 'none' && state.desk.hasDrawers) {
        const _mergeBandTop = state.desk.height;
        const _mergeBandBot = state.desk.height - deskT - (state.desk.drawerHeight || 12);
        const _mergeHole = {
            bottom: _mergeBandBot - t * 0.5,
            top: _mergeBandTop + t * 0.25
        };
        if (state.desk.side === 'left') leftWallHoles.push(_mergeHole);
        else rightWallHoles.push(_mergeHole);
    }

    // 3D overlay: connect/merge icon at desk ↔ wardrobe junction
    if (_isActiveWingBuild && !isBP && state.desk && state.desk.side !== 'none' && state.desk.hasDrawers) {
        const _bTop = state.desk.height;
        const _bBot = state.desk.height - deskT - (state.desk.drawerHeight || 12);
        const _jx = (state.desk.side === 'left') ? (-state.width / 2) : (state.width / 2);
        state.dimData.push({
            isDeskDrawerMergeBtn: true,
            merged: !!state.desk.mergeDrawers,
            x: _jx,
            y: (_bTop + _bBot) / 2
        });
    }

    let currentX = -state.width/2 + t + _ox;
    let compCounter = 1;
    // True when rendering an upper unit wing (noPlinth is forced on all columns, and a bottom board is needed)
    const _isUpperUnitBuild = !!(state.activeWing && state.activeWing.startsWith('upperUnit_'));
    // Capture columns array once so all index lookups use the same reference
    const _cols = state.columns;

    for (let c = 0; c < _cols.length; c++) {
        const col = _cols[c];
        const _colBack = _colBackInfo(col);
        const colBackT = _colBack.isStretcher ? t : _colBack.thick;
        const colCenterX = currentX + col.width/2;
        const isDesk = col.type === 'desk';
        // Kitchen filler / open appliance niche: no sides, floor, roof or back of its own
        const _kitNoCarcass = !!(window._kitColIsCarcassless && window._kitColIsCarcassless(col));
        const _kitNextNoCarcass = !!(window._kitColIsCarcassless && window._kitColIsCarcassless(_cols[c + 1]));
        const isLeftmost = (c === 0);
        const isRightmost = (c === _cols.length - 1);
        const doorGap = 0.3; 
        
        let overlayLeftX = isInset ? (currentX + doorGap/2) : (isLeftmost ? (currentX - t + doorGap/2) : (currentX - t/2 + doorGap/2));
        let overlayRightX = isInset ? (currentX + col.width - doorGap/2) : (isRightmost ? (currentX + col.width + t - doorGap/2) : (currentX + col.width + t/2 - doorGap/2));
        // Kitchen separate carcass: each unit owns both side walls → doors cover full unit face
        if (!isInset && state.presetId === 'kitchen') {
            overlayLeftX = currentX - t + doorGap / 2;
            overlayRightX = currentX + col.width + t - doorGap / 2;
        }
        const overlayW = overlayRightX - overlayLeftX;
        const overlayCenterX = (overlayLeftX + overlayRightX) / 2;
        
        const fo = col.floorOffset || 0;
        const _hasRobotVacCol = typeof window._colHasRobotVac === 'function' && window._colHasRobotVac(col);
        // openGap / filler: no floor, roof, sides or back — a lone bottom board looked like a collapsed upper
        if (!isDesk && !_kitNoCarcass) {
            if (fo > 0 && !_hasRobotVacCol) {
                // יחידה תלויה: דופן תחתונה בגובה floorOffset
                // (skipped when robot-vac needs an open path from the floor up into the cell)
                _ppPartId = `plinth_c${c}`;
                const floorMesh = createBoard(col.width, t, bodyD, colCenterX, fo + t/2, 0);
                _ppPartId = '';
                _applyHorizBoardUV(floorMesh, currentX, col.width, bodyD, state.width);
            } else if (col.noPlinth && !_isSlidingWardrobe && !isRegalim && !isKitchenBase && (_isUpperUnitBuild || col.spaceBottomPanel) && !_hasRobotVacCol) {
                // יחידה עליונה / ארון מורם במרחב: דופן תחתונה בעובי לוח (בלי צוקל)
                _ppPartId = `plinth_c${c}`;
                const plinthTopMesh = createBoard(col.width, t, bodyD, colCenterX, t/2, 0);
                _ppPartId = '';
                _applyHorizBoardUV(plinthTopMesh, currentX, col.width, bodyD, state.width);
            } else if (!col.noPlinth && !_isSlidingWardrobe && !isRegalim && !isKitchenBase) {
                // For sliding wardrobes: full-width bottom board is added by buildSlidingDoorCabinet — skip per-column plinth
                // For regalim / kitchen: plate + external plinth already drawn — skip צוקל here
                // Front plinth strip only (matches CNC cut) + floor board on top
                _ppPartId = `plinth_external_c${c}`;
                createBoard(col.width, state.plinthHeight, t, colCenterX, state.plinthHeight / 2, bodyD / 2 - t / 2, _plinthPaintMat || matBody);
                _ppPartId = `plinth_c${c}`;
                const plinthTopMesh = createBoard(col.width, t, bodyD, colCenterX, state.plinthHeight + t/2, 0);
                _ppPartId = '';
                _applyHorizBoardUV(plinthTopMesh, currentX, col.width, bodyD, state.width);
            } else if (!col.noPlinth && !_isSlidingWardrobe && isRegalim) {
                // רגלי ניקל: הפלטה כבר צוירה כלוח רוחב מלא — עבור ארון אמבטיה הפלטה היא הדופן התחתונה היחידה.
                // עבור ארונות אחרים עם רגלי ניקל: מצייר לוח מדף עליון נוסף מעל הפלטה.
                const _isBathroomRegalim = (state.presetId === 'bathroom');
                if (!_isBathroomRegalim) {
                    _ppPartId = `plinth_c${c}`;
                    const plinthTopMesh = createBoard(col.width, t, bodyD, colCenterX, state.plinthHeight + t/2, 0);
                    _ppPartId = '';
                    _applyHorizBoardUV(plinthTopMesh, currentX, col.width, bodyD, state.width);
                }
            } else if (!col.noPlinth && !_isSlidingWardrobe && isKitchenBase) {
                // Kitchen: full-width floor plate + external plinth already drawn — no per-column solid צוקל
            }
            // ידית גרירה לתחתית — נשמרת תמיד (לא רק כשמרחפים)
            // Kitchen return arms need pick hitboxes even when another wing is active
            const _kitPickAlwaysPlinth = state.presetId === 'kitchen' && !_isUpperUnitBuild;
            if (!isBP && (_isActiveWingBuild || _kitPickAlwaysPlinth)) {
                // Upper / no-plinth units sit on y=0 — never use plinthHeight (often 0 on kitchen UU,
                // which used to drop dataset.y3d and park the handle on the roof).
                const handleY = fo > 0
                    ? fo
                    : ((col.noPlinth || _isUpperUnitBuild) ? 0 : (state.plinthHeight || 0));
                if (_isActiveWingBuild) {
                    // Floor offset handle: shifted left so it doesn't overlap the select-all button
                    dragHandlesData.floors.push({ colIndex: c, x: colCenterX - 5, y: handleY, fo: fo });
                    // Select-all-column button: shifted right so it sits next to the floor handle
                    dragHandlesData.selectAll.push({ colIndex: c, x: colCenterX + 5, y: state.plinthHeight / 2 });
                }

                // Extra hitboxes: plinth zone (bottom) + above-roof zone (top) for easier hover detection
                // noHighlight=true: these are invisible trigger zones — never show selection highlight
                const hitMatExtra = new THREE.MeshBasicMaterial({ color: 0x3498db, transparent: true, opacity: 0.0, depthWrite: false });
                const _hitWingIdP = (_buildGroup && _buildGroup.userData && _buildGroup.userData.wingId) || _ppWingId || 'center';
                // Plinth / floor-offset zone: from y=0 to plinthHeight (or fo)
                const plinthHitH = Math.max(state.plinthHeight, fo > 0 ? fo : state.plinthHeight) + 2;
                const plinthHitBox = new THREE.Mesh(new THREE.BoxGeometry(col.width, plinthHitH, bodyD), hitMatExtra.clone());
                plinthHitBox.position.set(colCenterX, plinthHitH / 2, -1);
                plinthHitBox.userData = { colIndex: c, rowIndex: -1, noHighlight: true, wingId: _hitWingIdP };
                _buildGroup.add(plinthHitBox); hitBoxes.push(plinthHitBox);
                // Above-roof zone: 15cm above col.height
                const roofExtH = 15;
                const roofHitBox = new THREE.Mesh(new THREE.BoxGeometry(col.width, roofExtH, bodyD), hitMatExtra.clone());
                roofHitBox.position.set(colCenterX, col.height + roofExtH / 2, -1);
                roofHitBox.userData = { colIndex: c, rowIndex: -1, noHighlight: true, wingId: _hitWingIdP };
                _buildGroup.add(roofHitBox); hitBoxes.push(roofHitBox);
            }
        }
        
        if (c === 0 && !_kitNoCarcass) {
            // קיר שמאלי קיצוני — מתחיל מ-floorOffset של העמודה
            // For sliding wardrobes: outer side walls extend to floor (y=0), like the aluminum plinth
            // For regalim: walls start from plinthHeight (top of plate)
            let wallBottomY = fo;
            if ((isRegalim || isKitchenBase) && fo === 0) wallBottomY = state.plinthHeight;
            // For desk columns: plinth area is open — wall starts above plinth zone
            if (isDesk && fo === 0) wallBottomY = state.plinthHeight;
            const wallTopY = col.height;
            const wallTotalH = wallTopY - wallBottomY;
            let sortedHoles = leftWallHoles.sort((a,b) => a.bottom - b.bottom);
            let currentY = wallBottomY;
            _ppPartId = 'wall_left';
            for(let hole of sortedHoles) {
                if (hole.bottom - currentY > 0.01) {
                    const segH = hole.bottom - currentY;
                    const wm = createBoard(t, segH, bodyD, -state.width/2 + t/2 + _ox, currentY + segH/2, 0);
                    _applyVertWallUV(wm, currentY - wallBottomY, segH, wallTotalH, bodyD, t);
                }
                currentY = Math.max(currentY, hole.top);
            }
            if (wallTopY - currentY > 0.01) {
                const segH = wallTopY - currentY;
                const wm = createBoard(t, segH, bodyD, -state.width/2 + t/2 + _ox, currentY + segH/2, 0);
                _applyVertWallUV(wm, currentY - wallBottomY, segH, wallTotalH, bodyD, t);
            }
            _ppPartId = '';
        }
        
        const nextCol = _cols[c+1];
        const isDeskAdj = isDesk || (nextCol && nextCol.type === 'desk');
        const rightH = Math.max(col.height, nextCol ? nextCol.height : 0);
        const wallX = currentX + col.width + t/2;

        if (c === _cols.length - 1 && _kitNoCarcass) {
            // Carcass-less last kitchen column: no outer right wall
        } else if (c === _cols.length - 1) {
            // קיר ימני קיצוני — מתחיל מ-floorOffset של העמודה
            // For sliding wardrobes: outer side walls extend to floor (y=0), like the aluminum plinth
            // For regalim / kitchen: walls start from plinthHeight (top of plate / above feet)
            let wallBottomY = fo;
            if ((isRegalim || isKitchenBase) && fo === 0) wallBottomY = state.plinthHeight;
            // For desk columns: plinth area is open — wall starts above plinth zone
            if (isDesk && fo === 0) wallBottomY = state.plinthHeight;
            const wallTopY = rightH;
            const wallTotalH = wallTopY - wallBottomY;
            let sortedHoles = rightWallHoles.sort((a,b) => a.bottom - b.bottom);
            let currentY = wallBottomY;
            _ppPartId = 'wall_right';
            for(let hole of sortedHoles) {
                if (hole.bottom - currentY > 0.01) {
                    const segH = hole.bottom - currentY;
                    const wm = createBoard(t, segH, bodyD, wallX, currentY + segH/2, 0);
                    _applyVertWallUV(wm, currentY - wallBottomY, segH, wallTotalH, bodyD, t);
                }
                currentY = Math.max(currentY, hole.top);
            }
            if (wallTopY - currentY > 0.01) {
                const segH = wallTopY - currentY;
                const wm = createBoard(t, segH, bodyD, wallX, currentY + segH/2, 0);
                _applyVertWallUV(wm, currentY - wallBottomY, segH, wallTotalH, bodyD, t);
            }
            _ppPartId = '';
        } else {
            // מחיצות פנימיות — מתחילות מלמטה, אלא אם שתי העמודות משני הצדדים מרחפות
            // (floorOffset > 0). אם רק עמודה אחת מרחפת, המחיצה מתחילה מ-0 כדי לא
            // לחתוך את הדופן של העמודה הסמוכה שאינה מרחפת.
            const nextFO = nextCol ? (nextCol.floorOffset || 0) : 0;
            let wallBottomY = (fo > 0 && nextFO > 0) ? Math.min(fo, nextFO) : 0;
            // For sliding wardrobes: bottom board top is at y=plinthH, so partitions start at y=plinthH
            if (_isSlidingWardrobe) wallBottomY = Math.max(wallBottomY, state.plinthHeight);
            // For regalim / kitchen: internal partitions start from plinthHeight (top of plate / above feet)
            if ((isRegalim || isKitchenBase) && wallBottomY === 0) wallBottomY = state.plinthHeight;
            // For desk columns: plinth area is open — partition starts above plinth zone
            if ((isDesk || (nextCol && nextCol.type === 'desk')) && wallBottomY === 0) wallBottomY = state.plinthHeight;
            const wallTopY = rightH;
            const wallTotalH = wallTopY - wallBottomY;
            // For sliding wardrobes: internal partitions are set back 6cm from front face
            const _partD = _slidingPartD;
            const _partZ = _slidingPartZ;
            // Kitchen: separate carcasses — two unit-side boards with a 2t gap between columns
            const _kitDouble = (state.presetId === 'kitchen');
            
            let sortedHoles = internalHoles[c].sort((a,b) => a.bottom - b.bottom);
            const _drawKitWallSegs = (xPos, partId, wallT, topYOverride) => {
                const wt = (wallT != null) ? wallT : t;
                const segTopY = (topYOverride != null) ? topYOverride : wallTopY;
                const segTotalH = segTopY - wallBottomY;
                let currentY = wallBottomY;
                _ppPartId = partId;
                for (let hole of sortedHoles) {
                    if (hole.bottom >= segTopY) break;
                    if (hole.bottom - currentY > 0.01) {
                        const segH = hole.bottom - currentY;
                        const wm = createBoard(wt, segH, _partD, xPos, currentY + segH / 2, _partZ);
                        _applyVertWallUV(wm, currentY - wallBottomY, segH, segTotalH, _partD, wt);
                    }
                    currentY = Math.max(currentY, hole.top);
                }
                if (segTopY - currentY > 0.01) {
                    const segH = segTopY - currentY;
                    const wm = createBoard(wt, segH, _partD, xPos, currentY + segH / 2, _partZ);
                    _applyVertWallUV(wm, currentY - wallBottomY, segH, segTotalH, _partD, wt);
                }
                _ppPartId = '';
            };
            if (_kitDouble) {
                // Two real unit sides (matches CNC cut), each as tall as its own unit, with a dark seam between them
                const _kitATop = col.height;
                const _kitBTop = nextCol ? nextCol.height : col.height;
                if (!_kitNoCarcass) _drawKitWallSegs(wallX, `divider_c${c}_a`, t, _kitATop);
                if (!_kitNextNoCarcass) _drawKitWallSegs(wallX + t, `divider_c${c}_b`, t, _kitBTop);
                const _seamH = Math.min(_kitATop, _kitBTop) - wallBottomY;
                if (_seamH > 0.5 && !_kitNoCarcass && !_kitNextNoCarcass) {
                    const _seamGeo = new THREE.BoxGeometry(0.14, _seamH, Math.max(0.5, (_partD || bodyD) * 0.98));
                    const _seamMat = new THREE.MeshBasicMaterial({ color: 0x1e293b });
                    const _seam = new THREE.Mesh(_seamGeo, _seamMat);
                    _seam.position.set(wallX + t / 2, wallBottomY + _seamH / 2, _partZ || 0);
                    _seam.castShadow = false;
                    _seam.receiveShadow = false;
                    _seam.userData.skipPartPaint = true;
                    _buildGroup.add(_seam);
                }
            } else {
                _drawKitWallSegs(wallX, `divider_c${c}`);
            }
        }

        if (c < _cols.length - 1 && !isBP && _isActiveWingBuild) {
            const _kitDoubleH = (state.presetId === 'kitchen');
            dragHandlesData.horizontal.push(_kitDoubleH ? (wallX + t / 2) : wallX);
        }

        if (col.sinkPanel && !isBP) {
            // ---- כיור אינטגרלי ----
            // בדיקה: האם עמודה זו היא חלק מקבוצת כיורים רצופה?
            // אם כן, רק העמודה הראשונה בקבוצה מצייר את המשטח המאוחד + הכיור.
            // שאר העמודות בקבוצה מדלגות על ציור הכיור (אבל עדיין מוסיפות drag handle).

            // מצא את תחילת הקבוצה (העמודה הראשונה ברצף sinkPanel עם אותו גובה)
            let sinkGroupStart = c;
            while (
                sinkGroupStart > 0 &&
                _cols[sinkGroupStart - 1].sinkPanel &&
                Math.abs(_cols[sinkGroupStart - 1].height - col.height) < 0.1
            ) {
                sinkGroupStart--;
            }

            // מצא את סוף הקבוצה
            let sinkGroupEnd = c;
            while (
                sinkGroupEnd < _cols.length - 1 &&
                _cols[sinkGroupEnd + 1].sinkPanel &&
                Math.abs(_cols[sinkGroupEnd + 1].height - col.height) < 0.1
            ) {
                sinkGroupEnd++;
            }

            if (_isActiveWingBuild) dragHandlesData.roofs.push({ colIndex: c, x: colCenterX, y: col.height });

            // רק העמודה הראשונה בקבוצה מצייר את המשטח המאוחד
            if (c !== sinkGroupStart) {
                // עמודה שאינה ראשונה בקבוצה — דלג על ציור הכיור
            } else {
                // חשב את הרוחב הכולל של הקבוצה ואת מרכז המשטח המאוחד
                let groupTotalWidth = 0;
                let groupLeftX = currentX; // X שמאלי של העמודה הראשונה בקבוצה
                for (let gi = sinkGroupStart; gi <= sinkGroupEnd; gi++) {
                    groupTotalWidth += _cols[gi].width;
                    if (gi < sinkGroupEnd) groupTotalWidth += t; // מחיצה בין עמודות
                }
                const groupCenterX = groupLeftX + groupTotalWidth / 2;

                const SINK_T       = 2.0;
                const SINK_BASIN_H = 12;
                const BASIN_W      = groupTotalWidth >= 100 ? 50 : 40;
                const FRONT_GAP    = 8;
                const BACK_GAP     = 12;
                const BEVEL_R      = 0.6;
                const BEVEL_SEG    = 4;
                const sinkWhiteMat = new THREE.MeshStandardMaterial({ color: 0xfafafa, roughness: 0.2, metalness: 0.05 });

                const basinD = Math.max(10, bodyD - FRONT_GAP - BACK_GAP);
                const basinFrontZ  = bodyD/2 - FRONT_GAP;
                const basinBackZ   = basinFrontZ - basinD;
                const basinCenterZ = (basinFrontZ + basinBackZ) / 2;

                const counterTopY = col.height - t + SINK_T;

                // ── משטח מסגרת אחיד עם חור — רוחב = רוחב כל הקבוצה ──
                const OVERHANG_SIDE  = 2;
                const OVERHANG_FRONT = 2;
                const hw = groupTotalWidth / 2 + OVERHANG_SIDE;
                const hdFront = bodyD / 2 + OVERHANG_FRONT;
                const hdBack  = bodyD / 2;
                const r = BEVEL_R;
                const ctrShape = new THREE.Shape();
                ctrShape.moveTo(-hw + r,  hdBack);
                ctrShape.lineTo( hw - r,  hdBack);
                ctrShape.quadraticCurveTo( hw,  hdBack,  hw,  hdBack - r);
                ctrShape.lineTo( hw, -hdFront + r);
                ctrShape.quadraticCurveTo( hw, -hdFront,  hw - r, -hdFront);
                ctrShape.lineTo(-hw + r, -hdFront);
                ctrShape.quadraticCurveTo(-hw, -hdFront, -hw, -hdFront + r);
                ctrShape.lineTo(-hw,  hdBack - r);
                ctrShape.quadraticCurveTo(-hw,  hdBack, -hw + r,  hdBack);

                // חור הכיור — ממורכז באמצע המשטח המאוחד
                const holePath = new THREE.Path();
                const hx  = BASIN_W / 2;
                const hzF = -basinFrontZ;
                const hzB = -basinBackZ;
                const hr  = 0.8;
                holePath.moveTo(-hx + hr, hzF);
                holePath.lineTo( hx - hr, hzF);
                holePath.quadraticCurveTo( hx, hzF,  hx, hzF + hr);
                holePath.lineTo( hx, hzB - hr);
                holePath.quadraticCurveTo( hx, hzB,  hx - hr, hzB);
                holePath.lineTo(-hx + hr, hzB);
                holePath.quadraticCurveTo(-hx, hzB, -hx, hzB - hr);
                holePath.lineTo(-hx, hzF + hr);
                holePath.quadraticCurveTo(-hx, hzF, -hx + hr, hzF);
                ctrShape.holes.push(holePath);

                const ctrGeo = new THREE.ExtrudeGeometry(ctrShape, {
                    depth: SINK_T,
                    bevelEnabled: true,
                    bevelThickness: BEVEL_R,
                    bevelSize: BEVEL_R,
                    bevelSegments: BEVEL_SEG
                });
                const ctrMesh = new THREE.Mesh(ctrGeo, sinkWhiteMat);
                ctrMesh.rotation.x = -Math.PI / 2;
                // ממוקם במרכז הקבוצה
                ctrMesh.position.set(groupCenterX, counterTopY - SINK_T - BEVEL_R, 0);
                ctrMesh.castShadow = false;
                ctrMesh.receiveShadow = true;
                _buildGroup.add(ctrMesh);

                // ── אגן הכיור — ממורכז באמצע המשטח המאוחד ──
                const basinTopY    = col.height - t;
                const basinBottomY = basinTopY - SINK_BASIN_H;
                const basinCenterY = (basinTopY + basinBottomY) / 2;
                const archH        = SINK_BASIN_H * 0.55;

                // דופן שמאל
                const wL = new THREE.Mesh(new THREE.BoxGeometry(SINK_T, SINK_BASIN_H, basinD), sinkWhiteMat);
                wL.position.set(groupCenterX - BASIN_W/2 - SINK_T/2, basinCenterY, basinCenterZ);
                wL.castShadow = false; _buildGroup.add(wL);

                // דופן ימין
                const wR = new THREE.Mesh(new THREE.BoxGeometry(SINK_T, SINK_BASIN_H, basinD), sinkWhiteMat);
                wR.position.set(groupCenterX + BASIN_W/2 + SINK_T/2, basinCenterY, basinCenterZ);
                wR.castShadow = false; _buildGroup.add(wR);

                // דופן קדמית
                const wF = new THREE.Mesh(new THREE.BoxGeometry(BASIN_W + SINK_T * 2, SINK_BASIN_H, SINK_T), sinkWhiteMat);
                wF.position.set(groupCenterX, basinCenterY, basinFrontZ + SINK_T/2);
                wF.castShadow = false; _buildGroup.add(wF);

                // דופן אחורית
                const wB = new THREE.Mesh(new THREE.BoxGeometry(BASIN_W + SINK_T * 2, SINK_BASIN_H, SINK_T), sinkWhiteMat);
                wB.position.set(groupCenterX, basinCenterY, basinBackZ - SINK_T/2);
                wB.castShadow = false; _buildGroup.add(wB);

                // תחתית מעוגלת — ממורכזת באמצע המשטח המאוחד
                {
                    const segX = 24, segZ = 1;
                    const botGeo = new THREE.PlaneGeometry(BASIN_W, basinD, segX, segZ);
                    const pos = botGeo.attributes.position;
                    for (let vi = 0; vi < pos.count; vi++) {
                        const frac = (pos.getX(vi) + BASIN_W/2) / BASIN_W;
                        const drop = archH * Math.sin(frac * Math.PI);
                        pos.setZ(vi, -drop);
                    }
                    botGeo.computeVertexNormals();
                    const botMesh = new THREE.Mesh(botGeo, sinkWhiteMat);
                    botMesh.rotation.x = -Math.PI / 2;
                    botMesh.position.set(groupCenterX, basinTopY, basinCenterZ);
                    botMesh.castShadow = false; botMesh.receiveShadow = true;
                    _buildGroup.add(botMesh);
                }

                // ניקוז
                const drainGeo = new THREE.CylinderGeometry(1.5, 1.5, SINK_T + 0.4, 20);
                const drainMat = new THREE.MeshStandardMaterial({ color: 0x999999, metalness: 0.9, roughness: 0.15 });
                if (window._hdrEnvMap) { drainMat.envMap = window._hdrEnvMap; drainMat.needsUpdate = true; }
                const drainMesh = new THREE.Mesh(drainGeo, drainMat);
                drainMesh.position.set(groupCenterX, basinBottomY + SINK_T/2, basinCenterZ);
                _buildGroup.add(drainMesh);
            }
        } else if (!isBP && state.presetId === 'bathroom' && (() => {
            const _cw = state.wings && state.wings.center;
            const _ct = _cw && _cw.countertopType;
            return _ct && _ct !== 'integral';
        })()) {
            // ---- Bathroom countertop: flat slab + vessel sink on top ----
            const _cw = state.wings.center;
            const _ct = _cw.countertopType; // 'butcher26' | 'butcher40' | 'corian12'

            // Slab thickness per type
            const SLAB_T = _ct === 'butcher26' ? 2.6 : _ct === 'butcher40' ? 4.0 : 1.2; // corian12 = 1.2
            const OVERHANG_FRONT = 2;
            const OVERHANG_SIDE  = 1.5;
            const slabW = col.width + OVERHANG_SIDE * 2;
            const slabD = bodyD + OVERHANG_FRONT;
            const slabY = col.height + SLAB_T / 2; // slab sits on top of cabinet body

            // Slab material — butcher types use wood texture; corian is plain white
            // During vessel sink drag, skip texture load for performance (restored on drag end)
            const _isButcher = (_ct === 'butcher26' || _ct === 'butcher40');
            let slabMat;
            if (_isButcher && !window._vesselSinkDragging) {
                const _butcherTex = new THREE.TextureLoader().load('images/botcher.jpg');
                _butcherTex.wrapS = _butcherTex.wrapT = THREE.RepeatWrapping;
                _butcherTex.repeat.set(slabW / 60, slabD / 60); // ~60cm per tile
                slabMat = new THREE.MeshStandardMaterial({
                    map: _butcherTex, color: 0xffffff, roughness: 0.65, metalness: 0.0
                });
            } else {
                slabMat = new THREE.MeshStandardMaterial({
                    color: _isButcher ? 0xd4a96a : 0xfafafa, roughness: _isButcher ? 0.65 : 0.15, metalness: 0.0
                });
            }
            const slabGeo  = new THREE.BoxGeometry(slabW, SLAB_T, slabD);
            const slabMesh = new THREE.Mesh(slabGeo, slabMat);
            slabMesh.position.set(colCenterX, slabY, OVERHANG_FRONT / 2);
            slabMesh.castShadow = false;
            slabMesh.receiveShadow = true;
            _buildGroup.add(slabMesh);

            // Drag handle at top of slab
            if (_isActiveWingBuild) dragHandlesData.roofs.push({ colIndex: c, x: colCenterX, y: col.height });

            // Vessel sink bowl — only draw for the first column in a consecutive group
            // (same logic as integral sink grouping)
            let vsGroupStart = c;
            while (vsGroupStart > 0 && !_cols[vsGroupStart - 1].sinkPanel &&
                   state.presetId === 'bathroom' && _cols[vsGroupStart - 1].countertopType !== 'integral') {
                vsGroupStart--;
            }
            // ---- Vessel sink: open-top box (5 panels: bottom + 4 walls) ----
            // Draw only once — on the first column (c === 0) of the bathroom cabinet
            if (c === 0) {
                const VESSEL_W  = Math.min(state.width * 0.35, 50);
                const VESSEL_D  = Math.min(bodyD * 0.6, 35);
                const VESSEL_H  = 15;
                const VESSEL_T  = 0.8; // wall/bottom thickness

                // Full slab bounds: entire cabinet width + overhangs
                const _fullSlabLeftX  = -state.width / 2 - OVERHANG_SIDE;
                const _fullSlabRightX =  state.width / 2 + OVERHANG_SIDE;
                const _fullSlabW = _fullSlabRightX - _fullSlabLeftX;

                // Sink X offset relative to cabinet center (0 = centered on full slab)
                const _sinkOffsetX = (_cw.vesselSinkOffsetX) || 0;
                const _maxSinkOffset = _fullSlabW / 2 - VESSEL_W / 2 - 1;
                const _clampedSinkX = Math.max(-_maxSinkOffset, Math.min(_maxSinkOffset, _sinkOffsetX));
                const vesselCenterX = _clampedSinkX; // relative to cabinet center (0)

                const vesselBaseY = slabY + SLAB_T / 2; // Y of slab top face
                const vesselCenterZ = -bodyD * 0.1;     // slightly toward back

                const vesselMat = new THREE.MeshStandardMaterial({
                    color: 0xfafafa, roughness: 0.18, metalness: 0.04
                });

                // Bottom panel
                const botGeo = new THREE.BoxGeometry(VESSEL_W, VESSEL_T, VESSEL_D);
                const botMesh = new THREE.Mesh(botGeo, vesselMat);
                botMesh.position.set(vesselCenterX, vesselBaseY + VESSEL_T / 2, vesselCenterZ);
                _buildGroup.add(botMesh);

                // Front wall (toward viewer)
                const fwGeo = new THREE.BoxGeometry(VESSEL_W, VESSEL_H, VESSEL_T);
                const fwMesh = new THREE.Mesh(fwGeo, vesselMat);
                fwMesh.position.set(vesselCenterX, vesselBaseY + VESSEL_H / 2, vesselCenterZ + VESSEL_D / 2 - VESSEL_T / 2);
                _buildGroup.add(fwMesh);

                // Back wall
                const bwGeo = new THREE.BoxGeometry(VESSEL_W, VESSEL_H, VESSEL_T);
                const bwMesh = new THREE.Mesh(bwGeo, vesselMat);
                bwMesh.position.set(vesselCenterX, vesselBaseY + VESSEL_H / 2, vesselCenterZ - VESSEL_D / 2 + VESSEL_T / 2);
                _buildGroup.add(bwMesh);

                // Left wall
                const lwGeo = new THREE.BoxGeometry(VESSEL_T, VESSEL_H, VESSEL_D - VESSEL_T * 2);
                const lwMesh = new THREE.Mesh(lwGeo, vesselMat);
                lwMesh.position.set(vesselCenterX - VESSEL_W / 2 + VESSEL_T / 2, vesselBaseY + VESSEL_H / 2, vesselCenterZ);
                _buildGroup.add(lwMesh);

                // Right wall
                const rwGeo = new THREE.BoxGeometry(VESSEL_T, VESSEL_H, VESSEL_D - VESSEL_T * 2);
                const rwMesh = new THREE.Mesh(rwGeo, vesselMat);
                rwMesh.position.set(vesselCenterX + VESSEL_W / 2 - VESSEL_T / 2, vesselBaseY + VESSEL_H / 2, vesselCenterZ);
                _buildGroup.add(rwMesh);

                // Drain (chrome cylinder at bottom center)
                const drainGeo2 = new THREE.CylinderGeometry(1.5, 1.5, VESSEL_T + 0.2, 16);
                const drainMat2 = new THREE.MeshStandardMaterial({ color: 0x999999, metalness: 0.9, roughness: 0.15 });
                if (window._hdrEnvMap) { drainMat2.envMap = window._hdrEnvMap; drainMat2.needsUpdate = true; }
                const drainMesh2 = new THREE.Mesh(drainGeo2, drainMat2);
                drainMesh2.position.set(vesselCenterX, vesselBaseY + VESSEL_T / 2, vesselCenterZ);
                _buildGroup.add(drainMesh2);

                // ---- Single centered drag handle on slab surface ----
                if (_isActiveWingBuild) {
                    const _handleY = col.height + SLAB_T + VESSEL_H + 2; // at top of vessel walls
                    dragHandlesData.vesselSink = dragHandlesData.vesselSink || [];
                    dragHandlesData.vesselSink.push({
                        colIndex: c,
                        centerX: vesselCenterX,   // handle at sink center
                        y: _handleY,
                        slabLeftX: _fullSlabLeftX,
                        slabRightX: _fullSlabRightX,
                        vesselW: VESSEL_W,
                        currentOffsetX: _clampedSinkX
                    });
                }
            }
        } else {
            // Kitchen sink: skip 17mm carcass roof so the basin can hang through the worktop cutout
            const _skipRoofForKitSink = state.presetId === 'kitchen'
                && typeof window._kitchenColHasSink === 'function'
                && window._kitchenColHasSink(col);
            // Sliding: full-width TOP is added by buildSlidingDoorCabinet — skip per-column roof
            if (!_skipRoofForKitSink && !_isSlidingWardrobe && !_kitNoCarcass) {
                _ppPartId = `top_c${c}`;
                const topMesh = createBoard(col.width, t, bodyD, colCenterX, col.height - t/2, 0);
                _ppPartId = '';
                _applyHorizBoardUV(topMesh, currentX, col.width, bodyD, state.width);
            }
            if(!isBP && _isActiveWingBuild) dragHandlesData.roofs.push({ colIndex: c, x: colCenterX, y: col.height });
        }

        if (_kitNoCarcass && col.kitUnitType === 'filler') {
            // סוגר: one front-colour strip across the whole slot (unit width + both wall slots)
            const fillBotY = (col.noPlinth || _isUpperUnitBuild) ? 0 : (state.plinthHeight || 0);
            const fillH = col.height - fillBotY;
            if (fillH > 1) {
                _ppPartId = `kit_filler_c${c}`;
                createBoard(col.width + 2 * t, fillH, t, colCenterX, fillBotY + fillH / 2, bodyD / 2 + t / 2 + 0.1, matExternal);
                _ppPartId = '';
            }
        }

        if(isBP) state.bpData.push({ type: 'width', val: Math.round(col.width), x: colCenterX, y: -20, halfW: col.width / 2 });
        // Column width label above the top board (shown in front view, live update during drag)
        // Skip floating width tags on upper openGap (hood bay) — looked like a collapsed unit remnant
        if (!isBP && _isActiveWingBuild && !(_kitNoCarcass && _isUpperUnitBuild && col.kitUnitType === 'openGap')) {
            state.dimData.push({ isColWidth: true, colIndex: c, x: colCenterX, y: col.height + 8, h: Math.round(col.width) });
        }

        // When noPlinth=true and no floorOffset:
        //   Upper unit / space-lifted (spaceBottomPanel): bottom board at y=0, startShelvesY = t.
        //   Regular ביטול צוקל: no bottom board drawn; startShelvesY = t so the bottom cell
        //   grows by plinthHeight compared to the normal (plinth) state.
        // For bathroom regalim: the full-width plate (top face at plinthHeight) is the only bottom board —
        //   no extra plinthTopMesh is drawn, so startShelvesY = plinthHeight (not plinthHeight + t).
        const _isBathroomRegalim = (state.presetId === 'bathroom' && isRegalim);
        let startShelvesY = fo > 0 ? fo + t : (col.noPlinth ? t : (_isBathroomRegalim ? state.plinthHeight : state.plinthHeight + t));

        // LED pairs as real meshes so preview captures (print/quote images) include them.
        // wallX = distance from column centre to the side wall's inner face. Each strip is an LED profile
        // set into a groove routed in that face: dark channel flush with the wall, diffuser barely proud,
        // soft glow spilling onto the wall around it.
        const _addLedPair = (botY, topY, wallX) => {
            const h = topY - botY - 1;
            if (h < 2) return;
            const mats = _ledGrooveMats();
            const yC = (botY + topY) / 2, zC = bodyD / 2 - 3.5;
            const grooveGeo = new THREE.BoxGeometry(0.5, h + 0.6, 2.2);
            const lensGeo = new THREE.BoxGeometry(0.8, h, 1.2);
            const glowGeo = new THREE.PlaneGeometry(7, h);
            [-1, 1].forEach(s => {
                const face = colCenterX + s * wallX;
                const groove = new THREE.Mesh(grooveGeo, mats.groove);
                groove.position.set(face + s * 0.13, yC, zC);
                const lens = new THREE.Mesh(lensGeo, mats.lens);
                lens.position.set(face - s * 0.32, yC, zC);
                const glow = new THREE.Mesh(glowGeo, mats.glow);
                glow.rotation.y = Math.PI / 2;
                glow.position.set(face - s * 0.04, yC, zC);
                glow.renderOrder = 2;
                _buildGroup.add(groove, lens, glow);
            });
            // Light thrown onto the back of the cell; sits in front of a כוורת lining back board too
            const wash = new THREE.Mesh(new THREE.PlaneGeometry(wallX * 2, h), mats.wash);
            wash.position.set(colCenterX, yC, -bodyD / 2 + t + 0.75);
            wash.renderOrder = 1;
            _buildGroup.add(wash);
            _ledLitBoxes.push({ x0: colCenterX - wallX, x1: colCenterX + wallX, y0: botY, y1: topY });
            if (window._captureLedIcons && typeof window._ledIconSprite === 'function') {
                const icon = window._ledIconSprite();
                icon.position.set(colCenterX + wallX - 6, topY - 7, bodyD / 2 + 2);
                _buildGroup.add(icon);
            }
        };

        if (isDesk) {
            // With a כוורת above, the desk doubles as its bottom board: one 28mm board in the כוורת colour
            const colDeskT = (typeof window._internalDeskSurfaceT === 'function')
                ? window._internalDeskSurfaceT(col, t) : _deskT(!!col.hasDrawers);
            // Desk surface protrudes forward to align with door-face line (17mm w/ drawers, 28mm without)
            const deskProtrude = _deskT(!!col.hasDrawers);
            _ppPartId = `desk_surface_c${c}`;
            createBoard(col.width, colDeskT, bodyD + deskProtrude, colCenterX, col.deskHeight - colDeskT/2, deskProtrude / 2,
                (!isBP && col.deskHoneycomb) ? matOpenCell : matDesk);
            _ppPartId = '';
            if(!isBP && _isActiveWingBuild) {
                state.dimData.push({ isInternalDeskSurface: true, colIndex: c, x: colCenterX, y: col.deskHeight/2, h: col.deskHeight });
                dragHandlesData.vertical.push({ isInternalDeskSurface: true, colIndex: c, x: colCenterX, y: col.deskHeight });
            }
            if (col.hasDrawers && !isBP) {
                const numDrawers = col.deskDrawerCount != null ? col.deskDrawerCount : (col.width <= 80 ? 1 : 2);
                const gap = 0.4;
                const drawerWidth = (col.width - gap*(numDrawers+1)) / numDrawers;
                const drawerBottomY = col.deskHeight - colDeskT - col.drawerHeight;
                const drawerCenterY = drawerBottomY + col.drawerHeight/2;
                for(let i=0; i<numDrawers; i++) {
                    let innerStartX = colCenterX - col.width/2;
                    let dx = innerStartX + gap + drawerWidth/2 + i * (drawerWidth + gap);
                    _ppPartId = `desk_int_drawer_c${c}_d${i}`;
                    let mesh = createBoard(drawerWidth, col.drawerHeight, t, dx, drawerCenterY, _deskDrawerFZ, matExternal);
                    _ppPartId = '';
                    if ((state.frontFaceStyle || 'solid') === 'profile') {
                        _addFramedMelamineProfile(mesh, drawerWidth, col.drawerHeight, t, matExternal);
                    }
                    if (!isBP) _addPanelHandleLocal(mesh, drawerWidth, col.drawerHeight, _handleStyle);
                    const backPanel = new THREE.Mesh(new THREE.BoxGeometry(drawerWidth - 2, 2.5, 0.5), new THREE.MeshStandardMaterial({ color: 0x222222 }));
                    backPanel.position.set(dx, drawerBottomY + col.drawerHeight - 1.25, _deskDrawerFZ - t/2 - 0.25);
                    _buildGroup.add(backPanel);
                }
                if (_isActiveWingBuild) {
                    state.dimData.push({ isInternalDeskDrawer: true, colIndex: c, x: colCenterX, y: drawerCenterY, h: col.drawerHeight });
                    dragHandlesData.vertical.push({ isInternalDeskDrawer: true, colIndex: c, x: colCenterX, y: drawerBottomY });
                }
            }
            startShelvesY = col.deskHeight + col.deskClearance;
            // Floor board above knee clearance (acts as first shelf of the upper desk section)
            _ppPartId = `desk_shelf_c${c}`;
            createBoard(col.width, t, bodyD, colCenterX, startShelvesY + t/2, 0, matDesk); 
            _ppPartId = '';
            if(!isBP) dragHandlesData.vertical.push({ isInternalDeskClearance: true, colIndex: c, x: colCenterX, y: startShelvesY });
            startShelvesY += t; 
            const backH = col.height - col.deskHeight;
            const _deskColBackT = _addColumnBack(col, c, colCenterX, col.deskHeight, col.deskHeight + backH, null);
            void _deskColBackT;
            // Knee space above the desk is not a compartment row — it is selectable as pseudo-row -1
            const _deskZoneTop = col.deskHeight + col.deskClearance;
            if (!isBP && _isActiveWingBuild) {
                const isHoveredCol = (state.hoveredColIndex === c);
                const zoneSelected = state.selection.colIndex === c && state.selection.rows.includes(-1);
                const _deskHit = (botY, topY, selected, extra) => {
                    const hitH = topY - botY;
                    if (hitH <= 0) return;
                    const hitMat = new THREE.MeshBasicMaterial({ color: isHoveredCol ? 0x2ecc71 : 0x3498db, transparent: true, opacity: selected ? 0.3 : (isHoveredCol ? 0.05 : 0.0), depthWrite: false });
                const hitBox = new THREE.Mesh(new THREE.BoxGeometry(col.width, hitH, bodyD - colBackT - 2), hitMat);
                    hitBox.position.set(colCenterX, botY + hitH / 2, -1);
                    hitBox.userData = Object.assign({ colIndex: c, rowIndex: -1 }, extra);
                _buildGroup.add(hitBox); hitBoxes.push(hitBox);
                };
                _deskHit(state.plinthHeight + t, col.deskHeight, false, {});
                _deskHit(col.deskHeight, startShelvesY, zoneSelected, { deskZone: true });
                state.dimData.push({ isDeskZoneCell: true, colIndex: c, rowIndex: -1, x: colCenterX, y: col.deskHeight + col.deskClearance / 2, h: col.deskClearance });
            }
            if (!isBP && col.deskHoneycomb) {
                // Same lining frame as a regular כוורת block, minus the bottom board (the desk surface is it)
                const sideH = col.deskClearance - t, sideC = col.deskHeight + sideH / 2;
                _ppPartId = `opencell_desk_c${c}`;
                createBoard(col.width, t, bodyD - 2, colCenterX, _deskZoneTop - t / 2, 1, matOpenCell);
                createBoard(col.width, sideH, t, colCenterX, sideC, -bodyD / 2 + t / 2 + 0.6, matOpenCell);
                [-1, 1].forEach(s => createBoard(t, sideH, bodyD - 2, colCenterX + s * (col.width / 2 - t / 2), sideC, 1, matOpenCell));
                _ppPartId = '';
            }
            if (!isBP && col.deskMirror) {
                // Mirror sheet on the back of the knee space — must sit in FRONT of the back panel /
                // honeycomb lining (those boards used to cover the sheet when Z used thick alone).
                const inset = col.deskHoneycomb ? t + 0.4 : 1.5;
                const mW = Math.max(4, col.width - inset * 2);
                const mH = Math.max(4, col.deskClearance - inset * 2);
                const backFaceZ = col.deskHoneycomb
                    ? (-bodyD / 2 + t / 2 + 0.6 + t / 2 + 0.2)
                    : (_colBack.z + (colBackT / 2) + 0.2);
                // Same planar room reflection as door mirrors (no HDRI photo).
                const sheet = new THREE.Mesh(new THREE.BoxGeometry(mW, mH, 0.4), _mirrorMaterial());
                sheet.position.set(colCenterX, col.deskHeight + col.deskClearance / 2, backFaceZ);
                sheet.userData.interiorMirror = true;
                if (typeof window._registerRoomMirrorMesh === 'function') window._registerRoomMirrorMesh(sheet);
                _buildGroup.add(sheet);
                _ppRegisterMesh(sheet, `desk_mirror_c${c}`);
            }
            if (!isBP && col.deskLeds) _addLedPair(col.deskHeight, _deskZoneTop, col.width / 2 - (col.deskHoneycomb ? t : 0));
        } else {
            // For sliding wardrobes and noPlinth columns: back panel starts above the bottom board (y=t).
            const backBottomY = (_isSlidingWardrobe || col.noPlinth) ? (fo > 0 ? fo + t : t) : (fo > 0 ? fo + t : state.plinthHeight + t);
            const h = col.height - backBottomY - t;
            if (!isBP && !_kitNoCarcass) {
                _addColumnBack(col, c, colCenterX, backBottomY, backBottomY + h, null);
            }
        }

        let dividers = [];
        col.shelvesY.forEach((y, idx) => {
            const st = (typeof window._shelfThicknessCmAt === 'function')
                ? window._shelfThicknessCmAt(col, idx, t)
                : (window._shelfThicknessCm ? window._shelfThicknessCm(t) : t);
            dividers.push({ y: y, type: 'shelf', thick: st, idx: idx });
        });
        if (col.splitY && col.splitY > startShelvesY) dividers.push({ y: col.splitY, type: 'split', thick: 2*t, idx: -1 });
        
        // --- אלגוריתם זיהוי מדפים המוסתרים מאחורי חזיתות פנימיות ---
        let dividersAsc = [...dividers].sort((a, b) => a.y - b.y);
        const isHiddenByDoor = (yPos) => {
            if (!isInset || !col.doors) return false;
            let baseForInset = col.type === 'desk' ? col.deskHeight + col.deskClearance : Math.max(state.plinthHeight, fo);
            return col.doors.some(door => {
                let doorBottomY = (door.startRow === 0) ? (baseForInset + t) : (dividersAsc[door.startRow - 1].y + dividersAsc[door.startRow - 1].thick/2);
                let doorTopY = (door.endRow === dividersAsc.length) ? (col.height - t) : (dividersAsc[door.endRow].y - dividersAsc[door.endRow].thick/2);
                return yPos > doorBottomY + 0.1 && yPos < doorTopY - 0.1;
            });
        };

        dividers.sort((a, b) => b.y - a.y);
        
        let myBlocks = columnBlocks[c];

        if (!isBP) {
            myBlocks.forEach(block => {
                // Merged spans are drawn once from the leftmost column
                if (block.mergeLeft) return;

                const innerT = t;
                let spanW = col.width;
                let walkBlk = block;
                let endC = c;
                while (walkBlk.mergeRight && endC < _cols.length - 1) {
                    const nextBlk = (columnBlocks[endC + 1] || []).find(b =>
                        b.type === block.type &&
                        b.mergeLeft &&
                        Math.abs(b.bottomY - block.bottomY) < _OC_Y_EPS &&
                        Math.abs(b.topY - block.topY) < _OC_Y_EPS
                    );
                    if (!nextBlk) break;
                    endC++;
                    spanW += t + _cols[endC].width;
                    walkBlk = nextBlk;
                }

                let cellW = spanW;
                let cellX = currentX + spanW / 2;
                
                if (block.type === 'side_open_cell') {
                    if (block.openDir === 'left') { cellW += t; cellX -= t / 2; }
                    if (walkBlk.openDir === 'right') { cellW += t; cellX += t / 2; }
                }

                _ppPartId = block.paintId || `opencell_c${c}_b${block.startR}`;
                createBoard(cellW, innerT, bodyD - 2, cellX, block.topY - innerT/2, 1, matOpenCell); 
                // Bottom board merged with a standalone corner desk → desk color (any column of the span)
                let _cuDeskMat = null;
                for (let cc = c; cc <= endC && !_cuDeskMat; cc++) {
                    const sb = cc === c ? block : (columnBlocks[cc] || []).find(b =>
                        b.type === block.type && Math.abs(b.bottomY - block.bottomY) < _OC_Y_EPS);
                    if (sb) _cuDeskMat = _cuMergedBoardMat(cc, 'cubby', sb.startR);
                }
                // Merged: the corner desk's board continues into the column in place of this one
                if (!_cuDeskMat) {
                createBoard(cellW, innerT, bodyD - 2, cellX, block.bottomY + innerT/2, 1, matOpenCell); 
                }
                createBoard(cellW, block.h - 2*innerT, t, cellX, block.centerY, -bodyD/2 + t/2 + 0.6, matOpenCell);
                
                if (block.type === 'open_cell') {
                    createBoard(innerT, block.h - 2*innerT, bodyD - 2, cellX - cellW/2 + innerT/2, block.centerY, 1, matOpenCell); 
                    createBoard(innerT, block.h - 2*innerT, bodyD - 2, cellX + cellW/2 - innerT/2, block.centerY, 1, matOpenCell); 
                } else if (block.type === 'side_open_cell') {
                    if (block.openDir !== 'left') {
                        createBoard(innerT, block.h - 2*innerT, bodyD - 2, cellX - cellW/2 + innerT/2, block.centerY, 1, matOpenCell); 
                    }
                    if (walkBlk.openDir !== 'right') {
                        createBoard(innerT, block.h - 2*innerT, bodyD - 2, cellX + cellW/2 - innerT/2, block.centerY, 1, matOpenCell); 
                    }
                }
                _ppPartId = '';
            });
        }

        if (_isActiveWingBuild && !isBP && c < _cols.length - 1) {
            (myBlocks || []).forEach(function(block) {
                if (!block || (block.type !== 'open_cell' && block.type !== 'side_open_cell')) return;
                const rightB = (columnBlocks[c + 1] || []).find(function(nb) {
                    return nb.type === block.type &&
                        Math.abs(nb.bottomY - block.bottomY) < _OC_Y_EPS &&
                        Math.abs(nb.topY - block.topY) < _OC_Y_EPS;
                });
                if (!rightB) return;
                const nextCol = _cols[c + 1];
                const pairW = col.width + t + (nextCol ? nextCol.width : 0);
                state.dimData.push({
                    isHoneycombMergeBtn: true,
                    leftCol: c,
                    startR: block.startR,
                    endR: block.endR,
                    merged: !!block.mergeRight,
                    x: currentX + pairW / 2,
                    y: (block.bottomY + block.topY) / 2
                });
            });
        }

        let prevYTopDown = col.height - t;
        
        dividers.forEach((div) => {
            const compH = prevYTopDown - (div.y + div.thick/2);
            const compCenterY = (prevYTopDown + (div.y + div.thick/2)) / 2;
            if(isBP && !isDesk) {
                state.bpData.push({ type: 'num', val: compCounter++, x: currentX + 6, y: prevYTopDown - 6 });
            }
            
            let insideBlock = myBlocks.find(b => div.y > b.bottomY && div.y < b.topY);
            
            // 1. זיהוי האם המדף הוא קושרת שתוחמת כוורת (מלמעלה או מלמטה)
            let isBoundaryOfOpenCell = myBlocks.some(b => 
                Math.abs((div.y + div.thick/2) - b.bottomY) < 0.01 || 
                Math.abs((div.y - div.thick/2) - b.topY) < 0.01
            );

            // Merge-boundary shelves: render at frame-rail thickness so they fill the
            // carcass at the same Y as the continuous desk drawer frame (no hole).
            let _mergeShelfThick = null;
            if (!isBP && div.type === 'shelf' && state.desk && state.desk.mergeDrawers) {
                const _ascDivs = [...dividers].sort((a, b) => a.y - b.y);
                const ascIdx = _ascDivs.findIndex(d =>
                    d.type === 'shelf' && d.idx === div.idx && Math.abs(d.y - div.y) < 0.05
                );
                if (ascIdx >= 0) {
                    const compTopOf = col.compartments[ascIdx]; // shelf is top of this row
                    const compBotOf = col.compartments[ascIdx + 1]; // shelf is bottom of this row
                    if (compTopOf && compTopOf.mergeWithDesk) _mergeShelfThick = t; // top rail 17mm
                    else if (compBotOf && compBotOf.mergeWithDesk) _mergeShelfThick = t; // bottom rail
                }
            }

            let boardW = col.width;
            let boardX = colCenterX;
            // For sliding wardrobes: shelves are set back 10cm from front face (door zone = 10cm)
            let boardD = _isSlidingWardrobe ? (bodyD - 10) : bodyD;
            let boardZ = _isSlidingWardrobe ? -5 : 0; // shift back so front face is 10cm behind cabinet front
            let boardMat = matInternal;
            
            if (insideBlock && !isBP) {
                boardMat = matOpenCell;
                boardZ = _isSlidingWardrobe ? -4 : 1;
                boardD = _isSlidingWardrobe ? (bodyD - 12) : (bodyD - 2);
                if (insideBlock.type === 'side_open_cell') {
                    if (insideBlock.openDir === 'left') { boardW += t; boardX -= t/2; }
                    else if (insideBlock.openDir === 'right') { boardW += t; boardX += t/2; }
                }
            } else {
                if (isHiddenByDoor(div.y) && !isBP) {
                    boardD = bodyD - t;
                    boardZ = -t/2;
                }
                
                // מדפים שתוחמים כוורת (גלויים מבחוץ) → צבע גוף
                if (!isBP && isBoundaryOfOpenCell) {
                    boardMat = matBody;
                }
            }

            // Merged desk-drawer rails use desk material (same as the continuous frame)
            if (_mergeShelfThick != null) {
                boardMat = matDesk;
            }
            
            // Snap highlight: override material to green if this shelf is snapped
            const snap = window._snapHighlight;
            if (!isBP && snap && div.type === 'shelf' &&
                ((snap.colIdx === c && snap.shelfIdx === div.idx) ||
                 (snap.neighborColIdx === c && snap.neighborShelfIdx === div.idx))) {
                boardMat = matSnapHighlight;
            }
            // Shelf merged with a standalone corner desk: one board with the desk — desk color, flush front
            const _cuDeskMat = (!isBP && div.type === 'shelf') ? _cuMergedBoardMat(c, 'shelf', div.idx) : null;
            if (_cuDeskMat) boardMat = _cuDeskMat;
            // Shelves inside a כוורת, and the shelf that closes it (above the doors
            // below, or under whatever sits on top), sit flush with the front.
            // Other shelves stay 2cm back.
            if (div.type === 'shelf' && !_cuDeskMat && !insideBlock && !isBoundaryOfOpenCell) {
                boardD = Math.max(t, boardD - _shelfFrontSetback);
                boardZ -= _shelfFrontSetback / 2;
            }
            _ppPartId = _cuDeskMat ? '' : (insideBlock && insideBlock.paintId)
                ? insideBlock.paintId
                : (div.type === 'shelf' ? `shelf_c${c}_r${div.idx}` : `split_c${c}`);
            if (div.type === 'split') {
                // Visual: two adjacent boards of thickness t (cabinet color). Layout still uses thick: 2t.
                const boardT = t;
                const lowerMesh = createBoard(boardW, boardT, boardD, boardX, div.y - boardT / 2, boardZ, boardMat);
                const upperMesh = createBoard(boardW, boardT, boardD, boardX, div.y + boardT / 2, boardZ, boardMat);
                _applyShelfUV(lowerMesh, boardW, boardD, c * 100 + 40);
                _applyShelfUV(upperMesh, boardW, boardD, c * 100 + 41);
                if (!isBP) _addSplitJointSeam(_buildGroup, boardW, boardD, boardX, div.y, boardZ);
            } else {
                const shelfThick = (_mergeShelfThick != null) ? _mergeShelfThick : div.thick;
                const shelfMesh = createBoard(boardW, shelfThick, boardD, boardX, div.y, boardZ, boardMat);
            _applyShelfUV(shelfMesh, boardW, boardD, div.idx + c * 100);
                // Merged: the corner desk's board continues into the column here — keep only the pick target
                if (_cuDeskMat && shelfMesh) shelfMesh.visible = false;
                const _isShoeShelf = !isBP && !_cuDeskMat && div.type === 'shelf' &&
                    typeof window._isShoeShelf === 'function' && window._isShoeShelf(col, div.idx);
                if (_isShoeShelf && shelfMesh) {
                    _applyShoeShelfTransform(shelfMesh, boardW, shelfThick, boardD, boardX, div.y, boardZ);
                }
                if (!isBP && shelfMesh) {
                    const _isStretch = !!(col.stretcherShelfIdxs && col.stretcherShelfIdxs.indexOf(div.idx) >= 0);
                    shelfMesh.userData.cncStretcher = _isStretch;
                    shelfMesh.userData.shelfRef = { colIndex: c, shelfIdx: div.idx, isStretcher: _isStretch };
                    _registerShelfPickMesh(shelfMesh, boardW, shelfThick, boardD);
                }
            }
            _ppPartId = '';
            prevYTopDown = div.y - div.thick/2;
        });

        const lastCompH = prevYTopDown - startShelvesY;
        if(isBP && !isDesk) {
            state.bpData.push({ type: 'num', val: compCounter++, x: currentX + 15, y: prevYTopDown - 10 });
        }

        dividers.sort((a, b) => a.y - b.y);
        let prevY = startShelvesY; 
        const _ledRowY = [];

        for (let r = 0; r <= dividers.length; r++) {
            const isLast = (r === dividers.length);
            const div = isLast ? null : dividers[r];
            const topY = isLast ? col.height - t : div.y - div.thick/2;
            const compH = topY - prevY; 
            const compCenterY = prevY + compH/2;

            const compData = col.compartments[r];

            let displayH = compH;
            let currentBlock = myBlocks.find(b => r >= b.startR && r <= b.endR);
            if (currentBlock) {
                let isTop = (r === currentBlock.endR);
                let isBottom = (r === currentBlock.startR);
                if (isTop && isBottom) displayH = compH - 2*t;
                else if (isTop || isBottom) displayH = compH - t;
            }
            displayH = Math.max(0.1, displayH);

            if (isBP && !isDesk && compH > 0) {
                state.bpData.push({ type: 'height', val: Math.round(displayH), x: colCenterX, y: compCenterY, halfH: compH / 2 });
            }

            if(!isBP && compH > 0) {
                if (_isActiveWingBuild) {
                    // For partitioned cells: push height-only entry (no action buttons) — sub-cell buttons handle interaction
                    // Offset Y upward by 15cm so the dim-container clears the partition drag handle (which sits at compCenterY)
                    const _hasPartition = compData && compData.partition && Array.isArray(compData.partitions) && compData.partitions.length > 0;
                    const _dimY = _hasPartition ? compCenterY + 15 : compCenterY;
                    state.dimData.push({ colIndex: c, rowIndex: r, x: colCenterX, y: _dimY, h: displayH, isTop: isLast, divAbove: div, isPartitionedCell: _hasPartition || false });
                    // For partitioned cells: push a large cell-select button at cell center (shifted down ~12cm)
                    // so the user can select the whole cell to add doors or change partition count
                    if (_hasPartition) {
                        state.dimData.push({
                            isCellSelectBtn: true,
                            colIndex: c, rowIndex: r,
                            x: colCenterX,
                            y: compCenterY - 12
                        });
                    }
                }
                const isHoveredCol = (state.hoveredColIndex === c);
                // Space companions: never bake the active cabinet's selection tint onto the other run.
                // Kitchen: no 3D cell tint at all — selection UI is the dim buttons / drag handles
                // (same as wardrobes in front view). A blue mesh was covering those overlays.
                const _spacePassive = !!(window._spaceBuildSlot != null || window._spaceCompanionBuilding);
                const _kitNoHitTint = state.presetId === 'kitchen';
                const _isSelCell = !_spacePassive && !_kitNoHitTint && _isActiveWingBuild
                    && state.selection.colIndex === c && state.selection.rows.includes(r);
                const _bakeHover = !_spacePassive && !_kitNoHitTint && _isActiveWingBuild && isHoveredCol;
                const hitMat = new THREE.MeshBasicMaterial({
                    color: _bakeHover ? 0x2ecc71 : 0x3498db,
                    transparent: true,
                    opacity: (_spacePassive || _kitNoHitTint) ? 0.0 : (_isSelCell ? 0.3 : (_bakeHover ? 0.05 : 0.0)),
                    depthWrite: false
                });
                const hitBox = new THREE.Mesh(new THREE.BoxGeometry(col.width, compH, bodyD - colBackT - 2), hitMat);
                // Kitchen: keep invisible hitboxes on every arm only for wing hover-switch —
                // cell pick/select goes through the HTML dim buttons like a normal wardrobe.
                const _kitPickAlways = state.presetId === 'kitchen' && !_isUpperUnitBuild && !_spacePassive;
                if (_isActiveWingBuild || _kitPickAlways) {
                    hitBox.position.set(colCenterX, compCenterY, -1);
                    const _hitWingId = (_buildGroup && _buildGroup.userData && _buildGroup.userData.wingId) || _ppWingId || 'center';
                    hitBox.userData = { colIndex: c, rowIndex: r, wingId: _hitWingId };
                    if (_spacePassive || _kitNoHitTint) hitBox.userData.noHighlight = true;
                    _buildGroup.add(hitBox);
                    if (!_spacePassive) hitBoxes.push(hitBox);
                }
                
                if (_isActiveWingBuild && !isLast) dragHandlesData.vertical.push({ colIndex: c, shelfIdx: div.idx, x: colCenterX, y: div.y, isSplit: (div.type === 'split') });
            }

            if (!isBP && compData && !compData.partition && Array.isArray(compData.appliances) && compData.appliances.length) {
                const _kitList = compData.appliances.filter(function(a) {
                    return typeof window._isKitchenApplianceType === 'function' && window._isKitchenApplianceType(a);
                });
                const _laundList = compData.appliances.filter(function(a) {
                    return a === 'washer' || a === 'dryer';
                });
                const _robotVacOn = compData.appliances.indexOf('robotvac') !== -1;
                const _appInset = _isSlidingWardrobe ? _slidingPartSetback : (isInset ? t : 0);
                if (_kitList.length && typeof window.addKitchenAppliancesToCell === 'function') {
                    window.addKitchenAppliancesToCell(_buildGroup, {
                        list: _kitList, x: colCenterX, bottomY: prevY,
                        cellW: col.width, cellH: compH, bodyD: bodyD, backT: backT,
                        frontInset: _appInset,
                        // Sink mounts at carcass top (worktop line), not mid-cell
                        colTopY: col.height
                    });
                }
                if (_laundList.length && typeof window.addLaundryAppliancesToCell === 'function') {
                    window.addLaundryAppliancesToCell(_buildGroup, {
                        list: _laundList, x: colCenterX, bottomY: prevY,
                        cellW: col.width, cellH: compH, bodyD: bodyD, backT: backT,
                        frontInset: _appInset
                    });
                }
                // Robot vac only in the bottom cell (r === 0) — dock on floor, height from cell
                if (_robotVacOn && r === 0 && typeof window.addRobotVacToCell === 'function') {
                    const _rvClearH = (typeof window._robotVacFloorClearanceH === 'function')
                        ? window._robotVacFloorClearanceH(col) : compH;
                    const _rvPrefH = (typeof window._robotVacPreferredH === 'function')
                        ? window._robotVacPreferredH(compData) : 60;
                    const _rvInfo = window.addRobotVacToCell(_buildGroup, {
                        x: colCenterX, bodyD: bodyD, backT: backT, frontInset: _appInset,
                        dockH: _rvPrefH, maxH: _rvClearH
                    });
                    if (_rvInfo && _isActiveWingBuild) {
                        state.dimData.push({
                            isRobotVacHBtn: true, colIndex: c, rowIndex: r,
                            dockH: _rvInfo.dockH, x: _rvInfo.rightX - 2, y: _rvInfo.topY - 4
                        });
                    }
                }
            }
            if (!isBP && compData && !compData.partition && compData.tv && typeof window.addTvToCell === 'function') {
                // Honeycomb frame boards line the block: the TV stands on its floor, between its walls
                const hcBot = currentBlock && currentBlock.startR === r ? t : 0;
                const hcTop = currentBlock && currentBlock.endR === r ? t : 0;
                const tvInfo = window.addTvToCell(_buildGroup, {
                    inch: compData.tv.inch, floating: !!compData.tv.floating, x: colCenterX, bottomY: prevY + hcBot,
                    cellW: col.width - (currentBlock ? 2 * t : 0), cellH: compH - hcBot - hcTop, bodyD: bodyD, backT: backT,
                    frontInset: _isSlidingWardrobe ? _slidingPartSetback : (isInset ? t : 0)
                });
                if (tvInfo && _isActiveWingBuild) {
                    state.dimData.push({ isTvSizeBtn: true, colIndex: c, rowIndex: r, inch: tvInfo.inch, x: tvInfo.rightX - 5, y: tvInfo.topY - 5 });
                }
            }

if (compData && compData.type === 'hanging' && !(compData.partition)) {
                if (!isBP) {
                    const rod = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.5, col.width - 2, 16), new THREE.MeshStandardMaterial({ color: 0xdddddd, metalness: 0.9, roughness: 0.25, envMap: window._studioEnvMap }));
                    rod.rotation.z = Math.PI / 2; rod.position.set(colCenterX, prevY + compH - 6, 0);
                    _buildGroup.add(rod);
                }
            }
            // === סורבטו — מנגנון תלייה מתרומם ===
            else if (compData && compData.type === 'sorbet' && !(compData.partition)) {
                if (!isBP) {
                    const darkMat = new THREE.MeshStandardMaterial({ color: 0x111111, metalness: 0.4, roughness: 0.6 });

                    // ── Depth: center of cabinet ──
                    const sZ = 0; // Z = 0 = center of cabinet depth

                    // ── Total mechanism height ──
                    const mechH      = compH * 0.6;  // mechanism spans 60% of cell height
                    // ── Vertical center of cell ──
                    const cellCenterY = prevY + compH / 2;
                    // Mechanism is centered vertically: top at cellCenterY + mechH/2
                    const mechTopY    = cellCenterY + mechH / 2;
                    const mechBottomY = cellCenterY - mechH / 2;

                    // ── Housing blocks — at the bottom of the mechanism ──
                    const boxW = 5;
                    const boxH = 12;
                    const boxD = 6;
                    const boxOffsetX = col.width / 2 - boxW / 2;
                    const boxBottomY = mechBottomY;
                    const boxCenterY = boxBottomY + boxH / 2;
                    const boxTopY    = boxBottomY + boxH;

                    [-1, 1].forEach(s => {
                        const boxGeo = new THREE.BoxGeometry(boxW, boxH, boxD);
                        const box    = new THREE.Mesh(boxGeo, darkMat);
                        box.position.set(colCenterX + s * boxOffsetX, boxCenterY, sZ);
                        _buildGroup.add(box);
                    });

                    // ── Horizontal hanging rod — at the top of the mechanism ──
                    const hangRodR   = 0.8;
                    const hangRodY   = mechTopY;
                    const hangRodLen = col.width - boxW; // spans center-to-center of side boxes
                    const hangRodGeo = new THREE.CylinderGeometry(hangRodR, hangRodR, hangRodLen, 10);
                    const hangRod    = new THREE.Mesh(hangRodGeo, darkMat);
                    hangRod.rotation.z = Math.PI / 2;
                    hangRod.position.set(colCenterX, hangRodY, sZ);
                    _buildGroup.add(hangRod);

                    // ── Two vertical rods — from top of housing block to center of horizontal rod ──
                    const vRodR       = 0.7;
                    const vRodBottom  = boxTopY;
                    const vRodH       = hangRodY - vRodBottom;
                    const vRodOffsetX = col.width / 2 - boxW / 2;

                    [-1, 1].forEach(s => {
                        const vRodGeo = new THREE.CylinderGeometry(vRodR, vRodR, vRodH, 10);
                        const vRod    = new THREE.Mesh(vRodGeo, darkMat);
                        vRod.position.set(colCenterX + s * vRodOffsetX, vRodBottom + vRodH / 2, sZ);
                        _buildGroup.add(vRod);
                    });

                    // ── Pull handle — rectangular, narrow, hangs from horizontal rod ──
                    const handleW   = 3;
                    const handleH   = hangRodY - boxBottomY;
                    const handleDp  = 4;
                    const handleGeo = new THREE.BoxGeometry(handleW, handleH, handleDp);
                    const handle    = new THREE.Mesh(handleGeo, darkMat);
                    handle.position.set(colCenterX, hangRodY - handleH / 2, sZ);
                    _buildGroup.add(handle);
                }
            }
            // =========================
            else if (compData && compData.type === 'shoe_drawers') {
                _renderShoeDrawerCell({
                    createBoard, matInternal, group: _buildGroup, isBP,
                    centerX: colCenterX,
                    cellWidth: col.width,
                    cellBottomY: prevY,
                    compH,
                    count: compData.count || 1,
                    frontZ: _isSlidingWardrobe ? (bodyD / 2 - 10) : (bodyD / 2 - 3),
                    backZ: _isSlidingWardrobe ? (-bodyD / 2 + 1) : (-bodyD / 2 + backT + 0.5),
                    partIdPrefix: `shoe_c${c}_r${r}`,
                });
            }
            else if (compData && (compData.type === 'internal_drawers' || compData.type === 'external_drawers')) {
                const isExt = compData.type === 'external_drawers';
                const count = compData.count;
                const isDeskMergeCell = !!(compData.mergeWithDesk && state.desk && state.desk.mergeDrawers
                    && state.desk.side !== 'none' && state.desk.hasDrawers);
                
                if (isExt && !isBP && isDeskMergeCell) {
                    // Collect overlay span for continuous desk↔wardrobe frame (rendered after columns)
                    let mergeCompBottomY, mergeCompTopY;
                    if (isInset) {
                        let baseForInset = col.type === 'desk' ? col.deskHeight + col.deskClearance : Math.max(state.plinthHeight, fo);
                        mergeCompBottomY = (r === 0) ? (baseForInset + t) : (dividersAsc[r-1].y + dividersAsc[r-1].thick/2);
                        mergeCompTopY = isLast ? (col.height - t) : (dividersAsc[r].y - dividersAsc[r].thick/2);
                        mergeCompBottomY += doorGap/2;
                        mergeCompTopY -= doorGap/2;
                    } else {
                        const _bathRegalimBase = (state.presetId === 'bathroom' && isRegalim && r === 0 && fo === 0 && col.type !== 'desk');
                        let baseY = col.type === 'desk'
                            ? col.deskHeight + col.deskClearance
                            : (_bathRegalimBase
                                ? state.plinthHeight - t
                                : Math.max(state.plinthHeight, fo));
                        if (r === 0 && col.type !== 'desk' && state.plinthHeight === 7 && fo === 0 && !_bathRegalimBase) baseY = 1.5;
                        mergeCompBottomY = (r === 0)
                            ? (baseY + doorGap / 2)
                            : (dividersAsc[r - 1].y + doorGap / 2);
                        mergeCompTopY = isLast
                            ? (col.height - doorGap / 2)
                            : (dividersAsc[r].y - doorGap / 2);
                    }
                    if (!_deskMergeBandInfo) {
                        _deskMergeBandInfo = {
                            bottomY: mergeCompBottomY,
                            topY: mergeCompTopY,
                            leftX: overlayLeftX,
                            rightX: overlayRightX,
                            count: count || 1,
                            handleStyle: compData.handleStyle || _handleStyle
                        };
                    } else {
                        _deskMergeBandInfo.leftX = Math.min(_deskMergeBandInfo.leftX, overlayLeftX);
                        _deskMergeBandInfo.rightX = Math.max(_deskMergeBandInfo.rightX, overlayRightX);
                        _deskMergeBandInfo.bottomY = Math.min(_deskMergeBandInfo.bottomY, mergeCompBottomY);
                        _deskMergeBandInfo.topY = Math.max(_deskMergeBandInfo.topY, mergeCompTopY);
                    }
                } else if (isExt && !isBP) {
                    let compBottomY, compTopY;
                    if (isInset) {
                        let baseForInset = col.type === 'desk' ? col.deskHeight + col.deskClearance : Math.max(state.plinthHeight, fo);
                        compBottomY = (r === 0) ? (baseForInset + t) : (dividersAsc[r-1].y + dividersAsc[r-1].thick/2);
                        compTopY = isLast ? (col.height - t) : (dividersAsc[r].y - dividersAsc[r].thick/2);
                        compBottomY += doorGap/2;
                        compTopY -= doorGap/2;
                    } else {
                        // Overlay fronts must cover the shelf like doors. Using the inner cell
                        // (prevY / topY) left a hole of ~t/2 above and below; two drawer stacks
                        // meeting at a shelf stacked both holes (~t + gap).
                        const _bathRegalimBase = (state.presetId === 'bathroom' && isRegalim && r === 0 && fo === 0 && col.type !== 'desk');
                        let baseY = col.type === 'desk'
                            ? col.deskHeight + col.deskClearance
                            : (_bathRegalimBase
                                ? state.plinthHeight - t
                                : Math.max(state.plinthHeight, fo));
                        if (r === 0 && col.type !== 'desk' && state.plinthHeight === 7 && fo === 0 && !_bathRegalimBase) baseY = 1.5;
                        compBottomY = (r === 0)
                            ? (baseY + doorGap / 2)
                            : (dividersAsc[r - 1].y + doorGap / 2);
                        compTopY = isLast
                            ? (col.height - doorGap / 2)
                            : (dividersAsc[r].y - doorGap / 2);
                    }
                    
                    const totalExtH = compTopY - compBottomY;
                    // heights[] bottom→top; cutleryTop = shallow uppermost front for cutlery tray
                    const extHeights = (typeof window._resolveExternalDrawerHeights === 'function')
                        ? window._resolveExternalDrawerHeights(count, totalExtH, doorGap, compData)
                        : (function() {
                            const eq = (totalExtH - doorGap * (count - 1)) / count;
                            return Array(Math.max(1, count | 0)).fill(eq);
                        })();
                    const fZ = isInset ? (bodyD/2 - t/2) : (bodyD/2 + t/2 + 0.1); 
                    _handleCtx = compData;
                    let _extY = compBottomY;
                    for(let d=0; d<count; d++) {
                        const extDrawerH = extHeights[d] || ((totalExtH - doorGap * (count - 1)) / count);
                        const dY = _extY + extDrawerH / 2;
                        _extY += extDrawerH + doorGap;
                        _ppPartId = `drawer_ext_c${c}_r${r}_d${d}`;
                        const mesh = createBoard(overlayW, extDrawerH, t, overlayCenterX, dY, fZ, matExternal);
                        _ppPartId = '';
                        if (typeof _registerExternalDrawerFront === 'function') _registerExternalDrawerFront(mesh);
                        if ((state.frontFaceStyle || 'solid') === 'profile') {
                            _addFramedMelamineProfile(mesh, overlayW, extDrawerH, t, matExternal);
                        }
                        if (!isBP) _addPanelHandleLocal(mesh, overlayW, extDrawerH, compData.handleStyle || _handleStyle, d % 2 === 1 ? 'upper' : 'lower');
                        if (!isBP && (state.frontFaceStyle || 'solid') !== 'profile') {
                            _applyFrontDesign(mesh, _activeFrontDesign('drawer'), overlayW, extDrawerH, t, 'top', matExternal);
                        }
                        // ---- Bathroom groove overlay on external drawer ----
                        const _bathGrooveExt = state.presetId === 'bathroom'
                            ? ((state.wings.center && state.wings.center.doorGrooveStyle) || 'plain')
                            : 'plain';
                        if (_bathGrooveExt !== 'plain') {
                            _drawGroovesOnPanel(_buildGroup, _bathGrooveExt, overlayW, extDrawerH, t, overlayCenterX, dY, fZ + t / 2, matExternal);
                        }
                    }
                    _handleCtx = null;
                } else if (!isExt) {
                    const _drawerFrontGap = 8; // cm clearance from cabinet front face
                    const shelfFrontZ = _isSlidingWardrobe
                        ? (bodyD / 2 - 10)
                        : (bodyD / 2 - _drawerFrontGap);
                    const cabinetBackZ = _isSlidingWardrobe
                        ? (-bodyD / 2 + 1)
                        : (-bodyD / 2 + backT);

                    _renderInternalDrawerBoxCell({
                        createBoard, matInternal,
                        centerX: colCenterX,
                        cellWidth: col.width,
                        cellBottomY: prevY,
                        compH,
                        count,
                        shelfFrontZ,
                        cabinetBackZ,
                        partIdPrefix: `drawer_c${c}_r${r}`,
                        group: _buildGroup, isBP,
                        handleMode: compData.intHandle,
                    });
                }
            }
            // === מחיצה אנכית בתוך תא (partition) — N boards support ===
            if (compData && compData.partition && compH > 0) {
                // Migrate legacy partitionX → partitions[] if needed
                if (!Array.isArray(compData.partitions)) {
                    compData.partitions = [typeof compData.partitionX === 'number' ? compData.partitionX : 0.5];
                    delete compData.partitionX;
                }
                if (!Array.isArray(compData.subCells) || compData.subCells.length < compData.partitions.length + 1) {
                    const needed = compData.partitions.length + 1;
                    if (!Array.isArray(compData.subCells)) compData.subCells = [];
                    while (compData.subCells.length < needed) compData.subCells.push({ type: 'empty', shelves: 0 });
                }

                const partitions = compData.partitions; // sorted array of ratios
                const colLeft = colCenterX - col.width / 2;
                const partMat = (compData.type === 'open_cell' || compData.type === 'side_open_cell' || compData.type === 'honeycomb') ? matOpenCell : matInternal;
                // כוורת partitions sit flush with the front, same as the cubby frame
                let partD = bodyD - 2;
                let partZ = (!isBP && partMat === matOpenCell) ? 1 : 0;
                if (!isBP && partMat !== matOpenCell && isHiddenByDoor(compCenterY)) { partD = bodyD - t; partZ = -t/2; }
                // Sliding doors occupy the front track zone — keep the partition behind them, like column dividers
                if (_isSlidingWardrobe) { partD = _slidingPartD; partZ = _slidingPartZ; }

                // Helper: render one content type in a sub-compartment zone (3D only)
                // subIdx: index of this sub-cell within compData.subCells (for adjacency checks)
                const _subDrawerCount = (subIdx, zoneIdx, zoneH) => {
                    const sub = (subIdx >= 0 && compData.subCells) ? compData.subCells[subIdx] : null;
                    if (sub && Array.isArray(sub.zonesDrawerCount) && zoneIdx >= 0 && sub.zonesDrawerCount[zoneIdx] > 0) {
                        return Math.max(1, Math.min(8, sub.zonesDrawerCount[zoneIdx] | 0));
                    }
                    if (sub && sub.count > 0) return Math.max(1, Math.min(8, sub.count | 0));
                    if (zoneH < 12) return 1;
                    return Math.max(1, Math.min(8, Math.floor((zoneH - 11) / 20) + 1));
                };
                // Helper: render one content type in a sub-compartment zone (3D only)
                // subIdx: index of this sub-cell within compData.subCells (for adjacency checks)
                // zoneIdx: shelf-zone index within that sub-cell (for per-zone drawer counts)
                const _renderSubContent = (subType, subCenterX, subW, zoneBottomY, zoneH, subIdx = -1, doorStyle = 'solid', zoneIdx = 0, doorHandleStyle = null) => {
                    if (!subType || subType === 'empty' || subType === 'partition') return;
                    doorStyle = doorStyle || 'solid';
                    if ((state.frontFaceStyle || 'solid') === 'profile') doorStyle = 'framed_melamine';
                    const hs = _hasIntegralPull() ? 'none' : (doorHandleStyle || _handleStyle);
                    const _subDoorMat = () => {
                        if (doorStyle === 'glass_mirror') {
                            const _mirrorIntensity = (window._hdrIntensity && window._hdrIntensity.mirror != null) ? window._hdrIntensity.mirror : 1.16;
                            if (typeof window._createHdrMirrorMaterial === 'function') {
                                return window._createHdrMirrorMaterial({ intensity: _mirrorIntensity, kind: 'mirror' });
                            }
                            const mirrorMat = new THREE.MeshStandardMaterial({
                                color: 0xffffff, metalness: 1.0, roughness: 0.0,
                                envMapIntensity: _mirrorIntensity, side: THREE.FrontSide
                            });
                            const _mirrorMap = (typeof window._hdrReflectionMap === 'function')
                                ? window._hdrReflectionMap()
                                : (window._hdrEnvMapSharp || window._hdrEnvMap);
                            if (_mirrorMap) { mirrorMat.envMap = _mirrorMap; mirrorMat.needsUpdate = true; }
                            return mirrorMat;
                        }
                        // Clone so hover / part edits never mutate the shared library material (e.g. c795/759).
                        const base = matExternal || materials['white_matte'];
                        const cloned = base.clone();
                        cloned.transparent = false;
                        cloned.opacity = 1;
                        return cloned;
                    };
                    // uvTotalW/uvIsLeft: double door — the texture spans both leaves like column doors
                    // cncHinge: hinge edge as seen from the front ('left' | 'right' | 'top') — read by the CNC export
                    const _subCreateDoorPanel = (w, h, cx, cy, z, mat, uvTotalW, uvIsLeft, cncHinge) => {
                        const mesh = createBoard(w, h, t, cx, cy, z, mat);
                        if (cncHinge) mesh.userData.cncHinge = cncHinge;
                        if (doorStyle === 'glass_mirror' && typeof window._registerRoomMirrorMesh === 'function') {
                            window._registerRoomMirrorMesh(mesh);
                        }
                        if (!isBP && mesh.material && mesh.material.map) {
                            const uv = mesh.geometry.attributes.uv;
                            const pos = mesh.geometry.attributes.position;
                            const fs = window._boxFaceSize(mesh.geometry);
                            const totalW = uvTotalW || w;
                            const uScale = totalW / h;
                            const uOffset = (1 - uScale) / 2;
                            const uStart = uvTotalW ? (uvIsLeft ? uOffset : uOffset + uScale / 2) : uOffset;
                            const uSpan = uvTotalW ? uScale / 2 : uScale;
                            for (let i = fs * 4; i < fs * 6; i++) {
                                const u0 = Math.max(0, Math.min(1, pos.getX(i) / w + 0.5));
                                const v0 = Math.max(0, Math.min(1, pos.getY(i) / h + 0.5));
                                uv.setXY(i, uStart + u0 * uSpan, v0);
                            }
                            uv.needsUpdate = true;
                        }
                        if (doorStyle === 'framed_melamine') {
                            _addFramedMelamineProfile(mesh, w, h, t, mat);
                        } else if (!isBP && doorStyle === 'solid' && cncHinge) {
                            const pull = { left: 'right', right: 'left', top: 'bottom', bottom: 'top' }[cncHinge];
                            _applyFrontDesign(mesh, _activeFrontDesign('door'), w, h, t, pull, mat);
                        }
                        _registerDoorMesh(mesh);
                        if (cncHinge && !isBP) {
                            _addHingeHardware(_buildGroup, {
                                hinge: cncHinge, w: w, h: h, cx: cx, cy: cy, cz: z,
                                doorT: t, boardT: t, bodyD: bodyD, isInset: isInset, doorGap: doorGap, isBP: isBP
                            });
                        }
                        return mesh;
                    };
                    // Touch drag target: per-zone door (sub.zonesDoorHandleStyle[z]) or merged zone door group
                    const _tagSubDoorLeaf = (panels, kind) => {
                        if (isBP) return;
                        const sub = (subIdx >= 0 && compData.subCells) ? compData.subCells[subIdx] : null;
                        const group = (!sub && _handleCtx && Array.isArray(_handleCtx.keys)) ? _handleCtx : null;
                        if (!sub && !group) return;
                        const info = { subDoor: true, kind, sub, z: zoneIdx, group, panels, door: { type: kind } };
                        panels.forEach(m => { m.userData.doorLeaf = info; });
                    };
                    const _addSubTouchIconAt = (cx, cy, fZ, w, h) => {
                        if (isBP || !window._captureTouchIcons) return;
                        if (doorStyle === 'glass_mirror' && window._showCaptureMirrorLabels && window._showCaptureMirrorLabels()) {
                            const s = Math.min(1, (w - 4) / 34, (h - 4) / 28);
                            if (s >= 0.4) {
                                const icon = window._mirrorIconSprite('door');
                                icon.scale.multiplyScalar(s);
                                const iconH = 27.6 * s;
                                const y = cy + h / 2 - iconH / 2 - Math.min(6, h * 0.06);
                                icon.position.set(cx, Math.max(cy - h / 2 + iconH / 2, y), fZ + t / 2 + 3);
                                _buildGroup.add(icon);
                                _registerDoorMesh(icon);
                            }
                            return;
                        }
                        if (window._spaceBuildSlot != null || hs !== 'touch' || doorStyle === 'glass_mirror') return;
                        const s = Math.min(1, (w - 6) / 20, (h - 6) / 26);
                        if (s < 0.45) return;
                        const icon = window._touchIconSprite();
                        icon.scale.multiplyScalar(s);
                        icon.position.set(cx, cy, fZ + t / 2 + 3);
                        _buildGroup.add(icon);
                        _registerDoorMesh(icon);
                    };
                    if (subType === 'hanging' || subType === 'sorbet') {
                        // Place near the front face so the rod is obvious in front-edit view
                        const rodZ = Math.max(0, bodyD / 2 - 10);
                        const rodLen = Math.max(4, subW - 2);
                        const rodY = zoneBottomY + Math.max(zoneH - 6, zoneH * 0.85);
                        const rodMat = new THREE.MeshStandardMaterial({
                            color: 0xc0c0c0, metalness: 0.55, roughness: 0.35,
                            emissive: 0x333333, emissiveIntensity: 0.15
                        });
                        const rod = new THREE.Mesh(new THREE.CylinderGeometry(2.0, 2.0, rodLen, 16), rodMat);
                        rod.rotation.z = Math.PI / 2;
                        rod.position.set(subCenterX, rodY, rodZ);
                        rod.name = 'subHangRod';
                        _buildGroup.add(rod);
                        if (window._DEBUG_HANG) {
                            console.log('[HANG/PARTITION] RENDER rod', {
                                subType: subType, subIdx: subIdx,
                                subCenterX: subCenterX, subW: subW,
                                zoneBottomY: zoneBottomY, zoneH: zoneH,
                                rodY: rodY, rodZ: rodZ, rodLen: rodLen
                            });
                        }
                        if (subType === 'sorbet' && zoneH > 40) {
                            // Simplified pull-down housing for sub-cell sorbet
                            const darkMat = new THREE.MeshStandardMaterial({ color: 0x111111, metalness: 0.4, roughness: 0.6 });
                            const houseW = Math.min(subW - 4, 18);
                            const house = new THREE.Mesh(new THREE.BoxGeometry(houseW, 4, 6), darkMat);
                            house.position.set(subCenterX, zoneBottomY + zoneH - 3, rodZ);
                            _buildGroup.add(house);
                        }
                    } else if (subType === 'internal_drawers') {
                        const count = _subDrawerCount(subIdx, zoneIdx, zoneH);
                        const _subSide = subCenterX < colCenterX ? 'R' : 'L';
                        const _drawerFrontGap = 8;
                        const shelfFrontZ = _isSlidingWardrobe
                            ? (bodyD / 2 - 10)
                            : (bodyD / 2 - _drawerFrontGap);
                        const cabinetBackZ = _isSlidingWardrobe
                            ? (-bodyD / 2 + 1)
                            : (-bodyD / 2 + backT);

                        _renderInternalDrawerBoxCell({
                            createBoard, matInternal,
                            centerX: subCenterX,
                            cellWidth: subW,
                            cellBottomY: zoneBottomY,
                            compH: zoneH,
                            count,
                            shelfFrontZ,
                            cabinetBackZ,
                            partIdPrefix: `drawer_sub_c${c}_r${r}_${_subSide}`,
                            group: _buildGroup, isBP,
                            handleMode: (subIdx >= 0 && compData.subCells && compData.subCells[subIdx]) ? compData.subCells[subIdx].intHandle : null,
                        });
                    } else if (subType === 'shoe_drawers') {
                        const sub = (subIdx >= 0 && compData.subCells) ? compData.subCells[subIdx] : null;
                        const zc = sub && Array.isArray(sub.zonesDrawerCount) ? (sub.zonesDrawerCount[zoneIdx] | 0) : 0;
                        const count = zc > 0 ? zc : ((sub && sub.count > 0) ? (sub.count | 0) : Math.max(1, Math.floor(zoneH / 18)));
                        const _subSide = subCenterX < colCenterX ? 'R' : 'L';
                        _renderShoeDrawerCell({
                            createBoard, matInternal, group: _buildGroup, isBP,
                            centerX: subCenterX,
                            cellWidth: subW,
                            cellBottomY: zoneBottomY,
                            compH: zoneH,
                            count: Math.max(1, Math.min(8, count)),
                            frontZ: _isSlidingWardrobe ? (bodyD / 2 - 10) : (bodyD / 2 - 3),
                            backZ: _isSlidingWardrobe ? (-bodyD / 2 + 1) : (-bodyD / 2 + backT + 0.5),
                            partIdPrefix: `shoe_sub_c${c}_r${r}_${_subSide}`,
                        });
                    } else if (subType === 'external_drawers') {
                        // Match full-cell external drawers: overlay fronts + handles + MAYA plinth cover
                        const count = _subDrawerCount(subIdx, zoneIdx, zoneH);
                        const sub = (subIdx >= 0 && compData.subCells) ? compData.subCells[subIdx] : null;

                        // Overlay fronts cover the shelf like doors (±t/2), then a small reveal.
                        let extBottomY;
                        let extTopY;
                        const zoneTop = zoneBottomY + zoneH;
                        const isBottomZone = (zoneIdx === 0 && r === 0);
                        if (isInset) {
                            extBottomY = zoneBottomY;
                            extTopY = zoneTop;
                            if (isBottomZone && col.type !== 'desk') {
                                const baseForInset = Math.max(state.plinthHeight, fo);
                                extBottomY = baseForInset + t;
                            }
                        } else {
                            extBottomY = zoneBottomY - t / 2;
                            extTopY = zoneTop + t / 2;
                            if (isBottomZone && col.type !== 'desk') {
                                const _bathRegalimBase = (state.presetId === 'bathroom' && isRegalim && fo === 0);
                                extBottomY = _bathRegalimBase
                                    ? (state.plinthHeight - t)
                                    : Math.max(state.plinthHeight, fo);
                                if (state.plinthHeight === 7 && fo === 0 && !_bathRegalimBase) extBottomY = 1.5;
                            }
                            if (isLast && zoneTop >= col.height - t - 0.6) {
                                extTopY = col.height;
                            }
                        }
                        extBottomY += doorGap / 2;
                        extTopY -= doorGap / 2;

                        const totalExtH = Math.max(2, extTopY - extBottomY);
                        const extDrawerH = (totalExtH - doorGap * (count - 1)) / count;
                        const fZ = isInset ? (bodyD / 2 - t / 2) : (bodyD / 2 + t / 2 + 0.1);

                        // Width: outer sub-cells use column overlay edges; inner edges cover half partition
                        let drawerLeft = subCenterX - subW / 2;
                        let drawerRight = subCenterX + subW / 2;
                        if (!isInset && typeof boundaryXs !== 'undefined') {
                            const numSubs = boundaryXs.length - 1;
                            if (subIdx === 0) drawerLeft = overlayLeftX;
                            else drawerLeft -= t / 2;
                            if (subIdx === numSubs - 1) drawerRight = overlayRightX;
                            else drawerRight += t / 2;
                        }
                        const drawerW = Math.max(4, drawerRight - drawerLeft - doorGap);
                        const drawerCX = (drawerLeft + drawerRight) / 2;
                        const handleStyle = (sub && sub.handleStyle) || _handleStyle;
                        for (let d = 0; d < count; d++) {
                            const dY = extBottomY + extDrawerH / 2 + d * (extDrawerH + doorGap);
                            _ppPartId = `drawer_ext_sub_c${c}_r${r}_s${subIdx}_z${zoneIdx}_d${d}`;
                            const mesh = createBoard(drawerW, extDrawerH, t, drawerCX, dY, fZ, matExternal);
                            _ppPartId = '';
                            if (typeof _registerExternalDrawerFront === 'function') _registerExternalDrawerFront(mesh);
                            if ((state.frontFaceStyle || 'solid') === 'profile') {
                                _addFramedMelamineProfile(mesh, drawerW, extDrawerH, t, matExternal);
                            }
                            if (!isBP) _addPanelHandleLocal(mesh, drawerW, extDrawerH, handleStyle, d % 2 === 1 ? 'upper' : 'lower');
                            if (!isBP && (state.frontFaceStyle || 'solid') !== 'profile') {
                                _applyFrontDesign(mesh, _activeFrontDesign('drawer'), drawerW, extDrawerH, t, 'top', matExternal);
                            }
                        }
                    } else if (subType === 'door_right' || subType === 'door_left' || subType === 'door_double') {
                        if (!state.hasDoors) return;
                        const fZ = isInset ? (bodyD/2 - t/2) : (bodyD/2 + t/2 + 0.1);
                        // Default: extend ±t/2 over zone edges (same as before)
                        let doorBottomY = zoneBottomY - t / 2;
                        let doorTopY = zoneBottomY + zoneH + t / 2;
                        // Bottom zone: cover צוקל like column doors / sub external_drawers (MAYA floor doors)
                        const isBottomZone = (zoneIdx === 0 && r === 0);
                        if (isBottomZone && col.type !== 'desk') {
                            if (isInset) {
                                const baseForInset = Math.max(state.plinthHeight, fo);
                                doorBottomY = baseForInset + t + doorGap / 2;
                            } else {
                                const _bathRegalimBase = (state.presetId === 'bathroom' && isRegalim && fo === 0);
                                let baseY = _bathRegalimBase
                                    ? (state.plinthHeight - t)
                                    : Math.max(state.plinthHeight, fo);
                                if (state.plinthHeight === 7 && fo === 0 && !_bathRegalimBase) baseY = 1.5;
                                doorBottomY = baseY + doorGap / 2;
                            }
                        }
                        if (!isInset) {
                            // Same edges as column overlay doors: reveal at shelves, flush with the top
                            const zoneTop = zoneBottomY + zoneH;
                            if (isLast && zoneTop >= col.height - t - 0.6) doorTopY = col.height - doorGap / 2;
                            else doorTopY -= doorGap / 2;
                            if (!isBottomZone || col.type === 'desk') doorBottomY += doorGap / 2;
                        } else {
                            // Inset: inside the clear opening, like column inset doors
                            doorTopY = zoneBottomY + zoneH - doorGap / 2;
                            if (!isBottomZone || col.type === 'desk') doorBottomY = zoneBottomY + doorGap / 2;
                        }
                        if (state.desk && state.desk.mergeDrawers && (col.compartments || []).some(cp => cp && cp.mergeWithDesk)) {
                            const _dT = (typeof window._deskSurfaceThickness === 'function') ? window._deskSurfaceThickness(true) : 1.7;
                            const _bandTop = state.desk.height;
                            const _bandBot = state.desk.height - _dT - (state.desk.drawerHeight || 12);
                            if ((doorBottomY + doorTopY) / 2 < (_bandTop + _bandBot) / 2) doorTopY = Math.min(doorTopY, _bandBot - doorGap / 2);
                            else doorBottomY = Math.max(doorBottomY, _bandTop + doorGap / 2);
                        }
                        const doorH = Math.max(2, doorTopY - doorBottomY);
                        const doorY = (doorBottomY + doorTopY) / 2;
                        const doorMat = _subDoorMat();
                        const _addSubTouchIcon = (cx, w) => _addSubTouchIconAt(cx, doorY, fZ, w, doorH);
                        if (subType === 'door_double') {
                            const halfW = isInset ? (subW - 2 * doorGap) / 2 : (subW + t) / 2;
                            const leafOff = isInset ? (halfW + doorGap) / 2 : halfW / 2;
                            const lCX = subCenterX - leafOff;
                            const rCX = subCenterX + leafOff;
                            _tagSubDoorLeaf([
                                _subCreateDoorPanel(halfW, doorH, lCX, doorY, fZ, doorMat, halfW * 2, true, 'left'),
                                _subCreateDoorPanel(halfW, doorH, rCX, doorY, fZ, doorMat, halfW * 2, false, 'right')
                            ], 'double');
                            _addSubTouchIcon(lCX, halfW);
                            _addSubTouchIcon(rCX, halfW);
                            if (!isBP) {
                                const hz = fZ + t / 2 + 1.5;
                                if (hs === 'riding') {
                                    _addRidingDoorHandle(_buildGroup, subCenterX, doorY, fZ + t / 2, doorH);
                                } else if (hs === 'pipe' && _isHalfMoonHandle()) {
                                    const hm = _handleMat3D();
                                    _registerDoorMesh(_placeHalfMoon(_buildGroup, hm, subCenterX, doorY, fZ + t / 2, 'left'));
                                    _registerDoorMesh(_placeHalfMoon(_buildGroup, hm, subCenterX, doorY, fZ + t / 2, 'right'));
                                } else if (hs === 'pipe') {
                                const handleH = Math.min(doorH * 0.35, 12);
                                    const handleMatD = _handleMat3D();
                                const hL = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, handleH, 12), handleMatD);
                                    hL.position.set(lCX + halfW * 0.35, doorY, hz);
                                _buildGroup.add(hL);
                                    _registerDoorMesh(hL);
                                const hR = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, handleH, 12), handleMatD);
                                    hR.position.set(rCX - halfW * 0.35, doorY, hz);
                                _buildGroup.add(hR);
                                    _registerDoorMesh(hR);
                                }
                            }
                        } else {
                            const doorW = isInset ? subW - doorGap : subW + t;
                            _tagSubDoorLeaf([_subCreateDoorPanel(doorW, doorH, subCenterX, doorY, fZ, doorMat, undefined, undefined,
                                subType === 'door_right' ? 'right' : 'left')], 'single');
                            _addSubTouchIcon(subCenterX, doorW);
                            if (!isBP) {
                                const hz = fZ + t / 2 + 1.5;
                                if (hs === 'riding') {
                                    const seamX = subType === 'door_right'
                                        ? subCenterX - doorW / 2
                                        : subCenterX + doorW / 2;
                                    _addRidingDoorHandle(_buildGroup, seamX, doorY, fZ + t / 2, doorH);
                                } else if (hs === 'pipe' && doorStyle !== 'glass_mirror' && _isHalfMoonHandle()) {
                                    // door_right: hinge on the right, opening edge (and pull) on the left
                                    const isRight = subType === 'door_right';
                                    const edgeX = isRight ? subCenterX - doorW / 2 : subCenterX + doorW / 2;
                                    _registerDoorMesh(_placeHalfMoon(_buildGroup, _handleMat3D(), edgeX, doorY, fZ + t / 2, isRight ? 'right' : 'left'));
                                } else if (hs === 'pipe' && doorStyle !== 'glass_mirror') {
                                const isRight = subType === 'door_right';
                                const handleX = isRight ? subCenterX - subW * 0.35 : subCenterX + subW * 0.35;
                                const handleMesh = new THREE.Mesh(
                                    new THREE.CylinderGeometry(0.5, 0.5, Math.min(doorH * 0.35, 12), 12),
                                        _handleMat3D()
                                );
                                    handleMesh.position.set(handleX, doorY, hz);
                                _buildGroup.add(handleMesh);
                                    _registerDoorMesh(handleMesh);
                                }
                            }
                        }
                    } else if (subType === 'door_flap') {
                        if (!state.hasDoors) return;
                        const fZ = isInset ? (bodyD/2 - t/2) : (bodyD/2 + t/2 + 0.1);
                        let flapBottomY = zoneBottomY - t / 2;
                        let flapTopY = zoneBottomY + zoneH + t / 2;
                        const isBottomZoneFlap = (zoneIdx === 0 && r === 0);
                        if (isBottomZoneFlap && col.type !== 'desk') {
                            if (isInset) {
                                const baseForInset = Math.max(state.plinthHeight, fo);
                                flapBottomY = baseForInset + t + doorGap / 2;
                            } else {
                                const _bathRegalimBase = (state.presetId === 'bathroom' && isRegalim && fo === 0);
                                let baseY = _bathRegalimBase
                                    ? (state.plinthHeight - t)
                                    : Math.max(state.plinthHeight, fo);
                                if (state.plinthHeight === 7 && fo === 0 && !_bathRegalimBase) baseY = 1.5;
                                flapBottomY = baseY + doorGap / 2;
                            }
                        }
                        if (isInset) {
                            flapTopY = zoneBottomY + zoneH - doorGap / 2;
                            if (!isBottomZoneFlap || col.type === 'desk') flapBottomY = zoneBottomY + doorGap / 2;
                        }
                        const flapH = Math.max(2, flapTopY - flapBottomY);
                        const flapY = (flapBottomY + flapTopY) / 2;
                        const flapW = isInset ? subW - doorGap : subW + t;
                        _tagSubDoorLeaf([_subCreateDoorPanel(flapW, flapH, subCenterX, flapY, fZ, _subDoorMat(), undefined, undefined, 'top')], 'flap');
                        _addSubTouchIconAt(subCenterX, flapY, fZ, flapW, flapH);
                        if (!isBP && doorStyle !== 'glass_mirror') {
                            const hz = fZ + t / 2 + 1.5;
                            if (hs === 'pipe' && _isHalfMoonHandle()) {
                                _registerDoorMesh(_placeHalfMoon(_buildGroup, _handleMat3D(), subCenterX, flapBottomY, fZ + t / 2, 'up'));
                            } else if (hs === 'pipe') {
                                const handleL = Math.min(15, Math.max(6, flapW - 8));
                                const handleMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, handleL, 16), _handleMat3D());
                                handleMesh.rotation.z = Math.PI / 2;
                                handleMesh.position.set(subCenterX, flapBottomY + 4, hz);
                                _buildGroup.add(handleMesh);
                                _registerDoorMesh(handleMesh);
                            } else if (hs === 'riding') {
                                const barLen = Math.min(RIDING_HANDLE_LEN, Math.max(8, flapW - 4));
                                const bar = new THREE.Mesh(new THREE.BoxGeometry(barLen, 0.8, 0.8), _ridingHandleMat());
                                bar.position.set(subCenterX, flapBottomY + 0.6, hz);
                                _buildGroup.add(bar);
                                _registerDoorMesh(bar);
                            }
                        }
                    } else if (subType === 'honeycomb' || subType === 'open_cell' || subType === 'side_open_cell') {
                        // Rendered like open_cell: use matOpenCell, proper frame
                        // Skip shared inner side wall when adjacent sub-cell is also honeycomb (merge into one unit)
                        const _isHoneyZoneType = (tp) => tp === 'honeycomb' || tp === 'open_cell' || tp === 'side_open_cell';
                        const _subZoneTypeAt = (sIdx, zIdx) => {
                            const s = compData.subCells && compData.subCells[sIdx];
                            if (!s) return '';
                            if (Array.isArray(s.zonesType) && zIdx >= 0 && zIdx < s.zonesType.length && s.zonesType[zIdx] != null && s.zonesType[zIdx] !== '') {
                                return s.zonesType[zIdx];
                            }
                            return s.type || '';
                        };
                        let honeyPaintIdx = Math.max(0, subIdx);
                        if (subIdx >= 0 && compData.subCells) {
                            while (honeyPaintIdx > 0) {
                                if (!_isHoneyZoneType(_subZoneTypeAt(honeyPaintIdx - 1, zoneIdx))) break;
                                honeyPaintIdx--;
                            }
                        }
                        if (!_ppPartId) {
                            _ppPartId = subIdx < 0
                                ? `opencell_sub_c${c}_r${r}_merged`
                                : `opencell_sub_c${c}_r${r}_s${honeyPaintIdx}`;
                        }
                        const innerT = t;
                        const frameY = zoneBottomY + zoneH / 2;
                        // Sliding: cubby frames stay behind the door track, same as column cubbies
                        const _honeyD = _isSlidingWardrobe ? Math.max(t, bodyD - 12) : (bodyD - 2);
                        const _honeyZ = _isSlidingWardrobe ? -4 : 1;
                        // Top board
                        createBoard(subW, innerT, _honeyD, subCenterX, zoneBottomY + zoneH - innerT / 2, _honeyZ, matOpenCell);
                        // Bottom board (desk color when merged with a standalone corner desk)
                        const _cuSubDeskMat = (zoneIdx === 0) ? _cuMergedBoardMat(c, 'cubby', r) : null;
                        if (!_cuSubDeskMat) {
                        createBoard(subW, innerT, _honeyD, subCenterX, zoneBottomY + innerT / 2, _honeyZ, matOpenCell);
                        }
                        // Back panel
                        createBoard(subW - 2 * innerT, zoneH - 2 * innerT, 0.5, subCenterX, frameY, -bodyD / 2 + 0.6, matOpenCell);
                        // Side walls — skip shared wall when adjacent sub-cell is also honeycomb (merge)
                        const lastSi = boundaryXs.length - 2;
                        const _leftNeighborIsHoney = (subIdx > 0) && _isHoneyZoneType(_subZoneTypeAt(subIdx - 1, zoneIdx));
                        const _rightNeighborIsHoney = (subIdx >= 0) && (subIdx < lastSi) && _isHoneyZoneType(_subZoneTypeAt(subIdx + 1, zoneIdx));
                        let skipLeft = _leftNeighborIsHoney;
                        let skipRight = _rightNeighborIsHoney;
                        // side_open_cell: omit the outer frame wall where the carcass is punched open
                        if (subType === 'side_open_cell') {
                            const leftNeighbor = state.columns[c - 1];
                            const rightNeighbor = state.columns[c + 1];
                            const opensLeft = c === 0
                                || (leftNeighbor && leftNeighbor.height <= zoneBottomY + 0.5)
                                || (leftNeighbor && (leftNeighbor.floorOffset || 0) > zoneBottomY + 0.5);
                            const opensRight = c === state.columns.length - 1
                                || (rightNeighbor && rightNeighbor.height <= zoneBottomY + 0.5)
                                || (rightNeighbor && (rightNeighbor.floorOffset || 0) > zoneBottomY + 0.5);
                            const colLeftEdge = colCenterX - col.width / 2;
                            const colRightEdge = colCenterX + col.width / 2;
                            const touchesLeft = subIdx === 0 || (subIdx < 0 && (subCenterX - subW / 2) <= colLeftEdge + t);
                            const touchesRight = subIdx === lastSi || (subIdx < 0 && (subCenterX + subW / 2) >= colRightEdge - t);
                            const openDir = _pickSideOpenDir(c, opensLeft, opensRight);
                            if (openDir === 'left' && touchesLeft) skipLeft = true;
                            if (openDir === 'right' && touchesRight) skipRight = true;
                        }
                        if (!skipLeft) {
                            createBoard(innerT, zoneH - 2 * innerT, _honeyD, subCenterX - subW / 2 + innerT / 2, frameY, _honeyZ, matOpenCell);
                        }
                        if (!skipRight) {
                            createBoard(innerT, zoneH - 2 * innerT, _honeyD, subCenterX + subW / 2 - innerT / 2, frameY, _honeyZ, matOpenCell);
                        }
                        _ppPartId = '';
                    }
                };

                // Build boundary X positions: [colLeft, partX0, partX1, ..., colRight]
                const boundaryXs = [colLeft, ...partitions.map(px => colLeft + col.width * px), colLeft + col.width];

                // Inset fronts: a partition with fronts (external drawers / doors) on both sides is part
                // of the visible front frame → flush with the carcass front, in body color.
                const _isFrontType = (ft) => ft === 'external_drawers' || ft === 'door_right' || ft === 'door_left'
                    || ft === 'door_double' || ft === 'door_flap';
                const _groupsOf = (si) => (compData.zoneDoorGroups || []).filter(g => g && Array.isArray(g.keys)
                    && g.keys.some(k => parseInt(String(k).split(':')[0], 10) === si));
                const _subAllFronted = (si) => {
                    const sub = compData.subCells && compData.subCells[si];
                    if (!sub) return false;
                    const zones = (Array.isArray(sub.zonesType) && sub.zonesType.length) ? sub.zonesType : [sub.type];
                    const groups = _groupsOf(si);
                    return zones.every((zt, z) => {
                        if (_isFrontType(zt)) return true;
                        if (Array.isArray(sub.zonesDoor) && _isFrontType(sub.zonesDoor[z])) return true;
                        const g = groups.find(gr => gr.keys.includes(si + ':' + z));
                        return !!(g && _isFrontType(g.type));
                    });
                };
                const _coveredByColDoor = isHiddenByDoor(compCenterY);
                // A merged door spanning both sides covers the partition → keep it inside
                const _frontSpansPartition = (pi) => _groupsOf(pi).some(g => _isFrontType(g.type)
                    && g.keys.some(k => parseInt(String(k).split(':')[0], 10) === pi + 1));

                // Draw N partition boards + push drag handles
                partitions.forEach((px, pi) => {
                    const partX = colLeft + col.width * px;
                    const ocBlk = (myBlocks || []).find(b => r >= b.startR && r <= b.endR);
                    if (ocBlk && ocBlk.paintId) _ppPartId = ocBlk.paintId;
                    if (isBP) {
                        createBoard(t, compH, 0, partX, compCenterY, 0);
                    } else if (!_isSlidingWardrobe && isInset && partMat === matInternal && !_coveredByColDoor
                        && _subAllFronted(pi) && _subAllFronted(pi + 1) && !_frontSpansPartition(pi)) {
                        createBoard(t, compH, bodyD - 1, partX, compCenterY, 0.5, matBody).userData.cncRole = 'PARTITION';
                    } else {
                        createBoard(t, compH, partD, partX, compCenterY, partZ, partMat).userData.cncRole = 'PARTITION';
                    }
                    _ppPartId = '';
                    if (!isBP) {
                        dragHandlesData.partitions.push({ colIndex: c, rowIndex: r, partIdx: pi, x: partX, y: compCenterY, comp: compData });
                    }
                });

                // Blueprint: width labels for each sub-cell
                if (isBP) {
                    for (let si = 0; si < boundaryXs.length - 1; si++) {
                        const x1 = boundaryXs[si] + (si === 0 ? 0 : t/2);
                        const x2 = boundaryXs[si+1] - (si === boundaryXs.length - 2 ? 0 : t/2);
                        const subW = x2 - x1;
                        const subCX = (x1 + x2) / 2;
                        state.bpData.push({ type: 'width', val: Math.round(subW), x: subCX, y: compCenterY, halfW: subW / 2, isSubCell: true });
                    }
                }

                // Draw sub-cell shelves and content (N+1 sub-cells)
                if (compData.subCells && (compData.type !== 'open_cell' && compData.type !== 'side_open_cell')) {
                    const _isDoorTypeEng = (t) => !!(t && (t === 'door_right' || t === 'door_left' || t === 'door_double' || t === 'door_flap'));
                    const _ensureZoneDoorSplitEng = (sub) => {
                        if (!sub) return;
                        if (!Array.isArray(sub.zonesType)) sub.zonesType = [sub.type || 'empty'];
                        if (!Array.isArray(sub.zonesDoor)) sub.zonesDoor = [];
                        const n = Math.max(sub.zonesType.length, sub.zonesDoor.length, 1);
                        while (sub.zonesType.length < n) sub.zonesType.push('empty');
                        while (sub.zonesDoor.length < n) sub.zonesDoor.push('empty');
                        for (let zi = 0; zi < n; zi++) {
                            const t = sub.zonesType[zi];
                            if (_isDoorTypeEng(t)) {
                                if (!_isDoorTypeEng(sub.zonesDoor[zi])) sub.zonesDoor[zi] = t;
                                sub.zonesType[zi] = 'empty';
                            }
                            if (sub.zonesType[zi] === 'partition') sub.zonesType[zi] = 'empty';
                        }
                        if (_isDoorTypeEng(sub.type)) {
                            if (!_isDoorTypeEng(sub.zonesDoor[0])) sub.zonesDoor[0] = sub.type;
                            sub.type = 'empty';
                        }
                    };
                    const _interiorAtEng = (sub, z) => {
                        _ensureZoneDoorSplitEng(sub);
                        if (!sub) return 'empty';
                        let t = (Array.isArray(sub.zonesType) && sub.zonesType[z] != null && sub.zonesType[z] !== '')
                            ? sub.zonesType[z]
                            : ((sub.shelves || 0) <= 0 ? (sub.type || 'empty') : 'empty');
                        if (t === 'partition' || _isDoorTypeEng(t)) t = 'empty';
                        return t || 'empty';
                    };
                    const _doorAtEng = (sub, z) => {
                        _ensureZoneDoorSplitEng(sub);
                        if (!sub || !Array.isArray(sub.zonesDoor)) return 'empty';
                        const t = sub.zonesDoor[z];
                        return _isDoorTypeEng(t) ? t : 'empty';
                    };
                    const _parseSubKeyEng = (key) => {
                        const parts = String(key).split(':');
                        return { si: parseInt(parts[0], 10), z: parseInt(parts[1] || '0', 10) };
                    };
                    const _subZoneYBounds = (sub, z) => {
                        const numShelves = (sub && sub.shelves) || 0;
                        const compTopY = prevY + compH;
                        if (numShelves <= 0) return { bottomY: prevY, topY: compTopY, h: compH };
                        let subShelvesY = [];
                        if (Array.isArray(sub.shelvesY) && sub.shelvesY.length === numShelves) {
                            subShelvesY = sub.shelvesY;
                        } else {
                            const zoneH = compH / (numShelves + 1);
                            for (let s = 1; s <= numShelves; s++) subShelvesY.push(prevY + zoneH * s);
                        }
                        const rawBounds = [prevY, ...subShelvesY, compTopY];
                        const clearBounds = rawBounds.map((y, i) => {
                            if (i === 0 || i === rawBounds.length - 1) return y;
                            return y + t / 2;
                        });
                        const zoneBottomY = clearBounds[z];
                        const zoneTopY = (z < subShelvesY.length) ? rawBounds[z + 1] - t / 2 : compTopY;
                        return { bottomY: zoneBottomY, topY: zoneTopY, h: zoneTopY - zoneBottomY };
                    };
                    const _keyInDoorGroup = (si, z) => {
                        const k = `${si}:${z}`;
                        return (compData.zoneDoorGroups || []).some(g => g.keys.includes(k));
                    };
                    // Column overlay door already covers this compartment — skip per-zone doors
                    const _coveredByColumnDoor = !!(col.doors && col.doors.some(function(d) {
                        return r >= d.startRow && r <= d.endRow && d.type && d.type !== 'empty';
                    }));
                    const _subZoneIsHoneycomb = (si, z) => {
                        const sub = compData.subCells[si];
                        if (!sub) return false;
                        const zoneKey = `${si}:${z}`;
                        const grp = (compData.zoneDoorGroups || []).find(g => g.keys.includes(zoneKey));
                        if (grp) return grp.type === 'honeycomb' || grp.type === 'open_cell' || grp.type === 'side_open_cell';
                        const zoneType = _interiorAtEng(sub, z);
                        return zoneType === 'honeycomb' || zoneType === 'open_cell' || zoneType === 'side_open_cell';
                    };

                    for (let si = 0; si < boundaryXs.length - 1; si++) {
                        const sub = compData.subCells[si];
                        if (!sub) continue;
                        _ensureZoneDoorSplitEng(sub);
                        const x1 = boundaryXs[si] + (si === 0 ? 0 : t/2);
                        const x2 = boundaryXs[si+1] - (si === boundaryXs.length - 2 ? 0 : t/2);
                        const subW = x2 - x1;
                        const subCenterX = (x1 + x2) / 2;
                        const numShelves = sub.shelves || 0;

                        // Build actual shelf Y positions — use stored shelvesY or distribute evenly
                        let subShelvesY = [];
                        if (Array.isArray(sub.shelvesY) && sub.shelvesY.length === numShelves) {
                            subShelvesY = sub.shelvesY;
                        } else if (numShelves > 0) {
                            const zoneH = compH / (numShelves + 1);
                            for (let s = 1; s <= numShelves; s++) subShelvesY.push(prevY + zoneH * s);
                            sub.shelvesY = subShelvesY;
                        }

                        // Push per-zone sub-cell + buttons for UI overlay
                        if (!isBP && _isActiveWingBuild) {
                            const compTopY = prevY + compH;
                            const zoneBounds = [prevY, ...subShelvesY, compTopY];
                            const numZones = zoneBounds.length - 1;
                            // Ensure zonesType / zonesDoor arrays are sized correctly
                            if (!Array.isArray(sub.zonesType) || sub.zonesType.length !== numZones) {
                                const prev = Array.isArray(sub.zonesType) ? sub.zonesType.slice() : [];
                                sub.zonesType = Array.from({ length: numZones }, (_, z) => {
                                    const t = prev[z] != null && prev[z] !== '' ? prev[z] : (sub.type || 'empty');
                                    return _isDoorTypeEng(t) || t === 'partition' ? 'empty' : t;
                                });
                            }
                            if (!Array.isArray(sub.zonesDoor) || sub.zonesDoor.length !== numZones) {
                                const prevD = Array.isArray(sub.zonesDoor) ? sub.zonesDoor.slice() : [];
                                sub.zonesDoor = Array.from({ length: numZones }, (_, z) =>
                                    _isDoorTypeEng(prevD[z]) ? prevD[z] : 'empty'
                                );
                            }
                            for (let z = 0; z < numZones; z++) {
                                const zoneCenterY = (zoneBounds[z] + zoneBounds[z + 1]) / 2;
                                const zoneKey = `${si}:${z}`;
                                const doorGrp = (compData.zoneDoorGroups || []).find(g => g.keys.includes(zoneKey));
                                let btnSubType = _interiorAtEng(sub, z);
                                if (btnSubType === 'empty') btnSubType = _doorAtEng(sub, z);
                                if (doorGrp) btnSubType = doorGrp.type;
                                // Clear inner height of this cubby (matches shelf half-board trim)
                                const zBot = (z === 0) ? zoneBounds[0] : (zoneBounds[z] + t / 2);
                                const zTop = (z === numZones - 1) ? zoneBounds[numZones] : (zoneBounds[z + 1] - t / 2);
                                const zoneClearH = Math.max(0, zTop - zBot);
                                state.dimData.push({
                                    isSubCellBtn: true,
                                    colIndex: c, rowIndex: r, subCellIdx: si,
                                    zoneIdx: z, numZones,
                                    x: subCenterX, y: zoneCenterY,
                                    h: Math.round(zoneClearH),
                                    subType: btnSubType
                                });
                            }
                            // Partition sub-cell widths — top of cabinet (like column widths) for top cell
                            state.dimData.push({
                                isPartSubWidth: true,
                                colIndex: c, rowIndex: r, subCellIdx: si,
                                x: subCenterX,
                                y: isLast ? (col.height + 8) : (compTopY + 6),
                                h: Math.round(subW)
                            });
                            // Push drag handles for each sub-cell shelf
                            for (let s = 0; s < subShelvesY.length; s++) {
                                dragHandlesData.vertical.push({
                                    colIndex: c, rowIndex: r, subCellIdx: si, subShelfIdx: s,
                                    x: subCenterX, y: subShelvesY[s],
                                    isSubCellShelf: true
                                });
                            }
                        }

                        if (numShelves > 0) {
                            for (let s = 0; s < subShelvesY.length; s++) {
                                const shelfInHoneycomb = _subZoneIsHoneycomb(si, s) || _subZoneIsHoneycomb(si, s + 1);
                                const shelfMat = shelfInHoneycomb ? matOpenCell : matInternal;
                                // Sliding shelves match column shelves: 10cm door zone, then the usual 2cm shelf setback
                                const subD = _isSlidingWardrobe
                                    ? Math.max(t, bodyD - 12)
                                    : (shelfInHoneycomb
                                        ? Math.max(t, bodyD - 2)
                                        : Math.max(t, bodyD - 2 - _shelfFrontSetback));
                                const shelfZ = _isSlidingWardrobe
                                    ? (shelfInHoneycomb ? -4 : -6)
                                    : (shelfInHoneycomb ? 1 : -_shelfFrontSetback / 2);
                                if (shelfInHoneycomb) {
                                    let honeyPaintIdx = si;
                                    while (honeyPaintIdx > 0 && (
                                        _subZoneIsHoneycomb(honeyPaintIdx - 1, s) ||
                                        _subZoneIsHoneycomb(honeyPaintIdx - 1, s + 1)
                                    )) honeyPaintIdx--;
                                    _ppPartId = `opencell_sub_c${c}_r${r}_s${honeyPaintIdx}`;
                                } else {
                                    _ppPartId = `shelf_sub_c${c}_r${r}_s${si}_${s}`;
                                }
                                const subShelfMesh = createBoard(subW, t, subD, subCenterX, subShelvesY[s], shelfZ, shelfMat);
                                if (!isBP && subShelfMesh) {
                                    subShelfMesh.userData.shelfRef = {
                                        colIndex: c,
                                        rowIndex: r,
                                        subCellIdx: si,
                                        subShelfIdx: s,
                                        isSub: true
                                    };
                                    // Ensure pickable even if partId path skipped
                                    if (!subShelfMesh.userData.partId) {
                                        subShelfMesh.userData.partId = _ppPartId;
                                        window.partMeshes.push(subShelfMesh);
                                    }
                                    _registerShelfPickMesh(subShelfMesh, subW, t, subD);
                                }
                                _ppPartId = '';
                            }
                            if (!isBP) {
                                const compTopY = prevY + compH;
                                // Adjust zone bounds to clear space (inside shelf boards):
                                // bottom of zone = shelf center + t/2, top of zone = next shelf center - t/2
                                const rawBounds = [prevY, ...subShelvesY, compTopY];
                                const clearBounds = rawBounds.map((y, i) => {
                                    if (i === 0) return y;                    // compartment bottom — no adjustment
                                    if (i === rawBounds.length - 1) return y; // compartment top — no adjustment
                                    return y + t / 2;                         // shelf center → top of shelf board
                                });
                                for (let z = 0; z < clearBounds.length - 1; z++) {
                                    const zoneBottomY = clearBounds[z];
                                    const zoneTopY = (z < subShelvesY.length)
                                        ? rawBounds[z + 1] - t / 2
                                        : compTopY;
                                    const zoneH = zoneTopY - zoneBottomY;
                                    if (zoneH <= 0) {
                                        if (window._DEBUG_HANG) console.warn('[HANG/PARTITION] SKIP zoneH<=0', { si: si, z: z, zoneBottomY: zoneBottomY, zoneTopY: zoneTopY });
                                        continue;
                                    }
                                    // Interior (hanging/drawers/…) always — even when a door covers the front
                                    const interiorType = _interiorAtEng(sub, z);
                                    if (interiorType && interiorType !== 'empty') {
                                        _handleCtx = sub;
                                        _renderSubContent(interiorType, subCenterX, subW, zoneBottomY, zoneH, si, 'solid', z);
                                        _handleCtx = null;
                                    }
                                    // Per-zone door only if not part of a merged door group
                                    // and not already covered by a column-level overlay door
                                    if (!_coveredByColumnDoor && !_keyInDoorGroup(si, z)) {
                                        const doorType = _doorAtEng(sub, z);
                                        if (doorType && doorType !== 'empty') {
                                            let zoneStyle = (Array.isArray(sub.zonesDoorStyle) && sub.zonesDoorStyle[z]) ? sub.zonesDoorStyle[z] : 'solid';
                                            if ((state.frontFaceStyle || 'solid') === 'profile') zoneStyle = 'framed_melamine';
                                            const zoneHandle = (Array.isArray(sub.zonesDoorHandleStyle) && sub.zonesDoorHandleStyle[z]) || null;
                                            _handleCtx = _zoneDoorHandleCtx(sub, z);
                                            _renderSubContent(doorType, subCenterX, subW, zoneBottomY, zoneH, si, zoneStyle, z, zoneHandle);
                                            _handleCtx = null;
                                        }
                                    }
                                }
                            }
                        } else if (!isBP) {
                            const interiorType = _interiorAtEng(sub, 0);
                            if (interiorType && interiorType !== 'empty') {
                                _handleCtx = sub;
                                _renderSubContent(interiorType, subCenterX, subW, prevY, compH, si, 'solid', 0);
                                _handleCtx = null;
                            }
                            if (!_coveredByColumnDoor && !_keyInDoorGroup(si, 0)) {
                                const doorType = _doorAtEng(sub, 0);
                                if (doorType && doorType !== 'empty') {
                                    let zoneStyle = (Array.isArray(sub.zonesDoorStyle) && sub.zonesDoorStyle[0]) ? sub.zonesDoorStyle[0] : 'solid';
                                    if ((state.frontFaceStyle || 'solid') === 'profile') zoneStyle = 'framed_melamine';
                                    const zoneHandle = (Array.isArray(sub.zonesDoorHandleStyle) && sub.zonesDoorHandleStyle[0]) || null;
                                    _handleCtx = _zoneDoorHandleCtx(sub, 0);
                                    _renderSubContent(doorType, subCenterX, subW, prevY, compH, si, zoneStyle, 0, zoneHandle);
                                    _handleCtx = null;
                                }
                            }
                        }
                    }

                    // Merged doors / honeycomb spanning multiple sub-cell zones
                    if (!isBP && !_coveredByColumnDoor && Array.isArray(compData.zoneDoorGroups)) {
                        compData.zoneDoorGroups.forEach(group => {
                            if (!group || !group.keys || !group.keys.length || !group.type) return;
                            let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
                            group.keys.forEach(key => {
                                const { si, z } = _parseSubKeyEng(key);
                                const sub = compData.subCells[si];
                                if (!sub || si < 0 || si >= boundaryXs.length - 1) return;
                                const x1 = boundaryXs[si] + (si === 0 ? 0 : t / 2);
                                const x2 = boundaryXs[si + 1] - (si === boundaryXs.length - 2 ? 0 : t / 2);
                                const yb = _subZoneYBounds(sub, z);
                                if (yb.h <= 0) return;
                                minX = Math.min(minX, x1);
                                maxX = Math.max(maxX, x2);
                                minY = Math.min(minY, yb.bottomY);
                                maxY = Math.max(maxY, yb.topY);
                            });
                            if (!isFinite(minX) || maxY - minY <= 0 || maxX - minX <= 0) return;
                            const spanW = maxX - minX;
                            const spanH = maxY - minY;
                            const centerX = (minX + maxX) / 2;
                            if (group.type === 'honeycomb' || group.type === 'open_cell' || group.type === 'side_open_cell') {
                                _ppPartId = `opencell_sub_c${c}_r${r}_g${String(group.keys[0]).replace(/[^a-zA-Z0-9_]/g, '_')}`;
                            }
                            _handleCtx = group;
                            let _grpStyle = group.style || 'solid';
                            if ((state.frontFaceStyle || 'solid') === 'profile') _grpStyle = 'framed_melamine';
                            _renderSubContent(group.type, centerX, spanW, minY, spanH, -1, _grpStyle, 0, group.handleStyle || null);
                            _handleCtx = null;
                            _ppPartId = '';
                        });
                    }
                }
            }
            // ==========================================

            _ledRowY.push([prevY, topY]);
            prevY = isLast ? col.height : div.y + div.thick/2;
        }

        if (!isBP && Array.isArray(col.leds) && col.leds.length) {
            col.leds.forEach(g => {
                const bot = _ledRowY[g.startRow];
                const top = _ledRowY[Math.min(g.endRow, _ledRowY.length - 1)];
                if (!bot || !top) return;
                // Open cells have their own side boards inside the column walls
                const inOpenCell = (col.compartments || []).slice(g.startRow, g.endRow + 1)
                    .some(cp => cp && (cp.type === 'open_cell' || cp.type === 'side_open_cell'));
                _addLedPair(bot[0], top[1], col.width / 2 - (inOpenCell ? t : 0));
            });
        }

        if (state.hasDoors && col.doors && col.doors.length > 0 && !isBP) {
            // For side wings, clip doors so they don't extend into the hidden zone
            // behind the center cabinet. This applies in both edit mode and free 3D mode.
            // Red line is at: left wing → lineX = wingW/2 - centerD (clip right edge)
            //                 right wing → lineX = -wingW/2 + centerD (clip left edge)
            let _doorOverlayLeftX = overlayLeftX;
            let _doorOverlayRightX = overlayRightX;
            // Determine if this wing is a side wing (has hidden zone).
            // Upper units use wingId like "upperUnit_center" / "upperUnit_left" — clip against the
            // PARENT wing, otherwise center upper units are wrongly treated as side wings and
            // doors get clipped (partial coverage or invisible on some cells).
            // Center builds into cabinetGroup without userData.wingId — fall back to _ppWingId
            // so front-wing corner clipping still runs on the center cabinet.
            const _thisWingId = (_buildGroup && _buildGroup.userData && _buildGroup.userData.wingId)
                || _ppWingId
                || null;
            const _thisWingData = _thisWingId ? state.wings[_thisWingId] : null;
            const _isUpperUnitWing = !!( _thisWingId && String(_thisWingId).startsWith('upperUnit_') );
            const _clipWingId = _isUpperUnitWing
                ? ((_thisWingData && _thisWingData._parentWingId) || String(_thisWingId).replace(/^upperUnit_/, '') || 'center')
                : _thisWingId;
            const _clipWingData = _clipWingId ? state.wings[_clipWingId] : null;
            const _clipWingPos = _clipWingData ? (_clipWingData.wingPosition || 'side') : null;
            if (_clipWingId && _clipWingId !== 'center' && _clipWingPos === 'side') {
                const _cwData = state.wings.center;
                const _centerD = _cwData ? _cwData.depth : state.depth;
                const _wingW = state.width;
                const _isLeftWing = (_clipWingId === 'left');
                const _lineX = _isLeftWing ? (_wingW / 2 - _centerD) : (-_wingW / 2 + _centerD);
                if (_isLeftWing) {
                    // Hidden zone is to the RIGHT of _lineX — clip door's right edge
                    _doorOverlayRightX = Math.min(_doorOverlayRightX, _lineX);
                } else {
                    // Hidden zone is to the LEFT of _lineX — clip door's left edge
                    _doorOverlayLeftX = Math.max(_doorOverlayLeftX, _lineX);
                }
            } else if (_clipWingId === 'center') {
                // Center cabinet with a front wing: clip doors on the corner column
                // Right front wing covers the RIGHT edge → clip rightmost column's door right edge
                // Left front wing covers the LEFT edge → clip leftmost column's door left edge
                const _rightWing = state.wings.right;
                const _leftWing  = state.wings.left;
                const _rightIsFront = _rightWing && (_rightWing.wingPosition || 'side') === 'front';
                const _leftIsFront  = _leftWing  && (_leftWing.wingPosition  || 'side') === 'front';
                const _wingW = state.width;
                if (_rightIsFront) {
                    const _frontD = _rightWing.depth || state.depth;
                    const _lineX = _wingW / 2 - _frontD;
                    _doorOverlayRightX = Math.min(_doorOverlayRightX, _lineX);
                }
                if (_leftIsFront) {
                    const _frontD = _leftWing.depth || state.depth;
                    const _lineX = -_wingW / 2 + _frontD;
                    _doorOverlayLeftX = Math.max(_doorOverlayLeftX, _lineX);
                }
            }
            const _doorOverlayW = _doorOverlayRightX - _doorOverlayLeftX;
            const _doorOverlayCenterX = (_doorOverlayLeftX + _doorOverlayRightX) / 2;

            col.doors.forEach((door, doorIdx) => {
                _handleCtx = door;
                const doorPartId = `door_c${c}_d${doorIdx}`;
                let doorBottomY, doorTopY;
                // Clamp door row indices to valid range (guard against stale saved state)
                const _safeStartRow = Math.max(0, Math.min(door.startRow, dividersAsc.length));
                const _safeEndRow   = Math.max(0, Math.min(door.endRow,   dividersAsc.length));
                // Door floor reference: ביטול צוקל keeps doors aligned with other columns
                // (gap under the door for robot vacuum). Upper units still flush to y=0.
                // Robot-vac bottom cell: fixed 13 cm exit opening under the door.
                const _robotDoorGap = (_safeStartRow === 0 && col.type !== 'desk' && typeof window._robotVacDoorGapCm === 'function')
                    ? (window._robotVacDoorGapCm(col) || 0)
                    : 0;
                const _doorAlignBaseY = _robotDoorGap > 0
                    ? _robotDoorGap
                    : ((fo > 0)
                        ? fo
                        : (_isUpperUnitBuild ? 0 : state.plinthHeight));
                // Use dividersAsc (ascending by Y) — dividers was re-sorted descending at line 729
                if (isInset) {
                    let baseForInset = col.type === 'desk'
                        ? col.deskHeight + col.deskClearance
                        : _doorAlignBaseY;
                    doorBottomY = (_safeStartRow === 0) ? (baseForInset + (_robotDoorGap > 0 ? 0 : t)) : (dividersAsc[_safeStartRow - 1].y + dividersAsc[_safeStartRow - 1].thick/2);
                    doorTopY = (_safeEndRow === dividersAsc.length) ? (col.height - t) : (dividersAsc[_safeEndRow].y - dividersAsc[_safeEndRow].thick/2);
                    doorBottomY += doorGap/2;
                    doorTopY -= doorGap/2;
                } else {
                    // For bathroom regalim: extend door fronts down by t to cover the bottom plate face.
                    const _bathRegalimDoor = (state.presetId === 'bathroom' && isRegalim && door.startRow === 0 && fo === 0 && col.type !== 'desk' && !_robotDoorGap);
                    let baseY = col.type === 'desk'
                        ? col.deskHeight + col.deskClearance
                        : (_bathRegalimDoor
                            ? state.plinthHeight - t
                            : _doorAlignBaseY);
                    // Maya (plinth 7): overlay doors stop at 1.5cm — same with ביטול צוקל
                    // (skipped when robot-vac needs a fixed 13 cm exit gap)
                    if (!_robotDoorGap && _safeStartRow === 0 && col.type !== 'desk' && state.plinthHeight === 7 && fo === 0 && !_bathRegalimDoor && !_isUpperUnitBuild) baseY = 1.5;
                    doorBottomY = (_safeStartRow === 0) ? (baseY + doorGap/2) : (dividersAsc[_safeStartRow - 1].y + doorGap/2);
                    doorTopY = (_safeEndRow === dividersAsc.length) ? (col.height - doorGap/2) : (dividersAsc[_safeEndRow].y - doorGap/2);
                }

                // Pull door edges clear of the thicker merged desk-drawer frame
                ({ doorBottomY, doorTopY } = _clearDoorsFromDeskMergeFrame(
                    col, door, doorBottomY, doorTopY, doorGap, deskT
                ));
                doorTopY = _cuClampDoorTopUnderDesk(c, doorBottomY, doorTopY, doorGap);
                
                const dH = doorTopY - doorBottomY;
                if(dH <= 0) return;
                if(_doorOverlayW <= 0) return; // entire door is in hidden zone — skip
                // Column-level doors may span partitioned cells — the door covers the
                // whole opening (including the internal partition boards behind it).

                // ---- Flap door (קלפה): same opening as a regular door over the selected rows, lifts upward ----
                if (door.type === 'flap') {
                    const flapW = _doorOverlayW;
                    const flapCenterX = _doorOverlayCenterX;
                    const flapBaseY = doorBottomY;
                    const flapH = dH;
                    // Position in front of the cabinet face
                    const flapZ = isInset ? (bodyD / 2 - t / 2) : (bodyD / 2 + t / 2 + 0.1);
                    const flapY = flapBaseY + flapH / 2;
                    const flapMatBase = isBP ? new THREE.MeshBasicMaterial({ color: 0xffffff, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }) : matExternal;
                    const flapMatResolved = isBP ? flapMatBase : _ppResolveMat(flapMatBase, doorPartId);
                    const flapMat = isBP ? flapMatResolved : flapMatResolved.clone();
                    if (!isBP) { flapMat.transparent = false; flapMat.opacity = 1; }
                    const flapGeo = new THREE.BoxGeometry(flapW, flapH, t);
                    const flapMesh = new THREE.Mesh(flapGeo, flapMat);
                    flapMesh.position.set(flapCenterX, flapY, flapZ);
                    if (isBP) flapMesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(flapGeo), new THREE.LineBasicMaterial({ color: 0x000000 })));
                    _buildGroup.add(flapMesh);
                    _ppRegisterMesh(flapMesh, doorPartId);
                    flapMesh.userData.cncHinge = 'top'; // CNC export: hinge cups along the top edge
                    if (!isBP) _applyFrontDesign(flapMesh, _activeFrontDesign('door'), flapW, flapH, t, 'bottom', flapMat);
                    _registerDoorMesh(flapMesh);
                    if (!isBP) {
                        _addHingeHardware(_buildGroup, {
                            hinge: 'top', w: flapW, h: flapH, cx: flapCenterX, cy: flapY, cz: flapZ,
                            doorT: t, boardT: t, bodyD: bodyD, isInset: isInset, doorGap: doorGap, isBP: isBP
                        });
                    }
                    const _flapHandleStyle = _hasIntegralPull() ? 'none' : (door.handleStyle || _handleStyle);
                    if (!isBP && _flapHandleStyle === 'pipe' && _isHalfMoonHandle()) {
                        _registerDoorMesh(_placeHalfMoon(_buildGroup, _handleMat3D(), flapCenterX, flapBaseY, flapZ + t / 2, 'up'));
                    } else if (!isBP && _flapHandleStyle === 'pipe') {
                        const handleL = Math.min(15, Math.max(6, flapW - 8));
                        const handleMesh = new THREE.Mesh(
                            new THREE.CylinderGeometry(0.5, 0.5, handleL, 16),
                            _handleMat3D()
                        );
                        handleMesh.rotation.z = Math.PI / 2;
                        handleMesh.position.set(flapCenterX, flapBaseY + 4, flapZ + t / 2 + 1.5);
                        _buildGroup.add(handleMesh);
                        _registerDoorMesh(handleMesh);
                    } else if (!isBP && _flapHandleStyle === 'riding') {
                        const barLen = Math.min(RIDING_HANDLE_LEN, Math.max(8, flapW - 4));
                        const mat = _ridingHandleMat();
                        const bar = new THREE.Mesh(new THREE.BoxGeometry(barLen, 0.75, 0.9), mat);
                        bar.position.set(flapCenterX, flapBaseY + 0.6, flapZ + t / 2 + 0.85);
                        _buildGroup.add(bar);
                        _registerDoorMesh(bar);
                    }
                    return; // flap door rendered — skip regular door logic
                }

                const dY = doorBottomY + dH/2;
                const zPos = isInset ? (bodyD/2 - t/2) : (bodyD/2 + t/2 + 0.1);

                const makeDoor = (w, isLeft, centerX, style, uvTotalW, partIdSuffix) => {
                    style = style || 'solid';
                    partIdSuffix = partIdSuffix || doorPartId;
                    const leafKey = isLeft ? 'left' : 'right';
                    // Glued mirror: a plain door panel with a mirror sheet over its whole front, no frame or handle
                    const mirrorOut = !isBP && style !== 'glass_mirror' && _doorLeafMirror(door, 'out', leafKey);
                    const mirrorIn = !isBP && style !== 'glass_mirror' && _doorLeafMirror(door, 'in', leafKey);
                    if (mirrorOut) style = 'solid';
                    // For framed/glass styles, the frame profiles protrude fd=1.5cm in front of the door panel.
                    // To keep all door styles flush at the same front face, shift the door group back by fd
                    // so the frame's front face aligns with a solid door's front face.
                    // fz = t/2 + fd/2 (frame center relative to group), frame front = fz + fd/2 = t/2 + fd
                    // solid door front = t/2 (relative to group). Difference = fd → shift back by fd.
                    const fd_offset = (style !== 'solid' && style !== 'glass_mirror') ? 1.5 : 0; // fd = 1.5cm; mirror is flush like solid
                    const pivotX = centerX + (isLeft ? -w/2 : w/2);
                    const doorGroup = new THREE.Group();
                    doorGroup.position.set(pivotX, dY, zPos - fd_offset);
                    doorGroup.userData.doorLeaf = { door, colIndex: c, doorIdx, leaf: isLeft ? 'left' : 'right' };
                    _buildGroup.add(doorGroup);
                    const _leafHs = _doorLeafHandleStyle(door, leafKey);
                    const leafHs = mirrorOut && _leafHs !== 'touch' ? 'none' : _leafHs;
                    
                    const doorLocalX = isLeft ? w/2 : -w/2;

                    // --- Mirror door: solid reflective panel, no handle, no frame ---
                    if (style === 'glass_mirror') {
                        const _mirrorIntensity = (window._hdrIntensity && window._hdrIntensity.mirror != null) ? window._hdrIntensity.mirror : 1.16;
                        let mirrorMat;
                        if (typeof window._createHdrMirrorMaterial === 'function') {
                            mirrorMat = window._createHdrMirrorMaterial({ intensity: _mirrorIntensity, kind: 'mirror' });
                        } else {
                            mirrorMat = new THREE.MeshStandardMaterial({
                                color: 0xffffff,
                                metalness: 1.0,
                                roughness: 0.0,
                                envMapIntensity: _mirrorIntensity,
                                side: THREE.FrontSide
                            });
                            const _mirrorMap = (typeof window._hdrReflectionMap === 'function')
                                ? window._hdrReflectionMap()
                                : (window._hdrEnvMapSharp || window._hdrEnvMap);
                            if (_mirrorMap) { mirrorMat.envMap = _mirrorMap; mirrorMat.needsUpdate = true; }
                        }
                        const mirrorGeo = (typeof window._beveledBoxGeometry === 'function')
                            ? window._beveledBoxGeometry(w, dH, t) : new THREE.BoxGeometry(w, dH, t);
                        const mirrorMesh = new THREE.Mesh(mirrorGeo, mirrorMat);
                        mirrorMesh.position.set(doorLocalX, 0, 0);
                        mirrorMesh.add(typeof window._boardEdgeLines === 'function'
                            ? window._boardEdgeLines(mirrorGeo, edgeMat)
                            : new THREE.LineSegments(new THREE.EdgesGeometry(mirrorGeo), edgeMat));
                        if (typeof window._registerRoomMirrorMesh === 'function') window._registerRoomMirrorMesh(mirrorMesh);
                        doorGroup.add(mirrorMesh);
                        _ppRegisterMesh(mirrorMesh, partIdSuffix);
                        if (!isBP && typeof window._showCaptureMirrorLabels === 'function' && window._showCaptureMirrorLabels()
                            && typeof window._mirrorIconSprite === 'function' && w >= 18 && dH >= 16) {
                            const icon = window._mirrorIconSprite('door');
                            const s = Math.min(1, (w - 4) / 34, (dH - 4) / 28);
                            icon.scale.multiplyScalar(s);
                            const iconH = 27.6 * s;
                            const top = dH / 2 - iconH / 2 - Math.min(6, dH * 0.06);
                            icon.position.set(doorLocalX, Math.max(-dH / 2 + iconH / 2, top), t / 2 + 3);
                            doorGroup.add(icon);
                        }
                        _registerDoorMesh(doorGroup);
                        return; // no handle, no frame
                    }

                    // --- Base door panel ---
                    // For glass styles: render only the frame profiles, no solid base panel
                    const isGlass = (style === 'glass_melamine' || style === 'glass_black' || style === 'glass_gold');
                    
                    if (!isGlass) {
                        // Solid base door (used by solid + framed_melamine)
                        let geometry = (typeof window._beveledBoxGeometry === 'function')
                            ? window._beveledBoxGeometry(w, dH, t) : new THREE.BoxGeometry(w, dH, t);
                        // UV mapping for door: front/back faces fill full texture height,
                        // U scaled proportionally (w/dH) to preserve aspect ratio — no tiling, no squish.
                        if (matExternal.map) {
                            const sheet = window._WOOD_SHEET_CM || 250;
                            const uv = geometry.attributes.uv;
                            const fs = window._boxFaceSize(geometry);
                            // Door (w, dH, t): ±X = vertical קנטים, ±Y = top/bottom קנטים.
                            for (let i = 0; i < fs * 2; i++) {
                                uv.setXY(i, uv.getX(i) * (t / sheet), uv.getY(i) * (dH / sheet));
                            }
                            // Top/bottom: rotate 90° so grain runs along door width
                            for (let i = fs * 2; i < fs * 4; i++) {
                                const u0 = uv.getX(i);
                                const v0 = uv.getY(i);
                                uv.setXY(i, v0 * (t / sheet), (1 - u0) * (w / sheet));
                            }
                            const totalW = uvTotalW || w;
                            const uScale = totalW / dH;
                            const uOffset = (1 - uScale) / 2;
                            const uStart = uvTotalW ? (isLeft ? uOffset : uOffset + uScale / 2) : uOffset;
                            const uHalf = uvTotalW ? uScale / 2 : uScale;
                            for (let i = fs * 4; i < fs * 6; i++) {
                                uv.setXY(i, uStart + uv.getX(i) * uHalf, uv.getY(i));
                            }
                            uv.needsUpdate = true;
                        }
                        const doorMat = _ppResolveMat(matExternal, partIdSuffix).clone();
                        doorMat.transparent = false;
                        doorMat.opacity = 1;

                        // ---- Bathroom groove style: slightly darken base panel for all groove styles ----
                        const _bathGroove = state.presetId === 'bathroom'
                            ? ((state.wings.center && state.wings.center.doorGrooveStyle) || 'plain')
                            : 'plain';
                        if (_bathGroove === 'waves') {
                            doorMat.color.multiplyScalar(0.72); // stronger darkening for cylinder bumps
                            doorMat.needsUpdate = true;
                        } else if (_bathGroove === 'v_grooves' || _bathGroove === 'h_grooves') {
                            doorMat.color.multiplyScalar(0.88); // subtle darkening for flat stripes
                            doorMat.needsUpdate = true;
                        }

                        const mesh = new THREE.Mesh(geometry, doorMat);
                        mesh.position.set(doorLocalX, 0, 0);
                        mesh.userData.cncHinge = isLeft ? 'left' : 'right';
                        mesh.add(typeof window._boardEdgeLines === 'function'
                            ? window._boardEdgeLines(geometry, edgeMat)
                            : new THREE.LineSegments(new THREE.EdgesGeometry(geometry), edgeMat));
                        
                        if (!isBP && leafHs === 'pipe' && _isHalfMoonHandle()) {
                            // isLeft = hinge on the left, so the opening edge is on the right
                            const hm = _placeHalfMoon(mesh, _handleMat3D(), isLeft ? w / 2 : -w / 2, 0, t / 2, isLeft ? 'left' : 'right');
                            _tagDoorHandle(hm, door, dH, HALFMOON.R);
                        } else if (!isBP && leafHs === 'pipe') {
                            const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 15, 16), _handleMat3D());
                            handle.position.set(isLeft ? w/2 - 4 : -w/2 + 4, 0, t / 2 + 1.5);
                            mesh.add(handle);
                            _tagDoorHandle(handle, door, dH, 7.5);
                        }
                        doorGroup.add(mesh);
                        _ppRegisterMesh(mesh, partIdSuffix);
                        if (!isBP && style === 'solid' && !mirrorOut) {
                            // isLeft = hinge on the left, so the pull edge is on the right
                            _applyFrontDesign(mesh, _activeFrontDesign('door'), w, dH, t, isLeft ? 'right' : 'left', doorMat);
                        }
                        if (mirrorOut) {
                            const sheet = new THREE.Mesh(new THREE.BoxGeometry(w, dH, 0.4), _mirrorMaterial());
                            sheet.position.set(doorLocalX, 0, t / 2 + 0.2);
                            if (typeof window._registerRoomMirrorMesh === 'function') window._registerRoomMirrorMesh(sheet);
                            doorGroup.add(sheet);
                        }
                        if (mirrorIn) {
                            // Inner mirror sits inside the door's edges so the hinges and the closing rebate stay clear
                            const mw = w - 8, mh = dH - 8;
                            if (mw > 4 && mh > 4) {
                                const sheet = new THREE.Mesh(new THREE.BoxGeometry(mw, mh, 0.4), _mirrorMaterial());
                                sheet.position.set(doorLocalX, 0, -t / 2 - 0.2);
                                if (typeof window._registerRoomMirrorMesh === 'function') window._registerRoomMirrorMesh(sheet);
                                doorGroup.add(sheet);
                            }
                        }
                        if (_bathGroove !== 'plain' && !mirrorOut) {
                            _drawGroovesOnPanel(doorGroup, _bathGroove, w, dH, t, doorLocalX, 0, t / 2 + 0.05, matExternal);
                        }
                    }

                    // --- Frame profiles (framed_melamine, glass_*) ---
                    if (style !== 'solid') {
                        // framed_melamine uses a wider profile (melamine is thicker than aluminum)
                        const fw = (style === 'framed_melamine') ? 8 : 4;  // frame profile width (cm)
                        const fd = 1.5;  // frame profile depth (cm)
                        const fz = t/2 + fd/2; // protrude in front of door face

                        let frameMat;
                        if (style === 'framed_melamine') {
                            frameMat = _ppResolveMat(matExternal, partIdSuffix).clone();
                        } else if (style === 'glass_melamine') {
                            frameMat = _ppResolveMat(matExternal, partIdSuffix).clone();
                        } else if (style === 'glass_black') {
                            frameMat = new THREE.MeshStandardMaterial({ color: 0x222222, metalness: 0.15, roughness: 0.3 });
                        } else if (style === 'glass_gold') {
                            frameMat = new THREE.MeshStandardMaterial({ color: 0xe5ba70, metalness: 0.15, roughness: 0.3 });
                        }

                        // glass_black / glass_gold: no handle (aluminum frame doors don't have separate handles)
                        const isAlumFrame = (style === 'glass_black' || style === 'glass_gold');
                        // For glass_melamine: add handle on the frame (no back panel — glass is transparent)
                        if (isGlass && !isAlumFrame && leafHs === 'pipe' && _isHalfMoonHandle()) {
                            const hm = _placeHalfMoon(doorGroup, _handleMat3D(), doorLocalX + (isLeft ? w / 2 : -w / 2), 0, fz + fd / 2, isLeft ? 'left' : 'right');
                            _tagDoorHandle(hm, door, dH, HALFMOON.R);
                        } else if (isGlass && !isAlumFrame && leafHs === 'pipe') {
                            const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 15, 16), _handleMat3D());
                            handle.position.set(doorLocalX + (isLeft ? w/2 - 4 : -w/2 + 4), 0, fz + fd / 2 + 1.5);
                            doorGroup.add(handle);
                            _tagDoorHandle(handle, door, dH, 7.5);
                        }

                        const _addFramePart = (frameMesh) => {
                            doorGroup.add(frameMesh);
                            _ppRegisterMesh(frameMesh, partIdSuffix);
                        };
                        const _uvFrame = function(geo, gw, gh, gd) {
                            if (frameMat && frameMat.map && typeof window._applyWoodProfileUVs === 'function') {
                                window._applyWoodProfileUVs(geo, gw, gh, gd);
                            }
                        };

                        const _frameGeo = function(gw, gh, gd) {
                            return (typeof window._beveledBoxGeometry === 'function')
                                ? window._beveledBoxGeometry(gw, gh, gd)
                                : new THREE.BoxGeometry(gw, gh, gd);
                        };
                        // Top frame bar
                        const topGeo = _frameGeo(w, fw, fd);
                        _uvFrame(topGeo, w, fw, fd);
                        const topMesh = new THREE.Mesh(topGeo, frameMat);
                        topMesh.position.set(doorLocalX, dH/2 - fw/2, fz);
                        _addFramePart(topMesh);

                        // Bottom frame bar
                        const botGeo = _frameGeo(w, fw, fd);
                        _uvFrame(botGeo, w, fw, fd);
                        const botMesh = new THREE.Mesh(botGeo, frameMat);
                        botMesh.position.set(doorLocalX, -dH/2 + fw/2, fz);
                        _addFramePart(botMesh);

                        // Left side bar (between top and bottom bars)
                        const sideH = dH - fw * 2;
                        const leftGeo = _frameGeo(fw, sideH, fd);
                        _uvFrame(leftGeo, fw, sideH, fd);
                        const leftMesh = new THREE.Mesh(leftGeo, frameMat);
                        leftMesh.position.set(doorLocalX - w/2 + fw/2, 0, fz);
                        _addFramePart(leftMesh);

                        // Right side bar
                        const rightGeo = _frameGeo(fw, sideH, fd);
                        _uvFrame(rightGeo, fw, sideH, fd);
                        const rightMesh = new THREE.Mesh(rightGeo, frameMat);
                        rightMesh.position.set(doorLocalX + w/2 - fw/2, 0, fz);
                        _addFramePart(rightMesh);

                        // Glass center panel (for glass styles)
                        if (isGlass) {
                            const glassW = w - fw * 2;
                            const glassH = dH - fw * 2;
                            if (glassW > 0 && glassH > 0) {
                                const glassGeo = new THREE.PlaneGeometry(glassW, glassH);
                                const _gIntCore = (window._hdrIntensity && window._hdrIntensity.glass != null) ? window._hdrIntensity.glass : 0.35;
                                let glassMat;
                                if (typeof window._createHdrMirrorMaterial === 'function') {
                                    glassMat = window._createHdrMirrorMaterial({
                                        intensity: _gIntCore, kind: 'glass',
                                        tint: new THREE.Color(0xc8e6ff), opacity: 0.25,
                                        transparent: true, side: THREE.DoubleSide
                                    });
                                } else {
                                    glassMat = new THREE.MeshStandardMaterial({
                                        color: 0xc8e6ff,
                                        transparent: true,
                                        opacity: 0.25,
                                        roughness: 0.0,
                                        metalness: 0.2,
                                        side: THREE.DoubleSide,
                                        depthWrite: false,
                                        envMapIntensity: _gIntCore
                                    });
                                    const _gMapCore = (typeof window._hdrReflectionMap === 'function')
                                        ? window._hdrReflectionMap()
                                        : window._hdrEnvMap;
                                    if (_gMapCore) { glassMat.envMap = _gMapCore; glassMat.needsUpdate = true; }
                                }
                                const glassCX = pivotX + doorLocalX;
                                if (!glassMat.userData || !glassMat.userData.isHdrMirror) {
                                    _applyGlassTint(glassMat, state, _ledLitUV(_ledLitBoxes,
                                        glassCX - glassW / 2, glassCX + glassW / 2, dY - glassH / 2, dY + glassH / 2));
                                }
                                const glassMesh = new THREE.Mesh(glassGeo, glassMat);
                                glassMesh.position.set(doorLocalX, 0, fz);
                                doorGroup.add(glassMesh);
                            }
                        }
                    }
                    if (!isBP && window._captureTouchIcons && window._spaceBuildSlot == null) {
                        const touchIcon = leafHs === 'touch' && style !== 'glass_mirror' && w >= 28 && dH >= 34;
                        if (touchIcon) {
                            const icon = window._touchIconSprite();
                            icon.position.set(doorLocalX, 0, t / 2 + 3);
                            doorGroup.add(icon);
                        }
                    }
                    if (!isBP && window._showCaptureMirrorLabels()) {
                        const touchIcon = leafHs === 'touch' && style !== 'glass_mirror' && w >= 28 && dH >= 34 && window._spaceBuildSlot == null;
                        const kinds = (style === 'glass_mirror' ? ['door'] : (mirrorOut ? ['out'] : [])).concat(mirrorIn ? ['in'] : []);
                        if (kinds.length && w >= 18 && dH >= 16) {
                            const s = Math.min(1, (w - 4) / 34, (dH - 4) / 28);
                            const iconH = 27.6 * s;
                            // Sit on the upper part of the leaf so the reflection stays visible below the label
                            const top = dH / 2 - iconH / 2 - Math.min(6, dH * 0.06);
                            const step = iconH + 2;
                            kinds.forEach(function(k, i) {
                                const icon = window._mirrorIconSprite(k);
                                icon.scale.multiplyScalar(s);
                                let y = top - i * step;
                                if (touchIcon && y < iconH / 2 + 14) y = Math.max(y, 14 + iconH / 2);
                                icon.position.set(doorLocalX, Math.max(-dH / 2 + iconH / 2, y), t / 2 + 3);
                                doorGroup.add(icon);
                            });
                        }
                    }
                    _registerDoorMesh(doorGroup);
                    if (!isBP && style !== 'glass_mirror' && !isGlass) {
                        _addHingeHardware(_buildGroup, {
                            hinge: isLeft ? 'left' : 'right',
                            w: w, h: dH, cx: centerX, cy: dY, cz: zPos,
                            doorT: t, boardT: t, bodyD: bodyD, isInset: isInset, doorGap: doorGap, isBP: isBP
                        });
                    }
                };

                let doorStyle = door.style || 'solid';
                if ((state.frontFaceStyle || 'solid') === 'profile') doorStyle = 'framed_melamine';
                // Use clipped overlay dimensions (_doorOverlayW / _doorOverlayCenterX)
                // so doors don't extend into the hidden zone behind the center cabinet
                // Front face is zPos + t/2 for every style (framed groups are shifted back by their frame depth)
                const _doorFaceZ = zPos + t / 2;
                if (door.type === 'left') makeDoor(_doorOverlayW, true, _doorOverlayCenterX, doorStyle);
                if (door.type === 'right') makeDoor(_doorOverlayW, false, _doorOverlayCenterX, doorStyle);
                if (door.type === 'double') {
                    const w = (_doorOverlayW / 2) - (doorGap / 2);
                    makeDoor(w, true, _doorOverlayCenterX - w/2 - doorGap/2, doorStyle, _doorOverlayW);
                    makeDoor(w, false, _doorOverlayCenterX + w/2 + doorGap/2, doorStyle, _doorOverlayW);
                }
                // Touch and glued-mirror leaves carry no handle
                const _bareLeaf = function(lf) { return _doorTouchLeaf(door) === lf || _doorLeafMirror(door, 'out', lf); };
                const _bareSide = door.type === 'double'
                    ? (_bareLeaf('left') ? (_bareLeaf('right') ? 'both' : 'left') : (_bareLeaf('right') ? 'right' : null))
                    : (_bareLeaf(door.type) ? 'both' : null);
                if (!isBP && !_hasIntegralPull() && (door.handleStyle || _handleStyle) === 'riding' && doorStyle !== 'glass_mirror' && _bareSide !== 'both') {
                    // A bare leaf has no handle — slide the seam profile onto the other leaf's edge
                    const rx = door.type === 'double'
                        ? _doorOverlayCenterX + (_bareSide === 'left' ? 1 : _bareSide === 'right' ? -1 : 0) * (doorGap / 2 + 0.5)
                        : door.type === 'left' ? _doorOverlayCenterX + _doorOverlayW / 2
                        : door.type === 'right' ? _doorOverlayCenterX - _doorOverlayW / 2
                        : null;
                    if (rx !== null) {
                        const rh = _addRidingDoorHandle(_buildGroup, rx, dY, _doorFaceZ, dH);
                        _tagDoorHandle(rh, door, dH, rh.geometry.parameters.height / 2);
                    }
                }
            });
            _handleCtx = null;
        }
        // Kitchen units are separate carcasses: advance past this unit's right wall + next unit's left wall
        currentX += col.width + ((state.presetId === 'kitchen' && c < _cols.length - 1) ? (2 * t) : t);
    }

    // Continuous side-desk ↔ wardrobe drawer frame (merged unit)
    // Band Y follows the desk drawer height exactly (wardrobe cell was aligned on merge click)
    if (_deskMergeBandInfo && state.desk && state.desk.mergeDrawers && state.desk.side !== 'none' && !isBP) {
        const bandTop = state.desk.height;
        const bandBot = state.desk.height - deskT - (state.desk.drawerHeight || 12);
        _renderMergedDeskDrawerBand({
            createBoard, matDesk, matExternal,
            deskT, t, bodyD, isInset, isBP,
            bandBottomY: bandBot,
            bandTopY: bandTop,
            wardrobeLeftX: _deskMergeBandInfo.leftX,
            wardrobeRightX: _deskMergeBandInfo.rightX,
            handleStyle: _deskMergeBandInfo.handleStyle || _handleStyle,
            wardrobeDrawerCount: 1,
            dragHandlesData
        });
    } else if (_deskMergeBandInfo && state.desk && state.desk.mergeDrawers && isBP) {
        const bandTop = state.desk.height;
        const bandBot = state.desk.height - deskT - (state.desk.drawerHeight || 12);
        _renderMergedDeskDrawerBand({
            createBoard, matDesk: bpMat, matExternal: bpMat,
            deskT, t, bodyD, isInset, isBP,
            bandBottomY: bandBot,
            bandTopY: bandTop,
            wardrobeLeftX: _deskMergeBandInfo.leftX,
            wardrobeRightX: _deskMergeBandInfo.rightX,
            handleStyle: 'pipe',
            wardrobeDrawerCount: 1,
            dragHandlesData: null
        });
    }

    // ---- Top panels: 28mm boards sitting on top of columns ----
    // Adjacent columns with topPanel=true AND equal height are merged into one board.
    const TOP_PANEL_T = 2.8; // 28mm in cm
    const _wingCols = state.wings[state.activeWing] ? state.wings[state.activeWing].columns : (state.columns || []);
    if (_wingCols && _wingCols.some(col => col.topPanel)) {
        // Build column X positions (left edge of each column's inner space)
        const colLeftEdges = [];
        let _cx = -state.width / 2 + t + _ox;
        const _kitIsUpper = (state.presetId === 'kitchen' && typeof window._isKitchenUpper === 'function' && window._isKitchenUpper());
        const _kitTopGap = (state.presetId === 'kitchen') ? (2 * t) : t;
        for (let c = 0; c < _wingCols.length; c++) {
            colLeftEdges.push(_cx);
            _cx += _wingCols[c].width + _kitTopGap;
        }

        // Find merged spans: consecutive columns with topPanel=true and same height.
        // Kitchen: merge equal-height worktops into one continuous slab (faster + more realistic);
        // still span each unit's side walls via kitchen column gaps (2t).
        const _kitTops = (state.presetId === 'kitchen' && !_kitIsUpper);
        // Kitchen worktop: thickness + front overhang past the door face (kitchenSettings)
        const _kitWs = (_kitTops && typeof window._kitSettings === 'function') ? window._kitSettings() : null;
        const _tpT = _kitWs ? _kitWs.worktopT : TOP_PANEL_T;
        const _tpFront = (_kitWs && _kitWs.worktopOverhang != null && _kitWs.worktopOverhang >= 0)
            ? (t + 0.1 + _kitWs.worktopOverhang) : 0;
        const _tpD = bodyD + _tpFront;
        const _tpZ = _tpFront / 2;
        const _tpWing = _kitTops ? state.wings[state.activeWing] : null;
        const _tpCornerAt = side => state.activeWing === 'center' && state.wings[side] &&
            state.wings[side].kitchenCornerL && state.wings[side].wingPosition === 'full_corner';
        // Worktop also covers a floor-length end panel at a free end of the run
        const _tpExtL = (_tpWing && _tpWing.kitEndPanelLeft && !_tpCornerAt('left')) ? t : 0;
        const _tpExtR = (_tpWing && _tpWing.kitEndPanelRight && !_tpCornerAt('right')) ? t : 0;
        const _tpCutouts = (ci, relX) => {
            const out = [];
            if (!_kitTops) return out;
            const sc = _wingCols[ci];
            if (typeof window._kitchenColHasSink === 'function' && window._kitchenColHasSink(sc)) {
                const sd = (window.KIT_APPLIANCE_TYPES && window.KIT_APPLIANCE_TYPES.sink) || { W: 56, D: 48 };
                const cutD = Math.min(sd.D, bodyD - 4);
                out.push({ x: relX, z: bodyD / 2 - cutD / 2 - 1 - _tpZ, w: Math.min(sd.W, sc.width - 2), d: cutD, kind: 'sink' });
            }
            if (sc.kitCooktop) {
                const cd = window.KIT_COOKTOP || { W: 58, D: 51, cutW: 56, cutD: 49 };
                out.push({ x: relX, z: bodyD / 2 - cd.D / 2 - 2 - _tpZ, w: Math.min(cd.cutW, sc.width - 4), d: Math.min(cd.cutD, bodyD - 6), kind: 'cooktop' });
            }
            return out;
        };
        const _tpDecor = (ci, topY) => {
            const sc = _wingCols[ci];
            if (!_kitTops || isBP || !sc.kitCooktop || typeof window._buildKitchenCooktop !== 'function') return;
            const cd = window.KIT_COOKTOP || { W: 58, D: 51 };
            const ck = window._buildKitchenCooktop(Math.min(cd.W, sc.width + 2 * t - 2));
            ck.position.set(colLeftEdges[ci] + sc.width / 2, topY, bodyD / 2 - cd.D / 2 - 2);
            _buildGroup.add(ck);
        };
        const _kitTopMatShared = (_kitTops && typeof window._kitchenCountertopMaterial === 'function')
            ? window._kitchenCountertopMaterial(matTopPanel) : matTopPanel;
        const _tpBacksplash = (leftX, rightX, topY) => {
            if (!_kitWs || !_kitWs.backsplash) return;
            let bh = _kitWs.backsplash;
            if (bh === 'full') bh = (window.KIT_UPPER_Y || 145) - topY;
            if (!(bh > 0.5)) return;
            _ppPartId = 'kit_backsplash';
            const bs = createBoard(rightX - leftX, bh, 1, (leftX + rightX) / 2, topY + bh / 2, -bodyD / 2 + 0.5, _kitTopMatShared);
            if (!(window._kitWorktopUV && window._kitWorktopUV(bs))) _applyHorizBoardUV(bs, leftX, rightX - leftX, 1, state.width);
            if (bs) bs.userData.cncSkip = 'kitWorktop';
            _ppPartId = '';
        };
        let spanStart = -1;
        for (let c = 0; c <= _wingCols.length; c++) {
            const col = _wingCols[c];
            const inSpan = col && col.topPanel && !_kitIsUpper;
            if (inSpan && spanStart === -1) {
                spanStart = c;
            } else if ((!inSpan || c === _wingCols.length ||
                (inSpan && Math.abs(col.height - _wingCols[spanStart].height) >= 0.1)) && spanStart !== -1) {
                const spanEnd = c;
                const spanCols = _wingCols.slice(spanStart, spanEnd);
                const spanH = spanCols[0].height;
                const allSameH = spanCols.every(sc => Math.abs(sc.height - spanH) < 0.1);
                const _tpBoard = (c0, c1, topH) => {
                    // Kitchen: each unit owns both side walls → outer edges use full t
                    const leftOffset = (_kitTops || c0 === 0) ? t : t / 2;
                    const rightOffset = (_kitTops || c1 === _wingCols.length - 1) ? t : t / 2;
                    const panelLeftX = colLeftEdges[c0] - leftOffset - (c0 === 0 ? _tpExtL : 0);
                    const panelRightX = colLeftEdges[c1] + _wingCols[c1].width + rightOffset
                        + (c1 === _wingCols.length - 1 ? _tpExtR : 0);
                    const panelW = panelRightX - panelLeftX;
                    const panelCenterX = (panelLeftX + panelRightX) / 2;
                    _ppPartId = `top_panel_${c0}`;
                    const cutouts = [];
                    for (let ci = c0; ci <= c1; ci++) {
                        _tpCutouts(ci, colLeftEdges[ci] + _wingCols[ci].width / 2 - panelCenterX)
                            .forEach(cu => cutouts.push(cu));
                    }
                    let tpMesh;
                    if (cutouts.length && typeof window._createKitchenWorktopWithCutouts === 'function') {
                        tpMesh = window._createKitchenWorktopWithCutouts(
                            panelW, _tpT, _tpD, _kitTopMatShared, cutouts, activeEdgeMat
                        );
                        tpMesh.position.set(panelCenterX, topH, _tpZ);
                        if (window._kitWorktopUV) window._kitWorktopUV(tpMesh);
                        _buildGroup.add(tpMesh);
                        if (typeof _ppRegisterMesh === 'function') _ppRegisterMesh(tpMesh, `top_panel_${c0}`);
                    } else {
                        tpMesh = createBoard(panelW, _tpT, _tpD, panelCenterX, topH + _tpT / 2, _tpZ, _kitTopMatShared);
                        if (!(window._kitWorktopUV && window._kitWorktopUV(tpMesh))) {
                            _applyHorizBoardUV(tpMesh, panelLeftX, panelW, _tpD, state.width);
                        }
                    }
                    // Kitchen worktops come from the stone supplier, not the board cut list
                    if (_kitTops && tpMesh) {
                        tpMesh.userData.cncSkip = 'kitWorktop';
                        tpMesh.userData.kitWorktop = { w: panelW, d: _tpD, t: _tpT, cutouts: cutouts };
                    }
                    _ppPartId = '';
                    for (let ci = c0; ci <= c1; ci++) _tpDecor(ci, topH + _tpT);
                    if (topH < 100) _tpBacksplash(panelLeftX, panelRightX, topH + _tpT);
                };

                if (allSameH && spanCols.length > 1) {
                    _tpBoard(spanStart, spanEnd - 1, spanH);
                } else {
                    // Individual panel per column (mixed heights)
                    for (let ci = spanStart; ci < spanEnd; ci++) _tpBoard(ci, ci, _wingCols[ci].height);
                }
                spanStart = inSpan ? c : -1;
            }
        }
    }

    // Shared-space blueprint: front elevation of every part together — no per-cabinet side profiles
    const _spaceBpFrontOnly = isBP && typeof window._isSpaceBlueprintFrontOnly === 'function'
        && window._isSpaceBlueprintFrontOnly();

    if (isBP && !_spaceBpFrontOnly) {
        // Use the actual tallest column height (not the nominal globalHeight which may be stale
        // when individual columns have been shortened via the roof drag handle).
        const _actualMaxH = state.columns && state.columns.length > 0
            ? Math.max(...state.columns.map(c => c.height))
            : state.globalHeight;
        // Total cabinet width dimension (below all columns)
        state.bpData.push({ type: 'width', val: Math.round(state.width), x: 0, y: -45, halfW: state.width / 2 });
        let rightEdgeX = state.width / 2;
        if (state.desk.side === 'right') rightEdgeX += state.desk.width;
        const sideProfileX = rightEdgeX + 60 + state.depth / 2;
        const sideGeo = new THREE.PlaneGeometry(state.depth, _actualMaxH);
        const sideMesh = new THREE.Mesh(sideGeo, matBody);
        sideMesh.position.set(sideProfileX, _actualMaxH / 2, 0);
        sideMesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(sideGeo), activeEdgeMat));
        _buildGroup.add(sideMesh);
        // Overall height (left of side profile)
        state.bpData.push({ type: 'overall-height', val: Math.round(_actualMaxH), x: sideProfileX - state.depth / 2 - 25, y: _actualMaxH / 2, halfH: _actualMaxH / 2 });
        // Depth dimension (below side profile)
        state.bpData.push({ type: 'width', val: Math.round(state.depth), x: sideProfileX, y: -20, halfW: state.depth / 2 });

        // Corner unit side profile: protrudes forward (right in side view) by cuW, height = cuH
        if (state.corner && state.corner.side !== 'none') {
            const cuW = state.corner.width || 60;
            const cuH = state.corner.height || 90;
            const cuD = state.corner.depth || state.depth;
            // In side profile: corner unit extends from front face (+depth/2) forward by cuW
            // Side profile X axis: sideProfileX is center of cabinet depth
            // Front face of cabinet = sideProfileX + depth/2
            // Corner unit center X in profile = sideProfileX + depth/2 + cuW/2
            const cuProfileX = sideProfileX + state.depth / 2 + cuW / 2;
            const cuProfileGeo = new THREE.PlaneGeometry(cuW, cuH);
            const cuProfileMesh = new THREE.Mesh(cuProfileGeo, matBody);
            cuProfileMesh.position.set(cuProfileX, cuH / 2, 0);
            cuProfileMesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(cuProfileGeo), activeEdgeMat));
            _buildGroup.add(cuProfileMesh);
            // Depth dimension for corner unit protrusion (below)
            state.bpData.push({ type: 'width', val: Math.round(cuW), x: cuProfileX, y: -20, halfW: cuW / 2 });

            // ---- Corner unit FRONT-VIEW overlay ----
            // In the front face of the main cabinet, the corner unit occupies:
            //   Width (X): cuD (depth of corner unit, default = main cabinet depth)
            //   Height (Y): cuH (height of corner unit)
            //   Position: at the bottom of the cabinet, flush against the left or right side wall
            const cuSign = (state.corner.side === 'right') ? 1 : -1;
            const cuFrontCenterX = cuSign * (state.width / 2 - cuD / 2);
            const cuFrontCenterY = cuH / 2;
            // Semi-transparent yellow mesh to mark the corner unit area on the front face
            const cuFrontMat = new THREE.MeshBasicMaterial({
                color: 0xfef08a, transparent: true, opacity: 0.45,
                side: THREE.DoubleSide, depthWrite: false
            });
            const cuFrontGeo = new THREE.PlaneGeometry(cuD, cuH);
            const cuFrontMesh = new THREE.Mesh(cuFrontGeo, cuFrontMat);
            cuFrontMesh.position.set(cuFrontCenterX, cuFrontCenterY, 0.3); // slightly in front of cabinet face
            _buildGroup.add(cuFrontMesh);
            // Dashed border around the corner unit area
            const cuBorderMat = new THREE.LineDashedMaterial({ color: 0xb45309, dashSize: 3, gapSize: 2, linewidth: 1 });
            const cuBorderPts = [
                new THREE.Vector3(cuFrontCenterX - cuD/2, 0,    0.31),
                new THREE.Vector3(cuFrontCenterX + cuD/2, 0,    0.31),
                new THREE.Vector3(cuFrontCenterX + cuD/2, cuH,  0.31),
                new THREE.Vector3(cuFrontCenterX - cuD/2, cuH,  0.31),
                new THREE.Vector3(cuFrontCenterX - cuD/2, 0,    0.31),
            ];
            const cuBorderGeo = new THREE.BufferGeometry().setFromPoints(cuBorderPts);
            const cuBorderLine = new THREE.Line(cuBorderGeo, cuBorderMat);
            cuBorderLine.computeLineDistances();
            _buildGroup.add(cuBorderLine);
            // Push bpData for front-view dimensions
            // Width dimension (below the corner unit area)
            state.bpData.push({ type: 'width', val: Math.round(cuD), x: cuFrontCenterX, y: -20, halfW: cuD / 2 });
            // Height dimension (to the side of the corner unit area)
            const cuHeightDimX = cuFrontCenterX + cuSign * (cuD / 2 + 15);
            state.bpData.push({ type: 'height', val: Math.round(cuH), x: cuHeightDimX, y: cuFrontCenterY, halfH: cuH / 2 });
            // Label badge in the center of the corner unit area
            const cuLabel = state.corner.type === 'desk' ? 'שולחן פינתי' : 'שידה פינתית';
            state.bpData.push({ type: 'corner-front-label', val: cuLabel, x: cuFrontCenterX, y: cuFrontCenterY });
        }
    }

    // ---- Red dashed line: hidden area indicator in wing edit mode ----
    //
    // SIDE wing edit: center cabinet depth hides part of the wing from the connection edge.
    //   → Red zone on the WING (current group), width = centerD.
    //
    // CENTER cabinet edit with a FRONT wing: the front wing covers part of the center cabinet face.
    //   Rule: right front wing → red zone on LEFT edge of center cabinet (same formula as left side wing)
    //         left front wing  → red zone on RIGHT edge of center cabinet (same formula as right side wing)
    //   → Red zone on the CENTER cabinet (current group when activeWing=center), width = frontWingW.
    //
    // FRONT wing edit: no red zone on the wing itself.

    if (!isBP && state.wingEditMode && isActiveWing) {
        const centerWingData = state.wings.center;
        const centerD = centerWingData ? centerWingData.depth : state.depth;
        const wingW = state.width; // current wing's width in local X
        const wingH = Math.max(...state.columns.map(c => c.height));
        const zFront = bodyD / 2 + 0.5;

        const dashedMat = new THREE.LineDashedMaterial({
            color: 0xff2222,
            dashSize: 4,
            gapSize: 3,
            linewidth: 2
        });

        const _drawRedZone = (group, hiddenW, totalW, totalH, isHiddenOnLeft) => {
            // hiddenW  = width of the hidden/covered strip
            // totalW   = total width of this cabinet (for visible opening calc)
            // totalH   = height of this cabinet
            // isHiddenOnLeft = true if the hidden strip is on the LEFT edge of this cabinet
            //
            // Left-hidden:  strip from -totalW/2 to -totalW/2 + hiddenW
            //               boundary line at x = -totalW/2 + hiddenW
            //               hidden center at x = -totalW/2 + hiddenW/2
            // Right-hidden: strip from +totalW/2 - hiddenW to +totalW/2
            //               boundary line at x = +totalW/2 - hiddenW
            //               hidden center at x = +totalW/2 - hiddenW/2
            const lineX        = isHiddenOnLeft ? (-totalW/2 + hiddenW) : (totalW/2 - hiddenW);
            const hiddenCenterX = isHiddenOnLeft ? (-totalW/2 + hiddenW/2) : (totalW/2 - hiddenW/2);

            const linePts = [
                new THREE.Vector3(lineX, 0, zFront),
                new THREE.Vector3(lineX, totalH, zFront)
            ];
            const lineGeo = new THREE.BufferGeometry().setFromPoints(linePts);
            const dashedLine = new THREE.Line(lineGeo, dashedMat);
            dashedLine.computeLineDistances();
            group.add(dashedLine);

            const hiddenGeo = new THREE.PlaneGeometry(hiddenW, totalH);
            const hiddenMat = new THREE.MeshBasicMaterial({
                color: 0xff0000, transparent: true, opacity: 0.09,
                side: THREE.DoubleSide, depthWrite: false
            });
            const hiddenPlane = new THREE.Mesh(hiddenGeo, hiddenMat);
            hiddenPlane.position.set(hiddenCenterX, totalH / 2, zFront - 0.1);
            group.add(hiddenPlane);

            return { lineX, hiddenCenterX };
        };

        if (state.activeWing === 'sideCabinetRight' || state.activeWing === 'sideCabinetLeft'
            || (state.activeWing && state.activeWing.startsWith('upperUnit_'))) {
            // Side cabinet / upper unit edit mode: no red zone

        } else if (state.activeWing !== 'center') {
            // Editing a side or front wing
            const activeWingData = state.wings[state.activeWing];
            const wingPos = activeWingData ? (activeWingData.wingPosition || 'side') : 'side';
            const isLeftWing = (state.activeWing === 'left');

            if (wingPos === 'side') {
                // SIDE wing: hidden strip is at the connection edge, width = centerD
                // Left wing connects at RIGHT edge → hidden strip on RIGHT → isHiddenOnLeft = false
                // Right wing connects at LEFT edge → hidden strip on LEFT  → isHiddenOnLeft = true
                const isHiddenOnLeft = !isLeftWing;
                const { lineX, hiddenCenterX } = _drawRedZone(_buildGroup, centerD, wingW, wingH, isHiddenOnLeft);

                // Dimension label: visible opening
                // When there is only 1 column: measure from red line to the side wall.
                // When there are multiple columns: the corner column is the one touching the red line.
                //   The inner partition wall between the corner column and its neighbour is the boundary.
                //   Measure from red line to that inner partition wall.
                //
                // Corner column: left wing → last column (index _numCols-1); right wing → first column (index 0)
                const t_w = state.thickness;
                const _numCols = state.columns.length;
                const cornerCol = isLeftWing ? state.columns[_numCols - 1] : state.columns[0];

                // Visible opening = cornerCol.width - centerD
                // (the corner column's width minus the hidden zone depth = centerD)
                // This applies for both single and multiple columns.
                //
                // openingCenterX: midpoint between lineX and the inner face of the side wall
                // Left wing:  sideWallInnerX = -wingW/2 + t_w
                // Right wing: sideWallInnerX = +wingW/2 - t_w
                const visibleOpening = Math.max(0, Math.round(cornerCol.width - centerD));
                const sideWallInnerX = isLeftWing ? (-wingW / 2 + t_w) : (wingW / 2 - t_w);
                const openingCenterX = (lineX + sideWallInnerX) / 2;

                if (visibleOpening > 0) {
                    state.dimData.push({ isWingOpenWidth: true, x: openingCenterX, y: wingH / 2 - 20, h: visibleOpening });
                }
            }
            // FRONT wing: no red zone on the wing itself

        } else {
            // Editing the CENTER cabinet — check for front wings
            // Right front wing covers the LEFT edge of center cabinet (same as left side wing logic)
            // Left front wing covers the RIGHT edge of center cabinet (same as right side wing logic)
            const rightWing = state.wings.right;
            const leftWing  = state.wings.left;
            const rightIsFront = rightWing && (rightWing.wingPosition || 'side') === 'front';
            const leftIsFront  = leftWing  && (leftWing.wingPosition  || 'side') === 'front';

            if (rightIsFront || leftIsFront) {
                const _numCols = state.columns.length;
                if (rightIsFront) {
                    // Right front wing covers the RIGHT edge of center cabinet
                    // Hidden strip width = front wing's depth
                    const frontWingD = rightWing.depth || state.depth;
                    const { lineX: rLineX } = _drawRedZone(_buildGroup, frontWingD, wingW, wingH, false /* right edge */);
                    // Visible opening = corner column width (rightmost col) minus the hidden depth
                    // Rightmost column = last column (index _numCols-1)
                    const cornerColR = state.columns[_numCols - 1];
                    const visibleOpening = Math.max(0, Math.round(cornerColR.width - frontWingD));
                    if (visibleOpening > 0) {
                        // Label centered on the corner column's visible portion
                        // Corner col right edge ≈ wingW/2, left edge ≈ wingW/2 - cornerColR.width
                        const colLeftEdge = wingW / 2 - cornerColR.width;
                        const openingCenterX = (colLeftEdge + rLineX) / 2;
                        state.dimData.push({ isWingOpenWidth: true, x: openingCenterX, y: wingH / 2 - 20, h: visibleOpening });
                    }
                }
                if (leftIsFront) {
                    // Left front wing covers the LEFT edge of center cabinet
                    const frontWingD = leftWing.depth || state.depth;
                    const { lineX: lLineX } = _drawRedZone(_buildGroup, frontWingD, wingW, wingH, true /* left edge */);
                    // Corner column for left front wing = first column (index 0, leftmost)
                    const cornerColL = state.columns[0];
                    const visibleOpening = Math.max(0, Math.round(cornerColL.width - frontWingD));
                    if (visibleOpening > 0) {
                        // Label centered on the corner column's visible portion
                        // Corner col left edge ≈ -wingW/2, right edge ≈ -wingW/2 + cornerColL.width
                        const colRightEdge = -wingW / 2 + cornerColL.width;
                        const openingCenterX = (lLineX + colRightEdge) / 2;
                        state.dimData.push({ isWingOpenWidth: true, x: openingCenterX, y: wingH / 2 - 20, h: visibleOpening });
                    }
                }
            }
        }
    }

    // Build corner unit if configured (including blueprint outline)
    if (state.corner && state.corner.side !== 'none') {
        buildCornerUnit();
    }
}

// Capture a JPEG thumbnail of the current cabinet for project cards
window.captureProjectThumbnail = function() {
    try {
        if (!renderer || !camera || !controls || !scene) return null;

        var savedPos = camera.position.clone();
        var savedTarget = controls.target.clone();
        var savedFov = camera.fov;
        var savedCamAnim = window._camAnim;
        var savedViewMode = state.viewMode;
        var savedHasDoorsSnap = {};
        Object.keys(state.wings || {}).forEach(function(k) {
            var w = state.wings[k];
            if (!w) return;
            if (Object.prototype.hasOwnProperty.call(w, 'hasDoors')) savedHasDoorsSnap[k] = w.hasDoors;
            if (w.sideCabinet && Object.prototype.hasOwnProperty.call(w.sideCabinet, 'hasDoors')) {
                savedHasDoorsSnap[k + '::sideCabinet'] = w.sideCabinet.hasDoors;
            }
        });
        var savedDoorsVisible = window._doorsVisible;
        var savedDimDisplay = dimLayer ? dimLayer.style.display : '';
        var savedBtnDisplay = buttonsLayer ? buttonsLayer.style.display : '';

        state.viewMode = 'front';
        window._doorsVisible = true;
        ['center', 'left', 'right'].forEach(function(side) {
            if (state.wings[side]) state.wings[side].hasDoors = true;
        });
        Object.keys(state.wings || {}).forEach(function(k) {
            if (k.indexOf('upperUnit_') === 0 && state.wings[k]) state.wings[k].hasDoors = true;
        });
        buildCabinet();
        updateCameraView();
        if (window._camAnim) {
            camera.position.copy(window._camAnim.toPos);
            controls.target.copy(window._camAnim.toTarget);
            window._camAnim = null;
        }
        controls.update();
        if (dimLayer) dimLayer.style.display = 'none';
        if (buttonsLayer) buttonsLayer.style.display = 'none';
        window._renderCaptureFrame(renderer, scene, camera, 1);

        var tw = 480, th = 360;
        var cvs = document.createElement('canvas');
        cvs.width = tw;
        cvs.height = th;
        var ctx = cvs.getContext('2d');
        ctx.fillStyle = '#eceff1';
        ctx.fillRect(0, 0, tw, th);
        ctx.drawImage(renderer.domElement, 0, 0, tw, th);
        var dataUrl = cvs.toDataURL('image/jpeg', 0.72);

        camera.fov = savedFov;
        camera.updateProjectionMatrix();
        camera.position.copy(savedPos);
        controls.target.copy(savedTarget);
        controls.update();
        window._camAnim = savedCamAnim;
        state.viewMode = savedViewMode;
        Object.keys(savedHasDoorsSnap).forEach(function(k) {
            if (k.indexOf('::sideCabinet') !== -1) {
                var wk = k.replace('::sideCabinet', '');
                if (state.wings[wk] && state.wings[wk].sideCabinet) {
                    state.wings[wk].sideCabinet.hasDoors = savedHasDoorsSnap[k];
                }
                return;
            }
            if (state.wings[k]) state.wings[k].hasDoors = savedHasDoorsSnap[k];
        });
        window._doorsVisible = savedDoorsVisible;
        if (dimLayer) dimLayer.style.display = savedDimDisplay;
        if (buttonsLayer) buttonsLayer.style.display = savedBtnDisplay;
        buildCabinet();
        updateCameraView();
        if (window._camAnim) {
            camera.position.copy(window._camAnim.toPos);
            controls.target.copy(window._camAnim.toTarget);
            window._camAnim = null;
        }
        controls.update();
        // Thumbnail briefly flips viewMode to front, which tears down FC cell overlays.
        // Rebuild them immediately so autosave/live-push doesn't leave edit mode half-dead.
        if (typeof updateOverlaysPosition === 'function') updateOverlaysPosition();
        renderer.render(scene, camera);

        return dataUrl;
    } catch (e) {
        console.warn('[captureProjectThumbnail]', e);
        return null;
    }
};