import { create } from 'zustand';
import type { Settings } from '../settings.ts';
import { loadSettings } from '../settings.ts';

export type Screen = 'boot' | 'menu' | 'play' | 'dead' | 'debrief';
export type Panel =
  | 'pause'
  | 'settings'
  | 'map'
  | 'port'
  | 'journal'
  | 'missions'
  | 'credits'
  | 'controls'
  | null;

export interface UiState {
  screen: Screen;
  panel: Panel;
  /** Panel to go back to when this one closes. */
  behind: Panel;
  progress: number;
  status: string;
  error: string | null;
  settings: Settings;
  /** Goes up whenever the profile or world changed in a way panels show. */
  revision: number;
  /** Is there a saved game to continue? */
  hasSave: boolean;
}

export const useUi = create<UiState>(() => ({
  screen: 'boot',
  panel: null,
  behind: null,
  progress: 0,
  status: 'Waking the belt',
  error: null,
  settings: loadSettings(),
  revision: 0,
  hasSave: false,
}));

export const ui = {
  get: useUi.getState,
  set: useUi.setState,
  touch: () => useUi.setState((s) => ({ revision: s.revision + 1 })),
};
