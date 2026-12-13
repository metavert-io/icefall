// The fine relief in TSL, from world/relief.js's numbers: what the terrain adds near the camera. world/relief.js is its
// plain-JS twin (mountain.drawnHeightAt); scenes/relief.ts checks the two agree.
import { RELIEF } from '../world/relief.js';
import { noise2, ridged2, fbm2 } from './noise.js';

export function reliefNode(xz, a) {
  const R = RELIEF.ridged, F = RELIEF.fine;
  return ridged2(xz.x.div(R.scale), xz.y.div(R.scale), R.seed, R.octaves).sub(R.bias).mul(a.mul(R.gain)).add(noise2(xz.x.div(F.scale), xz.y.div(F.scale), F.seed).mul(a.mul(F.gain)));
}

// the far ring's relief
export function farReliefNode(xz) {
  const A = RELIEF.far.fbm, B = RELIEF.far.ridged;
  return fbm2(xz.x.div(A.scale), xz.y.div(A.scale), A.seed, A.octaves).mul(A.gain).add(ridged2(xz.x.div(B.scale), xz.y.div(B.scale), B.seed, B.octaves).mul(B.gain));
}
