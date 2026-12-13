// usage: node tools/mountainshots.mjs <outDir> [views: a comma list of names, or a ';' list with cameras name:x,y,z,lx,ly,lz] [query]   (dev server on 127.0.0.1:PORT, default 5173)
// Shots of the mountain's named views (web/src/shell/views.js) as JPEGs at 1600 x 900, the interface hidden, one page
// load for all of them (the camera moved between shots, a few seconds each for the terrain to settle).
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
const [out, list = 'valley,hut,glacier,icefall,basin,face,ridge,summit,air', query = 'layers=none'] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const b = await chromium.launch({ headless: true, args: ['--enable-unsafe-webgpu', '--enable-gpu', '--use-angle=metal', '--ignore-gpu-blocklist'] });
const p = await b.newPage({ viewport: { width: 1600, height: 900 } });
p.on('pageerror', e => console.log('[pageerror]', String(e).slice(0, 300)));
p.on('console', m => { if (m.type() === 'error') console.log('[error]', m.text().slice(0, 300)); });
await p.goto(`http://127.0.0.1:${process.env.PORT ?? 5173}/?shot&go=explore&${query}`);
await p.waitForFunction(() => window.__demo?.ready, null, { timeout: 300000 });
await p.waitForTimeout(4000);
// (views separated by ';' when any is a camera 'name:x,y,z,lx,ly,lz', else by ',')
for (const v of list.split(list.includes(';') ? ';' : ',')) {
  const ok = v.includes(':') ? await p.evaluate(c => { const n = c.split(':')[1].split(',').map(Number); window.__demo.setCam(...n); return true; }, v) : await p.evaluate(n => window.__demo.goView(n), v);
  if (!ok) { console.log('no view', v); continue; }
  await p.waitForTimeout(+(process.env.SETTLE ?? 5000));
  const name = v.includes(':') ? v.split(':')[0] : v;
  await p.screenshot({ path: `${out}/${name}.jpg`, type: 'jpeg', quality: 86 });
  console.log(`${out}/${name}.jpg`);
}
await b.close();
