// The route's map: the route's box from above (hillshade, glacier, open crevasses, the bergschrund, seracs, the faces' boxes),
// the route coloured by section, its anchors and the landmarks. For looking at what the planner did.
// usage: node tools/route-map.mjs [out.png] [metres per pixel (2)] [x0,z0,x1,z1 crop]
import { readFileSync } from 'node:fs';
import { loadMountain } from '../web/src/world/mountain.js';
import { writePng } from './png.mjs';

const ROOT = new URL('..', import.meta.url).pathname, out = process.argv[2] ?? 'out/route-map.png', mpp = +(process.argv[3] ?? 2);
const M = await loadMountain(ROOT + 'web/public/data/mountain/'), R = JSON.parse(readFileSync(ROOT + 'web/public/data/route/route.json', 'utf8'));
let [x0, z0, x1, z1] = process.argv[4]?.split(',').map(Number) ?? (() => { const S = R.samples; let a = [1e9, 1e9, -1e9, -1e9]; for (const s of S) { a[0] = Math.min(a[0], s[0]); a[1] = Math.min(a[1], s[2]); a[2] = Math.max(a[2], s[0]); a[3] = Math.max(a[3], s[2]); } return [a[0] - 150, a[1] - 150, a[2] + 150, a[3] + 150]; })();
const w = Math.round((x1 - x0) / mpp), h = Math.round((z1 - z0) / mpp), px = new Uint8Array(w * h * 4);
const G = M.glacier, seracs = G?.seracs ?? [];
const SEC = { hike: [230, 160, 40], glacier: [40, 120, 255], icefall: [0, 220, 220], bergschrund: [200, 60, 255], pitch: [255, 40, 40], snow: [255, 255, 255], ridge: [255, 130, 200], summit: [255, 255, 0] };
for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
  const x = x0 + (i + 0.5) * mpp, z = z0 + (j + 0.5) * mpp, n = M.normalAt(x, z), shade = Math.max(0.15, n[0] * -0.5 + n[1] * 0.7 + n[2] * -0.5);
  const s = M.surfaceCodeAt(x, z), base = [[120, 110, 100], [150, 145, 135], [140, 125, 105], [170, 205, 225], [235, 240, 245], [90, 85, 80], [90, 120, 60], [60, 90, 120]][s] ?? [128, 128, 128];
  let c = base.map(v => v * shade);
  const cv = M.crevasseAt?.(x, z);
  if (cv && cv.distance < 0) c = cv.kind === 'bergschrund' ? [120, 0, 160] : [0, 30, 110];
  const k = (j * w + i) * 4; px[k] = Math.min(255, c[0]); px[k + 1] = Math.min(255, c[1]); px[k + 2] = Math.min(255, c[2]); px[k + 3] = 255;
}
const dot = (x, z, col, r = 1) => { const ci = Math.round((x - x0) / mpp), cj = Math.round((z - z0) / mpp); for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) { const i = ci + di, j = cj + dj; if (i < 0 || j < 0 || i >= w || j >= h) continue; const k = (j * w + i) * 4; px[k] = col[0]; px[k + 1] = col[1]; px[k + 2] = col[2]; } };
// seracs: their footprints (an oriented box)
for (const s of seracs) { const [a, b] = s.size, cy = Math.cos(s.yaw), sy = Math.sin(s.yaw); for (let u = -a / 2; u <= a / 2; u += mpp * 0.7) for (let v = -b / 2; v <= b / 2; v += mpp * 0.7) dot(s.at[0] + u * cy - v * sy, s.at[2] + u * sy + v * cy, [150, 255, 255], 0); }
for (const b of M.json?.faces?.boxes ?? []) void b;
for (const s of R.samples) dot(s[0], s[2], SEC[R.sections[s[8]].kind] ?? [255, 255, 255], 1);
for (const a of R.anchors) dot(a.at[0], a.at[2], a.kind === 'wand' ? [255, 140, 0] : a.kind === 'cairn' ? [120, 80, 40] : a.kind === 'station' ? [255, 255, 0] : a.role === 'handline' ? [255, 0, 255] : [0, 0, 0], a.kind === 'station' ? 2 : 0);
for (const [k, p] of Object.entries(M.landmarks)) { dot(p[0], p[2], [255, 0, 0], 3); void k; }
writePng(out, w, h, px, 4);
console.log(out, w, 'x', h, `box ${x0},${z0},${x1},${z1}`);
