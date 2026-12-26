import type { Vector3 } from 'three';
import type { Body, StarSystem } from '../galaxy/types.ts';
import type { Places } from './places.ts';
import { Vector3 as V3 } from 'three';

export type NavKind = 'star' | 'body' | 'station' | 'settlement' | 'field' | 'course';

/** Somewhere in this system the player can set as a destination. */
export interface NavPoint {
  key: string;
  kind: NavKind;
  name: string;
  at: Vector3;
  radius: number;
  body: Body | null;
}

export function navPoints(system: StarSystem): NavPoint[] {
  const out: NavPoint[] = [];
  for (const s of system.stations)
    out.push({
      key: s.id,
      kind: 'station',
      name: s.name,
      at: s.position,
      radius: 250,
      body: s.body,
    });
  for (const b of system.bodies) {
    out.push({ key: b.id, kind: 'body', name: b.name, at: b.position, radius: b.radius, body: b });
    for (const s of b.settlements)
      out.push({
        key: s.id,
        kind: 'settlement',
        name: s.name,
        at: b.position
          .clone()
          .addScaledVector(new V3(...s.dir).applyQuaternion(b.rotation).normalize(), b.radius),
        radius: 200,
        body: b,
      });
    for (const c of b.courses)
      out.push({
        key: c.id,
        kind: 'course',
        name: c.name,
        at: b.position
          .clone()
          .addScaledVector(new V3(...c.dir).applyQuaternion(b.rotation).normalize(), b.radius),
        radius: 200,
        body: b,
      });
  }
  for (const f of system.fields)
    out.push({
      key: f.id,
      kind: 'field',
      name: f.name,
      at: f.position,
      radius: f.radius,
      body: null,
    });
  const star = system.stars[0]!;
  out.push({
    key: `${system.star.id}/star`,
    kind: 'star',
    name: star.name,
    at: star.position,
    radius: star.radius,
    body: null,
  });
  return out;
}

/** Where a fold to a destination ends, and what the ship should face there. */
export function foldArrival(
  nav: NavPoint,
  from: Vector3,
  sun: Vector3,
  places: Places,
): { at: Vector3; look: Vector3 } {
  const incoming = from.clone().sub(nav.at).normalize();
  if (nav.kind === 'station') {
    const s = places.stations.find((v) => v.station.id === nav.key)!;
    const out = new V3(0.35, 0.16, -1).normalize().applyQuaternion(s.station.rotation);
    return { at: nav.at.clone().addScaledVector(out, 4200), look: nav.at };
  }
  if (nav.kind === 'field')
    return { at: nav.at.clone().addScaledVector(incoming, nav.radius * 0.42), look: nav.at };
  if (nav.kind === 'star')
    return { at: nav.at.clone().addScaledVector(incoming, nav.radius * 9), look: nav.at };
  const body = nav.body!;
  if (nav.kind === 'settlement' || nav.kind === 'course') {
    const up = nav.at.clone().sub(body.position).normalize();
    const side = new V3(0, 1, 0).cross(up).normalize();
    const high = Math.max(16000, (body.atmosphere?.height ?? 0) * 0.65);
    return {
      at: nav.at
        .clone()
        .addScaledVector(up, high)
        .addScaledVector(side, high * 0.9),
      look: nav.at,
    };
  }
  const day = sun.clone().sub(nav.at).normalize();
  const dir = incoming.multiplyScalar(0.7).addScaledVector(day, 0.8);
  if (dir.lengthSq() < 0.05) dir.copy(day);
  dir.normalize();
  const height = Math.max(body.radius * 0.42, (body.atmosphere?.height ?? 0) * 2.4);
  return { at: nav.at.clone().addScaledVector(dir, body.radius + height), look: nav.at };
}
