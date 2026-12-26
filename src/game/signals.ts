import { Quaternion, Vector3 } from 'three';
import { clamp } from '../core/math.ts';
import type { AsteroidField } from '../galaxy/types.ts';
import type { Npc } from './combat.ts';
import type { CommodityId } from './data.ts';
import type { Game } from './game.ts';
import { RingRun, formatClock, winding } from './rings.ts';
import type { Prop } from './scenery.ts';
import { glide } from './traffic.ts';

/** What the pilot is asked to do right now, for the corner of the HUD. */
export interface Task {
  title: string;
  text: string;
  /** Big figures at the top of the screen. */
  clock?: string;
  tally?: string;
}

export interface Beacon {
  at: Vector3;
  name: string;
  tone: 'go' | 'dim' | 'warn';
  /** No text beside it while it is on screen. */
  bare?: boolean;
}

type Kind = 'distress' | 'wreck' | 'rich' | 'wanted' | 'rings';

interface Offer {
  kind: Kind;
  title: string;
  text: string;
  until: number;
  life: number;
}

interface Scene {
  kind: Kind;
  at: Vector3;
  task: Task;
  beacons(): Beacon[];
  /** True once there is nothing left to do here. */
  update(dt: number): boolean;
  killed?(npc: Npc, mine: boolean): void;
  clear(): void;
}

const OFFERS: Record<Kind, [title: string, text: string]> = {
  distress: ['Distress call', 'A freighter is under fire. It pays whoever comes.'],
  wreck: ['Derelict', 'A broken hull is drifting with its cargo still aboard.'],
  rich: ['Rich cluster', 'Uncharted rocks, heavy with ore.'],
  wanted: ['Wanted raider', 'An ace with a price on their head, and company.'],
  rings: ['Ring run', 'Pilots have strung a course. The board pays for fast times.'],
};

const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const around = () =>
  new Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();

/** Things that turn up while the pilot is just flying about. */
export class Signals {
  offer: Offer | null = null;
  scene: Scene | null = null;
  /** Seconds of quiet flying until the next one. */
  private due = 45;
  private lastKind: Kind | null = null;
  private start: Kind | null = null;
  /** Seconds before raiders can pull the ship out of cruise again. */
  private safe = 240;
  private trap = 0;

  constructor(private readonly g: Game) {}

  reset(): void {
    this.offer = null;
    this.scene?.clear();
    this.scene = null;
    this.start = null;
    this.trap = 0;
  }

  get beacons(): Beacon[] {
    return this.scene?.beacons() ?? [];
  }

  update(dt: number): void {
    const { g } = this;
    if (g.sortie || g.jobs.active) return;
    const c = g.craft;
    if (this.scene) {
      const gone = c.pos.distanceTo(this.scene.at) > 60000;
      if (c.dead || gone || this.scene.update(dt)) {
        this.scene.clear();
        this.scene = null;
        this.due = rnd(60, 110);
      }
      return;
    }
    if (g.fold || g.jump || c.dead || g.mode !== 'seat' || g.travelling) return;
    // The first steps of a career are busy enough.
    const learning = g.tutorial && g.profile.tutorial < 5;
    if (c.landed || learning || g.combat.hostiles.length) {
      this.offer = null;
      return;
    }
    this.interdict(dt);
    if (this.offer) {
      if (g.time > this.offer.until) {
        this.offer = null;
        this.due = rnd(60, 120);
      }
      return;
    }
    // Long hauls are when company is wanted most.
    this.due -= dt * (c.cruising ? 1.6 : 1);
    if (this.due > 0 || g.spoolKind || g.autoland || g.places.hangarAt(c.pos, 200)) return;
    if (g.ground && g.ground.altitude < 3000) return;
    this.make(this.choose());
  }

  private choose(): Kind {
    const { g } = this;
    const list: Kind[] = ['distress', 'wreck', 'rich', 'rings', 'distress'];
    if (g.profile.stats.kills >= 3) list.push('wanted');
    const fresh = list.filter((k) => k !== this.lastKind);
    return fresh[Math.floor(Math.random() * fresh.length)]!;
  }

  make(kind: Kind): void {
    const [title, text] = OFFERS[kind];
    const life = 32;
    this.lastKind = kind;
    this.offer = { kind, title, text, until: this.g.time + life, life };
    this.g.audio.play('notice', 0.9);
    if (kind === 'distress') this.g.comms.say('helpCall', 'Freighter', this.g.time, { gap: 60 });
  }

  /** Folds straight to the signal. */
  respond(): void {
    const { g, offer } = this;
    if (!offer) return;
    const why = g.hopBlock();
    if (why) return g.notice(why, 'warn', 3);
    this.offer = null;
    this.start = offer.kind;
    const at = this.site();
    g.hop(at, offer.title, () => this.arrive());
    // The models are usually long there; if not, the fold is the time to get them.
    void g.models.loadRest().catch(() => undefined);
  }

  /** Clear space a few hundred kilometres off. */
  site(range = 4e5): Vector3 {
    const { g } = this;
    const c = g.craft;
    const dir = c.forward.multiplyScalar(0.8).add(around()).normalize();
    const near = g.world.nearest;
    if (near) {
      const out = c.pos.clone().sub(near.body.position).normalize();
      dir.addScaledVector(out, Math.max(0, 0.5 - dir.dot(out)) * 1.6).normalize();
    }
    const at = c.pos.clone().addScaledVector(dir, range);
    for (const b of g.system.bodies) {
      const room = b.radius * 1.12 + 1.5e5;
      const rel = at.clone().sub(b.position);
      if (rel.length() < room) at.copy(b.position).add(rel.setLength(room));
    }
    return at;
  }

  /** The fold to a signal has ended: build what is there. */
  arrive(): void {
    const kind = this.start;
    this.start = null;
    if (!kind) return;
    if (!this.g.models.has('frontier') && kind !== 'distress' && kind !== 'wanted') {
      this.g.notice('The signal has faded', 'warn');
      return;
    }
    this.scene = {
      distress: () => this.distress(),
      wreck: () => this.wreck(),
      rich: () => this.rich(),
      wanted: () => this.wanted(),
      rings: () => this.rings(),
    }[kind]();
  }

  private get level(): number {
    return clamp(Math.floor(this.g.profile.stats.kills / 6), 0, 5);
  }

  private pay(credits: number, why: string): void {
    this.g.earn(credits);
    this.g.profile.stats.signals = (this.g.profile.stats.signals ?? 0) + 1;
    this.g.notice(`${why}: ${credits.toLocaleString('en-US')} cr`, 'good', 6);
    this.g.audio.play('reward', 1);
    this.g.save();
  }

  private clearTag(): void {
    const { g } = this;
    for (const n of g.combat.npcs.slice())
      if (n.tag === 'event') {
        if (n.stance === 'hostile') n.tag = '';
        else g.traffic.foldOut(n);
      }
  }

  // ------------------------------------------------------------------- scenes

  private distress(): Scene {
    const { g } = this;
    const c = g.craft;
    const side = new Vector3(1, 0, 0).applyQuaternion(c.rot);
    const at = c.pos.clone().addScaledVector(c.forward, 2600);
    const way = side.clone().addScaledVector(c.forward, 0.35).normalize();
    const hauler = g.combat.spawn('freighter', at, way);
    hauler.tag = 'event';
    hauler.craft.shield *= 0.5;
    const end = at.clone().addScaledVector(way, 30000);
    hauler.brain = (n, dt) => (glide(n, end, null, 60, dt), true);
    const level = this.level;
    const n = Math.min(4, 2 + Math.floor(level / 2));
    for (let i = 0; i < n; i++) {
      const from = at
        .clone()
        .addScaledVector(c.up, 500 + i * 120)
        .addScaledVector(side, (i - 1) * 420)
        .addScaledVector(c.forward, 700);
      const r = g.combat.spawnRaider(from, at, level);
      r.tag = 'event';
      r.mark = hauler.craft;
      r.prey = hauler.craft;
      r.glance = 3;
    }
    g.alarm(n);
    const reward = 1400 + level * 700;
    let over = false;
    let grace = 9;
    const task: Task = { title: 'Distress call', text: 'Drive the raiders off the freighter.' };
    return {
      kind: 'distress',
      at,
      task,
      beacons: () =>
        over ? [] : [{ at: hauler.craft.pos, name: 'Freighter', tone: 'dim' as const }],
      update: (dt) => {
        if (over) return (grace -= dt) < 0;
        const h = hauler.craft;
        const left = g.combat.npcs.filter((x) => x.tag === 'event' && x.stance === 'hostile');
        task.tally = `Freighter hull ${Math.round((h.hull / h.maxHull) * 100)}%`;
        if (h.hull <= 0 || !g.combat.npcs.includes(hauler)) {
          over = true;
          task.title = 'Freighter lost';
          task.text = 'Nobody is left to pay you. The raiders still carry a bounty.';
          delete task.tally;
          return false;
        }
        if (h.hull < h.maxHull * 0.5) g.comms.say('helpLost', hauler.name, g.time, { gap: 120 });
        if (left.length) return false;
        over = true;
        delete task.tally;
        task.title = 'Freighter safe';
        task.text = 'The sky is quiet again.';
        g.comms.say('helpThanks', hauler.name, g.time);
        this.pay(reward, 'Rescue');
        return false;
      },
      clear: () => this.clearTag(),
    };
  }

  private wreck(): Scene {
    const { g } = this;
    const c = g.craft;
    const at = c.pos.clone().addScaledVector(c.forward, 1500);
    const part = (n: string) => g.models.part('frontier', n);
    const rot = new Quaternion().setFromAxisAngle(around(), rnd(0, 6));
    const slow = () => around().multiplyScalar(0.03);
    const props: Prop[] = [
      g.scenery.add(part('wreck_fore'), at, { rot, spin: slow() }),
      g.scenery.add(
        part('wreck_aft'),
        at.clone().add(new Vector3(rnd(-30, 30), 24, -95).applyQuaternion(rot)),
        { rot: rot.clone().premultiply(new Quaternion().setFromAxisAngle(around(), 0.7)) },
      ),
    ];
    props[1]!.spin.copy(slow());
    for (let i = 0; i < 34; i++)
      props.push(
        g.scenery.add(
          part(`debris_${i % 5}`),
          at.clone().addScaledVector(around(), 30 + 240 * Math.random() ** 1.6),
          {
            rot: new Quaternion().setFromAxisAngle(around(), rnd(0, 6)),
            spin: around().multiplyScalar(rnd(0.05, 0.5)),
            vel: around().multiplyScalar(rnd(0, 1.2)),
            scale: rnd(0.5, 1.5),
          },
        ),
      );
    const loot: CommodityId[] = ['electronics', 'munitions', 'machinery', 'platinum', 'synths'];
    const n = 4 + Math.floor(Math.random() * 3);
    const pods = Array.from({ length: n }, () =>
      g.drop(
        at.clone().addScaledVector(around(), rnd(60, 230)),
        around().multiplyScalar(rnd(0.5, 3)),
        loot[Math.floor(Math.random() * loot.length)]!,
        2 + Math.floor(Math.random() * 3),
        'pod',
        900,
      ),
    );
    let ambush = Math.random() < 0.4 ? rnd(12, 22) : Infinity;
    const task: Task = {
      title: 'Derelict',
      text: 'Fly close to the pods and the tractor beam brings them in.',
    };
    let linger = 8;
    return {
      kind: 'wreck',
      at,
      task,
      beacons: () => [],
      update: (dt) => {
        // The lamps on a dead ship are never quite dead.
        const flick = Math.random() < 0.08 ? 0 : 0.5 + 0.5 * Math.sin(g.time * 7);
        for (const p of props.slice(0, 2)) for (const l of p.glow) l.gain = flick * 1.6;
        const left = pods.filter((p) => g.pickups.includes(p)).length;
        task.tally = `Pods ${n - left} of ${n}`;
        if (c.pos.distanceTo(at) < 900) ambush -= dt;
        if (ambush < 0) {
          ambush = Infinity;
          g.spawnRaiders(1 + Math.floor(Math.random() * 2), undefined, 'foeTaunt');
        }
        if (left) return false;
        task.text = 'Picked clean.';
        return (linger -= dt) < 0;
      },
      clear: () => props.forEach((p) => g.scenery.remove(p)),
    };
  }

  private rich(): Scene {
    const { g } = this;
    const c = g.craft;
    const at = c.pos.clone().addScaledVector(c.forward, 5200);
    const field: AsteroidField = {
      id: `signal/${Math.floor(Math.random() * 1e9)}`,
      name: 'Rich cluster',
      position: at,
      radius: 8200,
      seed: Math.floor(Math.random() * 1e9),
      richness: 2.4,
    };
    g.system.fields.push(field);
    const from = g.profile.stats.mined;
    const task: Task = {
      title: 'Rich cluster',
      text: 'Switch to the mining laser with {tool} and scan with {scan}. Cracked ore flies to your hold.',
    };
    return {
      kind: 'rich',
      at,
      task,
      beacons: () => [],
      update: () => {
        task.tally = `Mined ${g.profile.stats.mined - from}`;
        return c.pos.distanceTo(at) > 22000;
      },
      clear: () => {
        const i = g.system.fields.indexOf(field);
        if (i >= 0) g.system.fields.splice(i, 1);
      },
    };
  }

  private wanted(): Scene {
    const { g } = this;
    const c = g.craft;
    const at = c.pos.clone().addScaledVector(c.forward, 2800);
    const level = Math.max(1, this.level);
    const ace = g.combat.spawnRaider(at, c.pos, level, true);
    ace.tag = 'event';
    const mate = g.combat.spawnRaider(at.clone().addScaledVector(c.up, 260), c.pos, level - 1);
    mate.tag = 'event';
    g.alarm(2);
    g.lock = ace;
    g.comms.say('foeAce', ace.name, g.time, { urgent: true, gap: 60 });
    const task: Task = {
      title: `Wanted: ${ace.name}`,
      text: 'Fast, tough and carrying missiles. Save your decoys.',
    };
    return {
      kind: 'wanted',
      at,
      task,
      beacons: () => [],
      update: () => !g.combat.npcs.some((n) => n.tag === 'event'),
      clear: () => this.clearTag(),
    };
  }

  private rings(): Scene {
    const { g } = this;
    const c = g.craft;
    const { up } = c;
    const points = winding(
      c.pos.clone().addScaledVector(c.forward, 1100),
      c.forward,
      up,
      9 + Math.floor(Math.random() * 4),
    );
    const middle = points[Math.floor(points.length / 2)]!.clone();
    // Rocks along the way: speed needs something to be measured against.
    const field: AsteroidField = {
      id: `signal/${Math.floor(Math.random() * 1e9)}`,
      name: 'Ring run',
      position: middle.clone(),
      radius: 11000,
      seed: Math.floor(Math.random() * 1e9),
      richness: 0.4,
    };
    g.fields.keepOut.push(...points.map((at) => ({ at, radius: 130 })), {
      at: c.pos.clone(),
      radius: 500,
    });
    g.system.fields.push(field);
    const run = new RingRun(g, points, () => up);
    // What a quick pilot in this ship needs, more or less.
    const par = run.length / (c.perf.boost * 0.72);
    const purse = 900 + this.level * 250;
    const task: Task = {
      title: 'Ring run',
      text: 'The clock starts at the first gate. Every gate tops up your boost.',
    };
    let linger = 7;
    let cheered = false;
    return {
      kind: 'rings',
      at: middle,
      task,
      beacons: () => run.beacons(),
      update: (dt) => {
        if (run.done) return (linger -= dt) < 0;
        run.update(dt);
        task.clock = formatClock(run.clock);
        task.tally = `Gate ${run.next} of ${run.gates.length}, gold ${formatClock(par)}`;
        if (run.next > 0 && !cheered) {
          cheered = true;
          g.comms.say('raceGo', 'Course control', g.time, { urgent: true, gap: 30 });
        }
        if (!run.done) return false;
        const t = run.clock / par;
        const [medal, share] =
          t <= 1 ? ['Gold', 3] : t < 1.25 ? ['Silver', 2] : t < 1.6 ? ['Bronze', 1.2] : ['', 0.5];
        task.title = medal ? `${medal} time` : 'Course finished';
        task.text = `${run.hits} of ${run.gates.length} gates.`;
        if (medal === 'Gold' || medal === 'Silver')
          g.comms.say('raceWin', 'Course control', g.time, { gap: 30 });
        this.pay(Math.round(purse * share), medal ? `${medal} time` : 'Finished');
        return false;
      },
      clear: () => {
        run.clear();
        g.fields.keepOut.length = 0;
        const i = g.system.fields.indexOf(field);
        if (i >= 0) g.system.fields.splice(i, 1);
      },
    };
  }

  // ------------------------------------------------------------- interdiction

  /** Raiders sometimes pull a ship out of cruise where nobody patrols. */
  private interdict(dt: number): void {
    const { g } = this;
    const c = g.craft;
    this.safe -= dt;
    if (this.trap > 0) {
      // Still shedding cruise speed: they fold in once there is something to fight.
      if (c.vel.length() > c.perf.boost * 1.3) return;
      this.trap = 0;
      const load = Object.values(g.ship.cargo).some((n) => (n ?? 0) > 0);
      const n = 1 + Math.floor(Math.random() * (1.4 + this.level * 0.4));
      g.spawnRaiders(n, undefined, load ? 'foeDrop' : 'foeHello');
      return;
    }
    if (!c.cruising || this.safe > 0 || c.vel.length() < 2e5 || this.offer) return;
    if (Math.random() > dt * 0.012 * (1.15 - g.system.security)) return;
    this.safe = 420;
    this.trap = 1;
    g.controls.cruise = false;
    g.notice('Pulled out of cruise', 'bad', 5);
    g.audio.play('cruiseOff', 1);
    g.jolt(1.1);
  }
}
