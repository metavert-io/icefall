// Deep time: the massif grown on a 16 m grid over the core.
//   1. The young range (land0): crests drawn as polylines with a height at each point, their flanks falling away at about
//      30 deg: the main east-west crest, the Skaldhorn on it, and the two ridges that run north from it round the glacier's
//      valley, with spurs. Under them a land at about 1,900 m tilted gently north.
//   2. Uplift along the same crests (the uplift op: two plates that part, no rift, so the lift is the spines and a little
//      background), so the range keeps rising while the rivers cut it.
//   3. Rivers for a million years (streampower: implicit stream-power incision, creep, talus): the flanks are dissected
//      into spurs and gullies, the valleys graded to the edges.
//   4. An ice age (streampower's glaciers): ice fills the valleys and carves them into troughs, the heads into cirques.
import { CORE, DEEP, ROUTE_PLAN } from './plan.ts';

const S = ROUTE_PLAN.summit;
// crests: points [x, z, height]
export const CRESTS = [
  // the main east-west crest, the Skaldhorn on it
  [[-4600, 2900, 2900], [-2800, 2300, 3250], [-1200, 1850, 3450], [-400, 1600, 3600], [S[0], S[1], 4000], [900, 1700, 3600], [1800, 1850, 3420], [3000, 2100, 3250], [4600, 1700, 2900]],
  // the west ridge round the glacier, falling north
  [[S[0], S[1], 4000], [-450, 800, 3620], [-1100, -350, 3420], [-1600, -1600, 3150], [-2100, -2900, 2850], [-2600, -4400, 2500]],
  // the east ridge
  [[S[0], S[1], 4000], [850, 750, 3620], [1450, -450, 3450], [1850, -1700, 3150], [2400, -3000, 2850], [2900, -4400, 2500]],
  // spurs
  [[-1100, -350, 3420], [-2300, -100, 3150], [-3600, 300, 2800]],
  [[1450, -450, 3450], [2600, -650, 3150], [3800, -400, 2800]],
  [[-1200, 1850, 3450], [-1700, 3300, 3050], [-1900, 4600, 2700]],
  [[1800, 1850, 3420], [2400, 3300, 3050], [2600, 4600, 2700]],
];
export const SPINES = CRESTS.map(c => ({ points: c.map(p => [p[0], p[1]]), height: 0.25, width: 700 }));
export const DEEP_DEFAULTS = { rate: 5e-4, background: 0.2, years: 1.2e6, K: 2.5e-5, Acrit: 6e3, kd: 0.01, talus: 42, iceYears: 1.2e5, every: 4000, ela: 2750, Kg: 5e-5, iceTalus: 48, flank: 0.62 };

export function buildDeepTime(g: any, opts: any = {}) {
  const o = { ...DEEP_DEFAULTS, ...opts };
  return g.once('deeptime', () => {
    const grid = g.heightfield('land0_grid', { size: [CORE.size, CORE.size], dx: DEEP.dx, center: CORE.center, layers: { height: 0 } });
    const land = g.fieldwrangle('land0', grid, {
      reads: [], writes: ['height'], seed: 3, params: { crests: CRESTS, flank: o.flank },
      code: ({ n, x, z, height, fbm, params }: any) => {
        const C = params.crests;
        for (let i = 0; i < n; i++) {
          const X = x[i], Z = z[i];
          // (a little noise on where the flanks lie, so the crests are not ruler-straight)
          const wob = 180 * (fbm(X / 1500, 0.3, Z / 1500, 3) - 0.5);
          let h = 1900 + 0.03 * (Z + 4096) + 0.012 * Math.abs(X);
          for (const c of C) for (let k = 0; k + 1 < c.length; k++) {
            const [ax, az, ah] = c[k], [bx, bz, bh] = c[k + 1], ex = bx - ax, ez = bz - az, L2 = ex * ex + ez * ez;
            const t = Math.max(0, Math.min(1, ((X - ax) * ex + (Z - az) * ez) / L2)), d = Math.max(0, Math.hypot(X - ax - ex * t, Z - az - ez * t) + wob);
            // flanks steep near the crest, easing out below (a concave profile)
            h = Math.max(h, ah + (bh - ah) * t - params.flank * d * (1 - 0.25 * Math.min(1, d / 2500)));
          }
          height[i] = h + 25 * (fbm(X / 300, 1.7, Z / 300, 3) - 0.5);
        }
      },
    });
    const rise = g.uplift('rise', land, { seed: 2, plates: 2, rift: 0, rate: o.rate, background: o.background, edge: 700, spines: SPINES });
    const sp = { dt: 4000, K: o.K, m: 0.45, G: 0, kd: o.kd, Acrit: o.Acrit };
    const rivers = g.streampower('rivers', rise, { ...sp, years: o.years, talus: o.talus });
    // the ice age on a 32 m grid (the glacier op: shallow ice, sliding erosion), its erosion carried back to the 16 m land
    const coarseGrid = g.heightfield('ice_age_grid', { size: [CORE.size, CORE.size], dx: 32, center: CORE.center, layers: { height: 0 } });
    const coarse = g.fieldwrangle('ice_age_bed', [coarseGrid, rivers], { reads: [], writes: ['height'], code: ({ n, x, z, height, input }: any) => { const r = input(1); for (let i = 0; i < n; i++) height[i] = r.sample('height', x[i], z[i]); } });
    const iceAge = g.glacier('ice_age', coarse, { ela: o.ela, beta: 0.006, maxAcc: 1.6, years: 400, dtMax: 0.5, crevasses: { off: true }, schrund: { off: true },
      erode: { years: o.iceYears, every: o.every, Kg: o.Kg, l: 1, talus: o.iceTalus, relax: 30 } });
    return { land, rise, rivers, iceAge };
  });
}
