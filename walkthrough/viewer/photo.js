// Loaded only after "צילום ריאליסטי" is pressed. Pulls the path tracer and the HDRI then.
import * as THREE from 'three';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { WebGLPathTracer, DenoiseMaterial } from 'three-gpu-pathtracer';

const phone = matchMedia('(pointer: coarse)').matches || Math.min(innerWidth, innerHeight) < 820;

function cleanMaterial(src) {
  if (!src) return new THREE.MeshStandardMaterial({ color: 0xcccccc, roughness: 0.6 });
  const name = src.name || '';
  if (/^glass/i.test(name) || src.transmission > 0) {
    return new THREE.MeshPhysicalMaterial({
      color: 0xf7fbff, roughness: 0.04, metalness: 0, transmission: 1, thickness: 0.02, ior: 1.45,
      transparent: true, opacity: 1, side: src.side
    });
  }
  const mat = new THREE.MeshStandardMaterial({
    color: src.color ? src.color.clone() : new THREE.Color(0xffffff),
    map: src.map || null,
    normalMap: src.normalMap || null,
    normalScale: src.normalScale ? src.normalScale.clone() : new THREE.Vector2(1, 1),
    roughness: src.roughness == null ? 0.6 : src.roughness,
    roughnessMap: src.roughnessMap || null,
    metalness: src.metalness == null ? 0 : src.metalness,
    metalnessMap: src.metalnessMap || null,
    emissive: src.emissive ? src.emissive.clone() : new THREE.Color(0, 0, 0),
    emissiveIntensity: /^emitter/i.test(name) ? 4 : (src.emissiveIntensity || 0),
    side: src.side
  });
  if (src.map) mat.map.colorSpace = src.map.colorSpace;
  return mat;
}

async function loadHdri(name) {
  const urls = [
    new URL('../hdri/' + name, import.meta.url).href,
    new URL('/walkthrough/hdri/' + name, location.origin).href
  ];
  const loader = new RGBELoader();
  let last;
  for (const url of urls) {
    try {
      const tex = await loader.loadAsync(url);
      tex.mapping = THREE.EquirectangularReflectionMapping;
      return tex;
    } catch (e) { last = e; }
  }
  throw last || new Error('hdri');
}

export async function startPhoto(hooks) {
  const api = window.__walk;
  if (!api || !api.renderer || !api.roomRoot) throw new Error('walk not ready');
  const { renderer, camera, roomRoot, CFG } = api;
  if (!renderer.capabilities.isWebGL2) {
    throw new Error('WebGL2 required');
  }
  const ptScene = new THREE.Scene();
  roomRoot.updateWorldMatrix(true, true);
  roomRoot.traverse(o => {
    if (!o.isMesh) return;
    const srcMats = Array.isArray(o.material) ? o.material : [o.material];
    const mats = srcMats.map(cleanMaterial);
    const mesh = new THREE.Mesh(o.geometry, mats.length === 1 ? mats[0] : mats);
    mesh.matrix.copy(o.matrixWorld);
    mesh.matrixAutoUpdate = false;
    ptScene.add(mesh);
  });
  const pt = CFG.pathtrace || {};
  if (pt.sunDir) {
    const sun = new THREE.DirectionalLight(new THREE.Color().fromArray(pt.sunColor || [1, 0.96, 0.9]), pt.sunIntensity == null ? 8 : pt.sunIntensity * 2.4);
    sun.position.copy(new THREE.Vector3().fromArray(pt.sunDir)).multiplyScalar(8);
    ptScene.add(sun);
  }
  for (const s of pt.spots || []) {
    const spot = new THREE.SpotLight(new THREE.Color().fromArray(s.color || [1, 0.96, 0.9]), s.intensity == null ? 2 : s.intensity, 8, s.angle || Math.PI / 3, 0.6, 1);
    spot.position.fromArray(s.pos);
    spot.target.position.set(s.pos[0], 0, s.pos[2]);
    ptScene.add(spot);
    ptScene.add(spot.target);
  }
  try {
    const env = await loadHdri(pt.hdri || 'meadow_2_1k.hdr');
    ptScene.environment = env;
    ptScene.background = env;
    // The HDRI sun is a tiny bright disk and turns a short path trace into noise.
    // Keep it as soft sky fill; the directional light carries the window sun.
    if ('environmentIntensity' in ptScene) ptScene.environmentIntensity = 0.35;
    if (pt.envYaw && ptScene.environmentRotation) ptScene.environmentRotation.y = pt.envYaw;
  } catch (e) {
    ptScene.background = new THREE.Color(0x9eb8c9);
  }
  const tracer = new WebGLPathTracer(renderer);
  tracer.bounces = phone ? 3 : 6;
  tracer.renderScale = phone ? 0.55 : 1;
  tracer.filterGlossyFactor = 0.5;
  tracer.stableNoise = true;
  tracer.minSamples = 1;
  tracer.fadeDuration = 0;
  const asked = Number(new URLSearchParams(location.search).get('spp'));
  const target = asked > 0 ? Math.min(asked, 400) : (phone ? 36 : 140);
  tracer.setScene(ptScene, camera);
  let samples = 0;
  while (samples < target) {
    tracer.renderSample();
    samples = tracer.samples || samples + 1;
    if (hooks && hooks.onProgress) hooks.onProgress(Math.min(samples, target), target);
    await new Promise(r => requestAnimationFrame(r));
  }
  if (tracer.target && tracer.target.texture) {
    const denoise = new DenoiseMaterial({ map: tracer.target.texture, sigma: phone ? 1.5 : 2.2, threshold: 0.04, kSigma: 1.0 });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), denoise);
    const sc = new THREE.Scene();
    sc.add(quad);
    const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    renderer.setRenderTarget(null);
    renderer.autoClear = true;
    renderer.render(sc, cam);
    denoise.dispose();
  }
  return {
    save() {
      const a = document.createElement('a');
      a.href = renderer.domElement.toDataURL('image/png');
      a.download = 'anycloset-photoreal.png';
      a.click();
    },
    dispose() {
      tracer.dispose();
      ptScene.traverse(o => {
        if (o.isMesh) {
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          mats.forEach(m => m.dispose());
        }
      });
      renderer.setSize(innerWidth, innerHeight);
    }
  };
}
