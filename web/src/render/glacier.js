// The glacier's own drawing: crevasses and the bergschrund cut into the ice surface, their walls, and the ice.
//   The gaps: the terrain's ice is not drawn inside a crevasse. Every crevasse segment (its ends, widths and depths) is in a
//   storage buffer, listed in the 16 m cells it reaches; a fragment of the terrain looks up its cell and measures its
//   distance to those segments (crevasseNode(xz): metres to the nearest gap's edge, negative inside), exactly, so the gaps
//   have the lines' own smooth edges at any distance.
//   Only where the ice as drawn holds them: each line is cut into runs where the ice is thick enough, no deeper than it.
//   The walls: two ribbons per line, from the drawn surface at each lip (mountain.drawnHeightAt) down to the floor. The 120
//   crevasses nearest the route's way over the glacier have a lip of snow overhanging the gap by 0.25 to 0.8 m, an undercut
//   below it, then walls nearly vertical near the top, closing to a wedge below (the walls of a crevasse close with depth);
//   the rest a light wall (lip, half a metre, a third of the way, the floor). The bergschrund's upper lip stands higher.
//   Their ice: snow on the lip, a few tens of centimetres of layered firn, then blue ice that darkens from the first metre
//   to near-black at the floor; light only on the lip, a faint blue glow through the ice a few metres down; wet and glassy.
// Snow layer hook: the walls' material runs app.hooks.surface with kind 'ice' (snow on the lips, rime, the bridges come from the snow bake).
//   createGlacierDraw(app, mountain) -> { crevasseNode(xz) (TSL, or null), buildWalls() -> Mesh (after the terrain), stats }
import * as THREE from 'three/webgpu';
import { Fn, If, Loop, float, int, vec2, vec3, vec4, instancedArray, attribute, positionWorld, cameraPosition, normalWorld, clamp, max, min, mix, smoothstep, length, normalize, dot, abs, floor, sin, varying, transformNormalToView, fwidth, mx_noise_float } from 'three/tsl';
import { noise2 } from './noise.js';
import { gridSampler } from '../world/mountain.js';

const CELL = 16, SLOTS = 12;

export function createGlacierDraw(app, mountain) {
  const G = mountain.glacier;
  if (!G) return { walls: null, crevasseNode: null, buildWalls: () => null, stats: { lines: 0 } };
  // (only where the ice as drawn holds them: each line cut into runs of points whose ice is at least 4 m and 40 % of the gap's
  // depth, each point no deeper than the ice there; a gap on a skin of ice would hang its walls in the air)
  const runs = L => {
    const out = []; let cur = null;
    L.points.forEach((p, j) => {
      const ice = mountain.iceAt(p[0], p[2]), ok = L.kind === 'bergschrund' ? ice > Math.max(3, 0.25 * L.depth[j]) : ice > Math.max(4, 0.4 * L.depth[j]);
      if (ok) { cur ??= { ...L, points: [], width: [], depth: [], lipUp: [] }; cur.points.push(p); cur.width.push(L.width[j]); cur.depth.push(Math.min(L.depth[j], ice * 0.9)); cur.lipUp.push(L.lipUp?.[j] ?? 0); }
      else if (cur) { if (cur.points.length >= 3) out.push(cur); cur = null; }
    });
    if (cur && cur.points.length >= 3) out.push(cur);
    // (the run's ends taper to nothing, as the line's own do)
    for (const r of out) { const n = r.points.length; r.width = r.width.map((w, j) => w * Math.min(1, Math.sqrt(Math.sin(Math.PI * (j + 0.5) / n)) * 1.4)); }
    return out;
  };
  // (and none among the seracs: the blocks and the lowered floor between them are the icefall's chaos)
  const gs = gridSampler(G.grid), amongSeracs = L => G.layers.serac && L.points.some(p => gs.inside(p[0], p[2]) && gs.at(G.layers.serac, p[0], p[2]) > 0.15);
  const lines = [...G.crevasses.filter(L => !amongSeracs(L)).flatMap(runs), ...(G.bergschrund ? runs(G.bergschrund) : [])];
  // the near ones (the route's way over the glacier, from the moraine to the bergschrund): a lip of snow overhanging the gap,
  // an undercut below it and the walls closing to a wedge; the rest, a light wall that reads as a dark line from afar
  const LM = mountain.landmarks, way = ['moraineTop', 'crevasseField', 'icefallFoot', 'icefallTop', 'basin', 'bergschrund'].map(k => LM[k]).filter(Boolean);
  const wayDist = p => { let d = Infinity; for (let j = 0; j + 1 < way.length; j++) { const [ax, , az] = way[j], [bx, , bz] = way[j + 1], ex = bx - ax, ez = bz - az, t = Math.max(0, Math.min(1, ((p[0] - ax) * ex + (p[2] - az) * ez) / (ex * ex + ez * ez || 1))); d = Math.min(d, Math.hypot(p[0] - ax - ex * t, p[2] - az - ez * t)); } return d; };
  const NEAR = 120, byDist = lines.map(L => [L, Math.min(...L.points.map(wayDist))]).sort((a, b) => a[1] - b[1]);
  const near = new Set(byDist.slice(0, NEAR).map(([L]) => L));
  // ---- the gaps: segments and the cells they reach
  const segs = [];
  for (const L of lines) for (let j = 0; j + 1 < L.points.length; j++) {
    const a = L.points[j], b = L.points[j + 1];
    segs.push([a[0], a[2], b[0], b[2], L.width[j] / 2, L.width[j + 1] / 2]);
  }
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const s of segs) { x0 = Math.min(x0, s[0], s[2]); z0 = Math.min(z0, s[1], s[3]); x1 = Math.max(x1, s[0], s[2]); z1 = Math.max(z1, s[1], s[3]); }
  const pad = 8; x0 -= pad; z0 -= pad; x1 += pad; z1 += pad;
  const cnx = Math.max(1, Math.ceil((x1 - x0) / CELL)), cnz = Math.max(1, Math.ceil((z1 - z0) / CELL));
  const cells = new Int32Array(cnx * cnz * SLOTS).fill(-1), fill = new Uint8Array(cnx * cnz);
  let dropped = 0;
  segs.forEach((s, q) => {
    const r = Math.max(s[4], s[5]) + 1;
    for (let k = Math.floor((Math.min(s[1], s[3]) - r - z0) / CELL); k <= Math.floor((Math.max(s[1], s[3]) + r - z0) / CELL); k++)
      for (let i = Math.floor((Math.min(s[0], s[2]) - r - x0) / CELL); i <= Math.floor((Math.max(s[0], s[2]) + r - x0) / CELL); i++) {
        if (i < 0 || k < 0 || i >= cnx || k >= cnz) continue;
        const c = k * cnx + i; if (fill[c] < SLOTS) cells[c * SLOTS + fill[c]++] = q; else dropped++;
      }
  });
  const segBuf = instancedArray(Float32Array.from(segs.flat()), 'float'), cellBuf = instancedArray(cells, 'int');
  const crevasseNode = xz => Fn(() => {
    const ci = floor(xz.x.sub(x0).div(CELL)), ck = floor(xz.y.sub(z0).div(CELL)), best = float(100).toVar();
    If(ci.greaterThanEqual(0).and(ck.greaterThanEqual(0)).and(ci.lessThan(cnx)).and(ck.lessThan(cnz)), () => {
      const base = int(ck).mul(cnx).add(int(ci)).mul(SLOTS);
      Loop(SLOTS, ({ i }) => {
        const q = cellBuf.element(base.add(i));
        If(q.greaterThanEqual(0), () => {
          const o = q.mul(6), a = vec2(segBuf.element(o), segBuf.element(o.add(1))), b = vec2(segBuf.element(o.add(2)), segBuf.element(o.add(3)));
          const e = b.sub(a), t = clamp(dot(xz.sub(a), e).div(max(dot(e, e), 1e-6)), 0, 1), d = length(xz.sub(a).sub(e.mul(t)));
          const hw = mix(segBuf.element(o.add(4)), segBuf.element(o.add(5)), t);
          best.assign(min(best, d.sub(hw)));
        });
      });
    });
    return best;
  })();

  // ---- the walls (after the terrain: their light uses its shadow)
  const stats = { lines: lines.length, near: near.size, segments: segs.length, cells: cnx * cnz, dropped };
  function buildWalls() {
  const pos = [], dep = [], idx = [];
  // a wall's profile across the gap, from the lip down: [offset from the line (m), height below the lip (m), depth for its
  // light (m)]; hw the half width, over the lip's overhang, dd the gap's depth
  const nearRows = (hw, over, dd) => [[hw + 0.02, 0.03, 0], [hw - over * 0.6, 0.07, 0.02], [hw - over, -0.16, 0.1], [hw - over * 0.75, -0.42, 0.35], [hw + 0.04, -0.85, 0.85],
    [hw * 0.98, -Math.min(2.2, dd * 0.3), Math.min(2.2, dd * 0.3)], [hw * 0.93, -Math.max(2.4, dd * 0.3), Math.max(2.4, dd * 0.3)], [hw * 0.72, -Math.max(2.6, dd * 0.58), Math.max(2.6, dd * 0.58)], [hw * 0.3, -Math.max(2.8, dd * 0.85), Math.max(2.8, dd * 0.85)], [hw * 0.04, -Math.max(3, dd), Math.max(3, dd)]];
  const farRows = (hw, dd) => [[hw + 0.02, 0.03, 0], [hw, -0.5, 0.5], [hw * 0.9, -Math.max(0.8, dd * 0.3), Math.max(0.8, dd * 0.3)], [hw * 0.08, -Math.max(1, dd), Math.max(1, dd)]];
  // (the feature crevasse the route crosses on its long bridge: a thick lip of snow curling out over the gap, its
  // underside, a band of firn, then walls that bulge and step as they go down, closing far below)
  const featureRows = (hw, over, dd) => [[hw + 0.02, 0.06, 0], [hw - over * 0.45, 0.14, 0.02], [hw - over * 0.85, 0.02, 0.06], [hw - over, -0.18, 0.14], [hw - over * 0.8, -0.42, 0.32],
    [hw - over * 0.35, -0.7, 0.6], [hw + 0.06, -1.05, 1.0], [hw * 1.02, -1.8, 1.8], [hw * 0.94, -2.8, 2.8], [hw * 1.0, -4.2, 4.2], [hw * 0.9, -6.5, 6.5], [hw * 0.84, -9.5, 9.5],
    [hw * 0.7, -Math.max(13, dd * 0.42), Math.max(13, dd * 0.42)], [hw * 0.5, -Math.max(16, dd * 0.62), Math.max(16, dd * 0.62)], [hw * 0.28, -Math.max(18, dd * 0.8), Math.max(18, dd * 0.8)], [hw * 0.05, -Math.max(20, dd), Math.max(20, dd)]];
  for (const L of lines) {
    const n = L.points.length; if (n < 2) continue;
    const isB = L.kind === 'bergschrund', isNear = near.has(L) || !!L.feature, isF = !!L.feature;
    for (const side of [-1, 1]) {
      const base = pos.length / 3; let R = 0;
      for (let j = 0; j < n; j++) {
        const p = L.points[j], pa = L.points[Math.max(0, j - 1)], pb = L.points[Math.min(n - 1, j + 1)];
        let tx = pb[0] - pa[0], tz = pb[2] - pa[2]; const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl;
        const nx = -tz * side, nz = tx * side, hw = L.width[j] / 2, dd = Math.max(0.3, L.depth[j]);
        const lx = p[0] + nx * hw, lz = p[2] + nz * hw, top = mountain.drawnHeightAt(lx, lz);
        // (the bergschrund's upper lip: the side whose ground is higher stands lipUp above it)
        const up = isB && mountain.heightAt(p[0] + nx * 12, p[2] + nz * 12) > mountain.heightAt(p[0] - nx * 12, p[2] - nz * 12) ? (L.lipUp?.[j] ?? 0) : 0;
        // (the lip overhangs by 0.25 to 0.8 m where the gap is wide enough to hold it, varying along it)
        const over = isF ? Math.min(0.38 * hw, 0.35 + 0.85 * Math.max(0, 0.5 + 0.35 * Math.sin(j * 0.71 + side * 2.1 + p[0] * 0.05) + 0.3 * Math.sin(j * 2.3 + side * 0.4))) : Math.min(0.3 * hw, 0.25 + 0.55 * (0.5 + 0.5 * Math.sin(j * 1.31 + side * 2.1 + p[0] * 0.07)));
        const rows = isF ? featureRows(hw, over, dd) : isNear ? nearRows(hw, over, dd) : farRows(hw, dd); R = rows.length;
        rows.forEach(([o, y, d], r) => {
          const wob = (isF ? 0.22 * (Math.sin(j * 0.9 + r * 2.1 + side * 1.7) + 0.6 * Math.sin(j * 2.3 + r * 0.7)) : 0.15 * Math.sin(j * 1.7 + r * 1.3 + side)) * hw * Math.min(1, d / 3) * (1 - Math.min(1, d / dd));
          pos.push(p[0] + nx * (o + wob), top + y + up * (d < 0.5 ? 1 : Math.max(0, 1 - d / 4)), p[2] + nz * (o + wob)); dep.push(d);
        });
      }
      for (let j = 0; j + 1 < n; j++) for (let r = 0; r + 1 < R; r++) {
        const a = base + j * R + r, b = base + (j + 1) * R + r, c = a + 1, e = b + 1;
        if (side > 0) idx.push(a, b, e, a, e, c); else idx.push(a, e, b, a, c, e);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('depth', new THREE.Float32BufferAttribute(dep, 1));
  geo.setIndex(idx); geo.computeVertexNormals(); geo.computeBoundingSphere();
  const mat = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide, roughness: 0.25, metalness: 0 });
  const vD = varying(attribute('depth', 'float'), 'vDepth');
  const color = Fn(() => {
    const p = positionWorld, d = vD;
    // the lip: snow, then a few tens of centimetres of firn in pale and darker layers; below, blue ice that darkens from the
    // first metre (little light gets in) to near black at the floor, paler streaks of bubbles in it
    // (the firn's year layers: faded where a pixel covers a layer, seen far or at a grazing angle, or they stripe like a barcode)
    const band = sin(p.y.mul(11).add(noise2(p.x.div(4), p.z.div(4), 91).mul(2))).mul(0.5).add(0.5).sub(0.5).mul(smoothstep(0.12, 0.03, length(fwidth(p)))).add(0.5);
    const snowC = vec3(0.86, 0.89, 0.93), firn = mix(vec3(0.62, 0.72, 0.8), vec3(0.48, 0.6, 0.7), band.mul(0.6));
    const blue = mix(vec3(0.1, 0.3, 0.47), vec3(0.008, 0.03, 0.07), smoothstep(0.9, 9, d));
    const c = mix(mix(snowC, firn, smoothstep(0.08, 0.3, d)), blue, smoothstep(0.35, 1.3, d)).toVar();
    c.assign(mix(c, vec3(0.3, 0.5, 0.64), smoothstep(0.55, 0.9, noise2(p.x.div(1.3).add(p.y.div(5)), p.z.div(1.3), 93).mul(0.5).add(0.5)).mul(0.25).mul(smoothstep(1, 4, d)).mul(float(1).sub(smoothstep(6, 14, d)))));
    return c;
  })();
  // the walls' relief: vertical melt flutes and the year layers as small steps, near the camera (not on the snowy lip)
  const camD = length(positionWorld.sub(cameraPosition)), wnear = smoothstep(160, 25, camD).mul(smoothstep(0.3, 1, vD));
  // (in 3D world space, vertical flutes and the year layers: the wall's own horizontal coordinate came from the
  // per-pixel normal and drew chevrons across the ribbon's triangles)
  const wallH = q => mx_noise_float(vec3(q.x.mul(1.3), q.y.mul(0.16), q.z.mul(1.3))).mul(0.6).add(sin(q.y.mul(4.5).add(mx_noise_float(q.mul(0.2)).mul(2))).mul(0.25));
  let col = color, rough = mix(float(0.75), float(0.12), smoothstep(0.2, 1.5, vD)), N = Fn(() => {
    const pixW = length(fwidth(positionWorld)).toVar(), n = normalWorld.toVar();
    If(wnear.greaterThan(0.001), () => {
      const p = positionWorld, e = 0.12, k = smoothstep(0.22, 0.05, pixW).mul(wnear).mul(0.4);
      const g = vec3(wallH(p.add(vec3(e, 0, 0))).sub(wallH(p.sub(vec3(e, 0, 0)))), wallH(p.add(vec3(0, e, 0))).sub(wallH(p.sub(vec3(0, e, 0)))), wallH(p.add(vec3(0, 0, e))).sub(wallH(p.sub(vec3(0, 0, e))))).div(2 * e);
      n.assign(normalize(n.sub(g.sub(n.mul(dot(g, n))).mul(k))));
    });
    return n;
  })();
  for (const hook of app.hooks.surface) { const r = hook({ kind: 'ice', position: positionWorld, normal: N, color: col, roughness: rough, mountain, depth: vD }) ?? {}; col = r.color ?? col; rough = r.roughness ?? rough; N = r.normal ?? N; }
  mat.colorNode = vec4(col, 1); mat.roughnessNode = rough; mat.normalNode = transformNormalToView(N);
  // light through the ice: the walls glow a little blue a few metres down, where the sun is on the glacier above them
  mat.emissiveNode = vec3(0.008, 0.04, 0.085).mul(smoothstep(0.8, 4, vD)).mul(float(1).sub(smoothstep(8, 22, vD))).mul(0.6);
  // (inside a crevasse little light gets in: the sun only on the lip and the top half metre, the sky's light falling off
  // fast with depth, so from eye height the gaps read as blue going down into darkness)
  mat.aoNode = float(1).sub(smoothstep(0.2, 3.5, vD).mul(0.92));
  mat.receivedShadowNode = Fn(([s]) => s.mul(app.terrain?.litAt ? app.terrain.litAt(positionWorld) : float(1)).mul(smoothstep(1.0, 0.2, vD)));
  const walls = new THREE.Mesh(geo, mat); walls.name = 'crevasse-walls'; walls.receiveShadow = true; walls.castShadow = false;
  stats.triangles = idx.length / 3;
  return walls;
  }
  return { crevasseNode, buildWalls, stats };
}
