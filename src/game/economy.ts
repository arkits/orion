import { hash32, hashString, Rng } from '../core/rng.ts';
import { clamp } from '../core/math.ts';
import type { EconomyKind, StarSystem } from '../galaxy/types.ts';
import { COMMODITIES, COMMODITY_IDS, type CommodityId } from './data.ts';
import { pilotName } from '../galaxy/names.ts';

/** Somewhere that trades: an orbital station or a settlement on the ground. */
export interface Port {
  id: string;
  name: string;
  economy: EconomyKind;
  seed: number;
}

export interface Quote {
  id: CommodityId;
  /** What the port charges, or 0 when it has none to sell. */
  buy: number;
  /** What the port pays. */
  sell: number;
  stock: number;
  /** Price against the galactic average: -1 cheap .. 1 dear. */
  trend: number;
}

/** Prices drift between these windows. */
const WINDOW = 20 * 60;

/** Units the player has pushed into (+) or out of (-) a market, fading over an hour. */
export type Pressure = Record<string, Partial<Record<CommodityId, { units: number; at: number }>>>;

function pressureOf(all: Pressure, port: string, id: CommodityId, now: number): number {
  const p = all[port]?.[id];
  return p ? p.units * Math.exp(-(now - p.at) / 3600) : 0;
}

export function quote(port: Port, id: CommodityId, now: number, pressure: Pressure): Quote {
  const c = COMMODITIES[id];
  const makes = c.makers.includes(port.economy);
  const wants = c.buyers.includes(port.economy);
  const wave = (t: number) => new Rng(hash32(port.seed, hashString(id), t)).range(-1, 1);
  const t = now / WINDOW;
  const f = t - Math.floor(t);
  const drift = wave(Math.floor(t)) * (1 - f) + wave(Math.floor(t) + 1) * f;
  const pushed = pressureOf(pressure, port.id, id, now);
  const depth = 260 / Math.sqrt(c.price / 30);
  const level = (makes ? 0.72 : wants ? 1.34 : 1) * (1 + drift * 0.11);
  const mid = c.price * level * clamp(1 - (pushed / depth) * 0.45, 0.35, 1.9);
  const stock = makes
    ? Math.max(0, Math.round(depth * (1.1 + drift * 0.4) + pushed))
    : wants
      ? 0
      : 0;
  const some = !makes && !wants && !c.mined && wave(7) > 0.2;
  return {
    id,
    buy: makes || some ? Math.max(1, Math.round(mid * 1.04)) : 0,
    sell: Math.max(1, Math.round(mid * 0.95)),
    stock: some ? Math.max(0, Math.round(depth * 0.3 + pushed)) : stock,
    trend: clamp((mid / c.price - 1) * 2, -1, 1),
  };
}

export const market = (port: Port, now: number, pressure: Pressure): Quote[] =>
  COMMODITY_IDS.map((id) => quote(port, id, now, pressure));

export function pushMarket(
  all: Pressure,
  port: string,
  id: CommodityId,
  units: number,
  now: number,
): void {
  const held = pressureOf(all, port, id, now);
  (all[port] ??= {})[id] = { units: held + units, at: now };
}

export type MissionKind = 'haul' | 'bounty' | 'ore' | 'survey' | 'smuggle' | 'convoy' | 'recover';

export interface Mission {
  id: string;
  kind: MissionKind;
  title: string;
  text: string;
  client: string;
  reward: number;
  /** System the work is in. */
  system: string;
  /** Port that pays out, when it is not automatic. */
  origin: string;
  originName: string;
  target: string;
  targetName: string;
  commodity?: CommodityId;
  units?: number;
  kills?: number;
  done: number;
}

export function portsOf(system: StarSystem): Port[] {
  return [...system.stations, ...system.bodies.flatMap((b) => b.settlements)];
}

/** Jobs on the board at a port. The board changes every window. */
export function missionBoard(system: StarSystem, port: Port, now: number): Mission[] {
  const window = Math.floor(now / (WINDOW * 1.5));
  const rng = new Rng(hash32(port.seed, window, 991));
  const others = portsOf(system).filter((p) => p.id !== port.id);
  const out: Mission[] = [];
  const base = (kind: MissionKind, i: number) => ({
    id: `${port.id}#${window}.${i}`,
    kind,
    client: pilotName(rng),
    system: system.star.id,
    origin: port.id,
    originName: port.name,
    done: 0,
  });
  for (let i = 0; i < 6; i++) {
    const roll = i < 1 ? 0 : i === 1 ? 0.5 : i === 2 ? 0.75 : i === 3 ? 0.95 : rng.next();
    if (roll < 0.42 && others.length) {
      const to = rng.pick(others);
      const goods = COMMODITY_IDS.filter((c) => !COMMODITIES[c].mined);
      const commodity = rng.pick(goods);
      const units = rng.int(3, 11);
      out.push({
        ...base('haul', i),
        title: `${units} ${COMMODITIES[commodity].name.toLowerCase()} to ${to.name}`,
        text: `Sealed freight, already on the dock. Take it to ${to.name} and hand it over. The hold space is your problem.`,
        reward:
          Math.round((900 + units * 210 + COMMODITIES[commodity].price * units * 0.35) / 10) * 10,
        target: to.id,
        targetName: to.name,
        commodity,
        units,
      });
    } else if (roll < 0.7 && (system.fields.length || system.bodies.length)) {
      const field = system.fields.length ? rng.pick(system.fields) : null;
      const kills = rng.int(2, 5);
      const where = field ?? rng.pick(system.bodies);
      out.push({
        ...base('bounty', i),
        title: `${kills} raiders near ${where.name}`,
        text: `They have been stripping haulers around ${where.name}. Any raider you destroy in this system counts.`,
        reward: kills * rng.int(120, 170) * 10,
        target: where.id,
        targetName: where.name,
        kills,
      });
    } else if (roll < 0.9) {
      const commodity = rng.pick([
        'ferrite',
        'cobalt',
        'ice',
        'quartz',
        'platinum',
      ] as CommodityId[]);
      const units = rng.int(4, 12);
      out.push({
        ...base('ore', i),
        title: `${units} ${COMMODITIES[commodity].name.toLowerCase()}, freshly mined`,
        text: `Our own supply fell through. Dig it, buy it, we do not ask. Bring it to ${port.name}.`,
        reward: Math.round((600 + COMMODITIES[commodity].price * units * 2.1) / 10) * 10,
        target: port.id,
        targetName: port.name,
        commodity,
        units,
      });
    } else {
      const lands = system.bodies.filter((b) => b.landable && !b.settlements.length);
      if (!lands.length) continue;
      const body = rng.pick(lands);
      out.push({
        ...base('survey', i),
        title: `Set foot on ${body.name}`,
        text: `The cartographers want boots on ${body.name}. Land anywhere, step outside, and the scan files itself.`,
        reward: rng.int(180, 420) * 10,
        target: body.id,
        targetName: body.name,
      });
    }
  }
  // Longer work, with choices along the way. Two of the three at a time.
  const spare = rng.int(0, 2);
  const stops = system.stations.filter((s) => s.id !== port.id);
  if (others.length && spare !== 0) {
    const to = rng.pick(others);
    const units = rng.int(3, 7);
    out.push({
      ...base('smuggle', 6),
      title: `${units} unmarked crates to ${to.name}`,
      text: `No manifest, no questions. Patrols stop ships on the way in to ${to.name}, so have an answer ready.`,
      reward: rng.int(380, 640) * 10,
      target: to.id,
      targetName: to.name,
      units,
    });
  }
  if (stops.length && system.stations.some((s) => s.id === port.id) && spare !== 1) {
    const to = rng.pick(stops);
    out.push({
      ...base('convoy', 7),
      title: `See a convoy to ${to.name}`,
      text: `Three freighters are waiting outside ${port.name}. Meet them, pick the route, and keep them alive. Every ship that makes it adds to the pay.`,
      reward: rng.int(720, 980) * 10,
      target: to.id,
      targetName: to.name,
      units: 3,
    });
  }
  if (system.bodies.length && spare !== 2) {
    const where = rng.pick(system.bodies);
    out.push({
      ...base('recover', 8),
      title: `Flight recorder lost near ${where.name}`,
      text: `A ship broke up over ${where.name}. Bring its recorder back to ${port.name}. Others are looking for it too.`,
      reward: rng.int(300, 460) * 10,
      target: where.id,
      targetName: where.name,
    });
  }
  return out;
}
