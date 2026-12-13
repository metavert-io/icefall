// usage: node --import ./tools/register.mjs tools/hillshade.mjs <scene.ts> <node> <out.png> [layer for blue tint, e.g. ice]
// A map of a height field node: hillshade from the north-west, hypsometric tint, contours every 100 m, north up. Cooks the
// node (cached) and prints the height range.
import { cook, loadGraph, closeGpu } from 'daedala';
import { writePng } from './png.mjs';
const [scene, nodeName, out, tint] = process.argv.slice(2);
const G = await loadGraph(scene);
const { values } = await cook(G, { nodes: [nodeName], cacheDir: new URL('../.daedala/cache/', import.meta.url).pathname });
const geo = values.get(nodeName), f = [...geo.fields.values()][0];
const [nx, nz] = f.dims, dx = f.dx, H = f.layer('height'), T = tint && f.layers.has(tint) ? f.layer(tint) : null;
let mn = Infinity, mx = -Infinity; for (const v of H) { mn = Math.min(mn, v); mx = Math.max(mx, v); }
const px = new Uint8Array(nx * nz * 4), at = (i, k) => H[Math.max(0, Math.min(nz - 1, k)) * nx + Math.max(0, Math.min(nx - 1, i))];
const L = [-0.5, 0.6, -0.62]; const ll = Math.hypot(...L);
for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) {
  const c = k * nx + i, hx = (at(i + 1, k) - at(i - 1, k)) / (2 * dx), hz = (at(i, k + 1) - at(i, k - 1)) / (2 * dx);
  const n = [-hx, 1, -hz], nl = Math.hypot(...n), sh = Math.max(0, (n[0] * L[0] + n[1] * L[1] + n[2] * L[2]) / nl / ll);
  const t = (H[c] - 1800) / 2200, base = [0.35 + 0.5 * t, 0.42 + 0.35 * t, 0.3 + 0.55 * t];
  let col = base.map(v => v * (0.25 + 0.85 * sh));
  if (T && T[c] > 1) { const w = Math.min(1, T[c] / 40); col = col.map((v, j) => v * (1 - w * 0.6) + [0.55, 0.75, 1][j] * w * 0.6 * (0.4 + 0.6 * sh)); }
  const cont = Math.floor(H[c] / 100) !== Math.floor(at(i + 1, k) / 100) || Math.floor(H[c] / 100) !== Math.floor(at(i, k + 1) / 100);
  if (cont) col = col.map(v => v * 0.7);
  const row = k;   // z increases southward: north (z min) at the top
  px.set([...col.map(v => Math.max(0, Math.min(255, Math.round(v * 255)))), 255], (row * nx + i) * 4);
}
// polylines (crevasses, the bergschrund) over the map, coloured by prim kind
if (geo.primCount) {
  const P = geo.P, kind = geo.prims.has('kind') ? geo.prims.data('kind') : null, W = geo.points.has('width') ? geo.points.data('width') : null;
  const cols = [[30, 30, 40], [170, 40, 40], [40, 120, 40], [120, 20, 140], [240, 140, 0]];
  const ox = f.origin[0], oz = f.origin[2];
  for (let p = 0; p < geo.primCount; p++) {
    const c = cols[kind ? kind[p] : 0] ?? [0, 0, 0];
    for (let v = geo.primStart[p]; v + 1 < geo.primStart[p + 1]; v++) {
      const a = geo.vertPoint[v], b = geo.vertPoint[v + 1];
      for (let t = 0; t <= 1; t += 0.1) {
        const x = P[a * 3] + (P[b * 3] - P[a * 3]) * t, z = P[a * 3 + 2] + (P[b * 3 + 2] - P[a * 3 + 2]) * t;
        const i = Math.floor((x - ox) / dx), k = Math.floor((z - oz) / dx); if (i < 0 || k < 0 || i >= nx || k >= nz) continue;
        px.set([...c, 255], (k * nx + i) * 4);
      }
    }
  }
}
// small maps are scaled up (nearest) to about 900 pixels
const up = Math.max(1, Math.floor(900 / Math.max(nx, nz)));
if (up > 1) { const W = nx * up, Hh = nz * up, big = new Uint8Array(W * Hh * 4); for (let y = 0; y < Hh; y++) for (let x = 0; x < W; x++) big.set(px.subarray(((y / up | 0) * nx + (x / up | 0)) * 4, ((y / up | 0) * nx + (x / up | 0)) * 4 + 4), (y * W + x) * 4); writePng(out, W, Hh, big); }
else writePng(out, nx, nz, px);
console.log(`${nodeName}: ${nx}x${nz} @ ${dx} m, height ${mn.toFixed(0)}..${mx.toFixed(0)} m${T ? `, ${tint} max ${T.reduce((a, b) => Math.max(a, b), 0).toFixed(1)}` : ''} -> ${out}`);
await closeGpu();
