import { Quaternion, Vector3 } from 'three';
import { clamp } from '../core/math.ts';
import type { Radio } from '../audio/audio.ts';
import type { AsteroidField } from '../galaxy/types.ts';
import type { Npc } from './combat.ts';
import type { Mission } from './economy.ts';
import type { Game } from './game.ts';
import { foldArrival } from './nav.ts';
import type { Prop } from './scenery.ts';
import type { Beacon, Task } from './signals.ts';
import { glide } from './traffic.ts';
import { ui } from '../ui/store.ts';

export interface Option {
  label: string;
  /** What it costs or risks. */
  note: string;
  off?: boolean;
}

/** Something the pilot has to decide, with the clock running. */
export interface Choice {
  title: string;
  text: string;
  options: Option[];
  until: number;
  life: number;
  /** What happens when nobody answers. */
  fallback: number;
  picked: number | null;
}

/** A job is written as a script that yields once a frame and gets the time step back. */
type Script<T = void> = Generator<void, T, number>;

const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const cr = (n: number) => `${Math.round(n).toLocaleString('en-US')} cr`;
const round = (n: number) => Math.round(n / 10) * 10;
const UP = new Vector3(0, 1, 0);

/** Added to the record for shooting down a patrol ship, and for running from one. */
const KILL_FINE = 2500;
const RUN_FINE = 1500;

const scanFine = (m: Mission) => round(400 + m.reward * 0.25);
const bribe = (m: Mission) => round(m.reward * 0.3);
/** What the patrol pays an honest pilot for the crates. */
export const informer = (m: Mission): number => round(m.reward * 0.5);

/** Has anybody here been shot at? */
const provoked = (list: Npc[]): boolean =>
  list.some((n) => n.craft.shield < n.craft.maxShield * 0.98 || n.craft.hull < n.craft.maxHull);

/** Longer contracts that ask the pilot to make up their mind along the way. */
export class Jobs {
  choice: Choice | null = null;
  readonly task: Task = { title: '', text: '' };
  beacons: Beacon[] = [];
  /** The contract being played out right now. */
  active: Mission | null = null;
  private script: Script | null = null;
  /** Where it is happening; leaving it behind ends it. */
  private at: Vector3 | null = null;
  /** The convoy is under way: leaving it now breaks the contract. */
  bound = false;
  private look = 1;
  /** Game time the last long fold ended. */
  landed = -99;
  private readonly downed = new Set<Npc>();

  constructor(private readonly g: Game) {}

  /** Drops whatever was going on. The contract itself stays, and can be started again. */
  reset(): void {
    this.script?.return();
    this.script = null;
    this.active = null;
    this.at = null;
    this.bound = false;
    this.choice = null;
    this.beacons = [];
    this.downed.clear();
  }

  update(dt: number): void {
    const { g } = this;
    if (g.sortie) return;
    if (this.choice && this.choice.picked === null) {
      // Nobody has to answer from behind a menu.
      if (ui.get().panel) this.choice.until += dt;
      if (g.time > this.choice.until) this.choice.picked = this.choice.fallback;
    }
    if (this.script) {
      const gone = this.at && !g.fold && g.craft.pos.distanceTo(this.at) > 80000 && !g.craft.landed;
      if (g.craft.dead || g.jump || gone) {
        const m = this.active;
        const { bound } = this;
        this.reset();
        if (m && bound && !g.craft.dead) this.fail(m, 'You left the convoy behind');
        return;
      }
      if (this.script.next(dt).done) this.reset();
      return;
    }
    this.look -= dt;
    if (this.look > 0) return;
    this.look = 0.5;
    this.seek();
  }

  /** Looks for a contract that is ready to begin here. */
  private seek(): void {
    const { g } = this;
    const c = g.craft;
    if (g.fold || g.jump || c.dead || g.travelling || g.mode !== 'seat' || c.landed) return;
    if (g.combat.hostiles.length || g.places.hangarAt(c.pos, 300) || g.signals.scene) return;
    const system = g.system.star.id;
    for (const m of g.profile.missions) {
      if (m.system !== system) continue;
      if (m.kind === 'smuggle' && !m.done && this.patrolled(m)) return this.run(m, this.stop(m));
      if (m.kind === 'convoy') {
        const from = g.navs.find((n) => n.key === m.origin);
        if (from && from.at.distanceTo(c.pos) < 40000) return this.run(m, this.convoy(m));
      }
      if (m.kind === 'recover' && !m.done) {
        const to = g.navs.find((n) => n.key === m.target);
        if (!to || !g.models.has('frontier') || c.vel.length() > 6000) continue;
        const high = !g.ground || g.ground.altitude > 9000;
        const d = to.at.distanceTo(c.pos) - to.radius;
        if (high && d < to.radius * 1.2 + 2e5) return this.run(m, this.recorder(m));
      }
    }
  }

  /** A patrol is about to pull the ship over, so nobody else needs to turn up. */
  get expected(): boolean {
    const { g } = this;
    return g.profile.missions.some(
      (m) => m.kind === 'smuggle' && !m.done && m.system === g.system.star.id && this.patrolled(m),
    );
  }

  /** Is this where the patrol would be waiting? */
  private patrolled(m: Mission): boolean {
    const { g } = this;
    const to = g.navs.find((n) => n.key === m.target);
    if (!to) return false;
    const c = g.craft;
    const d = to.at.distanceTo(c.pos);
    if (g.ground && g.ground.altitude < 3000) return false;
    // Off a fold near the buyer, or on the last stretch in cruise.
    return (g.time - this.landed < 8 && d < 4e7) || (c.cruising && d < 2.5e7 && d > 2e5);
  }

  private run(m: Mission, script: Script): void {
    this.active = m;
    this.task.title = m.title;
    this.task.text = '';
    delete this.task.clock;
    delete this.task.tally;
    this.at = null;
    this.g.signals.offer = null;
    this.script = script;
  }

  // ------------------------------------------------------------------ answers

  answer(i: number): void {
    const { choice } = this;
    if (!choice || choice.picked !== null || !choice.options[i]) return;
    if (choice.options[i].off) return this.g.audio.play('deny', 0.8);
    choice.picked = i;
    this.g.audio.play('confirm', 0.9);
  }

  /** Puts a question on screen and waits for the answer; -1 when `still` stops being true. */
  private *ask(
    title: string,
    text: string,
    options: Option[],
    life: number,
    fallback = 0,
    still: () => boolean = () => true,
  ): Script<number> {
    const { g } = this;
    this.choice = { title, text, options, until: g.time + life, life, fallback, picked: null };
    g.audio.play('notice', 1);
    let picked: number | null = null;
    while (picked === null) {
      yield;
      picked = still() ? (this.choice?.picked ?? null) : -1;
    }
    this.choice = null;
    return picked;
  }

  private *wait(seconds: number): Script {
    for (let t = 0; t < seconds;) t += yield;
  }

  /** A short fold for the ship and everyone in the job. */
  private *fold(at: Vector3, name: string): Script {
    const { g } = this;
    let there = false;
    while (g.hopBlock()) yield;
    this.at = null;
    g.hop(at, name, () => (there = true));
    while (!there) yield;
  }

  private say(line: Radio, who: string, urgent = false): void {
    this.g.comms.say(line, who, this.g.time, { gap: 0, urgent });
  }

  // -------------------------------------------------------------------- money

  private drop(m: Mission): void {
    const p = this.g.profile;
    p.missions = p.missions.filter((x) => x.id !== m.id);
  }

  private fail(m: Mission, why: string): void {
    this.drop(m);
    this.g.notice(why, 'bad', 6);
    this.g.save();
  }

  fine(credits: number, why: string): void {
    const { g } = this;
    g.profile.fines = (g.profile.fines ?? 0) + credits;
    g.notice(`${why}: ${cr(credits)} fine`, 'bad', 6);
  }

  /** Somebody died. A dead patrol ship is remembered. */
  killed(npc: Npc, mine: boolean): void {
    this.downed.add(npc);
    if (npc.role === 'patrol' && npc.stance === 'hostile' && mine)
      this.fine(KILL_FINE, 'Patrol ship destroyed');
  }

  private alive(n: Npc): boolean {
    return this.g.combat.npcs.includes(n) && !this.downed.has(n);
  }

  // ---------------------------------------------------------------- smuggling

  /** A patrol pulls the ship over on its way to the buyer. */
  private *stop(m: Mission): Script {
    const { g } = this;
    const c = g.craft;
    if (c.cruising) {
      g.controls.cruise = false;
      g.audio.play('cruiseOff', 1);
      g.jolt(1.1);
      g.notice('Pulled out of cruise', 'bad', 4);
      while (c.vel.length() > c.perf.boost * 1.3) yield;
    } else yield* this.wait(2);
    m.done = 1;
    const side = new Vector3(1, 0, 0).applyQuaternion(c.rot);
    const cops = [-1, 1].map((s) => {
      const at = c.pos
        .clone()
        .addScaledVector(c.vel, 2)
        .addScaledVector(c.forward, 900)
        .addScaledVector(side, s * 170);
      const n = g.combat.spawn('patrol', at, c.forward.negate());
      n.tag = 'job';
      let drift = 0;
      n.brain = (npc, dt) => {
        // Sits off the nose, whichever way the ship goes.
        drift += dt;
        const f = c.forward;
        const r = new Vector3(1, 0, 0).applyQuaternion(c.rot);
        const to = c.pos
          .clone()
          .addScaledVector(c.vel, 1.4)
          .addScaledVector(f, 420)
          .addScaledVector(r, s * 110)
          .addScaledVector(UP, Math.sin(drift + s) * 6);
        glide(npc, to, c.pos, 90 + c.vel.length() * 1.6, dt);
        return true;
      };
      g.traffic.foldIn(n, at, c.pos.clone().sub(at), 60);
      return n;
    });
    try {
      this.at = c.pos.clone();
      const strayed = () => cops.every((n) => n.craft.pos.distanceTo(c.pos) > 2800);
      const who = cops[0]!.name;
      this.task.title = 'Patrol stop';
      this.task.text = 'They want to look in the hold. The crates are not on any manifest.';
      yield* this.wait(0.9);
      this.say('lawHail', who, true);
      const toll = bribe(m);
      const fined = scanFine(m);
      const known = (g.profile.fines ?? 0) > 0;
      const pick = yield* this.ask(
        'Patrol stop',
        'Two patrol ships want to scan your hold. The crates are not on any manifest.',
        [
          { label: 'Hold for the scan', note: `An even chance they find it. ${cr(fined)} fine` },
          {
            label: 'Offer them money',
            note: `${cr(toll)}, and ${known ? 'they know your name' : 'one in five takes offence'}`,
            off: g.profile.credits < toll,
          },
          { label: 'Run', note: `Get 9 km clear. ${cr(RUN_FINE)} on your record` },
        ],
        22,
        0,
        // Actions speak too.
        () => !c.cruising && !g.controls.cruise && !g.spoolKind && !strayed(),
      );
      if (pick === 0) {
        yield* this.wait(2.6);
        if (Math.random() < 0.5) {
          this.say('lawClear', who, true);
          g.notice('They missed the false wall', 'good', 5);
          yield* this.leave(cops);
          return;
        }
        this.say('lawFound', who, true);
        this.drop(m);
        const paid = Math.min(g.profile.credits, fined);
        g.profile.credits -= paid;
        if (paid < fined) this.fine(fined - paid, 'Smuggling');
        else g.notice(`Crates seized. ${cr(fined)} fine paid`, 'bad', 6);
        g.save();
        yield* this.leave(cops);
        return;
      }
      if (pick === 1) {
        yield* this.wait(1);
        if (Math.random() < (known ? 0.5 : 0.8)) {
          g.profile.credits -= toll;
          this.say('lawBribe', who, true);
          g.notice(`${cr(toll)} changed hands`, 'info', 5);
          yield* this.leave(cops);
          return;
        }
        this.say('lawInsult', who, true);
      } else this.say('lawRun', who, true);
      g.controls.cruise = false;
      g.spoolKind = null;
      this.fine(RUN_FINE, 'Resisting a patrol');
      yield* this.chase(cops);
    } finally {
      for (const n of cops)
        if (this.g.combat.npcs.includes(n)) {
          n.stance = 'friend';
          if (g.lock === n) g.lock = null;
          g.traffic.foldOut(n);
        }
    }
  }

  private *leave(cops: Npc[]): Script {
    this.task.text = 'They are letting you go.';
    yield* this.wait(1.5);
    for (const n of cops) this.g.traffic.foldOut(n);
    yield* this.wait(2.5);
  }

  /** Until they are shot down or left behind. */
  private *chase(cops: Npc[]): Script {
    const { g } = this;
    for (const n of cops) {
      n.brain = null;
      n.busy = false;
      n.stance = 'hostile';
      n.mark = g.craft;
      n.glance = 0;
    }
    g.lock = cops[0]!;
    this.task.title = 'Shake them off';
    this.task.text =
      'Hold {boost} and get 9 km away. Shooting them down works too, but it goes on your record.';
    let clear = 0;
    const from = g.time;
    while (clear < 1.2) {
      const dt = yield;
      this.at = g.craft.pos.clone();
      const left = cops.filter((n) => this.alive(n));
      if (!left.length) {
        this.task.text = 'Nobody left to follow you. The crates are still aboard.';
        yield* this.wait(3);
        return;
      }
      const d = Math.min(...left.map((n) => n.craft.pos.distanceTo(g.craft.pos)));
      this.task.tally = `${(d / 1000).toFixed(1)} km clear`;
      clear = d > 9000 || g.time - from > 150 ? clear + dt : 0;
    }
    this.say('lawLost', cops[0]!.name, true);
    delete this.task.tally;
    g.notice('You lost them', 'good', 5);
  }

  /** Docked with the crates: the buyer is here, and so is the patrol office. */
  *handover(m: Mission): Script {
    const { g } = this;
    this.task.title = 'Unmarked crates';
    this.task.text = 'Two people want them.';
    yield* this.wait(1.2);
    const owed = g.profile.fines ?? 0;
    const pick = yield* this.ask(
      'The buyer is waiting',
      `${m.client} wants the crates off your ship before anybody asks. The patrol office is next door.`,
      [
        { label: 'Hand them over', note: `${cr(m.reward)}, no questions` },
        {
          label: 'Report it',
          note: `${cr(informer(m))}${owed ? ' and your fines are wiped' : ' and a clean record'}`,
        },
      ],
      60,
      0,
      () => !!g.craft.landed,
    );
    if (pick < 0) return;
    if (pick === 0) return g.complete(m);
    this.drop(m);
    g.profile.fines = 0;
    g.earn(informer(m));
    this.say('lawThanks', 'Patrol office', true);
    g.notice(`Reported. ${cr(informer(m))} reward`, 'good', 6);
    g.audio.play('reward', 1);
    g.save();
  }

  /** Called when the ship docks somewhere. */
  docked(port: string): void {
    const { g } = this;
    if (g.sortie || this.script) return;
    const m = g.profile.missions.find((x) => x.kind === 'smuggle' && x.target === port);
    if (m) this.run(m, this.handover(m));
  }

  // ------------------------------------------------------------------- convoy

  private *convoy(m: Mission): Script {
    const { g } = this;
    const size = m.units ?? 3;
    const home = g.places.stations.find((s) => s.station.id === m.origin);
    if (!home) return;
    const w = (x: number, y: number, z: number) => g.places.fromStation(home, new Vector3(x, y, z));
    /** Hull shares of the ships still with us. */
    let hulls: number[] = Array.from({ length: size }, () => 1);
    let ships: Npc[] = [];
    const lead = m.client;
    const level = clamp(Math.floor(g.profile.stats.kills / 6), 0, 5);
    let fields: AsteroidField[] = [];
    let raiders: Npc[] = [];
    let share = 1;

    /** Lines the freighters up along a course and sends them down it. */
    const form = (head: Vector3, way: Vector3, pace: number, arrive: boolean) => {
      const side = new Vector3().crossVectors(way, UP).normalize();
      ships = hulls.map((hull, i) => {
        const at = head
          .clone()
          .addScaledVector(way, -i * 210)
          .addScaledVector(side, ((i % 2) * 2 - 1) * (i ? 130 : 0));
        const n = g.combat.spawn('freighter', at, way);
        n.tag = 'job';
        n.name = i ? `${lead} ${i + 1}` : lead;
        // Old ships, loaded to the roof.
        n.craft.maxHull *= 0.6;
        n.craft.maxShield *= 0.5;
        n.craft.hull = n.craft.maxHull * hull;
        n.craft.shield = n.craft.maxShield * 0.7;
        const end = at.clone().addScaledVector(way, 60000);
        let speed = 0;
        n.brain = (npc, dt) => {
          speed += (pace - speed) * Math.min(1, dt * 0.5);
          glide(npc, end, null, Math.max(1, speed), dt);
          return true;
        };
        if (arrive) g.traffic.foldIn(n, at, way, pace);
        return n;
      });
    };
    const living = () => ships.filter((n) => this.alive(n));
    const pack = () => {
      hulls = living().map((n) => clamp(n.craft.hull / n.craft.maxHull, 0.05, 1));
      for (const n of living()) g.traffic.foldOut(n);
    };
    const show = () => {
      this.beacons = living().map((n, i) => ({
        at: n.craft.pos,
        name: i ? '' : 'Convoy',
        tone: 'dim' as const,
      }));
      const left = living().map((n) => `${Math.round((n.craft.hull / n.craft.maxHull) * 100)}%`);
      this.task.tally = `Convoy hull  ${left.join('  ')}`;
    };
    const clearScene = () => {
      for (const f of fields) {
        const i = g.system.fields.indexOf(f);
        if (i >= 0) g.system.fields.splice(i, 1);
      }
      fields = [];
      g.fields.keepOut.length = 0;
    };

    try {
      form(
        w(500, 700, -7000),
        w(0, 0, -1)
          .sub(w(0, 0, 0))
          .normalize(),
        0,
        false,
      );
      this.at = ships[0]!.craft.pos.clone();
      this.task.text = 'Join the convoy outside the station.';
      while (g.craft.pos.distanceTo(ships[0]!.craft.pos) > 1500 || g.craft.vel.length() > 900) {
        this.beacons = [{ at: ships[0]!.craft.pos, name: 'Convoy', tone: 'go' }];
        yield;
      }
      this.beacons = [];
      this.bound = true;
      this.say('convoyReady', lead);
      yield* this.wait(3);
      this.say('convoyChoice', lead);
      const short = yield* this.ask(
        'Which way?',
        `${size} freighters for ${m.targetName}. ${lead} leaves the route to you.`,
        [
          { label: 'The long lane', note: 'Two stretches, a few raiders on each' },
          {
            label: 'Through the rocks',
            note: `One stretch, but they will be waiting. ${cr(m.reward * 0.35)} more`,
          },
        ],
        30,
      );
      if (short) share = 1.35;
      const legs = short ? 1 : 2;
      for (let leg = 0; leg < legs; leg++) {
        this.task.text = 'Stay with them.';
        delete this.task.tally;
        this.beacons = [];
        pack();
        yield* this.wait(1.4);
        const site = g.signals.site(leg || short ? 6e5 : 4e5);
        yield* this.fold(site, short ? 'The narrows' : `Lane marker ${leg + 1}`);
        const c = g.craft;
        const way = c.forward;
        const right = new Vector3(1, 0, 0).applyQuaternion(c.rot);
        const head = c.pos.clone().addScaledVector(way, 1500).addScaledVector(right, 260);
        if (short) {
          const middle = head.clone().addScaledVector(way, 3500);
          const f: AsteroidField = {
            id: `job/${m.id}`,
            name: 'The narrows',
            position: middle,
            radius: 9500,
            seed: Math.floor(Math.random() * 1e9),
            richness: 0.8,
          };
          for (let i = -2; i < 26; i++)
            g.fields.keepOut.push({
              at: head.clone().addScaledVector(way, i * 350 - 600),
              radius: 380,
            });
          g.system.fields.push(f);
          fields = [f];
        }
        this.at = head.clone();
        form(head, way, 75, true);
        this.task.title = short ? 'The narrows' : `Lane, stretch ${leg + 1} of ${legs}`;
        this.task.text = 'Keep close. If there are raiders out here, this is where they will be.';
        for (let t = 0; t < 11; t += yield) show();

        // Company.
        const n = Math.min(5, (short ? 3 : 2) + Math.floor((level + leg) / 2));
        const spot = (living()[0] ?? ships[0]!).craft.pos;
        const began = g.time;
        const talk = living().length > 1 && (leg === legs - 1 || Math.random() < 0.5);
        raiders = Array.from({ length: n }, (_, i) => {
          const at = spot
            .clone()
            .addScaledVector(way, 2300 + i * 130)
            .addScaledVector(right, (i - (n - 1) / 2) * 330)
            .addScaledVector(UP, 260 - i * 60);
          const r = g.combat.spawnRaider(
            at,
            spot,
            Math.max(0, level - (short ? 0 : 1)),
            short === 1 && i === 0 && level > 0,
          );
          r.tag = 'job';
          if (talk) r.stance = 'civil';
          // They hang back while there is something to talk about.
          r.brain = (npc, dt) => {
            npc.busy = true;
            const to = at.clone().addScaledVector(way, 75 * (g.time - began));
            glide(npc, to, g.craft.pos, 240, dt);
            return true;
          };
          g.traffic.foldIn(r, at, spot.clone().sub(at), 80);
          return r;
        });
        const boss = raiders[0]!;
        let fight = true;
        if (talk) {
          g.audio.play('alert', 0.7);
          yield* this.wait(0.8);
          this.say('foeDeal', boss.name, true);
          const pick = yield* this.ask(
            `${boss.name} has an offer`,
            'One freighter, and they leave the rest alone. Its crew would be put off in pods.',
            [
              { label: 'Fight', note: `${n} raiders, and nobody pays for lost ships` },
              { label: 'Give them one', note: 'No fight, and about half the pay' },
            ],
            16,
            0,
            // A shot is an answer.
            () => !provoked(raiders),
          );
          if (pick === 1) {
            fight = false;
            share *= 0.75;
            this.say('foeTake', boss.name, true);
            const given = living().at(-1)!;
            given.stance = 'civil';
            ships = ships.filter((x) => x !== given);
            g.traffic.foldOut(given);
            yield* this.wait(1.6);
            for (const r of raiders) if (this.alive(r)) g.traffic.foldOut(r);
            g.lock = null;
            this.say('convoySold', lead);
            this.task.text = 'They kept their word. Nobody is talking to you.';
            for (let t = 0; t < 5; t += yield) show();
          } else this.say('foeNoDeal', boss.name, true);
        }
        if (fight) {
          raiders.forEach((r, i) => {
            r.stance = 'hostile';
            r.brain = null;
            r.busy = false;
            r.state = 'patrol';
            // Half of them want the cargo, the others want the escort out of the way.
            r.mark = i % 2 ? g.craft : (living()[i % Math.max(1, living().length)]?.craft ?? null);
            r.glance = 0;
          });
          g.alarm(n);
          this.task.text = 'Keep the raiders off the freighters.';
          let count = living().length;
          let cried = false;
          while (raiders.some((r) => this.alive(r))) {
            yield;
            show();
            const now = living();
            this.at = (now[0] ?? ships[0]!).craft.pos.clone();
            if (now.length < count) {
              count = now.length;
              this.say('convoyLost', lead, true);
              if (!count) return this.fail(m, 'The whole convoy is gone');
            }
            if (!cried && now.some((x) => x.craft.hull < x.craft.maxHull * 0.6)) {
              cried = true;
              this.say('convoyHit', lead, true);
            }
          }
          this.task.text = 'Clear. They are getting the convoy back in line.';
          for (let t = 0; t < 4; t += yield) show();
        }

        // Somebody may not be fit to go on.
        const worst = living()
          .filter((x) => x.craft.hull < x.craft.maxHull * 0.45)
          .sort((a, b) => a.craft.hull - b.craft.hull)[0];
        if (worst && living().length > 1) {
          this.say('convoyHurt', lead);
          const pick = yield* this.ask(
            `${worst.name} is badly hurt`,
            'Her crew needs a minute with the engine, and raiders listen for ships that sit still.',
            [
              { label: 'Wait for her', note: 'Half a minute. More raiders may come' },
              { label: 'Leave her', note: 'She limps home. Lose her share of the pay' },
            ],
            20,
          );
          if (pick === 1) {
            ships = ships.filter((x) => x !== worst);
            g.traffic.foldOut(worst);
          } else {
            const again = Math.random() < 0.55;
            let late: Npc | null = null;
            for (let t = 0; t < 30 || (late && this.alive(late));) {
              const dt = yield;
              t += dt;
              if (t < 30) this.task.clock = String(Math.ceil(30 - t));
              else delete this.task.clock;
              this.task.text = 'Cover her while they work.';
              if (this.alive(worst))
                worst.craft.hull = Math.min(
                  worst.craft.maxHull * 0.75,
                  worst.craft.hull + worst.craft.maxHull * 0.014 * dt,
                );
              if (again && !late && t > 12) {
                const at = g.craft.pos.clone().addScaledVector(g.craft.forward, 2600);
                late = g.combat.spawnRaider(at, g.craft.pos, level);
                late.tag = 'job';
                late.mark = worst.craft;
                g.traffic.foldIn(late, at, g.craft.pos.clone().sub(at), 220);
                raiders.push(late);
                g.alarm(1);
                this.say('foeRally', late.name);
              }
              show();
              if (!living().length) return this.fail(m, 'The whole convoy is gone');
            }
            delete this.task.clock;
          }
        }
        if (!living().length) return this.fail(m, 'The whole convoy is gone');
      }

      // Home stretch.
      pack();
      const left = hulls.length;
      this.beacons = [];
      delete this.task.tally;
      this.task.text = `Last fold, to ${m.targetName}.`;
      yield* this.wait(1.6);
      clearScene();
      const to = g.navs.find((n) => n.key === m.target)!;
      const { at } = foldArrival(to, g.craft.pos, g.system.stars[0]!.position, g.places);
      yield* this.fold(at, m.targetName);
      const f = g.craft.forward;
      form(
        g.craft.pos
          .clone()
          .addScaledVector(f, 900)
          .addScaledVector(new Vector3(1, 0, 0).applyQuaternion(g.craft.rot), -320),
        f,
        60,
        true,
      );
      yield* this.wait(1.8);
      this.say(left === size ? 'convoyDone' : 'helpThanks', lead);
      const pay = round((m.reward * share * left) / size);
      this.task.title = left === size ? 'Everybody made it' : `${left} of ${size} made it`;
      this.task.text = `${lead} pays on arrival.`;
      g.complete({ ...m, reward: pay });
      this.bound = false;
      yield* this.wait(6);
    } finally {
      clearScene();
      for (const n of ships) if (g.combat.npcs.includes(n)) g.traffic.foldOut(n);
      for (const r of raiders)
        if (g.combat.npcs.includes(r)) {
          if (r.stance === 'civil') {
            g.traffic.foldOut(r);
            continue;
          }
          r.brain = null;
          r.busy = false;
          r.tag = '';
        }
    }
  }

  // ---------------------------------------------------------------- recorder

  /** A dead ship, a box somebody wants back, and somebody who wants it more. */
  private *recorder(m: Mission): Script {
    const { g } = this;
    const c = g.craft;
    if (g.nav?.key === m.target) g.nav = null;
    const at = c.pos.clone().addScaledVector(c.forward, 2200);
    const part = (n: string) => g.models.part('frontier', n);
    const around = () =>
      new Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
    const rot = new Quaternion().setFromAxisAngle(around(), rnd(0, 6));
    const props: Prop[] = [
      g.scenery.add(part('wreck_aft'), at, { rot, spin: around().multiplyScalar(0.02) }),
      g.scenery.add(part('wreck_fore'), at.clone().addScaledVector(around(), 210), {
        rot: rot.clone().premultiply(new Quaternion().setFromAxisAngle(around(), 1.4)),
        spin: around().multiplyScalar(0.03),
      }),
    ];
    for (let i = 0; i < 26; i++)
      props.push(
        g.scenery.add(part(`debris_${i % 5}`), at.clone().addScaledVector(around(), rnd(40, 300)), {
          rot: new Quaternion().setFromAxisAngle(around(), rnd(0, 6)),
          spin: around().multiplyScalar(rnd(0.05, 0.5)),
          scale: rnd(0.5, 1.5),
        }),
      );
    const spot = at.clone().addScaledVector(around(), 130);
    const box = g.scenery.add(part('pod'), spot, {
      spin: around().multiplyScalar(0.4),
      scale: 0.7,
    });
    props.push(box);
    let rival: Npc | null = null;
    try {
      this.at = at;
      this.task.title = 'Flight recorder';
      this.task.text =
        'It is still calling, somewhere in the wreck. Fly close and bring it aboard.';
      this.beacons = [{ at: spot, name: 'Recorder', tone: 'go' }];
      while (c.pos.distanceTo(spot) > c.radius + 45) {
        yield;
        // The tractor beam does the last of it.
        if (c.pos.distanceTo(spot) < 260) {
          g.fx.beam(spot, c.pos, [0.05, 0.16, 0.18], 0.3);
          spot.lerp(c.pos, 0.02);
          box.pos.copy(spot);
        }
      }
      g.scenery.remove(box);
      props.pop();
      this.beacons = [];
      m.done = 1;
      m.target = m.origin;
      m.targetName = m.originName;
      g.audio.play('pickup', 1);
      g.notice('Flight recorder aboard', 'good', 5);
      this.task.text = `Take it back to ${m.originName}.`;
      g.save();
      yield* this.wait(5);

      const level = clamp(Math.floor(g.profile.stats.kills / 6), 0, 5);
      const from = c.pos.clone().addScaledVector(c.vel, 2).addScaledVector(c.forward, 1300);
      rival = g.combat.spawnRaider(from, c.pos, level, level > 1);
      rival.tag = 'job';
      rival.stance = 'civil';
      rival.brain = (npc, dt) => {
        npc.busy = true;
        const to = c.pos.clone().addScaledVector(c.vel, 1.4).addScaledVector(c.forward, 480);
        glide(npc, to, c.pos, 90 + c.vel.length() * 1.5, dt);
        return true;
      };
      g.traffic.foldIn(rival, from, c.pos.clone().sub(from), 80);
      yield* this.wait(0.9);
      this.say('foeOffer', rival.name, true);
      const pick = yield* this.ask(
        `${rival.name} wants the recorder`,
        'Whatever is on it is worth more to them than to your client. They would rather pay than shoot.',
        [
          {
            label: 'Refuse',
            note: `They will come for it. ${cr(m.reward)} back at ${m.originName}`,
          },
          { label: 'Sell it', note: `${cr(m.reward * 2)} now, and your client hears about it` },
          { label: 'Sell a fake', note: `Two in five they fall for it. If not, they bring an ace` },
        ],
        25,
        0,
        () => !provoked([rival!]),
      );
      const paid = pick === 1 || (pick === 2 && Math.random() < 0.4);
      if (paid) {
        this.say('foeTake', rival.name, true);
        g.earn(m.reward * 2);
        g.notice(`Sold: ${cr(m.reward * 2)}`, 'good', 6);
        g.audio.play('reward', 1);
        if (pick === 1) {
          this.drop(m);
          this.task.text = 'Somebody at the port is going to be disappointed.';
        } else this.task.text = `They bought it. The real one still belongs at ${m.originName}.`;
        g.save();
        g.traffic.foldOut(rival);
        yield* this.wait(5);
        return;
      }
      this.say(pick === 2 ? 'foeTaunt' : 'foeHello', rival.name, true);
      rival.stance = 'hostile';
      this.task.text = 'Hold on to the recorder.';
      const gang = [rival];
      for (let i = 0; i < 1 + Math.min(2, Math.floor(level / 2)); i++) {
        const back = c.pos
          .clone()
          .addScaledVector(c.forward, 2600)
          .addScaledVector(UP, 300 * (i ? -1 : 1));
        const n = g.combat.spawnRaider(back, c.pos, level, pick === 2 && !i);
        n.tag = 'job';
        g.traffic.foldIn(n, back, c.pos.clone().sub(back), 220);
        gang.push(n);
      }
      rival.brain = null;
      rival.busy = false;
      rival.mark = c;
      g.alarm(gang.length);
      while (gang.some((n) => this.alive(n) && n.craft.pos.distanceTo(c.pos) < 12000)) {
        yield;
        this.at = c.pos.clone();
      }
      this.task.text = `Take the recorder back to ${m.originName}.`;
      yield* this.wait(5);
    } finally {
      for (const p of props) g.scenery.remove(p);
      if (rival && g.combat.npcs.includes(rival)) {
        rival.tag = '';
        if (rival.brain) g.traffic.foldOut(rival);
      }
    }
  }
}
