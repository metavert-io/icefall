// usage: node tools/snowstats.mjs <url>: load the page, set the windy preset and print the snow layer's numbers (app.weather.stats())
import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--enable-unsafe-webgpu', '--enable-gpu', '--use-angle=metal', '--ignore-gpu-blocklist'] });
const p = await b.newPage({ viewport: { width: 1200, height: 700 } });
p.on('console', m => { if (m.type() === 'error') console.log('[error]', m.text().slice(0, 600)); });
p.on('pageerror', e => console.log('[pageerror]', String(e).slice(0, 600)));
await p.goto(process.argv[2]);
await p.waitForFunction(() => window.__demo?.ready || window.__demo?.error, null, { timeout: 300000 });
await p.evaluate(() => window.__app.weather.set({ preset: 'windy' }));
await p.waitForTimeout(6000);
console.log(JSON.stringify(await p.evaluate(() => window.__app.weather.stats())));
await b.close();
