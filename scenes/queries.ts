// Checks on the packs as the other layers read them (web/src/world/mountain.js and scenes/mountainfield.ts): the landmarks
// lie on the ground and climb from the hut to the summit, the queries agree with the field, and the height field window
// the snow and route bakes cook from has the layers it promises.
import { graph } from 'daedala';
import { mountain, mountainField } from './mountainfield.ts';

const M = await mountain();
const order = ['hut', 'moraineTop', 'crevasseField', 'icefallFoot', 'icefallTop', 'basin', 'bergschrund', 'headwallTop', 'shoulder', 'ridge', 'summit'];
const stats: Record<string, number> = { missing: M ? 0 : 1 };
if (M) {
  const L = M.landmarks;
  stats.climb = order.every((k, i) => i === 0 || L[k][1] >= L[order[i - 1]][1] - 5) ? 1 : 0;
  stats.ascent = L.summit[1] - L.hut[1];
  stats.onGround = Math.max(...order.map(k => Math.abs(M.heightAt(L[k][0], L[k][2]) - L[k][1])));
  stats.normalUp = Math.min(...order.map(k => M.normalAt(L[k][0], L[k][2])[1]));
}
export default graph('queries', g => {
  const s = g.generate('landmarks', { params: { stats }, code: ({ params, detail }: any) => { Object.assign(detail, params.stats); return { P: [0, 0, 0] }; } });
  const known = M ? '' : '2026-12-13: no mountain pack (npm run bake -- mountain)';
  g.assert('the_route_climbs', s, { expect: ['detail.climb == 1', 'detail.ascent > 1300', 'detail.ascent < 1700'], values: ['detail.ascent'], known });
  g.assert('landmarks_on_the_ground', s, { expect: ['detail.onGround < 0.5', 'detail.normalUp > 0'], values: ['detail.onGround'], known });
  if (M) {
    const f = mountainField(g, { name: 'window', box: [[-300, -1200], [300, -600]], dx: 4 });
    g.assert('window_has_the_layers', f, { expect: ['fields.terrain.layers.height.min > 1500', 'fields.terrain.layers.surface.max <= 7', 'fields.terrain.layers.glacier.max <= 1'], values: ['fields.terrain.layers.height.min', 'fields.terrain.layers.height.max'] });
  }
});
