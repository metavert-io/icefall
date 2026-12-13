// ?perf: what each frame costs. An overlay with the frame rate, the CPU's time per frame (the page's own work), the GPU's
// time (timestamp queries per render and compute pass, resolved every few frames), draw calls and triangles, and a switch
// per part of the picture (terrain, trees, sea, rivers and lakes, sky, the city, the flood, shadows, post-processing, the
// simulations) so its cost can be read off by turning it off and on. window.__perf is the same for tools/perf.mjs:
//   __perf.parts                     names
//   __perf.set(name, on)             switch a part
//   __perf.sample(frames) -> Promise { fps, cpu, gpu, gpuRender, gpuCompute, calls, triangles, computeCalls, passes }
//                                    medians over the frames (gpu in ms; passes: the GPU time of each labelled pass)
// GPU times are only there when the renderer was made with trackTimestamp (the page does that under ?perf or ?gpu).
export function createPerf({ renderer, parts, show = true, frame = null }) {
  const on = Object.fromEntries(Object.keys(parts).map(k => [k, true]));
  const hist = { cpu: [], gpu: [], gpuR: [], gpuC: [], calls: [], tris: [], comp: [], dt: [] };
  const pool = t => renderer.backend?.timestampQueryPool?.[t];
  let frameStart = 0, last = performance.now(), resolving = false, waiters = [], lastPasses = {};
  let el = null, table = null;
  if (show) {
    el = document.createElement('div'); el.id = 'perf';
    Object.assign(el.style, { position: 'fixed', left: '12px', top: '12px', zIndex: 40, background: '#0b1016e6', border: '1px solid #ffffff22', borderRadius: '10px', padding: '8px 10px', font: '11px ui-monospace, monospace', color: '#dfe8ee', minWidth: '230px', pointerEvents: 'auto' });
    table = document.createElement('div'); el.appendChild(table);
    const sw = document.createElement('div'); Object.assign(sw.style, { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '2px 10px', marginTop: '6px' });
    for (const k of Object.keys(parts)) {
      const l = document.createElement('label'), c = document.createElement('input'); c.type = 'checkbox'; c.checked = true;
      c.onchange = () => api.set(k, c.checked); l.append(c, ' ' + k); sw.appendChild(l); parts[k].box = c;
    }
    el.appendChild(sw); document.body.appendChild(el);
  }
  const med = a => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
  const push = (a, v, n = 240) => { a.push(v); if (a.length > n) a.shift(); };
  async function resolve() {
    if (resolving || !renderer.backend?.trackTimestamp) return;
    resolving = true;
    try {
      const [r, c] = await Promise.all([renderer.resolveTimestampsAsync('render'), renderer.resolveTimestampsAsync('compute')]);
      const rp = pool('render'), cp = pool('compute');
      // the passes of the last frame resolved, by label (render passes in the order they ran: shadows, the scene, post)
      const passes = {};
      for (const [p, kind] of [[rp, 'r'], [cp, 'c']]) {
        if (!p?.timestamps) continue;
        const frames = p.frames ?? []; const f = frames[frames.length - 1];
        for (const [uid, ms] of p.timestamps) { const m = uid.match(/^(.):(\d+):(.*):f(\d+)$/); if (!m || +m[4] !== f) continue; const key = kind === 'r' ? `render ${m[2]}` : 'compute'; passes[key] = (passes[key] ?? 0) + ms; }
      }
      lastPasses = passes;
      if (r != null) push(hist.gpuR, r); if (c != null) push(hist.gpuC, c ?? 0);
      push(hist.gpu, (r ?? 0) + (c ?? 0));
    } catch { /* (a lost frame's queries) */ } finally { resolving = false; }
  }
  const api = {
    parts: Object.keys(parts),
    get state() { return { ...on }; },
    set(name, v) { const p = parts[name]; if (!p) return false; on[name] = !!v; p.set(!!v); if (p.box) p.box.checked = !!v; return true; },
    begin() { frameStart = performance.now(); },
    // after the frame's render: the CPU time since begin(), the renderer's counts, and every 4th frame the GPU's timestamps
    end() {
      const now = performance.now();
      push(hist.cpu, now - frameStart); push(hist.dt, now - last); last = now;
      const info = renderer.info;
      push(hist.calls, info.render.drawCalls); push(hist.tris, info.render.triangles); push(hist.comp, info.compute.frameCalls);
      if (info.frame % 4 === 0) resolve();
      if (el && info.frame % 15 === 0) {
        const fps = 1000 / Math.max(1e-3, med(hist.dt.slice(-60)));
        const pv = Object.entries(lastPasses).map(([k, v]) => `<div style="opacity:.7">  ${k.padEnd(10)} ${v.toFixed(2)} ms</div>`).join('');
        table.innerHTML = `<b>${fps.toFixed(0)} fps</b> · ${renderer.domElement.width}×${renderer.domElement.height}` +
          `<div>CPU ${med(hist.cpu.slice(-60)).toFixed(1)} ms · GPU ${hist.gpu.length ? med(hist.gpu.slice(-30)).toFixed(1) + ' ms' : 'n/a'}</div>` +
          `<div>draws ${info.render.drawCalls} · tris ${(info.render.triangles / 1e6).toFixed(2)} M · compute ${info.compute.frameCalls}</div>` + pv;
      }
      if (waiters.length) for (const w of waiters) if (--w.left <= 0) w.done();
      waiters = waiters.filter(w => w.left > 0);
    },
    // the honest cost: `frames` frames rendered back to back, each waited for until the GPU has finished it (no vsync, no
    // timestamps: Apple GPUs' pass timestamps under Dawn are not usable), so a frame's time is its CPU and GPU work in a
    // row; medians and the 10th percentile (the quietest frames: the GPU is shared with other pages)
    async bench(frames = 60) {
      if (!frame) return null;
      const q = renderer.backend.device.queue, ms = [], cpu = [], calls = [], tris = [];
      renderer.setAnimationLoop(null); const ar = renderer.info.autoReset; renderer.info.autoReset = false;
      await q.onSubmittedWorkDone();
      for (let n = 0; n < frames; n++) { renderer.info.reset(); const t0 = performance.now(); frame(); cpu.push(performance.now() - t0); await q.onSubmittedWorkDone(); ms.push(performance.now() - t0); calls.push(renderer.info.render.drawCalls); tris.push(renderer.info.render.triangles); }
      renderer.info.autoReset = ar; renderer.setAnimationLoop(frame);
      const s = [...ms].sort((a, b) => a - b);
      return { ms: +med(ms).toFixed(2), cpu: +med(cpu).toFixed(2), p10: +s[Math.floor(s.length * 0.1)].toFixed(2), p90: +s[Math.floor(s.length * 0.9)].toFixed(2), calls: med(calls), triangles: med(tris) };
    },
    // medians over the next `frames` frames (after clearing the history)
    sample(frames = 120) {
      for (const k of Object.keys(hist)) hist[k].length = 0;
      return new Promise(res => waiters.push({ left: frames, done: async () => {
        await resolve(); await new Promise(r => setTimeout(r, 50)); await resolve();
        res({ fps: +(1000 / Math.max(1e-3, med(hist.dt))).toFixed(1), dtP90: +[...hist.dt].sort((a, b) => a - b)[Math.floor(hist.dt.length * 0.9)]?.toFixed(1), cpu: +med(hist.cpu).toFixed(2), gpu: +med(hist.gpu).toFixed(2), gpuRender: +med(hist.gpuR).toFixed(2), gpuCompute: +med(hist.gpuC).toFixed(2), calls: med(hist.calls), triangles: med(hist.tris), computeCalls: med(hist.comp), gpuSamples: hist.gpu.length, passes: Object.fromEntries(Object.entries(lastPasses).map(([k, v]) => [k, +v.toFixed(2)])) });
      } }));
    },
  };
  return api;
}
