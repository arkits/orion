import { asset } from '../core/fetch.ts';
import { clamp } from '../core/math.ts';
import index from './sprites.json' with { type: 'json' };

export type Sound = keyof typeof index.sounds;
export type Line = keyof typeof index.voice;
export type Radio = keyof typeof index.radio;
export type Loop = keyof typeof index.loops;

type Span = [start: number, length: number];
const SOUNDS = index.sounds as unknown as Record<Sound, Span[]>;
const VOICE = index.voice as unknown as Record<Line, Span>;
const RADIO = index.radio as unknown as Record<Radio, Span>;
const LOOPS = index.loops as unknown as Record<Loop, Span>;

export const INTERFACE = new Set<Sound>([
  'click',
  'hover',
  'open',
  'close',
  'confirm',
  'deny',
  'trade',
  'reward',
  'notice',
  'warn',
  'alert',
  'locked',
  'incoming',
]);

/** Sounds with a pitch of their own are left alone; the rest vary a little. */
const STEADY = new Set<Sound>([...INTERFACE, 'spool', 'cruiseOn', 'cruiseOff', 'death']);
const GUNS = new Set<Sound>(['gun', 'gunHeavy', 'enemyGun']);
const DRY = new Set<Sound>(['stepSoft', 'seat', 'door', 'gear', 'ramp', 'hit']);
/** Warnings that would only nag if they came again at once. */
const LINE_GAP = 9;
const VOICES = 40;
/** Keeps the constant engine sound under the music and the one-shots. */
const BED = 0.68;

export interface EngineState {
  /** Which ship is flown, for the voice of its engine. */
  ship: 'mintaka' | 'alnitak' | 'alnilam';
  power: number;
  thrust: number;
  hover: number;
  boost: number;
  cruise: number;
  fold: number;
  heat: number;
  wind: number;
  /** Speed heard as a rush over the hull, 0..1. */
  rush: number;
  /** Mining beam: 0 when off, 1 when on. */
  laser: number;
  /** Charge in the rock under the beam, 0..1. */
  charge: number;
  jet: number;
  hangar: number;
  /** The listener is inside the ship. */
  inside: boolean;
  /** Distance to the ship when the pilot is on foot, else 0. */
  outside: number;
}

interface Layer {
  gain: GainNode;
  sources: AudioBufferSourceNode[];
  level: number;
}

interface Bank {
  shots: AudioBuffer;
  loops: AudioBuffer;
}

/**
 * Decoding works before the player has clicked anything, unlike playback, so
 * the first click already has a sound.
 */
async function loadBank(): Promise<Bank> {
  const decoder = new OfflineAudioContext(1, 1, 44100);
  const get = async (file: string) => {
    const r = await fetch(asset(`audio/${file}.mp3`));
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return decoder.decodeAudioData(await r.arrayBuffer());
  };
  const [shots, loops] = await Promise.all([get('effects'), get('loops')]);
  return { shots, loops };
}

/** Recorded one-shots, engine and ambience loops, and the ship's voice. */
export class SoundEffects {
  private bank: Bank | null = null;
  private loading: Promise<void> | null = null;
  private context: AudioContext | null = null;
  private layers: Record<Loop, Layer> | null = null;
  private out!: { effects: GainNode; ui: GainNode; voice: GainNode; duck: GainNode };
  private room!: ConvolverNode;
  private hull!: BiquadFilterNode;
  private voiceIn!: AudioNode;
  private radioIn!: AudioNode;
  private playing = 0;
  private readonly last = new Map<Sound, number>();
  private readonly spoken = new Map<Line, number>();
  private talking = 0;

  load(): Promise<void> {
    this.loading ??= loadBank().then(
      (bank) => {
        this.bank = bank;
        this.start();
      },
      () => {
        // Try again at the next click; the game is playable without sound.
        this.loading = null;
      },
    );
    return this.loading;
  }

  attach(
    context: AudioContext,
    out: { effects: GainNode; ui: GainNode; voice: GainNode; duck: GainNode },
  ): void {
    this.context = context;
    this.out = out;
    const c = context;
    // A short dark room so effects sit somewhere.
    const tail = c.createBuffer(2, c.sampleRate * 1.4, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const t = tail.getChannelData(ch);
      let low = 0;
      for (let i = 0; i < t.length; i++) {
        low += ((Math.random() * 2 - 1) * Math.exp(-i / c.sampleRate / 0.26) - low) * 0.2;
        t[i] = low;
      }
    }
    this.room = c.createConvolver();
    try {
      this.room.buffer = tail;
    } catch {
      // Without its impulse the convolver is silent, which only costs the echo.
    }
    const wet = c.createGain();
    wet.gain.value = 0.32;
    this.room.connect(wet).connect(out.effects);
    // Everything the ship makes is heard through its hull from the seat.
    this.hull = c.createBiquadFilter();
    this.hull.type = 'lowpass';
    this.hull.frequency.value = 20000;
    this.hull.connect(out.effects);
    // The ship's voice comes over a small cockpit speaker.
    const low = c.createBiquadFilter();
    low.type = 'highpass';
    low.frequency.value = 240;
    const mid = c.createBiquadFilter();
    mid.type = 'peaking';
    mid.frequency.value = 2300;
    mid.gain.value = 5;
    mid.Q.value = 0.8;
    const top = c.createBiquadFilter();
    top.type = 'lowpass';
    top.frequency.value = 7200;
    low.connect(mid).connect(top).connect(out.voice);
    this.voiceIn = low;
    // Other people come over a radio: a narrow band, driven a little too hard.
    const band = c.createBiquadFilter();
    band.type = 'highpass';
    band.frequency.value = 520;
    const drive = c.createWaveShaper();
    drive.curve = Float32Array.from({ length: 1025 }, (_, i) => Math.tanh((i / 512 - 1) * 3.2));
    const cut = c.createBiquadFilter();
    cut.type = 'lowpass';
    cut.frequency.value = 3300;
    const level = c.createGain();
    level.gain.value = 0.62;
    band.connect(drive).connect(cut).connect(level).connect(out.voice);
    this.radioIn = band;
    this.start();
  }

  /** Starts every loop silent; `engine` brings them up. */
  private start(): void {
    const c = this.context;
    const bank = this.bank;
    if (!c || !bank || this.layers) return;
    const make = (name: Loop): Layer => {
      const [at, length] = LOOPS[name];
      const gain = c.createGain();
      gain.gain.value = 0;
      gain.connect(
        name === 'wind' || name === 'hangar' || name === 'cabin' ? this.out.effects : this.hull,
      );
      // The takes are mono. Two copies half a loop apart make them wide.
      const wide = name !== 'laser' && name !== 'charge' && name !== 'jetpack';
      const sources = (wide ? [-0.75, 0.75] : [0]).map((side, i) => {
        const s = c.createBufferSource();
        s.buffer = bank.loops;
        s.loop = true;
        s.loopStart = at;
        s.loopEnd = at + length;
        const p = c.createStereoPanner();
        p.pan.value = side;
        s.connect(p).connect(gain);
        s.start(0, at + (i * length) / 2);
        return s;
      });
      return { gain, sources, level: 0 };
    };
    this.layers = Object.fromEntries(
      (Object.keys(LOOPS) as Loop[]).map((name) => [name, make(name)]),
    ) as Record<Loop, Layer>;
  }

  private set(name: Loop, level: number, rate = 1, ease = 0.09): void {
    const layer = this.layers![name];
    level *= BED;
    const t = this.context!.currentTime;
    // Nothing to do for a loop that stays silent.
    if (level < 0.001 && layer.level < 0.001) return;
    layer.level = level;
    layer.gain.gain.setTargetAtTime(level, t, ease);
    for (const s of layer.sources) s.playbackRate.setTargetAtTime(rate, t, ease * 1.6);
  }

  engine(s: EngineState): void {
    const c = this.context;
    if (!this.layers || !c) return;
    const near = s.outside ? clamp(1 - s.outside / 110, 0, 1) ** 2 : 1;
    const work = clamp(s.thrust * 0.75 + s.hover * 0.3 + s.boost * 0.5, 0, 1.4);
    const cut = s.outside
      ? 900 + 9000 * near
      : s.inside
        ? 3600 + work * 2600 + s.heat * 2000
        : 15000;
    this.hull.frequency.setTargetAtTime(cut, c.currentTime, 0.12);
    // Slow drift, so no loop ever holds perfectly still.
    const t = c.currentTime;
    const drift = 1 + 0.035 * Math.sin(t * 0.9) + 0.025 * Math.sin(t * 2.3 + 1);
    const pulse = 1 + 0.1 * Math.sin(t * 1.7) * Math.sin(t * 0.47);
    const names = { mintaka: 'engineMintaka', alnitak: 'engineAlnitak', alnilam: 'engineAlnilam' };
    for (const [ship, loop] of Object.entries(names)) {
      const on = ship === s.ship ? s.power * near : 0;
      this.set(
        loop as Loop,
        on * (0.42 + work * 0.3 + s.cruise * 0.12) * (1 - s.fold * 0.6),
        (0.86 + work * 0.26 + s.cruise * 0.34 + s.fold * 0.3) * drift,
        0.14,
      );
    }
    this.set('thrust', s.thrust ** 0.8 * 0.72 * near, 0.84 + s.thrust * 0.24 + s.boost * 0.1);
    this.set('boost', s.boost * 0.85 * near * pulse, (0.92 + s.boost * 0.14) * drift);
    this.set('hoverJets', s.hover * 0.6 * near, 0.9 + s.hover * 0.24);
    this.set(
      'cruise',
      s.cruise > 0 ? (0.2 + s.cruise * 0.6) * near : 0,
      0.7 + s.cruise * 0.75,
      0.25,
    );
    this.set('fold', s.fold * 1.05 * pulse, (0.8 + s.fold * 0.3) * drift ** 2, 0.2);
    this.set('entry', s.heat * 1.25, 0.8 + s.heat * 0.35, 0.3);
    const blow = Math.max(s.wind * 0.75, s.rush * (s.inside ? 0.62 : 0.85) * near);
    this.set('wind', blow, 0.9 + s.wind * 0.2 + s.rush * 0.75, s.rush > 0 ? 0.2 : 0.6);
    this.set('laser', s.laser * 0.75, 0.86 + s.charge * 0.22, 0.03);
    this.set('charge', s.laser * s.charge ** 0.7 * 0.8, 0.6 + s.charge * 1.15, 0.05);
    this.set('jetpack', s.jet * 0.6, 0.95 + s.jet * 0.1, 0.05);
    this.set('cabin', s.inside ? 0.26 * (0.4 + s.power * 0.6) : 0, 1, 0.3);
    this.set('hangar', s.hangar * (s.inside ? 0.16 : 0.5), 1, 0.6);
  }

  /** `far` is 0 beside the listener and 1 at the edge of hearing. */
  play(sound: Sound, gain = 1, pan = 0, far = 0): void {
    const c = this.context;
    const bank = this.bank;
    if (!c || !bank || c.state !== 'running' || gain < 0.01) return;
    if (this.playing >= VOICES && !INTERFACE.has(sound)) return;
    const takes = SOUNDS[sound];
    let n = Math.floor(Math.random() * takes.length);
    if (takes.length > 1 && n === this.last.get(sound)) n = (n + 1) % takes.length;
    this.last.set(sound, n);
    const [at, length] = takes[n]!;
    // Guns fire many times a second and need the widest spread to stay alive.
    const spread = STEADY.has(sound) ? 0 : GUNS.has(sound) ? 0.2 : 0.11;
    const rate = 1 + (Math.random() - 0.5) * spread - (spread ? far * 0.08 : 0);
    const s = c.createBufferSource();
    s.buffer = bank.shots;
    s.playbackRate.value = rate;
    const g = c.createGain();
    g.gain.value = gain * (spread ? 0.85 + Math.random() * 0.3 : 1);
    const p = c.createStereoPanner();
    p.pan.value = pan;
    let node: AudioNode = s;
    if (far > 0.05) {
      const f = c.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = 14000 * (1 - far) ** 2 + 420;
      node = s.connect(f);
    }
    node.connect(g).connect(p);
    p.connect(INTERFACE.has(sound) ? this.out.ui : this.out.effects);
    if (!INTERFACE.has(sound) && !DRY.has(sound)) p.connect(this.room);
    this.playing++;
    s.onended = () => {
      this.playing--;
      g.disconnect();
      p.disconnect();
    };
    s.start(0, at, length);
  }

  /** The ship speaks one line at a time. Urgent lines wait for the current one. */
  say(line: Line, urgent = false): void {
    const c = this.context;
    const bank = this.bank;
    if (!c || !bank || c.state !== 'running') return;
    const now = c.currentTime;
    if (now - (this.spoken.get(line) ?? -99) < LINE_GAP) return;
    if (this.talking > now && (!urgent || this.talking - now > 1.6)) return;
    this.spoken.set(line, now);
    this.speak(c, bank, VOICE[line], this.voiceIn);
  }

  /** Someone on the radio, once the channel is free. */
  radio(line: Radio, urgent = false): 'on' | 'busy' | 'off' {
    const c = this.context;
    const bank = this.bank;
    if (!c || !bank || c.state !== 'running') return 'off';
    if (this.talking - c.currentTime > (urgent ? 2.5 : 0.4)) return 'busy';
    const { start, length } = this.speak(c, bank, RADIO[line], this.radioIn);
    // Squelch: a breath of static on both ends.
    for (const [when, long] of [
      [start - 0.05, 0.07],
      [start + length, 0.12],
    ] as const) {
      const noise = c.createBufferSource();
      const data = c.createBuffer(1, Math.round(c.sampleRate * long), c.sampleRate);
      const x = data.getChannelData(0);
      for (let i = 0; i < x.length; i++) x[i] = (Math.random() * 2 - 1) * 0.12;
      noise.buffer = data;
      noise.connect(this.radioIn);
      noise.start(Math.max(c.currentTime, when));
    }
    return 'on';
  }

  private speak(
    c: AudioContext,
    bank: Bank,
    [at, length]: Span,
    into: AudioNode,
  ): { start: number; length: number } {
    const start = Math.max(c.currentTime + 0.05, this.talking + 0.1);
    this.talking = start + length;
    const s = c.createBufferSource();
    s.buffer = bank.shots;
    s.connect(into);
    s.start(start, at, length);
    for (const [g, low] of [
      [this.out.duck.gain, 0.5],
      [this.out.effects.gain, 0.66],
    ] as const) {
      g.setTargetAtTime(low, start, 0.05);
      g.setTargetAtTime(1, start + length, 0.25);
    }
    return { start, length };
  }
}
