// The far ranges' heights: alpine country round the massif, out to the far ring's edge, as one formula
// (plain JS: scenes/far.ts bakes it). Musgrave's ridged multifractal on a warped
// plane (each octave weighted by the one before, so the crests carry the detail and the valleys stay smoother), in belts of
// high and lower country, the valleys eased into troughs, the crests sharpened up high.
//   farHeight(x, z) -> m
import { noise2 } from '../web/src/world/relief.js';

const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
export const FAR_RANGES = { scale: 3700, octaves: 6, lac: 2.05, gain: 0.5, weight: 2.4, floor: 1450, beltFloor: 250, relief: [720, 1400], ease: 1.35, warp: [1400, 300] };

export function farHeight(X, Z, o = FAR_RANGES) {
  const N = (x, z, s) => noise2(x, z, s) * 0.71;
  const wx = X + o.warp[0] * N(X / 9000, Z / 9000, 901) + o.warp[1] * N(X / 2500, Z / 2500, 907), wz = Z + o.warp[0] * N(X / 9000, Z / 9000, 902) + o.warp[1] * N(X / 2500, Z / 2500, 908);
  const belt = smooth(-0.3, 0.5, N(wx / 15000, wz / 15000, 903) + 0.3 * N(wx / 5000, wz / 5000, 904));
  let f = 1 / o.scale, sig = 1 - Math.abs(N(wx * f, wz * f, 911)); sig *= sig;
  let res = sig, amp = 1, norm = 1;
  for (let k = 1; k < o.octaves; k++) {
    f *= o.lac; amp *= o.gain; const w = Math.min(1, Math.max(0, sig * o.weight));
    sig = 1 - Math.abs(N(wx * f + k * 17.1, wz * f - k * 9.3, 911 + k)); sig *= sig; sig *= w;
    res += sig * amp; norm += amp * 0.5;
  }
  const t = Math.max(0, res / norm), tt = Math.pow(Math.max(0, t - 0.1) / 0.9, o.ease);
  // (a soft ceiling: the highest country rounds off into its summits, not a plateau)
  const top = tt / (1 + 0.28 * tt);
  return o.floor + o.beltFloor * belt + (o.relief[0] + o.relief[1] * belt) * top * 1.15;
}
export default ({ X, Z }) => farHeight(X, Z);
