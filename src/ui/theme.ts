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

export type Stretch = 'ultra-condensed' | 'normal' | 'ultra-expanded';

/** Sets a canvas font in one of the two families. */
export function display(
  c: CanvasRenderingContext2D,
  size: number,
  weight = 800,
  stretch: Stretch = 'normal',
): void {
  c.font = `${weight} ${size}px "Anybody Variable", sans-serif`;
  c.fontStretch = stretch === 'ultra-condensed' ? 'condensed' : stretch;
}
export function mono(c: CanvasRenderingContext2D, size: number, weight = 500): void {
  c.font = `${weight} ${size}px "Martian Mono Variable", monospace`;
  c.fontStretch = 'ultra-condensed';
}
