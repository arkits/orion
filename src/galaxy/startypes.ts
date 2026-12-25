import { clamp } from '../core/math.ts';
import type { SpectralClass } from './types.ts';

/** Black-body colour in linear RGB, normalised so the largest channel is 1. */
export function starColor(teff: number): [number, number, number] {
  const t = clamp(teff, 1200, 40000) / 100;
  const r = t <= 66 ? 255 : 329.7 * (t - 60) ** -0.1332;
  const g = t <= 66 ? 99.47 * Math.log(t) - 161.1 : 288.1 * (t - 60) ** -0.0755;
  const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5 * Math.log(t - 10) - 305;
  const lin = [r, g, b].map((v) => (clamp(v, 0, 255) / 255) ** 2.2);
  const max = Math.max(...lin);
  return lin.map((v) => v / max) as [number, number, number];
}

/** Bolometric luminosity in Suns from absolute visual magnitude. */
export function luminosity(mag: number, teff: number): number {
  const x = Math.log10(clamp(teff, 2500, 40000)) - 4;
  const bc = -8.499 * x ** 4 + 13.421 * x ** 3 - 8.131 * x ** 2 - 3.901 * x - 0.438;
  return 10 ** (0.4 * (4.74 - mag - bc));
}

/** Radius in Suns. */
export const starRadius = (lum: number, teff: number) => Math.sqrt(lum) * (5772 / teff) ** 2;

export function starMass(lum: number, spectral: SpectralClass): number {
  if (spectral === 'D') return 0.62;
  if (spectral === 'N') return 1.4;
  if (lum < 0.033) return (lum / 0.23) ** (1 / 2.3);
  if (lum < 16) return lum ** 0.25;
  return clamp((lum / 1.4) ** (1 / 3.5), 1, 60);
}

export function spectralFromTeff(teff: number, mag: number): SpectralClass {
  if (teff > 6500 && mag > 9.5) return 'D';
  if (teff >= 30000) return 'O';
  if (teff >= 10000) return 'B';
  if (teff >= 7500) return 'A';
  if (teff >= 6000) return 'F';
  if (teff >= 5200) return 'G';
  if (teff >= 3850) return 'K';
  if (teff >= 2300) return 'M';
  return 'L';
}

export const SPECTRAL_NAMES: Record<SpectralClass, string> = {
  O: 'Blue supergiant',
  B: 'Blue-white star',
  A: 'White star',
  F: 'Yellow-white star',
  G: 'Yellow star',
  K: 'Orange star',
  M: 'Red dwarf',
  L: 'Brown dwarf',
  D: 'White dwarf',
  N: 'Neutron star',
  X: 'Black hole',
};

export function describeStar(spectral: SpectralClass, mag: number): string {
  if (spectral === 'X') return 'Supermassive black hole';
  if (mag < -4.5) return spectral === 'M' || spectral === 'K' ? 'Red supergiant' : 'Supergiant';
  if (mag < 2 && (spectral === 'K' || spectral === 'M' || spectral === 'G')) {
    return spectral === 'G' ? 'Yellow giant' : 'Red giant';
  }
  if (spectral === 'O') return 'Blue star';
  return SPECTRAL_NAMES[spectral];
}
