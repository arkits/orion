import { Quaternion, Vector3 } from 'three';
import { Rng } from '../core/rng.ts';
import { clamp } from '../core/math.ts';
import { pilotName } from '../galaxy/names.ts';
import type { Models } from './assets.ts';
import { Craft, idleControls, steer, type Controls } from './craft.ts';
import type { Effects } from './fx.ts';
import { hitSphere, type AsteroidFields } from './rocks.ts';
import { ShipModel } from './ship-model.ts';

export interface Bolt {
  pos: Vector3;
  vel: Vector3;
  life: number;
  damage: number;
  from: Craft;
  color: [number, number, number];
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

export type Stance = 'hostile' | 'traffic';

export interface Npc {
  id: number;
  name: string;
  craft: Craft;
  stance: Stance;
  controls: Controls;
  /** Traffic flies between these; raiders circle the first. */
  route: Vector3[];
  leg: number;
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
/** Decoys only fool a missile this close, in metres. */
export const DECOY_RANGE = 1800;

export interface CombatEvents {
  playerHit(damage: number, from: Vector3, hull: boolean): void;
  killed(npc: Npc, byPlayer: boolean): void;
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

  spawnRaider(at: Vector3, toward: Vector3, level: number): Npc {
    const model = new ShipModel(this.models, 'raider', [1, 0.25, 0.55]);
    const hull = 46 + level * 26;
    const craft = new Craft(
      model,
      {
        speed: 290 + level * 14,
        boost: 860,
        accel: 72,
        strafe: 26,
        turn: [1.0 + level * 0.05, 0.7, 2.2],
        agility: 4,
      },
      hull,
      28 + level * 22,
      5,
    );
    craft.pos.copy(at);
    craft.rot.setFromUnitVectors(new Vector3(0, 0, -1), toward.clone().sub(at).normalize());
    return this.add({
      name: pilotName(this.rng),
      craft,
      stance: 'hostile',
      route: [toward.clone()],
      skill: clamp(0.32 + level * 0.12, 0, 1),
      bounty: 380 + level * 260,
      missiles: level > 0 && this.rng.chance(0.3 + level * 0.15) ? 1 + Math.floor(level / 3) : 0,
      reload: this.rng.range(4, 9),
      decoys: level > 2 ? 1 : 0,
    });
  }

  spawnTraffic(ship: 'mintaka' | 'alnitak' | 'alnilam', route: Vector3[]): Npc {
    const model = new ShipModel(this.models, ship);
    model.gearDown = false;
    model.gear = 0;
    const craft = new Craft(
      model,
      { speed: 130, boost: 200, accel: 16, strafe: 12, turn: [0.35, 0.3, 0.6], agility: 1.6 },
      200,
      200,
      10,
    );
    craft.pos.copy(route[0]!);
    craft.rot.setFromUnitVectors(
      new Vector3(0, 0, -1),
      route[1]!.clone().sub(route[0]!).normalize(),
    );
    return this.add({
      name: pilotName(this.rng),
      craft,
      stance: 'traffic',
      route,
      skill: 0,
      bounty: 0,
      leg: 1,
    });
  }

  private add(
    n: Partial<Npc> & Pick<Npc, 'name' | 'craft' | 'stance' | 'route' | 'skill' | 'bounty'>,
  ): Npc {
    const npc: Npc = {
      id: nextId++,
      controls: idleControls(),
      leg: 0,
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
  ): void {
    this.bolts.push({
      pos: muzzle.clone(),
      vel: dir.clone().multiplyScalar(BOLT_SPEED).add(from.vel),
      life: 2.1,
      damage,
      from,
      color,
    });
    this.fx.puff('glow', muzzle, from.vel, flash, 0.07, color, 1.4, 0.4);
    this.on.fired(muzzle, from !== undefined && !this.npcs.some((n) => n.craft === from));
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
      this.think(n, dt, player, rocks);
      const c = n.craft;
      c.step(n.controls, dt, 0, 0, new Vector3(0, -1, 0), 0);
      c.pos.addScaledVector(c.vel, dt);
      const push = rocks.collide(c.pos, 7) ?? (n.stance === 'hostile' ? collide(c.pos, 7) : null);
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
      c.model.root.position.copy(c.pos).sub(camera);
      c.model.root.quaternion.copy(c.rot);
      c.model.update({
        main: c.thrust,
        hover: 0,
        boost: c.boosting,
        lamp,
        time: time + n.id,
        dt,
        distance: d,
      });
      if (n.stance === 'hostile' && d < 9000)
        c.model.tips.forEach((tip, i) => {
          const at = c.toWorld(this.tip.copy(tip));
          const power = 0.12 + c.boosting * 0.5;
          this.fx.trail(`${n.id}/${i}`, at, power * lamp, [2.6, 0.5, 1.1], 0.14, 0.9);
        });
      if (c.hull <= 0) {
        this.fx.explosion(c.pos, c.vel, 9);
        this.on.boom(c.pos, 9);
        this.on.killed(n, player !== null && c.quiet < 6 && this.lastHitBy.get(c) === player);
        this.remove(n);
      }
    }
    this.moveBolts(dt, player, rocks, collide);
    this.moveDecoys(dt);
    this.moveMissiles(dt, player);
  }

  private readonly tip = new Vector3();
  private readonly lastHitBy = new WeakMap<Craft, Craft>();

  private think(n: Npc, dt: number, player: Craft | null, rocks: AsteroidFields): void {
    const c = n.craft;
    const k = n.controls;
    n.timer -= dt;
    n.cooldown -= dt;
    if (n.stance === 'traffic') {
      const to = n.route[n.leg]!;
      const rel = to.clone().sub(c.pos);
      if (rel.length() < 120) n.leg = (n.leg + 1) % n.route.length;
      Object.assign(k, steer(c.rot, c.rate, rel.normalize(), 1.4, null));
      k.throttle = 0.8;
      k.boost = false;
      return;
    }
    const seen = player && !player.dead && player.pos.distanceTo(c.pos) < 9000 && !player.landed;
    let aim: Vector3;
    if (!seen) {
      n.state = 'patrol';
      const home = n.route[0]!;
      const a = n.weave + performance.now() * 0.00009;
      aim = home
        .clone()
        .add(new Vector3(Math.cos(a) * 900, Math.sin(a * 1.7) * 300, Math.sin(a) * 900));
      k.throttle = 0.45;
      k.boost = false;
    } else {
      const rel = player.pos.clone().sub(c.pos);
      const d = rel.length();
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
        aim = Combat.lead(c.pos, c.vel, player.pos, player.vel);
        const facing = c.forward.dot(aim.clone().sub(c.pos).normalize());
        k.throttle = d > 700 ? 1 : clamp(d / 900, 0.35, 1);
        // Burn from a good reserve until it is gone, rather than in coughs.
        k.boost = d > 1800 && (c.boostOn || c.boostCharge > 0.7);
        n.reload -= dt;
        if (n.missiles > 0 && n.reload < 0 && facing > 0.94 && d > 1100 && d < 4200) {
          n.missiles--;
          n.reload = this.rng.range(11, 18);
          const rail = c.pos.clone().addScaledVector(c.up, -c.radius * 0.5);
          this.launch(c, rail, player, 72, 1.35 + n.skill * 0.35, 640);
          this.on.launched(rail);
        }
        if (n.cooldown < 0 && facing > 0.978 && d < 1800) {
          if (n.burst <= 0) n.burst = this.rng.int(4, 9);
          n.burst--;
          n.cooldown = n.burst > 0 ? 0.13 : this.rng.range(0.7, 1.7) * (1.4 - n.skill);
          const guns = c.model.anchors('gun_');
          const muzzle = c.toWorld(guns[n.burst % guns.length]!);
          const spread = 0.0095 * (1.3 - n.skill);
          const dir = Combat.lead(muzzle, c.vel, player.pos, player.vel)
            .sub(muzzle)
            .normalize()
            .add(
              new Vector3(this.rng.gauss(), this.rng.gauss(), this.rng.gauss()).multiplyScalar(
                spread,
              ),
            )
            .normalize();
          this.fire(c, muzzle, dir, 6 + n.skill * 5, PIRATE);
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
        if (n.craft === b.from || (n.stance === 'hostile' && b.from !== player)) continue;
        const t = hitSphere(b.pos, dir, n.craft.pos, n.craft.radius * 0.72);
        if (t !== null && t < range && t < stop) {
          stop = t;
          struck = n.craft;
          npc = n;
        }
      }
      if (player && b.from !== player && !player.dead) {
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

export const lookAlong = (dir: Vector3, up: Vector3): Quaternion => {
  const q = new Quaternion().setFromUnitVectors(new Vector3(0, 0, -1), dir.clone().normalize());
  const u = new Vector3(0, 1, 0).applyQuaternion(q);
  const flat = up.clone().addScaledVector(dir, -up.dot(dir));
  if (flat.lengthSq() < 1e-6) return q;
  const angle = Math.atan2(new Vector3().crossVectors(u, flat).dot(dir), u.dot(flat));
  return new Quaternion().setFromAxisAngle(dir.clone().normalize(), angle).multiply(q);
};
