import type { EconomyKind } from '../galaxy/types.ts';

export type ShipId = 'mintaka' | 'alnitak' | 'alnilam';

export interface ShipSpec {
  id: ShipId;
  name: string;
  role: string;
  maker: string;
  blurb: string;
  /** The livery colour, also used by its instruments. */
  color: string;
  price: number;
  hull: number;
  shield: number;
  /** Shield points per second once it recovers. */
  recharge: number;
  /** Combat and boost speed, m/s. */
  speed: number;
  boost: number;
  /** Forward and sideways acceleration, m/s2. */
  accel: number;
  strafe: number;
  /** Pitch, yaw, roll rates in rad/s. */
  turn: [number, number, number];
  /** How quickly it reaches those rates. */
  agility: number;
  cargo: number;
  damage: number;
  fireRate: number;
  missiles: number;
  /** Laser power against rock. */
  mining: number;
  /** Light years on a full tank. */
  jumpRange: number;
  /** Third-person camera distance and height. */
  camera: [number, number];
  /** Metres the pilot sits above the modelled eye point, to see over the dash. */
  eye: number;
}

export const SHIPS: Record<ShipId, ShipSpec> = {
  mintaka: {
    id: 'mintaka',
    name: 'MINTAKA',
    role: 'Light multirole',
    maker: 'Belt Works',
    blurb:
      'A one-seat courier with teeth. Quick to turn, cheap to run, and small enough to land where the charts say you cannot.',
    color: '#d4ff3a',
    price: 48000,
    hull: 110,
    shield: 130,
    recharge: 9,
    speed: 340,
    boost: 1400,
    accel: 95,
    strafe: 52,
    turn: [1.25, 0.8, 2.6],
    agility: 5.2,
    cargo: 12,
    damage: 11,
    fireRate: 7,
    missiles: 4,
    mining: 1,
    jumpRange: 2400,
    camera: [21, 5.2],
    eye: 0.16,
  },
  alnitak: {
    id: 'alnitak',
    name: 'ALNITAK',
    role: 'Heavy fighter',
    maker: 'Belt Works',
    blurb:
      'Four cannons on a flying wing and eight missiles under it. Built for the people who go looking for trouble and expect to be paid for it.',
    color: '#ff3b22',
    price: 186000,
    hull: 260,
    shield: 280,
    recharge: 14,
    speed: 380,
    boost: 1600,
    accel: 105,
    strafe: 56,
    turn: [1.05, 0.7, 2.1],
    agility: 4.2,
    cargo: 16,
    damage: 13,
    fireRate: 11,
    missiles: 8,
    mining: 1,
    jumpRange: 1800,
    camera: [40, 10],
    eye: 0.05,
  },
  alnilam: {
    id: 'alnilam',
    name: 'ALNILAM',
    role: 'Deep hauler and miner',
    maker: 'Belt Works',
    blurb:
      'Ninety-six units of cargo, a prospecting laser in the chin and enough fuel to see the far side of the galaxy. Turns like a building.',
    color: '#ffb000',
    price: 342000,
    hull: 460,
    shield: 360,
    recharge: 16,
    speed: 260,
    boost: 1050,
    accel: 58,
    strafe: 32,
    turn: [0.55, 0.42, 1.0],
    agility: 2.6,
    cargo: 96,
    damage: 16,
    fireRate: 5,
    missiles: 6,
    mining: 3,
    jumpRange: 26000,
    camera: [56, 15],
    eye: 0.16,
  },
};

export const SHIP_IDS = Object.keys(SHIPS) as ShipId[];

export type UpgradeId = 'shield' | 'guns' | 'engine' | 'drive' | 'hold' | 'laser';

export interface UpgradeSpec {
  id: UpgradeId;
  name: string;
  effect: string;
  /** Price of level one; each level costs 2.4 times the last. */
  price: number;
  /** Fraction added per level. */
  gain: number;
}

export const UPGRADES: Record<UpgradeId, UpgradeSpec> = {
  shield: { id: 'shield', name: 'Shield coil', effect: 'shield strength', price: 6200, gain: 0.25 },
  guns: { id: 'guns', name: 'Cannon tuning', effect: 'gun damage', price: 7400, gain: 0.2 },
  engine: {
    id: 'engine',
    name: 'Thruster stage',
    effect: 'speed and turn',
    price: 5800,
    gain: 0.12,
  },
  drive: { id: 'drive', name: 'Fold drive', effect: 'jump range', price: 9800, gain: 0.8 },
  hold: { id: 'hold', name: 'Hold racking', effect: 'cargo space', price: 5200, gain: 0.34 },
  laser: { id: 'laser', name: 'Mining emitter', effect: 'laser power', price: 4800, gain: 0.4 },
};
export const UPGRADE_IDS = Object.keys(UPGRADES) as UpgradeId[];
export const MAX_UPGRADE = 3;
export const upgradePrice = (id: UpgradeId, level: number) =>
  Math.round((UPGRADES[id].price * 2.4 ** level) / 50) * 50;

export type CommodityId =
  | 'ferrite'
  | 'cobalt'
  | 'platinum'
  | 'iridium'
  | 'ice'
  | 'helium3'
  | 'quartz'
  | 'voidglass'
  | 'food'
  | 'polymers'
  | 'alloy'
  | 'machinery'
  | 'electronics'
  | 'medicine'
  | 'fuelcells'
  | 'munitions'
  | 'synths';

export interface Commodity {
  id: CommodityId;
  name: string;
  code: string;
  price: number;
  mined: boolean;
  makers: EconomyKind[];
  buyers: EconomyKind[];
}

const goods: [CommodityId, string, string, number, boolean, EconomyKind[], EconomyKind[]][] = [
  ['ferrite', 'Ferrite', 'FER', 32, true, ['mining'], ['refinery', 'industrial']],
  ['cobalt', 'Cobalt', 'COB', 84, true, ['mining'], ['refinery', 'hightech']],
  ['platinum', 'Platinum', 'PLT', 270, true, ['mining'], ['refinery', 'hightech', 'industrial']],
  ['iridium', 'Iridium', 'IRI', 430, true, [], ['refinery', 'hightech', 'military']],
  ['ice', 'Water ice', 'ICE', 24, true, ['mining', 'frontier'], ['agricultural', 'military']],
  ['helium3', 'Helium-3', 'HE3', 128, true, ['mining'], ['refinery', 'military']],
  ['quartz', 'Resonant quartz', 'QTZ', 104, true, [], ['hightech', 'industrial']],
  ['voidglass', 'Voidglass', 'VGL', 1280, true, [], ['hightech', 'military']],
  ['food', 'Provisions', 'PRV', 38, false, ['agricultural'], ['mining', 'frontier', 'military']],
  ['polymers', 'Polymers', 'PLY', 66, false, ['refinery'], ['industrial', 'hightech']],
  ['alloy', 'Hull alloy', 'ALY', 92, false, ['refinery'], ['industrial', 'military']],
  [
    'machinery',
    'Machinery',
    'MCH',
    172,
    false,
    ['industrial'],
    ['mining', 'agricultural', 'frontier'],
  ],
  [
    'electronics',
    'Electronics',
    'ELC',
    248,
    false,
    ['hightech'],
    ['industrial', 'military', 'frontier'],
  ],
  [
    'medicine',
    'Medicine',
    'MED',
    325,
    false,
    ['hightech', 'agricultural'],
    ['mining', 'frontier', 'military'],
  ],
  [
    'fuelcells',
    'Fuel cells',
    'FCL',
    114,
    false,
    ['refinery'],
    ['mining', 'frontier', 'agricultural'],
  ],
  [
    'munitions',
    'Munitions',
    'MUN',
    295,
    false,
    ['industrial', 'military'],
    ['frontier', 'military'],
  ],
  [
    'synths',
    'Modular synths',
    'SYN',
    540,
    false,
    ['hightech'],
    ['frontier', 'agricultural', 'mining'],
  ],
];

export const COMMODITIES = Object.fromEntries(
  goods.map(([id, name, code, price, mined, makers, buyers]) => [
    id,
    { id, name, code, price, mined, makers, buyers },
  ]),
) as Record<CommodityId, Commodity>;
export const COMMODITY_IDS = goods.map((g) => g[0]);

export const ECONOMY_NAMES: Record<EconomyKind, string> = {
  mining: 'Extraction',
  refinery: 'Refining',
  agricultural: 'Agriculture',
  industrial: 'Heavy industry',
  hightech: 'High technology',
  military: 'Fleet yard',
  frontier: 'Frontier supply',
};

/** What a rock of each mineral kind yields. */
export const ORE_YIELD: Record<string, [CommodityId, number][]> = {
  metal: [
    ['ferrite', 6],
    ['cobalt', 3],
    ['platinum', 1.3],
    ['iridium', 0.35],
  ],
  ice: [
    ['ice', 6],
    ['helium3', 2],
  ],
  crystal: [
    ['quartz', 5],
    ['cobalt', 1],
  ],
  exotic: [
    ['voidglass', 1],
    ['iridium', 1.4],
  ],
};
export type OreKind = 'metal' | 'ice' | 'crystal' | 'exotic';
export const ORE_COLORS: Record<OreKind, string> = {
  metal: '#ffb45c',
  ice: '#9fe7ff',
  crystal: '#d4ff3a',
  exotic: '#ff4fd8',
};
export const ORE_NAMES: Record<OreKind, string> = {
  metal: 'Metallic',
  ice: 'Volatiles',
  crystal: 'Crystalline',
  exotic: 'Exotic',
};
