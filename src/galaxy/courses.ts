import { Vector3 } from 'three';
import { Rng, hashString } from '../core/rng.ts';
import { latLon } from './latlon.ts';
import type { Body, CourseSpec, StarSystem } from './types.ts';

interface RealCourse {
  body: string;
  id: string;
  name: string;
  kind: CourseSpec['kind'];
  lat: number;
  lon: number;
  /** Degrees from north, clockwise. */
  heading: number;
  km: number;
  glow?: [number, number, number];
}

/** Courses on worlds people know, laid where the real maps show something like them. */
const SOL_COURSES: RealCourse[] = [
  {
    body: 'mars',
    id: 'noctis',
    name: 'Noctis Run',
    kind: 'canyon',
    lat: -12,
    lon: -97,
    heading: 80,
    km: 27,
  },
  {
    body: 'mars',
    id: 'nili',
    name: 'Nili Fossae',
    kind: 'canyon',
    lat: 21,
    lon: 76,
    heading: 35,
    km: 24,
  },
  {
    body: 'moon',
    id: 'marius',
    name: 'Marius Tube',
    kind: 'cave',
    lat: 14,
    lon: -56.8,
    heading: 20,
    km: 23,
    glow: [0.12, 0.75, 1],
  },
  {
    body: 'earth',
    id: 'narrows',
    name: 'Colorado Narrows',
    kind: 'canyon',
    lat: 36.2,
    lon: -112.3,
    heading: 275,
    km: 29,
  },
  {
    body: 'enceladus',
    id: 'damascus',
    name: 'Damascus Sulcus',
    kind: 'canyon',
    lat: -70,
    lon: 75,
    heading: 60,
    km: 22,
  },
  {
    body: 'europa',
    id: 'thera',
    name: 'Thera Vault',
    kind: 'cave',
    lat: -47,
    lon: -178,
    heading: 110,
    km: 20,
    glow: [0.35, 0.5, 1],
  },
];

const FIRST = [
  'Broken',
  'Hollow',
  'Long',
  'Red',
  'Silent',
  'Crooked',
  'Old',
  'Blind',
  'Iron',
  'Widow',
];
const OPEN = ['Narrows', 'Run', 'Gorge', 'Cut', 'Ravine', 'Teeth'];
const CLOSED = ['Gallery', 'Vault', 'Throat', 'Hall', 'Tube', 'Burrow'];
const GLOWS: [number, number, number][] = [
  [0.12, 0.75, 1],
  [1, 0.42, 0.12],
  [0.3, 1, 0.45],
  [0.8, 0.3, 1],
];

/** Gives some worlds a canyon or a cave to race through. Runs last, so nothing else changes. */
export function addCourses(system: StarSystem): void {
  for (const c of SOL_COURSES) {
    const body = system.bodies.find((b) => b.id === `sol/${c.body}`);
    body?.courses.push({
      id: `${body.id}/c-${c.id}`,
      name: c.name,
      kind: c.kind,
      dir: latLon(c.lat, c.lon),
      heading: (c.heading * Math.PI) / 180,
      length: c.km * 1000,
      seed: hashString(c.name),
      glow: c.glow,
      ice: body.kind === 'ice',
    });
  }
  if (system.bodies.some((b) => b.id.startsWith('sol/'))) return;
  let made = 0;
  for (const body of system.bodies) {
    if (made >= 2) break;
    const rng = new Rng(hashString(`${body.id}/course`));
    if (!suits(body) || !rng.chance(0.4)) continue;
    const kind = rng.chance(0.45) ? 'cave' : 'canyon';
    for (let tries = 0; tries < 12; tries++) {
      const dir = latLon(rng.gauss() * 22, rng.range(-180, 180));
      if (!clear(body, dir)) continue;
      const seed = rng.int(1, 1e9);
      body.courses.push({
        id: `${body.id}/c0`,
        name: `${rng.pick(FIRST)} ${rng.pick(kind === 'cave' ? CLOSED : OPEN)}`,
        kind,
        dir,
        heading: rng.range(0, Math.PI * 2),
        length: kind === 'cave' ? rng.range(18000, 24000) : rng.range(20000, 29000),
        seed,
        glow: kind === 'cave' ? rng.pick(GLOWS) : undefined,
        ice: body.kind === 'ice',
      });
      made++;
      break;
    }
  }
}

const suits = (b: Body) =>
  b.landable && b.terrain.seaLevel === undefined && b.radius > 40000 && b.temperature < 900;

/** Far enough from any settlement that neither spoils the other. */
const clear = (body: Body, dir: [number, number, number]) =>
  body.settlements.every(
    (s) => new Vector3(...s.dir).angleTo(new Vector3(...dir)) * body.radius > 40000,
  );
