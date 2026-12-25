import { useEffect, useRef, useState } from 'react';
import type { Game } from '../game/game.ts';

export interface TrackItem {
  label: string;
  note?: string;
  /** Sixteen steps, `x` for a hit. Taken from the soundtrack's own patterns. */
  steps: string;
  disabled?: boolean;
  run: () => void;
}

/**
 * The menu is a drum machine. Every entry is a track, the playhead runs with
 * the music, and cells can be switched on and off.
 */
export function Sequencer({ game, items }: { game: Game; items: TrackItem[] }) {
  const root = useRef<HTMLDivElement>(null);
  const [grid, setGrid] = useState(() => items.map((i) => [...i.steps].map((s) => s === 'x')));
  const live = useRef(grid);
  useEffect(() => {
    live.current = grid;
  }, [grid]);

  useEffect(() => {
    let frame = 0;
    let last = -1;
    const tick = () => {
      frame = requestAnimationFrame(tick);
      const step = Math.floor(game.audio.beat);
      if (step === last || !root.current) return;
      last = step;
      root.current.querySelectorAll<HTMLElement>('.track').forEach((row, r) => {
        const cells = row.querySelectorAll<HTMLElement>('.step');
        cells.forEach((cell, i) => cell.classList.toggle('now', i === step));
        const hit = live.current[r]?.[step] ?? false;
        row.classList.toggle('hit', hit);
      });
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [game]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      const buttons = [
        ...(root.current?.querySelectorAll<HTMLButtonElement>('.label:not(:disabled)') ?? []),
      ];
      const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
      const next = e.key === 'ArrowDown' ? i + 1 : i < 0 ? buttons.length - 1 : i - 1;
      buttons[(next + buttons.length) % buttons.length]?.focus();
      e.preventDefault();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);

  return (
    <div className="sequencer" ref={root}>
      {items.map((item, r) => (
        <div className="track" key={item.label} style={{ '--row': r } as React.CSSProperties}>
          <button type="button" className="label" disabled={item.disabled} onClick={item.run}>
            <b>{item.label}</b>
            {item.note ? <small>{item.note}</small> : null}
          </button>
          <div className="lane" aria-hidden>
            {Array.from({ length: 16 }, (_, i) => (
              <i
                key={i}
                className={`step ${grid[r]?.[i] ? 'on' : ''}`}
                onPointerDown={() =>
                  setGrid((g) =>
                    g.map((row, k) => (k === r ? row.map((v, s) => (s === i ? !v : v)) : row)),
                  )
                }
              />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
