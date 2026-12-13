# Icefall

![The Skaldhorn from the air on a clear morning after snow: a glacier pours from a cirque under the north face, breaks into an icefall of leaning seracs and ends in a tongue inside its moraine loop, knife-edged aretes run off the summit, and snowy ranges fade into haze behind](media/skaldhorn.jpg)

A glacial mountain climb, made with [Daedala](https://github.com/metavert-io/daedala) and shown live in three.js WebGPU: one invented peak, the Skaldhorn (about 3,870 m), and its glacier, climbed from the Varra Hut over the glacier, through its icefall, across the bergschrund and up the north face to the summit ridge. Daedala grows the mountain over deep time, flows the glacier and lets it crack and break, builds the cornices and snowbridges, and plans the route with its anchors and fixed lines; in the page the wind, the snow and the ropes are simulated live. There are no climbers: the ropes and anchors are there as if you were.

https://github.com/user-attachments/assets/528d9095-45f9-47cd-955b-6d86f18fb46b

**The climb** is a guided tour of about five minutes from the hut to the summit, at a climber's eye height, with a card for each section and a pause at each belay. **Explore** hands you a free camera that flies anywhere. The weather runs from clear to a blizzard in four seasons, with a time-lapse that builds the snow and drifts it.

## What is simulated

Made in the bake:

| What | How |
|---|---|
| Deep time: a young range raised by uplift, a million years of rivers cutting into it, then an ice age carving cirques and troughs | `uplift`, `streampower`, and `glacier`'s sliding erosion, frozen to a file by the `deeptime` bake for the massif to build on |
| The Skald Glacier: ice flowing over its bed, about 900 crevasses where the flow stretches it (transverse, marginal, splaying, and across the icefall), the bergschrund at its head, and its larger Little Ice Age extent behind the moraines | `glacier` (a shallow-ice model), with the other glaciers of the far ranges from the same op |
| The icefall, where the bed steps down: about 1,100 blocks 6 to 26 m across cut from a stepped slab, leaning down the flow, some toppled, with a lane kept open for the route | `seracs` |
| The rock: faces from strata and joints, with ledges, cracks and couloirs; craggy rock with its ice, verglas and icicles along the route up the headwall | `rockface`, `crag` (over a signed-distance field from `sdf`), `icicles` |
| The ranges round the massif out to 16 km, with their own glaciers and permanent snow | `heightfield` and `fieldwrangle` |
| Cornices on the aretes, grown storm by storm from drifting snow and cracked along their fall line; snowbridges over the crevasses near the route, thin and sagging in the middle | `drift`, `cornice`, `snowbridge`, thinned by `reduce` |
| The route: 4 km and 1,518 m of ascent from the hut to the summit, graded D overall, in 17 sections; belays at most 55 m apart, protection before hard and exposed moves (bolts, pitons, ice screws, pickets and deadmen by the ground), 393 anchors in all, and 16 fixed lines hung between them | `route` (anchors by rule) and `rope` (the lines settled in still air) |

Live in the page:

| What | How |
|---|---|
| The wind over the massif: faster over crests, separating in the lee, channelled down the valleys | `daedala/solvers/wind` (a mass-consistent flow on the GPU) |
| Snow building up by exposure, sliding off faces steeper than its repose, settling, scoured from windward slopes and loaded into the lee; the time-lapse runs hours a second | `daedala/solvers/snowpack`, at 8 m over the 8 km core |
| Snowfall, blowing snow, spindrift off the ridges; the snow's sparkle and wind crust; rime growing into the wind | `daedala/nodes/snow` |
| The fixed lines in the weather: wind drag and gusts, snow and rime loading them, drifts burying them | `daedala/solvers/rope`, drawn by `daedala/nodes/rope`; the hardware from `daedala/gear` |
| The ground from 16 km away to underfoot; the sky, the sun at altitude and the haze between the ranges | `daedala/nodes/terrain`, `daedala/nodes/sky` |
| The crag's surface, which the anchors and ropes sit on | `daedala/solvers/crag` |
| The guided climb's camera, smooth and clear of the ground | `daedala/solvers/path` |

## Daedala features used

- **Ops in its scenes:** `uplift`, `streampower`, `glacier`, `seracs`, `rockface`, `crag`, `sdf`, `icicles`, `drift`, `cornice`, `snowbridge`, `reduce`, `route`, `rope`, `heightfield`, `fieldwrangle`, `generate`, `wrangle`, `merge`, `assert`.
- **Live in the page:** `daedala/solvers/wind`, `daedala/solvers/snowpack`, `daedala/solvers/rope`, `daedala/solvers/crag`, `daedala/solvers/path`.
- **Page nodes:** `daedala/nodes/terrain`, `daedala/nodes/sky`, `daedala/nodes/snow`, `daedala/nodes/rope`.
- **Modules:** `daedala/gear` (the anchors' hardware: bolts, pitons, screws, pickets, chains and quickdraws).

## Pictures

![The glacier's tongue in its moraine loop below the icefall, the seracs between the valley walls and the north face above](media/tongue.jpg)

The tongue, the icefall and the north face.

![Looking up a pitch on the headwall: a fixed line running up over craggy rock with ice in its hollows, under a deep blue sky](media/pitch.jpg)

A fixed line on the headwall.

![On the glacier: a snowbridge across a crevasse with a marker wand beside the track, suncups on the snow and the valley beyond](media/bridge.jpg)

A snowbridge on the glacier crossing.

![Corniced aretes near the summit, their lips curling over the lee, with ranges of snowy peaks behind](media/corniceair.jpg)

Cornices on the summit's aretes.

## Run it

Requirements:

- Node 22.18 or newer;
- a GPU with WebGPU, for the bakes in Node and for the page (Chrome or Edge 113+, Safari 26+).

```sh
npm install                       # Daedala comes from github:metavert-io/daedala
npm run daedala -- project trust  # Daedala runs a project's scenes and bakes only once you trust it
npm run bake:all                  # the four bakes, in order (or one at a time, below)
npm run dev                       # http://127.0.0.1:5173
```

The bakes, in this order (times from one run from an empty cache; about 18 minutes in all):

| Bake | What it makes | Time | Writes |
|---|---|---|---|
| `npm run bake -- deeptime` | deep time, frozen into `frozen/` | 2 min | 4.2 MB |
| `npm run bake -- mountain` | the core and far ring, the glacier, seracs, faces, crag and landmarks | 8.5 min | 166 MB |
| `npm run bake -- snow` | the cornices and snowbridges | 3.5 min | 17 MB |
| `npm run bake -- route` | the route, its anchors and fixed lines, the guided climb | 4 min | 0.7 MB |

- In all they write 188 MB to `web/public/data` and `frozen/` (both git-ignored); Daedala's cache (`.daedala/`, about
  1.3 GB) makes later bakes much faster. Nothing is downloaded besides the npm packages.
- `npm test` runs the scenes' twelve checks and the route layer's own: seconds right after the bakes, which leave its
  graphs in the cache, and about five minutes otherwise. `npm run build` builds the page into `web/dist`.
- To work against a Daedala checkout instead of the installed copy, set `DAEDALA_DIR=/path/to/daedala` for any of these.

In the page:

- **The climb:** the guided tour from the hut. **The mountain** (in the View section) is a shorter overview tour, from the
  valley up the glacier, past the icefall and the face, round the summit.
- **Explore:** drag (or the arrow keys) to look, W A S D to move, E or Space up, Q or C down, Shift faster, the wheel for
  speed. Click an anchor or a rope for its card.
- The panel: **Light** (time of day, day of the year), **View** (fly speed, the tours), **Weather** (season, preset:
  clear, light snow, heavy snow, windy, blizzard; wind speed and direction, snowfall, temperature, the time-lapse and its
  speed), **The route** (the climb, go to any section, ropes and hardware on or off).
- Address options: `?go=explore|tour` (tour: the overview), `?view=valley|hut|glacier|icefall|basin|face|ridge|summit|air`,
  `?weather=clear|light|heavy|windy|blizzard`, `?season=summer|autumn|winter|spring`, `?t=` (hour of the day), `?day=`
  (day of the year), `?cam=x,y,z,tx,ty,tz`, `?shot` (no interface), `?layers=none` (the mountain alone), `?nogaps`
  (crevasses not cut), `?scale=` (pixel ratio).

Tools (the browser ones need `npx playwright install chromium` once and the dev server running):

- `tools/shot.mjs <url> <out.png> [ms]`: a screenshot in headless Chromium.
- `tools/mountainshots.mjs <dir> [views]` and `tools/lookshots.mjs <dir> [names]`: the named views, and close-ups worked
  out from the packs (the pitch, the gully, the firn, the ice, the far ranges, the bridge, the cornice).
- `tools/snowshots.mjs`, `tools/snowcost.mjs`, `tools/snowstats.mjs`: the weather by preset, its cost and its numbers.
- `tools/cost.mjs` and `tools/route-cost.mjs`: what a frame asks of the GPU and CPU at the climb's views.
- `tools/pageprobe.mjs "<js>"`: evaluate in the page once it is ready.
- In Node (with `node --import ./tools/register.mjs`): `tools/packmap.mjs`, `tools/route-map.mjs` and
  `tools/hillshade.mjs` (maps of the packs, the route and any height field), `tools/route-check.mjs`.

## Credits

No downloaded assets: no photographs, scans, models or recordings. Every surface, model and texture is made by the
Daedala graphs in `scenes/` or drawn by the page's shaders. The peak, the glacier, the hut and the rope models are
invented.

## Licence

MIT, Copyright (c) 2026 Metavert LLC: see `LICENSE`.

Made with Daedala and Claude Code.
