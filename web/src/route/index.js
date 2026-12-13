// The route's layer: the climb from the Varra Hut to the summit, as if you were there to use it. The route's pack
// (data/route/route.json, from tools/route-bake.mjs: Daedala's route and rope ops over the mountain's ground), the path and boot
// track pressed into the ground, every anchor's hardware, the fixed lines live in the weather, the guided climb and the
// cards. Loaded by layers/route.js; nothing else in the page names it.
import * as THREE from 'three/webgpu';
import { createTrail } from './trail.js';
import { createGear } from './gear.js';
import { createRopes } from './ropes.js';
import { addClimb } from './climb.js';
import { anchorCard, ropeCard, sectionCard } from './cards.js';
import { standInWeather, ropeEnv, PRESETS } from './weather.js';
import { cachedGround, onDrawnGround, faceGround } from './ground.js';
import { createDrifts } from './drifts.js';
import { anchorFrame, toWorld, ropePoint, throughPoint } from 'daedala/gear';

const S = { route: null, trail: null, gear: null, ropes: null, climb: null, standIn: null, ms: 0, faceXZ: new Set() };

export async function prepare(app) {
  // (?route=off: the page without the route, for measuring what it costs)
  if (app.params?.get('route') === 'off') return;
  // without a route pack the rest of the page goes on: one line, and nothing mounted (a dev server answers a missing file
  // with its HTML page, so the type is checked as well as the status)
  const url = app.routeData ?? 'data/route/route.json', res = await fetch(url).catch(() => null);
  const json = res?.ok && /json/.test(res.headers.get('content-type') ?? '');
  const R = json ? await res.json().catch(() => null) : null;
  if (!R?.samples || !R?.anchors) { console.warn(`no route pack (${url}): run npm run bake -- route`); return; }
  S.route = app.route = R;
  S.trail = createTrail(S.route);
  app.hooks.surface.push(S.trail.hook);   // route layer hook: the path and the boot track in the ground
}

const weatherOf = app => app.weather ?? (S.standIn ??= standInWeather({ groundAt: S.ground ? (x, z) => S.ground.heightAt(x, z) : null }));

export async function mount(app) {
  const R = S.route; if (!R) return;
  // the anchors and lines onto the ground as it is drawn (the mountain's fine relief included)
  // the surface as it is seen: the mountain's drawn ground, with the snow layer's snow on it where the snow layer is mounted (its height hook lifts the
  // terrain by the snow's depth; the face meshes it does not lift)
  const m = app.mountain, snowAt = app.weather?.snowDepthAt ? (x, z) => app.weather.snowDepthAt(x, z) : null;
  const seen = m.drawn ?? (snowAt ? (() => {
    const h = (x, z) => m.drawnHeightAt(x, z) + snowAt(x, z), e = 0.25;
    return { heightAt: h, normalAt: (x, z) => { const hx = (h(x + e, z) - h(x - e, z)) / (2 * e), hz = (h(x, z + e) - h(x, z - e)) / (2 * e), l = Math.hypot(hx, 1, hz); return [-hx / l, 1 / l, -hz / l]; } };
  })() : { heightAt: (x, z) => m.drawnHeightAt(x, z), normalAt: (x, z) => m.drawnNormalAt(x, z) });
  S.ground = cachedGround(seen);
  R.baseHeight = (x, z) => app.mountain.heightAt(x, z);
  R.faces = faceGround(R);
  // the face's ground plan (1 m cells and their neighbours) under the lines that run on it
  S.faceXZ = new Set(); for (const L of R.lines) for (let q = 0; q < (L.face ?? []).length; q += 6) for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) S.faceXZ.add((Math.floor(L.face[q]) + a) * 100003 + Math.floor(L.face[q + 2]) + b);
  onDrawnGround(R, S.ground, { anchorFrame, toWorld, ropePoint, throughPoint });
  S.gear = createGear(app, R); app.scene.add(S.gear.group);
  S.ropes = createRopes(app, R, { ground: R.faces.count ? R.faces.wrap(S.ground) : S.ground }); app.scene.add(S.ropes.mesh);
  // the route's own line and the guided climb's eye, onto the seen ground too (off the face)
  for (const sm of R.samples) if (!S.faceXZ.has(Math.floor(sm[0]) * 100003 + Math.floor(sm[2]))) sm[1] += S.ground.heightAt(sm[0], sm[2]) - R.baseHeight(sm[0], sm[2]);
  for (const k of R.climb.keys) for (const p of [k[1], k[2]]) if (!S.faceXZ.has(Math.floor(p[0]) * 100003 + Math.floor(p[2]))) p[1] += S.ground.heightAt(p[0], p[2]) - R.baseHeight(p[0], p[2]);
  S.climb = addClimb(app, R);
  if (!app.weather) { const W = weatherOf(app); S.drifts = createDrifts(S.ropes, W.snowSurfaceAt, S.ground.heightAt); app.scene.add(S.drifts.mesh); }
  const { ui, fly, camera } = app;

  // the panel
  const sec = ui.section('The route', { order: 40 });
  sec.note(`${R.names?.peak ?? 'The peak'} by the ${R.names?.glacier ?? 'glacier'}: ${R.overall}, ${Math.round(R.length).toLocaleString('en')} m, ${Math.round(R.ascent).toLocaleString('en')} m up, ${R.pitches.length} pitches, ${R.anchors.filter(a => a.role !== 'marker' && a.kind !== 'station').length} anchors, ${R.lines.length} fixed lines.`);
  sec.buttons([['The climb', () => { ui.hideStart?.(); ui.showPanel?.(false); app.tours.play('climb'); }], ['Stop', () => app.tours.stop()]]);
  const goTo = k => {
    const s = R.sections[k], a = R.samples.find(x => x[8] === k) ?? R.samples[0], b = R.samples[Math.min(R.samples.length - 1, R.samples.indexOf(a) + 25)];
    app.tours.stop(); fly.pose([a[0], a[1] + 1.65, a[2]], [b[0], b[1] + 1.2, b[2]]);
    ui.card(sectionCard(R, s));
  };
  sec.select?.('Go to', R.sections.map((s, k) => [String(k), `${s.name}${s.grade ? ' (' + s.grade + ')' : ''}`]), '0', v => goTo(+v));
  sec.toggle?.('Ropes', true, on => { S.ropes.mesh.visible = on; });
  sec.toggle?.('Hardware', true, on => { S.gear.group.visible = on; });
  // the stand-in's presets also thicken the air (the snow layer's weather does this itself when it is in)
  S.applyPreset = p => {
    const w = weatherOf(app);
    if (!w.standIn) { w.set?.({ preset: p }); return; }
    w.setPreset?.(p); app.atmosphere.U.visibility.value = { clear: 1e7, light: 6000, heavy: 900, windy: 2500, blizzard: 160 }[p] ?? 1e7;
  };
  // the time-lapse: weather seconds a second (the snow layer's: a switch and hours a second)
  S.setLapse = v => { const w = weatherOf(app); if (w.standIn) w.state.timelapse = v; else w.set?.({ timelapse: v > 1, speed: v / 3600 }); };
  if (!app.weather) {
    // (until the snow layer's weather is mounted: the same presets, a west wind, for the ropes alone)
    const w = weatherOf(app), wsec = ui.section('Ropes in the weather', { order: 41 });
    wsec.select?.('Weather', Object.keys(PRESETS).map(k => [k, k[0].toUpperCase() + k.slice(1)]), 'clear', v => S.applyPreset(v));
    wsec.slider('Time-lapse', { min: 0, max: 3.6, step: 0.1, value: 0, fmt: v => `x${Math.round(10 ** v)}` }, v => { w.state.timelapse = Math.round(10 ** v); });
    wsec.note('Rime and snow build on the lines faster with the time-lapse. The snow layer’s weather replaces this when it is loaded.');
  }

  // clicks: an anchor (nearest along the ray, its size growing with distance so far ones can be hit) or a rope
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  app.renderer.domElement.addEventListener('pointerup', e => {
    const d0 = fly.downAt; if (d0 && Math.hypot(e.clientX - d0[0], e.clientY - d0[1]) > 5) return;
    if (app.tours.active) return;
    const r = app.renderer.domElement.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const o = ray.ray.origin.toArray(), d = ray.ray.direction.toArray();
    let best = null;
    for (const p of S.gear.pickables) {
      const ax = p.at[0] - o[0], ay = p.at[1] - o[1], az = p.at[2] - o[2], t = ax * d[0] + ay * d[1] + az * d[2];
      if (t < 0.2 || t > 600) continue;
      const dist = Math.hypot(ax - d[0] * t, ay - d[1] * t, az - d[2] * t), tol = Math.max(p.r, t * 0.012);
      if (dist < tol && (!best || t < best.t)) best = { t, id: p.id };
    }
    const rh = S.ropes.pick(o, d, 0.12);
    if (rh && (!best || rh.t < best.t - 0.5)) { ui.card(ropeCard(R, S.ropes, rh)); return; }
    if (best) ui.card(anchorCard(R, R.anchors[best.id]));
  });
  // ?ropes=<preset>: start the stand-in weather in a preset (for measuring and shots)
  if (app.params?.get('ropes')) { S.applyPreset(app.params.get('ropes')); S.setLapse(+(app.params.get('lapse') ?? 1)); }
  window.__route = { setPreset: p => S.applyPreset(p), setTimelapse: v => S.setLapse(v), route: R, ropes: S.ropes, gear: S.gear, weather: () => weatherOf(app), goTo, anchorCard: id => ui.card(anchorCard(R, R.anchors[id])), ropeCard: (line, node) => ui.card(ropeCard(R, S.ropes, { line, node: S.ropes.lines[line].first + (node ?? 0) })), ms: () => S.ms };
}

export function frame(app, dt) {
  if (!S.route) return;
  const t0 = performance.now();
  S.gear.update(app.camera);
  const W = weatherOf(app);
  W.advance?.(dt);
  const env = ropeEnv(app, W);
  // (a line on the face is not buried by the terrain's snowpack: its snow surface lies on the sunk ground behind the mesh)
  if (env.snowSurface && S.faceXZ.size) { const under = env.snowSurface; env.snowSurface = (x, z) => (S.faceXZ.has(Math.floor(x) * 100003 + Math.floor(z)) ? -1e9 : under(x, z)); }
  S.ropes.step(dt, env);
  S.drifts?.update();
  S.climb();
  S.ms = performance.now() - t0;
}

export const parts = {
  ropes: on => { if (S.ropes) S.ropes.mesh.visible = on; },
  gear: on => { if (S.gear) S.gear.group.visible = on; },
};
