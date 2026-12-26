import { Quaternion, Vector3 } from 'three';
import { Rng } from '../core/rng.ts';
import { clamp } from '../core/math.ts';
import { pilotName } from '../galaxy/names.ts';
import { Craft, idleControls, steer, type Controls, type Performance } from './craft.ts';
import type { Effects } from './fx.ts';
import { hitSphere, type AsteroidFields } from './rocks.ts';
import type { Box, Models } from './assets.ts';
import { ShipModel, type ShipLook } from './ship-model.ts';

export interface Bolt {
  pos: Vector3;
  vel: Vector3;
  life: number;
  damage: number;
  from: Craft;
  color: [number, number, number];
  side: Side;
}

export interface Missile {
  pos: Vector3;
  vel: Vector3;
  target: Craft;
  from: Craft;
  life: number;
  damage: number;
  /** Turn rate in rad/s and top speed in m/s. */
  turn: number;
  top: number;
  /** The decoy that fooled it. */
  fooled: Decoy | null;
}

export interface Decoy {
  pos: Vector3;
  vel: Vector3;
  life: number;
}

export interface Pickup {
  pos: Vector3;
  vel: Vector3;
  kind: 'salvage' | 'ore';
  commodity: string;
  units: number;
  life: number;
}

/** Raiders, whoever fights them, and everyone who only wants to get home. */
export type Stance = 'hostile' | 'friend' | 'civil';
type Side = 'player' | Stance;
export type Role =
  | 'raider'
  | 'ace'
  | 'freighter'
  | 'shuttle'
  | 'miner'
  | 'patrol'
  | 'wing'
  | 'pilot';
type Peaceful = Exclude<Role, 'raider' | 'ace'>;

export const ROLE_NAMES: Record<Role, string> = {
  raider: 'Raider',
  ace: 'Wanted raider',
  freighter: 'Freighter',
  shuttle: 'Shuttle',
  miner: 'Prospector',
  patrol: 'Patrol',
  wing: 'Wingman',
  pilot: 'Independent',
};

/** Hull shape, and how the ship handles. */
const FLEET: Record<
  Peaceful,
  { looks: ShipLook[]; perf: Performance; hull: number; shield: number }
> = {
  freighter: {
    looks: ['freighter'],
    perf: { speed: 70, boost: 110, accel: 5, strafe: 4, turn: [0.08, 0.08, 0.1], agility: 0.8 },
    hull: 900,
    shield: 500,
  },
  shuttle: {
    looks: ['shuttle'],
    perf: { speed: 150, boost: 320, accel: 24, strafe: 14, turn: [0.45, 0.4, 0.7], agility: 1.8 },
    hull: 150,
    shield: 120,
  },
  miner: {
    looks: ['prospector'],
    perf: { speed: 110, boost: 220, accel: 16, strafe: 12, turn: [0.35, 0.35, 0.5], agility: 1.4 },
    hull: 320,
    shield: 160,
  },
  patrol: {
    looks: ['warden'],
    perf: { speed: 310, boost: 950, accel: 80, strafe: 30, turn: [1.15, 0.8, 2.3], agility: 4.4 },
    hull: 150,
    shield: 150,
  },
  wing: {
    looks: ['warden'],
    perf: { speed: 330, boost: 1150, accel: 88, strafe: 34, turn: [1.2, 0.85, 2.4], agility: 4.6 },
    hull: 190,
    shield: 220,
  },
  pilot: {
    looks: ['mintaka', 'alnitak', 'alnilam'],
    perf: { speed: 170, boost: 420, accel: 30, strafe: 16, turn: [0.5, 0.45, 0.8], agility: 2 },
    hull: 180,
    shield: 180,
  },
};

export interface Npc {
  id: number;
  name: string;
  craft: Craft;
  stance: Stance;
  role: Role;
  controls: Controls;
  /** Where it loiters while there is nobody to fight. */
  home: Vector3;
  /** What it does with its time. Returns true when it moved the ship itself. */
  brain: ((npc: Npc, dt: number) => boolean) | null;
  /** The brain keeps the stick even with a fight going on. */
  busy: boolean;
  /** Who sent it, so they can count their own. */
  tag: string;
  /** Who it is fighting, and seconds until it looks around again. */
  prey: Craft | null;
  glance: number;
  /** Someone it came for, chased before anyone else. */
  mark: Craft | null;
  state: 'patrol' | 'attack' | 'break';
  timer: number;
  cooldown: number;
  burst: number;
  skill: number;
  bounty: number;
  weave: number;
  /** Left on the rails, and seconds until it dares the next one. */
  missiles: number;
  reload: number;
  decoys: number;
}

export const BOLT_SPEED = 1500;
const PIRATE: [number, number, number] = [6, 0.5, 1.8];
const LAW: [number, number, number] = [0.7, 2.6, 7];
/** Decoys only fool a missile this close, in metres. */
export const DECOY_RANGE = 1800;

export interface CombatEvents {
  playerHit(damage: number, from: Vector3, hull: boolean): void;
  /** `by` is whoever hit it last. */
  killed(npc: Npc, byPlayer: boolean, by: Npc | undefined): void;
  fired(at: Vector3, player: boolean): void;
  /** A raider let a missile go at the player. */
  launched(at: Vector3): void;
  boom(at: Vector3, size: number): void;
  /** A bolt from the player struck something. */
  struck(npc: Npc): void;
}

let nextId = 1;

/** Shots, missiles and everyone who is not the player. */
export class Combat {
  readonly bolts: Bolt[] = [];
  readonly missiles: Missile[] = [];
  readonly decoys: Decoy[] = [];
  readonly npcs: Npc[] = [];
  private readonly rng = new Rng(Date.now() & 0xffffff);

  constructor(
    private readonly models: Models,
    private readonly fx: Effects,
    private readonly on: CombatEvents,
    private readonly scene: { add(o: unknown): void },
  ) {}

  get hostiles(): Npc[] {
    return this.npcs.filter((n) => n.stance === 'hostile');
  }

  get friends(): Npc[] {
    return this.npcs.filter((n) => n.stance === 'friend');
  }

  spawnRaider(at: Vector3, toward: Vector3, level: number, ace = false): Npc {
    const model = new ShipModel(this.models, 'raider', [1, 0.25, 0.55]);
    const tough = ace ? 3 : 1;
    const craft = new Craft(
      model,
      {
        speed: 290 + level * 14 + (ace ? 40 : 0),
        boost: ace ? 1050 : 860,
        accel: ace ? 92 : 72,
        strafe: 26,
        turn: [1.0 + level * 0.05, 0.7, 2.2],
        agility: 4,
      },
      (46 + level * 26) * tough,
      (28 + level * 22) * tough,
      5,
    );
    craft.pos.copy(at);
    craft.rot.copy(lookAlong(toward.clone().sub(at).normalize(), new Vector3(0, 1, 0)));
    return this.add({
      name: pilotName(this.rng),
      craft,
      stance: 'hostile',
      role: ace ? 'ace' : 'raider',
      home: toward.clone(),
      skill: ace ? 1 : clamp(0.32 + level * 0.12, 0, 1),
      bounty: (380 + level * 260) * (ace ? 4 : 1),
      missiles: ace
        ? 3
        : level > 0 && this.rng.chance(0.3 + level * 0.15)
          ? 1 + Math.floor(level / 3)
          : 0,
      reload: this.rng.range(4, 9),
      decoys: ace ? 3 : level > 2 ? 1 : 0,
    });
  }

  /** Anyone who is not a raider. */
  spawn(role: Peaceful, at: Vector3, face: Vector3, look?: ShipLook): Npc {
    const spec = FLEET[role];
    // The bigger fleet arrives after the menu does; until then, ships we already have stand in.
    const wanted = look ?? this.rng.pick(spec.looks);
    const spare = role === 'freighter' || role === 'miner' ? 'alnilam' : 'mintaka';
    const id = this.models.ships[wanted] ? wanted : spare;
    const model = new ShipModel(this.models, id, PLUMES[role]);
    model.gearDown = false;
    model.gear = 0;
    const craft = new Craft(model, { ...spec.perf }, spec.hull, spec.shield, 8);
    craft.pos.copy(at);
    craft.rot.copy(lookAlong(face.clone().normalize(), new Vector3(0, 1, 0)));
    const armed = role === 'patrol' || role === 'wing';
    return this.add({
      name: pilotName(this.rng),
      craft,
      stance: armed ? 'friend' : 'civil',
      role,
      home: at.clone(),
      skill: role === 'wing' ? 0.7 : armed ? 0.55 : 0,
      bounty: 0,
    });
  }

  private add(
    n: Partial<Npc> & Pick<Npc, 'name' | 'craft' | 'stance' | 'role' | 'home' | 'skill' | 'bounty'>,
  ): Npc {
    n.craft.carving = n.role === 'ace' ? 0.3 : 0.18;
    const npc: Npc = {
      id: nextId++,
      controls: idleControls(),
      brain: null,
      busy: false,
      tag: '',
      prey: null,
      glance: 0,
      mark: null,
      state: 'patrol',
      timer: this.rng.range(1, 4),
      cooldown: this.rng.range(0.5, 2),
      burst: 0,
      weave: this.rng.range(0, 6.28),
      missiles: 0,
      reload: 0,
      decoys: 0,
      ...n,
    };
    this.scene.add(npc.craft.model.root);
    this.npcs.push(npc);
    return npc;
  }

  remove(npc: Npc): void {
    npc.craft.model.dispose();
    const i = this.npcs.indexOf(npc);
    if (i >= 0) this.npcs.splice(i, 1);
  }

  clear(): void {
    for (const n of this.npcs.slice()) this.remove(n);
    this.bolts.length = 0;
    this.missiles.length = 0;
    this.decoys.length = 0;
  }

  fire(
    from: Craft,
    muzzle: Vector3,
    dir: Vector3,
    damage: number,
    color: [number, number, number],
    flash = 1.1,
    side: Side = 'player',
  ): void {
    this.bolts.push({
      pos: muzzle.clone(),
      vel: dir.clone().multiplyScalar(BOLT_SPEED).add(from.vel),
      life: 2.1,
      damage,
      from,
      color,
      side,
    });
    this.fx.puff('glow', muzzle, from.vel, flash, 0.07, color, 1.4, 0.4);
    this.on.fired(muzzle, side === 'player');
  }

  /** Throws out a fan of burning decoys; returns how many missiles took the bait. */
  release(from: Craft, odds: number): number {
    let first: Decoy | null = null;
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + this.rng.range(0, 0.6);
      const out = new Vector3(Math.cos(a), Math.sin(a) - 0.35, 0.7).applyQuaternion(from.rot);
      const d: Decoy = {
        pos: from.pos.clone().addScaledVector(out, from.radius * 0.6),
        vel: from.vel.clone().multiplyScalar(0.55).addScaledVector(out, this.rng.range(55, 95)),
        life: this.rng.range(2.6, 3.8),
      };
      first ??= d;
      this.decoys.push(d);
    }
    let fooled = 0;
    for (const m of this.missiles) {
      if (m.target !== from || m.fooled) continue;
      if (m.pos.distanceTo(from.pos) > DECOY_RANGE || !this.rng.chance(odds)) continue;
      m.fooled = first;
      fooled++;
    }
    return fooled;
  }

  /** The closest missile still chasing this craft. */
  inbound(craft: Craft): Missile | null {
    let best: Missile | null = null;
    let near = Infinity;
    for (const m of this.missiles) {
      const d = m.pos.distanceTo(craft.pos);
      if (m.target !== craft || m.fooled || d >= near) continue;
      near = d;
      best = m;
    }
    return best;
  }

  launch(
    from: Craft,
    muzzle: Vector3,
    target: Craft,
    damage: number,
    turn = 2.3,
    top = 1150,
  ): void {
    this.missiles.push({
      pos: muzzle.clone(),
      vel: from.vel.clone().addScaledVector(from.forward, 60),
      target,
      from,
      life: 14,
      damage,
      turn,
      top,
      fooled: null,
    });
  }

  /** Where to aim so a bolt meets the target. */
  static lead(from: Vector3, fromVel: Vector3, to: Vector3, toVel: Vector3): Vector3 {
    const rel = to.clone().sub(from);
    const v = toVel.clone().sub(fromVel);
    const a = v.lengthSq() - BOLT_SPEED * BOLT_SPEED;
    const b = 2 * rel.dot(v);
    const c = rel.lengthSq();
    const disc = b * b - 4 * a * c;
    let t = Math.sqrt(c) / BOLT_SPEED;
    if (disc > 0) {
      const root = Math.sqrt(disc);
      const t1 = (-b - root) / (2 * a);
      const t2 = (-b + root) / (2 * a);
      const best = Math.min(...[t1, t2].filter((x) => x > 0));
      if (Number.isFinite(best)) t = best;
    }
    return rel.addScaledVector(v, Math.min(t, 6)).add(from);
  }

  update(
    dt: number,
    player: Craft | null,
    camera: Vector3,
    rocks: AsteroidFields,
    lamp: number,
    time: number,
    collide: (p: Vector3, r: number) => Vector3 | null,
  ): void {
    for (const n of this.npcs.slice()) {
      const c = n.craft;
      const moved = this.think(n, dt, player, rocks);
      if (moved) c.quiet += dt;
      else {
        c.step(n.controls, dt, 0, 0, new Vector3(0, -1, 0), 0);
        c.pos.addScaledVector(c.vel, dt);
      }
      const push = moved
        ? null
        : (rocks.collide(c.pos, 7) ?? (n.stance === 'civil' ? null : collide(c.pos, 7)));
      if (push) {
        c.pos.add(push);
        const normal = push.normalize();
        const into = c.vel.dot(normal);
        if (into < 0) {
          c.vel.addScaledVector(normal, -into * 1.4);
          c.hit(-into * 0.12);
        }
      }
      const d = c.pos.distanceTo(camera);
      c.model.update({
        main: c.thrust,
        hover: c.hover,
        boost: c.boosting,
        lamp,
        time: time + n.id,
        dt,
        distance: d,
      });
      if (n.stance !== 'civil' && d < 9000)
        c.model.tips.forEach((tip, i) => {
          const at = c.toWorld(this.tip.copy(tip));
          const power = 0.12 + c.boosting * 0.5;
          const color = n.stance === 'hostile' ? RED_TRAIL : BLUE_TRAIL;
          this.fx.trail(`${n.id}/${i}`, at, power * lamp, color, 0.14, 0.9);
        });
      // A beaten ship says so: it smokes, then burns.
      const worn = c.hull / c.maxHull;
      if (worn < 0.55 && d < 5000 && Math.random() < dt * (worn < 0.28 ? 40 : 16)) {
        const at = c.pos.clone().addScaledVector(c.forward, -c.radius * 0.4);
        const back = c.vel.clone().multiplyScalar(0.55);
        const size = c.radius * 0.13;
        if (worn < 0.28) this.fx.puff('fire', at, back, size, 0.5, [1, 0.7, 0.5], 3, 1.6);
        this.fx.puff('smoke', at, back, size, 1.5, [0.12, 0.11, 0.11], 0.8, 3);
      }
      if (c.hull <= 0) {
        const size = clamp(c.radius * 0.85, 9, 40);
        this.fx.explosion(c.pos, c.vel, size);
        if (size > 20)
          for (let i = -1; i <= 1; i += 2)
            this.fx.explosion(
              c.pos.clone().addScaledVector(c.forward, i * c.radius * 0.6),
              c.vel,
              size * 0.6,
            );
        this.on.boom(c.pos, size);
        const by = c.quiet < 6 ? this.lastHitBy.get(c) : undefined;
        this.on.killed(
          n,
          player !== null && by === player,
          this.npcs.find((o) => o.craft === by),
        );
        this.remove(n);
      }
    }
    this.moveBolts(dt, player, rocks, collide);
    this.moveDecoys(dt);
    this.moveMissiles(dt, player);
  }

  /** Puts every ship where this frame's camera sees it. */
  place(camera: Vector3): void {
    for (const { craft: c } of this.npcs) {
      c.model.root.position.copy(c.pos).sub(camera);
      c.model.root.quaternion.copy(c.rot);
    }
  }

  private readonly tip = new Vector3();
  private readonly lastHitBy = new WeakMap<Craft, Craft>();

  /** Picks a fight, or sticks with the current one. */
  private foe(n: Npc, dt: number, player: Craft | null): Craft | null {
    if (n.stance === 'civil') return null;
    n.glance -= dt;
    const fit = (c: Craft | null) => c && !c.dead && c.hull > 0 && !c.landed;
    if (n.glance > 0 && fit(n.prey)) return n.prey;
    n.glance = this.rng.range(1, 2);
    const c = n.craft;
    // A fight that drifts off is a fight the player is no longer in.
    const strayed = (o: Craft, reach: number) =>
      player ? Math.max(0, o.pos.distanceTo(player.pos) - reach) : 0;
    // A friend who chased too far breaks off and comes back.
    if (n.stance === 'friend' && n.role === 'wing' && strayed(c, 3500) > 0) return (n.prey = null);
    if (n.stance === 'hostile' && !n.mark && player && fit(player)) {
      const off = strayed(c, 3500);
      if (off > 0 && off < 20000) return (n.prey = player);
    }
    const law = n.role === 'patrol';
    const list: Craft[] = (
      n.stance === 'hostile'
        ? // The law only fights those who fight it.
          this.npcs.filter((o) => (law ? o.role === 'wing' : o.stance !== 'hostile'))
        : this.hostiles.filter((o) => !law || o.role !== 'patrol')
    ).map((o) => o.craft);
    if (n.stance === 'hostile' && player && fit(player)) list.push(player);
    const angry = c.quiet < 3 ? this.lastHitBy.get(c) : null;
    const hunters = this.npcs.filter(
      (o) => o !== n && o.stance === 'hostile' && o.prey === player,
    ).length;
    let best = Infinity;
    let prey: Craft | null = null;
    for (const o of list) {
      if (o.hull <= 0) continue;
      let d = o.pos.distanceTo(c.pos);
      if (d > 9000) continue;
      if (o === angry) d *= 0.4;
      // Two at a time is a fight, everybody at once is a firing squad.
      if (n.stance === 'hostile' && o === player && hunters >= 2) d *= 3;
      if (o === n.mark) d *= n.stance === 'friend' ? 0.1 : 0.45;
      if (o === n.prey) d *= 0.8;
      // Two on one is quicker than one on one, twice.
      if (n.tag === 'crew' && this.npcs.some((w) => w !== n && w.tag === 'crew' && w.prey === o))
        d *= 0.6;
      if (n.stance === 'friend') d += strayed(o, 2500) * 2;
      // Help whoever is being hunted, starting with the player.
      if (n.stance === 'friend' && this.npcs.find((h) => h.craft === o)?.prey === player) d *= 0.6;
      if (d < best) {
        best = d;
        prey = o;
      }
    }
    n.prey = prey;
    return prey;
  }

  /** Works the stick. Returns true when the ship has already been moved. */
  private think(n: Npc, dt: number, player: Craft | null, rocks: AsteroidFields): boolean {
    const c = n.craft;
    const k = n.controls;
    n.timer -= dt;
    n.cooldown -= dt;
    if (n.brain && n.busy) return n.brain(n, dt);
    const foe = this.foe(n, dt, player);
    if (!foe && n.brain) return n.brain(n, dt);
    // Hired guns earn their pay: their cannons swing on a mount, and they stay on whoever they chase.
    const hired = n.tag === 'crew';
    let aim: Vector3;
    if (!foe) {
      n.state = 'patrol';
      const a = n.weave + performance.now() * 0.00009;
      aim = n.home
        .clone()
        .add(new Vector3(Math.cos(a) * 900, Math.sin(a * 1.7) * 300, Math.sin(a) * 900));
      k.throttle = 0.45;
      k.boost = false;
    } else {
      const rel = foe.pos.clone().sub(c.pos);
      const d = Math.max(1, rel.length() - Math.max(0, foe.radius - 15));
      if (n.state === 'patrol') {
        n.state = 'attack';
        n.timer = 9;
      }
      if (
        n.state === 'attack' &&
        (d < 160 || n.timer < 0 || (c.quiet < 0.3 && this.rng.chance(dt * 0.5)))
      ) {
        n.state = 'break';
        n.timer = this.rng.range(1.6, 3.2);
        n.weave = this.rng.range(0, 6.28);
      } else if (n.state === 'break' && n.timer < 0) {
        n.state = 'attack';
        n.timer = this.rng.range(9, 16);
      }
      if (n.state === 'attack') {
        aim = Combat.lead(c.pos, c.vel, foe.pos, foe.vel);
        const facing = c.forward.dot(aim.clone().sub(c.pos).normalize());
        k.throttle = d > 700 ? 1 : clamp(d / 900, 0.35, 1);
        // Burn from a good reserve until it is gone, rather than in coughs.
        k.boost = d > (hired ? 2600 : 1800) && (c.boostOn || c.boostCharge > 0.7);
        n.reload -= dt;
        if (n.missiles > 0 && n.reload < 0 && facing > 0.94 && d > 1100 && d < 4200) {
          n.missiles--;
          n.reload = this.rng.range(11, 18);
          const rail = c.pos.clone().addScaledVector(c.up, -c.radius * 0.5);
          this.launch(c, rail, foe, 72, 1.35 + n.skill * 0.35, 640);
          if (foe === player) this.on.launched(rail);
        }
        if (n.cooldown < 0 && facing > (hired ? 0.93 : 0.978) && d < 1800) {
          if (n.burst <= 0) n.burst = this.rng.int(4, 9);
          n.burst--;
          n.cooldown =
            n.burst > 0 ? 0.13 : this.rng.range(0.7, 1.7) * (hired ? 0.5 : 1) * (1.4 - n.skill);
          const guns = c.model.anchors('gun_');
          const muzzle = c.toWorld((guns[n.burst % guns.length] ?? new Vector3(0, 0, -8)).clone());
          const spread = (hired ? 0.006 : 0.0095) * (1.3 - n.skill);
          const dir = Combat.lead(muzzle, c.vel, foe.pos, foe.vel)
            .sub(muzzle)
            .normalize()
            .add(
              new Vector3(this.rng.gauss(), this.rng.gauss(), this.rng.gauss()).multiplyScalar(
                spread,
              ),
            )
            .normalize();
          // Ships fighting each other take their time, so the player can still matter.
          const share = foe === player ? 1 : hired ? 1.3 : 0.55;
          const damage = (6 + n.skill * 5) * share;
          const color = n.stance === 'hostile' && n.role !== 'patrol' ? PIRATE : LAW;
          this.fire(c, muzzle, dir, damage, color, 1.1, n.stance);
        }
      } else {
        const side = new Vector3(Math.cos(n.weave), Math.sin(n.weave), 0.4).applyQuaternion(c.rot);
        aim = c.pos.clone().addScaledVector(rel.normalize(), -500).addScaledVector(side, 900);
        k.throttle = 1;
        k.boost = d < 900;
      }
    }
    // Look a little ahead and pull away from rocks.
    const dir = aim.sub(c.pos).normalize();
    const block = rocks.raycast(c.pos, c.forward, Math.max(150, c.vel.length() * 1.6));
    if (block) {
      const away = c.pos
        .clone()
        .addScaledVector(c.forward, block.distance)
        .sub(block.rock.pos)
        .normalize();
      dir.addScaledVector(away, 2.4).normalize();
    }
    Object.assign(k, steer(c.rot, c.rate, dir, 2.4, null));
    k.roll = clamp(-k.yaw * 0.8, -1, 1);
    return false;
  }

  /** Pushes a sphere out of other ships. Returns the push, or null when clear. */
  bump(p: Vector3, r: number): Vector3 | null {
    for (const n of this.npcs) {
      const c = n.craft;
      if (c.pos.distanceToSquared(p) > (c.radius + r) ** 2) continue;
      const push = pushFromBox(p, r, c.pos, c.rot, c.model.sidecar.bounds, 0.82);
      if (push) return push;
    }
    return null;
  }

  private moveBolts(
    dt: number,
    player: Craft | null,
    rocks: AsteroidFields,
    collide: (p: Vector3, r: number) => Vector3 | null,
  ): void {
    let w = 0;
    const dir = new Vector3();
    for (const b of this.bolts) {
      b.life -= dt;
      const speed = b.vel.length();
      dir.copy(b.vel).divideScalar(speed);
      const range = speed * dt;
      let stop = Infinity;
      let struck: Craft | null = null;
      let npc: Npc | null = null;
      for (const n of this.npcs) {
        if (n.craft === b.from || friendly(b.side, n.stance)) continue;
        const { craft } = n;
        const t =
          craft.radius > 24
            ? hitBox(b.pos, dir, craft.pos, craft.rot, craft.model.sidecar.bounds)
            : hitSphere(b.pos, dir, craft.pos, craft.radius * 0.72);
        if (t !== null && t < range && t < stop) {
          stop = t;
          struck = n.craft;
          npc = n;
        }
      }
      if (player && b.side === 'hostile' && !player.dead) {
        const t = hitSphere(b.pos, dir, player.pos, player.radius * 0.62);
        if (t !== null && t < range && t < stop) {
          stop = t;
          struck = player;
          npc = null;
        }
      }
      const rock = rocks.raycast(b.pos, dir, range);
      if (rock && rock.distance < stop) {
        stop = rock.distance;
        struck = null;
      }
      const at = b.pos.clone().addScaledVector(dir, Math.min(stop, range));
      if (stop <= range) {
        if (struck) {
          const through = struck.hit(b.damage);
          this.lastHitBy.set(struck, b.from);
          this.fx.impact(
            at,
            struck.vel,
            through ? [1, 0.6, 0.25] : [0.35, 0.8, 1],
            through ? 1.2 : 1.8,
          );
          if (struck === player) this.on.playerHit(b.damage, b.from.pos, through);
          else if (npc && b.from === player) this.on.struck(npc);
        } else this.fx.impact(at, new Vector3(), [1, 0.7, 0.4], 1);
        continue;
      }
      if (b.life <= 0 || collide(at, 0.4)) {
        if (b.life > 0) this.fx.impact(at, new Vector3(), [1, 0.7, 0.4], 1);
        continue;
      }
      b.pos.copy(at);
      this.fx.beam(b.pos, b.pos.clone().addScaledVector(dir, -15), b.color, 0.16);
      this.bolts[w++] = b;
    }
    this.bolts.length = w;
  }

  private moveDecoys(dt: number): void {
    let w = 0;
    for (const d of this.decoys) {
      d.life -= dt;
      if (d.life <= 0) continue;
      d.vel.multiplyScalar(Math.exp(-0.5 * dt));
      d.pos.addScaledVector(d.vel, dt);
      this.fx.puff('glow', d.pos, d.vel, 2.4, 0.09, [6, 4.2, 2], 2, 0.5);
      this.fx.puff('smoke', d.pos, new Vector3(), 0.5, 1.3, [0.6, 0.58, 0.55], 0.5, 2.2);
      this.decoys[w++] = d;
    }
    this.decoys.length = w;
  }

  private moveMissiles(dt: number, player: Craft | null): void {
    let w = 0;
    for (const m of this.missiles) {
      m.life -= dt;
      const t = m.target;
      const alive = !t.dead && t.hull > 0;
      const speed = Math.min(m.top, m.vel.length() + 330 * dt);
      const raider = this.npcs.find((n) => n.craft === t);
      if (raider?.decoys && !m.fooled && m.pos.distanceTo(t.pos) < 700) {
        raider.decoys--;
        this.release(t, 0.6);
      }
      // A fooled missile flies at the light it saw, and goes off when it gets there.
      if (m.fooled) {
        const to = m.fooled.pos.clone().sub(m.pos);
        if (to.length() < 30 || m.fooled.life <= 0) {
          this.fx.explosion(m.pos, new Vector3(), 3);
          this.on.boom(m.pos, 3);
          continue;
        }
        m.vel.lerp(to.normalize().multiplyScalar(speed), Math.min(1, 5 * dt));
        m.pos.addScaledVector(m.vel, dt);
        this.fx.puff('fire', m.pos, new Vector3(), 0.9, 0.35, [1, 0.7, 0.5], 2.5, 1);
        this.missiles[w++] = m;
        continue;
      }
      const dir = m.vel.clone().normalize();
      if (alive && m.life < 13.6) {
        const eta = t.pos.distanceTo(m.pos) / Math.max(speed, 1);
        const want = t.pos.clone().addScaledVector(t.vel, Math.min(eta, 3)).sub(m.pos).normalize();
        const angle = dir.angleTo(want);
        if (angle > 1e-4) dir.lerp(want, Math.min(1, (m.turn * dt) / angle)).normalize();
      }
      m.vel.copy(dir).multiplyScalar(speed);
      m.pos.addScaledVector(m.vel, dt);
      this.fx.puff('fire', m.pos, new Vector3(), 0.9, 0.35, [1, 0.7, 0.5], 2.5, 1);
      this.fx.puff('smoke', m.pos, new Vector3(), 0.7, 1.6, [0.5, 0.5, 0.5], 0.5, 2.6);
      if (alive && m.pos.distanceTo(t.pos) < t.radius + speed * dt * 0.6) {
        t.hit(m.damage);
        this.lastHitBy.set(t, m.from);
        this.fx.explosion(m.pos, t.vel, 4);
        this.on.boom(m.pos, 4);
        if (t === player) this.on.playerHit(m.damage, m.pos, true);
        continue;
      }
      if (m.life > 0) this.missiles[w++] = m;
    }
    this.missiles.length = w;
  }
}

/** Shots pass through whoever is on the same side. */
const friendly = (from: Side, to: Stance): boolean =>
  from === 'hostile' ? to === 'hostile' : from === 'friend' ? to !== 'hostile' : to === 'friend';

const RED_TRAIL: [number, number, number] = [2.6, 0.5, 1.1];
const BLUE_TRAIL: [number, number, number] = [0.5, 1.1, 2.6];
const PLUMES: Record<Peaceful, [number, number, number]> = {
  freighter: [1, 0.55, 0.25],
  shuttle: [1, 0.65, 0.35],
  miner: [1, 0.8, 0.3],
  patrol: [0.4, 0.65, 1],
  wing: [0.4, 0.65, 1],
  pilot: [0.45, 0.75, 1],
};

const invert = new Quaternion();

/** Distance along a ray to a turned box, or null. */
export function hitBox(
  from: Vector3,
  dir: Vector3,
  centre: Vector3,
  rot: Quaternion,
  box: Box,
): number | null {
  invert.copy(rot).invert();
  const o = from.clone().sub(centre).applyQuaternion(invert).toArray();
  const d = dir.clone().applyQuaternion(invert).toArray();
  let near = 0;
  let far = Infinity;
  for (let i = 0; i < 3; i++) {
    const a = (box.min[i]! - o[i]!) / (d[i]! || 1e-9);
    const b = (box.max[i]! - o[i]!) / (d[i]! || 1e-9);
    near = Math.max(near, Math.min(a, b));
    far = Math.min(far, Math.max(a, b));
  }
  return near <= far ? near : null;
}

/** The shortest way out of a turned box for a sphere, or null when it is clear. */
export function pushFromBox(
  p: Vector3,
  r: number,
  centre: Vector3,
  rot: Quaternion,
  box: Box,
  shrink = 1,
): Vector3 | null {
  invert.copy(rot).invert();
  const l = p.clone().sub(centre).applyQuaternion(invert).toArray();
  let axis = 0;
  let best = Infinity;
  for (let i = 0; i < 3; i++) {
    const mid = (box.min[i]! + box.max[i]!) / 2;
    const half = ((box.max[i]! - box.min[i]!) / 2) * shrink + r;
    const gap = half - Math.abs(l[i]! - mid);
    if (gap <= 0) return null;
    if (gap < Math.abs(best)) {
      best = gap * Math.sign(l[i]! - mid || 1);
      axis = i;
    }
  }
  return new Vector3().setComponent(axis, best).applyQuaternion(rot);
}

export const lookAlong = (dir: Vector3, up: Vector3): Quaternion => {
  const q = new Quaternion().setFromUnitVectors(new Vector3(0, 0, -1), dir.clone().normalize());
  const u = new Vector3(0, 1, 0).applyQuaternion(q);
  const flat = up.clone().addScaledVector(dir, -up.dot(dir));
  if (flat.lengthSq() < 1e-6) return q;
  const angle = Math.atan2(new Vector3().crossVectors(u, flat).dot(dir), u.dot(flat));
  return new Quaternion().setFromAxisAngle(dir.clone().normalize(), angle).multiply(q);
};
