import { CanvasTexture, SRGBColorSpace, Vector3 } from 'three';
import { formatDistance, lerp, saturate } from '../core/math.ts';
import { COMMODITIES, COMMODITY_IDS } from '../game/data.ts';
import type { Game } from '../game/game.ts';
import { cargoSpace, cargoUsed, freightUsed } from '../game/save.ts';
import { C, display, mono } from './theme.ts';

const W = 512;
const H = 320;
const NAMES = ['SCREEN_LEFT', 'SCREEN_CENTER', 'SCREEN_RIGHT'] as const;

/** Live instruments on the cockpit displays. One is redrawn at a time. */
export class Screens {
  private readonly panels = NAMES.map((name) => {
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    texture.anisotropy = 4;
    return { name, c: canvas.getContext('2d')!, texture };
  });
  private turn = 0;
  private wait = 0;

  draw(game: Game, dt: number): void {
    // Head up, the HUD sits over the displays, so they drop to a glow until looked at.
    const gain = lerp(0.14, 1.5, game.glance) / Math.max(0.24, game.pipeline.look.exposureMax);
    for (const p of this.panels) game.craft.model.setScreen(p.name, p.texture, gain);
    this.wait -= dt;
    if (this.wait > 0 || game.chase) return;
    this.wait = 0.045;
    const p = this.panels[this.turn]!;
    const { c } = p;
    c.fillStyle = '#07060a';
    c.fillRect(0, 0, W, H);
    if (this.turn === 0) this.ship(c, game);
    else if (this.turn === 1) this.radar(c, game);
    else this.systems(c, game);
    p.texture.needsUpdate = true;
    this.turn = (this.turn + 1) % 3;
  }

  private bar(
    c: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    v: number,
    col: string,
  ): void {
    for (let i = 0; i < 16; i++) {
      c.fillStyle = i < Math.round(v * 16) ? col : 'rgba(233,228,212,0.12)';
      c.fillRect(x + (i * w) / 16, y, w / 16 - 3, h);
    }
  }

  private ship(c: CanvasRenderingContext2D, g: Game): void {
    const s = g.craft;
    const accent = g.spec.color;
    c.fillStyle = accent;
    display(c, 46, 800, 'ultra-condensed');
    c.fillText(g.spec.name, 24, 52);
    const row = (y: number, name: string, v: number, col: string) => {
      mono(c, 20, 500);
      c.fillStyle = C.bone;
      c.fillText(name, 24, y);
      this.bar(c, 150, y - 18, 338, 22, v, col);
    };
    row(110, 'Shield', s.shield / s.maxShield, C.ice);
    row(152, 'Hull', s.hull / s.maxHull, s.hull / s.maxHull < 0.3 ? C.red : C.bone);
    row(194, 'Boost', s.boostCharge, accent);
    row(236, 'Heat', s.heat, s.overheated ? C.red : C.amber);
    mono(c, 20, 500);
    const flags: [string, boolean][] = [
      ['Gear', s.model.gearDown],
      ['Lights', g.lights],
      ['Cruise', g.controls.cruise],
      ['Drift', g.controls.decoupled],
    ];
    flags.forEach(([name, on], i) => {
      c.fillStyle = on ? accent : 'rgba(233,228,212,0.14)';
      c.fillRect(24 + i * 118, 272, 108, 30);
      c.fillStyle = on ? C.ink : C.dim;
      c.fillText(name, 34 + i * 118, 294);
    });
  }

  /** Everything nearby, seen from above, range on a log scale. */
  private radar(c: CanvasRenderingContext2D, g: Game): void {
    const s = g.craft;
    const cx = W / 2;
    const cy = H / 2 + 26;
    const inv = s.rot.clone().invert();
    c.strokeStyle = 'rgba(233,228,212,0.22)';
    c.lineWidth = 2;
    for (const r of [0.34, 0.67, 1]) {
      c.beginPath();
      c.ellipse(cx, cy, 236 * r, 118 * r, 0, 0, 7);
      c.stroke();
    }
    c.beginPath();
    c.moveTo(cx, cy);
    c.lineTo(cx - 118, cy - 102);
    c.moveTo(cx, cy);
    c.lineTo(cx + 118, cy - 102);
    c.stroke();
    const v = new Vector3();
    const plot = (at: Vector3, col: string, size: number, name?: string) => {
      v.copy(at).sub(s.pos).applyQuaternion(inv);
      const d = v.length();
      const r = saturate(Math.log10(Math.max(d, 100) / 100) / (g.combat.hostiles.length ? 2.1 : 5));
      if (r >= 1) return;
      const flat = Math.hypot(v.x, v.z) || 1;
      const x = cx + (v.x / flat) * r * 236 * (flat / d);
      const y = cy + (v.z / flat) * r * 118 * (flat / d);
      const lift = (v.y / d) * r * 90;
      c.strokeStyle = col;
      c.globalAlpha = 0.6;
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(x, y - lift);
      c.stroke();
      c.globalAlpha = 1;
      c.fillStyle = col;
      c.fillRect(x - size, y - lift - size, size * 2, size * 2);
      if (name) {
        mono(c, 16, 500);
        c.fillText(name, x + size + 5, y - lift + 5);
      }
    };
    for (const n of g.navs)
      if (n.kind !== 'star')
        plot(
          n.at,
          n === g.nav ? C.acid : C.dim,
          n === g.nav ? 6 : 4,
          n === g.nav ? n.name : undefined,
        );
    for (const n of g.combat.npcs) plot(n.craft.pos, n.stance === 'hostile' ? C.pink : C.ice, 6);
    c.fillStyle = C.acid;
    c.beginPath();
    c.moveTo(cx, cy - 10);
    c.lineTo(cx + 8, cy + 8);
    c.lineTo(cx - 8, cy + 8);
    c.fill();
    display(c, 30, 800, 'ultra-condensed');
    c.fillStyle = C.bone;
    c.fillText(g.system.star.name, 20, 36);
    const near = g.world.nearest;
    if (near) {
      mono(c, 17, 500);
      c.fillStyle = C.dim;
      c.textAlign = 'right';
      c.fillText(`${near.body.name}  ${formatDistance(Math.max(0, near.altitude))}`, W - 20, 34);
      c.textAlign = 'left';
    }
  }

  private systems(c: CanvasRenderingContext2D, g: Game): void {
    const s = g.ship;
    const used = cargoUsed(s) + freightUsed(g.profile);
    display(c, 34, 800, 'ultra-condensed');
    c.fillStyle = C.bone;
    c.fillText('Hold', 24, 44);
    mono(c, 20, 500);
    c.textAlign = 'right';
    c.fillText(`${used} of ${cargoSpace(s)}`, W - 24, 42);
    c.textAlign = 'left';
    this.bar(c, 24, 58, W - 48, 16, used / Math.max(1, cargoSpace(s)), C.amber);
    const held = COMMODITY_IDS.filter((id) => (s.cargo[id] ?? 0) > 0).slice(0, 5);
    held.forEach((id, i) => {
      c.fillStyle = C.dim;
      c.fillText(COMMODITIES[id].name, 24, 108 + i * 28);
      c.fillStyle = C.bone;
      c.textAlign = 'right';
      c.fillText(String(s.cargo[id]), W - 24, 108 + i * 28);
      c.textAlign = 'left';
    });
    if (!held.length) {
      c.fillStyle = C.dim;
      c.fillText('Empty', 24, 108);
    }
    c.fillStyle = C.bone;
    c.fillText('Fuel', 24, 288);
    this.bar(c, 110, 270, W - 134, 22, s.fuel, C.amber);
  }
}
