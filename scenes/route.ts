// The climb from the Varra Hut to the summit of the Skaldhorn, planned over the mountain's ground with Daedala's `route`
// op (hiking on the moraine, the glacier round its crevasses, the icefall's lane between its seracs, the bergschrund on a
// plug, the headwall's pitches on the drawn face, the shoulder, the ridge below its cornice, the summit), its anchors by
// rule, and the fixed lines hung with the `rope` op. The waypoints are the mountain's landmarks (read from the pack: they move
// when the massif is regrown).
//
// The ground at 2 m, from the mountain's own data rather than its coarser grids:
//   - crevasses: every crevasse's trace at its own width (a band at least a cell thick, so none slips between cells); those
//     0.9 m wide or less are stepped across (bridge 0.5), the rest walked round or crossed on a snowbridge (from the snow bake, 0.85);
//   - the bergschrund: every line of it (the cirque's and the others), crossable only on its plugs (bridge 0.9);
//   - seracs: each block's footprint (its own size and turn), not the glacier grid's 16 m smear;
//   - the headwall: the drawn face's height (where the mountain's signed distance crosses zero, above the sunk ground), its
//     ledges and cracks from the face mesh's own attributes (the route's ledge and weakness);
//   - the cornice: the snow layer's when its pack is in; until then the summit ridge's lee (east, the wind's way) from 3 m windward of
//     the crest to 15 m beyond it;
//   - snow depth: firn deep, bare ice and rock none (the snow layer's snowpack when it is baked).
//   buildRoute(g, { dx }) -> { ground, line, anchors, lines, ropes }
import { readFileSync, existsSync, statSync } from 'node:fs';
import { graph } from 'daedala';
import { mountainField, mountain, DATA } from './mountainfield.ts';

const M = await mountain();
// the landmarks the line goes through, in order (those the pack has)
export const WAYPOINTS = ['hut', 'moraineTop', 'crevasseField', 'icefallFoot', 'icefallTop', 'basin', 'bergschrund', 'headwallTop', 'shoulder', 'ridge', 'summit'];
const SNOW = new URL('../web/public/data/snow/', import.meta.url).pathname;
const stamp = (dir: string, files: string[]) => files.map(f => (existsSync(dir + f) ? Math.round(statSync(dir + f).mtimeMs) : 0)).join(',');

export function routeBox(pad = 360, dx = 2) {
  const L = M?.landmarks ?? {}, pts = WAYPOINTS.map(k => L[k]).filter(Boolean);
  if (pts.length < 2) throw new Error('route: the mountain pack has no landmarks (run npm run bake -- mountain)');
  const snap = (v: number, up: boolean) => (up ? Math.ceil(v / (dx * 4)) : Math.floor(v / (dx * 4))) * dx * 4;
  const xs = pts.map(p => p[0]), zs = pts.map(p => p[2]);
  return [[snap(Math.min(...xs) - pad, false), snap(Math.min(...zs) - pad / 2, false)], [snap(Math.max(...xs) + pad, true), snap(Math.max(...zs) + pad / 2, true)]];
}

// the bergschrund's lines (the cirque's and the others) and its plugs
const schrundLines = () => (M?.glacier ? [M.glacier.bergschrund, ...(M.glacier.others ?? [])].filter((l: any) => l?.points?.length) : []);
const plugs = () => (M?.glacier?.bergschrund?.plugs ?? []);

// the waypoints, moved where a climber would take them: the bergschrund's to the nearest plug of the line beside it
export function waypoints() {
  const L = M.landmarks, pts = WAYPOINTS.filter(k => L[k]).map(k => ({ k, p: [L[k][0], L[k][2]] }));
  const b = pts.find(w => w.k === 'bergschrund'), P = plugs();
  if (b && P.length) {
    const near = P.map((q: any) => ({ q, d: Math.hypot(q.at[0] - b.p[0], q.at[2] - b.p[1]) })).sort((a: any, c: any) => a.d - c.d)[0];
    if (near && near.d < 150) b.p = [near.q.at[0], near.q.at[2]];
  }
  // the summit: the crest carries the cornice; a climber stops on its windward side, below the fracture line (6 m against
  // the nearest cornice station's lee, or north of the crest until the snow layer's cornices are in)
  // (the ridge's and shoulder's landmarks on the crest too)
  for (const top of pts.filter(w => w.k === 'summit' || w.k === 'ridge' || w.k === 'shoulder')) {
    const st = corniceStations().map((c: any) => ({ c, d: Math.hypot(c.at[0] - top.p[0], c.at[2] - top.p[1]) })).sort((a: any, b: any) => a.d - b.d)[0];
    const lee = st && st.d < 40 ? st.c.lee : [0, 1], back = st && st.d < 40 ? 6 + st.c.overhang * 0.7 : 8;
    top.p = [top.p[0] - lee[0] * back, top.p[1] - lee[1] * back];
  }
  // the feature snowbridge, when it is in: a waypoint at its middle, between the two landmarks it adds least to the way
  // between, so the line crosses there (its wands and the climb's pause follow from the bridge itself)
  if (FEATURE_BRIDGE) {
    const d = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    let best = 1, extra = Infinity;
    for (let k = 1; k < pts.length; k++) { const x = d(pts[k - 1].p, FEATURE_BRIDGE) + d(FEATURE_BRIDGE, pts[k].p) - d(pts[k - 1].p, pts[k].p); if (x < extra) { extra = x; best = k; } }
    pts.splice(best, 0, { k: 'featureBridge', p: FEATURE_BRIDGE.slice() });
  }
  return pts.map(w => w.p);
}

// The snow's snowbridges (data/snow/bridges.*): the mesh's points, which of them span a gap and which are holes
function snowBridges(): any {
  try {
    if (!existsSync(SNOW + 'bridges.json')) return null;
    const j = JSON.parse(readFileSync(SNOW + 'bridges.json', 'utf8')), bin = readFileSync(SNOW + 'bridges.bin'), L = j.layers;
    const arr = (spec: any, T: any) => new T(bin.buffer, bin.byteOffset + spec.offset, spec.count);
    return { P: arr(L.position, Float32Array), span: arr(L.span, Uint8Array), hole: arr(L.hole, Uint8Array) };
  } catch { return null; }
}

// The snow's cornice crests (data/snow/cornice.json): stations { at, lee: [x, z], overhang, thickness } along each crest
function corniceStations(): any[] {
  try {
    if (!existsSync(SNOW + 'cornice.json')) return [];
    const j = JSON.parse(readFileSync(SNOW + 'cornice.json', 'utf8')), det = j.cornice ?? j.detail?.cornice ?? {};
    return (det.crests ?? []).flatMap((c: any) => c.stations ?? []);
  } catch { return []; }
}

// ---- the guided climb's moments (daedala's climbKeys: bridge, views, panorama)
// The feature snowbridge to stop on, mid-crossing, to look along its crevasse and down into it: [x, z] of its middle when
// the feature crevasse is in; until then the longest snowbridge the line crosses.
// (the feature crevasse's bridge, the landmark `snowbridge`, so it follows every rebake)
export const FEATURE_BRIDGE: number[] | null = M?.landmarks?.snowbridge ? [M.landmarks.snowbridge[0], M.landmarks.snowbridge[2]] : null;
// The cornice to frame on the approach: [x, z] near the station to frame; until then the largest overhang by the route's
// last ridge, between the shoulder and the summit.
// (the main crest's biggest cornice near the top, 7.8 m out over the south-east, 87 m west of the summit)
export const FEATURE_CORNICE: number[] | null = [154, 1497];

const COMPASS = ['north', 'north-north-east', 'north-east', 'east-north-east', 'east', 'east-south-east', 'south-east', 'south-south-east', 'south', 'south-south-west', 'south-west', 'west-south-west', 'west', 'west-north-west', 'north-west', 'north-north-west'];
// (bearings clockwise from north; north is -z)
const bearing = (from: number[], x: number, z: number) => ((Math.atan2(x - from[0], -(z - from[2])) * 180 / Math.PI) + 360) % 360;
const compass = (deg: number) => COMPASS[Math.round(deg / 22.5) % 16];
const fmt = (v: number) => Math.round(v).toLocaleString('en');

export function climbMoments() {
  const L = M?.landmarks ?? {}, names = M?.json?.names ?? {}, top = L.summit;
  if (!top) return {};
  const e = [top[0], top[1] + 1.65, top[2]], out: any = {};
  // the snowbridge
  out.bridge = { ...(FEATURE_BRIDGE ? { at: FEATURE_BRIDGE } : {}), pace: 0.9, look: 2.4, down: 38 };
  // the cornice on the approach: in profile from below on its windward side, looking along the crest
  const C = corniceStations(), sh = L.shoulder ?? L.ridge;
  const segD = (p: number[], a: number[], b: number[]) => { const dx = b[0] - a[0], dz = b[2] - a[2], t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[2] - a[2]) * dz) / (dx * dx + dz * dz || 1))); return Math.hypot(p[0] - a[0] - dx * t, p[2] - a[2] - dz * t); };
  const cand = FEATURE_CORNICE ? C.filter((c: any) => Math.hypot(c.at[0] - FEATURE_CORNICE[0], c.at[2] - FEATURE_CORNICE[1]) < 25) : sh ? C.filter((c: any) => segD(c.at, sh, top) < 60 && Math.hypot(c.at[0] - top[0], c.at[2] - top[2]) > 40) : [];
  const st = cand.sort((a: any, b: any) => b.overhang - a.overhang)[0];
  if (st) {
    const lee = st.lee, ovh = st.overhang, thk = st.thickness ?? ovh, side = compass((Math.atan2(lee[0], -lee[1]) * 180 / Math.PI + 360) % 360);
    out.views = [{
      look: [st.at[0] + lee[0] * ovh * 0.45, st.at[1] - thk * 0.3, st.at[2] + lee[1] * ovh * 0.45], along: [-lee[1], lee[0]], away: lee, dist: [18, 80], hold: 7,
      title: 'Cornice', caption: `${ovh.toFixed(1)} m of snow out over the ${side} side: the line keeps below it, on the windward side`,
      rows: [['Overhang', `${ovh.toFixed(1)} m over the ${side} side`], ['Thickness', `${thk.toFixed(1)} m at the crest`], ['Fracture line', `about ${(ovh * 1.7).toFixed(1)} m back from the lip`], ['The line', 'on the windward side, below the fracture line']],
      note: 'Snow carried over the crest by the wind and built out over the lee in layers. A cornice breaks well back from its edge, so the line keeps below it on the side the wind comes from.',
    }];
  }
  // the top: what the turn comes round to, named as it does
  const marks: any[] = [];
  const mk = (p: number[], title: string, text: string) => marks.push({ at: p, title, text, b: bearing(e, p[0], p[2]) });
  if (L.basin) mk(L.basin, names.glacier ?? 'The glacier', `${fmt(e[1] - L.basin[1])} m below: the way you came up, through the icefall`);
  if (L.hut) mk(L.hut, names.hut ?? 'The hut', `${fmt(e[1] - L.hut[1])} m below and ${(Math.hypot(L.hut[0] - e[0], L.hut[2] - e[2]) / 1000).toFixed(1)} km off: where the climb began`);
  if (sh) mk(sh, 'The route', 'the summit ridge you came along, the shoulder, the top of the headwall below');
  // the ridges: the snow layer's corniced crests leaving the top (stations 120-600 m off, by bearing), not the route's own
  const bins = new Map<number, any>();
  for (const c of C) {
    const d = Math.hypot(c.at[0] - e[0], c.at[2] - e[2]); if (d < 120 || d > 600) continue;
    const b = Math.round(bearing(e, c.at[0], c.at[2]) / 20) * 20 % 360, v = bins.get(b) ?? { n: 0, at: c.at, lee: [0, 0] };
    v.n++; v.lee[0] += c.lee[0]; v.lee[1] += c.lee[1]; bins.set(b, v);
  }
  const ridges = [...bins.entries()].filter(([b, v]) => v.n > 20 && !(sh && Math.abs(((b - bearing(e, sh[0], sh[2]) + 540) % 360) - 180) < 35)).sort((a, b) => b[1].n - a[1].n);
  const kept: number[] = [];
  for (const [b, v] of ridges) { if (kept.some(k => Math.abs(((b - k + 540) % 360) - 180) < 50)) continue; kept.push(b); mk(v.at, `The ${compass(b)} ridge`, `corniced over its ${compass((Math.atan2(v.lee[0], -v.lee[1]) * 180 / Math.PI + 360) % 360)} side`); }
  // the far ranges: the highest point beyond 5 km in each third of the turn
  const far: any[] = [];
  if (M?.heightAt) for (let s0 = 0; s0 < 360; s0 += 120) {
    let best = { h: -1, d: 0, a: 0 };
    for (let a = s0; a < s0 + 120; a += 2) for (let d = 5000; d <= 15500; d += 125) { const r = a * Math.PI / 180, h = M.heightAt(e[0] + Math.sin(r) * d, e[2] - Math.cos(r) * d); if (h > best.h) best = { h, d, a }; }
    if (best.h > 0) far.push(best);
  }
  for (const f of far) { const r = f.a * Math.PI / 180; if (marks.some(m => Math.abs(((m.b - f.a + 540) % 360) - 180) < 15)) continue; mk([e[0] + Math.sin(r) * f.d, f.h, e[2] - Math.cos(r) * f.d], 'The far ranges', `to the ${compass(f.a)}: ${fmt(f.h)} m, ${(f.d / 1000).toFixed(0)} km off`); }
  const hi = far.sort((a, b) => b.h - a.h)[0];
  const rows = [];
  if (L.basin) rows.push([`${compass(bearing(e, L.basin[0], L.basin[2]))[0].toUpperCase() + compass(bearing(e, L.basin[0], L.basin[2])).slice(1)}, below`, `${names.glacier ?? 'the glacier'}: the way you came up`]);
  if (sh) rows.push([compass(bearing(e, sh[0], sh[2]))[0].toUpperCase() + compass(bearing(e, sh[0], sh[2])).slice(1), 'the route: the summit ridge, the shoulder, the headwall']);
  if (kept.length) rows.push(['Ridges', `${kept.map(compass).join(' and ')}, corniced`]);
  if (hi) rows.push(['Far ranges', `all round; the highest ${fmt(hi.h)} m, ${(hi.d / 1000).toFixed(0)} km to the ${compass(hi.a)}`]);
  // (the turn stood at the highest safe point: on the top's windward side, 0.8 m short of the cornice's fracture line (0.7
  // overhangs back from the crest), on the cornice's windward snow where it reaches that far; the route itself ends further
  // back, below the top. The cornice on the top still hides part of the view over its lee: named as the turn comes to it)
  const cs = C.map((c: any) => ({ c, d: Math.hypot(c.at[0] - top[0], c.at[2] - top[2]) })).sort((a: any, b: any) => a.d - b.d)[0];
  const back = cs && cs.d < 40 ? cs.c.overhang * 0.7 + 0.8 : 0, lee = cs && cs.d < 40 ? cs.c.lee : [0, 0], stand = [top[0] - lee[0] * back, top[2] - lee[1] * back];
  const floor = Math.max(M.heightAt(stand[0], stand[1]), corniceSurfaceAt(stand[0], stand[1]) ?? -Infinity);
  if (cs && cs.d < 40) {
    const lb = (Math.atan2(lee[0], -lee[1]) * 180 / Math.PI + 360) % 360;
    marks.push({ at: cs.c.at, title: 'The summit cornice', text: `${cs.c.overhang.toFixed(1)} m out over the ${compass(lb)} face: you stand back from its fracture line`, b: bearing(e, cs.c.at[0], cs.c.at[2]) });
  }
  out.panorama = { seconds: 28, down: 14, out: 3, at: stand, floor, marks: marks.map(({ b, ...m }) => m), card: { title: `${names.peak ?? 'The summit'}, ${fmt(top[1])} m`, rows, note: 'A slow turn round the top: each is named as it comes into view.' } };
  return out;
}

// The snow's cornice mesh's points (data/snow/cornice.bin), read once: the snow surface where a cornice's windward ramp lies
let corniceMesh: Float32Array | null | undefined;
function corniceSurfaceAt(x: number, z: number, r = 0.8): number | null {
  if (corniceMesh === undefined) {
    try {
      const j = JSON.parse(readFileSync(SNOW + 'cornice.json', 'utf8')), bin = readFileSync(SNOW + 'cornice.bin'), L = j.layers.position;
      corniceMesh = new Float32Array(bin.buffer, bin.byteOffset + L.offset, L.count);
    } catch { corniceMesh = null; }
  }
  if (!corniceMesh) return null;
  let top = -Infinity; for (let i = 0; i < corniceMesh.length; i += 3) if (Math.abs(corniceMesh[i] - x) < r && Math.abs(corniceMesh[i + 2] - z) < r && Math.hypot(corniceMesh[i] - x, corniceMesh[i + 2] - z) < r) top = Math.max(top, corniceMesh[i + 1]);
  return Number.isFinite(top) ? top : null;
}

// the faces' ledge and crack per vertex, read once
let facesCache: any = null;
function faces() {
  if (facesCache !== null) return facesCache;
  const j = DATA + 'faces.json';
  if (!existsSync(j)) return (facesCache = false);
  const head = JSON.parse(readFileSync(j, 'utf8')), bin = readFileSync(DATA + 'faces.bin');
  const f32 = (s: any) => new Float32Array(bin.buffer, bin.byteOffset + s.offset, s.count);
  return (facesCache = { P: f32(head.position), ledge: f32(head.ledge), crack: f32(head.crack), boxes: head.boxes });
}

export function buildRoute(g: any, { dx = 2 } = {}) {
  return g.once('route', () => {
    const box = routeBox(360, dx);
    const field = mountainField(g, { name: 'routefield', box, dx });
    const ground = g.fieldwrangle('routeground', field, {
      reads: ['surface', 'ice'], writes: ['height', 'glacier', 'icefall', 'rsurface', 'blocked', 'snowDepth', 'crevasse', 'bridge', 'schrund', 'serac', 'ledge', 'weakness', 'cornice', 'face'],
      params: { version: 14, packs: stamp(DATA, ['terrain.bin', 'glacier.bin', 'faces.bin', 'sdf.bin']), snow: stamp(SNOW, ['cornice.bin', 'bridges.bin']) },
      code: ({ n, nx, nz, dx: cell, x, z, height, surface, glacier, icefall, ice, rsurface, blocked, snowDepth, crevasse, bridge, schrund, serac, ledge, weakness, cornice, face }: any) => {
        const x0 = x[0], z0 = z[0], idx = (X: number, Z: number) => { const i = Math.round((X - x0) / cell), k = Math.round((Z - z0) / cell); return i < 0 || k < 0 || i >= nx || k >= nz ? -1 : k * nx + i; };
        // surfaces (the mountain's codes to the route's), water blocked, snow by surface
        const map = [0, 5, 5, 4, 2, 5, 5, 5];
        // (the glacier: the Skald Glacier's ice, firn and debris below its bergschrund; the snowfields on the face and the
        // summit above it are not the glacier, though there is ice under them)
        const zSchrund = (M.landmarks.bergschrund?.[2] ?? Infinity) + 20, zFoot = (M.landmarks.icefallFoot?.[2] ?? Infinity) - 15, zTop = (M.landmarks.icefallTop?.[2] ?? -Infinity) + 15;
        for (let i = 0; i < n; i++) {
          const s = Math.round(surface[i]); rsurface[i] = map[s] ?? 5; blocked[i] = s === 7 ? 1 : 0; snowDepth[i] = s === 4 ? 3 : 0; crevasse[i] = 0; schrund[i] = 0; serac[i] = 0; bridge[i] = 0;
          glacier[i] = ice[i] > 0.5 && (s === 3 || s === 4 || s === 5) && z[i] < zSchrund ? 1 : 0;
          // the icefall: the glacier between the mountain's icefallFoot and icefallTop
          icefall[i] = glacier[i] && z[i] > zFoot && z[i] < zTop ? 1 : 0;
        }
        // a band along a polyline: every cell within r(t) of it gets fn(cell, t)
        const band = (pts: number[][], radius: (k: number) => number, fn: (c: number, k: number) => void) => {
          for (let k = 0; k + 1 < pts.length; k++) {
            const a = pts[k], b = pts[k + 1], r = Math.max(radius(k), radius(k + 1)), L = Math.hypot(b[0] - a[0], b[2] - a[2]) || 1e-6;
            const i0 = Math.floor((Math.min(a[0], b[0]) - r - x0) / cell), i1 = Math.ceil((Math.max(a[0], b[0]) + r - x0) / cell), k0 = Math.floor((Math.min(a[2], b[2]) - r - z0) / cell), k1 = Math.ceil((Math.max(a[2], b[2]) + r - z0) / cell);
            for (let kk = Math.max(0, k0); kk <= Math.min(nz - 1, k1); kk++) for (let ii = Math.max(0, i0); ii <= Math.min(nx - 1, i1); ii++) {
              const px = x0 + ii * cell, pz = z0 + kk * cell, t0 = ((px - a[0]) * (b[0] - a[0]) + (pz - a[2]) * (b[2] - a[2])) / (L * L);
              // (a gap ends where its trace does: no round cap past its first and last points)
              if ((k === 0 && t0 < 0) || (k === pts.length - 2 && t0 > 1)) continue;
              const t = Math.min(1, Math.max(0, t0));
              const d = Math.hypot(px - a[0] - (b[0] - a[0]) * t, pz - a[2] - (b[2] - a[2]) * t), rr = radius(k) * (1 - t) + radius(k + 1) * t;
              if (d <= rr) fn(kk * nx + ii, k + t);
            }
          }
        };
        // (a gap is at least one and a half cells thick, so no step of the planner, straight or a knight move, slips across it)
        const bandR = (w: number) => Math.max(w / 2 + 0.3, cell * 0.75);
        const G = M.glacier;
        if (G) {
          for (const c of G.crevasses ?? []) {
            // (the width along the trace, between its points)
            const w = (k: number) => { if (!Array.isArray(c.width)) return c.width ?? 1; const a = Math.min(c.width.length - 1, Math.floor(k)), b = Math.min(c.width.length - 1, a + 1), f = k - Math.floor(k); return c.width[a] * (1 - f) + c.width[b] * f; };
            band(c.points, k => bandR(w(k)), (q, t) => { crevasse[q] = 1; if (w(t) <= 0.9) bridge[q] = Math.max(bridge[q], 0.5); });
          }
          for (const l of schrundLines()) {
            const w = (k: number) => { if (!Array.isArray(l.width)) return l.width ?? 2; const a = Math.min(l.width.length - 1, Math.floor(k)), b = Math.min(l.width.length - 1, a + 1), f = k - Math.floor(k); return l.width[a] * (1 - f) + l.width[b] * f; };
            band(l.points, k => bandR(w(k)), q => { crevasse[q] = 1; schrund[q] = 1; bridge[q] = 0; });
          }
          // plugs: 10 m of the gap filled
          for (const p of plugs()) { const r = 5; for (let kk = -r; kk <= r; kk += cell / 2) for (let ii = -r; ii <= r; ii += cell / 2) { const q = idx(p.at[0] + ii, p.at[2] + kk); if (q >= 0 && schrund[q]) bridge[q] = 0.9; } }
          // seracs: each footprint (its size, turned), half a metre round
          for (const s of G.seracs ?? []) {
            const [a, b] = s.size, cy = Math.cos(s.yaw), sy = Math.sin(s.yaw);
            for (let u = -a / 2 - 0.5; u <= a / 2 + 0.5; u += cell / 2) for (let v = -b / 2 - 0.5; v <= b / 2 + 0.5; v += cell / 2) { const q = idx(s.at[0] + u * cy - v * sy, s.at[2] + u * sy + v * cy); if (q >= 0) serac[q] = 1; }
          }
        }
        // The snow's snowbridges, when its pack is in: the bridge mesh's points over the gap (span), without the holes; a crevasse
        // cell one covers is crossable (a bridge's middle sags and is thinner, but the snow bake lays them lip to lip)
        const SB = snowBridges();
        if (SB) for (let v = 0; v < SB.span.length; v++) {
          if (!SB.span[v] || SB.hole[v]) continue;
          const q = idx(SB.P[v * 3], SB.P[v * 3 + 2]); if (q >= 0 && crevasse[q] && !schrund[q]) bridge[q] = Math.max(bridge[q], 0.85);
        }
        // the headwall: the drawn face (the mountain's signed distance crosses zero above the sunk ground), its ledges and cracks
        const vols = (M.volumes ?? []).filter((v: any) => v.name === 'headwall');
        for (let i = 0; i < n; i++) {
          face[i] = 0; ledge[i] = 0; weakness[i] = 0;
          if (!vols.some((v: any) => x[i] > v.box[0][0] + 1 && x[i] < v.box[1][0] - 1 && z[i] > v.box[0][2] + 1 && z[i] < v.box[1][2] - 1)) continue;
          // march down from well above the ground to where the distance turns negative (sphere tracing, then a bisection)
          let y = height[i] + 14, d = M.sdfAt(x[i], y, z[i]), guard = 0;
          while (d > 0.02 && guard++ < 200 && y > height[i] - 8) { y -= Math.max(d * 0.9, 0.05); d = M.sdfAt(x[i], y, z[i]); }
          if (d <= 0.02 && Math.abs(y - height[i]) > 0.05) { height[i] = y; face[i] = 1; }
        }
        const F = faces();
        if (F) for (let v = 0; v < F.ledge.length; v++) {
          const q = idx(F.P[v * 3], F.P[v * 3 + 2]); if (q < 0) continue;
          ledge[q] = Math.max(ledge[q], F.ledge[v]); weakness[q] = Math.max(weakness[q], F.crack[v], F.ledge[v] * 0.6);
        }
        // the cornice: the snow layer's (its crest stations: from the lip back past the fracture line, 1.7 overhangs from the edge, as
        // The snow's corniceAt has it, and 3 m more on the windward side for a margin); until its pack is in, the summit ridge's
        // crest found across the ridge's own line, the lee its south side (as the snow layer's cornices lie), 3 m windward to 12 m lee
        for (let i = 0; i < n; i++) cornice[i] = 0;
        const C = corniceStations();
        if (C.length) {
          for (const st of C) {
            const [lx, lz] = st.lee, from = st.overhang * (1 - 1.7) - 3, to = st.overhang + 1;
            for (let a = from; a <= to; a += cell / 2) for (let b = -2.5; b <= 2.5; b += cell / 2) { const q = idx(st.at[0] + lx * a - lz * b, st.at[2] + lz * a + lx * b); if (q >= 0) cornice[q] = 1; }
          }
        } else {
          const L = M.landmarks, ridge = ['shoulder', 'ridge', 'summit'].map(k => L[k]).filter(Boolean);
          for (let r = 0; r + 1 < ridge.length; r++) {
            const a = ridge[r], b = ridge[r + 1], len = Math.hypot(b[0] - a[0], b[2] - a[2]), tx = (b[0] - a[0]) / len, tz = (b[2] - a[2]) / len;
            // across the ridge, its south side positive
            let px = -tz, pz = tx; if (pz < 0) { px = -px; pz = -pz; }
            for (let t = 0; t <= len; t += cell) {
              const cx = a[0] + tx * t, cz = a[2] + tz * t;
              let best = -Infinity, off = 0;
              for (let o = -40; o <= 40; o += cell) { const q = idx(cx + px * o, cz + pz * o); if (q >= 0 && height[q] > best) { best = height[q]; off = o; } }
              const qa = idx(cx + px * (off - 20), cz + pz * (off - 20)), qb = idx(cx + px * (off + 20), cz + pz * (off + 20));
              if (qa < 0 || qb < 0 || best - height[qa] < 5 || best - height[qb] < 5) continue;
              for (let o = off - 3; o <= off + 12; o += cell / 2) for (let w = -cell; w <= cell; w += cell / 2) { const q = idx(cx + px * o + tx * w, cz + pz * o + tz * w); if (q >= 0) cornice[q] = 1; }
            }
          }
        }
      },
    });
    const pts = waypoints();
    // (descentCost: down-climbing steep ground costs up to 4 times as much: the line keeps below the north-west arete's hump
    // (3,818 m, not over its 3,823+) and takes the col before the summit at its gentlest, about 62 deg down for 20 m; the
    // traverse round it to the east crosses 50 to 66 deg rock and is no better (6 gave the same line))
    const opts = { start: pts[0], via: pts.slice(1, -1), summit: pts[pts.length - 1], layers: { surface: 'rsurface' }, margin: 300, climbSeconds: 300, climb: climbMoments(), descentCost: 3 };
    const line = g.route('route_line', ground, { ...opts, output: 'route' });
    const anchors = g.route('route_anchors', ground, { ...opts, output: 'anchors' });
    const lines = g.route('route_lines', ground, { ...opts, output: 'lines' });
    // the fixed lines settled in still air (the page starts from here and lets the weather move them)
    const ropes = g.rope('route_ropes', [lines, ground], { seconds: 6, damping: 1.5, segment: 0.5 });
    g.assert('route_checks', line, {
      expect: ['detail.route.report.maxPitch <= 55', 'detail.route.report.unprotectedMoves == 0', 'detail.route.report.rockEdgesUnprotected == 0', 'detail.route.report.onOpenCrevasse == 0', 'detail.route.report.onSerac == 0', 'detail.route.report.inCornice == 0'],
      values: ['detail.route.length', 'detail.route.ascent', 'detail.route.overall', 'detail.route.report.maxPitch', 'detail.route.report.pitches'],
    });
    g.assert('ropes_within_limits', ropes, { expect: 'detail.rope.peakTension < detail.rope.limit', values: ['detail.rope.peakTension', 'detail.rope.lines'] });
    return { ground, line, anchors, lines, ropes };
  });
}

export default graph('route', (g: any) => { buildRoute(g); });
