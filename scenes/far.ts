// The far ring : the land round the massif out to 16 km, for the horizon from the ridge and the
// summit, at 32 m; inside the core's square it is the core's own land, averaged, blended into the ranges over 2.5 km.
// The ranges (scenes/farranges.mjs): alpine country, a ridged multifractal on a warped plane in belts of high and lower
// country, the crests carrying the detail, the valleys eased into troughs. Their glaciers (far.layers.ice, m): ice in the
// hollows high up (cirques and the heads of the valleys), more on the shady north side, none on the steep faces.
import { CORE, FAR } from './plan.ts';
import { farHeight, FAR_RANGES } from './farranges.mjs';

export function buildFar(g: any, core: any) {
  return g.once('far', () => {
    const base = g.heightfield('far_grid', { size: [FAR.size, FAR.size], dx: FAR.dx, center: FAR.center, layers: { height: 0, ice: 0 } });
    return g.fieldwrangle('far', [base, core], {
      reads: [], writes: ['height', 'ice'], params: { half: CORE.size / 2, ranges: FAR_RANGES, version: 3, dx: FAR.dx },
      code: ({ n, x, z, height, ice, input, smooth, params }: any) => {
        const c = input(1), half = params.half, nx = Math.round(Math.sqrt(n)), dx = params.dx;
        const R = new Float32Array(n);
        for (let i = 0; i < n; i++) R[i] = farHeight(x[i], z[i], params.ranges);
        for (let i = 0; i < n; i++) {
          const X = x[i], Z = z[i], o = Math.max(Math.abs(X), Math.abs(Z)) - half, w = o < 0 ? 0 : smooth(0, 2500, o);
          const inner = c.sample('height', Math.max(-half + 8, Math.min(half - 8, X)), Math.max(-half + 8, Math.min(half - 8, Z)));
          height[i] = inner + (R[i] - inner) * w;
          // (glaciers: in the hollows high up: concave over about 100 m, gentle enough to hold ice, lower on the north side)
          const ix = i % nx, iz = Math.floor(i / nx), at = (a: number, b: number) => R[Math.min(nx - 1, Math.max(0, iz + b)) * nx + Math.min(nx - 1, Math.max(0, ix + a))];
          const lap = (at(-3, 0) + at(3, 0) + at(0, -3) + at(0, 3) - 4 * R[i]) / (9 * dx * dx), gx = (at(1, 0) - at(-1, 0)) / (2 * dx), gz = (at(0, 1) - at(0, -1)) / (2 * dx), sl = Math.hypot(gx, gz);
          const north = sl > 1e-3 ? gz / sl : 0;   // + where the slope faces north (down toward -z)
          const line = 2950 - 220 * north;
          ice[i] = 45 * smooth(line - 50, line + 250, R[i]) * smooth(-0.0002, 0.0012, lap) * smooth(0.75, 0.35, sl) * w;
        }
      },
    });
  });
}
