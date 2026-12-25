import { Matrix4, Quaternion, Vector3 } from 'three';
import { AU, G, clamp } from '../core/math.ts';
import { Rng, hashString } from '../core/rng.ts';
import { EARTH_AIR, makeAtmosphere, makeClouds, makeTerrain } from './bodies.ts';
import { SGR_A_ID, SOL_ID, starDistance, type ExoplanetRow } from './catalog.ts';
import { SUN } from './density.ts';
import { outpostName, properName, roman, stationName } from './names.ts';
import { compress } from './scale.ts';
import { SOL_BODIES, julianDate, keplerPosition } from './sol.ts';
import { luminosity, starColor, starMass, starRadius } from './startypes.ts';
import type {
  AsteroidField,
  Body,
  BodyKind,
  EconomyKind,
  Settlement,
  StarRef,
  StarSystem,
  Station,
} from './types.ts';

const SUN_RADIUS = 6.957e8;
const EARTH_RADIUS = 6.371e6;
const EARTH_MASS = 5.972e24;
const UP = new Vector3(0, 1, 0);

/** Unit vector in body axes. Longitude grows eastward; the prime meridian is +X. */
export function latLon(lat: number, lon: number): [number, number, number] {
  const a = (lat * Math.PI) / 180;
  const o = (lon * Math.PI) / 180;
  return [Math.cos(a) * Math.cos(o), Math.sin(a), -Math.cos(a) * Math.sin(o)];
}

/** Rotation that takes galactic axes (game frame) to ecliptic axes (Y toward the ecliptic pole). */
function eclipticSky(): Quaternion {
  const eps = 23.4392911 * (Math.PI / 180);
  // Rows of J2000 equatorial -> galactic, i.e. columns of galactic -> equatorial.
  const g = [
    [-0.0548755604, -0.8734370902, -0.4838350155],
    [0.4941094279, -0.44482963, 0.7469822445],
    [-0.867666149, -0.1980763734, 0.4559837762],
  ];
  const toScene = (gx: number, gy: number, gz: number): Vector3 => {
    const x = g[0]![0]! * gx + g[1]![0]! * gy + g[2]![0]! * gz;
    const y = g[0]![1]! * gx + g[1]![1]! * gy + g[2]![1]! * gz;
    const z = g[0]![2]! * gx + g[1]![2]! * gy + g[2]![2]! * gz;
    const ey = y * Math.cos(eps) + z * Math.sin(eps);
    const ez = -y * Math.sin(eps) + z * Math.cos(eps);
    return new Vector3(x, ez, -ey);
  };
  // Game axes: X = galactic x, Y = galactic z, Z = minus galactic y.
  const m = new Matrix4().makeBasis(toScene(1, 0, 0), toScene(0, 0, 1), toScene(0, -1, 0));
  return new Quaternion().setFromRotationMatrix(m);
}

const PREFERRED: Record<BodyKind, EconomyKind[]> = {
  terran: ['agricultural', 'hightech', 'industrial'],
  ocean: ['agricultural', 'hightech'],
  desert: ['mining', 'industrial', 'refinery'],
  barren: ['mining', 'refinery', 'military'],
  lava: ['refinery', 'mining'],
  ice: ['mining', 'frontier'],
  toxic: ['refinery', 'industrial'],
  gas: ['refinery'],
  icegiant: ['refinery'],
};

const BLURBS: Record<BodyKind, string[]> = {
  terran: [
    'Open water, breathable air and weather worth flying through.',
    'Forests down to the shoreline. Someone will want to sell this place.',
  ],
  ocean: [
    'Nearly all sea. What land there is belongs to the birds, or whatever they are.',
    'Storm fronts the size of continents roll over drowned mountains.',
  ],
  desert: [
    'Dune seas and canyon country under a thin sky.',
    'Dry riverbeds point at an ocean that left a long time ago.',
  ],
  barren: [
    'Airless and cratered. Good rock, bad company.',
    'Nothing has moved here in a billion years except prospectors.',
  ],
  lava: [
    'The crust floats. Pick your landing site with care.',
    'Night side glows brighter than the day side.',
  ],
  ice: ['Blue ice cracked by tides, hard as granite.', 'Frozen volatiles all the way down.'],
  toxic: [
    'Corrosive cloud over acid flats. Seals will be tested.',
    'The air eats paint. Then it eats what is under the paint.',
  ],
  gas: [
    'No surface, only pressure. Keep your altitude.',
    'Storm belts wrap a world with no ground.',
  ],
  icegiant: ['Methane haze over a slush of water and ammonia.', 'Cold, blue and mostly wind.'],
};

function classify(radiusE: number, temperature: number, rng: Rng): BodyKind {
  if (radiusE > 6) return 'gas';
  if (radiusE > 2.4) return 'icegiant';
  if (temperature > 900) return 'lava';
  if (temperature > 420) return rng.pick(['barren', 'lava', 'toxic', 'desert']);
  if (temperature > 320) return rng.pick(['desert', 'toxic', 'desert', 'barren']);
  if (temperature > 235)
    return radiusE < 0.55 ? 'desert' : rng.pick(['terran', 'terran', 'ocean', 'desert']);
  if (temperature > 180) return rng.pick(['desert', 'ice', 'barren']);
  return rng.pick(['ice', 'ice', 'barren']);
}

interface BodySpec {
  id: string;
  name: string;
  kind: BodyKind;
  parent: Body | null;
  radius: number;
  mass: number;
  orbit: number;
  position: Vector3;
  temperature: number;
  tilt: number;
  real: boolean;
  blurb?: string;
}

function makeBody(spec: BodySpec, starMassSuns: number, rng: Rng): Body {
  const gravity = (G * spec.mass) / spec.radius ** 2;
  const atmosphere = makeAtmosphere(spec.kind, spec.radius, gravity, spec.temperature, rng);
  const spin = new Quaternion().setFromAxisAngle(UP, rng.range(0, Math.PI * 2));
  const tilt = new Quaternion().setFromAxisAngle(
    new Vector3(1, 0, 0),
    -(spec.tilt * Math.PI) / 180,
  );
  const centralMass = spec.parent ? spec.parent.mass : starMassSuns * 1.989e30;
  return {
    ...spec,
    gravity,
    period: 2 * Math.PI * Math.sqrt(spec.orbit ** 3 / (G * centralMass)),
    rotation: tilt.multiply(spin),
    landable: spec.kind !== 'gas' && spec.kind !== 'icegiant',
    terrain: makeTerrain(spec.kind, spec.radius, spec.temperature, rng),
    atmosphere,
    clouds: makeClouds(spec.kind, atmosphere, rng),
    rings: null,
    settlements: [],
    blurb: spec.blurb ?? rng.pick(BLURBS[spec.kind]),
  };
}

/** A station hangs over the sunlit side, close enough to the terminator for long shadows. */
function placeStation(
  body: Body,
  altitude: number,
  name: string,
  economy: EconomyKind,
  seed: number,
): Station {
  const toSun = body.position.clone().negate().normalize();
  const side = new Vector3().crossVectors(UP, toSun).normalize();
  const dir = toSun
    .clone()
    .multiplyScalar(0.62)
    .addScaledVector(side, 0.74)
    .addScaledVector(UP, 0.26)
    .normalize();
  const position = body.position.clone().addScaledVector(dir, body.radius + altitude);
  // The hangar looks along the horizon toward the day side, planet below.
  const forward = toSun.addScaledVector(dir, -toSun.dot(dir)).normalize();
  const m = new Matrix4().makeBasis(
    new Vector3().crossVectors(dir, forward.clone().negate()),
    dir,
    forward.clone().negate(),
  );
  return {
    id: `${body.id}/${seed}`,
    name,
    body,
    position,
    rotation: new Quaternion().setFromRotationMatrix(m),
    economy,
    seed,
  };
}

function buildSol(star: StarRef, now: number): StarSystem {
  const jd = julianDate(now);
  const bodies: Body[] = [];
  const stations: Station[] = [];
  for (const def of SOL_BODIES) {
    const rng = new Rng(hashString(`sol/${def.id}`));
    const parent = bodies.find((b) => b.id === `sol/${def.parent}`) ?? null;
    const position = new Vector3();
    let orbit: number;
    if (def.elements && def.rates) {
      const [x, y, z] = keplerPosition(def.elements, def.rates, jd);
      position.set(x * AU, z * AU, -y * AU);
      orbit = def.elements[0] * AU;
    } else {
      orbit = def.orbitKm! * 1000;
      const a = ((def.phase! + jd * 7) * Math.PI) / 180;
      const inc = ((def.inclination ?? 0) * Math.PI) / 180;
      position
        .set(Math.cos(a), Math.sin(a) * Math.sin(inc), -Math.sin(a) * Math.cos(inc))
        .multiplyScalar(orbit);
      // Moons ride their planet's equator, which matters for tilted Saturn and Uranus.
      const lean = SOL_BODIES.find((b) => b.id === def.parent)!.tilt;
      if (def.id !== 'moon') position.applyAxisAngle(new Vector3(1, 0, 0), (-lean * Math.PI) / 180);
      position.add(parent!.position);
    }
    const body = makeBody(
      {
        id: `sol/${def.id}`,
        name: def.name,
        kind: def.kind,
        parent,
        radius: def.radius * 1000,
        mass: def.mass,
        orbit,
        position,
        temperature: def.temperature,
        tilt: def.tilt,
        real: true,
        blurb: def.blurb,
      },
      1,
      rng,
    );
    body.terrain.heightmap = def.heightmap;
    body.colorMap = def.colorMap;
    customise(body, def.id);
    body.settlements = (def.settlements ?? []).map((s, i): Settlement => ({
      id: `${body.id}/s${i}`,
      name: s.name,
      dir: latLon(s.lat, s.lon),
      economy: s.economy,
      seed: hashString(s.name),
    }));
    bodies.push(body);
    for (const s of def.stations ?? [])
      stations.push(placeStation(body, s.altitude * 1000, s.name, s.economy, hashString(s.name)));
  }
  const fields = beltFields('sol', 2.35 * AU, 3.1 * AU, 5, new Rng(77), [
    'Vesta Drift',
    'Hygiea Shoals',
    'Flora Breakers',
    'Pallas Scatter',
    'Eunomia Gap',
  ]);
  // One field close to Ceres so new miners have somewhere to go.
  const ceres = bodies.find((b) => b.id === 'sol/ceres')!;
  fields[0]!.position.copy(ceres.position).add(new Vector3(2.4e7, 3e6, -1.4e7));
  fields[0]!.name = 'Ceres Drift';
  const earth = bodies.find((b) => b.id === 'sol/earth')!;
  const dock = stations.find((s) => s.body === earth)!;
  fields.push({
    id: 'sol/f-lagrange',
    name: 'Lagrange Tailings',
    position: earth.position
      .clone()
      .add(dock.position.clone().sub(earth.position).multiplyScalar(9)),
    radius: 26000,
    seed: 4242,
    richness: 0.55,
  });
  return {
    star,
    stars: [
      {
        name: 'Sun',
        spectral: 'G',
        teff: 5772,
        radius: SUN_RADIUS,
        luminosity: 1,
        mass: 1,
        color: starColor(5772),
        position: new Vector3(),
      },
    ],
    bodies,
    stations,
    fields,
    skyRotation: eclipticSky(),
    security: 1,
    population: 1.4e10,
  };
}

/** Hand-tuned air, colour and rings for worlds we have photographs of. */
function customise(body: Body, id: string): void {
  const t = body.terrain;
  switch (id) {
    case 'earth':
      t.seaLevel = 0;
      t.vegetation = 1;
      t.frost = 0.35;
      t.mountains = 1;
      t.canyons = 0.2;
      t.palette = {
        low: [0.05, 0.085, 0.025],
        mid: [0.12, 0.12, 0.05],
        high: [0.22, 0.18, 0.12],
        rock: [0.18, 0.16, 0.14],
        snow: [0.87, 0.91, 0.95],
        water: [0.005, 0.028, 0.055],
      };
      body.atmosphere = { ...EARTH_AIR };
      body.clouds = {
        coverage: 0.52,
        bottom: 2200,
        top: 5600,
        color: [1, 1, 1],
        map: 'earth_clouds',
        banding: 0,
      };
      body.nightMap = 'earth_night';
      break;
    case 'mars':
      t.craters = 0.45;
      t.dunes = 0.6;
      t.canyons = 0.35;
      t.frost = 0.12;
      t.palette = {
        low: [0.3, 0.135, 0.065],
        mid: [0.4, 0.2, 0.1],
        high: [0.36, 0.18, 0.1],
        rock: [0.2, 0.1, 0.065],
        snow: [0.85, 0.83, 0.82],
        water: [0, 0, 0],
      };
      body.atmosphere = {
        height: 110000,
        rayleigh: [7.5e-6, 5.2e-6, 2.6e-6],
        rayleighScale: 11000,
        mie: 9e-6,
        mieScale: 9000,
        mieColor: [1, 0.78, 0.55],
        mieG: 0.72,
        absorb: [0.1e-6, 1.2e-6, 4.5e-6],
        pressure: 0.006,
      };
      body.clouds = null;
      break;
    case 'venus':
      t.seaLevel = undefined;
      t.canyons = 0.5;
      body.atmosphere = {
        height: 150000,
        rayleigh: [9e-6, 7.5e-6, 4e-6],
        rayleighScale: 15900,
        mie: 3.2e-5,
        mieScale: 13000,
        mieColor: [1, 0.86, 0.6],
        mieG: 0.7,
        absorb: [0, 1e-6, 6e-6],
        pressure: 92,
      };
      body.clouds = {
        coverage: 0.97,
        bottom: 42000,
        top: 56000,
        color: [0.8, 0.63, 0.37],
        banding: 0.9,
      };
      break;
    case 'titan':
      t.seaLevel = -0.05;
      t.dunes = 0.8;
      t.frost = 0;
      t.palette.water = [0.02, 0.012, 0.005];
      body.atmosphere = {
        height: 320000,
        rayleigh: [5e-6, 3.4e-6, 1.2e-6],
        rayleighScale: 34000,
        mie: 9e-6,
        mieScale: 40000,
        mieColor: [1, 0.72, 0.34],
        mieG: 0.6,
        absorb: [0, 1.4e-6, 5e-6],
        pressure: 1.45,
      };
      body.clouds = {
        coverage: 0.35,
        bottom: 16000,
        top: 26000,
        color: [1, 0.8, 0.5],
        banding: 0.6,
      };
      break;
    case 'moon':
      t.craters = 1;
      t.palette = {
        low: [0.1, 0.1, 0.1],
        mid: [0.17, 0.168, 0.162],
        high: [0.25, 0.248, 0.24],
        rock: [0.13, 0.13, 0.127],
        snow: [0.5, 0.5, 0.5],
        water: [0, 0, 0],
      };
      t.frost = 0;
      break;
    case 'mercury':
      t.craters = 1;
      t.frost = 0;
      break;
    case 'io':
      t.palette = {
        low: [0.6, 0.5, 0.16],
        mid: [0.62, 0.52, 0.24],
        high: [0.52, 0.36, 0.14],
        rock: [0.24, 0.17, 0.1],
        snow: [0.85, 0.82, 0.62],
        water: [1.0, 0.18, 0.015],
      };
      t.seaLevel = -0.42;
      t.frost = 0.25;
      body.atmosphere = null;
      body.clouds = null;
      break;
    case 'europa':
      t.craters = 0.05;
      t.canyons = 0.8;
      t.mountains = 0.15;
      t.relief = 1800;
      t.palette.rock = [0.4, 0.2, 0.12];
      break;
    case 'saturn':
      body.rings = {
        inner: 7.45e7,
        outer: 1.402e8,
        color: [0.86, 0.76, 0.6],
        opacity: 1,
        seed: 9,
        map: 'saturn_ring',
      };
      break;
    case 'uranus':
      body.rings = {
        inner: 4.18e7,
        outer: 5.12e7,
        color: [0.35, 0.37, 0.4],
        opacity: 0.22,
        seed: 5,
      };
      break;
  }
  if (id === 'pluto' || id === 'triton' || id === 'enceladus' || id === 'ceres') {
    body.atmosphere = null;
    body.clouds = null;
  }
}

function beltFields(
  prefix: string,
  inner: number,
  outer: number,
  n: number,
  rng: Rng,
  names?: string[],
): AsteroidField[] {
  return Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2 + rng.range(-0.4, 0.4);
    const r = rng.range(inner, outer);
    return {
      id: `${prefix}/f${i}`,
      name: names?.[i] ?? `Belt ${String.fromCharCode(65 + i)}`,
      position: new Vector3(Math.cos(a) * r, rng.range(-0.02, 0.02) * r, Math.sin(a) * r),
      radius: rng.range(24000, 42000),
      seed: rng.int(1, 1e9),
      richness: rng.range(0.4, 1),
    };
  });
}

function buildProcedural(star: StarRef, known: ExoplanetRow[]): StarSystem {
  const rng = new Rng(hashString(star.id));
  const lum = Math.max(luminosity(star.mag, star.teff), 1e-5);
  const mass = starMass(lum, star.spectral);
  const collapsed = star.spectral === 'D' || star.spectral === 'N';
  const radiusSuns =
    star.spectral === 'D' ? 0.012 : star.spectral === 'N' ? 0.0004 : starRadius(lum, star.teff);
  const radius = radiusSuns * SUN_RADIUS;
  const fromSol = starDistance(star.pos, SUN);
  const security = clamp(1.05 - fromSol / 170 + rng.range(-0.2, 0.2), 0, 1);
  const settled = rng.chance(clamp(1.15 - fromSol / 420, 0.05, 1));
  const systemName = settled && !star.real && rng.chance(0.75) ? properName(rng) : star.name;

  const system: StarSystem = {
    star,
    stars: [
      {
        name: systemName,
        spectral: star.spectral,
        teff: star.teff,
        radius,
        luminosity: lum,
        mass,
        color: starColor(star.teff),
        position: new Vector3(),
      },
    ],
    bodies: [],
    stations: [],
    fields: [],
    skyRotation: new Quaternion().setFromAxisAngle(
      new Vector3(...rng.unitVector()),
      rng.range(0, Math.PI * 2),
    ),
    security,
    population: 0,
  };

  // Orbits: confirmed planets first, then plausible company in the gaps.
  const orbits: { a: number; row?: ExoplanetRow }[] = known.map((row) => ({ a: row[1] * AU, row }));
  const extra = collapsed
    ? rng.int(0, 2)
    : known.length
      ? rng.int(0, 3)
      : rng.int(2, star.spectral === 'M' ? 6 : 9);
  let a = Math.max(radius * 5, 0.06 * Math.sqrt(lum) * AU * rng.range(0.8, 2.4), 6e9);
  for (let made = 0, guard = 0; made < extra && guard < 40; guard++) {
    if (!orbits.some((o) => Math.abs(Math.log(o.a / a)) < 0.3)) {
      orbits.push({ a });
      made++;
    }
    a *= rng.range(1.45, 2.15);
  }
  orbits.sort((p, q) => p.a - q.a);

  orbits.forEach(({ a: orbit, row }, index) => {
    const temperature = 278 * lum ** 0.25 * Math.sqrt(AU / orbit) * 0.97 + (orbit > 0 ? 4 : 0);
    const cold = temperature < 200;
    let radiusE = row?.[2] || 0;
    if (!radiusE && row?.[3])
      radiusE = row[3] < 2 ? row[3] ** 0.28 : row[3] < 130 ? 0.81 * row[3] ** 0.59 : 12;
    if (!radiusE)
      radiusE =
        cold && rng.chance(0.55)
          ? rng.range(3, 12.5)
          : Math.exp(rng.range(Math.log(0.28), Math.log(1.7)));
    const massE =
      row?.[3] ||
      (radiusE < 1.6 ? radiusE ** 3.6 : radiusE < 6 ? 2.7 * radiusE ** 1.3 : 30 * rng.range(1, 14));
    const kind = classify(radiusE, temperature, rng);
    const angle = rng.range(0, Math.PI * 2);
    const inc = rng.gauss() * 0.02;
    const greenhouse = kind === 'toxic' ? 180 : kind === 'terran' || kind === 'ocean' ? 22 : 0;
    const body = makeBody(
      {
        id: `${star.id}/${index}`,
        name: `${systemName} ${row ? row[0] : roman(index)}`,
        kind,
        parent: null,
        radius: radiusE * EARTH_RADIUS,
        mass: massE * EARTH_MASS,
        orbit,
        position: new Vector3(
          Math.cos(angle) * orbit,
          Math.sin(inc) * orbit,
          Math.sin(angle) * orbit,
        ),
        temperature: temperature + greenhouse,
        tilt: Math.abs(rng.gauss() * 18),
        real: !!row,
        blurb: row
          ? 'Confirmed exoplanet. Orbit and size from the NASA Exoplanet Archive; the view is up to you.'
          : undefined,
      },
      mass,
      rng,
    );
    const giant = kind === 'gas' || kind === 'icegiant';
    if (giant && rng.chance(0.4)) {
      const inner = body.radius * rng.range(1.3, 1.7);
      body.rings = {
        inner,
        outer: inner + body.radius * rng.range(0.4, 1.3),
        color: rng.pick([
          [0.85, 0.76, 0.62],
          [0.55, 0.58, 0.64],
          [0.72, 0.5, 0.4],
        ] as [number, number, number][]),
        opacity: rng.range(0.35, 1),
        seed: rng.int(1, 1e6),
      };
    }
    system.bodies.push(body);

    const moons = giant ? rng.int(1, 4) : radiusE > 0.5 && rng.chance(0.45) ? 1 : 0;
    let moonOrbit = (body.rings?.outer ?? body.radius * 3) * rng.range(1.5, 2.6);
    for (let m = 0; m < moons; m++) {
      const moonR = giant ? rng.range(0.05, 0.42) : rng.range(0.06, 0.3) * radiusE;
      const moonKind = classify(moonR, body.temperature * rng.range(0.9, 1.15), rng);
      const ma = rng.range(0, Math.PI * 2);
      const offset = new Vector3(Math.cos(ma), rng.gauss() * 0.04, Math.sin(ma))
        .normalize()
        .multiplyScalar(moonOrbit);
      system.bodies.push(
        makeBody(
          {
            id: `${body.id}/${m}`,
            name: `${body.name}-${String.fromCharCode(97 + m)}`,
            kind: moonKind === 'ocean' ? 'ice' : moonKind,
            parent: body,
            radius: moonR * EARTH_RADIUS,
            mass: moonR ** 3.2 * EARTH_MASS,
            orbit: moonOrbit,
            position: body.position.clone().add(offset),
            temperature: body.temperature,
            tilt: rng.range(0, 8),
            real: false,
          },
          mass,
          rng,
        ),
      );
      moonOrbit *= rng.range(1.5, 2.2);
    }
  });

  if (!collapsed && system.bodies.length && rng.chance(0.75)) {
    const at = 2.6 * Math.sqrt(lum) * AU;
    system.fields = beltFields(
      star.id,
      Math.max(at, radius * 8),
      Math.max(at * 1.3, radius * 10),
      rng.int(2, 4),
      rng,
    );
  }

  if (settled) {
    const landable = system.bodies.filter((b) => b.landable && b.temperature < 700);
    for (const body of landable) {
      const n = rng.chance(0.55) ? rng.int(1, body.kind === 'terran' ? 3 : 2) : 0;
      for (let i = 0; i < n; i++)
        body.settlements.push({
          id: `${body.id}/s${i}`,
          name: outpostName(rng),
          dir: latLon(rng.gauss() * 24, rng.range(-180, 180)),
          economy: rng.pick(PREFERRED[body.kind]),
          seed: rng.int(1, 1e9),
        });
    }
    const hosts = system.bodies.filter((b) => !b.parent || b.radius > 1e6);
    const n = Math.min(hosts.length, rng.int(1, 3));
    for (let i = 0; i < n; i++) {
      const body = hosts.splice(rng.int(0, hosts.length - 1), 1)[0]!;
      const altitude = body.rings
        ? body.rings.outer - body.radius * 0.7
        : body.radius * rng.range(0.09, 0.16);
      system.stations.push(
        placeStation(
          body,
          altitude,
          stationName(rng),
          rng.pick(PREFERRED[body.kind]),
          rng.int(1, 1e9),
        ),
      );
    }
    system.population = Math.round(10 ** rng.range(3.5, 5 + security * 4));
  }
  return system;
}

function buildCore(star: StarRef): StarSystem {
  return {
    star,
    stars: [
      {
        name: 'Sagittarius A*',
        spectral: 'X',
        teff: 6500,
        radius: 1.27e10,
        luminosity: 400,
        mass: 4.3e6,
        color: [1, 0.72, 0.42],
        position: new Vector3(),
      },
    ],
    bodies: [],
    stations: [],
    fields: [],
    skyRotation: new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), 0.6),
    security: 0,
    population: 0,
  };
}

/**
 * Builds the same system every time for the same star, at the game's scale.
 * `now` only moves the real planets of Sol. */
export function buildSystem(star: StarRef, known: ExoplanetRow[], now = Date.now()): StarSystem {
  if (star.id === SOL_ID) return compress(buildSol(star, now));
  if (star.id === SGR_A_ID) return buildCore(star);
  return compress(buildProcedural(star, known));
}

/** Where a jump drops you: well clear of the star, or beside something interesting. */
export function arrivalPoint(system: StarSystem): Vector3 {
  const host =
    system.stations[0]?.body ?? system.bodies.find((b) => b.landable) ?? system.bodies[0];
  if (!host) return new Vector3(system.stars[0]!.radius * 14, system.stars[0]!.radius * 2.2, 0);
  const out = host.position.clone().normalize();
  const side = new Vector3().crossVectors(UP, out).normalize();
  return host.position
    .clone()
    .addScaledVector(out, -host.radius * 3.2)
    .addScaledVector(side, host.radius * 3.4)
    .addScaledVector(UP, host.radius * 0.9);
}
