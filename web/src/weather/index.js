// The weather on the mountain, live. The wind over the massif (daedala/solvers/wind: mass-consistent flow with lee
// eddies, solved on the GPU when the wind turns), the snowpack over the core (daedala/solvers/snowpack: snowfall by exposure,
// shedding past repose, settling, drift with scour and lee loading, at 8 m), the snow's look on every surface of the mountain
// (app.hooks.surface, daedala/nodes/snow), falling snow, blowing snow and spindrift, the summit's banner cloud, the fog,
// and the presets, sliders and time-lapse. Other layers read it as app.weather.
//
//   const w = await createWeather(app)   (in the layer's prepare: before the mountain's materials, so its hooks are in them)
//   w.mount()                             (in mount: meshes and the panel)   w.frame(dt)   w.onTime()
//   w.state, w.set({ preset | windSpeed | windToward | snowfall | temperature | timelapse... }), w.on('change', fn)
//   w.windAt(x, y, z, t, out?) -> [u, v, w]   w.windNode(p)   w.snowDepthAt(x, z)   w.snowSurfaceAt(x, z)
//   w.snowLoadAt(x, y, z)   w.rimeFlux(x, y, z)   w.corniceAt(x, z)   w.snowfall (mm/h)
import * as THREE from 'three/webgpu';
import { float, vec2, vec3, texture, smoothstep, normalize, clamp, max, mix, uniform, storage, hash, int, select, mx_noise_float } from 'three/tsl';
import { createWind } from 'daedala/solvers/wind';
import { createSnowpack } from 'daedala/solvers/snowpack';
import { snowShading, rimeShading, createSnowfall, createDrift, createPuffs, hashf } from 'daedala/nodes/snow';
import { PRESETS, PREVAILING, SEASONS } from './presets.js';
import { loadCornices, createCornices } from '../snow/cornices.js';
import { loadBridges, bridgeMesh } from '../snow/bridges.js';

const REF_Y = 3000, LAPSE = 6.5;

export async function createWeather(app, o = {}) {
  const { renderer } = app, m = app.mountain, q = app.params;
  const core = m.core;
  // ---- the state
  const preset0 = PRESETS[q.get('weather')] ? q.get('weather') : (o.preset ?? 'clear');
  const season0 = SEASONS[q.get('season')] ? q.get('season') : (o.season ?? 'summer');
  const state = { preset: preset0, ...PRESETS[preset0], season: season0, windToward: PREVAILING, timelapse: false, speed: 2, timeOfDay: app.time.hours, simHours: 0 };
  // the air at 3,000 m: the season's, and the preset's difference from it
  const seasonTemp = () => SEASONS[state.season].base + (PRESETS[state.preset]?.dT ?? 0);
  state.temperature = seasonTemp(); state.snowline = SEASONS[state.season].snowline;
  for (const k of ['windSpeed', 'windToward', 'snowfall', 'temperature']) if (q.has(k)) state[k] = +q.get(k);
  const listeners = [];
  const emit = () => { for (const fn of listeners) fn(state); };

  // ---- the wind over the core: 64 m columns, 32 m layers, to 1,200 m above the summit
  const H = m.layers.height, half = (core.nx - 1) * core.dx / 2, cx = core.origin[0] + half, cz = core.origin[1] + half;
  let hmin = Infinity, hmax = -Infinity; for (let i = 0; i < H.length; i += 7) { if (H[i] < hmin) hmin = H[i]; if (H[i] > hmax) hmax = H[i]; }
  const WDX = 64, WDY = 32, WN = Math.ceil(2 * half / WDX / 8) * 8, WOX = cx - WN * WDX / 2, WOZ = cz - WN * WDX / 2;
  const wBottom = hmin - WDY, WNY = Math.ceil((hmax + 1200 - wBottom) / WDY / 8) * 8;
  const wGround = new Float32Array(WN * WN);
  for (let k = 0; k < WN; k++) for (let i = 0; i < WN; i++) {
    let s = 0; for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) s += m.heightAt(WOX + (i + (a + 0.5) / 3) * WDX, WOZ + (k + (b + 0.5) / 3) * WDX);
    wGround[k * WN + i] = s / 9;
  }
  const wind = createWind(renderer, {
    nx: WN, ny: WNY, nz: WN, dx: WDX, dy: WDY, origin: [WOX, wBottom, WOZ], ground: wGround, stability: 1.6, speed: state.windSpeed,
    profile: { z0: 0.003, depth: 150 }, separate: 24, descent: 10, reverse: 0.3, reach: 1500, cycles: 14, gust: { intensity: state.gust, scale: 140 },
  });
  let solvedToward = null, solving = false;
  async function solveWind() {
    if (solving) return; solving = true;
    const toward = state.windToward;
    wind.solve({ toward });
    wind.setSnapshot(await wind.readback());
    solvedToward = toward; solving = false;
    pack?.prepare(); crestsFor(toward);
    if (solvedToward !== state.windToward) solveWind();
  }

  // ---- the snowpack over the core at 8 m
  const SDX = 8, SN = Math.round(2 * half / SDX / 2) * 2, SOX = cx - SN * SDX / 2, SOZ = cz - SN * SDX / 2;
  const sGround = new Float32Array(SN * SN);
  for (let k = 0; k < SN; k++) for (let i = 0; i < SN; i++) sGround[k * SN + i] = m.heightAt(SOX + (i + 0.5) * SDX, SOZ + (k + 0.5) * SDX);
  // per cell, what decides where old snow lasts: north-facing (shade) or south-facing (sun), a hollow or a rib (the ground
  // against its mean 24 m round), the slope
  const cellAspect = new Float32Array(SN * SN), cellHollow = new Float32Array(SN * SN), cellSlope = new Float32Array(SN * SN);
  {
    const G = (i, k) => sGround[Math.min(SN - 1, Math.max(0, k)) * SN + Math.min(SN - 1, Math.max(0, i))];
    for (let k = 0; k < SN; k++) for (let i = 0; i < SN; i++) {
      const c = k * SN + i, gx = (G(i + 1, k) - G(i - 1, k)) / (2 * SDX), gz = (G(i, k + 1) - G(i, k - 1)) / (2 * SDX), gl = Math.hypot(gx, gz);
      cellSlope[c] = Math.atan(gl) * 180 / Math.PI;
      // the slope faces downhill, along -grad: its z part toward -z is north (shade), toward +z south (sun)
      cellAspect[c] = gl > 1e-3 ? (gz / gl) * Math.min(1, gl / 0.3) : 0;   // + north-facing, - south-facing (x east, z south)
      const ring = (G(i + 3, k) + G(i - 3, k) + G(i, k + 3) + G(i, k - 3)) / 4;
      cellHollow[c] = Math.max(-1, Math.min(1, (ring - G(i, k)) / 6));   // + in a hollow, - on a rib
    }
  }
  // (the line's aspect and hollows taken over about 40 m, not cell by cell, with long gentle lobes, so the summer
  // snowline on the glacier is one clean line with tongues down the hollows rather than blotches)
  const lineAspect = new Float32Array(SN * SN), lineHollow = new Float32Array(SN * SN);
  {
    const blur = (src, dst, r) => {
      const tmp = new Float32Array(SN * SN);
      for (let k = 0; k < SN; k++) { let acc = 0; for (let i = -r; i <= r; i++) acc += src[k * SN + Math.min(SN - 1, Math.max(0, i))]; for (let i = 0; i < SN; i++) { tmp[k * SN + i] = acc / (2 * r + 1); acc += src[k * SN + Math.min(SN - 1, i + r + 1)] - src[k * SN + Math.max(0, i - r)]; } }
      for (let i = 0; i < SN; i++) { let acc = 0; for (let k = -r; k <= r; k++) acc += tmp[Math.min(SN - 1, Math.max(0, k)) * SN + i]; for (let k = 0; k < SN; k++) { dst[k * SN + i] = acc / (2 * r + 1); acc += tmp[Math.min(SN - 1, k + r + 1) * SN + i] - tmp[Math.max(0, k - r) * SN + i]; } }
    };
    blur(cellAspect, lineAspect, 3); blur(cellHollow, lineHollow, 3);
    for (let pass = 0; pass < 2; pass++) { blur(lineAspect, lineAspect, 2); blur(lineHollow, lineHollow, 2); }
  }
  const lobe = (x, z) => 26 * Math.sin(x / 97 + 1.3 * Math.sin(z / 143)) + 18 * Math.sin(z / 61 + 0.8 * Math.sin(x / 83));
  // the season's snow: old snow (firn) above a snowline that sits lower in the shade and in hollows and higher on sunny ribs,
  // none on slopes too steep to hold it; new snow on the heights above the season's fresh line
  function seasonSnow(name) {
    const S = SEASONS[name], swe = new Float32Array(SN * SN), rho = new Float32Array(SN * SN), age = new Float32Array(SN * SN), crust = new Float32Array(SN * SN);
    for (let c = 0; c < SN * SN; c++) {
      const x = SOX + (c % SN + 0.5) * SDX, z = SOZ + (Math.floor(c / SN) + 0.5) * SDX;
      const y = sGround[c], line = S.snowline - 280 * lineAspect[c] - 160 * lineHollow[c] + lobe(x, z);
      const hold = Math.min(1, Math.max(0, (52 - cellSlope[c]) / 17));
      // (a firm edge: the old snow is half a metre of water within 40 m above its line, and all of it 200 m above)
      const rise = (y - line + 8) / 200, old = S.oldSnow * Math.min(1, Math.max(0, rise > 0 ? Math.max(rise, Math.min(0.4, rise * 5)) : 0)) * hold;
      const fr = S.fresh[1] * Math.min(1, Math.max(0, (y - S.fresh[0]) / 200)) * Math.min(1, Math.max(0, (58 - cellSlope[c]) / 15));
      swe[c] = old + fr;
      const sw = Math.max(swe[c], 1e-6);
      rho[c] = old > 0 || fr > 0 ? (old * 480 + fr * 140) / sw : 300;
      age[c] = (old * 200 + fr * 1) / sw * 86400;
      crust[c] = old > fr ? 0.45 : 0.05;
    }
    return { swe, rho, age, crust };
  }
  const snow0 = seasonSnow(state.season);
  const pack = createSnowpack(renderer, {
    nx: SN, nz: SN, dx: SDX, origin: [SOX, SOZ], ground: sGround, wind, swe: snow0.swe, density: snow0.rho, age: snow0.age, crust: snow0.crust,
    sun: SEASONS[state.season].sun,
    temperature: state.temperature, refY: REF_Y, lapse: LAPSE, fallSpeed: 1, rays: 6, traceSteps: 40, probe: 10, fetch: 60, settle: 16,
    plaster: 0.04, subgrid: 0.6, subgridScale: WDX,
    slideRate: 0.3,
  });
  const PU = pack.U;
  const applyPack = () => {
    if (typeof ledgeFloor !== 'undefined') ledgeFloor.value = state.season === 'winter' ? 0.35 : 0;
    PU.snowfall.value = state.snowfall / 1000 / 3600; PU.temperature.value = state.temperature; PU.windSpeed.value = state.windSpeed;
    wind.U.speed.value = state.windSpeed; wind.U.gust.value = state.gust;
  };

  // spin-up at load: a day and a half of the prevailing wind on the season's snow with a little snowfall, so the snow has
  // its drifts, scoured ridges and lee loading before anyone looks (about a second on the GPU)
  async function spinUp(hours = 36) {
    const keep = { ...state };
    // (winter: a little snowfall in the cold; the other seasons: the season's own air, wind only: drifts, and melt where warm)
    const winter = state.season === 'winter';
    Object.assign(state, { windToward: PREVAILING, windSpeed: 14, snowfall: winter ? 0.8 : 0, temperature: winter ? -10 : SEASONS[state.season].base, gust: 0.25 });
    applyPack(); PU.gustOn.value = 0;
    await solveWind();
    const dt = 600, steps = Math.round(hours * 3600 / dt);
    for (let s = 0; s < steps; s++) { pack.step(dt); if (s % 40 === 39) await renderer.backend.device?.queue?.onSubmittedWorkDone?.(); }
    Object.assign(state, keep); PU.gustOn.value = 1; applyPack();
    if (state.windToward !== PREVAILING) await solveWind();
    await refreshDepth();
  }
  let depth = null;
  async function refreshDepth() { depth = await pack.readDepth(); }

  // ---- crests (for spindrift plumes): local highs along the wind with a steep lee, on the snowpack's grid
  const crestBuf = new Float32Array(4096 * 4); let crestCount = 0;
  const crestU = uniform(0);
  function crestsFor(toward) {
    const a = toward * Math.PI / 180, ux = Math.cos(a), uz = Math.sin(a), at = (x, z) => m.heightAt(x, z), list = [];
    for (let k = 2; k < SN - 2; k += 2) for (let i = 2; i < SN - 2; i += 2) {
      const x = SOX + (i + 0.5) * SDX, z = SOZ + (k + 0.5) * SDX, h0 = sGround[k * SN + i];
      if (h0 < 2900) continue;
      if (at(x - ux * 8, z - uz * 8) > h0 || at(x + ux * 8, z + uz * 8) > h0) continue;
      if (h0 - at(x + ux * 30, z + uz * 30) < 30 * 0.8) continue;
      list.push([x, h0, z]);
    }
    list.sort((p, r) => r[1] - p[1]);
    crestCount = Math.min(4096, list.length);
    for (let c = 0; c < crestCount; c++) crestBuf.set([...list[c], 0], c * 4);
    if (crestNodes) { crestNodes.array.set(crestBuf); crestNodes.needsUpdate = true; }
    crestU.value = crestCount;
  }
  let crestNodes = null;

  // ---- the snow on the mountain's surfaces: the height hook lifts the drawn ground by the snow's depth, the surface hook
  // shades it (cover from the depth, the normal of the snow's own surface, crust and slab from the snowpack)
  app.hooks.height ??= [];
  // (the snow's surface is smooth at the cells' scale: depths drawn through a box filter of 1.5 cells, four bilinear taps,
  // so neighbouring cells' differences make no steps)
  const SE = SDX * 0.75;
  const depthS = xz => pack.depthAt(xz.add(vec2(SE, SE))).add(pack.depthAt(xz.add(vec2(SE, -SE)))).add(pack.depthAt(xz.add(vec2(-SE, SE)))).add(pack.depthAt(xz.add(vec2(-SE, -SE)))).mul(0.25);
  // where a cornice stands, it is the crest's snow: the snowpack's own depth is not drawn under and round it (a mask at 2 m
  // over the cornices' sections, filled when they load)
  const CM = { n: 768, dx: 2, ox: 0, oz: 0 }, cmData = new Uint8Array(CM.n * CM.n);
  const cmTex = new THREE.DataTexture(cmData, CM.n, CM.n, THREE.RedFormat, THREE.UnsignedByteType);
  cmTex.magFilter = cmTex.minFilter = THREE.LinearFilter; cmTex.needsUpdate = true;
  const cmOrigin = uniform(new THREE.Vector2(0, 0));
  const corniceMaskNode = xz => texture(cmTex, xz.sub(cmOrigin).div(CM.n * CM.dx)).level(0).x;
  function fillCorniceMask(stations) {
    if (!stations?.length) return;
    let cx = 0, cz = 0; for (const st of stations) { cx += st.at[0]; cz += st.at[2]; } cx /= stations.length; cz /= stations.length;
    CM.ox = cx - CM.n * CM.dx / 2; CM.oz = cz - CM.n * CM.dx / 2; cmOrigin.value.set(CM.ox, CM.oz);
    for (const st of stations) {
      const tx = -st.lee[1], tz = st.lee[0];
      for (let u = -3; u <= st.overhang + 14; u += 1) for (let w = -2.5; w <= 2.5; w += 1) {
        const x = st.at[0] + st.lee[0] * u + tx * w, z = st.at[2] + st.lee[1] * u + tz * w;
        const i = Math.floor((x - CM.ox) / CM.dx), k = Math.floor((z - CM.oz) / CM.dx);
        if (i >= 0 && k >= 0 && i < CM.n && k < CM.n) cmData[k * CM.n + i] = 255;
      }
    }
    cmTex.needsUpdate = true;
  }
  // and none on rock steeper than repose: the ground's slope over 8 m (the snowpack's own bed), from 46 deg the drawn snow thins
  // to nothing at 53 (the solver sheds there, but the smoothing above would carry ledge and foot snow onto the face)
  const STEEP = [Math.tan(46 * Math.PI / 180), Math.tan(53 * Math.PI / 180)];
  // (ledges on the faces keep some snow in winter however little the snowpack has round them; in the other seasons only
  // where it has)
  const ledgeFloor = uniform(state.season === 'winter' ? 0.35 : 0);
  // (the slope on the mountain's own 4 m grid, as a texture of how much snow it lets stand: 1 below 46 deg, 0 from 53)
  const KN = core.nx, KD = core.dx, KO = core.origin, keep = new Uint8Array(KN * KN);
  {
    const Hc = m.layers.height, Hk = (i, k) => Hc[Math.min(KN - 1, Math.max(0, k)) * KN + Math.min(KN - 1, Math.max(0, i))];
    for (let k = 0; k < KN; k++) for (let i = 0; i < KN; i++) {
      const g = Math.hypot((Hk(i + 1, k) - Hk(i - 1, k)) / (2 * KD), (Hk(i, k + 1) - Hk(i, k - 1)) / (2 * KD));
      const t = Math.min(1, Math.max(0, (g - STEEP[0]) / (STEEP[1] - STEEP[0])));
      keep[k * KN + i] = Math.round(255 * (1 - t * t * (3 - 2 * t)));
    }
  }
  const keepTex = new THREE.DataTexture(keep, KN, KN, THREE.RedFormat, THREE.UnsignedByteType);
  keepTex.magFilter = keepTex.minFilter = THREE.LinearFilter; keepTex.needsUpdate = true;
  // (the grid's samples sit at its origin + i dx: texel centres)
  const steepNode = xz => texture(keepTex, xz.sub(vec2(KO[0], KO[1])).div(KD).add(0.5).div(KN)).level(0).x;
  const keepAt = (x, z) => {
    const fx = Math.min(KN - 1, Math.max(0, (x - KO[0]) / KD)), fz = Math.min(KN - 1, Math.max(0, (z - KO[1]) / KD));
    const i = Math.min(Math.floor(fx), KN - 2), k = Math.min(Math.floor(fz), KN - 2), u = fx - i, v = fz - k, c = k * KN + i;
    return ((keep[c] * (1 - u) + keep[c + 1] * u) * (1 - v) + (keep[c + KN] * (1 - u) + keep[c + KN + 1] * u) * v) / 255;
  };
  const drawnDepth = xz => depthS(xz).mul(float(1).sub(corniceMaskNode(xz))).mul(steepNode(xz));
  app.hooks.height.push(xz => drawnDepth(xz));
  const windDir = uniform(new THREE.Vector2(1, 0));
  const glintOn = uniform(1);
  // (suncups in the old snow: summer's, a few left in autumn, none in winter or spring)
  const CUPS = { summer: 1, autumn: 0.45, winter: 0, spring: 0.15 };
  const cupsU = uniform(CUPS[state.season] ?? 0), freshU = uniform(SEASONS[state.season].fresh[0]);
  // rime on exposed rock (m): the weather's own, plus what the time-lapse grows (rimeFlux)
  const rimeU = uniform(0); let rimeAcc = 0;
  const RIME_BASE = { clear: 0.004, light: 0.012, heavy: 0.02, windy: 0.035, blizzard: 0.06 };
  // the snow on every surface of the mountain. terrain: the snowpack's own depth, crust and slab, its surface's normal. faces,
  // seracs, crevasse walls (meshes the snowpack's 8 m cells cannot follow): snow on what faces up enough to hold it
  // (ledges, serac tops, the lips), as much as the snowpack has round there; everywhere, rime on bare rock facing the wind
  app.hooks.surface.push(ctx => {
    const xz = ctx.xz ?? ctx.position.xz, s = pack.surfaceAt(xz), d = ctx.kind === 'terrain' ? drawnDepth(xz) : s.x;
    const n0 = normalize(ctx.normal);
    let cover, normal = n0, depth = d;
    if (ctx.kind === 'terrain') {
      const e = SDX;
      const dx = depthS(xz.add(vec2(e, 0))).sub(depthS(xz.sub(vec2(e, 0)))).div(2 * e);
      const dz = depthS(xz.add(vec2(0, e))).sub(depthS(xz.sub(vec2(0, e)))).div(2 * e);
      const ny = max(n0.y, 0.05), nS = normalize(vec3(n0.x.div(ny).sub(dx), 1, n0.z.div(ny).sub(dz)));
      // (and bare wherever the drawn surface itself, relief included, is steeper than about 55 deg: rock steps, slabs)
      // (on steep rock the snow lies along the ledges, in streaks that follow the beds across the face rather than in
      // blotches: the slope it holds to wanders with a noise long across the face and short up it, its edge frayed)
      const P = ctx.position, ledgeN = mx_noise_float(vec3(P.x.div(22), P.y.div(2.2), P.z.div(22))), fray = mx_noise_float(vec3(P.x.div(0.9), P.y.div(0.6), P.z.div(0.9))).mul(0.035);
      const lo = float(0.55).add(ledgeN.mul(0.09)).add(fray);
      cover = smoothstep(0.015, 0.2, d).mul(smoothstep(lo, lo.add(0.07), n0.y)); normal = mix(n0, nS, cover);
    } else {
      // how snowy it is round here (the snowpack's depth on the gentler ground about it), held where the surface faces up:
      // ledges from about 35 deg, serac tops, the crevasses' lips (the top half metre of their walls)
      const around = smoothstep(0.05, 0.6, max(d, max(pack.depthAt(xz.add(vec2(SDX, 0))), pack.depthAt(xz.sub(vec2(SDX, 0))))));
      const holds = smoothstep(0.55, 0.8, n0.y).mul(ctx.kind === 'face' && ctx.overhang ? float(1).sub(clamp(ctx.overhang, 0, 1)) : float(1));
      const lip = ctx.kind === 'ice' && ctx.depth ? smoothstep(0.6, 0.1, ctx.depth) : float(0);
      cover = max(holds, lip).mul(max(around, ledgeFloor)); depth = max(d, 0.2);
    }
    // (summer's old snow: suncups and the dust on them, more of it lower down; none in fresh snow, little on the steep)
    const cups = cupsU.mul(smoothstep(0.3, 0.42, s.y)).mul(smoothstep(0.5, 0.8, normal.y)).mul(smoothstep(freshU.add(60), freshU.sub(120), ctx.position.y));
    const dirt = cups.mul(smoothstep(3650, 3000, ctx.position.y)).mul(0.85);
    const r = snowShading({ position: ctx.position, normal, color: ctx.color, roughness: ctx.roughness, cover, depth, crust: s.y, slab: s.z, wind: windDir, glint: glintOn, suncups: cups, dirt });
    // rime on the rock the snow leaves bare, where it faces the wind, up in the cloud (feathers grown into the wind)
    const high = smoothstep(REF_Y - 300, REF_Y + 300, ctx.position.y);
    const rm = rimeShading({ position: ctx.position, normal: r.normal, color: r.color, roughness: r.roughness, rime: rimeU.mul(float(1).sub(cover)).mul(high), wind: vec3(windDir.x, 0, windDir.y) });
    return { color: rm.color, roughness: rm.roughness, normal: rm.normal, ...(ctx.kind === 'terrain' ? { emissive: r.emissive } : {}) };
  });

  // ---- the CPU queries 
  const sIdx = (x, z) => { const i = Math.min(SN - 1, Math.max(0, Math.floor((x - SOX) / SDX))), k = Math.min(SN - 1, Math.max(0, Math.floor((z - SOZ) / SDX))); return k * SN + i; };
  const snowDepthAt = (x, z) => {
    if (!depth) return 0;
    const fx = Math.min(SN - 1, Math.max(0, (x - SOX) / SDX - 0.5)), fz = Math.min(SN - 1, Math.max(0, (z - SOZ) / SDX - 0.5));
    const i = Math.min(Math.floor(fx), SN - 2), k = Math.min(Math.floor(fz), SN - 2), u = fx - i, v = fz - k, c = k * SN + i;
    const raw = (depth[c] * (1 - u) + depth[c + 1] * u) * (1 - v) + (depth[c + SN] * (1 - u) + depth[c + SN + 1] * u) * v;
    // (as drawn: none on rock steeper than repose, none under a cornice)
    return raw * keepAt(x, z) * (1 - corniceMask(x, z));
  };
  // a check (snow respects repose): over the core's cells whose drawn ground is steeper than 55 deg, how deep the
  // drawn snow is: { cells, over: how many carry more than 0.2 m, max }
  const steepSnowCheck = (limit = 0.2) => {
    let cells = 0, over = 0, mx = 0;
    // (on the mountain's 4 m grid, every other sample: its normal is the drawn ground's without the fine relief)
    for (let k = 1; k < KN - 1; k += 2) for (let i = 1; i < KN - 1; i += 2) {
      const x = KO[0] + i * KD, z = KO[1] + k * KD, nrm = m.normalAt(x, z);
      if (nrm[1] > Math.cos(55 * Math.PI / 180)) continue;
      cells++; const d = snowDepthAt(x, z); if (d > limit) over++; if (d > mx) mx = d;
    }
    return { cells, over, max: mx };
  };
  const ground = (x, z) => (m.drawnHeightAt ? m.drawnHeightAt(x, z) : m.heightAt(x, z));
  const api = {
    state, wind, pack, presets: PRESETS,
    on(ev, fn) { if (ev === 'change') listeners.push(fn); },
    windAt: (x, y, z, t = app.time.t, out) => wind.windAt(x, y, z, t, out),
    windNode: p => wind.windNode(p),
    snowDepthAt, steepSnowCheck,
    snowSurfaceAt: (x, z) => ground(x, z) + snowDepthAt(x, z),
    get snowfall() { return state.snowfall; },
    // what settles on a level surface there, kg/m^2/s: the snowfall (exposure about 1 in the open) plus drift laid down
    snowLoadAt(x, y, z) { const v = api.windAt(x, y, z), sp = Math.hypot(v[0], v[2]); return state.snowfall / 3600 * (1 + Math.max(0, sp - 6) * 0.08); },
    // rime on a surface facing the wind: collection efficiency x liquid water content x speed (Makkonen), kg/m^2/s
    rimeFlux(x, y, z) { const v = api.windAt(x, y, z), sp = Math.hypot(v[0], v[1], v[2]), T = state.temperature - (y - REF_Y) * LAPSE / 1000; if (T > 0) return 0; const E = Math.min(1, sp / 12); return E * state.lwc * 1e-3 * sp; },
    corniceAt: (x, z) => corniceMask(x, z),
    set(patch) {
      const p = { ...patch };
      if (p.preset && PRESETS[p.preset]) { Object.assign(state, PRESETS[p.preset], { preset: p.preset }); state.temperature = seasonTemp(); }
      if (p.season && SEASONS[p.season] && p.season !== state.season) { state.season = p.season; state.temperature = seasonTemp(); reseason(); }
      delete p.season;
      delete p.preset; Object.assign(state, p);
      applyPack(); applyLook();
      if (state.windToward !== solvedToward) scheduleWind();
      emit();
    },
  };
  let corniceMask = () => 0;
  // a new season: its snow laid fresh, a short spin-up, its sun for the melt, its day of the year for the light, the far
  // ranges' snowline
  async function reseason() {
    const S = SEASONS[state.season], sn = seasonSnow(state.season);
    state.snowline = S.snowline; cupsU.value = CUPS[state.season] ?? 0; freshU.value = S.fresh[0];
    pack.setSnow(sn.swe, sn.rho, sn.age, sn.crust); PU.sun.value.set(...S.sun);
    if (app.terrain?.U?.snowline) app.terrain.U.snowline.value = S.snowline;
    applyPack();
    await spinUp(12);
    app.setTime?.(app.time.hours, S.day);
    emit();
  }
  api.setCorniceMask = fn => { corniceMask = fn; };
  let windTimer = null;
  const scheduleWind = () => { clearTimeout(windTimer); windTimer = setTimeout(() => solveWind(), 250); };

  // ---- the look of the air: fog from the visibility, the sun dimmed by cloud, falling and blowing snow
  const A = app.atmosphere?.U;
  function applyLook() {
    windDir.value.set(Math.cos(state.windToward * Math.PI / 180), Math.sin(state.windToward * Math.PI / 180));
    if (A) {
      A.visibility.value = state.visibility > 0 ? state.visibility : 1e7;
      A.weatherTop.value = state.visibility > 0 ? hmax + 800 : 1e5;
    }
    app.setTime?.(app.time.hours, app.time.day);
  }
  // after the shell sets the sun (app.setTime): cloud takes most of the direct sun away and greys the fog to the light
  const baseExposure = renderer.toneMappingExposure;
  function onTime() {
    const c = state.cloud ?? 0;
    // (the eye and the camera open up under cloud: about two stops in a whiteout)
    renderer.toneMappingExposure = baseExposure * (1 + 2.2 * c);
    app.sunLight.intensity *= (1 - 0.9 * c);
    app.scene.environmentIntensity = 1 + 0.4 * c;
    glintOn.value = 1 - c;
    // the radiance of white snow in this light (what the scene's whites come to before exposure): the sun on it and the sky
    const white = (app.sunLight.intensity * 0.55 + 2.2 * app.scene.environmentIntensity) / Math.PI;
    if (A) A.weatherColor.value.setRGB(0.8 * white, 0.83 * white, 0.88 * white);
    // overcast: the dome's own clouds, and in snow the weather's fog over the dome too
    const dome = app.sky?.dome;
    if (dome) {
      dome.cloudCoverage.value = Math.min(1, c * 1.1); dome.cloudDensity.value = Math.min(1, c);
      const fog = state.visibility > 0 && state.visibility < 5000;
      if (dome.material.fog !== fog) { dome.material.fog = fog; dome.material.needsUpdate = true; }
    }
    const lit = new THREE.Color(1, 1, 1).multiplyScalar(white * 1.5);
    if (fall) fall.U.light.value.copy(lit);
    if (blow) blow.U.light.value.copy(lit);
    for (const pf of [plumes, banner]) if (pf) {
      pf.U.sun.value.copy(app.sky.sunDir);
      pf.U.sunColor.value.copy(app.sky.sunColor).multiplyScalar(app.sunLight.intensity / Math.PI * 0.8);
      pf.U.sky.value.setRGB(0.55, 0.62, 0.75).multiplyScalar(2.2 * app.scene.environmentIntensity / Math.PI);
    }
  }

  // ---- particles
  let fall = null, blow = null, plumes = null, banner = null;
  // the ground for particles: the snowpack's bed plus its snow (8 m, bilinear)
  const groundNode = xz => pack.surfaceHeightAt(xz);

  let cornices = null;
  const corniceData = await loadCornices().catch(() => null), bridgeData = await loadBridges().catch(() => ({}));
  fillCorniceMask((corniceData?.json?.cornice?.crests ?? []).flatMap(c => c.stations));
  let bridges = [];
  function mount() {
    if (app.terrain?.U?.snowline) app.terrain.U.snowline.value = SEASONS[state.season].snowline;
    if (corniceData) { cornices = createCornices(app, corniceData, { windDir }); app.scene.add(cornices.mesh); api.setCorniceMask(cornices.mask); }
    for (const [k, pk] of Object.entries(bridgeData ?? {})) if (pk) { const b = bridgeMesh(pk, { windDir, depthAt: xz => depthS(xz), name: k === 'near' ? 'snow-bridges' : 'snow-bridges-far', suncups: cupsU, freshLine: freshU }); app.scene.add(b); bridges.push(b); }
    fall = createSnowfall(renderer, { count: 60000, radius: 12, height: 14, size: 0.012, focus: 2.5, windNode: p => wind.windNode(p), groundNode });
    app.scene.add(fall.mesh);
    // blowing snow: where the snowpack has snow moving (its fourth channel, kg/m^2 in transport) near the camera
    blow = createDrift(renderer, {
      count: 36000, radius: 110, windNode: p => wind.windNode(p), groundNode,
      source: xz => { const s = pack.surfaceAt(xz); return vec2(clamp(s.w.div(0.8), 0, 1), float(0.25).add(clamp(s.w.div(3), 0, 1).mul(1.2))); },
    });
    app.scene.add(blow.mesh);
    // spindrift plumes off the crests: puffs born on crest cells, carried over the edge into the lee
    crestNodes = new THREE.StorageBufferAttribute(crestBuf, 4);
    const crestStore = storage(crestNodes, 'vec4', 4096).toReadOnly();
    plumes = createPuffs(renderer, {
      count: 4000, name: 'spindrift', carry: 0.95, opacity: 0.24, grow: 2.8, stretch: 3.0,
      windNode: p => wind.windNode(p),
      emit: (k, t) => {
        const r = hashf(float(k).mul(3.1).add(t.mul(1.7)));
        const c = crestStore.element(int(r.mul(max(crestU, 1)))), sp = wind.windNode(c.xyz.add(vec3(0, 6, 0))).length();
        return { at: c.xyz.add(vec3(hashf(r.mul(7.7)).sub(0.5).mul(16), 2 + 0, hashf(r.mul(9.1)).sub(0.5).mul(16))), size: float(3).add(hashf(r.mul(5.3)).mul(7)), life: float(3).add(hashf(r.mul(2.9)).mul(4)), chance: smoothstep(11, 22, sp).mul(select(crestU.greaterThan(0), float(1), float(0))) };
      },
    });
    app.scene.add(plumes.mesh);
    // the banner cloud: air drawn up in the summit's lee eddy condenses; puffs born there stream away downwind and dissolve
    const L = m.landmarks.summit;
    const summit = vec3(L[0], L[1], L[2]);
    banner = createPuffs(renderer, {
      count: 2000, name: 'banner', carry: 0.75, opacity: 0.06, grow: 2.4, stretch: 3.2,
      // (one steady stream: carried by the wind a little above the summit, the same for every puff, sinking slowly as the
      // lee air does, so the flag stays whole and leans down and away)
      windNode: () => wind.windNode(summit.add(vec3(0, 120, 0))).add(vec3(0, -1.2, 0)),
      emit: (k, t) => {
        const r = hashf(float(k).mul(5.3).add(t.mul(0.91)));
        const lee = vec3(windDir.x, 0, windDir.y), side = vec3(lee.z.negate(), 0, lee.x);
        // born on the lee face just under the summit (where the eddy lifts the air to its condensation level), most at the top
        const down = hashf(r.mul(4.1)), drop = down.mul(down).mul(130);
        const at = summit.add(lee.mul(float(20).add(drop.mul(0.5)).add(hashf(r.mul(3.7)).mul(25)))).add(side.mul(hashf(r.mul(8.3)).sub(0.5).mul(50))).add(vec3(0, drop.negate().add(5), 0));
        const sp = wind.windNode(summit.add(vec3(0, 80, 0))).length();
        return { at, size: float(16).add(hashf(r.mul(6.1)).mul(22)), life: float(50).add(hashf(r.mul(1.9)).mul(40)), chance: smoothstep(10, 18, sp).mul(bannerHumid) };
      },
    });
    app.scene.add(banner.mesh);
    applyLook(); onTime();
  }
  const bannerHumid = uniform(0);

  // ---- each frame: the time-lapse or real time, the particles
  let accum = 0, depthT = 0;
  // (each part's CPU time a frame, smoothed, for tools/snowcost.mjs: api.costs)
  const costs = {}; const timed = (k, fn) => { const t0 = performance.now(); fn(); costs[k] = (costs[k] ?? 0) * 0.95 + (performance.now() - t0) * 0.05; };
  function frame(dt) {
    const work = [];
    wind.setTime(app.time.t);
    const tl = state.timelapse ? state.speed * 3600 : 1;   // simulated seconds per real second
    accum += dt * tl;
    // (budget: at most two snowpack steps a frame, each no longer than 10 minutes; in real time one step every half second)
    const minStep = state.timelapse ? 0 : 0.5;
    if (accum >= minStep && accum > 0) {
      const n = Math.min(2, Math.ceil(accum / 600)), each = Math.min(600, accum / n);
      for (let s = 0; s < n; s++) work.push(...pack.nodes(each));
      state.simHours += (each * n) / 3600; accum = 0;
      // rime grows while supercooled cloud is driven onto the rock (Makkonen), and slowly sublimes in dry air
      const dts = each * n;
      rimeAcc = state.lwc > 0 && state.temperature < 0 ? rimeAcc + Math.min(1, state.windSpeed / 12) * state.lwc * 1e-3 * state.windSpeed * dts / 350 : rimeAcc * Math.exp(-dts / (48 * 3600));
      // the cornices grow while the wind carries snow (a full cornice in about two days of strong wind)
      if (cornices && state.timelapse) cornices.U.growth.value = Math.min(1, cornices.U.growth.value + (each * n) / 3600 / 48 * Math.max(0, Math.min(1, (state.windSpeed - 7) / 10)));
    }
    rimeU.value = Math.min(0.25, (RIME_BASE[state.preset] ?? 0.01) + rimeAcc);
    depthT += dt;
    if (depthT > (state.timelapse ? 2 : 4)) { depthT = 0; timed('readback', () => refreshDepth()); }
    const cam = app.camera.position;
    const sf = Math.min(1, state.snowfall / 3);
    if (fall) { fall.U.rate.value = sf; fall.mesh.visible = sf > 0.001; if (fall.mesh.visible) work.push(...fall.nodes(dt, cam)); }
    if (blow) { blow.U.amount.value = 1; blow.mesh.visible = state.windSpeed > 7; if (blow.mesh.visible) work.push(...blow.nodes(dt, cam)); }
    if (plumes) { plumes.U.amount.value = state.windSpeed > 9 ? 1 : 0; plumes.mesh.visible = state.windSpeed > 9; if (plumes.mesh.visible) work.push(...plumes.nodes(dt)); }
    if (banner) { bannerHumid.value = state.humid ?? 0; banner.mesh.visible = state.windSpeed > 9 && state.humid > 0.3; if (banner.mesh.visible) work.push(...banner.nodes(dt)); }
    // (everything the weather computes this frame in one dispatch call: each call costs CPU of its own)
    if (work.length) timed('compute', () => renderer.compute(work));
  }

  applyPack();
  await spinUp(+(q.get('spinup') ?? 36));
  // (the season's day of the year for the light, unless the page asked for one)
  if (!q.has('day')) app.time.day = SEASONS[state.season].day;
  // (for checks: how many of each pool are alive, and the snowpack's moving snow)
  api.stats = async () => {
    const alive = async (pool, test) => { if (!pool) return null; const a = new Float32Array(await renderer.getArrayBufferAsync(pool.buffers.pos.value)); let n = 0; for (let i = 3; i < a.length; i += 4) if (test(a[i])) n++; return n; };
    const r = await pack.readback(); let mob = 0, mx = 0; for (const v of r.mobile) { mob += v; mx = Math.max(mx, v); }
    return { blow: await alive(blow, w => w < 1), plumes: await alive(plumes, w => w < 1), banner: await alive(banner, w => w < 1), mobileMax: mx * 1000, mobileSum: mob * 1000 * SDX * SDX, crests: crestCount, visible: { blow: blow?.mesh.visible, plumes: plumes?.mesh.visible, banner: banner?.mesh.visible } };
  };
  api.costs = costs;
  Object.assign(api, { mount, frame, onTime, applyLook, refreshDepth, crests: () => crestBuf.subarray(0, crestCount * 4), grid: { snow: { origin: [SOX, SOZ], dx: SDX, n: SN }, wind: { origin: [WOX, wBottom, WOZ], dx: WDX, dy: WDY, dims: [WN, WNY, WN] } }, parts: () => ({ fall, blow, plumes, banner, cornices, bridges }) });
  void sIdx;
  return api;
}
