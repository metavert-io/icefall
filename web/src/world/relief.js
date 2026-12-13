// The fine relief the terrain draws near the camera, defined once: its numbers (RELIEF), the surfaces' amplitudes (SURF),
// and its plain-JS twin (no three.js: Node and the page). render/relief.js builds the same formula in TSL from the same
// numbers; scenes/relief.ts runs both (the shader on the GPU, headless) at sample points and checks they agree.
//   relief(x, z, a) = (ridged2(x / 19, z / 19, seed 5, 3 octaves) - 0.45) * 2.2 a + noise2(x / 3.1, z / 3.1, seed 6) * 0.35 a
//   a: the surface's amplitude (m), per sample, smoothed twice over its neighbours, bilinear between samples.
// The noise: an integer hash (Murmur-style finaliser) and gradient noise with a quintic fade, exactly as render/noise.js
// (the shader's float32 gradient angle included).
export const RELIEF = { ridged: { scale: 19, seed: 5, octaves: 3, bias: 0.45, gain: 2.2 }, fine: { scale: 3.1, seed: 6, gain: 0.35 }, smoothPasses: 2,
  // beyond the core: the far ring's own relief, and the band over which the core hands over to it (m inside its edge)
  far: { fbm: { scale: 260, seed: 61, octaves: 4, gain: 18 }, ridged: { scale: 90, seed: 62, octaves: 3, gain: 9 } }, band: [220, 20] };
// per surface code: albedo (linear), roughness, fine relief amplitude (m)
export const SURF = [
  { name: 'rock', albedo: [0.2, 0.19, 0.175], rough: 0.82, relief: 1.1 },
  { name: 'scree', albedo: [0.3, 0.29, 0.27], rough: 0.9, relief: 0.35 },
  { name: 'moraine', albedo: [0.27, 0.25, 0.22], rough: 0.92, relief: 0.6 },
  { name: 'ice', albedo: [0.5, 0.58, 0.63], rough: 0.72, relief: 0.12 },
  { name: 'firn', albedo: [0.78, 0.81, 0.85], rough: 0.7, relief: 0.08 },
  { name: 'debris', albedo: [0.22, 0.21, 0.2], rough: 0.92, relief: 0.4 },
  { name: 'grass', albedo: [0.13, 0.15, 0.07], rough: 0.95, relief: 0.25 },
  { name: 'water', albedo: [0.10, 0.2, 0.22], rough: 0.1, relief: 0.0 },
];

const u32 = x => x >>> 0;
export function hash2(ix, iz, seed) {
  let h = u32(Math.imul(ix, 0x27d4eb2d) ^ Math.imul(iz, 0x165667b1) ^ Math.imul(seed, 0x9e3779b1));
  h = u32(Math.imul(h ^ (h >>> 15), 0x85ebca6b));
  h = u32(Math.imul(h ^ (h >>> 13), 0xc2b2ae35));
  return u32(h ^ (h >>> 16));
}
// (the shader's gradient angle, in float32: float(h & 1023) / 1024 * 2 pi)
const grad = (h, x, z) => { const a = Math.fround(Math.fround((h & 1023) / 1024) * Math.fround(Math.PI * 2)); return Math.cos(a) * x + Math.sin(a) * z; };
const fade = t => t * t * t * (t * (t * 6 - 15) + 10);
export function noise2(x, z, seed) {
  const fx0 = Math.floor(x), fz0 = Math.floor(z), ix = fx0 | 0, iz = fz0 | 0, fx = x - fx0, fz = z - fz0, u = fade(fx), v = fade(fz);
  const a = grad(hash2(ix, iz, seed), fx, fz), b = grad(hash2(ix + 1, iz, seed), fx - 1, fz);
  const c = grad(hash2(ix, iz + 1, seed), fx, fz - 1), d = grad(hash2(ix + 1, iz + 1, seed), fx - 1, fz - 1);
  const ab = a + (b - a) * u, cd = c + (d - c) * u;
  return (ab + (cd - ab) * v) * 1.41;
}
export function ridged2(x, z, seed, octaves = 4, gain = 0.5, lac = 2.07) {
  let s = 0, a = 1, n = 0, f = 1;
  for (let o = 0; o < octaves; o++) { const r = 1 - Math.abs(noise2(x * f + o * 11.7, z * f - o * 5.3, seed + o * 131)); s += r * r * a; n += a; a *= gain; f *= lac; }
  return s / n;
}
export function fbm2(x, z, seed, octaves = 5, gain = 0.5, lac = 2.03) {
  let s = 0, a = 1, n = 0, f = 1;
  for (let o = 0; o < octaves; o++) { s += noise2(x * f + o * 17.3, z * f - o * 9.1, seed + o * 101) * a; n += a; a *= gain; f *= lac; }
  return s / n;
}
// the relief (m) at (x, z) for an amplitude a
export function relief(x, z, a) {
  const R = RELIEF.ridged, F = RELIEF.fine;
  return (ridged2(x / R.scale, z / R.scale, R.seed, R.octaves) - R.bias) * a * R.gain + noise2(x / F.scale, z / F.scale, F.seed) * a * F.gain;
}
// the far ring's relief (m)
export function farRelief(x, z) {
  const A = RELIEF.far.fbm, B = RELIEF.far.ridged;
  return fbm2(x / A.scale, z / A.scale, A.seed, A.octaves) * A.gain + ridged2(x / B.scale, z / B.scale, B.seed, B.octaves) * B.gain;
}
const smoothstep = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
// 0 inside the core, 1 beyond it (over the band inside its edge); half: the core's half size, [cx, cz] its centre
export const beyondCore = (x, z, half, cx, cz) => smoothstep(half - RELIEF.band[0], half - RELIEF.band[1], Math.max(Math.abs(x - cx), Math.abs(z - cz)));
// the amplitude per sample of a grid of surface codes, smoothed as the terrain smooths it (float32, in place, two passes)
export function reliefAmplitude(codes, nx, nz) {
  const N = nx * nz, amp = new Float32Array(N);
  for (let i = 0; i < N; i++) amp[i] = SURF[codes[i]]?.relief ?? 0.5;
  for (let pass = 0; pass < RELIEF.smoothPasses; pass++) for (let k = 1; k < nz - 1; k++) for (let i = 1; i < nx - 1; i++) { const c = k * nx + i; amp[c] = (amp[c] * 4 + amp[c - 1] + amp[c + 1] + amp[c - nx] + amp[c + nx]) / 8; }
  return amp;
}
// Catmull-Rom weights (the terrain's base height between samples)
export const crW = t => [((-t + 2) * t - 1) * t / 2, ((t * 3 - 5) * t * t + 2) / 2, ((t * -3 + 4) * t + 1) * t / 2, (t - 1) * t * t / 2];
