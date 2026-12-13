// The snow's shots: one page load, then for each shot: a preset or settings (app.weather.set), a camera, an optional run of the
// time-lapse, a wait, and a JPEG. usage: node tools/snowshots.mjs '<json>'
//   { url, out: dir, w, h, shots: [{ name, set: {...}, cam: [x, y, z, lx, ly, lz], t (hours of day), run: hours of time-lapse
//     (at speed h/s), speed, wait (ms) }] }
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
const cfg = JSON.parse(process.argv[2]);
mkdirSync(cfg.out, { recursive: true });
const b = await chromium.launch({ headless: true, args: ['--enable-unsafe-webgpu', '--enable-gpu', '--use-angle=metal', '--ignore-gpu-blocklist'] });
const p = await b.newPage({ viewport: { width: cfg.w ?? 1600, height: cfg.h ?? 900 } });
p.on('console', m => { if (m.type() === 'error') console.log('[error]', m.text().slice(0, 400)); });
p.on('pageerror', e => console.log('[pageerror]', String(e).slice(0, 600)));
await p.goto(cfg.url);
await p.waitForFunction(() => window.__demo?.ready || window.__demo?.error, null, { timeout: 300000 });
const err = await p.evaluate(() => window.__demo?.error); if (err) { console.log('page error', err); process.exit(1); }
for (const s of cfg.shots) {
  await p.evaluate(s2 => {
    const app = window.__app, W = app.weather;
    if (s2.t !== undefined) app.setTime(s2.t);
    if (s2.set) W.set(s2.set);
    if (s2.cam) app.fly.pose(s2.cam.slice(0, 3), s2.cam.slice(3));
    if (s2.run) W.set({ timelapse: true, speed: s2.speed ?? 4 });
  }, s);
  if (s.run) { await p.waitForTimeout(s.run / (s.speed ?? 4) * 1000); await p.evaluate(() => window.__app.weather.set({ timelapse: false })); }
  await p.waitForTimeout(s.wait ?? 2500);
  const file = `${cfg.out}/${s.name}.jpg`;
  await p.screenshot({ path: file, type: 'jpeg', quality: cfg.quality ?? 88 });
  const info = await p.evaluate(() => ({ simHours: window.__app.weather.state.simHours.toFixed(2), preset: window.__app.weather.state.preset }));
  console.log(file, JSON.stringify(info));
}
await b.close();
