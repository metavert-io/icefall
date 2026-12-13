// Icefall's page: the shell (shell/app.js), the mountain (the mountain's packs in data/mountain/: world/mountain.js), its ground,
// glacier and faces, and the layers in ./layers/ (the snow layer's weather and snow, the route's ropes, anchors and the guided climb).
// URL: ?go=explore|tour skips the start screen; ?cam=x,y,z,lx,ly,lz sets the view, ?view=name a named one (shell/views.js); ?t=hours, ?day=n the light; ?shot hides
// the interface; ?perf shows the cost overlay (?perfapi: window.__perf only); ?layers=a,b loads only those layers (none: the
// mountain alone).
import * as THREE from 'three/webgpu';
import { createShell } from './shell/app.js';
import { loadMountain } from './world/mountain.js';
import { createTerrain } from './render/terrain.js';
import { createGlacierDraw } from './render/glacier.js';
import { createSeracs } from './render/seracs.js';
import { createFaces } from './render/faces.js';
import { createCrag } from './render/crag.js';
import { mountainTour, views } from './shell/views.js';

// The layers are the modules in ./layers/ (snow.js, route.js); nothing here names them
const layerModules = import.meta.glob('./layers/*.js');

const app = await createShell();
const { ui, scene, camera, params: q } = app;
window.__demo = { ready: false };
try {
  ui.progress(0.05, 'The mountain…');
  // (the route's SDF volumes are for bakes and tools; ?sdf loads them in the page too)
  const mountain = await loadMountain('data/mountain/', { sdf: q.has('sdf') });
  app.mountain = mountain;
  ui.progress(0.35, 'Layers…');
  // (?layers=snow,route loads only those; ?layers=none, the mountain alone)
  const only = q.get('layers')?.split(',');
  for (const [path, load] of Object.entries(layerModules)) {
    if (only && !only.some(n => path.endsWith(`/${n}.js`))) continue;
    const m = await load(), L = m.default ?? m;
    app.layers.push({ path, ...L });
  }
  app.layers.sort((a, b) => (a.order ?? 50) - (b.order ?? 50));
  for (const L of app.layers) await L.prepare?.(app);
  ui.progress(0.5, 'The ground…');
  // the glacier's gaps first (the terrain leaves them out), then the ground, then the walls and the seracs
  const glacier = createGlacierDraw(app, mountain);
  const terrain = createTerrain(app, mountain, { crevasseNode: q.has('nogaps') ? null : glacier.crevasseNode });
  scene.add(terrain.mesh); app.terrain = terrain; app.glacier = glacier;
  const walls = glacier.buildWalls();
  if (walls) { scene.add(walls); app.addPart('crevasses', on => { walls.visible = on; }); }
  const faces = await createFaces(app, mountain);
  if (faces) {
    scene.add(faces.mesh); app.faces = faces;
    // (the faces are the ground there, sunk 3.5 m under them: from far off the ground alone is enough; and they cast into the
    // sun's shadow map only when the camera is near them)
    let facesOn = true; app.addPart('faces', on => { facesOn = on; });
    const fs = faces.mesh.geometry.boundingSphere;
    app.onFrame(() => { const d = camera.position.distanceTo(fs.center) - fs.radius; faces.mesh.visible = facesOn && d < 2500; faces.mesh.castShadow = d < 700; });
  }
  // the craggy rock and its ice along the route up the headwall (crag.json; ?nocrag leaves it out)
  const crag = q.has('nocrag') ? null : await createCrag(app, mountain);
  if (crag) {
    scene.add(crag.group); app.crag = crag;
    // (from more than 350 m off its box the crag is hidden and the face drawn whole: its decimetres are under a pixel there)
    let cragOn = true; const B = crag.json.box, box = B ? new THREE.Box3(new THREE.Vector3(...B[0]), new THREE.Vector3(...B[1])) : null;
    app.addPart('crag', on => { cragOn = on; });
    app.onFrame(() => {
      const near = !box || box.distanceToPoint(camera.position) < 350, shown = cragOn && near;
      crag.group.visible = shown; app.faces?.setCrag?.(shown);
      if (shown) crag.update(camera);
    });
  }
  if (mountain.glacier?.seracMesh) {
    // (?seracs=<folder>: another serac pack under data/)
    const seracs = await createSeracs(app, mountain, q.get('seracs') ? `data/${q.get('seracs').replace(/[^a-z0-9_-]/gi, '')}/` : undefined); scene.add(seracs.mesh); app.seracs = seracs;
    app.addPart('seracs', on => { seracs.mesh.visible = on; });
  }
  app.addPart('terrain', on => { terrain.mesh.visible = on; });
  app.addPart('sky', on => { app.sky.dome.visible = on; });
  app.addPart('shadows', on => { app.sunLight.castShadow = on; });
  ui.progress(0.75, 'Snow, ropes…');
  for (const L of app.layers) { await L.mount?.(app); for (const [k, set] of Object.entries(L.parts ?? {})) app.addPart(k, set); }

  // ---- the panel: light and view
  const light = ui.section('Light', { order: 0 });
  const fmtT = v => `${String(Math.floor(v)).padStart(2, '0')}:${String(Math.round((v % 1) * 60) % 60).padStart(2, '0')}`;
  const tod = light.slider('Time of day', { min: 4.5, max: 20.5, step: 0.05, value: app.time.hours, fmt: fmtT }, v => app.setTime(v));
  const month = light.slider('Day of the year', { min: 1, max: 365, step: 1, value: app.time.day, fmt: v => new Date(2026, 0, v).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) }, v => app.setTime(app.time.hours, v));
  const view = ui.section('View', { order: 5 });
  view.slider('Fly speed', { min: 2, max: 600, step: 1, value: app.fly.speed, fmt: v => `${v.toFixed(0)} m/s` }, v => { app.fly.speed = v; });
  const tourRow = view.buttons(app.tours.list().map(t => [t.title, () => startTour(t.name)]));
  view.note('Drag to look. W A S D to move, E and Q up and down, Shift faster, the wheel for speed.');
  app.tours.add('mountain', mountainTour(mountain));
  view.buttons([['The mountain', () => startTour('mountain')]]);
  void tourRow; void tod; void month;
  const startTour = name => { ui.hideStart(); ui.showPanel(false); app.tours.play(name); };

  app.setTime();
  // the view to start from: the hut, looking up the glacier to the face
  const L = mountain.landmarks, hut = L.hut ?? [0, 2400, -2400], top = L.summit ?? [0, 3800, 1500];
  const cam = q.get('cam')?.split(',').map(Number);
  if (cam?.length === 6) app.fly.pose(cam.slice(0, 3), cam.slice(3));
  else app.fly.pose([hut[0] - 260, hut[1] + 120, hut[2] - 420], [top[0], top[1] - 500, top[2]]);
  app.start();
  ui.progress(1); ui.ready();
  ui.onStart(mode => { ui.hideStart(); if (mode === 'tour') startTour(app.tours.list().find(t => t.name === 'climb') ? 'climb' : 'mountain'); });
  if (q.get('go') === 'explore' || q.has('shot')) ui.hideStart();
  if (q.get('go') === 'tour') startTour('mountain');
  ui.hint(`${mountain.json.names?.peak ?? 'The peak'} ${Math.round(top[1]).toLocaleString('en')} m · ${mountain.json.names?.glacier ?? ''}`);
  const status = () => { const p = camera.position; ui.status(`${Math.round(p.y).toLocaleString('en')} m · ${mountain.surfaceAt(p.x, p.z)} below · ${app.terrain.nodes} patches`); };
  setInterval(status, 500);
  const V = views(mountain);
  if (q.get('view') && V[q.get('view')]) app.fly.pose(V[q.get('view')].eye, V[q.get('view')].look);
  window.__demo = { ready: true, mountain, app, setCam: (x, y, z, lx, ly, lz) => app.fly.pose([x, y, z], [lx, ly, lz]), goView: name => { const v = V[name]; if (v) app.fly.pose(v.eye, v.look); return !!v; }, views: Object.keys(V) };
} catch (e) {
  console.error(e); ui.error(String(e?.stack ?? e)); window.__demo = { ready: false, error: String(e) };
}
void THREE;
