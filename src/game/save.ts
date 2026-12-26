import type { Mission, Pressure } from './economy.ts';
import type { Wingman } from './crew.ts';
import type { Medal } from './records.ts';
import { SHIPS, UPGRADES, type CommodityId, type ShipId, type UpgradeId } from './data.ts';

export interface OwnedShip {
  id: ShipId;
  hull: number;
  fuel: number;
  missiles: number;
  cargo: Partial<Record<CommodityId, number>>;
  upgrades: Partial<Record<UpgradeId, number>>;
}

export type Whereabouts =
  | { kind: 'docked'; port: string }
  /** Wherever a jump into the system would end. */
  | { kind: 'arrival' }
  | {
      kind: 'space';
      /** Body the coordinates are relative to, or null for the star. */
      body: string | null;
      pos: [number, number, number];
      rot: [number, number, number, number];
      landed: boolean;
    };

export interface Profile {
  version: 2;
  callsign: string;
  credits: number;
  ships: OwnedShip[];
  active: ShipId;
  system: string;
  at: Whereabouts;
  missions: Mission[];
  /** Mission ids already taken or finished, so boards do not offer them again. */
  taken: string[];
  pressure: Pressure;
  visited: string[];
  landedOn: string[];
  tutorial: number;
  stats: {
    kills: number;
    mined: number;
    earned: number;
    lightYears: number;
    deaths: number;
    /** Signals answered. Missing in careers from before there were any. */
    signals?: number;
  };
  /** Hired wingmen, flying or resting. */
  crew?: Wingman[];
  /** Owed to the system patrol. Half of every payout goes there first. */
  fines?: number;
  /** Best medal won on each course, by its id. */
  medals?: Record<string, Medal>;
  /** Seconds in the pilot's seat. */
  played: number;
  savedAt: number;
}

const KEY = 'orion.profile.1';

export function newShip(id: ShipId): OwnedShip {
  return { id, hull: 1, fuel: 1, missiles: SHIPS[id].missiles, cargo: {}, upgrades: {} };
}

export function newProfile(callsign: string, system: string, port: string): Profile {
  return {
    version: 2,
    callsign,
    credits: 4200,
    ships: [newShip('mintaka')],
    active: 'mintaka',
    system,
    at: { kind: 'docked', port },
    missions: [],
    taken: [],
    pressure: {},
    visited: [system],
    landedOn: [],
    tutorial: 0,
    stats: { kills: 0, mined: 0, earned: 0, lightYears: 0, deaths: 0 },
    played: 0,
    savedAt: 0,
  };
}

export function loadProfile(): Profile | null {
  try {
    const text = localStorage.getItem(KEY);
    if (!text) return null;
    const p = JSON.parse(text) as Omit<Profile, 'version'> & { version: number };
    if (p.version === 1) {
      // Worlds were ten times larger then, so old coordinates mean nothing now.
      p.version = 2;
      if (p.at.kind === 'space') p.at = { kind: 'arrival' };
    }
    return p.version === 2 && p.ships.length ? (p as Profile) : null;
  } catch {
    return null;
  }
}

export function storeProfile(p: Profile): boolean {
  try {
    p.savedAt = Date.now();
    localStorage.setItem(KEY, JSON.stringify(p));
    return true;
  } catch {
    return false;
  }
}

export const activeShip = (p: Profile): OwnedShip => p.ships.find((s) => s.id === p.active)!;

export const cargoUsed = (s: OwnedShip): number =>
  Object.values(s.cargo).reduce((a, b) => a + (b ?? 0), 0);

export const upgradeFactor = (s: OwnedShip, id: UpgradeId): number =>
  1 + (s.upgrades[id] ?? 0) * UPGRADES[id].gain;

export const cargoSpace = (s: OwnedShip): number =>
  Math.round(SHIPS[s.id].cargo * upgradeFactor(s, 'hold'));

/** Contracts whose goods are in the hold. */
export const carries = (m: Mission): boolean => m.kind === 'haul' || m.kind === 'smuggle';

/** Units reserved by sealed freight contracts. */
export const freightUsed = (p: Profile): number =>
  p.missions.reduce((a, m) => a + (carries(m) ? (m.units ?? 0) : 0), 0);

export const holdFree = (p: Profile): number => {
  const s = activeShip(p);
  return Math.max(0, cargoSpace(s) - cargoUsed(s) - freightUsed(p));
};
