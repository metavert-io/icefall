// The path and the boot track drawn into the ground. A distance field (2 m cells, a byte per cell: tenths of a metre
// to the route's line, to 25 m) over the route's box, sampled bilinearly (a distance field interpolates cleanly, so the
// track's edges are sharp well below a cell); the terrain's surface hook darkens and roughens a worn path on moraine and
// rock, and presses a trodden trench with a blue shadow into snow and firn.
//   createTrail(route) -> { texture, hook(ctx) (for app.hooks.surface), box, distanceAt(x, z) }
import * as THREE from 'three/webgpu';
import { float, vec2, vec3, texture, smoothstep, mix, clamp, normalize, max } from 'three/tsl';

export function createTrail(route, { cell = 2, reach = 25.5, width = 0.45 } = {}) {
  const S = route.samples;
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const s of S) { x0 = Math.min(x0, s[0]); z0 = Math.min(z0, s[2]); x1 = Math.max(x1, s[0]); z1 = Math.max(z1, s[2]); }
  x0 -= 30; z0 -= 30; x1 += 30; z1 += 30;
  const nx = Math.ceil((x1 - x0) / cell), nz = Math.ceil((z1 - z0) / cell), D = new Float32Array(nx * nz).fill(reach);
  // each segment of the line: the cells within reach of it take their distance to it
  const r = Math.ceil(reach / cell);
  for (let k = 1; k < S.length; k++) {
    const ax = S[k - 1][0], az = S[k - 1][2], bx = S[k][0], bz = S[k][2], dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz || 1;
    const i0 = Math.max(0, Math.floor((Math.min(ax, bx) - x0) / cell) - r), i1 = Math.min(nx - 1, Math.ceil((Math.max(ax, bx) - x0) / cell) + r);
    const j0 = Math.max(0, Math.floor((Math.min(az, bz) - z0) / cell) - r), j1 = Math.min(nz - 1, Math.ceil((Math.max(az, bz) - z0) / cell) + r);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const px = x0 + (i + 0.5) * cell, pz = z0 + (j + 0.5) * cell, t = Math.min(1, Math.max(0, ((px - ax) * dx + (pz - az) * dz) / L2));
      const d = Math.hypot(px - ax - dx * t, pz - az - dz * t), q = j * nx + i;
      if (d < D[q]) D[q] = d;
    }
  }
  const bytes = Uint8Array.from(D, d => Math.min(255, Math.round(d * 10)));
  const tex = new THREE.DataTexture(bytes, nx, nz, THREE.RedFormat, THREE.UnsignedByteType);
  tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearFilter; tex.needsUpdate = true;
  const T = texture(tex);
  const size = vec2(nx * cell, nz * cell), origin = vec2(x0, z0);
  const sample = xz => T.sample(xz.sub(origin).div(size)).r.mul(25.5);
  // the surface hook: on the terrain only, inside the box
  const hook = ctx => {
    if (ctx.kind !== 'terrain') return null;
    const xz = ctx.xz, d = sample(xz);
    const inside = smoothstep(0, 0.02, clamp(xz.x.sub(x0).div(size.x), 0, 1).mul(clamp(float(1).sub(xz.x.sub(x0).div(size.x)), 0, 1)));
    const on = smoothstep(width + 0.25, width - 0.1, d).mul(inside);
    // snow (bright ground) or not: the trench's blue shade on snow, a worn brown-grey on rock and moraine
    const bright = smoothstep(0.45, 0.65, ctx.color.g);
    const worn = mix(ctx.color.mul(0.78).add(vec3(0.03, 0.026, 0.02)), ctx.color.mul(vec3(0.9, 0.93, 0.98)), bright);
    // the trench's walls: the normal leans toward the middle of the track (from the field's own slope)
    const e = float(0.35), gx = sample(xz.add(vec2(e, 0))).sub(sample(xz.sub(vec2(e, 0)))), gz = sample(xz.add(vec2(0, e))).sub(sample(xz.sub(vec2(0, e))));
    const lean = smoothstep(width + 0.3, width - 0.05, d).mul(smoothstep(0.02, width * 0.7, d)).mul(bright.mul(0.18).add(0.06)).mul(inside);
    const normal = normalize(ctx.normal.add(vec3(gx, 0, gz).mul(lean)));
    return { color: mix(ctx.color, worn, on), roughness: max(ctx.roughness, on.mul(0.95)), normal };
  };
  const distanceAt = (x, z) => { const i = Math.floor((x - x0) / cell), j = Math.floor((z - z0) / cell); return i < 0 || j < 0 || i >= nx || j >= nz ? reach : D[j * nx + i]; };
  return { texture: tex, hook, box: [[x0, z0], [x1, z1]], distanceAt };
}
