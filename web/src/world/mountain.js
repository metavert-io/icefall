// The mountain's packs and the queries everyone uses . Plain
// JavaScript: the same module in the page (fetch) and in Node scenes, bakes and tests (fs).
//
// The world frame: metres and seconds; y is up and is the altitude above sea level; x is east and z is south (north is -z).
// Grids are sampled at their vertices: sample (i, k) is at x = origin[0] + i dx, z = origin[1] + k dx, rows of x (i fastest).
//
//   const m = await loadMountain(base, { sdf })   base: a URL ('data/mountain/') in a page, a folder in Node; sdf: false skips
//                                        the route's volumes (tens of MB; the page draws without them)
//   m.heightAt(x, z)       the surface you would stand on: ice where there is ice, else the ground (m), bilinear on the pack
//   m.drawnHeightAt(x, z)  the surface as the terrain draws it near the camera: Catmull-Rom on the core grid plus the fine
//                          relief (world/relief.js, the shader's own formula; scenes/relief.ts checks they agree), blended
//                          into the far ring at the core's edge. Put things on the drawn ground with this, not heightAt
//                          (they differ by up to about 2 m on rock). Exact within ~100 m of the camera, where the terrain's
//                          patches are fine enough to carry the relief; further off the drawn relief fades out.
//   m.drawnNormalAt(x, z)  the drawn surface's normal (finite differences over 0.25 m); m.reliefAt(x, z) the relief alone
//   m.bedAt(x, z)          the rock (or till) under the ice; equal to heightAt off the glacier
//   m.iceAt(x, z)          ice thickness (m), 0 off the glacier
//   m.normalAt(x, z)       unit normal of heightAt, [nx, ny, nz]
//   m.slopeAt(x, z)        degrees from level
//   m.surfaceAt(x, z)      'rock' | 'scree' | 'moraine' | 'ice' | 'firn' | 'debris' | 'grass' | 'water' (SURFACES[code])
//   m.surfaceCodeAt(x, z)  the code (nearest sample)
//   m.landmarks            named points [x, y, z]: summit, hut, and the route's sections 
//   m.glacier              null until the glacier is baked, else { grid, velocityAt(x, z) -> [ux, uz] m/yr (surface),
//                          strainAt(x, z) -> { e1, e2, angle } (principal surface strain rates, 1/yr, e1 >= e2; angle (rad,
//                          from +x toward +z) of e1's axis), crevasses, bergschrund, seracs, crevasseAt(x, z) }
//   m.crevasseAt(x, z)     the nearest crevasse within 30 m, or null: { id, kind, distance (m to its edge, < 0 inside the gap),
//                          width, depth (m, at the nearest point), t (0..1 along it), along: [dx, dz] (unit, its trace) }
//   m.sdfAt(x, y, z)       signed distance (m) to rock or ice, negative inside, from the route's volumes (faces and ridges,
//                          exact to about a cell); elsewhere y - heightAt(x, z) (vertical, so an upper bound); sdfNormalAt
//   m.volumes              the volumes' boxes [{ name, box: [[x0, y0, z0], [x1, y1, z1]], dx }]
//   m.crag                 with sdf, when crag.json is baked: { field (daedala/solvers/crag: at, sample, weight), json }: sdfAt in
//                          the headwall's volume is the crag's field (the craggy rock and its ice as drawn)
import { relief, farRelief, reliefAmplitude, beyondCore, crW } from './relief.js';
export const SURFACES = ['rock', 'scree', 'moraine', 'ice', 'firn', 'debris', 'grass', 'water'];
export const SURFACE = Object.fromEntries(SURFACES.map((s, i) => [s, i]));

const isNode = typeof window === 'undefined';
async function readFileAt(base, name, kind) {
  if (isNode) {
    const { readFile } = await import('node:fs/promises');
    const { join } = await import('node:path');
    const b = await readFile(join(base instanceof URL ? base.pathname : base, name));
    return kind === 'json' ? JSON.parse(b.toString('utf8')) : b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
  }
  const r = await fetch(new URL(name, new URL(base, location.href)));
  if (!r.ok) throw new Error(`${name}: ${r.status}`);
  return kind === 'json' ? r.json() : r.arrayBuffer();
}
async function exists(base, name) {
  if (isNode) { const { existsSync } = await import('node:fs'); const { join } = await import('node:path'); return existsSync(join(base instanceof URL ? base.pathname : base, name)); }
  // (a dev server answers a missing file with its page: not a pack)
  try { const r = await fetch(new URL(name, new URL(base, location.href)), { method: 'HEAD' }); return r.ok && !(r.headers.get('content-type') ?? '').includes('text/html'); } catch { return false; }
}
const TYPES = { f32: Float32Array, u8: Uint8Array, i8: Int8Array, u16: Uint16Array, i32: Int32Array, u32: Uint32Array, f16q: Uint16Array };
// a layer of a pack: typed array view; f16q is u16 quantised over [min, max]
export function layerOf(bin, spec) {
  const T = TYPES[spec.type]; const a = new T(bin, spec.offset, spec.count);
  if (spec.type !== 'f16q') return a;
  const out = new Float32Array(a.length), s = (spec.max - spec.min) / 65535; for (let i = 0; i < a.length; i++) out[i] = spec.min + a[i] * s; return out;
}

// a grid's sampler: bilinear over vertices, clamped at the edges
export function gridSampler(g) {
  const { nx, nz, dx } = g, [ox, oz] = g.origin;
  const at = (a, x, z) => {
    let fx = (x - ox) / dx, fz = (z - oz) / dx;
    fx = Math.max(0, Math.min(nx - 1.000001, fx)); fz = Math.max(0, Math.min(nz - 1.000001, fz));
    const i = Math.floor(fx), k = Math.floor(fz), u = fx - i, v = fz - k, c = k * nx + i;
    return (a[c] * (1 - u) + a[c + 1] * u) * (1 - v) + (a[c + nx] * (1 - u) + a[c + nx + 1] * u) * v;
  };
  const nearest = (a, x, z) => { const i = Math.max(0, Math.min(nx - 1, Math.round((x - ox) / dx))), k = Math.max(0, Math.min(nz - 1, Math.round((z - oz) / dx))); return a[k * nx + i]; };
  const inside = (x, z) => x >= ox && z >= oz && x <= ox + (nx - 1) * dx && z <= oz + (nz - 1) * dx;
  return { at, nearest, inside };
}

// crevasses: a bucket grid over their segments for the nearest-crevasse query
function crevasseIndex(list, cell = 16) {
  const b = new Map(), key = (i, k) => i * 73856093 ^ k * 19349663;
  list.forEach((c, ci) => {
    for (let j = 0; j + 1 < c.points.length; j++) {
      const [x0, , z0] = c.points[j], [x1, , z1] = c.points[j + 1], r = Math.max(c.width[j], c.width[j + 1]) / 2 + 30;
      for (let i = Math.floor((Math.min(x0, x1) - r) / cell); i <= Math.floor((Math.max(x0, x1) + r) / cell); i++)
        for (let k = Math.floor((Math.min(z0, z1) - r) / cell); k <= Math.floor((Math.max(z0, z1) + r) / cell); k++) {
          const kk = key(i, k); if (!b.has(kk)) b.set(kk, []); b.get(kk).push(ci, j);
        }
    }
  });
  const lens = list.map(c => { let s = 0; const a = [0]; for (let j = 1; j < c.points.length; j++) { s += Math.hypot(c.points[j][0] - c.points[j - 1][0], c.points[j][2] - c.points[j - 1][2]); a.push(s); } return a; });
  return (x, z) => {
    const bucket = b.get(key(Math.floor(x / cell), Math.floor(z / cell))); if (!bucket) return null;
    let best = null, bd = Infinity;
    for (let q = 0; q < bucket.length; q += 2) {
      const c = list[bucket[q]], j = bucket[q + 1], [x0, , z0] = c.points[j], [x1, , z1] = c.points[j + 1];
      const ex = x1 - x0, ez = z1 - z0, L2 = ex * ex + ez * ez || 1e-9, t = Math.max(0, Math.min(1, ((x - x0) * ex + (z - z0) * ez) / L2));
      const d = Math.hypot(x - x0 - ex * t, z - z0 - ez * t), w = c.width[j] + (c.width[j + 1] - c.width[j]) * t, edge = d - w / 2;
      if (edge < bd && edge < 30) {
        bd = edge; const L = Math.sqrt(L2), lc = lens[bucket[q]];
        best = { id: c.id, kind: c.kind, distance: edge, width: w, depth: c.depth[j] + (c.depth[j + 1] - c.depth[j]) * t, t: (lc[j] + t * L) / (lc[lc.length - 1] || 1), along: [ex / L, ez / L] };
      }
    }
    return best;
  };
}

export async function loadMountain(base, { sdf = true } = {}) {
  const json = await readFileAt(base, 'terrain.json', 'json'), bin = await readFileAt(base, 'terrain.bin', 'bin');
  const core = json.core, far = json.far;
  const L = Object.fromEntries(Object.entries(core.layers).map(([k, s]) => [k, layerOf(bin, s)]));
  const farH = far ? layerOf(bin, far.layers.height) : null, farI = far?.layers.ice ? layerOf(bin, far.layers.ice) : null;
  const S = gridSampler(core), F = far ? gridSampler(far) : null;
  const height = L.height, ice = L.ice, surf = L.surface;
  const bed = L.bed ?? (ice ? Float32Array.from(height, (h, i) => h - ice[i]) : height);
  const heightAt = (x, z) => (S.inside(x, z) || !F ? S.at(height, x, z) : F.at(farH, x, z));
  // the drawn surface (world/relief.js): the relief's amplitudes are made the first time they are asked for
  let amp = null;
  const ampOf = () => (amp ??= reliefAmplitude(surf ?? new Uint8Array(core.nx * core.nz), core.nx, core.nz));
  const { nx: cnx, nz: cnz, dx: cdx } = core, [cox, coz] = core.origin, half = (cnx - 1) * cdx / 2, ccx = cox + half, ccz = coz + half;
  const at = (A, i, k) => A[Math.min(Math.max(k, 0), cnz - 1) * cnx + Math.min(Math.max(i, 0), cnx - 1)];
  const catmull = (x, z) => {
    const fx = (x - cox) / cdx, fz = (z - coz) / cdx, i = Math.floor(fx), k = Math.floor(fz), wx = crW(fx - i), wz = crW(fz - k);
    let s = 0; for (let b = 0; b < 4; b++) { let r = 0; for (let a = 0; a < 4; a++) r += at(height, i + a - 1, k + b - 1) * wx[a]; s += r * wz[b]; } return s;
  };
  const ampAt = (x, z) => {
    const A = ampOf(), fx = (x - cox) / cdx, fz = (z - coz) / cdx, i = Math.floor(fx), k = Math.floor(fz), u = fx - i, v = fz - k;
    const a = at(A, i, k), b = at(A, i + 1, k), c = at(A, i, k + 1), d = at(A, i + 1, k + 1), ab = a + (b - a) * u;
    return ab + (c + (d - c) * u - ab) * v;
  };
  const farAt = (x, z) => (F ? F.at(farH, x, z) : S.at(height, x, z));
  const drawnHeightAt = (x, z) => {
    const b = beyondCore(x, z, half, ccx, ccz), core0 = catmull(x, z);
    const base = b > 0 ? core0 + (farAt(x, z) + farRelief(x, z) * b - core0) * b : core0;
    return base + relief(x, z, ampAt(x, z)) * (1 - b);
  };
  const m = {
    json, frame: json.frame, drawnHeightAt,
    reliefAt: (x, z) => relief(x, z, ampAt(x, z)) * (1 - beyondCore(x, z, half, ccx, ccz)),
    reliefAmplitude: ampOf,
    drawnNormalAt(x, z, e = 0.25) {
      const hx = drawnHeightAt(x + e, z) - drawnHeightAt(x - e, z), hz = drawnHeightAt(x, z + e) - drawnHeightAt(x, z - e), l = Math.hypot(hx, 2 * e, hz);
      return [-hx / l, 2 * e / l, -hz / l];
    }, core, far, layers: L, farHeight: farH, farIce: farI, landmarks: json.landmarks ?? {},
    heightAt,
    bedAt: (x, z) => (S.inside(x, z) ? S.at(bed, x, z) : heightAt(x, z)),
    iceAt: (x, z) => (ice && S.inside(x, z) ? Math.max(0, S.at(ice, x, z)) : 0),
    normalAt(x, z, e = core.dx) {
      const hx = heightAt(x + e, z) - heightAt(x - e, z), hz = heightAt(x, z + e) - heightAt(x, z - e), l = Math.hypot(hx, 2 * e, hz);
      return [-hx / l, 2 * e / l, -hz / l];
    },
    slopeAt(x, z) { const n = m.normalAt(x, z); return Math.acos(Math.min(1, n[1])) * 180 / Math.PI; },
    surfaceCodeAt: (x, z) => (surf && S.inside(x, z) ? S.nearest(surf, x, z) : 0),
    surfaceAt: (x, z) => SURFACES[m.surfaceCodeAt(x, z)] ?? 'rock',
    glacier: null, crevasseAt: () => null, volumes: [],
    sdfAt: (x, y, z) => y - heightAt(x, z),
  };
  m.sdfNormalAt = (x, y, z, e = 0.5) => {
    const gx = m.sdfAt(x + e, y, z) - m.sdfAt(x - e, y, z), gy = m.sdfAt(x, y + e, z) - m.sdfAt(x, y - e, z), gz = m.sdfAt(x, y, z + e) - m.sdfAt(x, y, z - e), l = Math.hypot(gx, gy, gz) || 1;
    return [gx / l, gy / l, gz / l];
  };
  // the glacier (glacier.json + glacier.bin)
  if (json.glacier && await exists(base, json.glacier)) {
    const gj = await readFileAt(base, json.glacier, 'json'), gb = await readFileAt(base, json.glacier.replace(/\.json$/, '.bin'), 'bin');
    const GL = Object.fromEntries(Object.entries(gj.grid.layers).map(([k, s]) => [k, layerOf(gb, s)])), G = gridSampler(gj.grid);
    const near = crevasseIndex(gj.crevasses ?? []);
    m.glacier = {
      ...gj, layers: GL,
      velocityAt: (x, z) => (G.inside(x, z) ? [G.at(GL.ux, x, z), G.at(GL.uz, x, z)] : [0, 0]),
      strainAt: (x, z) => (G.inside(x, z) ? { e1: G.at(GL.e1, x, z), e2: G.at(GL.e2, x, z), angle: G.nearest(GL.angle, x, z) } : { e1: 0, e2: 0, angle: 0 }),
      crevasseAt: near,
    };
    m.crevasseAt = near;
  }
  // the route's signed-distance volumes (sdf.json + sdf.bin)
  if (sdf && json.sdf && await exists(base, json.sdf)) {
    const sj = await readFileAt(base, json.sdf, 'json'), sb = await readFileAt(base, json.sdf.replace(/\.json$/, '.bin'), 'bin');
    const vols = sj.volumes.map(v => ({ ...v, data: layerOf(sb, v.layer) }));
    m.volumes = vols.map(({ name, box, dx }) => ({ name, box, dx }));
    const inVol = (v, x, y, z) => x >= v.box[0][0] && y >= v.box[0][1] && z >= v.box[0][2] && x <= v.box[1][0] && y <= v.box[1][1] && z <= v.box[1][2];
    const tri = (v, x, y, z) => {
      const [n0, n1, n2] = v.dims, fx = Math.min(n0 - 1.000001, Math.max(0, (x - v.box[0][0]) / v.dx)), fy = Math.min(n1 - 1.000001, Math.max(0, (y - v.box[0][1]) / v.dx)), fz = Math.min(n2 - 1.000001, Math.max(0, (z - v.box[0][2]) / v.dx));
      const i = Math.floor(fx), j = Math.floor(fy), k = Math.floor(fz), u = fx - i, w = fy - j, s = fz - k, d = v.data;
      const c = (a, b, e) => d[((k + e) * n1 + (j + b)) * n0 + (i + a)];
      const l = (b, e) => c(0, b, e) * (1 - u) + c(1, b, e) * u;
      return (l(0, 0) * (1 - w) + l(1, 0) * w) * (1 - s) + (l(0, 1) * (1 - w) + l(1, 1) * w) * s;
    };
    m.sdfAt = (x, y, z) => { for (const v of vols) if (inVol(v, x, y, z)) return tri(v, x, y, z); return y - heightAt(x, z); };
    // the crag (crag.json + .bin): the craggy rock and its ice along the route up the headwall, the same field the
    // bake meshed (daedala/solvers/crag over the headwall volume, its path, flows and mask): sdfAt is that field there, so
    // what is put on the rock (anchors, ropes) sits on the rock as drawn
    if (await exists(base, 'crag.json')) {
      const cj = await readFileAt(base, 'crag.json', 'json'), cb = await readFileAt(base, 'crag.bin', 'bin'), hv = vols.find(v => v.name === (cj.base?.volume ?? 'headwall'));
      if (hv && cj.settings) {
        const { cragField, volumeSampler, gridSampler2 } = await import('daedala/solvers/crag');
        const M = cj.mask?.data ? gridSampler2({ data: layerOf(cb, cj.mask.data), nx: cj.mask.nx, nz: cj.mask.nz, origin: cj.mask.origin, dx: cj.mask.dx }) : null;
        const sm = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
        const field = cragField({ ...cj.settings, base: volumeSampler({ data: hv.data, dims: hv.dims, box0: hv.box[0], dx: hv.dx }), path: cj.path, flows: cj.flows, mask: M ? (x, z) => sm(cj.mask.above, cj.mask.full, M(x, z)) : null });
        const plain = m.sdfAt;
        m.sdfAt = (x, y, z) => (inVol(hv, x, y, z) ? field.at(x, y, z) : plain(x, y, z));
        m.crag = { field, json: cj };
      }
    }
  }
  return m;
}
