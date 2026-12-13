// The snow's bake: cook scenes/snow.ts and write web/public/data/snow/ for the page: the cornices (cornice.json + .bin: positions,
// normals, strata, crack, grow, root, triangles; the sections for corniceAt) and, once the glacier is baked, the snow
// bridges (bridges.*). Run: node --import ./tools/register.mjs bake-snow.mjs
import { fileURLToPath } from 'node:url';
import { graph, cook, closeGpu, recordOutput } from 'daedala';
import { buildSnow } from './scenes/snow.ts';
import { writePack } from './tools/packwrite.mjs';

const ROOT = new URL('.', import.meta.url).pathname, OUT = ROOT + 'web/public/data/snow/';
const t0 = performance.now();
const G = graph('snow-bake', g => {
  const s = buildSnow(g); g.output(s.cornices, ...(s.bridges ? [s.bridges] : []), ...(s.farBridges ? [s.farBridges] : []));
});
const { values } = await cook(G, { cacheDir: fileURLToPath(new URL('./.daedala/cache/', import.meta.url)), log: m => process.env.VERBOSE && console.log(m) });
// a mesh for the page: positions, smooth normals, per-point attributes (u8 0..1 or f32), triangles
function meshPack(g, attrs) {
  const P = g.P, n = g.pointCount, nT = g.primCount, I = new Uint32Array(nT * 3), N = new Float32Array(n * 3);
  for (let t = 0; t < nT; t++) for (let k = 0; k < 3; k++) I[t * 3 + k] = g.vertPoint[g.primStart[t] + k];
  for (let t = 0; t < nT; t++) {
    const a = I[t * 3] * 3, b = I[t * 3 + 1] * 3, c = I[t * 3 + 2] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const q of [a, b, c]) { N[q] += nx; N[q + 1] += ny; N[q + 2] += nz; }
  }
  for (let i = 0; i < n; i++) { const l = Math.hypot(N[i * 3], N[i * 3 + 1], N[i * 3 + 2]) || 1; N[i * 3] /= l; N[i * 3 + 1] /= l; N[i * 3 + 2] /= l; }
  const entries = [['position', Float32Array.from(P)], ['normal', N], ['index', Int32Array.from(I)]];
  for (const [k, kind] of attrs) {
    if (!g.points.has(k)) continue;
    const d = g.points.data(k);
    entries.push([k, kind === 'u8' ? Uint8Array.from(d, v => Math.round(Math.max(0, Math.min(1, v)) * 255)) : Float32Array.from(d)]);
  }
  return { entries, points: n, triangles: nT };
}
const c = values.get('cornices');
const cm = meshPack(c, [['strata', 'u8'], ['crack', 'u8'], ['grow', 'u8'], ['root', 'f32']]);
const cw = writePack(OUT, 'cornice', { version: 1, made: new Date().toISOString(), points: cm.points, triangles: cm.triangles, cornice: c.detail.cornice }, cm.entries.map(([k, a]) => [`layers.${k}`, a]));
for (const f of [cw.json, cw.bin]) recordOutput(f, { graph: G, nodes: ['cornices'] });
console.log(`cornices: ${cm.triangles} triangles, ${(cw.bytes / 1e6).toFixed(1)} MB, max overhang ${c.detail.cornice.maxOverhang} m, ${c.detail.cornice.crests.length} crests`);
for (const [node, file] of [['bridges', 'bridges'], ['bridges_far', 'bridges-far']]) {
  const b = values.get(node);
  if (!b || !b.primCount) { console.log(`${file}: none`); continue; }
  const bm = meshPack(b, [['thickness', 'f32'], ['span', 'u8'], ['hole', 'u8']]);
  const bw = writePack(OUT, file, { version: 1, made: new Date().toISOString(), points: bm.points, triangles: bm.triangles, snowbridge: { ...b.detail.snowbridge, crevasses: b.detail.snowbridge.crevasses.length } }, bm.entries.map(([k, a]) => [`layers.${k}`, a]));
  for (const f of [bw.json, bw.bin]) recordOutput(f, { graph: G, nodes: [node] });
  console.log(`${file}: ${bm.triangles} triangles, ${(bw.bytes / 1e6).toFixed(1)} MB, ${b.detail.snowbridge.crevasses.length} crevasses, ${b.detail.snowbridge.bridgedLength.toFixed(0)} m bridged`);
}
console.log(`${((performance.now() - t0) / 1000).toFixed(1)} s`);
await closeGpu();
