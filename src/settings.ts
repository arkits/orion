import { DEFAULT_BINDINGS, type Bindings } from './core/input.ts';
import type { GraphicsSettings } from './render/pipeline.ts';

export type Preset = 'low' | 'medium' | 'high' | 'ultra' | 'custom';

export interface Settings {
  preset: Preset;
  graphics: GraphicsSettings;
  fov: number;
  /** Lowers the resolution when frames run long. */
  dynamicResolution: boolean;
  volume: { master: number; music: number; effects: number; interface: number; voice: number };
  sensitivity: number;
  invertY: boolean;
  shake: number;
  units: 'metric';
  hints: boolean;
  /** Send crash reports to Sentry. */
  reports: boolean;
  hudScale: number;
  bindings: Bindings;
}

const look = { bloom: 1, grain: 0.35, aberration: 0.4, gamma: 1, flare: 1 };

export const PRESETS: Record<Exclude<Preset, 'custom'>, GraphicsSettings> = {
  low: {
    ...look,
    renderScale: 0.6,
    msaa: 0,
    shadows: 1024,
    airSteps: 10,
    cloudSteps: 16,
    terrainDetail: 0.6,
  },
  medium: {
    ...look,
    renderScale: 0.75,
    msaa: 2,
    shadows: 2048,
    airSteps: 12,
    cloudSteps: 28,
    terrainDetail: 0.8,
  },
  high: {
    ...look,
    renderScale: 1,
    msaa: 4,
    shadows: 2048,
    airSteps: 16,
    cloudSteps: 40,
    terrainDetail: 1,
  },
  ultra: {
    ...look,
    renderScale: 1,
    msaa: 4,
    shadows: 4096,
    airSteps: 24,
    cloudSteps: 64,
    terrainDetail: 1.4,
  },
};

export const defaultSettings = (): Settings => ({
  preset: 'high',
  graphics: { ...PRESETS.high },
  fov: 68,
  dynamicResolution: true,
  volume: { master: 0.8, music: 0.7, effects: 0.8, interface: 0.7, voice: 0.8 },
  sensitivity: 1,
  invertY: false,
  shake: 1,
  units: 'metric',
  hints: true,
  reports: true,
  hudScale: 1,
  bindings: structuredClone(DEFAULT_BINDINGS),
});

const KEY = 'orion.settings.1';

export function loadSettings(): Settings {
  const base = defaultSettings();
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Settings> | null;
    if (!saved) return base;
    return {
      ...base,
      ...saved,
      graphics: { ...base.graphics, ...saved.graphics },
      volume: { ...base.volume, ...saved.volume },
      bindings: { ...base.bindings, ...saved.bindings },
    };
  } catch {
    return base;
  }
}

export function saveSettings(s: Settings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // Private windows can refuse storage. The settings still apply until reload.
  }
}
