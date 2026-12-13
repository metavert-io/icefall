// The mountain as a Daedala height field, for the other bakes' ops (the snow's wind and snow, the route's planner): any window of the
// world at any cell size, read from the mountain's packs (web/public/data/mountain/) with web/src/world/mountain.js.
//   mountainField(g, { name, box: [[x0, z0], [x1, z1]], dx }) -> a node with the field 'terrain' and layers height (the
//   surface: ice where there is ice), ice, bed, surface (codes), glacier (1 on the ice), crevasse (0..1, 1 open), schrund
//   (1 in the bergschrund's gap), serac (1 on a serac). The glacier's layers are zeros until the glacier is baked.
// The packs' modification times are in the node's settings, so a rebake makes the node cook again.
import { existsSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadMountain, gridSampler } from '../web/src/world/mountain.js';

export const DATA = fileURLToPath(new URL('../web/public/data/mountain/', import.meta.url));
const stamp = () => ['terrain.bin', 'glacier.bin', 'sdf.bin'].map(f => (existsSync(DATA + f) ? Math.round(statSync(DATA + f).mtimeMs) : 0)).join(',');
let loaded: any = null;
export const mountain = async () => (loaded ??= existsSync(DATA + 'terrain.json') ? await loadMountain(DATA) : null);
const M = await mountain();

export function mountainField(g: any, { name = 'mountain', box, dx = 4 }: { name?: string, box: number[][], dx?: number }) {
  const [[x0, z0], [x1, z1]] = box;
  const base = g.heightfield(name + '_grid', { size: [x1 - x0, z1 - z0], dx, center: [(x0 + x1) / 2, (z0 + z1) / 2], layers: { height: 0 } });
  return g.fieldwrangle(name, base, {
    reads: [], writes: ['height', 'ice', 'bed', 'surface', 'glacier', 'crevasse', 'schrund', 'serac'], params: { packs: stamp(), version: 2 },
    code: ({ n, x, z, height, ice, bed, surface, glacier, crevasse, schrund, serac }: any) => {
      if (!M) throw new Error('no mountain pack: run npm run bake -- mountain');
      const G = M.glacier, L = G?.layers, GS = G ? gridSampler(G.grid) : null;
      for (let i = 0; i < n; i++) {
        const X = x[i], Z = z[i];
        height[i] = M.heightAt(X, Z); ice[i] = M.iceAt(X, Z); bed[i] = M.bedAt(X, Z); surface[i] = M.surfaceCodeAt(X, Z);
        glacier[i] = ice[i] > 0.5 ? 1 : 0;
        if (L) {
          const c = M.crevasseAt(X, Z);
          crevasse[i] = c && c.distance < 0 ? 1 : 0;
          schrund[i] = c && c.kind === 'bergschrund' && c.distance < 0 ? 1 : 0;
          serac[i] = L.serac && GS.inside(X, Z) ? GS.at(L.serac, X, Z) : 0;
        }
      }
    },
  });
}
