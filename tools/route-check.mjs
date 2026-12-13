// The route's checks that need no GPU: the route layer without a route pack (a dev server answers the missing file with its HTML
// page) logs one line and mounts nothing, and with a pack it reads it. Run: node --import ./tools/register.mjs tools/route-check.mjs
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const route = await import('../web/src/route/index.js');
const app = () => ({ params: new URLSearchParams(), hooks: { surface: [] } });
const warn = console.warn, said = []; console.warn = (...a) => said.push(a.join(' '));
// 1. the dev server's HTML fallback for a missing file
globalThis.fetch = async () => new Response('<!doctype html><html></html>', { status: 200, headers: { 'content-type': 'text/html' } });
const a = app(); await route.prepare(a);
assert.equal(a.route, undefined, 'no pack: nothing read'); assert.equal(a.hooks.surface.length, 0, 'no pack: no surface hook');
await route.mount(a); route.frame(a, 1 / 60);
assert.equal(said.length, 1); assert.match(said[0], /no route pack.*npm run bake -- route/);
// 2. a 404
said.length = 0; globalThis.fetch = async () => new Response('not found', { status: 404 });
const b = app(); await route.prepare(b); assert.equal(b.route, undefined); assert.equal(said.length, 1);
// 3. the real pack, when it is baked
const file = new URL('../web/public/data/route/route.json', import.meta.url).pathname;
if (existsSync(file)) {
  globalThis.fetch = async () => new Response(readFileSync(file), { status: 200, headers: { 'content-type': 'application/json' } });
  const c = app(); await route.prepare(c);
  assert.ok(c.route?.anchors?.length > 0 && c.hooks.surface.length === 1, 'the pack is read and the path drawn');
}
console.warn = warn;
console.log('route checks: ok');
