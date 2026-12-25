import { AU } from '../core/math.ts';
import type { AtmosphereParams, Body, StarSystem } from './types.ts';

/**
 * How the game's space compares with the real one. Systems are worked out in
 * true units first, so gravity, temperature, orbital periods and sunlight stay
 * real, then `compress` moves everything closer together.
 */
export const SCALE = {
  /** Between bodies: orbits, moons, belts. */
  distance: 1 / 10,
  planet: 1 / 10,
  moon: 1 / 6,
  star: 1,
  /** Mountains, valleys and craters, which would vanish at the planets' scale. */
  relief: 0.4,
  /** Depth of air over solid ground. */
  air: 1 / 3,
  clouds: 0.6,
  /** Height of stations over solid ground. */
  altitude: 0.15,
};

/** Astronomical unit as flown. */
export const GAME_AU = AU * SCALE.distance;

/** Thinner air that scatters as much light on the way down. */
function squeeze(a: AtmosphereParams, k: number): AtmosphereParams {
  const denser = (v: number) => v / k;
  return {
    ...a,
    height: a.height * k,
    rayleigh: a.rayleigh.map(denser) as [number, number, number],
    rayleighScale: a.rayleighScale * k,
    mie: a.mie / k,
    mieScale: a.mieScale * k,
    absorb: a.absorb.map(denser) as [number, number, number],
  };
}

function shrink(body: Body): void {
  const k = body.parent ? SCALE.moon : SCALE.planet;
  body.radius *= k;
  body.terrain.radius *= k;
  body.terrain.squash = body.landable ? SCALE.relief : 1;
  if (body.atmosphere) body.atmosphere = squeeze(body.atmosphere, body.landable ? SCALE.air : k);
  if (body.clouds) {
    const c = body.landable ? SCALE.clouds : k;
    body.clouds = { ...body.clouds, bottom: body.clouds.bottom * c, top: body.clouds.top * c };
    const top = (body.atmosphere?.height ?? 0) * 0.6;
    if (body.clouds.top > top) {
      const fit = top / body.clouds.top;
      body.clouds.bottom *= fit;
      body.clouds.top *= fit;
    }
  }
  if (body.rings)
    body.rings = { ...body.rings, inner: body.rings.inner * k, outer: body.rings.outer * k };
}

/** Turns a system in true units into the one the game flies through. */
export function compress(system: StarSystem): StarSystem {
  const star = system.stars[0]!;
  const before = new Map(system.bodies.map((b) => [b, b.position.clone()]));
  const deck = system.stations.map((s) => {
    const rel = s.position.clone().sub(s.body!.position);
    return { station: s, dir: rel.clone().normalize(), altitude: rel.length() - s.body!.radius };
  });

  // Stars keep their size, so the closest planets are moved out of the glare.
  let floor = star.radius * 2.2;
  for (const b of system.bodies) {
    if (b.parent) continue;
    const scaled = b.orbit * SCALE.distance;
    const orbit = Math.max(scaled, floor);
    if (orbit > scaled) floor = orbit * 1.25;
    b.position.multiplyScalar(orbit / b.orbit);
    b.orbit = orbit;
  }
  for (const b of system.bodies) {
    if (b.parent) {
      const rel = before.get(b)!.clone().sub(before.get(b.parent)!);
      b.position.copy(b.parent.position).addScaledVector(rel, SCALE.distance);
      b.orbit *= SCALE.distance;
    }
    shrink(b);
  }
  for (const { station, dir, altitude } of deck) {
    const b = station.body!;
    const high = b.landable
      ? Math.max(altitude * SCALE.altitude, (b.atmosphere?.height ?? 0) * 1.6)
      : altitude * SCALE.planet;
    station.position.copy(b.position).addScaledVector(dir, b.radius + high);
  }
  for (const f of system.fields) {
    f.position.multiplyScalar(SCALE.distance);
    const clear = star.radius * 2.4;
    if (f.position.length() < clear) f.position.setLength(clear);
  }
  return system;
}
