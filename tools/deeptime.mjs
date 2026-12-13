// Deep time, frozen: cook scenes/deeptime.ts (the young range, uplift, rivers, the ice age carving it) and write the carved
// land as a file the massif reads (FROZEN below), so later work on Daedala (whose every change re-cooks everything) does not
// run the ice age again. Layers on the 16 m grid: height (the land after the ice), rivers (before the ice), erosion (what
// the ice took), iceAge (the ice-age ice, m). Run: node --import ./tools/register.mjs tools/deeptime.mjs (daedala bake deeptime)
import { mkdirSync, writeFileSync } from 'node:fs';
import { graph, cook, closeGpu, recordOutput } from 'daedala';
import { buildDeepTime } from '../scenes/deeptime.ts';
import { FROZEN } from '../scenes/plan.ts';

const t0 = performance.now();
const G = graph('deeptime-bake', g => { const d = buildDeepTime(g); g.output(d.rivers, d.iceAge); });
const { values } = await cook(G, { cacheDir: new URL('../.daedala/cache/', import.meta.url).pathname });
const R = values.get('rivers').fields.get('terrain'), I = values.get('ice_age').fields.get('terrain');
const [nx, nz] = R.dims, dx = R.dx, ox = R.origin[0], oz = R.origin[2], [inx, inz] = I.dims, idx = I.dx, iox = I.origin[0], ioz = I.origin[2];
const bil = (a, x, z) => { let fx = (x - iox) / idx - 0.5, fz = (z - ioz) / idx - 0.5; fx = Math.max(0, Math.min(inx - 1.0001, fx)); fz = Math.max(0, Math.min(inz - 1.0001, fz)); const i = Math.floor(fx), k = Math.floor(fz), u = fx - i, v = fz - k, c = k * inx + i; return (a[c] * (1 - u) + a[c + 1] * u) * (1 - v) + (a[c + inx] * (1 - u) + a[c + inx + 1] * u) * v; };
const rivers = R.layer('height'), ero = I.layer('erosion'), iceA = I.layer('ice'), N = nx * nz;
const height = new Float32Array(N), erosion = new Float32Array(N), iceAge = new Float32Array(N);
for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) {
  const c = k * nx + i, x = ox + (i + 0.5) * dx, z = oz + (k + 0.5) * dx;
  erosion[c] = bil(ero, x, z); iceAge[c] = bil(iceA, x, z); height[c] = rivers[c] - erosion[c];
}
mkdirSync(FROZEN.dir, { recursive: true });
const layers = { height, rivers: Float32Array.from(rivers), erosion, iceAge }, header = { dims: [nx, nz], dx, origin: [ox, oz], layers: Object.keys(layers), made: new Date().toISOString() };
writeFileSync(FROZEN.dir + FROZEN.file + '.json', JSON.stringify(header));
writeFileSync(FROZEN.dir + FROZEN.file + '.bin', Buffer.concat(Object.values(layers).map(a => Buffer.from(a.buffer))));
for (const f of ['.json', '.bin']) recordOutput(FROZEN.dir + FROZEN.file + f, { graph: G, nodes: ['rivers', 'ice_age'] });
console.log(`deep time frozen: ${nx}x${nz} @ ${dx} m, ${((performance.now() - t0) / 1000).toFixed(1)} s -> ${FROZEN.dir}${FROZEN.file}.*`);
await closeGpu();
