export const clamp = (v: number, min: number, max: number) => (v < min ? min : v > max ? max : v);
export const saturate = (v: number) => clamp(v, 0, 1);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smoothstep = (a: number, b: number, v: number) => {
  const t = saturate((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
/** Frame-rate independent approach factor. `rate` is per second. */
export const damp = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);
/** Moves `from` toward `to` by at most `step`. */
export const approach = (from: number, to: number, step: number) =>
  from < to ? Math.min(to, from + step) : Math.max(to, from - step);

export const LIGHT_YEAR = 9.4607e15;
/** True astronomical unit. The game flies through a smaller one, see galaxy/scale.ts. */
export const AU = 1.495978707e11;
export const LIGHT_SPEED = 299792458;
export const G = 6.6743e-11;

export function formatDistance(m: number): string {
  if (m < 1000) return `${m.toFixed(0)} m`;
  if (m < 1e6) return `${(m / 1000).toFixed(m < 1e5 ? 1 : 0)} km`;
  if (m < 1e9) return `${(m / 1e6).toFixed(m < 1e8 ? 2 : 1)} Mm`;
  if (m < 1e13) return `${(m / 1e9).toFixed(m < 1e10 ? 2 : m < 1e11 ? 1 : 0)} Gm`;
  return `${(m / LIGHT_YEAR).toFixed(2)} ly`;
}

export function formatSpeed(ms: number): string {
  if (ms < 10000) return `${ms.toFixed(0)} m/s`;
  if (ms < 0.01 * LIGHT_SPEED) return `${(ms / 1000).toFixed(ms < 1e5 ? 1 : 0)} km/s`;
  return `${(ms / LIGHT_SPEED).toFixed(2)} c`;
}

export const formatCredits = (v: number) => Math.round(v).toLocaleString('en-US');
