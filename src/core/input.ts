/** Actions the player can bind. Codes are KeyboardEvent.code, or Mouse0..4. */
export type Action =
  | 'throttleUp'
  | 'throttleDown'
  | 'stop'
  | 'strafeLeft'
  | 'strafeRight'
  | 'strafeUp'
  | 'strafeDown'
  | 'rollLeft'
  | 'rollRight'
  | 'boost'
  | 'decouple'
  | 'cruise'
  | 'fold'
  | 'gear'
  | 'autoland'
  | 'fire'
  | 'altFire'
  | 'missile'
  | 'tool'
  | 'nextTarget'
  | 'nearestHostile'
  | 'camera'
  | 'freelook'
  | 'lights'
  | 'interact'
  | 'leaveSeat'
  | 'jump'
  | 'map'
  | 'journal'
  | 'pause';

export type Bindings = Record<Action, string[]>;

export const DEFAULT_BINDINGS: Bindings = {
  throttleUp: ['KeyW'],
  throttleDown: ['KeyS'],
  stop: ['KeyX'],
  strafeLeft: ['KeyA'],
  strafeRight: ['KeyD'],
  strafeUp: ['KeyR'],
  strafeDown: ['KeyF'],
  rollLeft: ['KeyQ'],
  rollRight: ['KeyE'],
  boost: ['ShiftLeft'],
  decouple: ['KeyV'],
  cruise: ['KeyC'],
  fold: ['KeyJ'],
  gear: ['KeyN'],
  autoland: ['KeyL'],
  fire: ['Mouse0'],
  altFire: ['Mouse2'],
  missile: ['KeyG'],
  tool: ['Digit1'],
  nextTarget: ['KeyT'],
  nearestHostile: ['KeyH'],
  camera: ['KeyB'],
  freelook: ['AltLeft'],
  lights: ['KeyO'],
  interact: ['KeyF'],
  leaveSeat: ['KeyY'],
  jump: ['Space'],
  map: ['KeyM'],
  journal: ['Tab'],
  pause: ['Escape'],
};

export const ACTION_NAMES: Record<Action, string> = {
  throttleUp: 'Throttle up / walk forward',
  throttleDown: 'Throttle down / walk back',
  stop: 'Full stop',
  strafeLeft: 'Strafe left',
  strafeRight: 'Strafe right',
  strafeUp: 'Lift',
  strafeDown: 'Sink',
  rollLeft: 'Roll left',
  rollRight: 'Roll right',
  boost: 'Boost / sprint',
  decouple: 'Decoupled flight',
  cruise: 'Cruise drive',
  fold: 'Fold or jump to destination',
  gear: 'Landing gear',
  autoland: 'Automatic landing',
  fire: 'Fire',
  altFire: 'Hold to look around / zoom',
  missile: 'Launch missile',
  tool: 'Guns or mining laser',
  nextTarget: 'Target ahead',
  nearestHostile: 'Nearest hostile',
  camera: 'Cockpit or chase camera',
  freelook: 'Free look',
  lights: 'Lights',
  interact: 'Use',
  leaveSeat: 'Leave or take the seat',
  jump: 'Jump / jetpack',
  map: 'Star map',
  journal: 'Contracts and ship',
  pause: 'Pause',
};

const LABELS: Record<string, string> = {
  Mouse0: 'LMB',
  Mouse1: 'MMB',
  Mouse2: 'RMB',
  ShiftLeft: 'Shift',
  ShiftRight: 'R Shift',
  AltLeft: 'Alt',
  ControlLeft: 'Ctrl',
  Space: 'Space',
  Escape: 'Esc',
  Tab: 'Tab',
};
export const keyLabel = (code: string | undefined): string =>
  !code ? '--' : (LABELS[code] ?? code.replace(/^Key|^Digit/, '').replace(/^Arrow/, ''));

/** Keyboard, mouse and gamepad behind one set of actions. */
export class Input {
  bindings: Bindings;
  /** Mouse movement since the last frame, in pixels. */
  dx = 0;
  dy = 0;
  wheel = 0;
  /** False while a menu owns the keyboard. */
  enabled = false;
  locked = false;
  onUnlock: (() => void) | null = null;
  private readonly held = new Set<string>();
  private readonly pressed = new Set<string>();
  private pad: Gamepad | null = null;
  private padHeld = new Set<Action>();
  private padPressed = new Set<Action>();

  constructor(
    private readonly element: HTMLElement,
    bindings: Bindings,
  ) {
    this.bindings = bindings;
    window.addEventListener('keydown', (e) => {
      if (!this.enabled) return;
      if (e.code === 'Tab' || e.code === 'AltLeft' || e.code === 'Space') e.preventDefault();
      if (!e.repeat) this.press(e.code);
    });
    window.addEventListener('keyup', (e) => this.held.delete(e.code));
    window.addEventListener('blur', () => this.clear());
    element.addEventListener('mousedown', (e) => {
      if (this.enabled && this.locked) this.press(`Mouse${e.button}`);
    });
    window.addEventListener('mouseup', (e) => this.held.delete(`Mouse${e.button}`));
    window.addEventListener('mousemove', (e) => {
      if (!this.enabled || !this.locked) return;
      this.dx += e.movementX;
      this.dy += e.movementY;
    });
    element.addEventListener(
      'wheel',
      (e) => {
        if (this.enabled) this.wheel += Math.sign(e.deltaY);
      },
      { passive: true },
    );
    element.addEventListener('contextmenu', (e) => e.preventDefault());
    document.addEventListener('pointerlockchange', () => {
      const was = this.locked;
      this.locked = document.pointerLockElement === element;
      if (was && !this.locked && this.enabled) this.onUnlock?.();
    });
  }

  lock(): void {
    if (this.locked) return;
    // Browsers refuse a new lock for about a second after Escape; a click retries it.
    const request = this.element.requestPointerLock?.() as unknown as Promise<void> | undefined;
    request?.catch?.(() => {});
  }

  unlock(): void {
    if (document.pointerLockElement) document.exitPointerLock();
  }

  private press(code: string): void {
    this.held.add(code);
    this.pressed.add(code);
  }

  /** For scripted checks and on-screen buttons. */
  simulate(action: Action, down: boolean): void {
    const code = this.bindings[action][0]!;
    if (down) this.press(code);
    else this.held.delete(code);
  }

  down(action: Action): boolean {
    return (
      this.enabled &&
      (this.bindings[action].some((c) => this.held.has(c)) || this.padHeld.has(action))
    );
  }

  hit(action: Action): boolean {
    return (
      this.enabled &&
      (this.bindings[action].some((c) => this.pressed.has(c)) || this.padPressed.has(action))
    );
  }

  axis(positive: Action, negative: Action): number {
    return (this.down(positive) ? 1 : 0) - (this.down(negative) ? 1 : 0);
  }

  /** Sticks after a dead zone: left x, left y, right x, right y. */
  get sticks(): [number, number, number, number] {
    const f = (v = 0) => (Math.abs(v) < 0.14 ? 0 : (v - Math.sign(v) * 0.14) / 0.86);
    const a = this.enabled ? this.pad?.axes : undefined;
    return [f(a?.[0]), f(a?.[1]), f(a?.[2]), f(a?.[3])];
  }

  poll(): void {
    this.pad =
      navigator.getGamepads?.().find((p) => p?.connected && p.mapping === 'standard') ?? null;
    const now = new Set<Action>();
    const map: [number, Action][] = [
      [7, 'fire'],
      [6, 'boost'],
      [0, 'jump'],
      [1, 'stop'],
      [2, 'interact'],
      [3, 'cruise'],
      [4, 'rollLeft'],
      [5, 'rollRight'],
      [8, 'map'],
      [9, 'pause'],
      [10, 'decouple'],
      [11, 'camera'],
      [12, 'fold'],
      [13, 'gear'],
      [14, 'tool'],
      [15, 'nearestHostile'],
    ];
    for (const [i, action] of map) if (this.pad?.buttons[i]?.pressed) now.add(action);
    this.padPressed = new Set([...now].filter((a) => !this.padHeld.has(a)));
    this.padHeld = now;
  }

  /** Call once at the end of every frame. */
  endFrame(): void {
    this.pressed.clear();
    this.dx = this.dy = this.wheel = 0;
  }

  clear(): void {
    this.held.clear();
    this.pressed.clear();
  }
}
