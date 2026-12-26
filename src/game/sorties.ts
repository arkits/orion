import { Quaternion, Vector3 } from 'three';
import type { AsteroidField, StarSystem } from '../galaxy/types.ts';
import { lookAlong, type Npc } from './combat.ts';
import { COMMODITIES, type CommodityId, type ShipId } from './data.ts';
import type { Game } from './game.ts';
import type { Courses } from './courses.ts';
import { MEDAL_NAMES, medalTime } from './records.ts';
import { RingRun, formatClock } from './rings.ts';
import { holdFree } from './save.ts';
import type { Beacon, Task } from './signals.ts';

export type SortieId = 'dogfight' | 'canyon' | 'cave' | 'rings' | 'dig';
export type Rank = 'S' | 'A' | 'B' | 'C' | 'D';

export interface SortieSpec {
  id: SortieId;
  name: string;
  place: string;
  brief: string;
  length: string;
  ship: ShipId;
}

export const SORTIES: Record<SortieId, SortieSpec> = {
  dogfight: {
    id: 'dogfight',
    name: 'Dogfight',
    place: 'Rings of Saturn',
    brief:
      'Three waves of raiders among the rocks. A wingman joins for the second, and an ace with missiles leads the third.',
    length: '4 min',
    ship: 'alnitak',
  },
  canyon: {
    id: 'canyon',
    name: 'Canyon run',
    place: 'Noctis Labyrinthus, Mars',
    brief:
      'Twenty-seven kilometres between red walls. Your best run comes back as a ghost to race against.',
    length: '1 min',
    ship: 'mintaka',
  },
  cave: {
    id: 'cave',
    name: 'Cave run',
    place: 'Marius Hills, Moon',
    brief:
      'An old lava tube, lit by crystals and by holes where the roof fell in. Mind what hangs from the ceiling.',
    length: '1 min',
    ship: 'mintaka',
  },
  rings: {
    id: 'rings',
    name: 'Ring run',
    place: 'Low over the Moon',
    brief:
      'Sixteen gates laid across the craters. Every gate tops up your boost, and so does flying close to the ground.',
    length: '1 min',
    ship: 'mintaka',
  },
  dig: {
    id: 'dig',
    name: 'Mining shift',
    place: 'Lagrange Tailings',
    brief:
      'Three minutes to crack the richest rock you can find. Let go of the beam inside the green band. Somebody may come for your load.',
    length: '3 min',
    ship: 'alnilam',
  },
};

export interface Result {
  id: SortieId;
  ship: ShipId;
  won: boolean;
  title: string;
  score: number;
  rank: Rank;
  lines: [name: string, value: string][];
  record: boolean;
}

export interface Best {
  score: number;
  rank: Rank;
}
const KEY = 'orion.sorties.1';

export function bests(): Partial<Record<SortieId, Best>> {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Record<SortieId, Best>>;
  } catch {
    return {};
  }
}

/** Keeps a score if it is the best yet; true when it was. */
export function keepBest(id: SortieId, score: number, rank: Rank): boolean {
  const all = bests();
  if ((all[id]?.score ?? 0) >= score) return false;
  all[id] = { score, rank };
  try {
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    // A full or blocked store only costs the record.
  }
  return true;
}

export const rankOf = (score: number, [s, a, b, c]: readonly [number, number, number, number]) =>
  (score >= s ? 'S' : score >= a ? 'A' : score >= b ? 'B' : score >= c ? 'C' : 'D') as Rank;

/** One mission flown from the main menu. It never touches the career. */
export abstract class Sortie {
  readonly task: Task = { title: '', text: '' };
  result: Result | null = null;
  /** Seconds the last moment is held before the score comes up. */
  hold = 3;
  time = 0;
  shots = 0;
  hits = 0;

  constructor(
    readonly g: Game,
    readonly spec: SortieSpec,
    readonly ship: ShipId,
  ) {}

  /** Changes the system before any of it is loaded. */
  prepare(_system: StarSystem): void {}
  /** Puts everything in place while the screen is dark. */
  abstract setup(): Promise<void>;
  abstract update(dt: number): void;
  abstract score(won: boolean): { score: number; lines: Result['lines']; title: string };
  abstract readonly marks: readonly [number, number, number, number];
  beacons(): Beacon[] {
    return [];
  }
  killed(_npc: Npc, _mine: boolean): void {}
  mined(_id: CommodityId, _units: number): void {}
  clear(): void {}

  finish(won: boolean): void {
    if (this.result) return;
    const { score, lines, title } = this.score(won);
    const total = Math.max(0, Math.round(score));
    const rank = won ? rankOf(total, this.marks) : 'D';
    this.result = {
      id: this.spec.id,
      ship: this.ship,
      won,
      title,
      score: total,
      rank,
      lines,
      record: won && keepBest(this.spec.id, total, rank),
    };
  }

  protected field(at: Vector3, radius: number, richness: number): AsteroidField {
    const f: AsteroidField = {
      id: `sortie/${this.spec.id}`,
      name: this.spec.place,
      position: at,
      radius,
      seed: 77123,
      richness,
    };
    this.g.system.fields.push(f);
    return f;
  }
}

class Dogfight extends Sortie {
  readonly marks = [3100, 2500, 1700, 900] as const;
  private wave = -1;
  private rest = 5;
  private readonly middle = new Vector3();
  private points = 0;
  private kills = 0;
  private wing: Npc | null = null;
  private hurtCall = false;
  private static readonly WAVES = [
    { n: 2, level: 0, ace: false, wing: false },
    { n: 3, level: 1, ace: false, wing: true },
    { n: 2, level: 1, ace: true, wing: true },
  ];

  async setup(): Promise<void> {
    const { g } = this;
    const saturn = g.system.bodies.find((b) => b.id === 'sol/saturn')!;
    const sun = g.system.stars[0]!.position.clone().sub(saturn.position).normalize();
    const pole = new Vector3(0, 1, 0).applyQuaternion(saturn.rotation).normalize();
    const side = new Vector3().crossVectors(sun, pole).normalize();
    // High over the lit side, with the planet and its rings behind the fight.
    const out = sun
      .clone()
      .multiplyScalar(0.75)
      .addScaledVector(side, 0.8)
      .addScaledVector(pole, 0.42)
      .normalize();
    const c = g.craft;
    c.pos.copy(saturn.position).addScaledVector(out, saturn.radius * 3.4);
    const look = saturn.position
      .clone()
      .addScaledVector(side, saturn.radius * 0.9)
      .sub(c.pos);
    c.rot.copy(lookAlong(look.normalize(), pole));
    c.vel.copy(c.forward).multiplyScalar(150);
    this.middle.copy(c.pos).addScaledVector(c.forward, 3200);
    this.field(this.middle.clone(), 8500, 0.5);
    g.fields.keepOut.push({ at: c.pos.clone(), radius: 900 });
    g.controls.throttle = 0.5;
    g.comms.say('allShips', 'Traffic control', g.time, { gap: 0 });
    this.task.title = 'Raiders inbound';
    this.task.text =
      'Steer with the mouse, throttle with {throttleUp} and {throttleDown}. Fire with {fire}.';
  }

  private raiders(): Npc[] {
    return this.g.combat.npcs.filter((n) => n.stance === 'hostile');
  }

  update(dt: number): void {
    const { g } = this;
    if (this.result) return;
    const c = g.craft;
    this.time += dt;
    const { task } = this;
    if (this.rest > 0) {
      this.rest -= dt;
      task.clock =
        this.wave < 0 ? String(Math.ceil(Math.max(0, this.rest))) : formatClock(this.time);
      if (this.rest <= 0) this.launch(++this.wave);
      return;
    }
    const left = this.raiders();
    task.clock = formatClock(this.time);
    task.tally = `Wave ${this.wave + 1} of 3, ${left.length} left`;
    this.chatter();
    if (left.length) return;
    if (this.wave === Dogfight.WAVES.length - 1) {
      if (this.wing) g.comms.say('wingClear', this.wing.name, g.time, { urgent: true, gap: 0 });
      this.finish(true);
      return;
    }
    this.rest = 7;
    c.shield = c.maxShield;
    c.hull = Math.min(c.maxHull, c.hull + c.maxHull * 0.5);
    g.ship.missiles = Math.min(g.spec.missiles, g.ship.missiles + 3);
    task.title = 'Wave clear';
    task.text = 'Shields recharged, hull patched, three missiles loaded.';
    delete task.tally;
    g.audio.play('reward', 0.8);
  }

  private launch(k: number): void {
    const { g, task } = this;
    const c = g.craft;
    const wave = Dogfight.WAVES[k]!;
    const right = new Vector3(1, 0, 0).applyQuaternion(c.rot);
    const from = (i: number, n: number) =>
      c.pos
        .clone()
        .addScaledVector(c.forward, 2500 + i * 160)
        .addScaledVector(right, (i - (n - 1) / 2) * 420)
        .addScaledVector(c.up, 180 - i * 90);
    const total = wave.n + (wave.ace ? 1 : 0);
    for (let i = 0; i < total; i++) {
      const ace = wave.ace && i === 0;
      const at = from(i, total);
      const n = g.combat.spawnRaider(at, c.pos, wave.level, ace);
      n.home.copy(this.middle);
      n.tag = 'sortie';
      // The first two are there to be learned on.
      if (!k) n.skill = 0.15;
      g.traffic.foldIn(n, at, c.pos.clone().sub(at), 220);
    }
    if (wave.wing && !(this.wing && g.combat.npcs.includes(this.wing))) {
      const at = c.pos.clone().addScaledVector(right, 90).addScaledVector(c.forward, 60);
      const n = g.combat.spawn('wing', at, c.forward);
      n.name = 'Vane';
      n.tag = 'sortie';
      n.brain = (npc, dt) => (g.formUp(npc, new Vector3(70, 8, 30), dt), true);
      g.traffic.foldIn(n, at, c.forward, Math.max(150, c.vel.length()));
      this.wing = n;
      this.hurtCall = false;
      g.comms.say('wingReady', 'Vane', g.time + 1, { gap: 0 });
      g.comms.say('wingEngage', 'Vane', g.time + 3, { gap: 0 });
    }
    g.alarm(total);
    if (k === 0) {
      task.title = 'Wave 1';
      task.text =
        'Put your nose on the green ring ahead of the target and fire. {nearestHostile} picks the next one.';
      g.comms.say('foeHello', this.raiders()[0]!.name, g.time, { gap: 0 });
    } else if (k === 1) {
      task.title = 'Wave 2';
      task.text = 'Hold a target in view until it locks, then send a missile with {missile}.';
      g.comms.say('foeRally', this.raiders()[0]!.name, g.time + 2, { gap: 0 });
    } else {
      const ace = this.raiders()[0]!;
      g.lock = ace;
      task.title = `Wave 3: ${ace.name}`;
      task.text = 'The ace carries missiles. Drop decoys with {decoy} once one is close.';
      g.comms.say('foeAce', ace.name, g.time, { urgent: true, gap: 0 });
    }
  }

  private chatter(): void {
    const { g, wing } = this;
    if (!wing || !g.combat.npcs.includes(wing)) return;
    const w = wing.craft;
    if (!this.hurtCall && w.hull < w.maxHull * 0.5) {
      this.hurtCall = true;
      g.comms.say('wingHit', wing.name, g.time, { urgent: true });
    }
    const behind = this.raiders().some((n) => {
      const rel = n.craft.pos.clone().sub(g.craft.pos);
      return (
        n.prey === g.craft &&
        n.state === 'attack' &&
        rel.length() < 900 &&
        rel.normalize().dot(g.craft.forward) < -0.7
      );
    });
    if (behind) g.comms.say('wingBreak', wing.name, g.time, { urgent: true, gap: 25 });
  }

  override killed(npc: Npc, mine: boolean): void {
    const { g } = this;
    if (npc === this.wing) {
      g.comms.say('wingDown', npc.name, g.time, { urgent: true, gap: 0 });
      this.wing = null;
      return;
    }
    if (npc.stance !== 'hostile') return;
    const worth = npc.role === 'ace' ? 600 : 150 + 50 * Math.max(0, this.wave);
    this.points += mine ? worth : worth / 2;
    if (mine) {
      this.kills++;
      g.notice(`+${worth}`, 'good', 2.5);
      if (Math.random() < 0.35) g.comms.say('foeDown', npc.name, g.time, { gap: 40 });
      else if (this.wing) g.comms.say('wingGood', this.wing.name, g.time, { gap: 40 });
    } else if (this.wing) g.comms.say('wingKill', this.wing.name, g.time, { gap: 12 });
  }

  score(won: boolean) {
    const c = this.g.craft;
    const aim = this.shots ? this.hits / this.shots : 0;
    const quick = won ? Math.max(0, 260 - this.time) * 3 : 0;
    const hull = won ? (c.hull / c.maxHull) * 300 : 0;
    return {
      title: won ? 'Sky is yours' : 'Shot down',
      score: this.points + aim * 800 + quick + hull,
      lines: [
        ['Raiders shot down', String(this.kills)],
        ['Time', formatClock(this.time)],
        ['Shots on target', `${Math.round(aim * 100)}%`],
        ['Hull left', `${Math.round((c.hull / c.maxHull) * 100)}%`],
      ] as Result['lines'],
    };
  }
}

/** One of the canyon or cave runs, always flown in good light. */
class Run extends Sortie {
  readonly marks = [10000, 8000, 6250, 4500] as const;
  private view!: ReturnType<Courses['open']>;

  private get course(): string {
    return this.spec.id === 'cave' ? 'sol/moon/c-marius' : 'sol/mars/c-noctis';
  }

  private find(system: StarSystem) {
    for (const body of system.bodies) {
      const course = body.courses.find((c) => c.id === this.course);
      if (course) return { body, course };
    }
    throw new Error(`no course ${this.course}`);
  }

  /** Turns the planet until the sun stands well up over the course. */
  override prepare(system: StarSystem): void {
    const { body, course } = this.find(system);
    const sun = system.stars[0]!.position.clone().sub(body.position).normalize();
    const side = new Vector3(0, 1, 0).cross(sun).normalize();
    const want = sun.multiplyScalar(0.6).addScaledVector(side, 0.8).normalize();
    const now = new Vector3(...course.dir).applyQuaternion(body.rotation).normalize();
    body.rotation.premultiply(new Quaternion().setFromUnitVectors(now, want));
  }

  async setup(): Promise<void> {
    const { g } = this;
    const { body, course } = this.find(g.system);
    this.view = g.courses.open(course, body, await g.world.require(body));
    g.courses.line(this.view);
  }

  update(dt: number): void {
    if (this.result) return;
    const { view, task } = this;
    this.time += dt;
    const { title, text, clock, tally } = view.task;
    task.title = title;
    task.text = view.going
      ? text
      : 'The clock starts at the first gate. Hold {boost} on the straights.';
    if (clock) task.clock = clock;
    else delete task.clock;
    if (tally) task.tally = tally;
    else delete task.tally;
    if (view.result) this.finish(true);
  }

  override beacons(): Beacon[] {
    return this.g.courses.beacons;
  }

  score(won: boolean) {
    const r = this.view.result;
    if (!won || !r)
      return {
        title: 'Wrecked',
        score: 0,
        lines: [
          ['Gates', `${this.view.run.hits} of ${this.view.run.gates.length}`],
          ['Gold time', formatClock(this.view.par)],
        ] as Result['lines'],
      };
    this.g.comms.say('raceWin', 'Course control', this.g.time, { urgent: true, gap: 0 });
    return {
      title: r.medal ? `${MEDAL_NAMES[r.medal]} medal` : 'Course finished',
      score: (10000 * r.par) / Math.max(r.time, 1),
      lines: [
        ['Time', formatClock(r.time)],
        ['Gates', `${r.hits} of ${r.gates}`],
        r.medal === 3
          ? ['Gold time', formatClock(r.par)]
          : [
              `${MEDAL_NAMES[r.medal + 1]} time`,
              formatClock(medalTime((r.medal + 1) as 1 | 2 | 3, r.par)),
            ],
      ] as Result['lines'],
    };
  }
}

class Rings extends Sortie {
  readonly marks = [4300, 3700, 3000, 2000] as const;
  private run!: RingRun;
  private par = 60;
  private going = false;

  async setup(): Promise<void> {
    const { g } = this;
    const moon = g.system.bodies.find((b) => b.id === 'sol/moon')!;
    const planet = await g.world.require(moon);
    const sun = g.system.stars[0]!.position.clone().sub(moon.position).normalize();
    const pole = new Vector3(0, 1, 0);
    const side = new Vector3().crossVectors(sun, pole).normalize();
    // Morning light, so every crater throws a shadow.
    const dir = sun.clone().multiplyScalar(0.55).addScaledVector(side, 0.8).normalize();
    const way = new Vector3().crossVectors(pole, dir).normalize();
    const above = (d: Vector3, h: number) =>
      moon.position.clone().addScaledVector(d, moon.radius + h);
    const height = (d: Vector3) => planet.heightAt(above(d, 0));
    const points: { dir: Vector3; h: number }[] = [];
    let turn = 0;
    // A fixed course, so times can be compared.
    for (let i = 0; i < 17; i++) {
      points.push({ dir: dir.clone(), h: height(dir) + 85 });
      turn = 0.3 * Math.sin(i * 1.9) + 0.2 * Math.sin(i * 0.83 + 1);
      way.applyAxisAngle(dir, turn);
      const step = (2700 + 600 * Math.sin(i * 2.7)) / moon.radius;
      const axis = new Vector3().crossVectors(dir, way).normalize();
      dir.applyAxisAngle(axis, step).normalize();
      way.applyAxisAngle(axis, step).normalize();
    }
    // Lift gates until the straight line between them clears every ridge.
    for (let pass = 0; pass < 3; pass++)
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1]!;
        const b = points[i]!;
        let short = 0;
        for (let k = 1; k < 32; k++) {
          const t = k / 32;
          const d = a.dir.clone().lerp(b.dir, t).normalize();
          short = Math.max(short, height(d) + 42 - (a.h + (b.h - a.h) * t));
        }
        a.h += short;
        b.h += short;
      }
    const at = points.map((p) => above(p.dir, p.h));
    const [start, first] = [at[0]!, at[1]!];
    const c = g.craft;
    const up = points[0]!.dir;
    c.pos.copy(start);
    c.rot.copy(lookAlong(first.clone().sub(start).normalize(), up));
    c.vel.copy(c.forward).multiplyScalar(160);
    g.controls.throttle = 0.6;
    this.run = new RingRun(g, at.slice(1), (p) => p.clone().sub(moon.position).normalize());
    this.par = this.run.length / (c.perf.boost * 0.85);
    this.task.title = 'Ring run';
    this.task.text = 'The clock starts at the first gate. Hold {boost} and stay low.';
  }

  update(dt: number): void {
    if (this.result) return;
    const { run, task, g } = this;
    this.time += dt;
    run.update(dt);
    if (run.next > 0 && !this.going) {
      this.going = true;
      g.comms.say('raceGo', 'Course control', g.time, { urgent: true, gap: 0 });
      task.text = 'Low flight and gates refill the boost. A missed gate costs three seconds.';
    }
    task.clock = formatClock(run.clock);
    task.tally = `Gate ${run.next} of ${run.gates.length}`;
    if (run.done) this.finish(true);
  }

  override beacons(): Beacon[] {
    return this.run?.beacons() ?? [];
  }

  override clear(): void {
    this.run?.clear();
  }

  score(won: boolean) {
    const { run } = this;
    const ratio = this.par / Math.max(run.clock, 1);
    if (won) this.g.comms.say('raceWin', 'Course control', this.g.time, { urgent: true, gap: 0 });
    return {
      title: won ? 'Course finished' : 'Wrecked',
      score: won ? 3000 * ratio + run.hits * 60 : 0,
      lines: [
        ['Time', formatClock(run.clock)],
        ['Gates', `${run.hits} of ${run.gates.length}`],
        ['Target time', formatClock(this.par)],
      ] as Result['lines'],
    };
  }
}

class Dig extends Sortie {
  readonly marks = [26000, 15000, 7000, 2500] as const;
  private left = 180;
  private value = 0;
  private units = 0;
  private visit = false;

  async setup(): Promise<void> {
    const { g } = this;
    const f = g.system.fields.find((x) => x.id === 'sol/f-lagrange')!;
    const c = g.craft;
    const sun = g.system.stars[0]!.position.clone().sub(f.position).normalize();
    const side = new Vector3(0, 1, 0).cross(sun).normalize();
    c.pos
      .copy(f.position)
      .addScaledVector(sun, f.radius * 0.3)
      .addScaledVector(side, 1500);
    c.rot.copy(lookAlong(sun.clone().negate(), new Vector3(0, 1, 0)));
    c.vel.copy(c.forward).multiplyScalar(60);
    g.fields.keepOut.push({ at: c.pos.clone(), radius: 120 });
    g.tool = 'laser';
    g.controls.throttle = 0.2;
    this.task.title = 'Mining shift';
    this.task.text =
      'Scan with {scan}, get within 1.5 km of a rock and hold {fire}. Let go inside the green band.';
  }

  update(dt: number): void {
    if (this.result) return;
    const { g, task } = this;
    this.time += dt;
    this.left -= dt;
    task.clock = formatClock(Math.max(0, this.left));
    task.tally = `${Math.round(this.value).toLocaleString('en-US')} cr of ore`;
    if (!this.visit && this.left < 95) {
      this.visit = true;
      g.spawnRaiders(1, 0, 'foeDrop');
    }
    if (this.left <= 0 || holdFree(g.profile) <= 0) this.finish(true);
  }

  override mined(id: CommodityId, units: number): void {
    this.units += units;
    this.value += COMMODITIES[id].price * units;
  }

  score(won: boolean) {
    return {
      title: !won ? 'Ship lost' : this.left > 0 ? 'Hold full' : 'Shift over',
      // Going home early with a full hold is worth something too.
      score: this.value + (won ? Math.max(0, this.left) * 80 : 0),
      lines: [
        ['Ore in the hold', `${this.units} units`],
        ['Worth', `${Math.round(this.value).toLocaleString('en-US')} cr`],
      ] as Result['lines'],
    };
  }
}

export function makeSortie(g: Game, id: SortieId, ship: ShipId): Sortie {
  const Kind = { dogfight: Dogfight, canyon: Run, cave: Run, rings: Rings, dig: Dig }[id];
  return new Kind(g, SORTIES[id], ship);
}
