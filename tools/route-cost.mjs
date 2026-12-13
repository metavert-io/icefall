// The route's cost : what a frame asks of the GPU and the CPU at the route's views, for one build or several measured in turn (alternated, so
// other load on the GPU falls on all of them alike). No change to the page is needed.
//
// Per view:
//   main  requested triangles in the main view: geometry triangles x instances (object.count, as three draws it; an
//         InstancedMesh's count, a Mesh's count) over the meshes the view would draw (visible, in its layers, inside its
//         frustum where the mesh is culled);
//   shadow the same for the sun's shadow map (three draws only castShadow meshes there);
//   other  every other render call (cube cameras, impostor bakes) averaged per frame;
//   draws  draw calls a frame (renderer.info);
//   cpu    JavaScript ms a frame (the animation callback's own time less what Chrome holds it in getCurrentTexture, submit and
//          writeBuffer while the GPU catches up);
//   mb     MB uploaded a frame (writeBuffer);
//   ms     frame time (median interval; depends on whatever else uses the GPU: compare only runs alternated with each other).
//
// usage: node tools/cost.mjs '<json>'
//   { builds: { name: url, ... }, views: ['hold', ...] | { name: cam }, rounds: 3, settle: 3500, window: 3000, shots: dir,
//     out: file.json, query: 'extra=query', w: 1600, h: 900, top: 12 }
import { chromium } from 'playwright';
import { writeFileSync, mkdirSync } from 'node:fs';

// the route's measuring views (camera x,y,z, target x,y,z), worked out from the route's pack (see viewsFrom below)
import { readFileSync } from 'node:fs';
export function viewsFrom(file) {
  const R = JSON.parse(readFileSync(file, 'utf8')), A = R.anchors, S = R.samples, v = {}, f = a => a.map(x => x.toFixed(2)).join(',');
  const st = A.filter(a => a.kind === 'station')[2] ?? A.find(a => a.kind === 'station');
  if (st) v.station = f([st.rope[0] + st.normal[0] * 2.5, st.rope[1] + st.normal[1] * 2.5 + 0.8, st.rope[2] + st.normal[2] * 2.5, ...st.rope]);
  const L = R.lines.find(l => l.kind === 'fixed'); if (L) { const n = L.nodes.length / 3, i = Math.floor(n / 2) * 3; v.line = f([L.nodes[i] + 3, L.nodes[i + 1] + 2, L.nodes[i + 2] - 3, L.nodes[i], L.nodes[i + 1], L.nodes[i + 2]]); }
  const s0 = S[Math.floor(S.length * 0.3)], s1 = S[Math.floor(S.length * 0.3) + 40]; v.glacier = f([s0[0], s0[1] + 1.65, s0[2], s1[0], s1[1] + 1, s1[2]]);
  const a = S[0], b = S[S.length - 1]; v.overview = f([a[0] - 300, a[1] + 400, a[2] - 300, b[0], b[1] - 300, b[2]]);
  return v;
}
export const COST_VIEWS = {};
const cfg = JSON.parse(process.argv[2] ?? '{}');
Object.assign(COST_VIEWS, viewsFrom(cfg.pack ?? new URL('../web/public/data/route/route.json', import.meta.url).pathname));
const builds = Object.entries(cfg.builds ?? { route: 'http://127.0.0.1:5173/?go=explore', none: 'http://127.0.0.1:5173/?go=explore&route=off' });
const views = Array.isArray(cfg.views) || !cfg.views ? (cfg.views ?? Object.keys(COST_VIEWS)).map(v => [v, COST_VIEWS[v]]) : Object.entries(cfg.views);
const rounds = cfg.rounds ?? 1;
if (cfg.shots) mkdirSync(cfg.shots, { recursive: true });

const init = () => {
  const P = window.__cost = { scenes: new Set(), cams: new Map(), counting: false, breakdown: false, by: new Map(), byShadow: new Map(), cpu: [], dt: [], draws: [], waits: [], uploads: [], last: 0, frame: 0 };
  window.__THREE_DEVTOOLS__ = new EventTarget();
  const planes = cam => {
    cam.updateMatrixWorld?.();
    const a = cam.projectionMatrix.elements, b = cam.matrixWorldInverse.elements, m = new Array(16);
    for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; m[c * 4 + r] = s; }
    const row = r => [m[r], m[4 + r], m[8 + r], m[12 + r]], w = row(3), out = [];
    for (let r = 0; r < 3; r++) { const x = row(r); out.push(w.map((v, k) => v + x[k]), w.map((v, k) => v - x[k])); }
    return out.map(p => { const l = Math.hypot(p[0], p[1], p[2]) || 1; return p.map(v => v / l); });
  };
  const count = (scene, cam, shadow, by) => {
    const pl = planes(cam); let tris = 0, meshes = 0;
    scene.traverseVisible(o => {
      if (!(o.isMesh || o.isSprite) || !o.geometry) return;
      if (shadow && !o.castShadow) return;
      if (o.layers && cam.layers && !o.layers.test(cam.layers)) return;
      const g = o.geometry;
      if (o.frustumCulled) {
        let s = o.isInstancedMesh ? o.boundingSphere : g.boundingSphere;
        if (!s) { if (o.isInstancedMesh) o.computeBoundingSphere?.(); else g.computeBoundingSphere?.(); s = o.isInstancedMesh ? o.boundingSphere : g.boundingSphere; }
        if (s) {
          const e = o.matrixWorld.elements, cx = e[0] * s.center.x + e[4] * s.center.y + e[8] * s.center.z + e[12], cy = e[1] * s.center.x + e[5] * s.center.y + e[9] * s.center.z + e[13], cz = e[2] * s.center.x + e[6] * s.center.y + e[10] * s.center.z + e[14];
          const sc = Math.max(Math.hypot(e[0], e[1], e[2]), Math.hypot(e[4], e[5], e[6]), Math.hypot(e[8], e[9], e[10])), r = s.radius * sc;
          for (const p of pl) if (p[0] * cx + p[1] * cy + p[2] * cz + p[3] < -r) return;
        }
      }
      let n = g.index ? g.index.count : g.attributes.position?.count ?? 0;
      if (g.drawRange && Number.isFinite(g.drawRange.count)) n = Math.min(n, g.drawRange.count);
      // (an indirect draw: the count the GPU wrote, as the page last read it back)
      const inst = g.indirect && o.userData.viewCount !== undefined ? o.userData.viewCount : g.isInstancedBufferGeometry ? (g.instanceCount ?? 0) : Math.max(0, o.count ?? 1);
      if (inst > 0 && n > 0) { const t = Math.floor(n / 3) * inst; tris += t; meshes++; if (by) { const key = (o.name || o.parent?.name || o.type).replace(/_\d+$/, ''); by.set(key, (by.get(key) ?? 0) + t); } }
    });
    return { tris, meshes };
  };
  window.__THREE_DEVTOOLS__.addEventListener('observe', e => {
    const s = e.detail; if (!s?.isScene || P.scenes.has(s)) return; P.scenes.add(s);
    const before = s.onBeforeRender;
    s.onBeforeRender = function (renderer, scene, camera) {
      P.renderer = renderer;
      if (P.counting) {
        // (the sun's shadow camera: orthographic, rendering the scene the main camera renders)
        const shadow = !!camera.isOrthographicCamera && scene.children.length > 2;
        const k = camera.uuid; let c = P.cams.get(k);
        if (!c) P.cams.set(k, c = { persp: !!camera.isPerspectiveCamera, shadow, calls: 0, tris: 0, meshes: 0, frames: new Set() });
        const r = count(scene, camera, shadow, P.breakdown ? (camera.isPerspectiveCamera ? P.by : shadow ? P.byShadow : null) : null);
        c.calls++; c.tris += r.tris; c.meshes += r.meshes; c.frames.add(P.frame);
      }
      return before.apply(this, arguments);
    };
  });
  P.wait = 0; P.bytes = 0;
  if (window.GPUCanvasContext) { const gct = GPUCanvasContext.prototype.getCurrentTexture; GPUCanvasContext.prototype.getCurrentTexture = function () { const t0 = performance.now(); const r = gct.call(this); P.wait += performance.now() - t0; return r; }; }
  if (window.GPUQueue) {
    const sub = GPUQueue.prototype.submit; GPUQueue.prototype.submit = function () { const t0 = performance.now(); const r = sub.apply(this, arguments); P.wait += performance.now() - t0; return r; };
    const wb = GPUQueue.prototype.writeBuffer; GPUQueue.prototype.writeBuffer = function (buf, off, data, dOff = 0, size) { P.bytes += size !== undefined ? size * (data.BYTES_PER_ELEMENT ?? 1) : (data.byteLength ?? 0) - dOff * (data.BYTES_PER_ELEMENT ?? 1); const t0 = performance.now(); const r = wb.apply(this, arguments); P.wait += performance.now() - t0; return r; };
  }
  const raf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = cb => raf(t => {
    const info = P.renderer?.info;
    if (P.recording && info) { P.draws.push(info.render.drawCalls); if (P.last) P.dt.push(t - P.last); }
    P.last = t; P.frame++;
    P.wait = 0; P.bytes = 0; const t0 = performance.now(); cb(t); const ms = performance.now() - t0;
    if (P.recording) { P.cpu.push(ms - P.wait); P.waits.push(P.wait); P.uploads.push(P.bytes); }
  });
};

const b = await chromium.launch({ headless: true, args: ['--enable-unsafe-webgpu', '--enable-gpu', '--use-angle=metal', '--ignore-gpu-blocklist', '--disable-frame-rate-limit'] });
const results = [];
const M = x => (x / 1e6);
for (let round = 0; round < rounds; round++) {
  // (each round in another order, so no build always goes first or last)
  const order = builds.map((_, k) => builds[(k + round) % builds.length]);
  for (const [name, url] of order) {
    const p = await b.newPage({ viewport: { width: cfg.w ?? 1600, height: cfg.h ?? 900 } });
    const errors = []; p.on('pageerror', e => errors.push(String(e).slice(0, 300))); p.on('console', m => { if (m.type() === 'error') errors.push(m.text().slice(0, 300)); });
    await p.addInitScript(init);
    const t0 = Date.now();
    await p.goto(`${url}${url.includes('?') ? '&' : '?'}shot&scale=1&cam=${views[0][1]}${cfg.query ? '&' + cfg.query : ''}`);
    await p.waitForFunction(() => window.__demo?.ready, null, { timeout: 300000 });
    const load = (Date.now() - t0) / 1000;
    await p.waitForTimeout(cfg.warm ?? 8000);
    for (const [view, cam] of views) {
      await p.evaluate(c => { const v = c.split(',').map(Number); window.__demo.app.fly.pose(v.slice(0, 3), v.slice(3)); }, cam);
      await p.waitForTimeout(cfg.settle ?? 3500);
      // counted over a few frames, outside the timed ones (the traversals cost CPU)
      await p.evaluate(b => { const P = __cost; P.cams.clear(); P.by.clear(); P.byShadow.clear(); P.breakdown = b; P.counting = true; }, round === 0);
      await p.waitForTimeout(500);
      const counts = await p.evaluate(top => {
        const P = __cost; P.counting = false; P.breakdown = false;
        const cams = [...P.cams.values()], fr = Math.max(1, ...cams.map(c => c.frames.size));
        const main = cams.filter(c => c.persp).sort((a, b) => (b.frames.size - a.frames.size) || (b.tris - a.tris))[0];
        const per = c => (c ? c.tris / Math.max(1, c.frames.size) : 0);
        const shadow = cams.filter(c => c.shadow).reduce((s, c) => s + c.tris / fr, 0), other = cams.filter(c => c !== main && !c.shadow).reduce((s, c) => s + c.tris / fr, 0);
        const sortTop = m => [...m].sort((a, b) => b[1] - a[1]).slice(0, top).map(([k, v]) => [k, Math.round(v / Math.max(1, main?.frames.size ?? 1))]);
        return { main: per(main), meshes: main ? main.meshes / Math.max(1, main.frames.size) : 0, shadow, other, top: sortTop(P.by), topShadow: sortTop(P.byShadow) };
      }, cfg.top ?? 12);
      await p.evaluate(() => { const P = __cost; P.cpu = []; P.dt = []; P.draws = []; P.waits = []; P.uploads = []; P.recording = true; });
      await p.waitForTimeout(cfg.window ?? 3000);
      const t = await p.evaluate(() => { const P = __cost; P.recording = false; const med = a => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : 0; }; const mean = a => a.reduce((s, v) => s + v, 0) / Math.max(1, a.length); return { n: P.dt.length, ms: med(P.dt), cpu: med(P.cpu), mb: mean(P.uploads) / 1e6, draws: med(P.draws) }; });
      const r = { round, build: name, view, main: +M(counts.main).toFixed(2), shadow: +M(counts.shadow).toFixed(2), other: +M(counts.other).toFixed(2), draws: t.draws, cpu: +t.cpu.toFixed(2), mb: +t.mb.toFixed(3), ms: +t.ms.toFixed(1), frames: t.n, load };
      if (round === 0) { r.top = counts.top.map(([k, v]) => [k, +M(v).toFixed(2)]); r.topShadow = counts.topShadow.map(([k, v]) => [k, +M(v).toFixed(2)]); }
      if (cfg.shots && round === 0) await p.screenshot({ path: `${cfg.shots}/${name}-${view}.jpg`, quality: 85 });
      results.push(r);
      console.log(`${name.padEnd(6)} ${view.padEnd(8)} main ${r.main.toFixed(2).padStart(7)} M  shadow ${r.shadow.toFixed(2).padStart(7)} M  other ${r.other.toFixed(2).padStart(6)} M  draws ${String(r.draws).padStart(5)}  cpu ${r.cpu.toFixed(1).padStart(5)} ms  up ${r.mb.toFixed(2).padStart(6)} MB  frame ${r.ms.toFixed(1).padStart(6)} ms`);
      if (r.top && cfg.verbose) console.log('   main:', r.top.map(([k, v]) => `${k} ${v}`).join(', '), '\n   shadow:', r.topShadow.map(([k, v]) => `${k} ${v}`).join(', '));
    }
    if (errors.length) console.log(`  ${name} errors:`, errors.slice(0, 4));
    await p.close();
  }
}
await b.close();
if (cfg.out) writeFileSync(cfg.out, JSON.stringify(results, null, 1));
// summary: counts from the first round, frame time the best (lowest) median over the rounds
if (rounds > 1) {
  console.log('\nbest-of frame ms over', rounds, 'rounds:');
  for (const [view] of views) console.log(view.padEnd(8), builds.map(([n]) => `${n} ${Math.min(...results.filter(r => r.build === n && r.view === view).map(r => r.ms)).toFixed(1)}`).join('   '));
}
