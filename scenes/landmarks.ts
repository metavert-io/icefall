// The route's landmarks, measured on the baked mountain (terrain.json landmarks). A helper module (no graph).
// Each is found from what the massif and its glacier turned out to be, not copied from the plan: the summit is the top of
// the peak, the icefall runs from its lowest serac to its highest, the bergschrund point is where its line comes nearest the
// summit's fall line, the headwall's top is where the slope above it eases, the hut stands on the west lateral moraine's
// crest below the glacier's tongue.
import { ROUTE_PLAN, ICEFALL_LANE } from './plan.ts';
import { CRESTS } from './deeptime.ts';
// the far end of the summit's north-west ridge (deep time's crest from the summit)
const RIDGE_END = [CRESTS[1][1][0], CRESTS[1][1][1]];

export function findLandmarks({ heightAt, surfaceAt, iceAt, glacier, velocityAt }: any) {
  const P = (x: number, z: number) => [+x.toFixed(1), +heightAt(x, z).toFixed(1), +z.toFixed(1)];
  const slope = (x: number, z: number, e = 4) => Math.atan(Math.hypot(heightAt(x + e, z) - heightAt(x - e, z), heightAt(x, z + e) - heightAt(x, z - e)) / (2 * e)) * 180 / Math.PI;
  // the summit: the highest ground within 600 m of where it was planned
  let sx = ROUTE_PLAN.summit[0], sz = ROUTE_PLAN.summit[1], best = -Infinity;
  for (let x = sx - 600; x <= sx + 600; x += 4) for (let z = sz - 600; z <= sz + 600; z += 4) { const h = heightAt(x, z); if (h > best) { best = h; sx = x; sz = z; } }
  // the bergschrund: its point nearest the summit's fall line toward the basin
  const bsPts = [glacier.bergschrund, ...(glacier.others ?? [])].filter(Boolean).flatMap((l: any) => l.points);
  let bs = ROUTE_PLAN.bergschrund, bd = Infinity;
  // (the highest point of any bergschrund within 260 m of the summit's meridian, south of the basin: the foot of the north face)
  // (a point of a bergschrund line at the foot of the north face: its own slope gentle, the slope 40 m above it (south)
  // steep; of those, the nearest the summit's meridian)
  for (const p of bsPts) {
    if (Math.abs(p[0] - sx) > 300 || p[2] > sz - 400 || p[2] < sz - 1100 || p[1] < 2950 || p[1] > 3350) continue;
    if (slope(p[0], p[2], 8) > 36 || slope(p[0], p[2] + 40, 8) < 42) continue;
    const d = Math.abs(p[0] - sx); if (d < bd) { bd = d; bs = [p[0], p[2]]; }
  }
  if (bd === Infinity) for (const p of bsPts) { if (Math.abs(p[0] - sx) > 260 || p[2] > sz - 350 || p[2] < sz - 1400) continue; const d = -p[1]; if (d < bd) { bd = d; bs = [p[0], p[2]]; } }
  // the summit ridge: the arete that runs down north-west from the summit (deep time's crest), found on the ground as the
  // highest point across it; the route reaches it at the top of the headwall (the crest point nearest the bergschrund) and
  // follows it up: the shoulder and the ridge between there and the summit
  const crestAt = (t: number) => {
    const cx = sx + (RIDGE_END[0] - sx) * t, cz = sz + (RIDGE_END[1] - sz) * t, ux = -(RIDGE_END[1] - sz), uz = RIDGE_END[0] - sx, ul = Math.hypot(ux, uz);
    let bx = cx, bz = cz, bh = -Infinity;
    for (let o = -90; o <= 90; o += 3) { const x = cx + ux / ul * o, z = cz + uz / ul * o, h = heightAt(x, z); if (h > bh) { bh = h; bx = x; bz = z; } }
    return [bx, bz];
  };
  let hwT = 0.5, hd = Infinity;
  for (let t = 0.2; t <= 0.85; t += 0.01) { const p = crestAt(t), d = Math.hypot(p[0] - bs[0], p[1] - bs[1]); if (d < hd) { hd = d; hwT = t; } }
  const hw = crestAt(hwT), shoulderP = crestAt(hwT * 0.62);
  // (the ridge: the first crest point above the shoulder, by 30 m, going on toward the summit: never in a notch below it)
  let ridgeP = crestAt(hwT * 0.25); const shH = heightAt(shoulderP[0], shoulderP[1]);
  for (let t = hwT * 0.55; t > 0.02; t -= 0.01) { const p = crestAt(t); if (heightAt(p[0], p[1]) >= shH + 30) { ridgeP = p; break; } }
  const lerp = (a: number[], b: number[], t: number) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const shoulder = shoulderP, ridge = ridgeP;
  // the glacier's flowline from below the bergschrund down to its tongue (along the surface velocity)
  // (start where the ice is thick, a little below the bergschrund: the deepest ice within 150 m of it, downhill)
  let fx = bs[0], fz = bs[1], deep = -1;
  for (let dz = -300; dz <= 300; dz += 8) for (let dx2 = -300; dx2 <= 300; dx2 += 8) { const x = bs[0] + dx2, z = bs[1] + dz, h = iceAt(x, z) - Math.hypot(dx2, dz) * 0.08; if (heightAt(x, z) < heightAt(bs[0], bs[1]) - 30 && h > deep) { deep = h; fx = x; fz = z; } }
  const line: number[][] = [];
  for (let k = 0; k < 2000; k++) {
    if (iceAt(fx, fz) < 1 && line.length > 30) break;
    line.push([fx, fz]);
    const [u, w] = velocityAt(fx, fz), sp = Math.hypot(u, w); if (sp < 0.05) break;
    fx += u / sp * 6; fz += w / sp * 6;
  }
  if (!line.length) line.push([fx, fz]);
  const at = (t: number) => line[Math.max(0, Math.min(line.length - 1, Math.round(t * (line.length - 1))))];
  // the icefall: the longest run along the flowline where the surface is steeper than 17 deg
  // (the slope over 25 m either way; runs scored by their length less their distance from the planned icefall)
  let runA = -1, runB = -1, a0 = -1, bestScore = -Infinity;
  const planZ = (ROUTE_PLAN.icefallFoot[1] + ROUTE_PLAN.icefallTop[1]) / 2;
  line.forEach((p, i) => {
    const st = slope(p[0], p[1], 25) > 15;
    if (st && a0 < 0) a0 = i;
    if ((!st || i === line.length - 1) && a0 >= 0) { const len = (i - a0) * 6, mid = line[Math.round((a0 + i) / 2)][1], score = len - 0.5 * Math.abs(mid - planZ); if (score > bestScore) { bestScore = score; runA = a0; runB = i; } a0 = -1; }
  });
  const icefallTop = runA >= 0 ? line[runA] : at(0.25), icefallFoot = runB >= 0 ? line[runB] : at(0.35);
  const footI = runB >= 0 ? runB : Math.round(0.35 * (line.length - 1)), tongue = line[line.length - 1] ?? ROUTE_PLAN.hut;
  const crevasseField = line[Math.round(footI + (line.length - 1 - footI) * 0.3)] ?? ROUTE_PLAN.crevasseField;
  const basin = line[Math.max(0, Math.round((runA >= 0 ? runA : footI) * 0.45))] ?? ROUTE_PLAN.basin;
  // the west lateral moraine's crest across from a point of the flowline: west from it, off the ice, the highest moraine
  const westCrest = (p: number[]) => {
    // (the first crest: stop where the ground falls 3 m below it, or 20 m past the end of the moraine, not up the valley's side)
    let x = p[0], off = false, crest: number | null = null, ch = -Infinity, offMoraine = 0;
    for (let k = 0; k < 300; k++) {
      x -= 4; const onIce = iceAt(x, p[1]) > 0.5, code = surfaceAt(x, p[1]);
      if (!onIce) off = true;
      if (off && code === 2) { offMoraine = 0; const h = heightAt(x, p[1]); if (h > ch) { ch = h; crest = x; } }
      else if (crest !== null) offMoraine++;
      if (off && crest !== null && (heightAt(x, p[1]) < ch - 3 || offMoraine > 5)) break;
    }
    return crest === null ? null : [crest, p[1]];
  };
  const moraineTop = westCrest(line[Math.round(footI + (line.length - 1 - footI) * 0.6)] ?? tongue) ?? ROUTE_PLAN.moraineTop;
  let hut = null; for (const back of [0.92, 0.85, 0.97, 0.78]) { hut = westCrest(line[Math.round(footI + (line.length - 1 - footI) * back)] ?? tongue); if (hut) break; }
  hut ??= [tongue[0] - 250, tongue[1] - 100];
  // (the crevasse field's and the icefall's points moved onto the route's lane, the way kept clear through them)
  const onLane = (p: number[]) => { let best = p, bd2 = Infinity; const Q = ICEFALL_LANE.points; for (let j = 0; j + 1 < Q.length; j++) { const [ax, az] = Q[j], [bx, bz] = Q[j + 1], ex = bx - ax, ez = bz - az, t = Math.max(0, Math.min(1, ((p[0] - ax) * ex + (p[1] - az) * ez) / (ex * ex + ez * ez))), q = [ax + ex * t, az + ez * t], d = Math.hypot(p[0] - q[0], p[1] - q[1]); if (d < bd2) { bd2 = d; best = q; } } return best; };
  const cf = onLane(crevasseField), iFoot = onLane(icefallFoot), iTop = onLane(icefallTop);
  return {
    summit: P(sx, sz), hut: P(hut[0], hut[1]), moraineTop: P(moraineTop[0], moraineTop[1]), crevasseField: P(cf[0], cf[1]),
    icefallFoot: P(iFoot[0], iFoot[1]), icefallTop: P(iTop[0], iTop[1]), basin: P(basin[0], basin[1]), bergschrund: P(bs[0], bs[1]),
    headwallTop: P(hw[0], hw[1]), shoulder: P(shoulder[0], shoulder[1]), ridge: P(ridge[0], ridge[1]), tongue: P(tongue[0], tongue[1]),
    flowline: line.filter((_, i) => i % 10 === 0).map(p => P(p[0], p[1])),
  };
}

// the rock faces' boxes, from the landmarks: the headwall (from below the bergschrund to above its top, 340 m wide round
// the route's line) and the icefall's walls (the steep rock either side of the riegel); no rock relief on the ice (mask)
export function faceBoxesFor(L: any) {
  const bs = L.bergschrund, hw = L.headwallTop, ft = L.icefallFoot, tp = L.icefallTop;
  // (thick and thin beds, folded a little, offset across two sets of small faults oriented as the core's big ones)
  const strata = { dip: 22, dipDir: 100, spacing: 7, ledge: 1.6, open: 0.5, roofs: 0.3, vary: 0.75, packet: 6 };
  const faults = [{ strike: 125, dip: 78, spacing: 60, throw: 5, width: 1.6, depth: 2.2, open: 0.6 }, { strike: 30, dip: 72, spacing: 85, throw: 4, width: 1.2, depth: 1.8, open: 0.5 }];
  const joints = [{ strike: 10, dip: 84, spacing: 13, width: 0.9, depth: 2.4, open: 0.55 }, { strike: 95, dip: 78, spacing: 21, width: 1.4, depth: 2.8, open: 0.4 }];
  const r = (v: number) => Math.round(v);
  // (a box's cell is made larger if it would hold more than 5.5e7 cells: the rockface op takes 6e7 at most)
  const fit = (spec: any) => { const [[a, b, c], [d, e, f]] = spec.box, vol = (d - a) * (e - b) * (f - c); return { ...spec, dx: Math.max(spec.dx, +Math.cbrt(vol / 5.5e7).toFixed(2)) }; };
  const boxes: any = {
    headwall: { box: [[r(Math.min(bs[0], hw[0]) - 110), r(bs[1] - 40), r(Math.min(bs[2], hw[2]) - 30)], [r(Math.max(bs[0], hw[0]) + 110), r(hw[1] + 30), r(Math.max(bs[2], hw[2]) + 40)]], dx: 1.1, strata, joints, faults, steep: [33, 50], sink: 3, margin: 24, smooth: 1, mask: 'ice', maskAbove: 1, seed: 3 },
    icefall_walls: { box: [[r(ft[0] - 420), r(ft[1] - 60), r(Math.min(ft[2], tp[2]) - 100)], [r(ft[0] + 420), r(tp[1] + 200), r(Math.max(ft[2], tp[2]) + 100)]], dx: 2, strata: { ...strata, spacing: 9 }, joints, faults, steep: [36, 52], sink: 3, margin: 30, smooth: 1, mask: 'ice', maskAbove: 1, seed: 7 },
  };
  return Object.fromEntries(Object.entries(boxes).map(([k, v]) => [k, fit(v)]));
}

// the route's signed-distance volumes (m.sdfAt): round the line from the bergschrund up the headwall, and round
// the summit ridge, at 0.75 m; `face` names the rock face mesh in each (if any)
export function sdfBoxesFor(L: any) {
  const box = (a: number[], b: number[], padH: number, padY: number) => [[Math.round(Math.min(a[0], b[0]) - padH), Math.round(Math.min(a[1], b[1]) - padY), Math.round(Math.min(a[2], b[2]) - padH)], [Math.round(Math.max(a[0], b[0]) + padH), Math.round(Math.max(a[1], b[1]) + padY), Math.round(Math.max(a[2], b[2]) + padH)]];
  const fit = (b: any) => { const [[a, c, e], [d, f, h]] = b.box; return { ...b, dx: Math.max(b.dx, +Math.cbrt((d - a) * (f - c) * (h - e) / 2.8e7).toFixed(2)) }; };
  return {
    headwall: fit({ box: box(L.bergschrund, L.headwallTop, 60, 40), dx: 0.75, face: 'headwall' }),
    ridge: fit({ box: box(L.shoulder, L.summit, 50, 30), dx: 0.75, face: null }),
  };
}
