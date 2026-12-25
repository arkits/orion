import { useEffect, useRef, type ReactNode } from 'react';
import type { Game } from '../game/game.ts';
import { ui, useUi } from './store.ts';

/** Three tilted dots: Orion's belt. */
export function Belt({ className }: { className?: string }) {
  return (
    <svg className={`belt ${className ?? ''}`} viewBox="0 0 60 34" aria-hidden>
      <circle cx="7" cy="27" r="6" />
      <circle cx="29" cy="18.5" r="7" />
      <circle cx="52" cy="8" r="6" />
    </svg>
  );
}

/** Sixteen cells you can drag across: the slider of this interface. */
export function StepSlider({
  label,
  value,
  min,
  max,
  format,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  format?: (v: number) => string;
  onChange: (v: number) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const t = (value - min) / (max - min);
  const at = (x: number) => {
    const r = ref.current!.getBoundingClientRect();
    const k = Math.round(Math.min(1, Math.max(0, (x - r.left) / r.width)) * 16) / 16;
    onChange(Number((min + k * (max - min)).toFixed(3)));
  };
  const nudge = (d: number) =>
    onChange(Number(Math.min(max, Math.max(min, value + (d * (max - min)) / 16)).toFixed(3)));
  return (
    <div className="slider">
      <div
        ref={ref}
        className="cells"
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          at(e.clientX);
        }}
        onPointerMove={(e) => e.buttons === 1 && at(e.clientX)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft') nudge(-1);
          else if (e.key === 'ArrowRight') nudge(1);
          else return;
          e.stopPropagation();
        }}
      >
        {Array.from({ length: 16 }, (_, i) => (
          <i key={i} className={i < Math.round(t * 16) ? 'on' : ''} />
        ))}
      </div>
      <output>{format ? format(value) : value}</output>
    </div>
  );
}

export function Choice<T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="choice" role="radiogroup" aria-label={label}>
      {options.map(([v, name]) => (
        <button
          key={String(v)}
          type="button"
          role="radio"
          aria-checked={v === value}
          className={v === value ? 'on' : ''}
          onClick={() => onChange(v)}
        >
          {name}
        </button>
      ))}
    </div>
  );
}

export function Toggle({
  label,
  value,
  onChange,
}: {
  label: string;
  value: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <Choice
      label={label}
      value={value ? 'on' : 'off'}
      options={[
        ['off', 'Off'],
        ['on', 'On'],
      ]}
      onChange={(v) => onChange(v === 'on')}
    />
  );
}

/** Window shell shared by every full panel. */
export function Shell({
  title,
  aside,
  children,
  onClose,
  className,
}: {
  title: string;
  aside?: ReactNode;
  children: ReactNode;
  onClose: () => void;
  className?: string;
}) {
  return (
    <section className={`shell ${className ?? ''}`} aria-label={title}>
      <header>
        <Belt />
        <h2>{title}</h2>
        <div className="aside">{aside}</div>
        <button type="button" className="close" onClick={onClose}>
          Close <kbd>Esc</kbd>
        </button>
      </header>
      <div className="body">{children}</div>
    </section>
  );
}

/** Sound on hover and press for any button inside. */
export function useClicks(game: Game | null) {
  useEffect(() => {
    if (!game) return;
    let last: Element | null = null;
    const over = (e: Event) => {
      const b = (e.target as Element).closest?.('button, .cells');
      if (b && b !== last) game.audio.play('hover', 0.5);
      last = b;
    };
    const down = (e: Event) => {
      if ((e.target as Element).closest?.('button, .cells')) game.audio.play('click', 0.6);
    };
    document.addEventListener('pointerover', over);
    document.addEventListener('click', down);
    return () => {
      document.removeEventListener('pointerover', over);
      document.removeEventListener('click', down);
    };
  }, [game]);
}

/** Re-renders the caller whenever the game says its data changed. */
export const useRevision = () => useUi((s) => s.revision);
export const usePanel = () => useUi((s) => s.panel);
export { ui };
