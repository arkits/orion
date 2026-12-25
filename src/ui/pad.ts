import { useEffect } from 'react';
import type { Game } from '../game/game.ts';
import { ui } from './store.ts';

const TARGETS = 'button:not(:disabled), input, a[href], [role="slider"]';
type Way = 'left' | 'right' | 'up' | 'down';
const KEYS: Record<Way, string> = {
  left: 'ArrowLeft',
  right: 'ArrowRight',
  up: 'ArrowUp',
  down: 'ArrowDown',
};

const visible = (e: Element) => {
  const r = e.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden';
};

/** The front-most screen: a panel when one is open, a menu otherwise. */
const root = (): Element | null => {
  const all = document.querySelectorAll('.shell, .map, main, .fault');
  return all[all.length - 1] ?? null;
};

/** Moves focus to the nearest control in a direction. */
function move(way: Way): void {
  const from = document.activeElement;
  const place = root();
  if (!place) return;
  const list = [...place.querySelectorAll<HTMLElement>(TARGETS)].filter(visible);
  if (!from || !place.contains(from)) {
    const first = list.find((e) => !e.classList.contains('close')) ?? list[0];
    return first?.focus({ focusVisible: true } as FocusOptions);
  }
  if (from.getAttribute('role') === 'slider' && (way === 'left' || way === 'right')) {
    from.dispatchEvent(new KeyboardEvent('keydown', { key: KEYS[way], bubbles: true }));
    return;
  }
  const a = from.getBoundingClientRect();
  const along = way === 'left' || way === 'right' ? 'x' : 'y';
  const sign = way === 'left' || way === 'up' ? -1 : 1;
  let best: HTMLElement | null = null;
  let score = Infinity;
  for (const e of list) {
    if (e === from) continue;
    const b = e.getBoundingClientRect();
    // Gap between the facing edges, and how far out of line the two are.
    const gapX = Math.max(b.left - a.right, a.left - b.right, 0);
    const gapY = Math.max(b.top - a.bottom, a.top - b.bottom, 0);
    const dx = b.left + b.width / 2 - (a.left + a.width / 2);
    const dy = b.top + b.height / 2 - (a.top + a.height / 2);
    if ((along === 'x' ? dx : dy) * sign <= 4) continue;
    if (along === 'x' ? gapX === 0 : gapY === 0) continue;
    const s =
      along === 'x'
        ? gapX + gapY * 4 + Math.abs(dy) * 0.2
        : gapY + gapX * 3 + Math.abs(b.left - a.left) * 0.2;
    if (s < score) {
      score = s;
      best = e;
    }
  }
  best?.focus({ focusVisible: true } as FocusOptions);
  best?.scrollIntoView({ block: 'nearest' });
}

/** Lets a gamepad drive every menu: move, press, go back, scroll. */
export function usePadMenus(game: Game | null): void {
  useEffect(() => {
    if (!game) return;
    let frame = 0;
    const held = new Set<number>();
    let way: Way | null = null;
    let repeat = 0;
    let last = performance.now();
    let place: string | null = null;
    const step = (now: number) => {
      frame = requestAnimationFrame(step);
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const pad = navigator.getGamepads?.().find((p) => p?.connected && p.mapping === 'standard');
      if (!pad) return;
      const s = ui.get();
      const active = s.panel !== null || s.screen === 'menu' || s.screen === 'dead';
      const hit = (i: number) => {
        const down = !!pad.buttons[i]?.pressed;
        const fresh = down && !held.has(i);
        if (down) held.add(i);
        else held.delete(i);
        return fresh;
      };
      const [a, b, view, menu] = [hit(0), hit(1), hit(8), hit(9)];
      if (!active) {
        way = place = null;
        return;
      }
      // A new screen starts with something focused, once the pad is in use.
      const here = `${s.screen}/${s.panel}`;
      if (here !== place) {
        place = here;
        if (game.input.onPad && !root()?.contains(document.activeElement)) move('down');
      }
      const x = pad.axes[0] ?? 0;
      const y = pad.axes[1] ?? 0;
      const push = (i: number) => !!pad.buttons[i]?.pressed;
      const next: Way | null =
        push(12) || (y < -0.6 && Math.abs(y) > Math.abs(x))
          ? 'up'
          : push(13) || (y > 0.6 && Math.abs(y) > Math.abs(x))
            ? 'down'
            : push(14) || x < -0.6
              ? 'left'
              : push(15) || x > 0.6
                ? 'right'
                : null;
      if (next !== way) {
        way = next;
        repeat = 0.38;
        if (way) move(way);
      } else if (way && (repeat -= dt) < 0) {
        repeat = 0.11;
        move(way);
      }
      const rx = Math.abs(pad.axes[2] ?? 0) > 0.15 ? pad.axes[2]! : 0;
      const ry = Math.abs(pad.axes[3] ?? 0) > 0.15 ? pad.axes[3]! : 0;
      if (s.panel === 'map') {
        if (rx || ry) game.map?.drag(rx * dt * 700, ry * dt * 500, false);
        const zoom = (pad.buttons[6]?.value ?? 0) - (pad.buttons[7]?.value ?? 0);
        if (zoom) game.map?.wheel(zoom * dt * 700);
      } else if (ry) {
        const scroller = [...(root()?.querySelectorAll('*') ?? [])].find(
          (e) => e.scrollHeight > e.clientHeight + 4 && getComputedStyle(e).overflowY !== 'visible',
        );
        scroller?.scrollBy(0, ry * dt * 1100);
      }
      if (a) {
        const at = document.activeElement;
        if (at instanceof HTMLInputElement) at.form?.requestSubmit();
        else if (at instanceof HTMLElement && root()?.contains(at)) at.click();
        else move('down');
      }
      if (b || (s.panel === 'pause' && menu) || (s.panel === 'map' && view)) {
        const back = root()?.querySelector<HTMLElement>('[data-back]');
        if (s.panel)
          window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', key: 'Escape' }));
        else back?.click();
      }
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [game]);
}
