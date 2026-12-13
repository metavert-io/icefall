// The massif: the Skaldhorn and its glacier's valley, stage by stage (each a function the bake and other scenes
// build on), with its checks (npm test).
//   1. land16: deep time's carved land (scenes/deeptime.ts, frozen by tools/deeptime.mjs) on the 16 m grid.
//   2. sculpt: the glacier's valley given the long profile the climb needs (a riegel for the icefall, the basin above it,
//      the cirque's headwall), by moving its floor and lower walls up or down together, so the U-shaped cross-section the
//      ice carved is kept; and the peak brought to its height, its upper slopes compressed (the shape kept).
//   3. glacier: the Skald Glacier today (the glacier op: shallow ice to steady state, crevasses, the bergschrund) on a
//      16 m window over the valley, and the Little Ice Age glacier (a lower equilibrium line) whose margins the moraines
//      mark.
//   4. seracs: the icefall's blocks (the seracs op: power-diagram cells of a stepped slab, broken, leaning, snow-capped), a lane
//      left for the route.
//   5. core: the 4 m core grid (stage 'core' in scenes/core.ts).
import { graph } from 'daedala';
import { existsSync, statSync } from 'node:fs';
import { CORE, FROZEN, VALLEY, GLACIER, ICEFALL_LANE } from './plan.ts';

const frozenStamp = () => (existsSync(FROZEN.dir + FROZEN.file + '.bin') ? Math.round(statSync(FROZEN.dir + FROZEN.file + '.bin').mtimeMs) : 0);

export function buildLand16(g: any) {
  return g.once('land16', () => {
    const grid = g.heightfield('land16_grid', { size: [CORE.size, CORE.size], dx: 16, center: CORE.center, layers: { height: 0 } });
    return g.fieldwrangle('land16', grid, {
      reads: [], writes: ['height', 'erosion', 'iceAge'], params: { dir: FROZEN.dir, file: FROZEN.file, stamp: frozenStamp() },
      code: ({ n, height, erosion, iceAge, params }: any) => {
        // (node:fs through the process: the frozen file's stamp is in params, so a new freeze cooks this again)
        const fs = (globalThis as any).process.getBuiltinModule('node:fs');
        const head = JSON.parse(fs.readFileSync(params.dir + params.file + '.json', 'utf8')), buf = fs.readFileSync(params.dir + params.file + '.bin');
        const N = head.dims[0] * head.dims[1]; if (N !== n) throw new Error(`frozen deep time is ${head.dims}, the grid ${n} cells`);
        const layer = (name: string) => new Float32Array(buf.buffer, buf.byteOffset + head.layers.indexOf(name) * N * 4, N);
        height.set(layer('height')); erosion.set(layer('erosion')); iceAge.set(layer('iceAge'));
      },
    });
  });
}

// the valley's long profile: the planned floor (m) at z along the glacier's axis, and how much of the change each cell takes
export function buildSculpt(g: any) {
  return g.once('sculpt', () => {
    const land = buildLand16(g);
    return g.fieldwrangle('sculpt', land, {
      reads: [], writes: ['height', 'axis', 'trough'], params: { V: VALLEY },
      code: ({ n, x, z, height, axis, trough, params, smooth, noise }: any) => {
        const V = params.V, prof = V.profile as number[][], A = V.axis as number[][];
        const at = (tab: number[][], Z: number) => { if (Z <= tab[0][0]) return tab[0][1]; for (let j = 0; j + 1 < tab.length; j++) { const [z0, h0] = tab[j], [z1, h1] = tab[j + 1]; if (Z <= z1) return h0 + (h1 - h0) * (Z - z0) / (z1 - z0); } return tab[tab.length - 1][1]; };
        // the trough's axis: x at z (and its direction, for distances measured across it)
        const ax = (Z: number) => at(A.map(p => [p[1], p[0]]), Z), fw = (Z: number) => at(V.floorHalf, Z);
        for (let i = 0; i < n; i++) {
          const X = x[i], Z = z[i];
          const along = smooth(V.from - 400, V.from, Z) * (1 - smooth(V.to, V.to + 300, Z));
          if (along <= 0) continue;
          const slope = (ax(Z + 20) - ax(Z - 20)) / 40, d = Math.abs(X - ax(Z)) / Math.hypot(1, slope);
          // the U: a gently rounded floor, then walls that steepen up to the trimline (the ice's old surface), then the
          // grown land; a little wander so the walls are not ruled
          const f = fw(Z) * (1 + 0.15 * (noise(X / 400, 1.1, Z / 400) - 0.5)), floor = at(prof, Z);
          const u = d < f ? floor + 18 * (d / f) ** 2 : floor + 18 + V.wall * Math.pow((d - f) / V.wallReach, 1.7);
          const w = along * (1 - smooth(V.wallReach * 0.8 + f, V.wallReach * 1.25 + f, d));
          // carve down to the U where the land stands above it; fill up to it on the floor (the old overdeepened basins)
          let h = height[i];
          if (h > u) h = h + (u - h) * w;
          else h = h + (u - h) * w * (1 - smooth(f, f * 1.8, d));
          trough[i] = w; axis[i] = d < 16 ? 1 : 0;
          height[i] = h;
        }
        // the peak: heights above `peak.from` compressed toward `peak.top` (the summit's height), the shape kept
        let mx = -Infinity; for (let i = 0; i < n; i++) if (Math.hypot(x[i] - V.peak.at[0], z[i] - V.peak.at[1]) < 600) mx = Math.max(mx, height[i]);
        const f0 = V.peak.from, k = (V.peak.top - f0) / Math.max(1, mx - f0);
        for (let i = 0; i < n; i++) if (height[i] > f0) height[i] = f0 + (height[i] - f0) * k;
      },
    });
  });
}

// the Skald Glacier today (ela) and at its Little Ice Age extent (ela - liaDrop), on a window over the valley
export function buildGlacier(g: any) {
  return g.once('glacier', () => {
    const sculpt = buildSculpt(g), W = GLACIER.window;
    const grid = g.heightfield('glacier_grid', { size: [W[1][0] - W[0][0], W[1][1] - W[0][1]], dx: GLACIER.dx, center: [(W[0][0] + W[1][0]) / 2, (W[0][1] + W[1][1]) / 2], layers: { height: 0 } });
    const bed = g.fieldwrangle('glacier_bed', [grid, sculpt], { reads: [], writes: ['height'], code: ({ n, x, z, height, input }: any) => { const r = input(1); for (let i = 0; i < n; i++) height[i] = r.sample('height', x[i], z[i]); } });
    const common = { beta: GLACIER.beta, maxAcc: GLACIER.maxAcc, maxAbl: GLACIER.maxAbl, years: 1500, minYears: 200, smooth: GLACIER.smooth, shed: GLACIER.shed, cfl: GLACIER.cfl };
    const today = g.glacier('skald', bed, { ...common, ela: GLACIER.ela, crevasses: GLACIER.crevasses, schrund: GLACIER.schrund });
    const lia = g.glacier('skald_lia', bed, { ...common, ela: GLACIER.ela - GLACIER.liaDrop, crevasses: { off: true }, schrund: { off: true } });
    // (the blocks keep every point of them clear of the route's lane and a margin each side; the op builds them broken:
    // fresh fracture cuts, split blocks, fallen pieces, so there is no fracture pass after it)
    const blocks = g.seracs('serac_blocks', today, { ...GLACIER.seracs, corridor: [{ ...ICEFALL_LANE, width: ICEFALL_LANE.width + GLACIER.laneMargin }] });
    return { sculpt, bed, today, lia, blocks, pieces: blocks };
  });
}

export default graph('massif', g => {
  const { sculpt, today, lia, pieces } = buildGlacier(g);
  const known = frozenStamp() ? '' : '2026-12-13: deep time not frozen yet (node --import ./tools/register.mjs tools/deeptime.mjs)';
  g.assert('relief_of_a_big_peak', sculpt, { expect: ['fields.terrain.layers.height.max > 3750', 'fields.terrain.layers.height.max < 3950', 'fields.terrain.layers.height.min < 2100'], values: ['fields.terrain.layers.height.max', 'fields.terrain.layers.height.min'], known });
  // the glacier: steady, its budget closed, its tongue where the hut is, crevasses and an icefall
  // (steady: the yearly balance equals what leaves the window's edges, the other glaciers that flow out of it, less what clipping
  // adds back on steep walls, within 8 %; clipping (thin fast ice overdrained on the cirque walls, given back) under 15 % of the
  // accumulation: the window holds many steep walls under thin ice; the glacier op's own tests hold it to 1e-4 on a valley)
  g.assert('glacier_steady_and_balanced', today, { expect: ['detail.glacier.steady < 5e-4', 'abs(detail.glacier.accumulation + detail.glacier.ablation - detail.glacier.budget.outflow / detail.glacier.years + detail.glacier.budget.clipped / detail.glacier.years) < 0.08 * detail.glacier.accumulation', 'detail.glacier.budget.clipped < 0.15 * detail.glacier.accumulation * detail.glacier.years'], values: ['detail.glacier.steady', 'detail.glacier.accumulation', 'detail.glacier.ablation', 'detail.glacier.tongue', 'detail.glacier.aar'], known });
  g.assert('crevasses_and_icefall', today, { expect: ['detail.glacier.crevasses.byKind.transverse > 10', 'detail.glacier.crevasses.byKind.icefall > 5', 'detail.glacier.bergschrund.lines >= 1'], values: ['detail.glacier.crevasses.byKind', 'detail.glacier.bergschrund.length'], known });
  g.assert('lia_reached_further', lia, { expect: ['detail.glacier.tongue < 2300'], values: ['detail.glacier.area', 'detail.glacier.tongue'], known });
  g.assert('seracs_only_on_the_step', pieces, { expect: ['detail.seracs.count > 20', `detail.seracs.minBedSlope >= ${GLACIER.seracs.slope}`], values: ['detail.seracs.count', 'detail.seracs.minBedSlope', 'detail.seracs.heights'], known });
});
