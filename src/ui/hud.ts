import { Quaternion, Vector3 } from 'three';
import type { Action } from '../core/input.ts';
import { clamp, formatCredits, formatDistance, formatSpeed, saturate } from '../core/math.ts';
import { Combat, DECOY_RANGE, ROLE_NAMES } from '../game/combat.ts';
import { ORE_COLORS, ORE_NAMES } from '../game/data.ts';
import { DECOYS, type Game } from '../game/game.ts';
import { cargoSpace, cargoUsed, freightUsed } from '../game/save.ts';
import type { Choice } from '../game/jobs.ts';
import { ui } from './store.ts';
import { C, display, small } from './theme.ts';

const v = new Vector3();
const p = new Vector3();

/** Everything drawn over the world in flight and on foot. */
export class Hud {
  private readonly c: CanvasRenderingContext2D;
  private w = 0;
  private h = 0;
  private u = 1;
  private game!: Game;

  constructor(readonly canvas: HTMLCanvasElement) {
    this.c = canvas.getContext('2d')!;
  }

  /** Clears and sizes the canvas; returns false when it has no room. */
  begin(scale: number): boolean {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = window.innerWidth;
    const h = window.innerHeight;
    if (this.canvas.width !== Math.round(w * dpr) || this.canvas.height !== Math.round(h * dpr)) {
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
    }
    this.w = w;
    this.h = h;
    this.u = clamp(Math.min(w / 1600, h / 900), 0.6, 2) * scale;
    this.c.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.c.clearRect(0, 0, w, h);
    return w > 50;
  }

  draw(game: Game, _dt: number): void {
    this.game = game;
    const state = ui.get();
    if (!this.begin(game.settings.hudScale)) return;
    if (state.screen !== 'play' || state.panel) return;
    if (game.mode === 'dead') return;
    this.shade();
    if (game.mode === 'seat') this.flight();
    else this.foot();
    this.notices();
    this.objective();
    if (game.jobs.choice) this.choice(game.jobs.choice);
    else this.banner();
    this.caption();
    this.prompt();
    if (!game.input.locked && !game.input.onPad) this.clickHint();
  }

  // ------------------------------------------------------------- primitives

  /** Darkens the edges the readouts sit on. Unseen in space, needed over snow and cloud. */
  private shade(): void {
    const { c, w, h, u } = this;
    const low = 210 * u;
    const g = c.createLinearGradient(0, h - low, 0, h);
    g.addColorStop(0, 'rgba(6,5,8,0)');
    g.addColorStop(1, 'rgba(6,5,8,0.5)');
    c.fillStyle = g;
    c.fillRect(0, h - low, w, low);
    for (const x of [0, w]) {
      const r = 380 * u;
      const t = c.createRadialGradient(x, 0, 0, x, 0, r);
      t.addColorStop(0, 'rgba(6,5,8,0.4)');
      t.addColorStop(0.45, 'rgba(6,5,8,0.24)');
      t.addColorStop(1, 'rgba(6,5,8,0)');
      c.fillStyle = t;
      c.fillRect(x ? w - r : 0, 0, r, r);
    }
  }

  private text(
    s: string,
    x: number,
    y: number,
    color: string,
    align: CanvasTextAlign = 'left',
  ): void {
    const c = this.c;
    c.textAlign = align;
    c.lineWidth = 3.4 * this.u;
    c.strokeStyle = 'rgba(6,5,8,0.72)';
    c.lineJoin = 'round';
    c.strokeText(s, x, y);
    c.fillStyle = color;
    c.fillText(s, x, y);
  }

  /** A row of sixteen steps, the unit every gauge is made of. */
  private steps(
    x: number,
    y: number,
    w: number,
    h: number,
    value: number,
    color: string,
    mark?: number,
  ): void {
    const c = this.c;
    const n = 16;
    const gap = w * 0.014;
    const cw = (w - gap * (n - 1)) / n;
    const lit = value * n;
    for (let i = 0; i < n; i++) {
      const cx = x + i * (cw + gap);
      c.fillStyle = 'rgba(8,7,10,0.62)';
      c.fillRect(cx - 1, y - 1, cw + 2, h + 2);
      const f = clamp(lit - i, 0, 1);
      if (f > 0.02) {
        c.fillStyle = color;
        c.globalAlpha *= i % 4 === 0 ? 1 : 0.86;
        c.fillRect(cx, y, cw * f, h);
        c.globalAlpha /= i % 4 === 0 ? 1 : 0.86;
      } else {
        c.fillStyle = C.faint;
        c.fillRect(cx, y + h - 1.5, cw, 1.5);
      }
    }
    if (mark !== undefined) {
      const mx = x + clamp(mark, 0, 1) * w;
      c.fillStyle = C.bone;
      c.beginPath();
      c.moveTo(mx, y - 2 * this.u);
      c.lineTo(mx - 4 * this.u, y - 8 * this.u);
      c.lineTo(mx + 4 * this.u, y - 8 * this.u);
      c.fill();
    }
  }

  /** Screen position of a system-space point; z is negative behind the camera. */
  private project(at: Vector3, out: Vector3): Vector3 {
    this.game.pipeline.project(v.copy(at).sub(this.game.camera), out);
    out.x *= this.w;
    out.y *= this.h;
    return out;
  }

  /** Keeps a marker on screen; returns true when it had to be moved. */
  private edge(q: Vector3): boolean {
    const m = 70 * this.u;
    const cx = this.w / 2;
    const cy = this.h / 2;
    // The speed readout owns the bottom middle, the current objective the top left.
    const low = this.h - 145 * this.u;
    const high = 130 * this.u;
    const dodge = () => {
      if (Math.abs(q.x - cx) < 270 * this.u && q.y > low) q.y = low;
      else if ((this.game.tutorial || this.game.task) && q.x < 470 * this.u && q.y < high)
        q.y = high;
      else return false;
      return true;
    };
    if (q.z > 0 && q.x > m && q.x < this.w - m && q.y > m && q.y < this.h - m) return dodge();
    let dx = q.x - cx;
    let dy = q.y - cy;
    // `project` divides by |z|, so directions behind are already the right way round.
    if (Math.abs(dx) + Math.abs(dy) < 1) dy = 1;
    const k = Math.min((cx - m) / Math.abs(dx || 1e-3), (cy - m) / Math.abs(dy || 1e-3));
    dx *= k;
    dy *= k;
    q.x = cx + dx;
    q.y = cy + dy;
    dodge();
    return true;
  }

  private key(action: Action): string {
    return this.game.input.label(action);
  }

  // ------------------------------------------------------------------ flight

  private flight(): void {
    const g = this.game;
    const { c, u, w, h } = this;
    const ship = g.craft;
    const cx = w / 2;
    const cy = h / 2;
    this.markers();

    // Nose, stick and velocity.
    const nose = this.project(ship.pos.clone().addScaledVector(ship.forward, 4000), p);
    const nx = g.chase ? nose.x : nose.x;
    const ny = nose.y;
    const show = nose.z > 0;
    if (show && !g.fold && !g.jump) {
      c.strokeStyle = C.bone;
      c.lineWidth = 1.6 * u;
      c.beginPath();
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
      ] as const) {
        c.moveTo(nx + dx * 9 * u, ny + dy * 9 * u);
        c.lineTo(nx + dx * 20 * u, ny + dy * 20 * u);
      }
      c.stroke();
      c.fillStyle = C.bone;
      c.fillRect(nx - 1.2 * u, ny - 1.2 * u, 2.4 * u, 2.4 * u);
      if (g.hitMarker > 0) {
        c.strokeStyle = C.red;
        c.lineWidth = 2.4 * u;
        c.beginPath();
        for (const [dx, dy] of [
          [1, 1],
          [-1, 1],
          [1, -1],
          [-1, -1],
        ] as const) {
          c.moveTo(nx + dx * 8 * u, ny + dy * 8 * u);
          c.lineTo(nx + dx * 16 * u, ny + dy * 16 * u);
        }
        c.stroke();
      }
      const s = g.stick;
      const m = Math.hypot(s.x, s.y);
      if (m > 0.04) {
        const sx = nx + s.x * 118 * u;
        const sy = ny + s.y * 118 * u;
        c.strokeStyle = 'rgba(212,255,58,0.35)';
        c.lineWidth = 1.2 * u;
        c.beginPath();
        c.moveTo(nx + (s.x / m) * 24 * u, ny + (s.y / m) * 24 * u);
        c.lineTo(sx, sy);
        c.stroke();
        c.fillStyle = C.acid;
        c.beginPath();
        c.arc(sx, sy, 3.6 * u, 0, 7);
        c.fill();
      }
      if (ship.vel.length() > 6) {
        const q = this.project(
          ship.pos.clone().addScaledVector(ship.vel.clone().normalize(), 4000),
          new Vector3(),
        );
        if (q.z > 0) {
          c.strokeStyle = C.ice;
          c.lineWidth = 1.5 * u;
          c.beginPath();
          c.arc(q.x, q.y, 6 * u, 0, 7);
          c.moveTo(q.x - 6 * u, q.y);
          c.lineTo(q.x - 13 * u, q.y);
          c.moveTo(q.x + 6 * u, q.y);
          c.lineTo(q.x + 13 * u, q.y);
          c.moveTo(q.x, q.y - 6 * u);
          c.lineTo(q.x, q.y - 11 * u);
          c.stroke();
        }
      }
    }
    if (g.ground && g.ground.altitude < 30000 && !ship.landed) this.ladder();
    this.damageArcs(cx, cy);

    // Speed, bottom centre.
    const base = h - 40 * u;
    const speed = ship.vel.length();
    const k = g.controls;
    const mode = g.jump
      ? 'JUMP'
      : g.fold
        ? 'FOLD'
        : g.autoland
          ? 'AUTO'
          : ship.landed
            ? 'DOWN'
            : k.cruise
              ? 'CRUISE'
              : k.decoupled
                ? 'DRIFT'
                : ship.boostOn
                  ? 'BOOST'
                  : 'FLIGHT';
    const [num, unit] =
      g.fold || g.jump ? ['', ''] : (formatSpeed(speed).split(' ') as [string, string]);
    const barW = 330 * u;
    this.steps(
      cx - barW / 2,
      base,
      barW,
      12 * u,
      saturate(Math.abs(k.throttle)),
      k.throttle < 0 ? C.amber : k.cruise ? C.ice : C.acid,
      k.cruise
        ? clamp(speed / Math.max(g.cruiseLimit, 1), 0, 1)
        : clamp(speed / ship.perf.speed, 0, 1),
    );
    display(c, 58 * u);
    this.text(num, cx - 6 * u, base - 18 * u, C.bone, 'right');
    small(c, 13 * u, 500);
    this.text(unit, cx + 4 * u, base - 18 * u, C.dim);
    display(c, 15 * u, 600, 'expanded');
    this.text(
      mode,
      cx + 4 * u,
      base - 40 * u,
      k.cruise || g.fold || g.jump ? C.ice : k.decoupled ? C.amber : C.acid,
    );
    if (g.fold || g.jump) {
      const t = g.fold?.t ?? g.jump!.t;
      display(c, 34 * u);
      this.text(g.fold?.name ?? g.jump!.star.name, cx, base - 96 * u, C.bone, 'center');
      this.steps(cx - barW / 2, base - 82 * u, barW, 8 * u, t, C.ice);
    }
    // Boost reserve under the throttle. It blinks once dry, until the key is let go.
    const dry = ship.boostSpent;
    const thick = (ship.boostOn ? 5 : 3) * u;
    c.fillStyle = C.faint;
    c.fillRect(cx - barW / 2, base + 17 * u, barW, thick);
    c.fillStyle = dry
      ? g.time % 0.5 < 0.3
        ? C.red
        : C.faint
      : ship.boostOn
        ? C.acid
        : ship.boostCharge < 0.15
          ? C.red
          : C.bone;
    c.fillRect(cx - barW / 2, base + 17 * u, barW * ship.boostCharge, thick);

    if (g.skim > 0.08) {
      display(c, 15 * u, 600, 'expanded');
      c.globalAlpha = clamp(g.skim * 2, 0.3, 1);
      const held = g.skimTime > 1 ? `  ${g.skimTime.toFixed(1)} s` : '';
      this.text(`SKIM${held}`, cx, base - (g.masked ? 112 : 92) * u, C.ice, 'center');
      c.globalAlpha = 1;
    }
    this.shipState(44 * u, base);
    this.weapons(w - 44 * u, base);
    if (g.spoolKind) this.spool(cx, cy);
    if (g.rig.seam || g.rig.flash > 0) this.mining(nx, ny + 60 * u);
    if (g.masked && !g.fold) {
      small(c, 12 * u, 600);
      this.text('DRIVE MASKED', cx, base - 92 * u, C.pink, 'center');
    }
  }

  private shipState(x: number, base: number): void {
    const { c, u, game: g } = this;
    const s = g.craft;
    const width = 236 * u;
    const row = (y: number, label: string, value: number, color: string, right: string) => {
      small(c, 11 * u, 500);
      this.text(label, x, y - 5 * u, C.dim);
      this.text(right, x + width, y - 5 * u, C.bone, 'right');
      this.steps(x, y, width, 11 * u, value, color);
    };
    const hull = s.hull / s.maxHull;
    const blink = hull < 0.3 && Math.sin(g.time * 9) > 0;
    row(base - 72 * u, 'Shield', s.shield / s.maxShield, C.ice, `${Math.round(s.shield)}`);
    row(
      base - 36 * u,
      'Hull',
      hull,
      blink ? C.bone : hull < 0.3 ? C.red : C.bone,
      `${Math.round(hull * 100)}%`,
    );
    row(base, 'Fuel', g.ship.fuel, C.amber, `${Math.round(g.ship.fuel * 100)}%`);
    if (s.model.gearDown && !s.landed) {
      small(c, 12 * u, 600);
      this.text('GEAR DOWN', x, base - 104 * u, C.amber);
    }
    this.wing(x, base - 128 * u, width);
  }

  /** The hired wing: who is out there, how they are holding up and what they are doing. */
  private wing(x: number, base: number, width: number): void {
    const { c, u, game: g } = this;
    const { crew } = g;
    const list = g.sortie ? [] : crew.roster.filter((w) => w.flying);
    if (!list.length) return;
    let y = base;
    for (const w of [...list].reverse()) {
      const f = crew.flyers.find((x) => x.who === w);
      const away = crew.away(w);
      const state = away
        ? `Back in ${Math.max(1, Math.round(away / 60))} min`
        : !f
          ? 'On the way'
          : f.npc.busy
            ? 'With you'
            : f.npc.prey
              ? 'Fighting'
              : 'With you';
      small(c, 11 * u, 600);
      this.text(w.name, x, y - 5 * u, away ? C.dim : C.ice);
      small(c, 11 * u, 500);
      this.text(state, x + width, y - 5 * u, state === 'Fighting' ? C.pink : C.dim, 'right');
      this.steps(x, y, width, 4 * u, f && !away ? w.hull : 0, w.hull < 0.35 ? C.red : C.ice);
      y -= 26 * u;
    }
    if (!crew.flyers.length) return;
    small(c, 11 * u, 500);
    this.text(
      crew.order === 'free' ? 'Wing: weapons free' : 'Wing: guns cold',
      x,
      y - 2 * u,
      C.dim,
    );
    this.text(this.key('wingAttack'), x + width, y - 2 * u, C.dim, 'right');
  }

  private weapons(x: number, base: number): void {
    const { c, u, game: g } = this;
    const s = g.craft;
    const width = 236 * u;
    const left = x - width;
    small(c, 11 * u, 500);
    this.text(
      s.overheated ? 'Overheated' : 'Heat',
      left,
      base - 5 * u,
      s.overheated ? C.red : C.dim,
    );
    this.steps(
      left,
      base,
      width,
      11 * u,
      s.heat,
      s.overheated ? C.red : s.heat > 0.7 ? C.amber : C.acid,
    );
    display(c, 24 * u);
    this.text(
      g.tool === 'guns' ? 'Cannons' : 'Mining laser',
      left,
      base - 26 * u,
      g.controls.cruise ? C.dim : C.bone,
    );
    small(c, 11 * u, 500);
    this.text(this.key('tool'), x, base - 28 * u, C.dim, 'right');
    // One rail per missile.
    const n = g.spec.missiles;
    for (let i = 0; i < n; i++) {
      const mx = left + i * 17 * u;
      const y = base - 74 * u;
      c.beginPath();
      c.moveTo(mx, y + 20 * u);
      c.lineTo(mx, y + 6 * u);
      c.lineTo(mx + 4 * u, y);
      c.lineTo(mx + 8 * u, y + 6 * u);
      c.lineTo(mx + 8 * u, y + 20 * u);
      c.closePath();
      if (i < g.ship.missiles) {
        c.fillStyle = g.lockOn >= 1 ? C.red : C.bone;
        c.fill();
      } else {
        c.strokeStyle = C.faint;
        c.lineWidth = 1;
        c.stroke();
      }
    }
    // One spark per decoy charge, the next one filling up.
    for (let i = 0; i < DECOYS; i++) {
      const at = left + (n * 17 + 14 + i * 16) * u;
      const y = base - 64 * u;
      const full = clamp(g.decoys - i, 0, 1);
      c.beginPath();
      for (const [dx, dy] of [
        [0, -7],
        [5, 0],
        [0, 7],
        [-5, 0],
      ] as const)
        c.lineTo(at + dx * u, y + dy * u);
      c.closePath();
      c.strokeStyle = C.faint;
      c.lineWidth = 1;
      c.stroke();
      if (full < 0.05) continue;
      c.fillStyle = full >= 1 ? C.amber : C.faint;
      c.fill();
    }
    const used = cargoUsed(g.ship) + freightUsed(g.profile);
    small(c, 11 * u, 500);
    this.text(
      `Hold ${used}/${cargoSpace(g.ship)}`,
      x,
      base - 62 * u,
      used >= cargoSpace(g.ship) ? C.amber : C.dim,
      'right',
    );
  }

  /** Horizon, height and sink rate near the ground. */
  private ladder(): void {
    const { c, u, w, h, game: g } = this;
    const gr = g.ground!;
    const s = g.craft;
    const up = gr.up;
    const fwd = s.forward;
    const pitch = Math.asin(clamp(fwd.dot(up), -1, 1));
    const right = new Vector3(1, 0, 0).applyQuaternion(s.rot);
    const roll = Math.atan2(right.dot(up), s.up.dot(up));
    const cx = w / 2;
    const cy = h / 2;
    const f = h / 2 / Math.tan((g.pipeline.camera.fov * Math.PI) / 360);
    c.save();
    c.translate(cx, cy);
    c.rotate(roll);
    c.strokeStyle = 'rgba(233,228,212,0.45)';
    c.fillStyle = 'rgba(233,228,212,0.6)';
    c.lineWidth = 1.2 * u;
    small(c, 10 * u, 500);
    for (let deg = -80; deg <= 80; deg += 10) {
      const a = (deg * Math.PI) / 180 - pitch;
      if (Math.abs(a) > 0.42) continue;
      const y = -Math.tan(a) * f;
      const half = (deg === 0 ? 250 : 170) * u;
      const inner = (deg === 0 ? 100 : 120) * u;
      c.setLineDash(deg < 0 ? [6 * u, 5 * u] : []);
      c.beginPath();
      c.moveTo(-half, y);
      c.lineTo(-inner, y);
      c.moveTo(inner, y);
      c.lineTo(half, y);
      c.stroke();
      if (deg !== 0) {
        c.textAlign = 'left';
        c.fillText(String(deg), half + 6 * u, y + 3 * u);
      }
    }
    c.restore();
    c.setLineDash([]);
    const clear = Math.max(0, gr.altitude - g.clearance());
    const vs = s.vel.dot(up);
    const x = cx + 300 * u;
    const y = cy + 24 * u;
    display(c, 34 * u);
    this.text(formatDistance(clear), x, y, C.bone);
    small(c, 11 * u, 500);
    this.text('above ground', x, y - 32 * u, C.dim);
    const fast = clear < 900 && vs < -14 && -vs * 5 > clear && !g.courses.inside;
    this.text(
      `${vs >= 0 ? '+' : '-'}${formatSpeed(Math.abs(vs))}`,
      x,
      y + 18 * u,
      fast ? C.red : C.dim,
    );
    if (fast) {
      display(c, 30 * u, 600, 'expanded');
      if (Math.sin(g.time * 14) > -0.3) this.text('PULL UP', cx, cy - 130 * u, C.red, 'center');
    }
  }

  private damageArcs(cx: number, cy: number): void {
    const { c, u, game: g } = this;
    const inv = g.pipeline.camera.quaternion.clone().invert();
    for (const hit of g.hurt) {
      const age = g.time - hit.at;
      if (age > 1.4) continue;
      const d = hit.dir.clone().applyQuaternion(inv);
      const a = Math.atan2(-d.y, d.x);
      c.strokeStyle = C.red;
      c.globalAlpha = 1 - age / 1.4;
      c.lineWidth = 7 * u;
      c.beginPath();
      c.arc(cx, cy, 190 * u, a - 0.24, a + 0.24);
      c.stroke();
      c.globalAlpha = 1;
    }
  }

  private spool(cx: number, cy: number): void {
    const { u, c, game: g } = this;
    const width = 260 * u;
    display(c, 26 * u, 600, 'expanded');
    this.text(
      g.spoolKind === 'jump' ? 'SPOOLING JUMP' : 'SPOOLING FOLD',
      cx,
      cy + 118 * u,
      C.ice,
      'center',
    );
    this.steps(cx - width / 2, cy + 132 * u, width, 10 * u, g.spool, C.ice);
  }

  private mining(x: number, y: number): void {
    const { c, u, game: g } = this;
    const rig = g.rig;
    const width = 250 * u;
    const left = x - width / 2;
    if (rig.seam) {
      const color = ORE_COLORS[rig.seam.ore];
      c.fillStyle = 'rgba(8,7,10,0.62)';
      c.fillRect(left - 14 * u, y - 24 * u, width + 28 * u, 78 * u);
      display(c, 20 * u);
      this.text(ORE_NAMES[rig.seam.ore], left, y, color);
      small(c, 11 * u, 500);
      this.text(
        `${rig.seam.left} of ${rig.seam.total} units   ${formatDistance(rig.distance)}`,
        left + width,
        y,
        C.bone,
        'right',
      );
      const h = 14 * u;
      c.fillStyle = 'rgba(8,7,10,0.6)';
      c.fillRect(left, y + 8 * u, width, h);
      const inBand = rig.charge >= rig.lo && rig.charge <= rig.hi;
      c.fillStyle = inBand ? C.acid : 'rgba(212,255,58,0.4)';
      c.fillRect(left + rig.lo * width, y + 8 * u, (rig.hi - rig.lo) * width, h);
      c.fillStyle = inBand ? C.bone : rig.charge > rig.hi ? C.red : C.amber;
      c.fillRect(left, y + 8 * u + h * 0.3, rig.charge * width, h * 0.4);
      c.fillStyle = C.bone;
      c.fillRect(left + rig.charge * width - u, y + 5 * u, 2 * u, h + 6 * u);
      small(c, 11 * u, 500);
      const tip = inBand
        ? 'Let go'
        : rig.charge > rig.hi
          ? 'Let go now'
          : `Hold ${this.key('fire')}`;
      this.text(tip, x, y + 40 * u, inBand ? C.acid : C.bone, 'center');
    } else if (rig.flash > 0 && rig.result) {
      display(c, 26 * u, 600, 'expanded');
      const [t, col] =
        rig.result === 'clean'
          ? ['CLEAN CRACK', C.acid]
          : rig.result === 'weak'
            ? ['ROUGH CRACK', C.amber]
            : ['OVERCHARGED', C.red];
      this.text(t, x, y + 20 * u, col!, 'center');
    }
  }

  // ----------------------------------------------------------------- markers

  /** Where a marker's label goes: right of it, or left when the screen ends. */
  private beside(x: number): [number, CanvasTextAlign] {
    return x > this.w - 190 * this.u ? [x - 16 * this.u, 'right'] : [x + 16 * this.u, 'left'];
  }

  private markers(): void {
    const { c, u, game: g } = this;
    if (g.jump) return;
    const from = g.craft.pos;
    const here = g.world.nearest?.body;
    const star = g.system.stars[0]!;
    // Places. The chosen one is always drawn, the rest only when near or large.
    const labels: { x: number; y: number }[] = [];
    const free = (x: number, y: number) =>
      labels.every((l) => Math.abs(l.x - x) > 150 * u || Math.abs(l.y - y) > 26 * u);
    const list = [...g.navs].sort((a, b) =>
      a === g.nav
        ? -1
        : b === g.nav
          ? 1
          : a.at.distanceToSquared(from) - b.at.distanceToSquared(from),
    );
    for (const n of list) {
      const chosen = n === g.nav;
      const d = n.at.distanceTo(from);
      if (!chosen) {
        if (g.fold || g.craft.landed || g.courses.inside) continue;
        if (
          (n.kind === 'settlement' || n.kind === 'course') &&
          (d > 6e5 || this.behindBody(n.at, n.body!.position, n.body!.radius))
        )
          continue;
        if (n.kind === 'station' && d > 4e7) continue;
        if (n.kind === 'field' && d > 5e8) continue;
        if (n.kind === 'body' && (d < n.radius * 3.4 || (n.body!.parent && d > 4e9))) continue;
        if (n.kind === 'star') continue;
        if (here && n.body !== here && this.behindBody(n.at, here.position, here.radius)) continue;
        if (this.behindBody(n.at, star.position, star.radius * 1.15)) continue;
        if (g.combat.hostiles.length) continue;
      }
      if (chosen && n.kind === 'body' && d < n.radius * 1.25) continue;
      const q = this.project(n.at, p);
      const off = chosen
        ? this.edge(q)
        : q.z < 0 || q.x < 0 || q.x > this.w || q.y < 0 || q.y > this.h;
      if (off && !chosen) continue;
      if (!chosen && !free(q.x, q.y)) continue;
      labels.push({ x: q.x, y: q.y });
      const col = chosen ? C.acid : C.dim;
      this.glyph(n.kind, q.x, q.y, chosen ? 9 * u : 5.5 * u, col, off);
      const gap = Math.max(0, d - (n.kind === 'body' ? n.radius : 0));
      if (chosen) {
        display(c, 20 * u);
        const [tx, align] = this.beside(q.x);
        this.text(n.name, tx, q.y + 1 * u, C.bone, align);
        small(c, 11 * u, 500);
        const v0 = g.craft.vel.length();
        const eta = v0 > 30 && !g.fold ? gap / v0 : 0;
        const time =
          eta > 0 && eta < 5400
            ? `   ${eta > 90 ? `${Math.round(eta / 60)} min` : `${Math.round(eta)} s`}`
            : '';
        this.text(formatDistance(gap) + time, tx, q.y + 17 * u, C.dim, align);
      } else {
        small(c, 10.5 * u, 500);
        this.text(n.name, q.x + 11 * u, q.y + 4 * u, C.dim);
      }
    }
    if (g.destination) {
      const s = g.system;
      const a = g.destination.pos;
      const b = s.star.pos;
      const dir = new Vector3(a[0] - b[0], a[1] - b[1], a[2] - b[2])
        .normalize()
        .applyQuaternion(s.skyRotation);
      const q = this.project(g.camera.clone().addScaledVector(dir, 1e9), p);
      const off = this.edge(q);
      this.glyph('star', q.x, q.y, 10 * u, C.ice, off);
      display(c, 20 * u);
      const [tx, align] = this.beside(q.x);
      this.text(g.destination.name, tx, q.y + 1 * u, C.bone, align);
      small(c, 11 * u, 500);
      const ly = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
      this.text(
        `${ly.toFixed(ly < 100 ? 1 : 0)} ly   ${Math.round(g.jumpCost(g.destination) * 100)}% fuel`,
        tx,
        q.y + 17 * u,
        C.dim,
        align,
      );
    }
    // Ships.
    for (const n of g.combat.npcs) {
      const d = n.craft.pos.distanceTo(from);
      const hostile = n.stance === 'hostile';
      if (!hostile && n !== g.lock) {
        // Everyone else gets a small tag, and only while there is nothing better to look at.
        if (d > 4500 || d < 60 || g.craft.landed || g.fold) continue;
        const q = this.project(n.craft.pos, p);
        if (q.z < 0 || !free(q.x, q.y)) continue;
        labels.push({ x: q.x, y: q.y });
        const friend = n.stance === 'friend';
        const top =
          q.y -
          clamp(
            (n.craft.radius / d / g.pipeline.pixelAngle) * (this.h / g.pipeline.height),
            8 * u,
            200 * u,
          );
        c.fillStyle = friend ? C.ice : C.dim;
        c.beginPath();
        c.moveTo(q.x - 4 * u, top - 9 * u);
        c.lineTo(q.x + 4 * u, top - 9 * u);
        c.lineTo(q.x, top - 3 * u);
        c.fill();
        small(c, 10.5 * u, 500);
        const tag = n.role === 'wing' ? n.name : ROLE_NAMES[n.role];
        this.text(tag, q.x, top - 14 * u, friend ? C.ice : C.dim, 'center');
        continue;
      }
      const q = this.project(n.craft.pos, p);
      const off = hostile || n === g.lock ? this.edge(q) : q.z < 0;
      if (off && !hostile && n !== g.lock) continue;
      const col = hostile ? C.pink : C.ice;
      const locked = n === g.lock;
      if (off) {
        this.arrow(q.x, q.y, col);
        continue;
      }
      const size = clamp(
        ((n.craft.radius * 1.3) / d / g.pipeline.pixelAngle) * (this.h / g.pipeline.height),
        12 * u,
        260 * u,
      );
      c.strokeStyle = col;
      c.lineWidth = (locked ? 2 : 1.2) * u;
      const l = size * 0.35;
      c.beginPath();
      for (const [sx, sy] of [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ] as const) {
        c.moveTo(q.x + sx * size, q.y + sy * (size - l));
        c.lineTo(q.x + sx * size, q.y + sy * size);
        c.lineTo(q.x + sx * (size - l), q.y + sy * size);
      }
      c.stroke();
      if (!locked) continue;
      // Clear of the lock ring.
      const side = q.x + size * 1.25 + 20 * u;
      display(c, 17 * u);
      this.text(n.name, side, q.y - size + 12 * u, C.bone);
      small(c, 11 * u, 500);
      const what = n.role === 'raider' ? '' : `${ROLE_NAMES[n.role]}   `;
      this.text(what + formatDistance(d), side, q.y - size + 28 * u, C.dim);
      const bw = 92 * u;
      this.steps(side, q.y - size + 36 * u, bw, 5 * u, n.craft.shield / n.craft.maxShield, C.ice);
      this.steps(side, q.y - size + 44 * u, bw, 5 * u, n.craft.hull / n.craft.maxHull, C.bone);
      if (hostile && d < 3200) {
        const lead = this.project(
          Combat.lead(from, g.craft.vel, n.craft.pos, n.craft.vel),
          new Vector3(),
        );
        if (lead.z > 0) {
          c.strokeStyle = C.acid;
          c.lineWidth = 1.8 * u;
          c.beginPath();
          c.arc(lead.x, lead.y, 9 * u, 0, 7);
          c.stroke();
          c.fillStyle = C.acid;
          c.fillRect(lead.x - 1.5 * u, lead.y - 1.5 * u, 3 * u, 3 * u);
        }
      }
      if (g.lockOn > 0) {
        c.strokeStyle = C.red;
        c.lineWidth = 2 * u;
        c.beginPath();
        c.arc(q.x, q.y, size * 1.25 + 10 * u, -Math.PI / 2, -Math.PI / 2 + g.lockOn * Math.PI * 2);
        c.stroke();
        if (g.lockOn >= 1) {
          small(c, 12 * u, 600);
          this.text(
            `LOCKED  ${this.key('missile')}`,
            q.x,
            q.y + size * 1.25 + 30 * u,
            C.red,
            'center',
          );
        }
      }
    }
    if (g.threat) this.inbound(g.threat.pos);
    this.ores(from);
    for (const b of g.beacons) {
      const q = this.project(b.at, p);
      const col = b.tone === 'go' ? C.acid : b.tone === 'warn' ? C.red : C.dim;
      const off = b.name ? this.edge(q) : q.z < 0;
      if (off) {
        if (b.name) this.arrow(q.x, q.y, col);
        if (!b.name) continue;
      } else {
        c.strokeStyle = col;
        c.lineWidth = (b.tone === 'go' ? 2.4 : 1.4) * u;
        const s = (b.tone === 'go' ? 13 : 8) * u;
        c.beginPath();
        c.moveTo(q.x - s, q.y - s * 0.5);
        c.lineTo(q.x, q.y + s * 0.5);
        c.lineTo(q.x + s, q.y - s * 0.5);
        c.stroke();
      }
      if (!b.name || (b.bare && !off)) continue;
      const [tx, align] = this.beside(q.x);
      display(c, 17 * u);
      this.text(b.name, tx, q.y + 1 * u, C.bone, align);
      small(c, 11 * u, 500);
      this.text(formatDistance(b.at.distanceTo(from)), tx, q.y + 16 * u, C.dim, align);
    }
    for (const item of g.pickups) {
      // Loose ore finds its own way in.
      if (item.kind === 'ore') continue;
      const q = this.project(item.pos, p);
      if (q.z < 0) continue;
      this.glyph('station', q.x, q.y, 5 * u, C.amber, false);
      small(c, 10.5 * u, 500);
      this.text(
        `Salvage ${formatDistance(item.pos.distanceTo(from))}`,
        q.x + 11 * u,
        q.y + 4 * u,
        C.amber,
      );
    }
  }

  /** Rocks the scanner knows, in the colour of what is inside. */
  private ores(from: Vector3): void {
    const { c, u, game: g } = this;
    if (g.combat.hostiles.length || g.fold) return;
    const under = g.rig.seam?.key;
    g.rocks.forEach((rock, i) => {
      if (rock.key === under) return;
      const q = this.project(rock.pos, p);
      if (q.z < 0 || q.x < 0 || q.x > this.w || q.y < 0 || q.y > this.h) return;
      const d = rock.pos.distanceTo(from) - rock.size;
      const col = ORE_COLORS[rock.ore];
      const near = d < 1500;
      c.globalAlpha = near ? 1 : 0.6;
      this.glyph('settlement', q.x, q.y, (near ? 7 : 5) * u, col, false);
      if (i < 5 || rock.ore === 'exotic') {
        small(c, 11 * u, 500);
        this.text(`${ORE_NAMES[rock.ore]}  ${rock.left} units`, q.x + 12 * u, q.y, col);
        this.text(formatDistance(Math.max(0, d)), q.x + 12 * u, q.y + 14 * u, C.dim);
      }
      c.globalAlpha = 1;
    });
  }

  /** The missile coming in: where it is, how far, and what to press. */
  private inbound(at: Vector3): void {
    const { c, u, w, h, game: g } = this;
    const d = at.distanceTo(g.craft.pos);
    const near = d < DECOY_RANGE;
    const q = this.project(at, new Vector3());
    if (this.edge(q)) this.arrow(q.x, q.y, C.red);
    else {
      c.strokeStyle = C.red;
      c.lineWidth = 2 * u;
      c.beginPath();
      for (let i = 0; i < 3; i++) {
        const a = -Math.PI / 2 + (i * Math.PI * 2) / 3 + g.time * 3;
        c.moveTo(q.x + Math.cos(a) * 10 * u, q.y + Math.sin(a) * 10 * u);
        c.lineTo(q.x + Math.cos(a) * 19 * u, q.y + Math.sin(a) * 19 * u);
      }
      c.stroke();
    }
    // Steady once a decoy would work, blinking until then.
    if (!near && g.time % 0.5 > 0.32) return;
    display(c, 26 * u);
    this.text(`Missile ${formatDistance(d)}`, w / 2, h * 0.3, C.red, 'center');
    small(c, 12 * u, 600);
    const ask = g.decoys < 1 ? 'Decoys reloading: break away' : `Decoys  ${this.key('decoy')}`;
    this.text(near ? ask : 'Let it close in', w / 2, h * 0.3 + 20 * u, C.bone, 'center');
  }

  private behindBody(at: Vector3, centre: Vector3, radius: number): boolean {
    const from = this.game.camera;
    const dir = at.clone().sub(from);
    const d = dir.length();
    dir.divideScalar(d);
    const rel = centre.clone().sub(from);
    const along = rel.dot(dir);
    if (along < 0 || along > d) return false;
    return rel.lengthSq() - along * along < (radius * 0.995) ** 2;
  }

  private glyph(kind: string, x: number, y: number, r: number, color: string, off: boolean): void {
    const c = this.c;
    if (off) return this.arrow(x, y, color);
    c.strokeStyle = 'rgba(6,5,8,0.5)';
    c.lineWidth = 4 * this.u;
    const path = () => {
      c.beginPath();
      if (kind === 'body') c.arc(x, y, r, 0, 7);
      else if (kind === 'station') c.rect(x - r * 0.8, y - r * 0.8, r * 1.6, r * 1.6);
      else if (kind === 'settlement') {
        c.moveTo(x, y - r);
        c.lineTo(x + r, y + r * 0.8);
        c.lineTo(x - r, y + r * 0.8);
        c.closePath();
      } else if (kind === 'field')
        for (const [dx, dy, s] of [
          [-0.5, 0.3, 0.5],
          [0.6, -0.1, 0.42],
          [-0.1, -0.7, 0.34],
        ] as const) {
          c.moveTo(x + dx * r + s * r, y + dy * r);
          c.arc(x + dx * r, y + dy * r, s * r, 0, 7);
        }
      else {
        c.moveTo(x, y - r);
        c.lineTo(x + r, y);
        c.lineTo(x, y + r);
        c.lineTo(x - r, y);
        c.closePath();
      }
    };
    path();
    c.stroke();
    c.strokeStyle = color;
    c.lineWidth = 1.8 * this.u;
    path();
    c.stroke();
  }

  private arrow(x: number, y: number, color: string): void {
    const { c, u } = this;
    const a = Math.atan2(y - this.h / 2, x - this.w / 2);
    c.save();
    c.translate(x, y);
    c.rotate(a);
    c.fillStyle = color;
    c.beginPath();
    c.moveTo(12 * u, 0);
    c.lineTo(-6 * u, -8 * u);
    c.lineTo(-2 * u, 0);
    c.lineTo(-6 * u, 8 * u);
    c.closePath();
    c.fill();
    c.restore();
  }

  // ----------------------------------------------------------------- on foot

  private foot(): void {
    const g = this.game;
    const { c, u, w, h } = this;
    const cx = w / 2;
    const cy = h / 2;
    c.fillStyle = C.bone;
    c.beginPath();
    c.arc(cx, cy, 2.2 * u, 0, 7);
    c.fill();
    if (g.walker.inside) return;
    // The ship, and ore within walking distance.
    const eye = g.walker.feet;
    const ship = this.project(g.craft.pos, p);
    const d = g.craft.pos.distanceTo(eye);
    if (d > 25) {
      const off = this.edge(ship);
      this.glyph('star', ship.x, ship.y, 8 * u, C.acid, off);
      small(c, 11 * u, 500);
      this.text(`${g.spec.name}  ${formatDistance(d)}`, ship.x + 14 * u, ship.y + 4 * u, C.bone);
    }
    for (const dep of g.scatter.deposits) {
      const dd = dep.pos.distanceTo(eye);
      if (dep.left <= 0 || dd > 160 || dd < 5) continue;
      const q = this.project(dep.pos, new Vector3());
      if (q.z < 0) continue;
      c.globalAlpha = clamp(1.3 - dd / 160, 0.25, 1);
      this.glyph('settlement', q.x, q.y - 14 * u, 5 * u, ORE_COLORS[dep.ore], false);
      small(c, 10.5 * u, 500);
      this.text(
        `${ORE_NAMES[dep.ore]}  ${Math.round(dd)} m`,
        q.x + 10 * u,
        q.y - 10 * u,
        ORE_COLORS[dep.ore],
      );
      c.globalAlpha = 1;
    }
    const port = g.places.settlementNear(eye, 400);
    const terminals = port
      ? [port.terminal]
      : g.places.hangarAt(eye)
        ? g.places.hangarTerminals(g.places.hangarAt(eye)!)
        : [];
    for (const t of terminals) {
      const dd = t.distanceTo(eye);
      if (dd < 3 || dd > 130) continue;
      const q = this.project(
        t.clone().addScaledVector(g.places.ground(eye)?.up ?? new Vector3(0, 1, 0), 1.8),
        new Vector3(),
      );
      if (q.z < 0) continue;
      this.glyph('station', q.x, q.y, 6 * u, C.ice, false);
      small(c, 10.5 * u, 500);
      this.text(`Terminal  ${Math.round(dd)} m`, q.x + 12 * u, q.y + 4 * u, C.ice);
    }
    if (g.rig.seam || g.rig.flash > 0) this.mining(cx, cy + 56 * u);
    // Suit.
    const base = h - 40 * u;
    const x = 44 * u;
    small(c, 11 * u, 500);
    this.text('Jetpack', x, base - 5 * u, C.dim);
    this.steps(x, base, 200 * u, 11 * u, g.walker.fuel, C.ice);
    const body = g.places.ground(eye)?.body;
    if (body) {
      display(c, 30 * u);
      this.text(body.name, x, base - 40 * u, C.bone);
      small(c, 11 * u, 500);
      const air = body.atmosphere
        ? `${body.atmosphere.pressure.toFixed(body.atmosphere.pressure < 0.1 ? 3 : 1)} atm`
        : 'no air';
      this.text(
        `${(body.gravity / 9.81).toFixed(2)} g   ${Math.round(body.temperature - 273)} C   ${air}`,
        x,
        base - 24 * u,
        C.dim,
      );
    }
  }

  // ------------------------------------------------------------------ shared

  private notices(): void {
    const { c, u, w, game: g } = this;
    let y = 64 * u;
    for (const n of [...g.notices].reverse()) {
      const age = g.time - n.at;
      if (age > n.life) continue;
      const a = Math.min(1, age * 8, (n.life - age) * 2);
      const col =
        n.tone === 'good'
          ? C.acid
          : n.tone === 'warn'
            ? C.amber
            : n.tone === 'bad'
              ? C.red
              : C.bone;
      c.globalAlpha = a;
      small(c, 13 * u, 500);
      const tw = c.measureText(n.text).width;
      const x = w - 44 * u;
      c.fillStyle = 'rgba(11,10,13,0.72)';
      c.fillRect(x - tw - 26 * u, y - 18 * u, tw + 26 * u, 28 * u);
      c.fillStyle = col;
      c.fillRect(x - 5 * u, y - 18 * u, 5 * u, 28 * u);
      c.textAlign = 'right';
      c.fillStyle = C.bone;
      c.fillText(n.text, x - 15 * u, y + 1 * u);
      c.globalAlpha = 1;
      y += 34 * u;
    }
    small(c, 12 * u, 500);
    this.text(`${formatCredits(g.profile.credits)} cr`, w - 44 * u, 34 * u, C.dim, 'right');
  }

  /** Top centre: the clock of whatever is being timed, or a signal waiting for an answer. */
  private banner(): void {
    const { c, u, w, game: g } = this;
    const { task } = g;
    const x = w / 2;
    if (task?.clock) {
      display(c, 46 * u);
      this.text(task.clock, x, 58 * u, C.bone, 'center');
    }
    if (task?.tally) {
      small(c, (task.clock ? 13.5 : 16) * u, 600);
      this.text(task.tally, x, (task.clock ? 80 : 40) * u, C.bone, 'center');
    }
    const { offer } = g.signals;
    if (!offer || g.mode !== 'seat') return;
    const left = clamp((offer.until - g.time) / offer.life, 0, 1);
    const age = offer.life - (offer.until - g.time);
    const wide = 400 * u;
    const y = 26 * u;
    c.globalAlpha = Math.min(1, age * 5, (offer.until - g.time) * 2);
    c.fillStyle = 'rgba(11,10,13,0.76)';
    c.fillRect(x - wide / 2, y, wide, 88 * u);
    // Three blips, like something calling.
    for (let i = 0; i < 3; i++) {
      c.fillStyle = Math.floor(g.time * 4) % 4 === i ? C.acid : C.faint;
      c.fillRect(x - wide / 2 + (16 + i * 9) * u, y + 18 * u, 5 * u, 12 * u);
    }
    display(c, 22 * u);
    c.textAlign = 'left';
    c.fillStyle = C.acid;
    c.fillText(offer.title, x - wide / 2 + 50 * u, y + 31 * u);
    small(c, 11.5 * u, 500);
    c.fillStyle = C.bone;
    c.fillText(offer.text, x - wide / 2 + 16 * u, y + 53 * u);
    const key = this.key('respond');
    small(c, 12 * u, 600);
    const kw = c.measureText(key).width + 12 * u;
    c.fillStyle = C.acid;
    c.fillRect(x - wide / 2 + 16 * u, y + 62 * u, kw, 18 * u);
    c.fillStyle = C.ink;
    c.fillText(key, x - wide / 2 + 22 * u, y + 75.5 * u);
    c.fillStyle = C.dim;
    c.fillText('Fold straight there', x - wide / 2 + 26 * u + kw, y + 75.5 * u);
    c.fillStyle = C.acid;
    c.fillRect(x - wide / 2, y + 86 * u, wide * left, 2 * u);
    c.globalAlpha = 1;
  }

  /** Something to decide: the question, the answers with their keys, and the time left. */
  private choice(q: Choice): void {
    const { c, u, w, game: g } = this;
    const wide = 560 * u;
    const x = w / 2 - wide / 2;
    const y = 26 * u;
    const pad = 18 * u;
    small(c, 13 * u, 500);
    const rows = this.lines(q.text, wide - pad * 2);
    const top = 40 * u + rows.length * 18 * u;
    const row = 40 * u;
    const high = top + q.options.length * row + 14 * u;
    const left = clamp((q.until - g.time) / q.life, 0, 1);
    c.globalAlpha = clamp((q.life - (q.until - g.time)) * 6, 0, 1);
    c.fillStyle = 'rgba(11,10,13,0.86)';
    c.fillRect(x, y, wide, high);
    c.fillStyle = C.amber;
    c.fillRect(x, y, 5 * u, high);
    display(c, 24 * u);
    c.textAlign = 'left';
    c.fillText(q.title, x + pad, y + 30 * u);
    small(c, 13 * u, 500);
    c.fillStyle = C.bone;
    rows.forEach((s, i) => c.fillText(s, x + pad, y + (51 + i * 18) * u));
    const keys = ['answer1', 'answer2', 'answer3'] as const;
    small(c, 13 * u, 600);
    const chip = Math.max(...q.options.map((_, i) => c.measureText(this.key(keys[i]!)).width));
    q.options.forEach((o, i) => {
      const oy = y + top + 8 * u + i * row;
      const chosen = q.picked === i;
      c.globalAlpha = o.off ? 0.4 : 1;
      c.fillStyle = chosen ? C.acid : 'rgba(233,228,212,0.07)';
      c.fillRect(x + pad, oy, wide - pad * 2, row - 5 * u);
      small(c, 13 * u, 600);
      c.fillStyle = chosen ? C.ink : C.acid;
      c.fillRect(x + pad, oy, chip + 18 * u, row - 5 * u);
      c.fillStyle = chosen ? C.acid : C.ink;
      c.textAlign = 'center';
      c.fillText(this.key(keys[i]!), x + pad + chip / 2 + 9 * u, oy + 22.5 * u);
      c.textAlign = 'left';
      c.fillStyle = chosen ? C.ink : C.bone;
      c.fillText(o.label, x + pad + chip + 30 * u, oy + 22.5 * u);
      small(c, 12 * u, 500);
      c.textAlign = 'right';
      c.fillStyle = chosen ? C.ink : C.dim;
      c.fillText(o.note, x + wide - pad - 10 * u, oy + 22.5 * u);
      c.textAlign = 'left';
    });
    c.globalAlpha = 1;
    c.fillStyle = left < 0.3 ? C.red : C.amber;
    c.fillRect(x, y + high - 3 * u, wide * left, 3 * u);
  }

  /** What was just said on the radio. */
  private caption(): void {
    const { c, u, w, h, game: g } = this;
    const { caption } = g.comms;
    if (!caption) return;
    const age = g.time - caption.at;
    c.globalAlpha = clamp(Math.min(age * 8, (caption.life - age) * 3), 0, 1);
    small(c, 14 * u, 600);
    const gap = 12 * u;
    const a = c.measureText(caption.who).width;
    small(c, 14 * u, 500);
    const b = c.measureText(caption.text).width;
    const x = w / 2 - (a + gap + b) / 2;
    const y = h - 168 * u;
    c.fillStyle = 'rgba(11,10,13,0.66)';
    c.fillRect(x - 12 * u, y - 19 * u, a + gap + b + 24 * u, 28 * u);
    c.textAlign = 'left';
    small(c, 14 * u, 600);
    c.fillStyle = caption.tone === 'foe' ? C.pink : caption.tone === 'friend' ? C.ice : C.amber;
    c.fillText(caption.who, x, y);
    small(c, 14 * u, 500);
    c.fillStyle = C.bone;
    c.fillText(caption.text, x + a + gap, y);
    c.globalAlpha = 1;
  }

  private objective(): void {
    const { c, u, game: g } = this;
    const step = g.task ?? g.tutorial;
    const x = 44 * u;
    let y = 40 * u;
    if (step) {
      display(c, 24 * u);
      this.text(step.title, x, y, C.acid);
      const text = step.text.replace(/\{(\w+)\}/g, (_, a: string) => `[${this.key(a as Action)}]`);
      small(c, 12.5 * u, 500);
      y = this.wrap(text, x, y + 22 * u, 400 * u, 19 * u) + 12 * u;
    }
    // The one being played out already has the space above.
    const waiting = g.profile.missions.filter((m) => m.id !== g.jobs.active?.id);
    for (const m of waiting.slice(0, 3)) {
      small(c, 11.5 * u, 500);
      const count = m.kind === 'bounty' ? `  ${m.done}/${m.kills}` : '';
      this.text(m.title + count, x, y, m.system === g.system.star.id ? C.bone : C.dim);
      y += 19 * u;
    }
  }

  private wrap(text: string, x: number, y: number, width: number, line: number): number {
    for (const row of this.lines(text, width)) {
      this.text(row, x, y, C.bone);
      y += line;
    }
    return y;
  }

  /** Breaks text into rows that fit, in the font that is set. */
  private lines(text: string, width: number): string[] {
    const out: string[] = [];
    let row = '';
    for (const word of text.split(' ')) {
      const next = row ? `${row} ${word}` : word;
      if (this.c.measureText(next).width > width && row) {
        out.push(row);
        row = word;
      } else row = next;
    }
    out.push(row);
    return out;
  }

  private prompt(): void {
    const { c, u, w, h, game: g } = this;
    if (!g.prompt || ui.get().panel) return;
    const label = this.key(g.prompt.key);
    small(c, 13 * u, 500);
    const tw = c.measureText(g.prompt.text).width;
    const y = h * 0.63;
    const x = w / 2 - (tw + 40 * u) / 2;
    c.fillStyle = 'rgba(11,10,13,0.72)';
    c.fillRect(x - 10 * u, y - 19 * u, tw + 60 * u, 32 * u);
    c.fillStyle = C.acid;
    c.fillRect(x - 5 * u, y - 14 * u, 26 * u, 22 * u);
    c.fillStyle = C.ink;
    c.textAlign = 'center';
    c.fillText(label, x + 8 * u, y + 2 * u);
    c.textAlign = 'left';
    c.fillStyle = C.bone;
    c.fillText(g.prompt.text, x + 34 * u, y + 2 * u);
  }

  private clickHint(): void {
    const { c, u, w, h } = this;
    small(c, 13 * u, 500);
    // Above the sight, clear of the ship in the chase view.
    const words = 'Click to take control';
    const wide = c.measureText(words).width + 28 * u;
    c.fillStyle = 'rgba(11,10,13,0.72)';
    c.fillRect(w / 2 - wide / 2, h * 0.36 - 20 * u, wide, 32 * u);
    this.text(words, w / 2, h * 0.36, C.bone, 'center');
  }
}

export const facing = (q: Quaternion) => new Vector3(0, 0, -1).applyQuaternion(q);
