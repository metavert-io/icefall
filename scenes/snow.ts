// The snow's scene: the summit ridge's snow, drifted by the prevailing wind, and the cornices it grows on the lee crests; the
// snow bridges over the glacier's crevasses once the mountain's glacier is baked. bake-snow.mjs writes them for the page.
//   buildSnow(g) -> { field (the window, drifted), cornices, bridges? }
import { graph } from 'daedala';
import { mountainField, mountain } from './mountainfield.ts';
import { ARETES } from './plan.ts';

// the prevailing wind (web/src/weather/presets.js PREVAILING): toward 10 deg, from a little south of west
export const PREVAILING = 10;
const M = await mountain();
const L = M?.landmarks ?? { summit: [200, 3829, 1500] };
// the window round the summit and its ridges (the cornices grow on the crests in it)
// the wind of the storms that build the aretes' cornices: from the north, across both (the mountain bake cut their lee on the south
// and south-west side)
export const CORNICE_WIND = 110;
// crevasses with a point within NEAR m of the route's line over the glacier get full bridges
export const NEAR = 70;
export const SUMMIT_BOX = [[L.summit[0] - 640, L.summit[2] - 760], [L.summit[0] + 640, L.summit[2] + 520]];

export function buildSnow(g: any) {
  return g.once('snow', () => {
    const field = mountainField(g, { name: 'summit_window', box: SUMMIT_BOX, dx: 2 });
    // a day and a half of the prevailing wind on fresh snow: where it scours and where it is laid down
    // the storms that build the aretes' cornices cross them from the north (toward CORNICE_WIND): their south and south-west
    // flanks are the lee, and the route below the crest on the north side stays windward of them. (The day-to-day
    // prevailing wind from the west runs along the north-west arete.)
    const blown = g.drift('summit_drift', field, { hours: 36, dt: 300, windSpeed: 16, toward: CORNICE_WIND, initial: 0.35, age: 6, density: 150, temperature: -12, refY: 3000, stability: 1.6, snowfall: 0.6 });
    // the aretes' crest lines (the mountain's ARETES: the main crest west to east through the summit, the north-west arete the
    // route takes), each point moved to the highest ground within 70 m across, as the mountain bake cut them, and smoothed
    const crestOf = (name: string, lines: number[][][]) => g.generate(name, {
      params: { lines, packs: M ? [M.landmarks.summit] : 0 },
      code: ({ params }: any) => {
        const P: number[] = [], polys: number[][] = [];
        for (const key of params.lines) {
          const start = P.length / 3, pts: number[][] = [];
          for (let i = 0; i + 1 < key.length; i++) {
            const a = key[i], b = key[i + 1], len = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(2, Math.ceil(len / 6));
            const tx = (b[0] - a[0]) / len, tz = (b[1] - a[1]) / len;
            for (let s2 = i ? 1 : 0; s2 <= n; s2++) {
              const x = a[0] + (b[0] - a[0]) * s2 / n, z = a[1] + (b[1] - a[1]) * s2 / n;
              let best = -Infinity, bx = x, bz = z;
              for (let o = -70; o <= 70; o += 1) { const qx = x - tz * o, qz = z + tx * o, h = M.heightAt(qx, qz); if (h > best) { best = h; bx = qx; bz = qz; } }
              pts.push([bx, best, bz]);
            }
          }
          for (let pass = 0; pass < 4; pass++) for (let i = 1; i + 1 < pts.length; i++) for (const c of [0, 2]) pts[i][c] = (pts[i - 1][c] + 2 * pts[i][c] + pts[i + 1][c]) / 4;
          // (only the high part, where the aretes were cut: above 3,450 m)
          const keep = pts.filter(p => p[1] > 3450);
          if (keep.length < 4) continue;
          const s0 = P.length / 3; for (const p of keep) P.push(p[0], M.heightAt(p[0], p[2]), p[2]);
          polys.push(keep.map((_, i) => s0 + i));
          void start;
        }
        return { P, polys, closed: false };
      },
    });
    // (bigger, so they read from the route below the crest: the summit's main crest up to 7.5 m out, the north-west
    // arete the route climbs up to 5 m (more would push its line off the crest onto the north face), warmer snow for a curled
    // lip, the fracture line open along most of the crest and wide enough to see from tens of metres)
    const CS = { toward: CORNICE_WIND, windSpeed: 17, temperature: -5, spacing: 3, voxel: 0.3, crack: 0.85, crackBack: [1.0, 1.4], crackWidth: [0.22, 0.55], crackDepth: 0.85, minShare: 0.5 };
    const mainC = g.reduce('cornices_main', g.cornice('cornices_main_full', [blown, crestOf('summit_crest_main', [ARETES[0]])], { ...CS, overhang: 7.5 }), { triangles: 120000, maxError: 0.08 });
    const nwC = g.reduce('cornices_nw', g.cornice('cornices_nw_full', [blown, crestOf('summit_crest_nw', [ARETES[1]])], { ...CS, overhang: 5 }), { triangles: 70000, maxError: 0.08 });
    // (one mesh; its detail the two crests' stations together)
    const cornices = g.wrangle('cornices', [g.merge('cornices_both', [mainC, nwC]), mainC, nwC], {
      reads: [], writes: {}, code: ({ input, detail }: any) => {
        const a = input(1).geo.detail.cornice, b = input(2).geo.detail.cornice;
        detail.cornice = { ...a, maxOverhang: Math.max(a.maxOverhang, b.maxOverhang), triangles: (a.triangles ?? 0) + (b.triangles ?? 0), crests: [...a.crests, ...b.crests] };
      },
    });
    g.assert('cornices_grown', cornices, { expect: ['prims > 1000', 'detail.cornice.maxOverhang > 2'], values: ['detail.cornice.maxOverhang', 'prims'] });
    // the snow bridges: full slabs over the crevasses near the route (within NEAR m of its line over the glacier), light
    // ribbons over the rest (a level of detail: the glacier has about a thousand crevasses)
    let bridges = null, farBridges = null;
    const cv = M?.glacier?.crevasses;
    if (cv?.length) {
      const route = ['hut', 'moraineTop', 'crevasseField', 'icefallFoot', 'icefallTop', 'basin', 'bergschrund'].map(k => L[k]).filter(Boolean);
      const segDist = (x: number, z: number) => {
        let best = Infinity;
        for (let i = 0; i + 1 < route.length; i++) {
          const a = route[i], b = route[i + 1], ux = b[0] - a[0], uz = b[2] - a[2], l2 = ux * ux + uz * uz || 1;
          const t = Math.max(0, Math.min(1, ((x - a[0]) * ux + (z - a[2]) * uz) / l2));
          best = Math.min(best, Math.hypot(x - a[0] - ux * t, z - a[2] - uz * t));
        }
        return best;
      };
      const near: any[] = [], far: any[] = [];
      // (the feature crevasse and the two beside it (glacier.json feature) stay open but for the one designed bridge below)
      for (const c of cv) if (!c.feature) (c.points.some((q: number[]) => segDist(q[0], q[2]) < NEAR) ? near : far).push({ p: c.points, w: c.width, d: c.depth });
      let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
      for (const c of cv) for (const q of c.points) { x0 = Math.min(x0, q[0]); z0 = Math.min(z0, q[2]); x1 = Math.max(x1, q[0]); z1 = Math.max(z1, q[2]); }
      const pad = 40, q4 = (v: number, f: (n: number) => number) => f(v / 4) * 4;
      const glacierBox = [[q4(x0 - pad, Math.floor), q4(z0 - pad, Math.floor)], [q4(x1 + pad, Math.ceil), q4(z1 + pad, Math.ceil)]];
      const gl = mountainField(g, { name: 'glacier_window', box: glacierBox, dx: 4 });
      const lines = (name: string, list: any[]) => g.generate(name, {
        params: { cv: list },
        code: ({ params }: any) => {
          const P: number[] = [], width: number[] = [], depth: number[] = [], polys: number[][] = [];
          for (const c of params.cv) { const s0 = P.length / 3; c.p.forEach((q: number[], i: number) => { P.push(q[0], q[1], q[2]); width.push(c.w[i] ?? 0); depth.push(c.d[i] ?? 0); }); polys.push(c.p.map((_: any, i: number) => s0 + i)); }
          return { P, polys, closed: false, attribs: { width: { type: 'f32', data: width }, depth: { type: 'f32', data: depth } } };
        },
      });
      // the feature crevasse's one bridge: long and sagging, thin in the middle, where the route crosses; the gap
      // open either side of it (the snowbridge op's bridged attribute: 1 over the bridge's stretch, 0 elsewhere)
      const FB = M?.glacier?.feature ?? null, FL = FB ? cv.find((c: any) => c.id === FB.main) : null;
      let featureBridge = null;
      if (FL) {
        const B = FB.bridge, line = g.generate('crevasse_feature', {
          params: { p: FL.points, w: FL.width, d: FL.depth, mid: B.mid, along: B.along, half: B.length / 2 },
          code: ({ params }: any) => {
            const P: number[] = [], width: number[] = [], depth: number[] = [], bridged: number[] = [];
            params.p.forEach((q: number[], i: number) => { P.push(q[0], q[1], q[2]); width.push(params.w[i]); depth.push(params.d[i]); const s = (q[0] - params.mid[0]) * params.along[0] + (q[2] - params.mid[2]) * params.along[1]; bridged.push(Math.abs(s) <= params.half ? 1 : 0); });
            return { P, polys: [params.p.map((_: any, i: number) => i)], closed: false, attribs: { width: { type: 'f32', data: width }, depth: { type: 'f32', data: depth }, bridged: { type: 'f32', data: bridged } } };
          },
        });
        featureBridge = g.snowbridge('bridge_feature', [line, gl], { lip: B.lip, mid: B.thin, sag: B.sag, holes: 0, overlap: 2.4, voxel: 0.14, endBite: 2.2, seed: 7 });
      }
      if (near.length) {
        const full = g.snowbridge('bridges_full', [lines('crevasses_near', near), gl], { cover: 0.5, span: 2.0, holes: 0.35, voxel: 0.24 });
        // (budget: thinned to about a quarter million triangles, flat tops first; the broken edges and holes keep theirs)
        bridges = g.reduce('bridges_near', full, { triangles: 250000, maxError: 0.04 });
      }
      if (featureBridge) bridges = bridges ? g.merge('bridges', [featureBridge, bridges]) : featureBridge;
      else if (bridges) bridges = g.merge('bridges', [bridges]);
      if (far.length) farBridges = g.snowbridge('bridges_far', [lines('crevasses_far', far), gl], { cover: 0.45, span: 2.0, mode: 'strip', stripStep: 3 });
    }
    return { field: blown, cornices, bridges, farBridges };
  });
}

export default graph('snow', g => { const s = buildSnow(g); g.output(s.cornices); });
