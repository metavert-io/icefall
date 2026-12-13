// The page shell: the renderer, the sky and sun at altitude, the air (aerial perspective, the weather's fog),
// the free camera and the tours, the panel, the frame loop, the perf hooks, and the hooks other layers plug into.
//
// Layers: every module in web/src/layers/*.js is loaded by main.js and given the app :
//   export default { name, order (lower first; the mountain's own parts are drawn first), async prepare(app) (before the
//   mountain's materials are made: register surface hooks), async mount(app) (after: add meshes, panel sections, tours),
//   frame(app, dt, t) (each frame, optional), parts: { name: on => ... } (switches for ?perf, optional) }
// app = { renderer, scene, camera, sky, atmosphere, sunLight, hooks: { surface: [], height: [], frame: [] }, ui, fly, tours, mountain,
//   terrain, params (URLSearchParams), time, setTime(hours, day), onFrame(fn), addPart(name, set), start() }
import * as THREE from 'three/webgpu';
import { createSky } from './sky.js';
import { createAtmosphere } from './atmosphere.js';
import { createFly } from './camera.js';
import { createTours } from './tour.js';
import { createPanel } from './panel.js';
import { createPerf } from './perf.js';

export async function createShell() {
  const q = new URLSearchParams(location.search);
  if (q.has('shot')) document.body.classList.add('shot');
  const renderer = new THREE.WebGPURenderer({ antialias: true, reversedDepthBuffer: true, trackTimestamp: q.has('gpu') || q.has('perf') });
  await renderer.init();
  renderer.setPixelRatio(q.has('scale') ? +q.get('scale') : Math.min(devicePixelRatio, 1.5));
  renderer.setSize(innerWidth, innerHeight);
  // (exposure for sunlit snow near white: the sun's irradiance is about seven times the sky's at altitude, so the sky itself,
  // at the dome's own radiance, comes out a deep blue, as it does in photographs up high; Khronos neutral tone mapping keeps
  // the colours of sunlit rock and blue shade that AgX greys out)
  renderer.toneMapping = THREE.NeutralToneMapping; renderer.toneMappingExposure = 0.42;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
  document.body.prepend(renderer.domElement);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.3, 90000);
  const sky = createSky(scene, renderer);
  // (a summer day's haze in the valleys, so the far ranges stand in layers, each further one paler and bluer; ?mie=)
  const atmosphere = createAtmosphere(sky.U, { mie: +(q.get('mie') ?? 1.6e-5) });
  scene.fogNode = atmosphere.node;
  // the sun: a directional light whose shadow map covers what is near the camera (the relief's own shadow is the terrain's)
  const sunLight = new THREE.DirectionalLight(0xffffff, 3);
  sunLight.castShadow = true; sunLight.shadow.mapSize.set(2048, 2048);
  Object.assign(sunLight.shadow.camera, { left: -120, right: 120, top: 120, bottom: -120, near: 1, far: 3000 });
  sunLight.shadow.bias = -0.0004; sunLight.shadow.normalBias = 0.4;
  scene.add(sunLight, sunLight.target);
  // (surface: material hooks; height: xz -> m added to the drawn ground (the snow layer's snow and drifts); frame: per frame)
  const hooks = { surface: [], height: [], frame: [] };
  const ui = createPanel();
  const app = {
    renderer, scene, camera, sky, atmosphere, sunLight, hooks, ui, params: q, mountain: null, terrain: null, layers: [],
    time: { t: 0, dt: 0, hours: +(q.get('t') ?? 8.25), day: +(q.get('day') ?? 196) },
    parts: {},
    onFrame(fn) { hooks.frame.push(fn); },
    addPart(name, set) { app.parts[name] = { set }; },
  };
  app.fly = createFly(camera, renderer.domElement, { groundAt: (x, z) => app.mountain?.heightAt(x, z) ?? -1e9 });
  app.tours = createTours({ camera, fly: app.fly, ui, clearance: null, onEnd: () => ui.showPanel(true) });
  // the light: exposure for the sun, the sky's environment, and the relief's shadows
  app.setTime = (hours = app.time.hours, day = app.time.day) => {
    app.time.hours = hours; app.time.day = day;
    sky.setTime(hours, day, Math.max(camera.position.y, 2000));
    scene.environment = sky.env.texture; scene.environmentIntensity = 0.6;
    sunLight.color.copy(sky.sunColor); sunLight.intensity = 22 * sky.sunIlluminance;
    app.terrain?.updateShadows(sky.sunDir);
    for (const L of app.layers) L.onTime?.(app, hours, day);
  };
  addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });

  let last = performance.now();
  const frame = () => {
    app.perf?.begin();
    const now = performance.now(), dt = Math.min(0.1, (now - last) / 1000); last = now;
    app.time.dt = dt; app.time.t += dt;
    app.tours.update(dt); app.fly.update(dt);
    app.terrain?.update(camera);
    // the sun's shadow map follows the camera, a little ahead of it
    const f = new THREE.Vector3(); camera.getWorldDirection(f);
    const c = camera.position.clone().addScaledVector(f.setY(0).normalize(), 60);
    sunLight.target.position.copy(c); sunLight.position.copy(c).addScaledVector(sky.sunDir, 1500); sunLight.target.updateMatrixWorld();
    for (const fn of hooks.frame) fn(app, dt, app.time.t);
    for (const L of app.layers) L.frame?.(app, dt, app.time.t);
    renderer.render(scene, camera);
    app.perf?.end();
  };
  app.frame = frame;
  app.start = () => {
    if (q.has('perf') || q.has('perfapi')) {
      app.perf = createPerf({ renderer, parts: app.parts, show: q.has('perf'), frame });
      window.__perf = app.perf;
    }
    renderer.setAnimationLoop(frame);
  };
  window.__app = app;
  return app;
}
