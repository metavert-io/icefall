// The Weather section of the panel (the snow layer, order 20): presets, the wind, snowfall, temperature, and the time-lapse.
import { PRESETS, SEASONS } from './presets.js';

export function weatherPanel(app, W) {
  const s = app.ui.section('Weather', { order: 20 }), st = W.state;
  const deg = v => `${Math.round(v)}° (from ${['W', 'SW', 'S', 'SE', 'E', 'NE', 'N', 'NW'][Math.round(((v % 360) + 360) % 360 / 45) % 8]})`;
  const season = s.select('Season', Object.entries(SEASONS).map(([k, v]) => [k, v.label]), st.season, v => { W.set({ season: v }); sync(); });
  const sel = s.select('Preset', Object.entries(PRESETS).map(([k, p]) => [k, p.label]), st.preset, v => { W.set({ preset: v }); sync(); });
  const speed = s.slider('Wind speed', { min: 0, max: 35, step: 0.5, value: st.windSpeed, fmt: v => `${v.toFixed(1)} m/s` }, v => W.set({ windSpeed: v }));
  const dir = s.slider('Wind toward', { min: 0, max: 360, step: 1, value: st.windToward, fmt: deg }, v => W.set({ windToward: v }));
  const fall = s.slider('Snowfall', { min: 0, max: 6, step: 0.1, value: st.snowfall, fmt: v => (v ? `${v.toFixed(1)} mm/h` : 'none') }, v => W.set({ snowfall: v }));
  const temp = s.slider('Temperature at 3,000 m', { min: -30, max: 12, step: 0.5, value: st.temperature, fmt: v => `${v.toFixed(1)} °C` }, v => W.set({ temperature: v }));
  const vis = s.note('');
  const tl = s.toggle('Time-lapse', st.timelapse, on => W.set({ timelapse: on }));
  const tls = s.slider('Time-lapse speed', { min: 0.25, max: 8, step: 0.25, value: st.speed, fmt: v => `${v} h a second` }, v => W.set({ speed: v }));
  const clock = s.note('');
  function sync() {
    season.set(st.season); sel.set(st.preset); speed.set(st.windSpeed); dir.set(st.windToward); fall.set(st.snowfall); temp.set(st.temperature); tl.set(st.timelapse); tls.set(st.speed);
    vis.set(st.visibility > 0 ? `Visibility about ${st.visibility >= 1000 ? (st.visibility / 1000).toFixed(1) + ' km' : st.visibility + ' m'}` : 'Visibility: clear air');
  }
  setInterval(() => clock.set(st.simHours > 0.01 ? `Snow time passed: ${st.simHours.toFixed(1)} h` : ''), 500);
  sync();
  return { sync };
}
