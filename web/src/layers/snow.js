// The snow's layer: the weather, the snow on the mountain, the panel's Weather section (web/src/weather/, web/src/snow/).
import { createWeather } from '../weather/index.js';
import { weatherPanel } from '../weather/panel.js';

let W = null;
export default {
  name: 'snow', order: 20,
  async prepare(app) {
    if (app.params.has('gpuerr')) app.renderer.backend.device?.addEventListener?.('uncapturederror', e => console.error('GPU:', e.error?.message?.slice(0, 600)));
    W = await createWeather(app); app.weather = W;
  },
  async mount(app) { W.mount(); weatherPanel(app, W); },
  // (the layer's own CPU time a frame, averaged: app.weather.cpuMs, for tools/snowcost.mjs)
  frame(app, dt) { if (!W) return; const t0 = performance.now(); W.frame(dt); W.cpuMs = (W.cpuMs ?? 0) * 0.97 + (performance.now() - t0) * 0.03; },
  onTime() { W?.onTime(); },
  parts: {
    snowfall: on => { const p = W?.parts(); if (p?.fall) p.fall.mesh.visible = on; },
    'blowing snow': on => { const p = W?.parts(); if (p?.blow) p.blow.mesh.visible = on; },
    spindrift: on => { const p = W?.parts(); if (p?.plumes) p.plumes.mesh.visible = on; },
    banner: on => { const p = W?.parts(); if (p?.banner) p.banner.mesh.visible = on; },
  },
};
