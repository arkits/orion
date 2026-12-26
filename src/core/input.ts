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
  | 'decoy'
  | 'tool'
  | 'scan'
  | 'respond'
  | 'wingAttack'
  | 'wingForm'
  | 'answer1'
  | 'answer2'
  | 'answer3'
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
  decoy: ['KeyZ'],
  tool: ['Digit1'],
  scan: ['Digit2'],
  respond: ['KeyU'],
  wingAttack: ['Digit3'],
  wingForm: ['Digit4'],
  answer1: ['Digit1'],
  answer2: ['Digit2'],
  answer3: ['Digit3'],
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
  decoy: 'Drop decoys',
  tool: 'Guns or mining laser',
  scan: 'Scan for ore',
  respond: 'Answer a signal',
  wingAttack: 'Wing: attack my target',
  wingForm: 'Wing: form up or weapons free',
  answer1: 'First answer',
  answer2: 'Second answer',
  answer3: 'Third answer',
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

/** What each button does, alone and with the left bumper held. Numbers follow the standard mapping. */
const PAD: readonly (readonly [number, readonly Action[]])[] = [
  [0, ['strafeUp', 'jump']],
  [1, ['strafeDown']],
  [2, ['interact']],
  [3, ['cruise']],
  [5, ['missile']],
  [6, ['boost']],
  [7, ['fire']],
  [8, ['map']],
  [9, ['pause']],
  [10, ['stop']],
  [11, ['camera']],
  [12, ['fold', 'answer2']],
  [13, ['autoland']],
  [14, ['tool', 'answer1']],
  [15, ['nearestHostile', 'answer3']],
];
const PAD_SHIFT: readonly (readonly [number, readonly Action[]])[] = [
  [0, ['gear']],
  [1, ['leaveSeat']],
  [2, ['lights']],
  [3, ['decouple']],
  [5, ['decoy']],
  [6, ['boost']],
  [7, ['fire']],
  [8, ['journal']],
  [9, ['pause']],
  [10, ['wingAttack']],
  [11, ['freelook']],
  [12, ['altFire']],
  [13, ['scan']],
  [14, ['respond']],
  [15, ['nextTarget']],
];
const PAD_NAMES =
  'A,B,X,Y,LB,RB,LT,RT,View,Menu,L3,R3,D-pad up,D-pad down,D-pad left,D-pad right'.split(',');

/** The pad button for an action, such as `LB + RB`; null when it has none. */
export function padLabel(action: Action): string | null {
  const plain = PAD.find(([, a]) => a.includes(action));
  if (plain) return PAD_NAMES[plain[0]]!;
  const shifted = PAD_SHIFT.find(([, a]) => a.includes(action));
  return shifted ? `LB + ${PAD_NAMES[shifted[0]]}` : null;
}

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
  /** True while the pad was the last thing touched. */
  onPad = false;
  onUnlock: (() => void) | null = null;
  private readonly held = new Set<string>();
  private readonly pressed = new Set<string>();
  private pad: Gamepad | null = null;
  private padHeld = new Set<Action>();
  private padPressed = new Set<Action>();
  /** Buttons that were down when a menu closed; they count again once released. */
  private padStale = new Set<number>();
  private padShift = false;

  constructor(
    private readonly element: HTMLElement,
    bindings: Bindings,
  ) {
    this.bindings = bindings;
    window.addEventListener('keydown', (e) => {
      if (!this.enabled) return;
      if (e.code === 'Tab' || e.code === 'AltLeft' || e.code === 'Space') e.preventDefault();
      this.onPad = false;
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
      if (Math.abs(e.movementX) + Math.abs(e.movementY) > 2) this.onPad = false;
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

  /** Forgets this frame's presses, so nothing else acts on them. */
  swallow(): void {
    this.pressed.clear();
    this.padPressed.clear();
  }

  axis(positive: Action, negative: Action): number {
    return (this.down(positive) ? 1 : 0) - (this.down(negative) ? 1 : 0);
  }

  /** Sticks after a dead zone: left x, left y, right x, right y. */
  get sticks(): [number, number, number, number] {
    const [lx, ly, rx, ry] = this.rawSticks;
    return [this.padShift ? 0 : lx, ly, rx, ry];
  }

  /** Roll from the left stick while the left bumper is held, positive to the right. */
  get padRoll(): number {
    return this.padShift ? this.rawSticks[0] : 0;
  }

  private get rawSticks(): [number, number, number, number] {
    const f = (v = 0) => (Math.abs(v) < 0.14 ? 0 : (v - Math.sign(v) * 0.14) / 0.86);
    const a = this.enabled ? this.pad?.axes : undefined;
    return [f(a?.[0]), f(a?.[1]), f(a?.[2]), f(a?.[3])];
  }

  /** The key or button to show for an action, whichever the player is using. */
  label(action: Action): string {
    return (this.onPad && padLabel(action)) || keyLabel(this.bindings[action][0]);
  }

  /** Shakes the pad, if it can. Strengths run 0..1. */
  rumble(strong: number, weak: number, ms: number): void {
    if (!this.onPad) return;
    void this.pad?.vibrationActuator
      ?.playEffect('dual-rumble', {
        duration: ms,
        strongMagnitude: Math.min(1, strong),
        weakMagnitude: Math.min(1, weak),
      })
      .catch(() => {});
  }

  poll(): void {
    this.pad =
      navigator.getGamepads?.().find((p) => p?.connected && p.mapping === 'standard') ?? null;
    const now = new Set<Action>();
    const buttons = this.pad?.buttons;
    this.padShift = !!buttons?.[4]?.pressed;
    for (const [i, actions] of this.padShift ? PAD_SHIFT : PAD) {
      if (!buttons?.[i]?.pressed) this.padStale.delete(i);
      else if (!this.padStale.has(i)) for (const a of actions) now.add(a);
    }
    if (now.size || this.rawSticks.some((v) => Math.abs(v) > 0.3)) this.onPad = true;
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
    this.padHeld.clear();
    this.padPressed.clear();
    this.pad?.buttons.forEach((b, i) => b.pressed && this.padStale.add(i));
  }
}
