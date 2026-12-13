// Close-up shots: the places along the climb worth a close look, worked out from the packs (route.json's samples, the
// landmarks, the feature crevasse in glacier.json when it is there), so they follow every rebake. One page load; JPEGs at
// 1600 x 900 with the interface hidden.
// usage: node tools/lookshots.mjs <outDir> [names, comma list | all] [query]   (dev server on 127.0.0.1:PORT, default 5173)
//   names: pitch, pitchup, pitchside, gully, snow, sastrugi, firn, ice, far-n, far-e, far-s, far-w, bridge, bridgeside,
//   cornice, corniceside
import { chromium } from 'playwright';
import { mkdirSync, readFileSync, existsSync } from 'node:fs';

const [out, list = 'all', query = ''] = process.argv.slice(2);
const ROOT = new URL('..', import.meta.url).pathname, D = ROOT + 'web/public/data/';
mkdirSync(out, { recursive: true });
const R = JSON.parse(readFileSync(D + 'route/route.json', 'utf8')), T = JSON.parse(readFileSync(D + 'mountain/terrain.json', 'utf8'));
const G = existsSync(D + 'mountain/glacier.json') ? JSON.parse(readFileSync(D + 'mountain/glacier.json', 'utf8')) : null;
const L = T.landmarks, S = R.samples;
const at = s => S.reduce((b, q) => (Math.abs(q[3] - s) < Math.abs(b[3] - s) ? q : b));
const add = (a, b, k = 1) => a.map((v, i) => v + b[i] * k), sub = (a, b) => a.map((v, i) => v - b[i]);
const norm = a => { const l = Math.hypot(...a) || 1; return a.map(v => v / l); };
const sec = (kind, name) => R.sections.find(s => s.kind === kind && (!name || s.name === name));
const V = {};
// on a rock pitch, half way up the headwall's pitches: a metre and a half out from the face, eye height, looking up the line
{
  const P = sec('pitch', 'Rock pitches'), s = P.s0 + (P.s1 - P.s0) * 0.45, p = at(s).slice(0, 3), n = norm([at(s)[4], 0, at(s)[6]]), q = at(s + 22).slice(0, 3);
  V.pitch = { eye: add(add(p, n, 1.6), [0, 1.3, 0]), look: q };
  V.pitchup = { eye: add(add(p, n, 2.2), [0, 0.6, 0]), look: add(at(s + 45).slice(0, 3), [0, 8, 0]) };
  const side = [-n[2], 0, n[0]];
  V.pitchside = { eye: add(add(p, n, 2.4), [0, 1.4, 0]), look: add(add(p, side, 25), [0, 4, 0]) };
  // close on the rock beside the line, a metre and a half off it, looking across it (the grain, the cracks, the ice)
  V.rockclose = { eye: add(add(p, n, 1.4), [0, 1.6, 0]), look: add(add(add(p, side, 4), n, -0.6), [0, 2.2, 0]) };
  // the gully: from the foot of the pitches, out from the face, looking up the face at the corners and gullies above
  const f = at(P.s0 + 30).slice(0, 3), fn = norm([at(P.s0 + 30)[4], 0, at(P.s0 + 30)[6]]);
  V.gully = { eye: add(add(f, fn, 14), [0, 3, 0]), look: add(add(at(P.s0 + 160).slice(0, 3), side, 30), [0, 10, 0]) };
}
// snow close up: on the last snow slope below the summit, looking at the snow a few metres ahead (sastrugi, crust, glints)
{
  const P = R.sections.filter(s => s.kind === 'snow').at(-1), s = P.s0 + 60, p = at(s).slice(0, 3), q = at(s + 12).slice(0, 3);
  V.snow = { eye: p, look: q, ground: [1.65, -1.2] };
  const r = at(s + 30).slice(0, 3), side = norm([-(r[2] - p[2]), 0, r[0] - p[0]]);
  V.sastrugi = { eye: p, look: add(add(p, side, 14), sub(r, p), 0.3), ground: [1.65, -0.6] };
}
// the firn line on the upper glacier (summer): from above the route where the ice turns to firn, looking up the basin
{
  const P = R.sections.filter(s => s.kind === 'glacier')[1], s = P.s0 + (P.s1 - P.s0) * 0.25, p = at(s).slice(0, 3), q = at(Math.min(P.s1, s + 400)).slice(0, 3);
  V.firn = { eye: add(p, [-25, 40, -30]), look: q };
  const g = R.sections.filter(s => s.kind === 'glacier')[0], gs = g.s0 + (g.s1 - g.s0) * 0.4, gp = at(gs).slice(0, 3);
  V.ice = { eye: gp, look: at(gs + 60).slice(0, 3), ground: [1.7, -3] };
  V.tongue = { eye: add(L.tongue, [-200, 140, -260]), look: add(L.crevasseField, [0, 0, 0]) };
  // close up on the summer firn of the upper glacier (suncups, dust) and on the bare ice low down (dirt, moraines)
  const fs = P.s0 + (P.s1 - P.s0) * 0.8, fp = at(fs).slice(0, 3);
  V.firnclose = { eye: fp, look: at(fs + 14).slice(0, 3), ground: [1.65, -1.0] };
  V.snowline = { eye: add(at(P.s0 + 150).slice(0, 3), [30, 60, -60]), look: at(P.s0 + 330).slice(0, 3) };
}
// the far ranges from the summit, the four ways
{
  // (over the top, a few metres above its corniced crest, as one stands on it: the mass of the cornice is all round it)
  const top = add(L.summit, [0, 7, 0]);
  for (const [k, d] of [['far-n', [0, -1]], ['far-e', [1, 0]], ['far-s', [0, 1]], ['far-w', [-1, 0]]]) V[k] = { eye: top, look: add(top, [d[0] * 4000, -260, d[1] * 4000]) };
}
// the feature crevasse and its bridge (glacier.json 'feature', when baked): from the bridge's near end, and from its middle
// looking along the crevasse to the side
if (G?.feature) {
  const F = G.feature, a = F.bridge.from, b = F.bridge.to, mid = add(a, sub(b, a), 0.5), d = norm(sub(b, a)), along = norm([F.along[0], 0, F.along[1]]);
  V.bridge = { eye: add(a, d, -4), look: b, ground: [1.65, -0.6] };
  V.bridgeside = { eye: mid, look: add(mid, along, 22), ground: [1.65, -5] };
  V.bridgeside2 = { eye: mid, look: add(mid, along, -22), ground: [1.65, -5] };
  V.bridgeair = { eye: add(add(mid, d, -40), [0, 22, 0]), look: mid };
}
// the cornices from the approach: from the route below the summit, toward the summit's main crest in profile, and along the
// north-west arete
{
  const P = R.sections.filter(s => s.kind === 'ridge').at(-1), p = at(P.s0).slice(0, 3);
  V.cornice = { eye: p, look: add(L.summit, [60, -15, 60]), ground: [1.65] };
  const q = at(P.s1 + 40).slice(0, 3);
  V.corniceside = { eye: q, look: add(L.summit, [500, -90, 260]), ground: [1.65] };
  V.corniceair = { eye: add(L.summit, [-60, 30, -160]), look: add(L.summit, [-200, -60, -60]) };
  // the summit's main crest in profile, from east of the top looking back west along it (its cornice overhangs the south)
  V.corniceprofile = { eye: add(L.summit, [170, -8, 95]), look: add(L.summit, [-20, -12, 15]) };
  // the final snow slope below the top, looking up at the crest (the cornice's back, its fracture line, its edge on the sky)
  const fin = R.sections.filter(s => s.kind === 'snow').at(-1), fq = at(fin.s0 + (fin.s1 - fin.s0) * 0.55).slice(0, 3);
  V.cornicefinal = { eye: fq, look: add(L.summit, [20, 0, 25]), ground: [1.65] };
}
const names = list === 'all' ? Object.keys(V) : list.split(',');
const b = await chromium.launch({ headless: true, args: ['--enable-unsafe-webgpu', '--enable-gpu', '--use-angle=metal', '--ignore-gpu-blocklist'] });
const p = await b.newPage({ viewport: { width: 1600, height: 900 } });
p.on('pageerror', e => console.log('[pageerror]', String(e).slice(0, 300)));
p.on('console', m => { if (m.type() === 'error') console.log('[error]', m.text().slice(0, 300)); });
await p.goto(`http://127.0.0.1:${process.env.PORT ?? 5173}/?shot&go=explore&${query}`);
await p.waitForFunction(() => window.__demo?.ready || window.__demo?.error, null, { timeout: 300000 });
await p.waitForTimeout(+(process.env.FIRST ?? 6000));
for (const n of names) {
  const v = V[n]; if (!v) { console.log('no view', n); continue; }
  // (a view on the ground: its eye and look stand on the ground as drawn, snow included)
  const pose = await p.evaluate(v => {
    const app = window.__demo.app, m = app.mountain, W = app.weather;
    const g = (x, z) => Math.max(m.drawnHeightAt(x, z), W?.snowSurfaceAt ? W.snowSurfaceAt(x, z) : -1e9);
    let eye = v.eye.slice(), look = v.look.slice();
    if (v.ground) { eye[1] = g(eye[0], eye[2]) + v.ground[0]; if (v.ground.length > 1) look[1] = g(look[0], look[2]) + v.ground[1]; }
    app.tours.stop?.(); app.fly.pose(eye, look); return { eye, look };
  }, v);
  Object.assign(v, pose);
  await p.waitForTimeout(+(process.env.SETTLE ?? 4500));
  await p.screenshot({ path: `${out}/${n}.jpg`, type: 'jpeg', quality: 86 });
  console.log(`${out}/${n}.jpg`, JSON.stringify(v.eye.map(x => +x.toFixed(1))), '->', JSON.stringify(v.look.map(x => +x.toFixed(1))));
}
await b.close();
