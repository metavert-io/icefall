// The plan of the massif: names, the world frame, the grids and where things are . A helper module
// (no default graph): the scenes, the bake and the tools read it.
//   The peak: the Skaldhorn (3,860 m). Its glacier: the Skald Glacier, flowing north from the cirque under the north face.
//   The hut: the Varra Hut (2,360 m) on the glacier's west lateral moraine.
import { fileURLToPath } from 'node:url';
export const NAMES = { peak: 'Skaldhorn', glacier: 'Skald Glacier', hut: 'Varra Hut', massif: 'Skaldhorn massif' };

// the world frame: metres; y up = altitude above sea level; x east, z south (north is -z)
export const FRAME = { units: 'm', up: '+y (altitude above sea level, m)', east: '+x', north: '-z', latitude: 46.2, seconds: 's' };

// the core grid: 8,192 m square at 4 m (2,048 samples a side; samples at cell centres, the pack's origin is the first one)
export const CORE = { size: 8192, dx: 4, center: [0, 0] };
// the far ring: 32,768 m square at 32 m, for the horizon (the core inside it is the core's own land, averaged)
export const FAR = { size: 32768, dx: 32, center: [0, 0] };
// deep time runs on a coarser grid over the core
export const DEEP = { dx: 16 };

// where the route's sections lie (the massif is shaped so they are there; the pack's landmarks are measured on it)
export const ROUTE_PLAN = {
  summit: [200, 1500],          // the Skaldhorn's top
  hut: [-560, -2350],           // on the west lateral moraine's crest
  moraineTop: [-380, -1450],    // where the moraine path steps onto the ice
  crevasseField: [-120, -900],  // the glacier crossing
  icefallFoot: [0, -560],
  icefallTop: [60, -180],
  basin: [120, 300],            // the upper basin (the névé under the north face)
  bergschrund: [160, 700],
  headwallTop: [180, 900],
  shoulder: [190, 1150],
  ridge: [200, 1300],           // the summit ridge (an arête running north-south to the top)
};

// deep time's carved land, frozen to a file (tools/deeptime.mjs) the massif reads: in frozen/ (git-ignored), outside the page
export const FROZEN = { dir: fileURLToPath(new URL('../frozen/', import.meta.url)), file: 'deeptime' };

// the Skald Glacier's valley, sculpted to the climb's long profile (scenes/massif.ts, sculpt): the floor (the bed under the
// ice) at z along the valley's axis; cells within halfWidth of the axis and up to wallKeep above the floor move with it.
// The riegel (the rock step the icefall pours over) between z -560 and -180; the basin above it a little overdeepened; the
// cirque's floor rising to the headwall. The peak: heights above `from` compressed so the top is `top`.
export const VALLEY = {
  // the trough's axis [x, z] from the valley's mouth to the cirque, its floor [z, m] (the bed under the ice), the floor's
  // half-width [z, m]; walls rising `wall` m over `wallReach` m beyond the floor, into the grown land
  axis: [[0, -4100], [-20, -2600], [0, -1500], [40, -700], [90, -150], [150, 350], [210, 700]] as number[][],
  from: -2900, to: 760,
  profile: [[-2900, 2050], [-2400, 2140], [-1500, 2290], [-700, 2410], [-600, 2425], [-420, 2530], [-150, 2710], [60, 2725], [350, 2790], [620, 2950], [800, 3110]] as number[][],
  floorHalf: [[-2900, 330], [-1500, 300], [-600, 260], [-150, 230], [350, 260], [700, 200]] as number[][],
  wall: 650, wallReach: 720,
  peak: { at: [200, 1500], from: 3250, top: 3872 },
};
// the glacier today and at its Little Ice Age extent (ela - liaDrop), on a 16 m window over the valley
export const GLACIER = {
  window: [[-2000, -3400], [2400, 1656]] as number[][], dx: 16,
  ela: 2780, othersEla: 3250, liaDrop: 100, beta: 0.0085, maxAcc: 2.6, maxAbl: 10, smooth: 48, shed: [35, 50], cfl: 3,
  // (gaps you can see into from eye height: 1.2 m at least away from their tips, up to 7 m where the stress is highest)
  crevasses: { threshold: 75e3, maxWidth: 7, minWidth: 1.2, minSpacing: 15, maxSpacing: 40, minLength: 25, maxLength: 520, icefallSlope: 22, seed: 3 },
  schrund: { thickness: 12, steep: 38, width: 4, depth: 30, lip: 5, minLength: 80 },
  // the icefall's blocks (Daedala's seracs op v3: Poisson-disk sites, power-diagram cells of a stepped slab, no lattice): 6 to
  // 26 m across, crevasses 0.6 to 3 m between them (wider between tiers), tiers 30 to 60 m along the flow; laneMargin: the
  // blocks keep this much more than the route's lane clear (every point of them)
  seracs: { slope: 24, minIce: 15, size: [6, 26], aspect: 1.4, gap: [0.6, 3], tier: [30, 60], terrace: 0.55, height: [12, 38], lean: 26, tilt: 14, topple: 0.06, broken: 0.3, towers: 0.15, split: 0.4, cuts: 5, holes: 0.05, rubble: 0.5, cap: 1.2, seed: 1, region: [[[-420, -640], [620, -30]]] },
  laneMargin: 16,
};

// the route's lane through the crevasse field and the icefall, kept clear of seracs and crevasses (a way a party would
// find); from below the crevasse field up to the top of the icefall, [x, z]
export const ICEFALL_LANE = { points: [[90, -1120], [92, -900], [88, -700], [92, -560], [104, -400], [120, -240], [130, -90], [140, 20]] as number[][], width: 30 };

// the summit's aretes, cut to a knife edge (scenes/core.ts): the main crest from west to east through the summit, and the
// north-west ridge from its foot up to the summit (the route's), [x, z]; their lee is the south and south-west flank
export const ARETES = [
  [[-900, 1800], [-400, 1600], [240, 1460], [900, 1700], [1500, 1760]],
  [[-330, 900], [-178, 1081], [-75, 1284], [115, 1387], [240, 1460]],
] as number[][][];

// The feature crevasse the route crosses on a long snowbridge: in the upper basin's firn (summer's
// snow lies there, so a bridge outlasts the summer), where the ice is about 60 m thick and the flow stretches along itself
// (the strain's axis along the flow: a transverse crevasse, running across the glacier, east to west), crossing the route's
// line: a gap 150 m long, 6.2 m wide at the bridge, 42 m deep, its walls dark blue into darkness; the route crosses it on the
// one bridge (`bridge`: its middle at `at` along the line, `length` m of it bridged), and two shorter crevasses beside it,
// offset either way and shifted along (en echelon), are open in view from the bridge. bake.mjs adds them to glacier.json
// (crevasses with `feature`, and glacier.json `feature`) and the landmark `snowbridge` (the bridge's middle, on the surface);
// scenes/snow.ts bridges it (the snowbridge op's `bridged` attribute) and nothing else on them.
//   centre [x, z], dir (deg from +x toward +z, along the gap), half (m: half its length), width (m at its middle), depth (m)
export const FEATURE = {
  centre: [295, 312] as number[], dir: 4, half: 75, width: 6.2, depth: 42,
  bridge: { at: 0, length: 11, lip: 1.5, mid: 0.3, sag: 0.09 },
  // the two beside it: offset (m across, + toward -z for this one, the down-glacier side), from and to (m along, from the
  // centre), width and depth: one down-glacier and west of the line, one up-glacier and east of it, both clear of it
  sides: [{ offset: 18, from: -125, to: -38, width: 3.8, depth: 30 }, { offset: -18, from: 38, to: 122, width: 3.4, depth: 30 }],
};

// The craggy rock and its ice along the route up the headwall (Daedala's crag op over the headwall's SDF
// volume): blocks cut by the face's own beds (dip 22 toward 100) and two joint sets (as the rockface op's, closer: blocks 1.5
// to 3 m), set out or back up to 0.42 m, a few fallen out (niches, roofs), cracks floored a metre down; water ice in flows
// traced down the fall line into the gullies and corners, the rock wet round them. Fine (0.3 m) within 9 m of the route's
// line, coarse (0.8 m) to 54 m; the base (the face as it was) takes over from 40 to 54 m, on gentle ground (under about 18
// deg: ledges and ramps keep their blocks) and where the face mesh ends (its faceSink). The route's line from route.json (the bergschrund to the top of the rock pitches), else
// the landmarks.
export const CRAG = {
  band: [40, 54], steep: [0.95, 0.8],
  beds: { dip: 22, dipDir: 100, spacing: 1.5, jitter: 0.35, gap: [0.02, 0.16] },
  joints: [{ strike: 10, dip: 84, spacing: 2.1, jitter: 0.4, gap: [0.03, 0.3], stagger: 1 }, { strike: 95, dip: 78, spacing: 2.9, jitter: 0.4, gap: [0.03, 0.24], stagger: 1 }],
  relief: 0.42, swell: 0.5, swellScale: 8, missing: 0.07, missingDepth: [0.55, 1.15], tilt: 0.42, chamfer: 0.45, crackDepth: [0.45, 1.2],
  ice: { max: 0.42, bulge: 0.35 },
  flows: { count: 60, maxLength: 160, width: [0.3, 2.2], thick: [0.05, 0.4], icy: 0.55, stretch: 24 },
  lods: [{ dx: 0.3, reach: 9 }, { dx: 0.8, reach: 54 }], chunk: 36, mask: 'faceSink', maskAbove: 0.05, maskFull: 1.5, drips: 0.35, seed: 4,
  // the route's line on the headwall: route.json's samples from s0 to s1 (m along the route), by section kinds
  from: 'bergschrund', to: 'Rock pitches', past: 30,
  // icicles under the roofs and ice lips (Daedala's icicles op on the crag's drip sites, the wettest first, at most `max`)
  icicles: { max: 900, length: 0.55, peak: 0.7, spacing: 0.45 },
};
