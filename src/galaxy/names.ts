import type { Rng } from '../core/rng.ts';

const A = [
  'Ka',
  'Ve',
  'Or',
  'Tha',
  'Ny',
  'Sol',
  'Dra',
  'Mi',
  'Zu',
  'Ae',
  'Rho',
  'Ish',
  'Bel',
  'Cy',
  'Hal',
  'Ju',
  'Ter',
  'Ul',
  'Ax',
  'Lo',
];
const B = [
  'ra',
  'lo',
  'ven',
  'di',
  'mar',
  'the',
  'ko',
  'sha',
  'ri',
  'nu',
  'pha',
  'tal',
  'go',
  'li',
  'zen',
];
const C = ['n', 's', 'th', 'x', 'ris', 'dor', 'a', 'us', 'on', 'eth', 'ia', 'm', 'ka', 'ne'];

export function properName(rng: Rng): string {
  const middle = rng.chance(0.55) ? rng.pick(B) : '';
  return rng.pick(A) + middle + rng.pick(C);
}

const STATION_FIRST = [
  'Halcyon',
  'Sidereal',
  'Backbeat',
  'Meridian',
  'Low Tide',
  'Copper',
  'Lantern',
  'Offworld',
  'Kestrel',
  'Second Sun',
  'Paper Moon',
  'Tangent',
  'Ninth Bar',
  'Static',
  'Long Echo',
  'Subwoofer',
  'Dead Reckoning',
  'Glasshouse',
  'Overdub',
  'Half Step',
  'Ballast',
  'White Label',
  'Night Shift',
  'Counterweight',
];
const STATION_LAST = [
  'Deck',
  'Exchange',
  'Yard',
  'Anchorage',
  'Works',
  'Terminal',
  'Platter',
  'Relay',
  'Dock',
  'Ring',
];
const OUTPOST_FIRST = [
  'Dust',
  'Tin Roof',
  'Cinder',
  'Marrow',
  'Good Luck',
  'Last Call',
  'Iron Lung',
  'Borealis',
  'Fallow',
  'Redline',
  'Quiet',
  'Longshadow',
  'Kiln',
  'Hard Vacuum',
  'Tallow',
  'Sump',
  'Gantry',
  'Salt',
];
const OUTPOST_LAST = [
  'Flats',
  'Camp',
  'Reach',
  'Landing',
  'Works',
  'Hollow',
  'Station',
  'Drift',
  'Basin',
  'Post',
];

export const stationName = (rng: Rng) => `${rng.pick(STATION_FIRST)} ${rng.pick(STATION_LAST)}`;
export const outpostName = (rng: Rng) => `${rng.pick(OUTPOST_FIRST)} ${rng.pick(OUTPOST_LAST)}`;

const CALL_FIRST = [
  'Moth',
  'Razor',
  'Ghost',
  'Cobalt',
  'Widow',
  'Jackal',
  'Saint',
  'Nail',
  'Rust',
  'Vandal',
  'Hex',
  'Mercy',
];
const CALL_LAST = [
  'Vega',
  'Okoro',
  'Lindqvist',
  'Rao',
  'Marchetti',
  'Sato',
  'Dusk',
  'Null',
  'Kade',
  'Bishop',
  'Ibarra',
  'Zhao',
];
export const pilotName = (rng: Rng) => `${rng.pick(CALL_FIRST)} ${rng.pick(CALL_LAST)}`;

const NUMERALS = [
  'I',
  'II',
  'III',
  'IV',
  'V',
  'VI',
  'VII',
  'VIII',
  'IX',
  'X',
  'XI',
  'XII',
  'XIII',
  'XIV',
];
export const roman = (n: number) => NUMERALS[n] ?? String(n + 1);
