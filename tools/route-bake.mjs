// The route's bake: cook scenes/route.ts (the route over the mountain's ground, its anchors, the fixed lines settled in still air) and
// write web/public/data/route/route.json for the page: the sections and pitches, every anchor, the lines with their settled
// nodes, the route's polyline, the guided climb's keys and cards, and the checks. Recorded with recordOutput.
// Run: npm run bake -- route. Needs the mountain pack (web/public/data/mountain/).
import { mkdirSync, writeFileSync } from 'node:fs';
import { graph, cook, closeGpu, recordOutput } from 'daedala';
import { createRope } from 'daedala/solvers/rope';
import { anchorFrame, toWorld, ropePoint, throughPoint } from 'daedala/gear';
import { createCollider } from 'daedala/collide';
import { readFileSync, existsSync } from 'node:fs';
import { buildRoute } from '../scenes/route.ts';
import { mountain } from '../scenes/mountainfield.ts';

const ROOT = new URL('..', import.meta.url).pathname, OUT = ROOT + 'web/public/data/route/';
const t0 = performance.now();
const G = graph('route-bake', g => { const r = buildRoute(g); g.output(r.line, r.anchors, r.lines, r.ropes); });
const { values } = await cook(G, { cacheDir: ROOT + '.daedala/cache/', log: m => process.env.VERBOSE && console.log(m) });
const line = values.get('route_line'), lines = values.get('route_lines'), ropes = values.get('route_ropes'), R = line.detail.route;
const M = await mountain();
const r3 = v => Math.round(v * 1000) / 1000;
// the route's polyline (every sample: x, y, z, s, normal, slope, section)
const P = line.P, s = line.points.data('s'), N = line.points.data('N'), slope = line.points.data('slope'), surf = line.points.data('surface');
const sectionOf = new Int16Array(line.pointCount);
for (let p = 0; p < line.primCount; p++) for (let v = line.primStart[p]; v < line.primStart[p + 1]; v++) sectionOf[line.vertPoint[v]] = p;
const samples = [];
for (let i = 0; i < line.pointCount; i++) {
  if (i > 0 && s[i] === s[i - 1]) continue;   // (sections share their end points)
  samples.push([r3(P[i * 3]), r3(P[i * 3 + 1]), r3(P[i * 3 + 2]), +s[i].toFixed(2), +N[i * 3].toFixed(3), +N[i * 3 + 1].toFixed(3), +N[i * 3 + 2].toFixed(3), +slope[i].toFixed(1), sectionOf[i], surf[i]]);
}
// each line's settled nodes (the rope op's output: a polyline per line, pin at its anchors) and its course from the route
const out = [];
for (let p = 0; p < ropes.primCount; p++) {
  const ids = Array.from(ropes.vertPoint.subarray(ropes.primStart[p], ropes.primStart[p + 1])), pin = ropes.points.data('pin');
  const L = R.lines[p];
  out.push({ ...L, nodes: ids.flatMap(i => [r3(ropes.P[i * 3]), r3(ropes.P[i * 3 + 1]), r3(ropes.P[i * 3 + 2])]), pins: ids.map((i, k) => (pin[i] > 0.5 ? k : -1)).filter(k => k >= 0) });
}
void lines;

// ---- the headwall's drawn face: the mountain's face mesh stands up to 3.5 m proud of the sunk ground the plan sees at 2 m, so
// everything on it goes onto the mesh itself (where its signed distance is zero): anchors with the face's own normal, their
// tie-ins, the stations' rings, the fixed lines' nodes (then settled against it), the climb's eye kept off it. The points of
// the face under each line go in the pack: the page has no signed distance (it is tens of MB) and lays the ropes on them.
const head = (M.volumes ?? []).filter(v => v.name === 'headwall');
const inHead = p => head.some(v => p[0] > v.box[0][0] + 2 && p[0] < v.box[1][0] - 2 && p[1] > v.box[0][1] + 2 && p[1] < v.box[1][1] - 2 && p[2] > v.box[0][2] + 2 && p[2] < v.box[1][2] - 2);
const sdfN = p => M.sdfNormalAt(p[0], p[1], p[2]);
// onto the face: first to the signed distance's zero (1.8 m cells: close), then to the nearest point of the face mesh's own
// triangles (what the page draws); the normal the signed distance's smooth gradient
const FACES = new URL('../web/public/data/mountain/', import.meta.url).pathname;
let faceMesh = null;
if (head.length && existsSync(FACES + 'faces.json')) {
  const fj = JSON.parse(readFileSync(FACES + 'faces.json', 'utf8')), fb = readFileSync(FACES + 'faces.bin');
  const arr = (s, T) => new T(fb.buffer, fb.byteOffset + s.offset, s.count);
  faceMesh = createCollider(); faceMesh.add('face', arr(fj.position, Float32Array), arr(fj.index, Uint32Array)); faceMesh.buildNow();
}
const onto = p => {
  let q = p.slice(); for (let it = 0; it < 8; it++) { const d = M.sdfAt(q[0], q[1], q[2]); if (Math.abs(d) < 0.003) break; const n = sdfN(q); q = q.map((v, i) => v - n[i] * d); }
  const hit = faceMesh?.nearest(q, 2.5);
  return hit ? hit.point.slice() : q;
};
let onFace = 0;
if (head.length) {
  const A = R.anchors;
  const place = a => { const F = anchorFrame(a.normal, a.fall ?? [0, 0, 1]); a.fall = F[2].map(v => +v.toFixed(4)); a.rope = toWorld(F, a.at, ropePoint(a.kind)).map(r3); if (a.through) a.through = toWorld(F, a.at, throughPoint(a.kind)).map(r3); };
  for (const a of A) {
    if (a.kind === 'station' || a.kind === 'wand' || a.kind === 'cairn' || !inHead(a.at)) continue;
    a.at = onto(a.at).map(r3); a.normal = sdfN(a.at).map(v => +v.toFixed(4)); a.onFace = true; place(a); onFace++;
  }
  for (const a of A) {
    if (a.kind !== 'station' || !inHead(a.at)) continue;
    a.at = onto(a.at).map(r3); a.normal = sdfN(a.at).map(v => +v.toFixed(4)); a.onFace = true;
    const F = anchorFrame(a.normal, a.fall ?? [0, 0, 1]); a.fall = F[2].map(v => +v.toFixed(4));
    const tie = (a.parts ?? []).slice(0, 2).map(id => A[id].rope), mid = tie.length > 1 ? tie[0].map((v, i) => (v + tie[1][i]) / 2) : tie[0] ?? a.at;
    a.rope = mid.map((v, i) => r3(v + F[2][i] * 0.22 + F[1][i] * 0.02));
  }
  // the lines: nodes on the face onto it (3 cm off), the pins on their anchors' tie-ins, then settled against the face
  const ground = { distance: (x, y, z) => (inHead([x, y, z]) ? M.sdfAt(x, y, z) : (y - M.heightAt(x, z)) * M.normalAt(x, z)[1]), normal: (x, y, z) => (inHead([x, y, z]) ? sdfN([x, y, z]) : M.normalAt(x, z)) };
  for (const L of out) {
    const pts = []; for (let i = 0; i < L.nodes.length; i += 3) pts.push([L.nodes[i], L.nodes[i + 1], L.nodes[i + 2]]);
    if (!pts.some(inHead)) continue;
    const ids = L.pinIds ?? L.anchors;
    for (let i = 0; i < pts.length; i++) if (inHead(pts[i])) { const q = onto(pts[i]), n = sdfN(q); pts[i] = q.map((v, c) => v + n[c] * 0.03); }
    L.pins.forEach((p, k) => { const a = A[ids[k]]; pts[p] = (L.anchors.includes(a.id) ? a.rope : a.through ?? a.rope).slice(); });
    const rope = createRope({ lines: [{ points: pts, anchors: L.pins, model: L.model, slack: 0 }], segment: 0.5, ground, damping: 1.5, substeps: 16, iterations: 3 });
    for (let k = 0; k < 240; k++) rope.step(1 / 60, {});
    const RL = rope.lines[0], nodes = [], pins = [], face = [];
    for (let i = 0; i < RL.count; i++) {
      const g = RL.first + i; let p = [rope.positions[g * 3], rope.positions[g * 3 + 1], rope.positions[g * 3 + 2]];
      // (settled against the signed distance; a node that ends up behind the drawn mesh comes out to 3 cm in front of it)
      if (!RL.pinned[i] && inHead(p)) { const q = onto(p), n = sdfN(q); if ((p[0] - q[0]) * n[0] + (p[1] - q[1]) * n[1] + (p[2] - q[2]) * n[2] < 0.01) p = q.map((v, c) => v + n[c] * 0.03); }
      nodes.push(...p.map(r3)); if (RL.pinned[i]) pins.push(i);
      // the face under this node: its point and normal (for the page's rope contact)
      if (inHead(p)) { const q = onto(p), n = sdfN(q); face.push(...q.map(r3), ...n.map(v => +v.toFixed(3))); }
    }
    L.nodes = nodes; L.pins = pins; L.face = face; L.onFace = true;
  }
  // the climb: an eye on the face stands at least 0.5 m off the drawn rock
  for (const k of R.climb.keys) { const e = k[1]; if (!inHead(e)) continue; const d = M.sdfAt(e[0], e[1], e[2]); if (d < 0.5) { const n = sdfN(e); k[1] = e.map((v, i) => r3(v + n[i] * (0.5 - d))); } }
}
const pack = {
  version: 1, made: new Date().toISOString(), mountainStage: M?.json?.stage ?? null, names: M?.json?.names ?? null,
  overall: R.overall, length: R.length, ascent: R.ascent, grades: R.grades,
  sections: R.sections, pitches: R.pitches, anchors: R.anchors, lines: out, moves: R.moves, report: R.report,
  samples, climb: R.climb,
};
mkdirSync(OUT, { recursive: true });
const file = OUT + 'route.json';
writeFileSync(file, JSON.stringify(pack));
recordOutput(file, { graph: G, nodes: ['route_line', 'route_anchors', 'route_lines', 'route_ropes'] });
console.log(`face: ${onFace} anchors and ${out.filter(L => L.onFace).length} lines on the headwall's drawn face`);
console.log(`route: ${R.length} m, ${R.ascent} m up, ${R.overall}; ${R.sections.length} sections, ${R.pitches.length} pitches, ${R.anchors.length} anchors, ${out.length} lines; ${(JSON.stringify(pack).length / 1e6).toFixed(2)} MB; ${((performance.now() - t0) / 1000).toFixed(1)} s`);
await closeGpu();
