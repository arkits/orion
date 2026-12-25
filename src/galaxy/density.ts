/**
 * Stellar density of the Milky Way in the galactocentric frame (light years,
 * Y toward galactic north, the Sun on -X). Thin and thick disc scale lengths
 * follow Bland-Hawthorn & Gerhard 2016, the bar Wegg et al. 2015 and the arms
 * the four-arm log-spiral fit of Reid et al. 2019. `render/sky.ts` holds the
 * same model in GLSL; keep them in step.
 */
export const SUN: [number, number, number] = [-26670, 55, 0];
export const GALAXY_RADIUS = 52000;

/** Pitch (radians), reference radius (ly), azimuth at that radius (radians), strength. */
export const ARMS: readonly { name: string; pitch: number; r0: number; a0: number; k: number }[] = [
  { name: 'Perseus', pitch: 0.166, r0: 32400, a0: 0.0, k: 1.0 },
  { name: 'Sagittarius-Carina', pitch: 0.176, r0: 21900, a0: 0.0, k: 0.8 },
  { name: 'Scutum-Centaurus', pitch: 0.23, r0: 16000, a0: 0.0, k: 1.0 },
  { name: 'Norma-Outer', pitch: 0.17, r0: 42500, a0: 0.0, k: 0.7 },
  { name: 'Orion Spur', pitch: 0.2, r0: 27050, a0: 0.0, k: 0.55 },
];

const BAR_ANGLE = 0.49;
const cosBar = Math.cos(BAR_ANGLE);
const sinBar = Math.sin(BAR_ANGLE);

/** How strongly a point sits inside a spiral arm, 0..1. */
export function armStrength(x: number, z: number): { value: number; name: string } {
  const r = Math.hypot(x, z);
  // Azimuth from the Sun, growing with galactic rotation (longitude 90 is -Z).
  const a = Math.atan2(-z, -x);
  let best = 0;
  let name = '';
  for (const arm of ARMS) {
    if (arm.name === 'Orion Spur' && Math.abs(a) > 0.55) continue;
    // An arm winds many times; find the closest turn.
    const turn = Math.log(r / arm.r0) / Math.tan(arm.pitch) + (a - arm.a0);
    const wrapped = turn - Math.PI * 2 * Math.round(turn / (Math.PI * 2));
    const off = wrapped * Math.tan(arm.pitch) * r;
    const width = 1000 + r * 0.032;
    const v = arm.k * Math.exp(-0.5 * (off / width) ** 2);
    if (v > best) {
      best = v;
      name = arm.name;
    }
  }
  const inner = Math.min(1, Math.max(0, (r - 9000) / 6000));
  return { value: best * inner, name: inner > 0.2 ? name : 'Galactic Bar' };
}

/** Stars per cubic light year. */
export function starDensity(x: number, y: number, z: number): number {
  const r = Math.hypot(x, z);
  const h = Math.abs(y);
  const sun = 0.0041;
  const thin = Math.exp(-(r - 26670) / 8500 - h / 980);
  const thick = 0.04 * Math.exp(-(r - 26670) / 6500 - h / 2900);
  const arms = 0.72 + 0.75 * armStrength(x, z).value;
  const edge = 1 / (1 + Math.exp((r - 46000) / 2500));
  const hole = 1 - 0.75 * Math.exp(-((r / 9000) ** 2));
  const bx = (x * cosBar + z * sinBar) / 7200;
  const bz = (-x * sinBar + z * cosBar) / 2700;
  const by = y / 1700;
  const bar = 9.5 * Math.exp(-Math.sqrt(bx * bx + bz * bz + by * by) * 1.55);
  const core = 900 * Math.exp(-Math.hypot(x, y * 1.6, z) / 180);
  const halo = 0.0015 * (1 + Math.hypot(x, y, z) / 26670) ** -2.5;
  return sun * ((thin * arms * hole + thick) * edge + bar + core + halo);
}
