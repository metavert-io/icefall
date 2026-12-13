// The weather's presets. Wind speeds are the free wind at the summit's height (m/s); snowfall is mm of water an
// hour on open level ground; temperature is the air at 3,000 m (C; 6.5 C colder a kilometre up); visibility is the
// meteorological range in the snow (m; Koschmieder), 0 for none; cloud 0..1 dims the sun and flattens the light; lwc is
// the supercooled cloud water that rimes what the wind drives it onto (g/m^3); humid 0..1 is how readily the lee of the
// summit condenses a banner cloud.
//
// What real weather does up there, roughly: light snow 0.3 to 1 mm/h and a few km visibility; heavy snow 2 to 5 mm/h and a
// few hundred metres; a windy clear day 15 to 25 m/s on the ridges with spindrift and a banner; a blizzard by definition
// 15 m/s and more with blowing snow cutting visibility under 400 m (here 60 m: a whiteout on the ridge).
// (dT: the preset's air against the season's own at 3,000 m: a summer blizzard is still a blizzard, a few degrees below
// freezing up there, and its snow melts back below the snowline when the sun returns)
export const PRESETS = {
  clear: { label: 'Clear', windSpeed: 4, snowfall: 0, dT: 0, visibility: 0, cloud: 0, lwc: 0, humid: 0.1, gust: 0.15 },
  light: { label: 'Light snow', windSpeed: 6, snowfall: 0.8, dT: -3, visibility: 2500, cloud: 0.75, lwc: 0.05, humid: 0.6, gust: 0.2 },
  heavy: { label: 'Heavy snow', windSpeed: 8, snowfall: 3.5, dT: -4, visibility: 550, cloud: 0.95, lwc: 0.15, humid: 0.9, gust: 0.25 },
  windy: { label: 'Windy', windSpeed: 19, snowfall: 0, dT: -5, visibility: 0, cloud: 0.15, lwc: 0.08, humid: 0.75, gust: 0.32 },
  blizzard: { label: 'Blizzard', windSpeed: 26, snowfall: 2.5, dT: -8, visibility: 60, cloud: 1, lwc: 0.2, humid: 1, gust: 0.38 },
};
// The seasons: the air at 3,000 m on a clear day (C), where old snow lies (the snowline on level open ground, m: north-facing
// slopes and shaded hollows keep it a few hundred metres lower, sunny slopes lose it higher), how much lies above it (m of
// water, firn on the glacier), new snow on the heights (above `fresh`, m of water), and the sun's mean midday direction for
// melt (+z is south). July: bare rock and dirty ice below about 3,000 m, firn above, a little fresh snow on the summit
// ridge; winter: snow everywhere (the deep cover of the season so far).
export const SEASONS = {
  summer: { label: 'Summer (July)', base: 4, snowline: 3050, oldSnow: 1.2, fresh: [3550, 0.06], sun: [0, 0.85, 0.53], day: 196 },
  autumn: { label: 'Autumn (October)', base: -2, snowline: 3150, oldSnow: 1.0, fresh: [2900, 0.03], sun: [0, 0.55, 0.83], day: 288 },
  winter: { label: 'Winter (January)', base: -10, snowline: 1900, oldSnow: 0.9, fresh: [0, 0.03], sun: [0, 0.38, 0.92], day: 20 },
  spring: { label: 'Spring (April)', base: -3, snowline: 2250, oldSnow: 1.3, fresh: [3000, 0.04], sun: [0, 0.72, 0.69], day: 110 },
};
export const SEASON_NAMES = Object.keys(SEASONS);
export const PRESET_NAMES = Object.keys(PRESETS);
// the prevailing wind: from the west, a little south of it (the mountain's massif was shaped for it: its east side is the lee)
export const PREVAILING = 10;
