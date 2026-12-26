import {
  Color,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  AdditiveBlending,
  Quaternion,
  Vector3,
  type Material,
} from 'three';
import { clamp } from '../core/math.ts';
import type { Body, CourseSpec } from '../galaxy/types.ts';
import type { Cut, Prop } from '../planet/course.ts';
import type { Planet } from '../planet/planet.ts';
import { EFFECTS_LAYER } from '../render/pipeline.ts';
import { lookAlong } from './combat.ts';
import type { ShipId } from './data.ts';
import type { Game } from './game.ts';
import {
  MEDAL_NAMES,
  MEDAL_PAY,
  courseBest,
  keepCourse,
  medalFor,
  medalTime,
  parTime,
  type CourseBest,
  type Medal,
} from './records.ts';
import { RingRun, formatClock } from './rings.ts';
import type { Beacon, Task } from './signals.ts';

const GATE_SIZE = { canyon: 1.35, cave: 1.05 } as const;
/** Seconds between two samples of a ghost, and numbers in one. */
const SAMPLE = 0.2;
const FIELDS = 7;
/** Where on the line a run begins. */
const START = 0.5;

interface Obstacle {
  u: number;
  /** Foot and tip in body axes from the anchor, with the radius at each. */
  foot: Vector3;
  tip: Vector3;
  wide: number;
  thin: number;
  /** An arch: a circle around `foot` in the plane across the way. */
  arch: { across: Vector3; up: Vector3; way: Vector3; radius: number; broken: boolean } | null;
}

export interface CourseResult {
  time: number;
  par: number;
  medal: Medal;
  record: boolean;
  hits: number;
  gates: number;
}

/** One canyon or cave with its gates up, its rocks in place and maybe a ghost on it. */
class View {
  readonly root = new Group();
  readonly run: RingRun;
  readonly par: number;
  readonly anchor = new Vector3();
  readonly task: Task = { title: '', text: '' };
  best: CourseBest | null;
  result: CourseResult | null = null;
  going = false;
  private readonly obstacles: Obstacle[] = [];
  private readonly glow: MeshStandardMaterial[] = [];
  private readonly owned: Material[] = [];
  private readonly lights: { at: Vector3; color: string; power: number; range: number }[] = [];
  private samples: number[] = [];
  private ghost: Group | null = null;
  private readonly q = new Quaternion();

  constructor(
    readonly g: Game,
    readonly spec: CourseSpec,
    readonly body: Body,
    readonly planet: Planet,
    readonly cut: Cut,
  ) {
    const { gates } = cut;
    const size = GATE_SIZE[spec.kind];
    this.anchor.copy(this.point(cut.count / 2, 0, 0));
    this.run = new RingRun(
      g,
      gates.map((s) => this.point(s.u, s.side, s.rise)),
      (at) => at.clone().sub(body.position).normalize(),
      size,
    );
    this.par = parTime(cut.p, gates[0]!.u, gates.at(-1)!.u, g.spec);
    this.best = courseBest(spec.id, g.spec.id);
    this.task.title = spec.name;
    this.root.quaternion.copy(body.rotation);
    this.dress();
    g.pipeline.scene.add(this.root);
  }

  /** System position at a place along the line, `rise` metres over the floor. */
  point(u: number, side: number, rise: number): Vector3 {
    const d = this.dir(u, side);
    return d
      .multiplyScalar(this.body.radius + this.cut.floorAt(u) + rise)
      .applyQuaternion(this.body.rotation)
      .add(this.body.position);
  }

  private dir(u: number, side: number): Vector3 {
    const d = { x: 0, y: 0, z: 0 };
    this.cut.place(u, side, d);
    return new Vector3(d.x, d.y, d.z);
  }

  /** Where a run begins: on the first straight, before the walls rise, facing the gate. */
  start(): { at: Vector3; look: Vector3; up: Vector3 } {
    const at = this.point(START, 0, 115);
    const up = at.clone().sub(this.body.position).normalize();
    return { at, look: this.run.gates[0]!.at.clone(), up };
  }

  // ------------------------------------------------------------------ dressing

  private dress(): void {
    const { models } = this.g;
    if (!models.has('cavern')) return;
    const { cut, body, planet } = this;
    const inverse = body.rotation.clone().invert();
    const middle = this.anchor.clone().sub(body.position).applyQuaternion(inverse);
    const [r, g, b] = body.terrain.palette.rock;
    const top = Math.max(r, g, b, 0.02);
    const light = clamp(top * 3.4, 0.35, 1.15);
    const tint = new Color(
      light * (0.45 + 0.55 * (r / top)),
      light * (0.45 + 0.55 * (g / top)),
      light * (0.45 + 0.55 * (b / top)),
    );
    const shine = new Color(...(this.spec.glow ?? [1, 0.7, 0.35]));
    const mine = new Map<Material, Material>();
    const own = (m: Material, warm: Color): Material => {
      const s = m as MeshStandardMaterial;
      if (!mine.has(m)) {
        const c = s.clone();
        if (s.name === 'Cavern') c.color.copy(tint);
        if (s.name.startsWith('EMIT')) {
          c.emissive.copy(warm);
          this.glow.push(c);
        }
        mine.set(m, c);
        this.owned.push(c);
      }
      return mine.get(m)!;
    };

    const groups = new Map<string, Matrix4[]>();
    const add = (part: string, u: number, m: Matrix4) => {
      const key = `${Math.floor(u / 20)}/${part}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(m);
    };
    const { terrain } = planet;
    const put = (p: Prop) => {
      const d = this.dir(p.u, p.side);
      const at = { u: p.u, side: p.side, floor: cut.floorAt(p.u), depth: cut.depthAt(p.u) };
      let h: number;
      if (p.roof) {
        const land = terrain.land(cut, d.x, d.y, d.z, at);
        h = Math.min(at.floor + cut.vault(d.x, d.y, d.z, p.side, at.depth), land - 5) + 1.5;
      } else h = p.part.startsWith('rib') ? at.floor : terrain.height(d.x, d.y, d.z) - 0.6;
      const pos = d
        .clone()
        .multiplyScalar(body.radius + h)
        .sub(middle);
      const way = new Vector3(...cut.way(p.u));
      const right = new Vector3().crossVectors(way, d).normalize();
      const y = d.clone().multiplyScalar(p.roof ? -1 : 1);
      // Whatever grows by a wall leans out over the way.
      y.addScaledVector(right, -Math.sign(p.side || 1) * Math.tan(p.lean)).normalize();
      const z = way.clone().negate().addScaledVector(y, way.dot(y)).normalize();
      const rot = new Quaternion()
        .setFromRotationMatrix(new Matrix4().makeBasis(new Vector3().crossVectors(y, z), y, z))
        .multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), p.spin));
      add(p.part, p.u, new Matrix4().compose(pos, rot, new Vector3().setScalar(p.scale)));
      if (p.light)
        this.lights.push({
          at: pos.clone().addScaledVector(y, 16 * p.scale),
          color: `#${shine.getHexString()}`,
          power: 5200,
          range: 260,
        });
      const [kind, n] = p.part.split('_') as [string, string];
      if (kind === 'spike' || kind === 'crystal') {
        const long = (kind === 'spike' ? [18, 28, 40] : [14, 20, 28])[Number(n)]! * p.scale;
        this.obstacles.push({
          u: p.u,
          foot: pos,
          tip: pos.clone().addScaledVector(y, long),
          wide: (kind === 'spike' ? 7.5 : 6) * p.scale,
          thin: 1.5,
          arch: null,
        });
      } else if (kind === 'rib')
        this.obstacles.push({
          u: p.u,
          foot: pos,
          tip: pos,
          wide: 6 * p.scale,
          thin: 0,
          arch: { across: right, up: y, way, radius: 64.5 * p.scale, broken: n === '1' },
        });
    };
    for (const p of cut.props) put(p);

    // Lit posts along both walls, so the way can be read at night and at speed.
    const post = (u: number, side: number) => {
      const p = { part: 'marker', u, side, roof: false, scale: 1, spin: 0, lean: 0, light: 0 };
      put(p);
    };
    const open = (u: number) => cut.under(u, 0) === 0;
    for (let u = 1; u < cut.count - 1; u += 2.5)
      for (const s of [-1, 1]) if (open(u)) post(u, s * cut.p.half * 0.9);
    // Work lamps where the daylight ends.
    for (const [a, b] of cut.p.roofs)
      for (const [u, inward] of [
        [a + 0.5, 1],
        [b - 0.5, -1],
      ] as const)
        for (const s of [-1, 1]) {
          const side = s * cut.p.half * 0.8;
          put({
            part: 'lamp',
            u,
            side,
            roof: false,
            scale: 2.2,
            spin: inward > 0 ? s * 0.7 : Math.PI - s * 0.7,
            lean: 0,
            light: 0,
          });
          this.lights.push({
            at: this.point(u + inward * 0.12, side * 0.9, 12)
              .sub(this.anchor)
              .applyQuaternion(inverse),
            color: '#ffe2b8',
            power: 3600,
            range: 220,
          });
        }

    const warm = new Color(1, 0.62, 0.2);
    for (const [key, matrices] of groups) {
      const name = key.slice(key.indexOf('/') + 1);
      const paint = name.startsWith('crystal') ? shine : warm;
      models.part('cavern', name).traverse((o) => {
        if (!(o instanceof Mesh)) return;
        const mesh = new InstancedMesh(
          o.geometry,
          own(o.material as Material, paint),
          matrices.length,
        );
        matrices.forEach((m, i) => mesh.setMatrixAt(i, m));
        mesh.computeBoundingSphere();
        mesh.receiveShadow = true;
        this.root.add(mesh);
      });
    }
    this.obstacles.sort((a, c) => a.u - c.u);
  }

  /** Pushes a sphere out of spikes, crystals and arches. */
  collide(p: Vector3, r: number): Vector3 | null {
    if (!this.obstacles.length) return null;
    const along = this.planet.along(p);
    if (along?.cut !== this.cut) return null;
    const { u } = along.at;
    const l = this.toLocal(p);
    for (const o of this.obstacles) {
      if (o.u < u - 1.2) continue;
      if (o.u > u + 1.2) break;
      let out: Vector3;
      let reach: number;
      if (o.arch) {
        const { across, up, way, radius, broken } = o.arch;
        const rel = l.clone().sub(o.foot);
        const x = rel.dot(across);
        const y = rel.dot(up);
        const a = Math.atan2(y, x);
        // The right shoulder of a broken arch has fallen in.
        if (y < -10 || (broken && a > 0.62 && a < 1.28)) continue;
        const near = o.foot
          .clone()
          .addScaledVector(across, Math.cos(a) * radius)
          .addScaledVector(up, Math.sin(a) * radius);
        out = l.clone().sub(near);
        out.addScaledVector(way, 0);
        reach = o.wide + r;
      } else {
        const axis = o.tip.clone().sub(o.foot);
        const t = clamp(l.clone().sub(o.foot).dot(axis) / axis.lengthSq(), 0, 1);
        out = l.clone().sub(o.foot).addScaledVector(axis, -t);
        reach = o.wide + (o.thin - o.wide) * t + r;
      }
      const d = out.length();
      if (d < reach)
        return out
          .multiplyScalar((reach - d) / Math.max(d, 1e-3))
          .applyQuaternion(this.body.rotation);
    }
    return null;
  }

  private toLocal(p: Vector3): Vector3 {
    return p.clone().sub(this.anchor).applyQuaternion(this.q.copy(this.body.rotation).invert());
  }

  /** The lamps and crystals closest to the camera. */
  lamps(camera: Vector3): { at: Vector3; color: string; power: number; range: number }[] {
    const l = this.toLocal(camera);
    return this.lights
      .filter((x) => x.at.distanceToSquared(l) < 420 * 420)
      .map((x) => ({
        ...x,
        at: x.at.clone().applyQuaternion(this.body.rotation).add(this.anchor),
      }));
  }

  // --------------------------------------------------------------------- race

  rewind(): void {
    this.run.rewind();
    this.task.title = this.spec.name;
    this.going = false;
    this.result = null;
    this.samples = [];
    if (this.ghost) this.ghost.visible = false;
  }

  /** Runs the clock. Returns true in the moment the last gate is passed. */
  update(dt: number): boolean {
    const { run, g, task } = this;
    if (this.result) return false;
    run.update(dt);
    if (run.next > 0 && !this.going) {
      this.going = true;
      this.samples = [];
      if (this.best) this.haunt();
      g.comms.say('raceGo', 'Course control', g.time, { urgent: true, gap: 25 });
    }
    if (!this.going) {
      const { best } = this;
      task.text = `${this.spec.kind === 'cave' ? 'Cave' : 'Canyon'} run, ${run.gates.length} gates. The clock starts at the first one.`;
      delete task.clock;
      task.tally = best ? `Best ${formatClock(best.time)}` : '';
      if (!task.tally) delete task.tally;
      return false;
    }
    this.record();
    this.moveGhost();
    task.text =
      'Gates and close flying refill the boost. A missed gate costs three seconds. {respond} starts again.';
    task.clock = formatClock(run.clock);
    const k = run.next - 1;
    const old = this.best?.splits[k];
    const gap = old === undefined ? '' : `   ${signed(run.splits[k]! - old)}`;
    task.tally = `Gate ${run.next} of ${run.gates.length}${gap}`;
    if (!run.done) return false;
    this.finish();
    return true;
  }

  private finish(): void {
    const { run, g, spec } = this;
    const time = run.clock;
    const ship = g.spec.id;
    const record = keepCourse(spec.id, ship, {
      time,
      splits: run.splits.slice(),
      ghost: this.samples,
    });
    this.result = {
      time,
      par: this.par,
      medal: medalFor(time, this.par),
      record,
      hits: run.hits,
      gates: run.gates.length,
    };
    this.best = courseBest(spec.id, ship);
    this.going = false;
    if (this.ghost) this.ghost.visible = false;
  }

  private record(): void {
    const { clock } = this.run;
    const n = this.samples.length / FIELDS;
    if (clock < n * SAMPLE || n > 2000) return;
    const c = this.g.craft;
    const near = this.planet.along(c.pos);
    if (near?.cut !== this.cut) return;
    const { u, side, floor } = near.at;
    const rise = c.pos.distanceTo(this.body.position) - this.body.radius - floor;
    const q = this.q.copy(this.body.rotation).invert().multiply(c.rot);
    const row = [u * 1000, side * 10, rise * 10, q.x * 1000, q.y * 1000, q.z * 1000, q.w * 1000];
    // A penalty makes the clock leap, so the gap is filled with the same place.
    do this.samples.push(...row.map(Math.round));
    while ((this.samples.length / FIELDS) * SAMPLE < clock);
  }

  /** Puts the best run back on the course as a ship made of light. */
  private haunt(): void {
    if (!this.ghost) {
      const { g } = this;
      const ghost = new Group();
      const paint = new MeshBasicMaterial({
        color: new Color(0.16, 0.42, 0.6),
        transparent: true,
        opacity: 0.5,
        blending: AdditiveBlending,
        depthWrite: false,
      });
      this.owned.push(paint);
      const model = g.models.clone(`${g.spec.id as ShipId}_lod`);
      model.traverse((o) => {
        if (!(o instanceof Mesh)) return;
        o.material = paint;
        o.castShadow = o.receiveShadow = false;
        o.layers.set(EFFECTS_LAYER);
      });
      ghost.add(model);
      g.pipeline.scene.add(ghost);
      this.ghost = ghost;
    }
    this.ghost.visible = true;
  }

  private readonly ghostAt = new Vector3();
  private moveGhost(): void {
    const { ghost, best } = this;
    if (!ghost?.visible || !best) return;
    const t = this.run.clock / SAMPLE;
    const n = best.ghost.length / FIELDS;
    if (t >= n - 1) {
      ghost.visible = false;
      return;
    }
    const i = Math.floor(t);
    const f = t - i;
    const at = (k: number, j: number) => best.ghost[k * FIELDS + j]!;
    const mix = (j: number) => at(i, j) * (1 - f) + at(i + 1, j) * f;
    this.ghostAt.copy(this.point(mix(0) / 1000, mix(1) / 10, mix(2) / 10));
    const turn = (k: number) => new Quaternion(at(k, 3), at(k, 4), at(k, 5), at(k, 6)).normalize();
    ghost.quaternion.copy(this.body.rotation).multiply(turn(i).slerp(turn(i + 1), f));
  }

  draw(camera: Vector3, lamp: number): void {
    this.root.position.copy(this.anchor).sub(camera);
    for (const m of this.glow) {
      const k = m.name === 'EMIT_CRYSTAL' ? 1.5 : m.name === 'EMIT_LAMP' ? 5 : 3.2;
      m.emissiveIntensity = k * lamp;
    }
    if (this.ghost?.visible) {
      this.ghost.position.copy(this.ghostAt).sub(camera);
      // Fades as it gets close, so it never hides the way.
      const near = clamp((this.ghost.position.length() - 25) / 120, 0.05, 1);
      const paint = this.owned.at(-1) as MeshBasicMaterial;
      paint.opacity = 0.75 * near * lamp;
    }
  }

  clear(): void {
    this.run.clear();
    this.root.removeFromParent();
    this.root.traverse((o) => {
      if (o instanceof InstancedMesh) o.dispose();
    });
    this.ghost?.removeFromParent();
    for (const m of this.owned) m.dispose();
  }
}

const signed = (s: number) => `${s < 0 ? '-' : '+'}${Math.abs(s).toFixed(2)}`;

/** The canyon and cave runs near the player: gates, clocks, ghosts and medals. */
export class Courses {
  view: View | null = null;
  /** Hull when the clock started, given back if the run ends in a wall. */
  private hull = 1;
  private busy = false;
  private linger = 0;

  constructor(private readonly g: Game) {}

  reset(): void {
    this.view?.clear();
    this.view = null;
    this.busy = false;
  }

  /** Puts the gates up on a course now. */
  open(spec: CourseSpec, body: Body, planet: Planet): View {
    this.view?.clear();
    const cut = planet.terrain.cuts[body.courses.indexOf(spec)]!;
    this.view = new View(this.g, spec, body, planet, cut);
    return this.view;
  }

  get racing(): boolean {
    return !!this.view?.going;
  }

  /** Would a wreck here be on the marshals? True from the approach to the last gate. */
  get insured(): boolean {
    const { view, g } = this;
    if (!view) return false;
    const start = view.run.gates[0]!.at;
    return view.going || this.inside || start.distanceTo(g.craft.pos) < 2500;
  }

  /** Is the ship down between the walls? */
  get inside(): boolean {
    const { g, view } = this;
    if (!view) return false;
    const near = view.planet.along(g.craft.pos);
    if (!near || near.at.depth < 30) return false;
    const rise = g.craft.pos.distanceTo(view.body.position) - view.body.radius - near.at.floor;
    return rise < near.at.depth && Math.abs(near.at.side) < near.cut.p.half + near.cut.p.wall;
  }

  get task(): Task | null {
    const { view, g } = this;
    if (!view) return null;
    if (view.going || this.linger > 0) return view.task;
    const start = view.run.gates[0]!.at;
    return start.distanceTo(g.craft.pos) < 9000 && !g.craft.landed ? view.task : null;
  }

  get beacons(): Beacon[] {
    const { view } = this;
    if (!view || view.result || (!view.going && !this.task)) return [];
    return view.run.beacons();
  }

  update(dt: number): void {
    const { g } = this;
    const near = g.world.nearest;
    if (!this.view) {
      if (!near?.planet || near.altitude > 14000 || !near.body.courses.length) return;
      if (!g.models.has('cavern') || !g.models.has('frontier') || g.fold) return;
      for (const [i, spec] of near.body.courses.entries()) {
        const cut = near.planet.terrain.cuts[i]!;
        if (this.away(near.body, cut) < 15000) {
          this.open(spec, near.body, near.planet);
          break;
        }
      }
      return;
    }
    const { view } = this;
    if (near?.planet !== view.planet || this.away(view.body, view.cut) > 26000) return this.reset();
    if (this.busy || g.craft.dead) return;
    this.linger = Math.max(0, this.linger - dt);
    const was = view.going;
    const done = view.update(dt);
    if (view.going && !was) this.hull = g.craft.hull;
    if (view.going) {
      const next = view.run.gates[view.run.next]?.at;
      if (next && next.distanceTo(g.craft.pos) > 7000) {
        view.rewind();
        g.notice('Left the course', 'warn', 3);
      }
    }
    if (done && !g.sortie) this.reward(view);
    if (view.result && !g.sortie) {
      const r = view.result;
      const name = MEDAL_NAMES[r.medal];
      view.task.title = name ? `${name}: ${view.spec.name}` : view.spec.name;
      view.task.text = `${r.hits} of ${r.gates} gates. {respond} starts again.`;
      view.task.clock = formatClock(r.time);
      const next = r.medal < 3 ? ((r.medal + 1) as Medal) : 0;
      view.task.tally = next
        ? `${MEDAL_NAMES[next]} at ${formatClock(medalTime(next, r.par))}`
        : r.record
          ? 'New best'
          : `Best ${formatClock(view.best!.time)}`;
    }
  }

  private away(body: Body, cut: Cut): number {
    const l = this.g.craft.pos.clone().sub(body.position);
    l.applyQuaternion(body.rotation.clone().invert());
    let best = Infinity;
    const { dirs, floor } = cut.p;
    for (let i = 0; i < cut.count; i += 24) {
      const r = body.radius + floor[i]!;
      best = Math.min(
        best,
        Math.hypot(dirs[i * 3]! * r - l.x, dirs[i * 3 + 1]! * r - l.y, dirs[i * 3 + 2]! * r - l.z),
      );
    }
    return best;
  }

  private reward(view: View): void {
    const { g } = this;
    const r = view.result!;
    const p = g.profile;
    this.linger = 14;
    if (r.medal) g.comms.say('raceWin', 'Course control', g.time, { gap: 20 });
    p.medals ??= {};
    const had = p.medals[view.spec.id] ?? 0;
    let pay = r.record ? 300 : 0;
    if (r.medal > had) {
      pay += MEDAL_PAY[r.medal] - MEDAL_PAY[had];
      p.medals[view.spec.id] = r.medal;
    }
    if (r.record) g.notice(`Best time in the ${g.spec.name}`, 'good', 5);
    if (pay) {
      g.earn(pay);
      g.notice(`Course board: ${pay.toLocaleString('en-US')} cr`, 'good', 6);
      g.audio.play('reward', 1);
    }
    g.save();
  }

  /** Back to the start line. */
  async restart(wrecked = false): Promise<void> {
    const { g, view } = this;
    if (!view || this.busy) return;
    this.busy = true;
    await g.fadeTo(1, wrecked ? 0.5 : 0.15);
    if (this.view === view) {
      const hull = Math.max(this.hull, g.craft.hull, g.craft.maxHull * 0.3);
      if (wrecked) g.revive(hull);
      else g.craft.hull = hull;
      this.line(view);
      view.rewind();
      await g.settleWorld(1500);
    }
    this.busy = false;
    this.linger = 0;
    await g.fadeTo(0, 0.35);
  }

  /** Puts the ship on the approach, moving. */
  line(view: View): void {
    const { at, look, up } = view.start();
    this.g.putShip(at, lookAlong(look.sub(at).normalize(), up), 170);
  }

  /** `U` on a course: again from the top. */
  respond(): boolean {
    const { view } = this;
    if (!view || (!view.going && !view.result) || this.g.sortie?.result) return false;
    if (!this.task) return false;
    void this.restart();
    return true;
  }

  collide(p: Vector3, r: number): Vector3 | null {
    return this.view?.collide(p, r) ?? null;
  }

  draw(camera: Vector3, lamp: number): void {
    this.view?.draw(camera, lamp);
  }
}
