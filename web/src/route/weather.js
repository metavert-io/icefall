// The weather the ropes feel. the snow layer's `app.weather` when it is mounted (windAt, snowSurfaceAt, snowfall, rimeFlux,
// state); until then a stand-in with the same presets (a west wind over the peak, no terrain effect) so the lines can be
// seen still on a clear day and flapping, rimed and buried in a blizzard.
//   ropeEnv(app) -> env for daedala/solvers/rope's step: { wind, gust, snowfall, rimeFlux, lwc, temperature, snowSurface, timeScale }
export const PRESETS = {
  clear: { windSpeed: 2, snowfall: 0, lwc: 0, temperature: -4, gust: 0.1 },
  light: { windSpeed: 6, snowfall: 0.6, lwc: 0.05, temperature: -7, gust: 0.15 },
  heavy: { windSpeed: 9, snowfall: 3, lwc: 0.15, temperature: -6, gust: 0.2 },
  windy: { windSpeed: 18, snowfall: 0.3, lwc: 0.1, temperature: -10, gust: 0.35 },
  blizzard: { windSpeed: 26, snowfall: 4, lwc: 0.35, temperature: -14, gust: 0.45 },
};
// rope-scale turbulence on top of the snow layer's field, by preset (the snow layer's gusts are the big ones; these are the flapping)
const GUST = { clear: 0.08, light: 0.15, heavy: 0.2, windy: 0.35, blizzard: 0.45 };

// drift for the stand-in: snow piling up in the lee of the line's own small hollows and rolls as a storm goes on (deeper
// with the hours of drifting snow; scoured back in clear weather), on the ground the page gives (groundAt)
function hashN(x, z) { const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453; return s - Math.floor(s); }
function vnoise(x, z) { const i = Math.floor(x), k = Math.floor(z), u = x - i, v = z - k, f = t => t * t * (3 - 2 * t), a = hashN(i, k), b = hashN(i + 1, k), c = hashN(i, k + 1), d = hashN(i + 1, k + 1); return (a + (b - a) * f(u)) * (1 - f(v)) + (c + (d - c) * f(u)) * f(v); }

export function standInWeather({ groundAt = null } = {}) {
  const st = { preset: 'clear', windToward: 10, timelapse: 1, ...PRESETS.clear, driftHours: 0 };
  const out = [0, 0, 0];
  return {
    standIn: true, state: st,
    setPreset(p) { Object.assign(st, PRESETS[p], { preset: p }); },
    // hours of drifting: grows while snow blows (wind over 8 m/s with snow), falls back in clear weather
    advance(dt) { const h = dt * st.timelapse / 3600; st.driftHours = Math.max(0, Math.min(12, st.driftHours + (st.windSpeed > 8 && st.snowfall > 0.2 ? h : -h * 0.5))); },
    // (drift lies on slopes under about 40 degrees: none on the headwall's faces)
    snowSurfaceAt: groundAt ? (x, z) => {
      const g = groundAt(x, z), sx = groundAt(x + 0.5, z) - groundAt(x - 0.5, z), sz = groundAt(x, z + 0.5) - groundAt(x, z - 0.5), slope = Math.atan(Math.hypot(sx, sz)) * 180 / Math.PI;
      const lies = Math.min(1, Math.max(0, (42 - slope) / 12));
      return g + st.driftHours / 12 * 0.9 * lies * Math.max(0, vnoise(x / 6, z / 6) * 1.6 - 0.55);
    } : null,
    // the free wind, slower near the ground (a log profile over 1 m roughness, from 2 m up)
    windAt(x, y, z, t, o = out) { const a = st.windToward * Math.PI / 180; o[0] = Math.cos(a) * st.windSpeed; o[1] = 0; o[2] = Math.sin(a) * st.windSpeed; return o; },
    get snowfall() { return st.snowfall; },
    rimeFlux(x, y, z) { return 0.6 * st.lwc / 1000 * st.windSpeed; },
  };
}

export function ropeEnv(app, weather) {
  const W = weather, st = W.state ?? {};
  const preset = st.preset ?? 'clear';
  return {
    wind: (x, y, z, t) => W.windAt(x, y, z, t),
    gust: GUST[preset] ?? 0.2,
    snowfall: W.snowfall ?? st.snowfall ?? 0,
    rimeFlux: W.rimeFlux ? (x, y, z) => W.rimeFlux(x, y, z) : null,
    // (the temperature at the rope: the snow layer's is at 3000 m, 6.5 C colder a kilometre up)
    temperature: (st.temperature ?? -8) - 0.0065 * ((app.camera.position.y || 3000) - 3000),
    snowSurface: W.snowSurfaceAt ? (x, z) => W.snowSurfaceAt(x, z) : null,
    windRef: st.windSpeed ?? null,
    // (the snow layer's time-lapse is a switch and a speed in hours a second; the stand-in's a number of seconds a second)
    timeScale: st.timelapse === true ? (st.speed ?? 2) * 3600 : typeof st.timelapse === 'number' ? st.timelapse : 1,
  };
}
