import type { CutParams } from '../galaxy/types.ts';
import type { ShipId } from './data.ts';

/** The best run over one course in one ship. */
export interface CourseBest {
  time: number;
  splits: number[];
  /** Five samples a second: place along the line, to the side, above the floor, and attitude. */
  ghost: number[];
}

export type Medal = 0 | 1 | 2 | 3;
export const MEDAL_NAMES = ['', 'Bronze', 'Silver', 'Gold'] as const;
/** What the board pays the first time each is won. Better ones pay the difference. */
export const MEDAL_PAY = [0, 1500, 3000, 6000] as const;
/** Times that earn bronze, silver and gold, as shares of the target. */
const LIMITS = [1.6, 1.25, 1] as const;

const KEY = 'orion.courses.1';
type Store = Record<string, Partial<Record<ShipId, CourseBest>>>;

function read(): Store {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Store;
  } catch {
    return {};
  }
}

export const courseBest = (course: string, ship: ShipId): CourseBest | null =>
  read()[course]?.[ship] ?? null;

/** Every best time over a course, by ship. */
export const courseBests = (course: string): Partial<Record<ShipId, CourseBest>> =>
  read()[course] ?? {};

/** Keeps a run if it is the fastest yet; true when it was. */
export function keepCourse(course: string, ship: ShipId, run: CourseBest): boolean {
  const all = read();
  const old = all[course]?.[ship];
  if (old && old.time <= run.time) return false;
  all[course] = { ...all[course], [ship]: run };
  try {
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    // A full or blocked store only costs the record.
  }
  return true;
}

export const medalFor = (time: number, par: number): Medal =>
  time <= par * LIMITS[2] ? 3 : time <= par * LIMITS[1] ? 2 : time <= par * LIMITS[0] ? 1 : 0;
export const medalTime = (medal: Medal, par: number): number =>
  medal ? par * LIMITS[medal - 1]! : Infinity;

/** How much of a ship's boost speed and turn rate gold asks for. */
const TOP = { canyon: 0.5, cave: 0.4 } as const;
const GRIP = 0.26;

/**
 * The time a good pilot needs over a course: as fast as the ship goes on the straights, as
 * slowly as it must through the bends, and no faster in between than it can change speed.
 */
export function parTime(
  cut: Pick<CutParams, 'kind' | 'dirs' | 'step'>,
  from: number,
  to: number,
  ship: { boost: number; accel: number; turn: readonly [number, number, number] },
): number {
  const { dirs, step } = cut;
  const n = dirs.length / 3;
  const way = (i: number) => {
    const a = Math.max(0, i - 1) * 3;
    const b = Math.min(n - 1, i + 1) * 3;
    const v = [0, 1, 2].map((k) => dirs[b + k]! - dirs[a + k]!);
    const l = Math.hypot(...v);
    return v.map((x) => x / l);
  };
  const speed: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = way(Math.max(0, i - 2));
    const b = way(Math.min(n - 1, i + 2));
    const bend = Math.acos(Math.min(1, a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!)) / (4 * step);
    speed.push(Math.min(ship.boost * TOP[cut.kind], (ship.turn[0] * GRIP) / Math.max(bend, 1e-6)));
  }
  const pull = 2 * ship.accel * 2.4 * step;
  for (let i = 1; i < n; i++) speed[i] = Math.min(speed[i]!, Math.sqrt(speed[i - 1]! ** 2 + pull));
  for (let i = n - 2; i >= 0; i--)
    speed[i] = Math.min(speed[i]!, Math.sqrt(speed[i + 1]! ** 2 + pull));
  let time = 0;
  for (let u = from; u < to; u += 0.25) {
    const i = Math.min(n - 2, Math.floor(u));
    time += (step * 0.25) / (speed[i]! + (speed[i + 1]! - speed[i]!) * (u - i));
  }
  return time;
}
