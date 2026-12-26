import { Vector3 } from 'three';
import { clamp, damp } from '../core/math.ts';
import { Rng, hash32 } from '../core/rng.ts';
import { pilotName } from '../galaxy/names.ts';
import { lookAlong, type Npc } from './combat.ts';
import { ui } from '../ui/store.ts';
import { inVoice, type Voice, type WingLine } from './comms.ts';
import type { Port } from './economy.ts';
import type { Game } from './game.ts';
import type { ShipLook } from './ship-model.ts';

/** A pilot on the payroll. */
export interface Wingman {
  id: string;
  name: string;
  ship: 'warden' | 'mintaka' | 'alnitak';
  voice: Voice;
  /** 0..1. Grows with every kill. */
  skill: number;
  /** Share of the bounties they earn that they keep. */
  cut: number;
  /** What they say about themselves. */
  line: string;
  hull: number;
  kills: number;
  /** On the player's wing, or resting. */
  flying: boolean;
  /** Seconds played when a replacement ship is ready, after losing one. */
  backAt: number;
}

export interface Candidate extends Wingman {
  fee: number;
}

export const CREW_MAX = 4;
export const WING_MAX = 2;
/** Seconds in the seat until somebody who ejected flies again. */
const AWAY = 12 * 60;
/** Seconds between new faces at a port. */
const SHIFT = 60 * 60;
/** Metres the wing keeps between itself and the ground. */
const FLOOR = 130;

const LINES: readonly (readonly [Voice, string])[] = [
  [1, 'Eight years on the Belt patrol. Left when they started counting bullets.'],
  [1, 'Flew racers until the sponsor went to prison. Good reflexes, no licence.'],
  [1, 'Will not talk about the war. Shoots like it is still on.'],
  [1, 'Quiet, careful, and always the last one to leave a fight.'],
  [1, 'Paid for the ship with card winnings. Would rather not say whose.'],
  [2, 'Hauled ore for ten years. Says raiders are easier to hit than rocks.'],
  [2, 'Grew up on a freighter. Takes convoys personally.'],
  [2, 'Best mechanic on the station, and now bored of being on the station.'],
  [2, 'Thrown out of the academy for flying under the academy.'],
  [2, 'Collects raider hull plates. Needs a few more for the wall.'],
];
const SHIPS = ['warden', 'warden', 'mintaka', 'alnitak'] as const;
export const WING_SHIPS: Record<Wingman['ship'], { name: string; tough: number; price: number }> = {
  warden: { name: 'WARDEN', tough: 1, price: 0 },
  mintaka: { name: 'MINTAKA', tough: 0.9, price: 400 },
  alnitak: { name: 'ALNITAK', tough: 1.45, price: 3200 },
};

/** Who is looking for work at a port. The faces change every hour. */
export function candidates(port: Port, now: number): Candidate[] {
  const shift = Math.floor(now / SHIFT);
  const rng = new Rng(hash32(port.seed, shift, 4177));
  const lines = LINES.slice();
  return [0, 1, 2].map((i) => {
    const [voice, line] = lines.splice(rng.int(0, lines.length - 1), 1)[0]!;
    const ship = rng.pick(SHIPS);
    const skill = Math.round(clamp(0.28 + i * 0.19 + rng.range(-0.06, 0.1), 0.2, 0.85) * 100) / 100;
    return {
      id: `${port.id}@${shift}.${i}`,
      name: pilotName(rng),
      ship,
      voice,
      skill,
      cut: Math.round(rng.range(8, 14) + skill * 12) / 100,
      line,
      hull: 1,
      kills: 0,
      flying: true,
      backAt: 0,
      fee: Math.round((900 + skill * skill * 11000 + WING_SHIPS[ship].price) / 50) * 50,
    };
  });
}

export const skillName = (skill: number): string =>
  skill < 0.35 ? 'Green' : skill < 0.55 ? 'Steady' : skill < 0.75 ? 'Sharp' : 'Ace';

interface Flyer {
  who: Wingman;
  npc: Npc;
  /** Seconds since folding in. */
  age: number;
  /** Speed against the player's ship, and height added to clear the ground. */
  drift: Vector3;
  lift: number;
  hurt: boolean;
  /** Game time it last flew formation. */
  seen: number;
}

/** Where each one sits, in the player's axes: ahead and to the side, where the player can see them. */
const SLOTS = [new Vector3(44, 6, -66), new Vector3(-52, -3, -50)] as const;
const UP = new Vector3(0, 1, 0);

/** The wingmen the player pays, wherever the player goes. */
export class Crew {
  /** Stay close with guns cold, or go after whatever turns up. */
  order: 'free' | 'form' = 'free';
  readonly flyers: Flyer[] = [];
  private wait = 2;
  private fighting = false;
  private greeted = false;

  constructor(private readonly g: Game) {}

  get roster(): Wingman[] {
    return this.g.profile.crew ?? [];
  }

  /** Seconds until this one can fly again. */
  away(w: Wingman): number {
    return Math.max(0, w.backAt - this.g.profile.played);
  }

  /** Their ships went with the rest of the scene. */
  reset(): void {
    this.flyers.length = 0;
    this.wait = 1.2;
    this.fighting = false;
  }

  private say(line: WingLine, who: Wingman, gap: number, urgent = false): void {
    const { g } = this;
    g.comms.say(inVoice(line, who.voice), who.name, g.time, { gap, urgent });
  }

  // ---------------------------------------------------------------- payroll

  hire(c: Candidate): boolean {
    const { g } = this;
    const p = g.profile;
    if (this.roster.length >= CREW_MAX) {
      g.notice('No bunk left: let somebody go first', 'warn', 3);
      return false;
    }
    if (p.credits < c.fee) {
      g.audio.play('deny', 0.7);
      return false;
    }
    p.credits -= c.fee;
    const { fee: _, ...who } = c;
    who.flying = this.roster.filter((w) => w.flying).length < WING_MAX;
    p.crew = [...this.roster, who];
    g.audio.play('reward', 0.8);
    this.say('wingHired', who, 0);
    this.greeted = false;
    g.save();
    ui.touch();
    return true;
  }

  dismiss(id: string): void {
    const { g } = this;
    this.recall(id);
    g.profile.crew = this.roster.filter((w) => w.id !== id);
    g.save();
    ui.touch();
  }

  setFlying(id: string, on: boolean): void {
    const w = this.roster.find((x) => x.id === id);
    if (!w) return;
    if (on && this.roster.filter((x) => x.flying).length >= WING_MAX)
      return this.g.notice(`Only ${WING_MAX} can fly with you at once`, 'warn', 3);
    w.flying = on;
    if (!on) this.recall(id);
    this.g.audio.play('click', 0.7);
    this.g.save();
    ui.touch();
  }

  private recall(id: string): void {
    const i = this.flyers.findIndex((f) => f.who.id === id);
    if (i < 0) return;
    this.g.traffic.foldOut(this.flyers[i]!.npc);
    this.flyers.splice(i, 1);
  }

  /** The dock crew looks after the whole wing. */
  repair(): void {
    for (const w of this.roster) w.hull = 1;
    for (const f of this.flyers) f.npc.craft.hull = f.npc.craft.maxHull;
  }

  // ----------------------------------------------------------------- orders

  /** Sends the wing after the locked target; with nobody locked, changes how it flies. */
  attack(): void {
    const { g } = this;
    if (!this.flyers.length) return this.nobody();
    const target = g.lock?.stance === 'hostile' ? g.lock : null;
    if (!target) return this.toggle();
    this.order = 'free';
    for (const f of this.flyers) {
      f.npc.mark = target.craft;
      f.npc.glance = 0;
    }
    this.say('wingTarget', this.flyers[0]!.who, 0, true);
    g.notice(`Wing: attack ${target.name}`, 'info', 2.5);
  }

  /** Between staying close and hunting. */
  toggle(): void {
    const { g } = this;
    if (!this.flyers.length) return this.nobody();
    this.order = this.order === 'free' ? 'form' : 'free';
    for (const f of this.flyers) f.npc.mark = null;
    this.say(this.order === 'free' ? 'wingFree' : 'wingForm', this.flyers[0]!.who, 0, true);
    g.notice(this.order === 'free' ? 'Wing: weapons free' : 'Wing: form up', 'info', 2.5);
  }

  private nobody(): void {
    this.g.notice(
      this.roster.length ? 'Your wing is not with you' : 'No wingmen: hire some at a port',
      'info',
      2.5,
    );
  }

  // ------------------------------------------------------------------ flying

  update(dt: number): void {
    const { g } = this;
    if (g.sortie || !this.roster.length) return;
    const c = g.craft;
    const docked = !!g.places.hangarAt(c.pos, 500);
    if (docked && c.landed) this.repair();
    for (const f of this.flyers.slice()) {
      if (!g.combat.npcs.includes(f.npc)) this.flyers.splice(this.flyers.indexOf(f), 1);
      else f.who.hull = clamp(f.npc.craft.hull / f.npc.craft.maxHull, 0.05, 1);
    }
    if (docked) {
      // The bay is no place for three ships at once.
      for (const f of this.flyers.splice(0)) g.traffic.foldOut(f.npc);
      this.wait = 3;
      return;
    }
    if (g.jump || g.travelling || c.dead) return;
    this.wait -= dt;
    if (this.wait <= 0 && !g.fold) this.muster();
    this.chatter();
  }

  /** Calls in whoever should be here and is not. */
  private muster(): void {
    const { g } = this;
    const c = g.craft;
    const missing = this.roster.find(
      (w) => w.flying && !this.away(w) && !this.flyers.some((f) => f.who === w),
    );
    if (!missing || this.flyers.length >= WING_MAX) return;
    this.wait = 0.7;
    const slot = this.slot(this.flyers.length);
    const npc = g.combat.spawn(
      'wing',
      c.pos.clone().add(slot).addScaledVector(c.forward, -6000),
      c.forward,
      missing.ship as ShipLook,
    );
    const { craft } = npc;
    const { tough } = WING_SHIPS[missing.ship];
    craft.maxHull = Math.round(craft.maxHull * tough);
    craft.maxShield = Math.round(craft.maxShield * tough);
    craft.hull = craft.maxHull * missing.hull;
    craft.shield = craft.maxShield;
    craft.vel.copy(c.vel);
    craft.perf.turn = craft.perf.turn.map((t) => t * 1.35) as [number, number, number];
    craft.perf.agility *= 1.4;
    npc.name = missing.name;
    npc.skill = missing.skill;
    npc.tag = 'crew';
    const flyer: Flyer = {
      who: missing,
      npc,
      age: 0,
      drift: new Vector3(),
      lift: 0,
      hurt: missing.hull < 0.5,
      seen: g.time,
    };
    npc.busy = true;
    npc.brain = (_, step) => (this.fly(flyer, step), true);
    this.flyers.push(flyer);
    if (!this.greeted) {
      this.greeted = true;
      this.say('wingReady', missing, 240);
    }
  }

  /** A place beside the player, in system axes. */
  private slot(i: number): Vector3 {
    const { g } = this;
    const big = Math.max(1, g.craft.radius / 14);
    return SLOTS[i % SLOTS.length]!.clone().multiplyScalar(big).applyQuaternion(g.craft.rot);
  }

  /** Keeps station on the player, at any speed: everything is reckoned from the player's ship. */
  private fly(f: Flyer, dt: number): void {
    const { g } = this;
    const c = g.craft;
    const m = f.npc.craft;
    const i = this.flyers.indexOf(f);
    f.age += dt;
    // Back from a fight, still carrying its speed.
    if (g.time - f.seen > 0.2) f.drift.copy(m.vel).sub(c.vel);
    f.seen = g.time;
    const near = g.world.nearest;
    const up = near ? c.pos.clone().sub(near.body.position).normalize() : UP;
    const low = !!g.ground && g.ground.altitude < 340;
    const waits = !!c.landed || g.courses.inside || g.mode === 'foot';
    let want: Vector3;
    if (waits) {
      // Circles overhead until the player is done down there.
      const a = g.time * 0.22 + i * Math.PI;
      const side = new Vector3(0, 0, 1).cross(up).normalize();
      const other = new Vector3().crossVectors(up, side);
      want = up
        .clone()
        .multiplyScalar(260 + i * 50)
        .addScaledVector(side, Math.cos(a) * 340)
        .addScaledVector(other, Math.sin(a) * 340);
    } else {
      want = this.slot(Math.max(0, i));
      // Nobody holds perfectly still.
      want.addScaledVector(c.up, Math.sin(g.time * 0.7 + i * 2) * 1.8);
    }
    if (near && near.altitude < 6000) {
      const own = g.places.ground(m.pos)?.altitude ?? 999;
      const need = Math.max(0, FLOOR - own + f.lift);
      f.lift += (need - f.lift) * damp(need > f.lift ? 2.5 : 0.5, dt);
      want.addScaledVector(up, f.lift);
    } else f.lift = 0;

    const rel = m.pos.clone().sub(c.pos).addScaledVector(c.vel, dt);
    const slide = 1.1;
    if (f.age < slide) {
      // Out of the fold: a streak that stops dead beside the player.
      const left = 6000 * (1 - f.age / slide) ** 3;
      const from = rel.copy(want).addScaledVector(c.forward, -left);
      m.pos.copy(c.pos).add(from);
      m.vel.copy(c.vel);
      m.rot.copy(c.rot);
      m.thrust = m.boosting = 1;
      const k = 1 - f.age / slide;
      g.fx.beam(
        m.pos.clone().addScaledVector(c.forward, -Math.min(left, 3000)),
        m.pos,
        [0.6 * k, 1.2 * k, 3 * k],
        m.radius * 0.25,
      );
      if (f.age + dt >= slide) g.traffic.flash(f.npc);
      f.drift.set(0, 0, 0);
    } else {
      const to = want.sub(rel);
      const d = to.length();
      const pace = Math.min(d * 0.9, 420 + d * 0.14);
      f.drift.lerp(to.multiplyScalar(pace / Math.max(d, 1e-3)), damp(3, dt));
      rel.addScaledVector(f.drift, dt);
      m.pos.copy(c.pos).add(rel);
      const push = g.fields.collide(m.pos, m.radius * 0.6);
      if (push) m.pos.add(push);
      m.vel.copy(c.vel).add(f.drift);
      const far = d > 260 || waits;
      const way = f.drift.length() > 12 && far ? f.drift.clone() : null;
      const face = way ? lookAlong(way.normalize(), low || waits ? up : c.up) : c.rot;
      m.rot.slerp(face, damp(2.2, dt));
      const push01 = clamp(f.drift.length() / 420, 0, 1);
      m.thrust += (Math.max(waits ? 0.3 : c.thrust, push01) - m.thrust) * damp(3, dt);
      m.boosting += (Math.max(waits ? 0 : c.boosting, push01 - 0.4) - m.boosting) * damp(3, dt);
    }
    m.model.gearDown = false;
    f.npc.home.copy(m.pos);
    // Whoever is told to stay close, stays; so does everybody on the move.
    f.npc.busy =
      f.age < slide || this.order === 'form' || !!g.fold || !!g.jump || c.cruising || waits;
  }

  // ------------------------------------------------------------------- radio

  private chatter(): void {
    const { g, flyers } = this;
    if (!flyers.length) return;
    // A free wing still has to be told when there is something to stay out of.
    for (const f of flyers) {
      const hold = this.order === 'form' || !!g.fold || g.craft.cruising || g.courses.inside;
      if (f.age > 1.2) f.npc.busy = hold || !!g.craft.landed;
      const m = f.npc.craft;
      if (!f.hurt && m.hull < m.maxHull * 0.5) {
        f.hurt = true;
        this.say('wingHit', f.who, 15, true);
      } else if (f.hurt && m.hull > m.maxHull * 0.8) f.hurt = false;
    }
    if (g.courses.inside && !g.craft.landed) this.say('wingHold', flyers[0]!.who, 400);
    const foes = g.combat.hostiles.filter(
      (n) => n.craft.pos.distanceToSquared(g.craft.pos) < 9000 ** 2,
    );
    if (foes.length && !this.fighting) {
      this.fighting = true;
      if (this.order === 'free') this.say('wingEngage', flyers[0]!.who, 25);
    } else if (!foes.length && this.fighting) {
      this.fighting = false;
      this.say('wingClear', flyers.at(-1)!.who, 25);
    }
    const c = g.craft;
    const behind = foes.some((n) => {
      const rel = n.craft.pos.clone().sub(c.pos);
      return (
        n.prey === c &&
        n.state === 'attack' &&
        rel.length() < 900 &&
        rel.normalize().dot(c.forward) < -0.7
      );
    });
    if (behind) this.say('wingBreak', flyers[0]!.who, 30, true);
  }

  /** Who flies this ship, if it is one of ours. */
  of(npc: Npc | undefined): Wingman | null {
    return this.flyers.find((f) => f.npc === npc)?.who ?? null;
  }

  /** The player shot somebody down. */
  cheer(): void {
    const f = this.flyers[Math.floor(Math.random() * this.flyers.length)];
    if (f && Math.random() < 0.4) this.say('wingGood', f.who, 45);
  }

  /** One of the wing got a kill: they keep their cut. Returns what is left. */
  scored(who: Wingman, bounty: number): number {
    who.kills++;
    who.skill = Math.min(0.95, Math.round((who.skill + 0.012) * 1000) / 1000);
    this.say('wingKill', who, 12);
    return Math.round(bounty * (1 - who.cut));
  }

  /** One of the wing was shot down. */
  lost(npc: Npc): void {
    const { g } = this;
    const i = this.flyers.findIndex((f) => f.npc === npc);
    if (i < 0) return;
    const [f] = this.flyers.splice(i, 1);
    const { who } = f!;
    who.backAt = g.profile.played + AWAY;
    who.hull = 1;
    this.say('wingDown', who, 0, true);
    g.notice(`${who.name} ejected. Back in ${Math.round(AWAY / 60)} min`, 'bad', 6);
    this.wait = 4;
  }
}
