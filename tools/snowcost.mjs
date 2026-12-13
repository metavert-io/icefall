// The snow's cost: per preset and view, the frame's draws, triangles, CPU ms (the page's own work), GPU ms (render and compute)
// and MB uploaded a frame (writeBuffer), with the time-lapse off and on. usage: node tools/snowcost.mjs '<json>'
//   { url, views: { name: [x, y, z, lx, ly, lz] }, presets: [...], timelapse: true, frames: 120, out: file.json }
import { chromium } from 'playwright';
import { writeFileSync } from 'node:fs';
const cfg = JSON.parse(process.argv[2]);
const init = () => {
  const P = window.__up = { bytes: 0, frames: 0, on: false };
  if (window.GPUQueue) {
    const wb = GPUQueue.prototype.writeBuffer;
    GPUQueue.prototype.writeBuffer = function (buf, off, data, dOff = 0, size) { if (P.on) P.bytes += size !== undefined ? size * (data.BYTES_PER_ELEMENT ?? 1) : (data.byteLength ?? 0); return wb.apply(this, arguments); };
    const wt = GPUQueue.prototype.writeTexture;
    GPUQueue.prototype.writeTexture = function (dst, data) { if (P.on) P.bytes += data.byteLength ?? 0; return wt.apply(this, arguments); };
  }
  const raf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = cb => raf(t => { if (P.on) P.frames++; cb(t); });
};
const b = await chromium.launch({ headless: true, args: ['--enable-unsafe-webgpu', '--enable-gpu', '--use-angle=metal', '--ignore-gpu-blocklist', '--disable-frame-rate-limit'] });
const p = await b.newPage({ viewport: { width: 1600, height: 900 } });
await p.addInitScript(init);
await p.goto(cfg.url);
await p.waitForFunction(() => window.__demo?.ready && window.__perf, null, { timeout: 300000 });
const rows = [];
for (const preset of cfg.presets) for (const [view, cam] of Object.entries(cfg.views)) for (const tl of cfg.timelapse ? [false, true] : [false]) {
  await p.evaluate(([pr, c, t]) => { const app = window.__app; app.weather.set({ preset: pr, timelapse: t, speed: 4 }); app.fly.pose(c.slice(0, 3), c.slice(3)); }, [preset, cam, tl]);
  await p.waitForTimeout(cfg.settle ?? 4000);
  await p.evaluate(() => { window.__up.bytes = 0; window.__up.frames = 0; window.__up.on = true; });
  const s = await p.evaluate(n => window.__perf.sample(n), cfg.frames ?? 120);
  const up = await p.evaluate(() => { const u = window.__up; u.on = false; return u.bytes / Math.max(1, u.frames) / 1e6; });
  const snowCpu = await p.evaluate(() => window.__app.weather.cpuMs ?? 0);
  const parts = await p.evaluate(() => Object.fromEntries(Object.entries(window.__app.weather.costs ?? {}).map(([k, v]) => [k, +v.toFixed(2)])));
  const r = { preset, view, timelapse: tl, fps: +s.fps.toFixed(1), cpu: +s.cpu.toFixed(2), gpu: +(s.gpu ?? 0).toFixed(2), gpuCompute: +(s.gpuCompute ?? 0).toFixed(2), draws: s.calls, triangles: s.triangles, computeCalls: s.computeCalls, mbPerFrame: +up.toFixed(4), snowCpu: +snowCpu.toFixed(3), parts };
  rows.push(r);
  console.log(`${preset.padEnd(9)} ${view.padEnd(8)} ${tl ? 'TL ' : '   '} fps ${String(r.fps).padStart(5)} cpu ${r.cpu.toFixed(2).padStart(5)} ms gpu ${r.gpu.toFixed(2).padStart(6)} ms (compute ${r.gpuCompute.toFixed(2)}) draws ${String(r.draws).padStart(4)} tris ${(r.triangles / 1e6).toFixed(2)} M compute ${r.computeCalls} up ${r.mbPerFrame.toFixed(4)} MB snow-cpu ${r.snowCpu.toFixed(2)} ms ${JSON.stringify(r.parts)}`);
}
if (cfg.out) writeFileSync(cfg.out, JSON.stringify(rows, null, 1));
await b.close();
