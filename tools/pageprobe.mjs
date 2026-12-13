// usage: node tools/pageprobe.mjs "<js expression>" [query]   (dev server on 127.0.0.1:PORT, default 5173): evaluate in the page once it is ready, print the JSON
import { chromium } from 'playwright';
const [js, query = ''] = process.argv.slice(2);
const b = await chromium.launch({ headless: true, args: ['--enable-unsafe-webgpu', '--enable-gpu', '--use-angle=metal', '--ignore-gpu-blocklist'] });
const p = await b.newPage({ viewport: { width: 800, height: 450 } });
p.on('pageerror', e => console.log('[pageerror]', String(e).slice(0, 300)));
p.on('console', m => { if (m.type() === 'error') console.log('[error]', m.text().slice(0, 300)); });
await p.goto(`http://127.0.0.1:${process.env.PORT ?? 5173}/?shot&go=explore&${query}`);
await p.waitForFunction(() => window.__demo?.ready || window.__demo?.error, null, { timeout: 300000 });
await p.waitForTimeout(+(process.env.WAIT ?? 5000));
console.log(JSON.stringify(await p.evaluate(js), null, 0));
await b.close();
