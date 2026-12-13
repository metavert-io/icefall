// The drawn ground's CPU twin agrees with the shader (mountain.drawnHeightAt). The terrain's own height node
// (render/terrain.js: Catmull-Rom on the core, the fine relief, the far ring and the hand-over between them) runs on the GPU
// at sample points (on the route's landmarks and scattered over the core and its edge) and is compared with
// world/mountain.js's drawnHeightAt. They share world/relief.js; this catches either side drifting.
import { graph, getGpu } from 'daedala';
import { Fn, instancedArray, instanceIndex, vec2 } from 'three/tsl';
import { createTerrain } from '../web/src/render/terrain.js';
import { mountain } from './mountainfield.ts';

const M = await mountain();
const stats: Record<string, number> = { missing: M ? 0 : 1 };
if (M) {
  // points: the landmarks, a scatter over the core, a band across the core's edge, and a few in the far ring
  let seed = 7; const rand = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
  const pts: number[][] = Object.values(M.landmarks).map((p: any) => [p[0] + 0.37, p[2] - 0.61]);
  for (let i = 0; i < 400; i++) pts.push([(rand() - 0.5) * 8000, (rand() - 0.5) * 8000]);
  for (let i = 0; i < 100; i++) pts.push([3800 + rand() * 400, (rand() - 0.5) * 8000]);
  for (let i = 0; i < 50; i++) pts.push([(rand() - 0.5) * 30000, 5000 + rand() * 10000]);
  const gpu = await getGpu();
  const app: any = { renderer: gpu.renderer, hooks: { surface: [] } };
  const terrain = createTerrain(app, M);
  const n = pts.length, inp = instancedArray(Float32Array.from(pts.flat()), 'vec2'), out = instancedArray(n, 'float');
  gpu.renderer.compute(Fn(() => { const p = inp.element(instanceIndex); out.element(instanceIndex).assign(terrain.heightNode(vec2(p.x, p.y))); })().compute(n));
  const got = new Float32Array(await gpu.renderer.getArrayBufferAsync(out.value));
  let worst = 0, worstCore = 0;
  pts.forEach(([x, z], i) => { const d = Math.abs(got[i] - M.drawnHeightAt(x, z)); worst = Math.max(worst, d); if (Math.abs(x) < 3800 && Math.abs(z) < 3800) worstCore = Math.max(worstCore, d); });
  Object.assign(stats, { points: n, worst, worstCore });
}
export default graph('relief', g => {
  const s = g.generate('twin', { params: { stats }, code: ({ params, detail }: any) => { Object.assign(detail, params.stats); return { P: [0, 0, 0] }; } });
  // (the GPU works in float32: heights of 2,000 to 4,000 m to about a millimetre or two)
  g.assert('drawn_ground_twin_matches_the_shader', s, { expect: ['detail.worstCore < 0.01', 'detail.worst < 0.02'], values: ['detail.worstCore', 'detail.worst', 'detail.points'], known: M ? '' : '2026-12-13: no mountain pack (npm run bake -- mountain)' });
});
