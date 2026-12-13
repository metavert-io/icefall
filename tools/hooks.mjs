// Node module hooks: 'daedala' and 'daedala/*' resolve into DAEDALA_DIR (by default node_modules/daedala), and 'three'
// into Daedala's own copy, so the process has one three, as the page does. Registered by tools/register.mjs
// (node --import ./tools/register.mjs ...).
import { pathToFileURL } from 'node:url';
import { daedalaFile, DAEDALA_DIR } from './daedala-dir.mjs';

const daedalaUrl = pathToFileURL(DAEDALA_DIR + '/').href;
export async function resolve(spec, context, next) {
  const f = daedalaFile(spec);
  if (f) return { url: pathToFileURL(f).href, shortCircuit: true, format: 'module' };
  if (spec === 'three' || spec.startsWith('three/')) return next(spec, { ...context, parentURL: daedalaUrl + 'src/index.js' });
  return next(spec, context);
}
