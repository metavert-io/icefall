// Writing the mountain's packs (Node): a JSON header and one binary file of typed arrays, each 4-byte aligned. A layer's
// spec { offset, count, type } goes where the header names it (a dotted path, e.g. 'core.layers.height'); mountain.js reads it.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const TYPE = { Float32Array: 'f32', Uint8Array: 'u8', Int8Array: 'i8', Uint16Array: 'u16', Int32Array: 'i32', Uint32Array: 'u32' };
// entries: [[path, typedArray, extra?]]  ->  writes <dir>/<name>.json and <dir>/<name>.bin, returns their paths
export function writePack(dir, name, header, entries) {
  mkdirSync(dir, { recursive: true });
  const parts = []; let off = 0;
  for (const [path, a, extra] of entries) {
    const pad = (4 - (off % 4)) % 4; if (pad) { parts.push(Buffer.alloc(pad)); off += pad; }
    const spec = { offset: off, count: a.length, type: TYPE[a.constructor.name], ...(extra ?? {}) };
    if (!spec.type) throw new Error(`packwrite: ${path}: unsupported ${a.constructor.name}`);
    const keys = path.split('.'); let o = header; for (const k of keys.slice(0, -1)) o = (o[k] ??= {}); o[keys[keys.length - 1]] = spec;
    const buf = Buffer.from(a.buffer, a.byteOffset, a.byteLength); parts.push(buf); off += buf.byteLength;
  }
  const jf = join(dir, name + '.json'), bf = join(dir, name + '.bin');
  writeFileSync(bf, Buffer.concat(parts)); writeFileSync(jf, JSON.stringify(header));
  return { json: jf, bin: bf, bytes: off };
}
// a u16 quantised copy over [min, max] (type 'f16q' in the header: mountain.js expands it)
export function quantize(a) {
  let mn = Infinity, mx = -Infinity; for (const v of a) { if (v < mn) mn = v; if (v > mx) mx = v; }
  const q = new Uint16Array(a.length), s = mx > mn ? 65535 / (mx - mn) : 0; for (let i = 0; i < a.length; i++) q[i] = Math.round((a[i] - mn) * s);
  return [q, { type: 'f16q', min: mn, max: mx }];
}
