// Bake the mountain for the page and the other layers: cook scenes/core.ts (the massif's stages, the glacier, the seracs,
// the 4 m core) and scenes/far.ts, and write web/public/data/mountain/:
//   terrain.json + .bin   the core grid and the far ring , the landmarks
//   glacier.json + .bin   the Skald Glacier's fields on its 16 m grid, its crevasses, bergschrund and seracs
//   seracs.json + .bin    the serac blocks, their snow caps and fallen pieces as triangles (position, normal, fresh 0..1,
//                         up 0..1, piece, snow)
// Each file is recorded with the graph nodes that made it (recordOutput: `daedala outputs`). Deep time is read from its
// frozen file (tools/deeptime.mjs). Run: npm run bake -- mountain.
import { graph, cook, closeGpu, recordOutput, triangulate } from 'daedala';
import { writeFileSync, existsSync, readFileSync } from 'node:fs';
import { buildCore } from './scenes/core.ts';
import { buildFar } from './scenes/far.ts';
import { NAMES, FRAME, GLACIER, ICEFALL_LANE, FEATURE, CRAG } from './scenes/plan.ts';
import { findLandmarks, faceBoxesFor, sdfBoxesFor } from './scenes/landmarks.ts';
import { writePack, quantize } from './tools/packwrite.mjs';
import { seracEntries } from './tools/seracpack.mjs';
import { gridSampler } from './web/src/world/mountain.js';

const ROOT = new URL('.', import.meta.url).pathname, OUT = ROOT + 'web/public/data/mountain/';
const t0 = performance.now();
let C = null;
const G = graph('mountain-bake', g => { C = buildCore(g); const far = buildFar(g, C.core); g.output(C.core, far, C.today, C.blocks, C.lia); });
const { values } = await cook(G, { cacheDir: ROOT + '.daedala/cache/', log: m => process.env.VERBOSE && console.log(m) });
const core = values.get('core').fields.get('terrain'), far = values.get('far').fields.get('terrain');
const gridOf = f => ({ origin: [f.origin[0] + f.dx / 2, f.origin[2] + f.dx / 2], dx: f.dx, nx: f.dims[0], nz: f.dims[1] });
const coreGrid = gridOf(core), H = core.layer('height'), ice = core.layer('ice'), surface = Uint8Array.from(core.layer('surface')), trim = Uint8Array.from(core.layer('trim'), v => Math.round(Math.max(0, Math.min(1, v)) * 255));

// ---- the glacier: fields on its grid, the lines, the bergschrund, the seracs
const today = values.get('skald'), TF = today.fields.get('terrain'), blocks = values.get('serac_blocks'), BF = blocks.fields.get('terrain');
const gGrid = gridOf(TF), lines = [], kinds = ['transverse', 'marginal', 'splaying', 'icefall', 'bergschrund'];
{
  const P = today.P, W = today.points.data('width'), D = today.points.data('depth'), LU = today.points.data('lipUp'), kind = today.prims.data('kind');
  for (let p = 0; p < today.primCount; p++) {
    const pts = [], w = [], d = [], lu = [];
    for (let v = today.primStart[p]; v < today.primStart[p + 1]; v++) { const q = today.vertPoint[v]; pts.push([+P[q * 3].toFixed(2), +P[q * 3 + 1].toFixed(2), +P[q * 3 + 2].toFixed(2)]); w.push(+W[q].toFixed(2)); d.push(+D[q].toFixed(2)); lu.push(+LU[q].toFixed(2)); }
    lines.push({ id: p, kind: kinds[kind[p]], points: pts, width: w, depth: d, lipUp: lu });
  }
}
// (each line roughened a little: a meander of up to a metre or so across it (20 to 40 m, and 8 m), its width swelling and
// pinching along it (0.7 to 1.3 times), its ends kept: the solver's lines are smooth arcs of an even width, real crevasses
// wander and open unevenly; done here so that the snow layer's bridges and the route's crevasse cells follow the same lines)
{
  const h1 = (k, sd) => { let q = (Math.imul(k | 0, 0x27d4eb2d) ^ Math.imul(sd | 0, 0x165667b1)) >>> 0; q = Math.imul(q ^ (q >>> 15), 0x85ebca6b) >>> 0; q = Math.imul(q ^ (q >>> 13), 0xc2b2ae35) >>> 0; return ((q ^ (q >>> 16)) >>> 0) / 4294967296 * 2 - 1; };
  const n1 = (t, sd) => { const i = Math.floor(t), f = t - i, u = f * f * (3 - 2 * f); return h1(i, sd) * (1 - u) + h1(i + 1, sd) * u; };
  for (const l of lines) {
    if (l.kind === 'bergschrund') continue;
    const n = l.points.length; let s = 0;
    const P0 = l.points.map(p => p.slice());
    for (let j = 0; j < n; j++) {
      if (j) s += Math.hypot(P0[j][0] - P0[j - 1][0], P0[j][2] - P0[j - 1][2]);
      const a = P0[Math.max(0, j - 1)], b = P0[Math.min(n - 1, j + 1)], tx = b[0] - a[0], tz = b[2] - a[2], tl = Math.hypot(tx, tz) || 1;
      const end = Math.min(1, Math.min(j, n - 1 - j) / 2), off = (0.9 * n1(s / 30, l.id * 7 + 1) + 0.35 * n1(s / 8, l.id * 7 + 2)) * end;
      l.points[j][0] = +(P0[j][0] - tz / tl * off).toFixed(2); l.points[j][2] = +(P0[j][2] + tx / tl * off).toFixed(2);
      l.width[j] = +(l.width[j] * (1 + 0.3 * n1(s / 25, l.id * 7 + 3))).toFixed(2);
    }
  }
}
// (crevasses on ice steeper than 30 deg are left out, but in the icefall: there the seracs are the chaos, and a gap's walls
// hanging from lips at different heights on a steep slope read as sheets)
const GSs = gridSampler(gGrid), surfL = TF.layer('surface');
const surfSlope = (x, z) => Math.atan(Math.hypot(GSs.at(surfL, x + 8, z) - GSs.at(surfL, x - 8, z), GSs.at(surfL, x, z + 8) - GSs.at(surfL, x, z - 8)) / 16) * 180 / Math.PI;
const laneDist = (x, z) => { let d = Infinity; const P = ICEFALL_LANE.points; for (let j = 0; j + 1 < P.length; j++) { const [ax, az] = P[j], [bx, bz] = P[j + 1], ex = bx - ax, ez = bz - az, t = Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez))); d = Math.min(d, Math.hypot(x - ax - ex * t, z - az - ez * t)); } return d; };
// (and none across the route's lane: the way a party finds through the crevasse field and the icefall)
// (and none of the icefall's own in among the seracs: the blocks and the lowered floor between them are that chaos)
const dropL = BF.layer('icefallDrop'), inSeracs = (x, z) => GSs.at(dropL, x, z) > 1.5;
// (and none with their middle above 3,250 m or any point above 3,350 m: the solve's steep thin ice high on the cirque walls tears too, but drawn there
// its gaps read as slots cut in the summit's snow; the bergschrund's own line is apart)
const meanY = l => l.points.reduce((t, p) => t + p[1], 0) / l.points.length;
const crevasses = lines.filter(l => l.kind !== 'bergschrund' && meanY(l) < 3250 && l.points.every(p => p[1] < 3350) && (l.kind === 'icefall' || l.points.reduce((t, p) => t + surfSlope(p[0], p[2]), 0) / l.points.length < 30) && l.points.every((p, j) => laneDist(p[0], p[2]) > ICEFALL_LANE.width / 2 + l.width[j] / 2 + 3) && !(l.kind === 'icefall' && l.points.some(p => inSeracs(p[0], p[2]))));
// ---- the feature crevasse the route crosses on its long snowbridge, and the two beside it (plan.ts FEATURE): designed lines
// added to the solve's, which give way to them (any of the solve's within 14 m of their gaps is dropped)
const feature = (() => {
  const F = FEATURE, a = F.dir * Math.PI / 180, t = [Math.cos(a), Math.sin(a)], n = [t[1], -t[0]], GH = gridSampler(gGrid), surfAt = (x, z) => GH.at(surfL, x, z), iceAt = (x, z) => GH.at(TF.layer('ice'), x, z);
  // (a little meander across and a swelling and pinching along it, as the solve's lines have; tips tapering to nothing)
  const h1 = (k, sd) => { let q = (Math.imul(k | 0, 0x27d4eb2d) ^ Math.imul(sd | 0, 0x165667b1)) >>> 0; q = Math.imul(q ^ (q >>> 15), 0x85ebca6b) >>> 0; q = Math.imul(q ^ (q >>> 13), 0xc2b2ae35) >>> 0; return ((q ^ (q >>> 16)) >>> 0) / 4294967296 * 2 - 1; };
  const n1 = (v, sd) => { const i = Math.floor(v), f = v - i, u = f * f * (3 - 2 * f); return h1(i, sd) * (1 - u) + h1(i + 1, sd) * u; };
  const line = (id, off, from, to, wMax, dMax, seed, keep = null) => {
    const pts = [], width = [], depth = [], lipUp = [], N = Math.ceil((to - from) / 2);
    for (let j = 0; j <= N; j++) {
      const s = from + (to - from) * j / N, u = (s - from) / (to - from), tip = Math.pow(Math.max(0, 1 - Math.pow(Math.abs(2 * u - 1), 2.5)), 0.6);
      // (the bridge's stretch kept straight and even: the meander and the swelling fade out within 12 m of it)
      const calm = keep ? Math.min(1, Math.max(0, (Math.abs(s - keep) - 8) / 12)) : 1;
      const m = (0.8 * n1(s / 26, seed) + 0.3 * n1(s / 7, seed + 1)) * calm * Math.min(1, tip * 3), x = F.centre[0] + t[0] * s + n[0] * (off + m), z = F.centre[1] + t[1] * s + n[1] * (off + m);
      pts.push([+x.toFixed(2), +surfAt(x, z).toFixed(2), +z.toFixed(2)]);
      width.push(+(wMax * tip * (1 + 0.12 * n1(s / 18, seed + 2) * calm)).toFixed(2)); depth.push(+Math.min(dMax * Math.sqrt(tip), 0.9 * iceAt(x, z)).toFixed(2)); lipUp.push(0);
    }
    return { id, kind: 'splaying', feature: id === 5000 ? 'main' : 'side', points: pts, width, depth, lipUp };
  };
  const main = line(5000, 0, -F.half, F.half, F.width, F.depth, 11, F.bridge.at), sides = F.sides.map((S, k) => line(5001 + k, S.offset, S.from, S.to, S.width, S.depth, 21 + k * 10));
  // the bridge: its middle on the line, the lips either side of it (from: where the route steps on, the side it comes from;
  // to: the side it leaves on), on the surface
  const c = [F.centre[0] + t[0] * F.bridge.at, F.centre[1] + t[1] * F.bridge.at], jm = Math.round((F.bridge.at + F.half) / 2), hw = main.width[jm] / 2 + 0.6;
  const P = (x, z) => [+x.toFixed(2), +surfAt(x, z).toFixed(2), +z.toFixed(2)];
  const bridge = { mid: P(c[0], c[1]), from: P(c[0] - n[0] * hw, c[1] - n[1] * hw), to: P(c[0] + n[0] * hw, c[1] + n[1] * hw), along: [+t[0].toFixed(4), +t[1].toFixed(4)], length: F.bridge.length, span: main.width[jm], lip: F.bridge.lip, thin: F.bridge.mid, sag: F.bridge.sag, at: F.bridge.at };
  return { lines: [main, ...sides], bridge, main: main.id, sides: sides.map(l => l.id), along: bridge.along, depth: F.depth };
})();
{
  // (the solve's lines that come within 14 m of the designed gaps give way)
  const segD = (p, L) => { let d = Infinity; for (let j = 0; j + 1 < L.points.length; j++) { const a = L.points[j], b = L.points[j + 1], ex = b[0] - a[0], ez = b[2] - a[2], u = Math.max(0, Math.min(1, ((p[0] - a[0]) * ex + (p[2] - a[2]) * ez) / (ex * ex + ez * ez || 1))); d = Math.min(d, Math.hypot(p[0] - a[0] - ex * u, p[2] - a[2] - ez * u) - Math.max(L.width[j], L.width[j + 1]) / 2); } return d; };
  const before = crevasses.length;
  for (let k = crevasses.length - 1; k >= 0; k--) if (crevasses[k].points.some(p => feature.lines.some(L => segD(p, L) < 14))) crevasses.splice(k, 1);
  crevasses.push(...feature.lines);
  console.log(`feature crevasse: ${feature.lines.length} lines (${before - crevasses.length + feature.lines.length} of the solve's gave way); bridge mid ${feature.bridge.mid.join(', ')}, span ${feature.bridge.span} m`);
}
const schrunds = lines.filter(l => l.kind === 'bergschrund').sort((a, b) => b.points.length - a.points.length);
const bs = schrunds[0] ? { ...schrunds[0], lipDown: schrunds[0].points.map(() => 0), plugs: today.detail.glacier.bergschrund.plugs } : null;
const seracList = blocks.detail.seracs.blocks;
const drop = BF.layer('icefallDrop'), seracMask = Float32Array.from(drop, v => Math.min(1, v / 6));
const gj = {
  version: 1, ela: GLACIER.ela, liaEla: GLACIER.ela - GLACIER.liaDrop, massBalance: { beta: GLACIER.beta, maxAcc: GLACIER.maxAcc, maxAbl: GLACIER.maxAbl },
  detail: { ...today.detail.glacier, bergschrund: undefined }, grid: { ...gGrid }, crevasses, bergschrund: bs, others: schrunds.slice(1), seracs: seracList,
  feature: { main: feature.main, sides: feature.sides, bridge: feature.bridge, along: feature.along, depth: feature.depth },
  seracMesh: 'seracs.bin',
};
const gl = (n) => TF.layer(n);
// the debris the ice carries: where the ice comes in at a margin under steep rock above the ELA, rockfall lands
// on it, is buried in the firn and carried down englacially; below the ELA it melts out as a stripe along the flow (the
// medial moraines where tributaries join, the lateral ones along the sides). Each such margin cell starts a streamline a
// cell inside the ice, followed down the surface velocity to the terminus, laying debris along it a cell wide; blurred a
// little. debris 0..1 on the glacier's grid; the page shows it on the bare ice below the ELA.
const debrisL = (() => {
  const [gnx, gnz] = [gGrid.nx, gGrid.nz], gdx = gGrid.dx, ox = gGrid.origin[0], oz = gGrid.origin[1], ux = gl('ux'), uz = gl('uz'), iceG = gl('ice'), srf = gl('surface');
  const D = new Float32Array(gnx * gnz);
  const at = (A, x, z) => { const fx = Math.max(0, Math.min(gnx - 1.001, (x - ox) / gdx)), fz = Math.max(0, Math.min(gnz - 1.001, (z - oz) / gdx)), i = Math.floor(fx), k = Math.floor(fz), u = fx - i, v = fz - k, c = k * gnx + i; return (A[c] * (1 - u) + A[c + 1] * u) * (1 - v) + (A[c + gnx] * (1 - u) + A[c + gnx + 1] * u) * v; };
  const codeAt = (x, z) => surface[Math.max(0, Math.min(coreGrid.nz - 1, Math.round((z - coreGrid.origin[1]) / coreGrid.dx))) * coreGrid.nx + Math.max(0, Math.min(coreGrid.nx - 1, Math.round((x - coreGrid.origin[0]) / coreGrid.dx)))];
  const slopeAt = (x, z) => Math.atan(Math.hypot(at(srf, x + 16, z) - at(srf, x - 16, z), at(srf, x, z + 16) - at(srf, x, z - 16)) / 32) * 180 / Math.PI;
  let sources = 0;
  for (let k = 1; k < gnz - 1; k++) for (let i = 1; i < gnx - 1; i++) {
    const c = k * gnx + i; if (iceG[c] < 3) continue;
    // (a margin cell: ice here, none beside it, high enough to bury what falls on it)
    // (above the ELA what falls on the ice is buried and comes out lower down as a medial stripe; below it, it stays on the
    // surface along the margin, a lateral moraine)
    const x = ox + i * gdx, z = oz + k * gdx, h = srf[c], lateral = h < GLACIER.ela - 60;
    let out = null; for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (iceG[c + b * gnx + a] < 1) out = [a, b];
    if (!out) continue;
    let rock = 0; for (const r of [12, 24, 40]) { const qx = x + out[0] * r, qz = z + out[1] * r; if (codeAt(qx, qz) === 0 && slopeAt(qx, qz) > 32) rock++; }
    if (rock < 2) continue;
    sources++;
    // (down the flow from a cell inside, laying debris along it)
    let px = x - out[0] * gdx, pz = z - out[1] * gdx;
    for (let st = 0; st < 2500; st++) {
      // (on through the slow ice of the tongue: only stagnant ice or the margin stops it)
      const vx = at(ux, px, pz), vz = at(uz, px, pz), vl = Math.hypot(vx, vz); if (vl < 0.02 || at(iceG, px, pz) < 1) break;
      px += vx / vl * 4; pz += vz / vl * 4;
      const ci = Math.round((px - ox) / gdx), ck = Math.round((pz - oz) / gdx); if (ci < 0 || ck < 0 || ci >= gnx || ck >= gnz) break;
      D[ck * gnx + ci] = Math.max(D[ck * gnx + ci], rock / 3 * (lateral ? 0.7 : 1));
    }
  }
  // (two passes of a small blur: stripes a cell or two wide, soft at their edges)
  let out = D;
  for (let pass = 0; pass < 2; pass++) { const o = new Float32Array(out.length); for (let k = 1; k < gnz - 1; k++) for (let i = 1; i < gnx - 1; i++) { const c = k * gnx + i; o[c] = Math.max(out[c] * 0.7, (4 * out[c] + out[c - 1] + out[c + 1] + out[c - gnx] + out[c + gnx]) / 8); } out = o; }
  console.log(`debris: ${sources} margin cells under steep rock start a stripe`);
  return out;
})();
const wg = writePack(OUT, 'glacier', gj, [['grid.layers.H', gl('ice')], ['grid.layers.bed', gl('bed')], ['grid.layers.surface', gl('surface')], ['grid.layers.ux', gl('ux')], ['grid.layers.uz', gl('uz')],
  ['grid.layers.e1', gl('e1')], ['grid.layers.e2', gl('e2')], ['grid.layers.angle', gl('eAngle')], ['grid.layers.sigma1', gl('sigma1')], ['grid.layers.crevasse', gl('crevasse')],
  ['grid.layers.glacier', Float32Array.from(gl('ice'), h => (h > 0.5 ? 1 : 0))], ['grid.layers.serac', seracMask], ['grid.layers.drop', drop], ['grid.layers.balance', gl('balance')], ['grid.layers.debris', debrisL]]);
for (const f of [wg.json, wg.bin]) recordOutput(f, { graph: G, nodes: ['skald', 'serac_blocks'] });

// ---- the seracs: the blocks, their snow caps and fallen pieces as the page draws them (tools/seracpack.mjs)
{
  const { triangles, entries } = seracEntries(values.get('serac_blocks'));
  const ws = writePack(OUT, 'seracs', { triangles }, entries);
  for (const f of [ws.json, ws.bin]) recordOutput(f, { graph: G, nodes: ['serac_blocks'] });
}

// ---- the landmarks (measured on the ground as baked)
const CS = gridSampler(coreGrid), GS = gridSampler(gGrid), heightAt = (x, z) => CS.at(H, x, z);
const { flowline, ...landmarks } = findLandmarks({ heightAt, surfaceAt: (x, z) => surface[Math.round((z - coreGrid.origin[1]) / coreGrid.dx) * coreGrid.nx + Math.round((x - coreGrid.origin[0]) / coreGrid.dx)], iceAt: (x, z) => CS.at(ice, x, z), glacier: gj, grid: coreGrid, velocityAt: (x, z) => [GS.at(TF.layer('ux'), x, z), GS.at(TF.layer('uz'), x, z)] });

// (the feature crevasse's snowbridge: the route goes over it)
landmarks.snowbridge = feature.bridge.mid.slice();
let facesOut = null, cragOut = null;
// ---- the rock faces where the route meets them (a second graph: their boxes come from the landmarks): the headwall above
//      the bergschrund, and the icefall's walls; the ground is sunk under them by their faceSink
const faceBoxes = faceBoxesFor(landmarks);
console.log('landmarks', JSON.stringify(landmarks), '\nface boxes', JSON.stringify(Object.fromEntries(Object.entries(faceBoxes).map(([k, v]) => [k, [v.box, v.dx]]))));
// (each face thinned for the page by quadric error: flat stretches lose their triangles, edges and ledges keep theirs)
const G2 = graph('mountain-faces', g => { const core2 = buildCore(g).core; for (const [name, spec] of Object.entries(faceBoxes)) { const f = g.rockface(name, core2, spec); g.output(f, g.reduce(name + '_page', f, { keep: 0.3, maxError: 0.12 })); } });
const { values: v2 } = await cook(G2, { cacheDir: ROOT + '.daedala/cache/', log: m => process.env.VERBOSE && console.log(m) });
{
  const parts = Object.keys(faceBoxes).map(k => [v2.get(k + '_page'), v2.get(k)]), pos = [], nrm = [], att = { ledge: [], overhang: [], crack: [], steep: [] }, index = [];
  let base = 0;
  for (const [F, full] of parts) {
    const P = F.P, N = F.points.data('N'), { tri } = triangulate(F);
    for (let q = 0; q < F.pointCount; q++) { pos.push(P[q * 3], P[q * 3 + 1], P[q * 3 + 2]); nrm.push(N[q * 3], N[q * 3 + 1], N[q * 3 + 2]); for (const k of Object.keys(att)) att[k].push(F.points.data(k)[q]); }
    // (only the triangles the face displaces: where it is the ground itself (gentle, or on the ice) the terrain draws it, and
    // a mesh lying on the terrain would show through its fine relief in patches)
    const st = F.points.data('steep');
    for (let t = 0; t < tri.length; t += 3) { const a = F.vertPoint[tri[t]], b = F.vertPoint[tri[t + 1]], c = F.vertPoint[tri[t + 2]]; if (Math.max(st[a], st[b], st[c]) > 0.02) index.push(base + a, base + b, base + c); }
    base += F.pointCount;
    // the ground under the face, sunk
    const sink = full.fields.get('terrain').layer('faceSink'); for (let c = 0; c < H.length; c++) if (sink[c] > 0) H[c] -= sink[c];
  }
  // (the landmarks again on the ground as sunk under the faces)
  for (const [k, p] of Object.entries(landmarks)) p[1] = +CS.at(H, p[0], p[2]).toFixed(1);
  // (written after the crag: the page draws none of the face where the crag stands; every vertex stays for the route's ledges)
  facesOut = { pos, nrm, att, index };
}
// ---- the route's line up the headwall (for the crag): route.json's samples from the bergschrund to the top of the rock
//      pitches (and `past` m more), every 2 m; else straight from the bergschrund's landmark to the headwall's top
const cragPath = (() => {
  const RJ = ROOT + 'web/public/data/route/route.json';
  if (existsSync(RJ)) {
    const R = JSON.parse(readFileSync(RJ, 'utf8')), a = R.sections.find(q => q.kind === CRAG.from), b = R.sections.find(q => q.name === CRAG.to);
    if (a && b) {
      const pts = R.samples.filter(q => q[3] >= a.s0 - 5 && q[3] <= b.s1 + CRAG.past), out = [];
      for (const q of pts) if (!out.length || Math.hypot(q[0] - out.at(-1)[0], q[1] - out.at(-1)[1], q[2] - out.at(-1)[2]) >= 2) out.push([+q[0].toFixed(2), +q[1].toFixed(2), +q[2].toFixed(2)]);
      if (out.length > 4) return out;
    }
  }
  const A = landmarks.bergschrund, B = landmarks.headwallTop, out = []; for (let i = 0; i <= 100; i++) out.push(A.map((v, k) => +(v + (B[k] - v) * i / 100).toFixed(2)));
  return out;
})();
// ---- the route's signed-distance volumes: the face mesh (its own polygons) and the ground as drawn under it (sunk)
{
  const boxes = sdfBoxesFor(landmarks);
  const G3 = graph('mountain-sdf', g => {
    const core3 = buildCore(g).core, faces3 = Object.fromEntries(Object.entries(faceBoxes).map(([k, spec]) => [k, g.rockface(k, core3, spec)]));
    for (const [name, b] of Object.entries(boxes)) {
      const [[x0, , z0], [x1, , z1]] = b.box, face = b.face ? faces3[b.face] : null;
      const grid = g.heightfield(`sdf_${name}_grid`, { size: [Math.ceil((x1 - x0 + 8) / 2) * 2, Math.ceil((z1 - z0 + 8) / 2) * 2], dx: 2, center: [(x0 + x1) / 2, (z0 + z1) / 2], layers: { height: 0 } });
      const ground = g.fieldwrangle(`sdf_${name}_ground`, face ? [grid, core3, face] : [grid, core3], { reads: [], writes: ['height'], params: { face: !!face }, code: ({ n, x, z, height, input, params }) => { const c = input(1), f = params.face ? input(2) : null; for (let i = 0; i < n; i++) height[i] = c.sample('height', x[i], z[i]) - (f ? f.sample('faceSink', x[i], z[i]) : 0); } });
      const sdfNode = g.sdf(`sdf_${name}`, face ? [ground, face] : [ground], { dx: b.dx, box: b.box, sign: face ? ['parity', 'normals'] : 'parity', use: face ? ['height', 'mesh'] : 'height', name: 'sdf' });
      g.output(sdfNode);
      // the craggy rock and its ice along the route up the headwall (plan.ts CRAG), and the icicles under its roofs
      if (name === 'headwall' && face) {
        const line = g.generate('crag_path', { params: { path: cragPath }, code: ({ params }) => ({ P: params.path.flat(), polys: [params.path.map((_, i) => i)], closed: false }) });
        const { from, to, past, icicles: IC, ...cs } = CRAG;
        const crag = g.crag('crag', [sdfNode, line, face], cs);
        g.output(face);
        const drips = g.generate('crag_drips', [crag], { params: { IC }, code: ({ params, input }) => {
          // (the wettest first, no two closer than spacing, at most max)
          const D = [...input(1).geo.detail.crag.drips].sort((a, b) => b[3] - a[3]), keep = [], cell = params.IC.spacing, taken = new Set();
          for (const d of D) { const k = `${Math.floor(d[0] / cell)},${Math.floor(d[1] / cell)},${Math.floor(d[2] / cell)}`; if (taken.has(k)) continue; taken.add(k); keep.push(d); if (keep.length >= params.IC.max) break; }
          return { P: keep.flatMap(d => [d[0], d[1] + 0.02, d[2]]), attribs: { rate: { type: 'f32', data: keep.map(d => d[3]) } } };
        } });
        g.output(crag, g.icicles('crag_icicles', drips, { peak: IC.peak, length: IC.length, radius: 0.01, thick: 0.07, step: IC.length / 7, sides: 6, ripple: 0.06, rippleDepth: 0.1, lean: 0.03, minLength: 0.05, seed: 5 }));
      }
    }
  });
  const { values: v3 } = await cook(G3, { cacheDir: ROOT + '.daedala/cache/', log: m => process.env.VERBOSE && console.log(m) });
  const vols = [], arrays = [];
  for (const [name, b] of Object.entries(boxes)) {
    const f = v3.get(`sdf_${name}`).fields.get('sdf'), [n0, n1, n2] = f.dims;
    vols.push({ name, box: [[f.origin[0] + f.dx / 2, f.origin[1] + f.dx / 2, f.origin[2] + f.dx / 2], [f.origin[0] + (n0 - 0.5) * f.dx, f.origin[1] + (n1 - 0.5) * f.dx, f.origin[2] + (n2 - 0.5) * f.dx]], dx: f.dx, dims: [n0, n1, n2] });
    arrays.push([`volumes.${vols.length - 1}.layer`, ...quantize(f.layer('sdf'))]);
  }
  const hdr = { volumes: vols };
  const wsd = writePack(OUT, 'sdf', hdr, arrays.map(([p, a, ex]) => [p.replace(/^volumes\.(\d+)\.layer$/, 'layers.$1'), a, ex]));
  hdr.volumes.forEach((v, i) => { v.layer = hdr.layers[i]; }); delete hdr.layers;
  writeFileSync(wsd.json, JSON.stringify(hdr));
  for (const f of [wsd.json, wsd.bin]) recordOutput(f, { graph: G3, nodes: Object.keys(boxes).map(k => `sdf_${k}`) });
  console.log('sdf volumes:', vols.map(v => `${v.name} ${v.dims.join('x')} @ ${v.dx} m`).join(', '));
  cragOut = { crag: v3.get('crag'), icicles: v3.get('crag_icicles'), G3, mask: v3.get('headwall')?.fields.get('terrain') };
}
// ---- the crag pack (crag.json + .bin): its mesh with the page's three parts (fine within reach of the route, the coarse
//      level's inner part (where the fine one stands) and outer part), each part's triangles in order along the route with an
//      index every 2 m (the page draws the fine part only near the camera, the coarse inner part elsewhere); the icicles; the
//      field's settings, path, flows and its mask (the face's faceSink) for m.sdfAt (world/mountain.js); then the faces less
//      what the crag covers
{
  const C = cragOut?.crag;
  let covered = null;
  if (C && C.primCount) {
    const np = C.pointCount, P = C.P, N = C.points.data('N'), nt = C.primCount, lod = C.prims.data('lod'), sA = C.prims.data('s'), side = C.prims.data('side'), reach0 = CRAG.lods[0].reach;
    const q8 = (a, k) => Uint8Array.from(a, v => Math.round(Math.max(0, Math.min(1, v * k)) * 255));
    // (attributes as bytes: ice /0.5 m, wet, crack, recess /1.5 m | proud /1.5 m, block, edge, gone)
    const A1 = new Uint8Array(np * 4), A2 = new Uint8Array(np * 4), at = k => C.points.data(k);
    const cols = [[A1, ['ice', 2], ['wet', 1], ['crack', 1], ['recess', 1 / 1.5]], [A2, ['proud', 1 / 1.5], ['block', 1], ['edge', 1], ['gone', 1]]];
    for (const [arr, ...ks] of cols) ks.forEach(([k, sc], c) => { const b = q8(at(k), sc); for (let i = 0; i < np; i++) arr[i * 4 + c] = b[i]; });
    const parts = { fine: [], inner: [], outer: [] };
    // (the coarse level's outer part reaches 1.5 m in under the fine one's edge: they overlap there, the coarse drawn pushed
    // back, so no gap opens between the two levels' slightly different surfaces)
    for (let t = 0; t < nt; t++) (lod[t] === 0 ? parts.fine : side[t] < reach0 - 1.5 ? parts.inner : parts.outer).push(t);
    // (each part's triangles in order along the route; marks[k]: where the first with s >= 2k starts, from the part's start)
    const index = new Uint32Array(nt * 3), groups = {}; let o = 0;
    for (const [name, list] of Object.entries(parts)) {
      list.sort((a, b) => sA[a] - sA[b]);
      const start = o, marks = [];
      for (const t of list) { while (marks.length * 2 <= sA[t]) marks.push(o - start); const v0 = C.primStart[t]; index[o++] = C.vertPoint[v0]; index[o++] = C.vertPoint[v0 + 1]; index[o++] = C.vertPoint[v0 + 2]; }
      marks.push(o - start);
      groups[name] = { start, count: o - start, every: 2, marks };
    }
    const I = cragOut.icicles, D = C.detail.crag;
    // (positions as u16 over the crag's box (a few millimetres), normals as signed bytes: a fifth of floats' size)
    const bmin = [Infinity, Infinity, Infinity], bmax = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < np; i++) for (let c = 0; c < 3; c++) { bmin[c] = Math.min(bmin[c], P[i * 3 + c]); bmax[c] = Math.max(bmax[c], P[i * 3 + c]); }
    // (four components each: WebGPU has no three-component 16- or 8-bit vertex formats)
    const QP = new Uint16Array(np * 4), QN = new Int8Array(np * 4);
    for (let i = 0; i < np; i++) for (let c = 0; c < 3; c++) { QP[i * 4 + c] = Math.round((P[i * 3 + c] - bmin[c]) / Math.max(1e-6, bmax[c] - bmin[c]) * 65535); QN[i * 4 + c] = Math.round(Math.max(-1, Math.min(1, N[i * 3 + c])) * 127); }
    const entries = [['position', QP], ['normal', QN], ['a1', A1], ['a2', A2], ['index', index]];
    let icHead = null;
    if (I && I.primCount) {
      const { tri } = triangulate(I), IN = I.points.data('N'), along = I.points.data('along');
      entries.push(['icicles.position', Float32Array.from(I.P)], ['icicles.normal', Float32Array.from(IN)], ['icicles.along', Float32Array.from(along)], ['icicles.index', Uint32Array.from(tri, v => I.vertPoint[v])]);
      icHead = { count: I.detail.icicles?.count ?? null, triangles: tri.length / 3 };
    }
    // the mask (the face's faceSink on the core's grid) over the band's box, for m.sdfAt
    let maskHead = null;
    const MF = cragOut.mask, ms = D.mask;
    if (MF && ms) {
      let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity; for (const q of D.path) { x0 = Math.min(x0, q[0]); z0 = Math.min(z0, q[2]); x1 = Math.max(x1, q[0]); z1 = Math.max(z1, q[2]); }
      const pad = D.settings.band[1] + 12, fnx = MF.dims[0], fdx = MF.dx, ox = MF.origin[0], oz = MF.origin[2];
      const i0 = Math.max(0, Math.floor((x0 - pad - ox) / fdx)), i1 = Math.min(fnx - 1, Math.ceil((x1 + pad - ox) / fdx)), k0 = Math.max(0, Math.floor((z0 - pad - oz) / fdx)), k1 = Math.min(MF.dims[1] - 1, Math.ceil((z1 + pad - oz) / fdx));
      const L = MF.layer(ms.layer), nx = i1 - i0 + 1, nz = k1 - k0 + 1, sub = new Float32Array(nx * nz);
      for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) sub[k * nx + i] = L[(k0 + k) * fnx + i0 + i];
      entries.push(['mask.data', sub]);
      maskHead = { origin: [ox + i0 * fdx, oz + k0 * fdx], dx: fdx, nx, nz, above: ms.above, full: ms.full, layer: ms.layer };
    }
    const head = { version: 2, made: new Date().toISOString(), points: np, triangles: nt, box: [bmin, bmax], groups, icicles: icHead, settings: D.settings, path: D.path, flows: D.flows, lods: D.lods, base: { volume: 'headwall' }, mask: maskHead, length: D.length };
    const wc = writePack(OUT, 'crag', head, entries);
    for (const f of [wc.json, wc.bin]) recordOutput(f, { graph: cragOut.G3, nodes: ['crag', 'crag_icicles'] });
    console.log(`crag: ${nt} triangles (fine ${groups.fine.count / 3}, inner ${groups.inner.count / 3}, outer ${groups.outer.count / 3}), ${np} points, ${D.flows.length} flows, ${icHead?.triangles ?? 0} icicle triangles, ${(wc.bytes / 1e6).toFixed(1)} MB; lods ${JSON.stringify(D.lods)}`);
    // what the crag covers: its points in 1.5 m cells (a face triangle with its middle in a covered cell or beside one goes)
    covered = new Set(); const cs = 1.5;
    for (let i = 0; i < np; i++) covered.add(`${Math.floor(P[i * 3] / cs)},${Math.floor(P[i * 3 + 1] / cs)},${Math.floor(P[i * 3 + 2] / cs)}`);
    covered.cs = cs;
  }
  // ---- the faces (the page draws none of them where the crag stands; every vertex is kept, for the route's ledges and cracks)
  const { pos, nrm, att, index } = facesOut;
  let kept = index;
  if (covered) {
    const cs = covered.cs, hit = (x, y, z) => { const a = Math.floor(x / cs), b = Math.floor(y / cs), c = Math.floor(z / cs); for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) if (covered.has(`${a + i},${b + j},${c + k}`)) return true; return false; };
    kept = []; const under = [];
    for (let t = 0; t < index.length; t += 3) {
      const a = index[t] * 3, b = index[t + 1] * 3, c = index[t + 2] * 3;
      (hit((pos[a] + pos[b] + pos[c]) / 3, (pos[a + 1] + pos[b + 1] + pos[c + 1]) / 3, (pos[a + 2] + pos[b + 2] + pos[c + 2]) / 3) ? under : kept).push(index[t], index[t + 1], index[t + 2]);
    }
    // (what the crag covers after the rest: from far off the page hides the crag and draws all of the face)
    kept.near = kept.length / 3; for (const v of under) kept.push(v);
  }
  const wf = writePack(OUT, 'faces', { triangles: kept.length / 3, near: kept.near ?? kept.length / 3, boxes: faceBoxes, detail: Object.fromEntries(Object.keys(faceBoxes).map(k => [k, v2.get(k).detail.rockface])) },
    [['position', Float32Array.from(pos)], ['normal', Float32Array.from(nrm)], ...Object.entries(att).map(([k, a]) => [k, Float32Array.from(a)]), ['index', Uint32Array.from(kept)]]);
  for (const f of [wf.json, wf.bin]) recordOutput(f, { graph: G2, nodes: Object.keys(faceBoxes).map(k => k + '_page') });
  console.log(`faces: ${kept.near ?? kept.length / 3} of ${index.length / 3} triangles drawn near the crag (it covers the rest; all of them far off)`);
}

const header = { version: 1, names: NAMES, frame: FRAME, made: new Date().toISOString(), stage: 'grown massif, glacier v1', core: { ...coreGrid }, far: { ...gridOf(far) }, landmarks, flowline, surfaces: ['rock', 'scree', 'moraine', 'ice', 'firn', 'debris', 'grass', 'water'], glacier: 'glacier.json', sdf: 'sdf.json', ela: GLACIER.ela };
const w = writePack(OUT, 'terrain', header, [['core.layers.height', ...quantize(H)], ['core.layers.ice', ...quantize(ice)], ['core.layers.surface', surface], ['core.layers.trim', trim], ['far.layers.height', ...quantize(far.layer('height'))], ['far.layers.ice', ...quantize(far.layer('ice'))]]);
for (const f of [w.json, w.bin]) recordOutput(f, { graph: G, nodes: ['core', 'far'] });
const gd = today.detail.glacier;
console.log(`terrain ${(w.bytes / 1e6).toFixed(1)} MB, glacier ${(wg.bytes / 1e6).toFixed(1)} MB; summit ${landmarks.summit[1]} m, hut ${landmarks.hut[1]} m; glacier ${(gd.area / 1e6).toFixed(2)} km2, tongue ${gd.tongue?.toFixed(0)} m, ${crevasses.length} crevasses, ${seracList.length} seracs; ${((performance.now() - t0) / 1000).toFixed(1)} s`);
writeFileSync(OUT + 'landmarks.txt', Object.entries(landmarks).map(([k, v]) => `${k} ${v.join(' ')}`).join('\n') + '\n');
await closeGpu();
