// Aerial perspective at altitude, for every material in the scene (scene.fogNode): between the eye and what it sees the air
// takes light out (extinction) and scatters sky light in. Two layers that thin with height: the air itself (Rayleigh,
// 5.8, 13.5, 33.1 per 10^6 m at sea level for red, green, blue; scale height 8.4 km) and the aerosols (Mie, grey, scale height
// 1.2 km: little of it up here, more in the valleys). Along a segment from height y0 to y1 over a distance d the optical
// depth of a layer with scale height H is beta0 d H (e^(-y0/H) - e^(-y1/H)) / (y1 - y0). What is scattered in is the sky's
// own colour along that line of sight near the horizon (daedala/nodes/sky's horizonRadiance), so far ridges fade into the
// sky with no seam and toward the sun the haze glows. Distant ranges turn blue and pale; near things keep their colour.
// The weather's own fog (a snow layer hook): a grey extinction from the visibility (Koschmieder: beta = 3.912 / V) toward the
// weather's colour, for falling and blowing snow.
//   createAtmosphere(skyU) -> { node (scene.fogNode), U: { rayleigh, mie, inscatter, visibility, weatherColor, weatherLift },
//     transmittanceJS(eye, p) (the same on the CPU) }
import * as THREE from 'three/webgpu';
import { Fn, output, vec3, vec4, float, exp, abs, select, length, normalize, positionWorld, cameraPosition, uniform, max, min, mix, smoothstep } from 'three/tsl';
import { horizonRadiance } from 'daedala/nodes/sky';

export const RAYLEIGH = [5.8e-6, 13.5e-6, 33.1e-6], HR = 8434, HM = 1200;

export function createAtmosphere(skyU, { mie = 4e-6 } = {}) {
  const U = {
    rayleigh: uniform(new THREE.Vector3(...RAYLEIGH)),
    mie: uniform(mie),                                   // aerosol extinction at sea level, 1/m (clean alpine air)
    inscatter: uniform(1.0),                             // gain on the sky light scattered in
    // Snow layer hook: the weather's fog. visibility (m; 1e7: none), its colour (linear), and how far above the ground it reaches
    // (weatherLift, m: above the highest ground it thins out; 1e5: everywhere)
    visibility: uniform(1e7), weatherColor: uniform(new THREE.Color(0.62, 0.66, 0.72)), weatherTop: uniform(1e5),
  };
  const od = (y0, y1, d, H) => {
    const a = exp(y0.div(-H)), b = exp(y1.div(-H)), dy = y1.sub(y0);
    return select(abs(dy).greaterThan(1), a.sub(b).mul(H).div(dy), a).mul(d);
  };
  const node = Fn(() => {
    const c = output.rgb, p = positionWorld, cam = cameraPosition, d = length(p.sub(cam));
    const tau = U.rayleigh.mul(od(cam.y, p.y, d, HR)).add(vec3(U.mie.mul(od(cam.y, p.y, d, HM))));
    const T = exp(tau.negate());
    const L = horizonRadiance(normalize(p.sub(cam)), skyU).mul(U.inscatter);
    const col = c.mul(T).add(L.mul(vec3(1).sub(T))).toVar();
    // the weather's fog: thick in the snow, thinning above weatherTop (a storm's top, a valley cloud's)
    const inW = smoothstep(U.weatherTop.add(150), U.weatherTop.sub(150), min(p.y, cam.y));
    const Tw = exp(d.mul(3.912).div(max(U.visibility, 1)).mul(inW).negate());
    col.assign(mix(U.weatherColor, col, Tw));
    return vec4(col, output.a);
  })();
  const transmittanceJS = (eye, p) => {
    const d = Math.hypot(p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]);
    const o = (H) => { const a = Math.exp(-eye[1] / H), b = Math.exp(-p[1] / H), dy = p[1] - eye[1]; return (Math.abs(dy) > 1 ? (a - b) * H / dy : a) * d; };
    return RAYLEIGH.map(r => Math.exp(-(r * o(HR) + U.mie.value * o(HM))));
  };
  return { node, U, transmittanceJS };
}
