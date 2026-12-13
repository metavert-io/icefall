// usage: node tools/packmap.mjs <out.png> [x0,z0,x1,z1] [m per pixel]
// A map of the baked mountain from its packs (web/public/data/mountain/): hillshade, the surface codes as colours, the
// glacier's crevasses (black), bergschrund (orange), seracs (purple dots), the landmarks (red), north up.
import { loadMountain } from '../web/src/world/mountain.js';
import { writePng } from './png.mjs';
const [out, win = '-2400,-3600,2600,2000', mpp = '5'] = process.argv.slice(2);
const [x0, z0, x1, z1] = win.split(',').map(Number), s = +mpp, W = Math.round((x1 - x0) / s), H = Math.round((z1 - z0) / s);
const m = await loadMountain(new URL('../web/public/data/mountain/', import.meta.url).pathname);
const col = [[0.42, 0.4, 0.38], [0.6, 0.58, 0.55], [0.55, 0.5, 0.42], [0.62, 0.78, 0.9], [0.93, 0.95, 0.98], [0.35, 0.33, 0.3], [0.45, 0.55, 0.3], [0.2, 0.4, 0.6]];
const px = new Uint8Array(W * H * 4), L = [-0.5, 0.65, -0.55], ll = Math.hypot(...L);
for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
  const x = x0 + (c + 0.5) * s, z = z0 + (r + 0.5) * s, n = m.normalAt(x, z, s), sh = Math.max(0, (n[0] * L[0] + n[1] * L[1] + n[2] * L[2]) / ll);
  const k = col[m.surfaceCodeAt(x, z)] ?? [1, 0, 1], h = m.heightAt(x, z);
  const cont = Math.floor(h / 50) !== Math.floor(m.heightAt(x + s, z) / 50) || Math.floor(h / 50) !== Math.floor(m.heightAt(x, z + s) / 50);
  const v = k.map(q => q * (0.3 + 0.85 * sh) * (cont ? 0.82 : 1));
  px.set([...v.map(q => Math.min(255, Math.round(q * 255))), 255], (r * W + c) * 4);
}
const dot = (x, z, rgb, rad = 0) => { const c = Math.round((x - x0) / s), r = Math.round((z - z0) / s); for (let a = -rad; a <= rad; a++) for (let b = -rad; b <= rad; b++) { const cc = c + a, rr = r + b; if (cc >= 0 && rr >= 0 && cc < W && rr < H) px.set([...rgb, 255], (rr * W + cc) * 4); } };
const G = m.glacier;
if (G) {
  const line = (L2, rgb) => { for (let j = 0; j + 1 < L2.points.length; j++) { const [ax, , az] = L2.points[j], [bx, , bz] = L2.points[j + 1]; for (let t = 0; t <= 1; t += 0.2) dot(ax + (bx - ax) * t, az + (bz - az) * t, rgb); } };
  for (const c of G.crevasses) line(c, c.kind === 'icefall' ? [90, 0, 120] : c.kind === 'marginal' ? [150, 30, 30] : c.kind === 'splaying' ? [20, 100, 20] : [10, 10, 30]);
  if (G.bergschrund) line(G.bergschrund, [255, 140, 0]);
  for (const b of G.seracs ?? []) dot(b.at[0], b.at[2], [160, 60, 220], 0);
}
for (const [k, p] of Object.entries(m.landmarks)) dot(p[0], p[2], [230, 20, 20], 3);
writePng(out, W, H, px);
console.log(`${out}: ${W}x${H} at ${s} m a pixel; landmarks`, JSON.stringify(m.landmarks));
