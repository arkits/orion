/** Colours shared by the canvas HUD, cockpit screens and star map. */
export const C = {
  ink: '#0b0a0d',
  bone: '#e9e4d4',
  dim: 'rgba(233,228,212,0.55)',
  faint: 'rgba(233,228,212,0.2)',
  acid: '#d4ff3a',
  red: '#ff3b22',
  amber: '#ffb000',
  ice: '#7fe0e0',
  pink: '#ff2e88',
} as const;

const FAMILY = '"Saira Variable", sans-serif';

/** Headings and big figures on a canvas. Wide is for single words that should stand out. */
export function display(
  c: CanvasRenderingContext2D,
  size: number,
  weight = 600,
  stretch: 'normal' | 'expanded' = 'normal',
): void {
  c.font = `${weight} ${size}px ${FAMILY}`;
  c.fontStretch = stretch;
}

/** Small print on a canvas. */
export function small(c: CanvasRenderingContext2D, size: number, weight = 500): void {
  c.font = `${weight} ${size * 1.12}px ${FAMILY}`;
  c.fontStretch = 'normal';
}
