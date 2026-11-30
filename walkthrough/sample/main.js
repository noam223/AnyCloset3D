import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { PointerLockControls } from 'three/addons/controls/PointerLockControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const params = new URLSearchParams(location.search);
const BASE = params.get('base') || './assets/';
function asset(name) {
  if (window.WALK_FILES && window.WALK_FILES[name]) return window.WALK_FILES[name];
  return BASE + name;
}

const loaderEl = document.getElementById('loader');
function fail(msg) {
  if (loaderEl) {
    loaderEl.style.opacity = 1;
    loaderEl.innerHTML = '<div style="max-width:440px;text-align:center;line-height:1.5">' + msg + '</div>';
  }
  throw new Error(msg);
}

let CFG;
try {
  const res = await fetch(asset('scene.json'));
  if (!res.ok) throw new Error('scene.json ' + res.status);
  CFG = await res.json();
} catch (e) {
  fail('לא נמצא סיור אפוי בתיקייה הזו.<br>הריצו את אפיית Blender, או בחרו את קובצי הפלט.<br><span dir="ltr">No baked walkthrough here.</span>');
}
const room = CFG.room || { min: [0, 0, 0], max: [4, 2.7, 4] };
const EYE = +(params.get('eye') || CFG.eye || 1.6);

const renderer = new THREE.WebGLRenderer({
  antialias: false,
  powerPreference: 'high-performance',
  preserveDrawingBuffer: true
});
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = ({ aces: THREE.ACESFilmicToneMapping, agx: THREE.AgXToneMapping, neutral: THREE.NeutralToneMapping })[params.get('tm') || CFG.toneMapping || 'aces'];
renderer.toneMappingExposure = +(params.get('exp') || CFG.exposure || 1);
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(+(params.get('fov') || 60), innerWidth / innerHeight, 0.05, 200);
camera.rotation.order = 'YXZ';

const manager = new THREE.LoadingManager();
const bar = document.querySelector('#bar i');
manager.onProgress = (_, loaded, total) => { if (bar && total) bar.style.width = (100 * loaded / total) + '%'; };
const gltfLoader = new GLTFLoader(manager);
const hdrLoader = new RGBELoader(manager);
const texLoader = new THREE.TextureLoader(manager);
const ktx2Loader = new KTX2Loader(manager);
ktx2Loader.detectSupport(renderer);

const LAYERS = CFG.layers || ['sun', 'sky', 'spots'];
const GROUPS = ['floor', 'shell', 'props'];
const lightmaps = {};
function prepLm(t) {
  t.flipY = false;
  t.colorSpace = THREE.LinearSRGBColorSpace;
  t.minFilter = THREE.LinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = false;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}
const lmPromises = [];
for (const g of GROUPS) {
  lightmaps[g] = {};
  for (const layer of LAYERS) {
    lmPromises.push(new Promise((res, rej) => {
      ktx2Loader.load(asset('lm_' + g + '_' + layer + '.ktx2'), t => {
        lightmaps[g][layer] = prepLm(t);
        res();
      }, undefined, rej);
    }));
  }
}

const boxMin = new THREE.Vector3(room.min[0], room.min[1], room.min[2]);
const boxMax = new THREE.Vector3(room.max[0], room.max[1], room.max[2]);
const probePos = new THREE.Vector3(
  (boxMin.x + boxMax.x) / 2,
  Math.min(EYE, (boxMin.y + boxMax.y) / 2),
  (boxMin.z + boxMax.z) / 2
);
const lightsMaps = THREE.ShaderChunk.lights_fragment_maps.replace(
  'iblIrradiance += getIBLIrradiance( geometryNormal );', '');
const mixUniforms = [];
const wallMats = [];
const floorMats = [];
const MIX = {
  wall: new THREE.Color(CFG.mix && CFG.mix.wall || '#f3f0ea'),
  floor: new THREE.Color(1, 1, 1),
  sun: CFG.mix && CFG.mix.sun != null ? CFG.mix.sun : 1,
  sky: CFG.mix && CFG.mix.sky != null ? CFG.mix.sky : 0.9,
  spots: CFG.mix && CFG.mix.spots != null ? CFG.mix.spots : 1
};
const FLOOR_TINT = {
  oak: [1, 1, 1],
  light: [1.12, 1.08, 0.98],
  whitewash: [1.22, 1.18, 1.1],
  honey: [1.05, 0.7, 0.4],
  grey: [0.75, 0.75, 0.73],
  walnut: [0.4, 0.24, 0.14]
};
function roleOfName(name) {
  const n = name || '';
  if (/^floor/i.test(n)) return 0;
  if (/^wall/i.test(n)) return 1;
  if (/^ceiling/i.test(n)) return 2;
  return 3;
}
const envPars = THREE.ShaderChunk.envmap_physical_pars_fragment.replace(
  'reflectVec = inverseTransformDirection( reflectVec, viewMatrix );',
  `reflectVec = inverseTransformDirection( reflectVec, viewMatrix );
   { vec3 d = normalize( reflectVec );
     vec3 tMax = ( uBoxMax - vBoxWorldPos ) / d; vec3 tMin = ( uBoxMin - vBoxWorldPos ) / d;
     vec3 tF = max( tMax, tMin ); float t = min( min( tF.x, tF.y ), tF.z );
     reflectVec = vBoxWorldPos + d * t - uProbePos; }`);

function patch(mat, maps, role) {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uBoxMin = { value: boxMin };
    sh.uniforms.uBoxMax = { value: boxMax };
    sh.uniforms.uProbePos = { value: probePos };
    sh.uniforms.uLmSun = { value: maps.sun };
    sh.uniforms.uLmSky = { value: maps.sky };
    sh.uniforms.uLmSpot = { value: maps.spots };
    sh.uniforms.uSun = { value: MIX.sun };
    sh.uniforms.uSky = { value: MIX.sky };
    sh.uniforms.uSpot = { value: MIX.spots };
    sh.uniforms.uWall = { value: MIX.wall };
    sh.uniforms.uFloor = { value: MIX.floor };
    sh.uniforms.uRole = { value: role };
    mixUniforms.push(sh.uniforms);
    sh.vertexShader = 'attribute vec2 uv1;\nvarying vec2 vLmUv;\nvarying vec3 vBoxWorldPos;\n' + sh.vertexShader.replace(
      '#include <project_vertex>',
      '#include <project_vertex>\n vBoxWorldPos = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;\n vLmUv = uv1;');
    let frag = 'varying vec3 vBoxWorldPos;\nvarying vec2 vLmUv;\nuniform vec3 uBoxMin; uniform vec3 uBoxMax; uniform vec3 uProbePos;\n'
      + 'uniform sampler2D uLmSun; uniform sampler2D uLmSky; uniform sampler2D uLmSpot;\n'
      + 'uniform float uSun; uniform float uSky; uniform float uSpot; uniform float uRole;\n'
      + 'uniform vec3 uWall; uniform vec3 uFloor;\n' + sh.fragmentShader;
    frag = frag.replace('#include <envmap_physical_pars_fragment>', envPars);
    const layers = `
vec3 sunL = min( texture2D( uLmSun, vLmUv ).rgb, vec3( 8.0 ) );
vec3 skyL = texture2D( uLmSky, vLmUv ).rgb;
vec3 spotL = min( texture2D( uLmSpot, vLmUv ).rgb, vec3( 6.0 ) );
vec3 wallB = clamp( uWall / 0.82, 0.0, 2.4 );
vec3 floorB = clamp( uFloor, 0.0, 2.4 );
vec3 skyC = skyL + vec3(0.22);
if ( uRole < 0.5 ) skyC *= mix( vec3( 1.0 ), wallB, 0.72 );
else if ( uRole < 1.5 ) skyC *= mix( vec3( 1.0 ), floorB, 0.4 );
else skyC *= mix( vec3( 1.0 ), mix( wallB, floorB, 0.5 ), 0.45 );
irradiance += ( sunL * uSun + skyC * uSky + spotL * uSpot ) * PI;
`;
    frag = frag.replace('#include <lights_fragment_maps>', layers + '\n' + lightsMaps);
    sh.fragmentShader = frag;
  };
  mat.customProgramCacheKey = function() { return 'mix|' + this.uuid; };
  return mat;
}

function groupOf(o) {
  const src = (o.name || '') + ' ' + (o.parent && o.parent.name || '');
  const m = src.match(/LM_(floor|shell|props)/);
  return m ? m[1] : null;
}
function isGlass(mat) {
  return !!(mat && /^glass/i.test(mat.name || ''));
}
function isEmitter(mat) {
  return !!(mat && /^emitter/i.test(mat.name || ''));
}

let gltf;
try {
  gltf = await new Promise((res, rej) => gltfLoader.load(asset('room.glb'), res, undefined, rej));
  await Promise.all(lmPromises);
} catch (e) {
  fail('טעינת החדר האפוי נכשלה. ודאו ש־room.glb ומפות ה־ktx2 נמצאים ליד scene.json.<br><span dir="ltr">' + (e && e.message ? e.message : e) + '</span>');
}

const linearMaps = (CFG.mapColorSpace || 'linear') === 'linear';
const roomRoot = gltf.scene;
roomRoot.traverse(o => {
  if (!o.isMesh) return;
  const g = groupOf(o);
  const mats = Array.isArray(o.material) ? o.material : [o.material];
  const next = mats.map(src => {
    if (!src) return src;
    if (isEmitter(src)) {
      const c = src.emissive ? src.emissive.clone() : new THREE.Color(1, 0.95, 0.85);
      if (c.getHex() === 0) c.setRGB(1, 0.95, 0.85);
      return new THREE.MeshBasicMaterial({ color: c.multiplyScalar(4) });
    }
    if (isGlass(src)) {
      return new THREE.MeshPhysicalMaterial({
        color: 0xf4fbff, roughness: 0.04, metalness: 0, transmission: 1, thickness: 0.012,
        transparent: true, opacity: 1, envMapIntensity: 1, ior: 1.45, name: 'glass'
      });
    }
    const mat = src.clone();
    if (linearMaps && mat.map) mat.map.colorSpace = THREE.LinearSRGBColorSpace;
    // glTF defaults metallicFactor to 1 when the exporter omits it. A roughness
    // texture then turns a painted cabinet into a black mirror.
    if (mat.metalness >= 0.99 && mat.roughness >= 0.99 && mat.map && !/metal|chrome|steel/i.test(mat.name || '')) {
      mat.metalness = 0;
      mat.roughness = 0.55;
    }
    const role = roleOfName(mat.name);
    if (role === 0) floorMats.push(mat);
    if (role === 1) wallMats.push(mat);
    const maps = g && lightmaps[g];
    if (maps && maps.sun && maps.sky && maps.spots) return patch(mat, maps, role);
    return mat;
  });
  o.material = next.length === 1 ? next[0] : next;
  o.castShadow = false;
  o.receiveShadow = false;
});
scene.add(roomRoot);

const skyMat = new THREE.MeshBasicMaterial({
  color: new THREE.Color().setScalar(CFG.bgScale == null ? 1 : CFG.bgScale),
  side: THREE.BackSide, depthWrite: false
});
try {
  const bg = await new Promise((res, rej) => texLoader.load(asset('exterior.jpg'), res, undefined, rej));
  bg.colorSpace = THREE.SRGBColorSpace;
  bg.anisotropy = renderer.capabilities.getMaxAnisotropy();
  skyMat.map = bg;
} catch (e) { /* meadow jpeg is optional; the sphere stays a flat sky */ }
const sky = new THREE.Mesh(new THREE.SphereGeometry(80, 64, 32), skyMat);
sky.scale.x = -1;
sky.rotation.y = THREE.MathUtils.degToRad(CFG.worldRotDeg || 0);
sky.position.copy(probePos);
scene.add(sky);

const cubeRT = new THREE.WebGLCubeRenderTarget(256, { type: THREE.HalfFloatType });
const cubeCam = new THREE.CubeCamera(0.08, 120, cubeRT);
cubeCam.position.copy(probePos);
cubeCam.update(renderer, scene);
const pmrem = new THREE.PMREMGenerator(renderer);
const envMap = pmrem.fromCubemap(cubeRT.texture).texture;
roomRoot.traverse(o => {
  if (!o.isMesh) return;
  const mats = Array.isArray(o.material) ? o.material : [o.material];
  mats.forEach(m => {
    if (m && m.isMeshStandardMaterial) { m.envMap = envMap; m.needsUpdate = true; }
  });
});

const samples = renderer.capabilities.isWebGL2 ? 4 : 0;
let rt;
try {
  rt = new THREE.WebGLRenderTarget(innerWidth, innerHeight, { type: THREE.HalfFloatType, samples: samples });
} catch (e) {
  rt = new THREE.WebGLRenderTarget(innerWidth, innerHeight, { type: THREE.HalfFloatType, samples: 0 });
}
const composer = new EffectComposer(renderer, rt);
composer.addPass(new RenderPass(scene, camera));
composer.addPass(new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.12, 0.45, 0.92));
composer.addPass(new OutputPass());

const controls = new PointerLockControls(camera, document.body);
const keys = {};
addEventListener('keydown', e => { keys[e.code] = true; });
addEventListener('keyup', e => { keys[e.code] = false; });
const R = 0.22;
const minX = room.min[0] + R, maxX = room.max[0] - R, minZ = room.min[2] + R, maxZ = room.max[2] - R;
const colliders = (CFG.colliders || []).map(([x0, z0, x1, z1]) => ({ x0: x0 - R, x1: x1 + R, z0: z0 - R, z1: z1 + R }));
function collide(p) {
  p.x = THREE.MathUtils.clamp(p.x, minX, maxX);
  p.z = THREE.MathUtils.clamp(p.z, minZ, maxZ);
  for (const c of colliders) {
    if (p.x > c.x0 && p.x < c.x1 && p.z > c.z0 && p.z < c.z1) {
      const d = [p.x - c.x0, c.x1 - p.x, p.z - c.z0, c.z1 - p.z];
      const i = d.indexOf(Math.min(...d));
      if (i === 0) p.x = c.x0; else if (i === 1) p.x = c.x1; else if (i === 2) p.z = c.z0; else p.z = c.z1;
    }
  }
}

const hint = document.getElementById('hint');
const tourBtn = document.getElementById('tour');
const walkBtn = document.getElementById('walk');
controls.addEventListener('lock', () => { if (hint) hint.style.opacity = 0; tour.active = false; });
controls.addEventListener('unlock', () => { if (hint) hint.style.opacity = 1; });
if (walkBtn) walkBtn.onclick = (e) => { e.stopPropagation(); controls.lock(); };
renderer.domElement.addEventListener('click', () => { if (!tour.active) controls.lock(); });

let touchLook = null, joy = null;
if ('ontouchstart' in window) {
  const touch = document.getElementById('touch');
  if (touch) touch.style.display = 'block';
  const euler = new THREE.Euler(0, 0, 0, 'YXZ');
  renderer.domElement.addEventListener('touchstart', e => {
    const t = e.changedTouches[0];
    touchLook = { x: t.clientX, y: t.clientY };
    tour.active = false;
  });
  renderer.domElement.addEventListener('touchmove', e => {
    const t = e.changedTouches[0];
    if (!touchLook) return;
    euler.setFromQuaternion(camera.quaternion);
    euler.y += (t.clientX - touchLook.x) * 0.004;
    euler.x += (t.clientY - touchLook.y) * 0.004;
    euler.x = THREE.MathUtils.clamp(euler.x, -1.4, 1.4);
    camera.quaternion.setFromEuler(euler);
    touchLook = { x: t.clientX, y: t.clientY };
  });
  if (touch) {
    touch.addEventListener('touchstart', e => { e.stopPropagation(); joy = { x: 0, y: 0 }; tour.active = false; });
    touch.addEventListener('touchmove', e => {
      e.preventDefault();
      const r = touch.getBoundingClientRect();
      const t = e.targetTouches[0];
      joy = { x: (t.clientX - r.left - r.width / 2) / (r.width / 2), y: (t.clientY - r.top - r.height / 2) / (r.height / 2) };
    }, { passive: false });
    touch.addEventListener('touchend', () => { joy = null; });
  }
}

function vecs(list) {
  return (list || []).map(p => new THREE.Vector3(p[0], p[1], p[2]));
}
const tourPts = vecs(CFG.tour && CFG.tour.points);
const lookPts = vecs(CFG.tour && CFG.tour.look);
let tourCurve = null, lookCurve = null;
if (tourPts.length >= 4) {
  tourCurve = new THREE.CatmullRomCurve3(tourPts, true, 'centripetal');
  lookCurve = new THREE.CatmullRomCurve3(lookPts.length === tourPts.length ? lookPts : tourPts, true, 'centripetal');
}
const tour = { active: false, t: 0 };
if (tourBtn) {
  tourBtn.onclick = (e) => {
    e.stopPropagation();
    if (!tourCurve) return;
    controls.unlock();
    tour.active = !tour.active;
  };
  if (!tourCurve) tourBtn.disabled = true;
}

const start = CFG.start || {};
if (params.has('cam')) {
  const [x, y, z] = params.get('cam').split(',').map(Number);
  camera.position.set(x, y, z);
  const [lx, ly, lz] = (params.get('look') || '0,1,0').split(',').map(Number);
  camera.lookAt(lx, ly, lz);
} else if (start.pos) {
  camera.position.set(start.pos[0], start.pos[1], start.pos[2]);
  const lk = start.look || [probePos.x, 1.2, probePos.z];
  camera.lookAt(lk[0], lk[1], lk[2]);
} else {
  camera.position.copy(probePos);
  camera.position.y = EYE;
  camera.lookAt(boxMin.x, 1.2, boxMin.z);
}
if (params.has('tour') && tourCurve) { tour.active = true; tour.t = +params.get('tour'); }

function applyMix() {
  for (const u of mixUniforms) {
    u.uSun.value = MIX.sun;
    u.uSky.value = MIX.sky;
    u.uSpot.value = MIX.spots;
    u.uWall.value.copy(MIX.wall);
    u.uFloor.value.copy(MIX.floor);
  }
  for (const m of wallMats) {
    m.color.copy(MIX.wall);
    if (m.roughness < 0.86) m.roughness = 0.9;
    m.envMapIntensity = 0.2;
  }
  for (const m of floorMats) {
    m.color.copy(MIX.floor);
    m.envMapIntensity = 0.75;
  }
}
const wallInput = document.getElementById('wall-color');
const floorInput = document.getElementById('floor-tone');
const sunInput = document.getElementById('sun-dim');
const skyInput = document.getElementById('sky-dim');
const spotInput = document.getElementById('spot-dim');
function readMix() {
  if (wallInput) MIX.wall.set(wallInput.value);
  const tint = FLOOR_TINT[(floorInput && floorInput.value) || 'oak'] || FLOOR_TINT.oak;
  MIX.floor.setRGB(tint[0], tint[1], tint[2]);
  if (sunInput) MIX.sun = +sunInput.value;
  if (skyInput) MIX.sky = +skyInput.value;
  if (spotInput) MIX.spots = +spotInput.value;
  applyMix();
}
[wallInput, floorInput, sunInput, skyInput, spotInput].forEach(el => {
  if (el) el.addEventListener('input', readMix);
});
const presetBox = document.getElementById('presets');
const presets = (CFG.mix && CFG.mix.presets) || {};
Object.keys(presets).forEach(id => {
  const p = presets[id];
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = p.he || id;
  b.onclick = (e) => {
    e.stopPropagation();
    if (sunInput) sunInput.value = p.sun;
    if (skyInput) skyInput.value = p.sky;
    if (spotInput) spotInput.value = p.spots;
    presetBox.querySelectorAll('button').forEach(x => x.classList.remove('on'));
    b.classList.add('on');
    readMix();
  };
  if (presetBox) presetBox.appendChild(b);
});
if (wallInput && params.get('wall')) wallInput.value = params.get('wall');
if (floorInput && params.get('floor')) floorInput.value = params.get('floor');
if (sunInput && params.get('sun')) sunInput.value = params.get('sun');
if (skyInput && params.get('sky')) skyInput.value = params.get('sky');
if (spotInput && params.get('spots')) spotInput.value = params.get('spots');
readMix();

const walkState = { tracing: false, photo: null };
window.__walk = { renderer, scene, camera, roomRoot, CFG, state: walkState, probePos };
const photoBtn = document.getElementById('photo');
const photoBar = document.getElementById('photo-bar');
const photoStatus = document.getElementById('photo-status');
if (photoBtn) photoBtn.onclick = async (e) => {
  e.stopPropagation();
  if (walkState.tracing) return;
  controls.unlock();
  tour.active = false;
  walkState.tracing = true;
  if (photoBar) photoBar.style.display = 'flex';
  if (photoStatus) photoStatus.textContent = 'טוען מחשב מסלול… / Loading path tracer…';
  try {
    const mod = await import('./photo.js');
    walkState.photo = await mod.startPhoto({
      onProgress: (n, total) => {
        if (photoStatus) photoStatus.textContent = 'צילום ריאליסטי ' + n + '/' + total + ' · Photo-real';
      }
    });
    const save = document.getElementById('photo-save');
    const close = document.getElementById('photo-close');
    if (save) save.hidden = false;
    if (close) close.hidden = false;
    if (photoStatus) photoStatus.textContent = 'מוכן לשמירה · Ready';
  } catch (err) {
    console.error(err);
    walkState.tracing = false;
    if (photoStatus) photoStatus.textContent = 'המכשיר הזה לא מריץ צילום מסלול. הסיור האפוי נשאר. / This device cannot path-trace.';
  }
};
const photoSave = document.getElementById('photo-save');
const photoClose = document.getElementById('photo-close');
if (photoSave) photoSave.onclick = (e) => { e.stopPropagation(); if (walkState.photo) walkState.photo.save(); };
if (photoClose) photoClose.onclick = (e) => {
  e.stopPropagation();
  if (walkState.photo) walkState.photo.dispose();
  walkState.photo = null;
  walkState.tracing = false;
  if (photoBar) photoBar.style.display = 'none';
  if (photoSave) photoSave.hidden = true;
  if (photoClose) photoClose.hidden = true;
};

const clock = new THREE.Clock();
const stats = document.getElementById('stats');
let frames = 0, last = performance.now();
const fwd = new THREE.Vector3(), right = new THREE.Vector3(), tmp = new THREE.Vector3();
function frame() {
  applyMix();
  const dt = Math.min(clock.getDelta(), 0.05);
  if (walkState.tracing) { requestAnimationFrame(frame); return; }
  if (tour.active && tourCurve) {
    tour.t = (tour.t + dt / 48) % 1;
    camera.position.copy(tourCurve.getPointAt(tour.t));
    camera.position.y = EYE;
    collide(camera.position);
    camera.position.y = EYE;
    if (lookCurve) camera.lookAt(lookCurve.getPointAt(tour.t));
  } else {
    const speed = (keys.ShiftLeft || keys.ShiftRight ? 2.6 : 1.35) * dt;
    camera.getWorldDirection(fwd); fwd.y = 0; fwd.normalize();
    right.crossVectors(fwd, camera.up);
    tmp.set(0, 0, 0);
    if (keys.KeyW || keys.ArrowUp) tmp.add(fwd);
    if (keys.KeyS || keys.ArrowDown) tmp.sub(fwd);
    if (keys.KeyD || keys.ArrowRight) tmp.add(right);
    if (keys.KeyA || keys.ArrowLeft) tmp.sub(right);
    if (joy) { tmp.addScaledVector(fwd, -joy.y); tmp.addScaledVector(right, joy.x); }
    if (tmp.lengthSq() > 0) {
      tmp.normalize().multiplyScalar(speed * (joy ? 1.4 : 1));
      camera.position.add(tmp);
    }
    collide(camera.position);
  }
  composer.render();
  frames++;
  const now = performance.now();
  if (stats && now - last > 500) {
    stats.textContent = (1000 * frames / (now - last)).toFixed(0) + ' fps';
    frames = 0; last = now;
  }
  requestAnimationFrame(frame);
}
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  composer.setSize(innerWidth, innerHeight);
});
if (loaderEl) {
  loaderEl.style.opacity = 0;
  setTimeout(() => loaderEl.remove(), 700);
}
frame();
window.__ready = true;
window.__shot = () => renderer.domElement.toDataURL('image/png');
