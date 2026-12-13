// The sky at altitude, the sun and the light the scene takes from them.
//   The dome: three's physical sky (SkyMesh: Preetham's Rayleigh and Mie scattering) set for thin, clean air: at 3 to 4 km the
//   air above is two thirds of the sea level's and holds few aerosols, so the sky is a deeper blue overhead and paler only
//   near the horizon; the sun is small and white high up.
//   The sun: where the latitude, the day of the year and the hour put it (local solar time), and its colour through the air
//   (Rayleigh optical depth 0.0088 lambda^-4.05 at sea level, scaled by the pressure at the viewer's altitude, plus a clean
//   aerosol load, Angstrom 0.03 lambda^-1.3, over Kasten and Young's air mass): white at noon, gold low down, red at sunset.
//   The environment: the same sky rendered into a prefiltered cube map (daedala/nodes/sky's createSkyEnvironment), so the
//   ambient light, the haze and the dome agree.
//   createSky(scene, renderer, { latitude }) -> { dome, U (the dome's uniforms, for daedala/nodes/sky), sunDir, sunColor,
//     sunIlluminance, setTime(hours, day?, altitude?), env, time, day }
import * as THREE from 'three/webgpu';
import { SkyMesh } from 'three/addons/objects/SkyMesh.js';
import { createSkyEnvironment, skyUniforms } from 'daedala/nodes/sky';

const RAD = Math.PI / 180;
// the sun's direction (unit, world frame: x east, z south) at a latitude, a day of the year and an hour of local solar time
export function sunDirection(latitude, day, hours) {
  const phi = latitude * RAD, dec = 23.44 * RAD * Math.sin(2 * Math.PI * (284 + day) / 365), H = (hours - 12) * 15 * RAD;
  const alt = Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(H));
  const az = Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(phi) - Math.tan(dec) * Math.cos(phi));   // from south, + toward west
  return [-Math.sin(az) * Math.cos(alt), Math.sin(alt), Math.cos(az) * Math.cos(alt)];
}
// the sun's light after the air (per channel, 0..1), for a sun at elevation e (radians) seen from altitude y (m)
export function sunTransmittance(e, y = 3000, aerosol = 0.03) {
  const z = Math.PI / 2 - e, zd = z / RAD;
  if (zd >= 93) return [0, 0, 0];
  const m = 1 / (Math.cos(z) + 0.50572 * Math.pow(Math.max(96.07995 - zd, 0.1), -1.6364));
  const p = Math.exp(-y / 8434);
  return [0.68, 0.55, 0.44].map(l => Math.exp(-m * (0.0088 * Math.pow(l, -4.05) * p + aerosol * Math.pow(l, -1.3) * Math.exp(-y / 1800))));
}

export function createSky(scene, renderer, { latitude = 46.2 } = {}) {
  const dome = new SkyMesh(); dome.scale.setScalar(400000);
  dome.turbidity.value = 1.7; dome.rayleigh.value = 0.85; dome.mieCoefficient.value = 0.0028; dome.mieDirectionalG.value = 0.86;
  dome.cloudCoverage.value = 0.0; dome.cloudDensity.value = 0.0;
  dome.material.fog = false;
  // (drawn first: at the origin it ties in three's sort with meshes placed there, and could cover them)
  dome.renderOrder = -1;
  scene.add(dome);
  const U = skyUniforms(dome);
  // (the light in the shade: the sky's, a little less saturated than the dome itself (shadowed rock read as painted navy),
  // and a brighter ground below the horizon (sunlit snow and pale rock bounce it): shadows on snow stay blue, shaded rock
  // keeps its colour. ?envsat=, ?envground= try other values)
  const qp = typeof location !== 'undefined' ? new URLSearchParams(location.search) : new URLSearchParams(), gl = +(qp.get('envground') ?? 0.58);
  const env = createSkyEnvironment(renderer, U, { size: 128, ground: new THREE.Color(gl, gl, gl + 0.02), saturation: +(qp.get('envsat') ?? 0.8) });
  const state = { latitude, day: 196, time: 9.5, sunDir: new THREE.Vector3(), sunColor: new THREE.Color(), sunIlluminance: 1, dome, U, env };
  state.setTime = (hours = state.time, day = state.day, altitude = 3000) => {
    state.time = hours; state.day = day;
    const d = sunDirection(latitude, day, hours);
    state.sunDir.set(...d).normalize();
    dome.sunPosition.value.copy(state.sunDir);
    const e = Math.asin(state.sunDir.y), T = sunTransmittance(e, altitude);
    // (the colour normalised to its brightest channel; the strength carries the dimming)
    const mx = Math.max(...T, 1e-6);
    state.sunColor.setRGB(T[0] / mx, T[1] / mx, T[2] / mx);
    state.sunIlluminance = mx * THREE.MathUtils.smoothstep(e / RAD, -1.5, 3);
    env.update();
    return state;
  };
  return state;
}
