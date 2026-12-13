// Gradient noise on the GPU (an integer hash, quintic fade): noise2(x, z, seed) about -1..1, fbm2 its octaves.

import { Fn, float, int, uint, vec2, vec3, floor, cos, sin, mix, normalize, max, abs, smoothstep, fwidth, length } from 'three/tsl';

const hash2 = (ix, iz, seed) => {
  let h = uint(ix).mul(uint(0x27d4eb2d)).bitXor(uint(iz).mul(uint(0x165667b1))).bitXor(uint(seed).mul(uint(0x9e3779b1)));
  h = h.bitXor(h.shiftRight(uint(15))).mul(uint(0x85ebca6b));
  h = h.bitXor(h.shiftRight(uint(13))).mul(uint(0xc2b2ae35));
  return h.bitXor(h.shiftRight(uint(16)));
};
const grad = (h, x, z) => { const a = float(h.bitAnd(uint(1023))).div(1024).mul(Math.PI * 2); return cos(a).mul(x).add(sin(a).mul(z)); };
const fade = t => t.mul(t).mul(t).mul(t.mul(t.mul(6).sub(15)).add(10));

export const noise2 = Fn(([x, z, seed]) => {
  const fx0 = floor(x), fz0 = floor(z), ix = int(fx0), iz = int(fz0), fx = x.sub(fx0), fz = z.sub(fz0), u = fade(fx), v = fade(fz);
  const s = int(seed);
  const a = grad(hash2(ix, iz, s), fx, fz), b = grad(hash2(ix.add(1), iz, s), fx.sub(1), fz);
  const c = grad(hash2(ix, iz.add(1), s), fx, fz.sub(1)), d = grad(hash2(ix.add(1), iz.add(1), s), fx.sub(1), fz.sub(1));
  return mix(mix(a, b, u), mix(c, d, u), v).mul(1.41);
});

// fbm2 with the same octave offsets, gain and lacunarity as the CPU version (octaves fixed at build time)
export function fbm2(x, z, seed, octaves = 5, gain = 0.5, lac = 2.03) {
  let s = float(0), a = 1, n = 0, f = 1;
  for (let o = 0; o < octaves; o++) { s = s.add(noise2(x.mul(f).add(o * 17.3), z.mul(f).sub(o * 9.1), int(seed).add(o * 101)).mul(a)); n += a; a *= gain; f *= lac; }
  return s.div(n);
}

// ridged octaves (1 - |n|, squared): sharp crests and creases, for rock
export function ridged2(x, z, seed, octaves = 4, gain = 0.5, lac = 2.07) {
  let s = float(0), a = 1, n = 0, f = 1;
  for (let o = 0; o < octaves; o++) { const r = float(1).sub(noise2(x.mul(f).add(o * 11.7), z.mul(f).sub(o * 5.3), int(seed).add(o * 131)).abs()); s = s.add(r.mul(r).mul(a)); n += a; a *= gain; f *= lac; }
  return s.div(n);
}
// 3D value-ish noise from two 2D lookups (cheap, for faces seen from the side)
export const noise3 = (p, seed) => noise2(p.x.add(p.y.mul(0.71)), p.z.sub(p.y.mul(0.53)), seed).add(noise2(p.z.add(p.y.mul(0.37)), p.x.add(p.y.mul(0.83)), int(seed).add(7))).mul(0.5);

// A bump on a steep surface (a wall of ice or rock) without uvs: a height field h(s, y) over the wall's own horizontal
// coordinate s (along the wall) and the height y, its slope taken by differences and tipped into the normal.
//   f(s, y) -> height (a function of two TSL floats), e: the difference step (m), amp: how far the normal tips.
// Flat ground (n.y near 1) is left alone: its horizontal direction is undefined there.
//   scale: the smallest feature f holds (m): the bump fades where a pixel covers more than a quarter of it (seen far or at a
//   grazing angle), so it never aliases.
//   pix: the pixel's footprint (m), length(fwidth(p)), taken outside any branch (WGSL allows derivatives only in uniform
//   control flow); computed here when not given.
export function wallBump(p, n, f, e, amp, scale = 1, pix = null) {
  const k = smoothstep(scale * 0.5, scale * 0.12, pix ?? length(fwidth(p)));
  amp = amp.mul ? amp.mul(k) : k.mul(amp);
  const h = vec3(n.z.negate(), 0, n.x), hl = max(h.length(), 1e-4), t = h.div(hl), s = p.x.mul(t.x).add(p.z.mul(t.z)), y = p.y;
  const ds = f(s.add(e), y).sub(f(s.sub(e), y)).div(e * 2), dy = f(s, y.add(e)).sub(f(s, y.sub(e))).div(e * 2);
  // (the wall's up direction: up with its normal part taken out)
  const up = normalize(vec3(0, 1, 0).sub(n.mul(n.y)).add(vec3(0, 1e-4, 0)));
  const steep = smoothstep(0.95, 0.75, abs(n.y));
  return normalize(n.sub(t.mul(ds.mul(amp).mul(steep))).sub(up.mul(dy.mul(amp).mul(steep))));
}
