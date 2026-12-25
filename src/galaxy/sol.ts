import type { BodyKind, EconomyKind } from './types.ts';

/** Keplerian elements at J2000 with rates per century: a (AU), e, I, L, long. of perihelion, node. JPL, 1800-2050. */
type Elements = [number, number, number, number, number, number];

export interface SolBody {
  id: string;
  name: string;
  kind: BodyKind;
  parent?: string;
  /** Kilometres. */
  radius: number;
  mass: number;
  elements?: Elements;
  rates?: Elements;
  /** Kilometres and degrees, for moons. */
  orbitKm?: number;
  phase?: number;
  inclination?: number;
  tilt: number;
  temperature: number;
  heightmap?: string;
  colorMap?: string;
  blurb: string;
  settlements?: { name: string; lat: number; lon: number; economy: EconomyKind }[];
  stations?: { name: string; altitude: number; economy: EconomyKind }[];
}

export const SOL_BODIES: SolBody[] = [
  {
    id: 'mercury',
    name: 'Mercury',
    kind: 'barren',
    radius: 2439.7,
    mass: 3.301e23,
    tilt: 0.03,
    temperature: 440,
    colorMap: 'mercury',
    elements: [0.38709927, 0.20563593, 7.00497902, 252.2503235, 77.45779628, 48.33076593],
    rates: [0.00000037, 0.00001906, -0.00594749, 149472.67411175, 0.16047689, -0.12534081],
    blurb:
      'Iron heart under a cratered skin. Smelters chase the terminator to stay out of the glare.',
    settlements: [{ name: 'Terminator Works', lat: 5, lon: 40, economy: 'refinery' }],
  },
  {
    id: 'venus',
    name: 'Venus',
    kind: 'toxic',
    radius: 6051.8,
    mass: 4.867e24,
    tilt: 177.4,
    temperature: 737,
    colorMap: 'venus',
    elements: [0.72333566, 0.00677672, 3.39467605, 181.9790995, 131.60246718, 76.67984255],
    rates: [0.0000039, -0.00004107, -0.0007889, 58517.81538729, 0.00268329, -0.27769418],
    blurb: 'Ninety atmospheres of carbon dioxide under sulphuric cloud. Bring a very good hull.',
    stations: [{ name: 'Cloudbreak Relay', altitude: 900, economy: 'hightech' }],
  },
  {
    id: 'earth',
    name: 'Earth',
    kind: 'terran',
    radius: 6371,
    mass: 5.972e24,
    tilt: 23.44,
    temperature: 288,
    heightmap: 'earth',
    colorMap: 'earth',
    elements: [1.00000261, 0.01671123, -0.00001531, 100.46457166, 102.93768193, 0],
    rates: [0.00000562, -0.00004392, -0.01294668, 35999.37244981, 0.32327364, 0],
    blurb:
      'Home. Eleven billion people, one ocean, and the only decent coffee within four light years.',
    settlements: [
      { name: 'Sahara Launch Complex', lat: 23.4, lon: 12.1, economy: 'industrial' },
      { name: 'Ladakh High Port', lat: 34.1, lon: 77.6, economy: 'hightech' },
      { name: 'Atacama Field', lat: -23.0, lon: -68.4, economy: 'agricultural' },
    ],
    stations: [{ name: 'Halcyon Deck', altitude: 620, economy: 'hightech' }],
  },
  {
    id: 'moon',
    name: 'Moon',
    kind: 'barren',
    parent: 'earth',
    radius: 1737.4,
    mass: 7.342e22,
    orbitKm: 384400,
    phase: 40,
    inclination: 5.1,
    tilt: 6.7,
    temperature: 250,
    heightmap: 'moon',
    colorMap: 'moon',
    blurb: 'Regolith, helium-3 and the oldest boot prints in space.',
    settlements: [
      { name: 'Tranquility Base', lat: 0.67, lon: 23.47, economy: 'mining' },
      { name: 'Shackleton Rim', lat: -88.6, lon: 10, economy: 'refinery' },
    ],
  },
  {
    id: 'mars',
    name: 'Mars',
    kind: 'desert',
    radius: 3389.5,
    mass: 6.417e23,
    tilt: 25.19,
    temperature: 210,
    heightmap: 'mars',
    colorMap: 'mars',
    elements: [1.52371034, 0.0933941, 1.84969142, -4.55343205, -23.94362959, 49.55953891],
    rates: [0.00001847, 0.00007882, -0.00813131, 19140.30268499, 0.44441088, -0.29257343],
    blurb: 'Two centuries of domes and dust storms. Olympus Mons still makes pilots go quiet.',
    settlements: [
      { name: 'Coprates Landing', lat: -12.2, lon: -63.5, economy: 'industrial' },
      { name: 'Pavonis Works', lat: 1.2, lon: -110.4, economy: 'mining' },
      { name: 'Jezero Post', lat: 18.4, lon: 77.6, economy: 'agricultural' },
    ],
    stations: [{ name: 'Areo Exchange', altitude: 520, economy: 'industrial' }],
  },
  {
    id: 'ceres',
    name: 'Ceres',
    kind: 'ice',
    radius: 469.7,
    mass: 9.38e20,
    tilt: 4,
    temperature: 168,
    elements: [2.7691652, 0.0760091, 10.59407, 153.9032, 154.00277, 80.30553],
    rates: [0, 0, 0, 7819.0, 0, 0],
    blurb: 'Belt capital. Salt flats, ice mines and an exchange that never closes.',
    settlements: [{ name: 'Occator Yard', lat: 19.8, lon: -120.7, economy: 'mining' }],
    stations: [{ name: 'Ballast Yard', altitude: 90, economy: 'refinery' }],
  },
  {
    id: 'jupiter',
    name: 'Jupiter',
    kind: 'gas',
    radius: 69911,
    mass: 1.898e27,
    tilt: 3.13,
    temperature: 165,
    colorMap: 'jupiter',
    elements: [5.202887, 0.04838624, 1.30439695, 34.39644051, 14.72847983, 100.47390909],
    rates: [-0.00011607, -0.00013253, -0.00183714, 3034.74612775, 0.21252668, 0.20469106],
    blurb:
      'Three hundred Earths of weather. The Red Spot has been raging since before the telescope.',
  },
  {
    id: 'io',
    name: 'Io',
    kind: 'lava',
    parent: 'jupiter',
    radius: 1821.6,
    mass: 8.93e22,
    orbitKm: 421700,
    phase: 20,
    tilt: 0,
    temperature: 130,
    blurb: 'The most volcanic ground in the system, squeezed by Jupiter every 42 hours.',
  },
  {
    id: 'europa',
    name: 'Europa',
    kind: 'ice',
    parent: 'jupiter',
    radius: 1560.8,
    mass: 4.8e22,
    orbitKm: 671100,
    phase: 130,
    tilt: 0.1,
    temperature: 102,
    blurb: 'A cracked ice shell over a hundred kilometres of dark ocean.',
    settlements: [{ name: 'Conamara Hollow', lat: 9, lon: 86, economy: 'hightech' }],
  },
  {
    id: 'ganymede',
    name: 'Ganymede',
    kind: 'barren',
    parent: 'jupiter',
    radius: 2634.1,
    mass: 1.48e23,
    orbitKm: 1070400,
    phase: 230,
    tilt: 0.2,
    temperature: 110,
    blurb: 'Bigger than Mercury, with a magnetic field of its own.',
    stations: [{ name: 'Backbeat Anchorage', altitude: 400, economy: 'military' }],
  },
  {
    id: 'callisto',
    name: 'Callisto',
    kind: 'barren',
    parent: 'jupiter',
    radius: 2410.3,
    mass: 1.076e23,
    orbitKm: 1882700,
    phase: 310,
    tilt: 0,
    temperature: 134,
    blurb: 'Craters on top of craters. Outside the worst radiation, so people live here.',
    settlements: [{ name: 'Valhalla Reach', lat: 14, lon: -56, economy: 'mining' }],
  },
  {
    id: 'saturn',
    name: 'Saturn',
    kind: 'gas',
    radius: 58232,
    mass: 5.683e26,
    tilt: 26.73,
    temperature: 134,
    colorMap: 'saturn',
    elements: [9.53667594, 0.05386179, 2.48599187, 49.95424423, 92.59887831, 113.66242448],
    rates: [-0.0012506, -0.00050991, 0.00193609, 1222.49362201, -0.41897216, -0.28867794],
    blurb: 'Rings a quarter of a million kilometres wide and, in places, ten metres thick.',
    stations: [{ name: 'Paper Moon Platter', altitude: 52000, economy: 'refinery' }],
  },
  {
    id: 'enceladus',
    name: 'Enceladus',
    kind: 'ice',
    parent: 'saturn',
    radius: 252.1,
    mass: 1.08e20,
    orbitKm: 237948,
    phase: 75,
    tilt: 0,
    temperature: 75,
    blurb: 'Vents its ocean into space. Fly through the plume, taste the sea.',
  },
  {
    id: 'rhea',
    name: 'Rhea',
    kind: 'ice',
    parent: 'saturn',
    radius: 763.8,
    mass: 2.3e21,
    orbitKm: 527108,
    phase: 200,
    tilt: 0,
    temperature: 76,
    blurb: 'Bright, battered and very quiet.',
  },
  {
    id: 'titan',
    name: 'Titan',
    kind: 'toxic',
    parent: 'saturn',
    radius: 2574.7,
    mass: 1.345e23,
    orbitKm: 1221870,
    phase: 290,
    tilt: 0.3,
    temperature: 94,
    blurb:
      'Methane rain on methane seas under an orange sky. You could fly here with strapped-on wings.',
    settlements: [{ name: 'Kraken Terminal', lat: 62, lon: 50, economy: 'refinery' }],
  },
  {
    id: 'iapetus',
    name: 'Iapetus',
    kind: 'ice',
    parent: 'saturn',
    radius: 734.5,
    mass: 1.8e21,
    orbitKm: 3560820,
    phase: 20,
    inclination: 15.5,
    tilt: 0,
    temperature: 110,
    blurb: 'Half black, half white, with a wall of mountains along the equator.',
  },
  {
    id: 'uranus',
    name: 'Uranus',
    kind: 'icegiant',
    radius: 25362,
    mass: 8.681e25,
    tilt: 97.77,
    temperature: 76,
    colorMap: 'uranus',
    elements: [19.18916464, 0.04725744, 0.77263783, 313.23810451, 170.9542763, 74.01692503],
    rates: [-0.00196176, -0.00004397, -0.00242939, 428.48202785, 0.40805281, 0.04240589],
    blurb: 'Knocked on its side long ago and never got up.',
  },
  {
    id: 'titania',
    name: 'Titania',
    kind: 'ice',
    parent: 'uranus',
    radius: 788.4,
    mass: 3.4e21,
    orbitKm: 435910,
    phase: 140,
    tilt: 0,
    temperature: 70,
    blurb: 'Canyons wider than countries.',
  },
  {
    id: 'neptune',
    name: 'Neptune',
    kind: 'icegiant',
    radius: 24622,
    mass: 1.024e26,
    tilt: 28.32,
    temperature: 72,
    colorMap: 'neptune',
    elements: [30.06992276, 0.00859048, 1.77004347, -55.12002969, 44.96476227, 131.78422574],
    rates: [0.00026291, 0.00005105, 0.00035372, 218.45945325, -0.32241464, -0.00508664],
    blurb: 'Supersonic winds in the dark. The Sun is only a very bright star out here.',
  },
  {
    id: 'triton',
    name: 'Triton',
    kind: 'ice',
    parent: 'neptune',
    radius: 1353.4,
    mass: 2.14e22,
    orbitKm: 354759,
    phase: 60,
    inclination: 157,
    tilt: 0,
    temperature: 38,
    blurb: 'A captured world going round the wrong way, with nitrogen geysers.',
    settlements: [{ name: 'Last Call Post', lat: -30, lon: 20, economy: 'frontier' }],
  },
  {
    id: 'pluto',
    name: 'Pluto',
    kind: 'ice',
    radius: 1188.3,
    mass: 1.303e22,
    tilt: 122.5,
    temperature: 44,
    elements: [39.48211675, 0.2488273, 17.14001206, 238.92903833, 224.06891629, 110.30393684],
    rates: [-0.00031596, 0.0000517, 0.00004818, 145.20780515, -0.04062942, -0.01183482],
    blurb: 'Still a planet to everyone who has landed on it.',
  },
  {
    id: 'charon',
    name: 'Charon',
    kind: 'ice',
    parent: 'pluto',
    radius: 606,
    mass: 1.586e21,
    orbitKm: 19591,
    phase: 100,
    tilt: 0,
    temperature: 53,
    blurb: 'Locked face to face with Pluto, eight Plutos away.',
  },
];

const RAD = Math.PI / 180;

/** Heliocentric ecliptic position in AU for a Julian date. */
export function keplerPosition(
  e0: Elements,
  rates: Elements,
  julianDate: number,
): [number, number, number] {
  const t = (julianDate - 2451545) / 36525;
  const [a, e, inc, L, peri, node] = e0.map((v, i) => v + rates[i]! * t) as Elements;
  let m = ((L - peri) % 360) * RAD;
  if (m > Math.PI) m -= Math.PI * 2;
  let E = m;
  for (let i = 0; i < 8; i++) E -= (E - e * Math.sin(E) - m) / (1 - e * Math.cos(E));
  const px = a * (Math.cos(E) - e);
  const py = a * Math.sqrt(1 - e * e) * Math.sin(E);
  const w = (peri - node) * RAD;
  const O = node * RAD;
  const i = inc * RAD;
  const cw = Math.cos(w);
  const sw = Math.sin(w);
  const cO = Math.cos(O);
  const sO = Math.sin(O);
  const ci = Math.cos(i);
  const si = Math.sin(i);
  return [
    (cw * cO - sw * sO * ci) * px + (-sw * cO - cw * sO * ci) * py,
    (cw * sO + sw * cO * ci) * px + (-sw * sO + cw * cO * ci) * py,
    sw * si * px + cw * si * py,
  ];
}

export const julianDate = (ms: number) => ms / 86400000 + 2440587.5;
