import type { Game } from './game.ts';

const homeKey = (g: Game) =>
  (g.system.stations.find((s) => s.body?.id === 'sol/earth') ?? g.system.stations[0])?.id ?? null;

export interface Step {
  title: string;
  text: string;
  reward: number;
  done(g: Game): boolean;
  /** Destination to set for the player when they have none. */
  nav?(g: Game): string | null;
}

/** `{action}` in the text becomes the bound key. */
export const TUTORIAL: Step[] = [
  {
    title: 'Lift off',
    text: 'Hold {strafeUp} to rise off the pad.',
    reward: 0,
    done: (g) => !g.craft.landed && (g.ground?.altitude ?? 99) > 6,
  },
  {
    title: 'Leave the bay',
    text: 'Push the throttle with {throttleUp} and steer with the mouse. Fly out of the bright end.',
    reward: 200,
    done: (g) =>
      !g.craft.landed &&
      g.places.stations.every((s) => s.station.position.distanceTo(g.craft.pos) > 520),
  },
  {
    title: 'Fold to the Moon',
    text: 'The Moon is marked. Press {fold} and the drive will take you there.',
    reward: 300,
    nav: (g) => (g.system.star.id === 'sol' ? 'sol/moon' : null),
    done: (g) => {
      const n = g.world.nearest;
      return (
        !g.fold &&
        !!n &&
        n.body.landable &&
        n.body.id !== 'sol/earth' &&
        n.altitude < n.body.radius * 2
      );
    },
  },
  {
    title: 'Go down',
    text: 'Point at the ground and hit {cruise}. Cruise slows itself as you near the surface. Below 12 km press {autoland} to land.',
    reward: 600,
    done: (g) => !!g.craft.landed && !!g.craft.landed.body,
  },
  {
    title: 'Step outside',
    text: 'Press {leaveSeat} to leave the seat, then walk aft and down the ramp.',
    reward: 300,
    done: (g) => g.mode === 'foot' && !g.walker.inside && !!g.places.ground(g.walker.feet)?.body,
  },
  {
    title: 'Crack a seam',
    text: 'Find an ore outcrop, marked on your visor. Hold {fire} on it and let go while the charge is in the green band.',
    reward: 500,
    done: (g) => g.profile.stats.mined > 0,
  },
  {
    title: 'Sell the load',
    text: 'Lift off, climb above 1.5 km and press {fold} to reach the marked station. {autoland} docks for you within 9 km. Then open its services with {interact} and sell.',
    reward: 900,
    nav: (g) => (g.mode === 'seat' && !g.craft.landed ? homeKey(g) : null),
    done: (g) => g.sold > 0,
  },
  {
    title: 'Leave home',
    text: 'Open the map with {map}, zoom out to the galaxy, pick a star and jump.',
    reward: 1500,
    done: (g) => g.profile.visited.length > 1 && !g.jump,
  },
];
