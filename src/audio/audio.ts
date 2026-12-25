import { asset } from '../core/fetch.ts';
import { clamp } from '../core/math.ts';

export const BPM = 124;
const BAR = (60 / BPM) * 4;

export type Track = 'menu' | 'calm' | 'surface' | 'travel' | 'combat';
const BARS: Record<Track, number> = { menu: 32, calm: 48, surface: 48, travel: 32, combat: 32 };
const LEVEL: Record<Track, number> = {
  menu: 0.62,
  calm: 0.62,
  surface: 0.7,
  travel: 0.5,
  combat: 0.5,
};

export type Sound =
  | 'gun'
  | 'enemyGun'
  | 'hit'
  | 'shieldHit'
  | 'hullHit'
  | 'boom'
  | 'missile'
  | 'locked'
  | 'overheat'
  | 'crash'
  | 'crack'
  | 'crackWeak'
  | 'pickup'
  | 'gear'
  | 'land'
  | 'takeoff'
  | 'spool'
  | 'fold'
  | 'jump'
  | 'arrive'
  | 'cruiseOn'
  | 'cruiseOff'
  | 'click'
  | 'hover'
  | 'open'
  | 'close'
  | 'confirm'
  | 'deny'
  | 'trade'
  | 'reward'
  | 'notice'
  | 'warn'
  | 'alert'
  | 'death'
  | 'seat'
  | 'step'
  | 'stepSoft';

const INTERFACE = new Set<Sound>([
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
]);

export interface EngineState {
  thrust: number;
  hover: number;
  boost: number;
  cruise: number;
  fold: number;
  heat: number;
  wind: number;
  laser: number;
  size: number;
  inside: number;
  outside: number;
  dt: number;
}

interface Playing {
  track: Track;
  gain: GainNode;
  next: number;
  loop: number;
  sources: AudioBufferSourceNode[];
}

/** Music with beat-aligned cross-fades, plus every sound effect, synthesised live. */
export class Audio {
  private context: AudioContext | null = null;
  private master!: GainNode;
  private musicBus!: GainNode;
  private effectBus!: GainNode;
  private uiBus!: GainNode;
  private room!: ConvolverNode;
  private noise!: AudioBuffer;
  private readonly buffers = new Map<Track, Promise<AudioBuffer | null>>();
  private now: Playing | null = null;
  private wanted: Track | null = null;
  private pending: { track: Track; since: number } | null = null;
  private epoch = 0;
  private levels = { master: 0.8, music: 0.7, effects: 0.8, interface: 0.7 };
  private hum: {
    osc: OscillatorNode[];
    low: GainNode;
    lowFilter: BiquadFilterNode;
    rush: GainNode;
    rushFilter: BiquadFilterNode;
    whine: OscillatorNode;
    whineGain: GainNode;
    wind: GainNode;
    windFilter: BiquadFilterNode;
    laser: OscillatorNode;
    laserGain: GainNode;
  } | null = null;
  private windPhase = 0;

  /** Browsers only allow sound after a click or key press. */
  unlock(): void {
    if (this.context) {
      if (this.context.state === 'suspended') void this.context.resume();
      return;
    }
    const c = new AudioContext({ latencyHint: 'interactive' });
    this.context = c;
    this.master = c.createGain();
    const limiter = c.createDynamicsCompressor();
    limiter.threshold.value = -8;
    limiter.ratio.value = 8;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.16;
    this.master.connect(limiter).connect(c.destination);
    const bus = () => {
      const g = c.createGain();
      g.connect(this.master);
      return g;
    };
    this.musicBus = bus();
    this.effectBus = bus();
    this.uiBus = bus();
    this.noise = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    // A short dark room so effects sit somewhere.
    const tail = c.createBuffer(2, c.sampleRate * 1.6, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const t = tail.getChannelData(ch);
      let low = 0;
      for (let i = 0; i < t.length; i++) {
        low += ((Math.random() * 2 - 1) * Math.exp(-i / c.sampleRate / 0.32) - low) * 0.22;
        t[i] = low;
      }
    }
    this.room = c.createConvolver();
    this.room.buffer = tail;
    const wet = c.createGain();
    wet.gain.value = 0.5;
    this.room.connect(wet).connect(this.effectBus);
    this.epoch = c.currentTime + 0.1;
    this.volume(this.levels);
    this.startHum();
    if (this.wanted) {
      const t = this.wanted;
      this.wanted = null;
      this.music(t);
    }
  }

  volume(v: { master: number; music: number; effects: number; interface: number }): void {
    this.levels = v;
    if (!this.context) return;
    const t = this.context.currentTime;
    const set = (g: GainNode, x: number) => g.gain.setTargetAtTime(x * x, t, 0.05);
    set(this.master, v.master);
    set(this.musicBus, v.music);
    set(this.effectBus, v.effects);
    set(this.uiBus, v.interface);
  }

  /** Position in the bar, 0..16, for interfaces that move with the music. */
  get beat(): number {
    const t = this.context ? this.context.currentTime - this.epoch : performance.now() / 1000;
    return ((((t / BAR) % 1) + 1) % 1) * 16;
  }

  // ------------------------------------------------------------------- music

  private load(track: Track): Promise<AudioBuffer | null> {
    let b = this.buffers.get(track);
    if (!b) {
      b = fetch(asset(`audio/${track}.mp3`))
        .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`HTTP ${r.status}`))))
        .then((a) => this.context!.decodeAudioData(a))
        .catch(() => {
          this.buffers.delete(track);
          return null;
        });
      this.buffers.set(track, b);
    }
    return b;
  }

  /** Asks for a mood. Short changes of mind are ignored, except into a fight. */
  music(track: Track): void {
    if (track === this.wanted) {
      this.pending = null;
      return;
    }
    if (!this.context) {
      this.wanted = track;
      return;
    }
    const wait = track === 'combat' || track === 'menu' || !this.wanted ? 0 : 5;
    const t = this.context.currentTime;
    if (this.pending?.track !== track) this.pending = { track, since: t };
    if (t - this.pending.since < wait) return;
    this.pending = null;
    this.wanted = track;
    void this.change(track);
  }

  private async change(track: Track): Promise<void> {
    const c = this.context!;
    const buffer = await this.load(track);
    if (!buffer || this.wanted !== track) return;
    const beat = BAR / 4;
    const at = this.epoch + Math.ceil((c.currentTime + 0.12 - this.epoch) / beat) * beat;
    const fade = track === 'combat' ? 0.4 : 2.6;
    const old = this.now;
    if (old) {
      old.gain.gain.setTargetAtTime(0, at, fade / 2.5);
      const sources = old.sources;
      setTimeout(() => sources.forEach((s) => s.stop()), (fade * 3 + 1) * 1000);
    }
    const gain = c.createGain();
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.setTargetAtTime(LEVEL[track], at, old ? fade / 3 : 0.5);
    gain.connect(this.musicBus);
    this.now = { track, gain, next: at, loop: BARS[track] * BAR, sources: [] };
    this.pump();
  }

  /** Queues the next repeat before the last one ends; tails overlap. */
  private pump(): void {
    const c = this.context;
    const p = this.now;
    if (!c || !p || p.next > c.currentTime + 4) return;
    void this.load(p.track).then((buffer) => {
      if (!buffer || this.now !== p || p.next > c.currentTime + 4) return;
      const s = c.createBufferSource();
      s.buffer = buffer;
      s.connect(p.gain);
      s.start(p.next);
      s.onended = () => p.sources.splice(p.sources.indexOf(s), 1);
      p.sources.push(s);
      p.next += p.loop;
    });
  }

  // ------------------------------------------------------------------ engine

  private startHum(): void {
    const c = this.context!;
    const gain = (to: AudioNode) => {
      const g = c.createGain();
      g.gain.value = 0;
      g.connect(to);
      return g;
    };
    const filter = (type: BiquadFilterType, f: number, q: number, to: AudioNode) => {
      const b = c.createBiquadFilter();
      b.type = type;
      b.frequency.value = f;
      b.Q.value = q;
      b.connect(to);
      return b;
    };
    const loop = (to: AudioNode, rate = 1) => {
      const s = c.createBufferSource();
      s.buffer = this.noise;
      s.loop = true;
      s.playbackRate.value = rate;
      s.connect(to);
      s.start();
    };
    const low = gain(this.effectBus);
    const lowFilter = filter('lowpass', 160, 0.8, low);
    const osc = [41, 41.6, 61.5].map((f, i) => {
      const o = c.createOscillator();
      o.type = i === 2 ? 'triangle' : 'sawtooth';
      o.frequency.value = f;
      o.connect(lowFilter);
      o.start();
      return o;
    });
    const rush = gain(this.effectBus);
    const rushFilter = filter('bandpass', 400, 0.6, rush);
    loop(rushFilter, 0.7);
    const whineGain = gain(this.effectBus);
    const whine = c.createOscillator();
    whine.type = 'sine';
    whine.frequency.value = 420;
    whine.connect(whineGain);
    whine.start();
    const wind = gain(this.effectBus);
    const windFilter = filter('bandpass', 500, 1.4, wind);
    loop(windFilter, 0.5);
    const laserGain = gain(this.effectBus);
    const laserFilter = filter('bandpass', 900, 2, laserGain);
    const laser = c.createOscillator();
    laser.type = 'sawtooth';
    laser.frequency.value = 110;
    laser.connect(laserFilter);
    laser.start();
    this.hum = {
      osc,
      low,
      lowFilter,
      rush,
      rushFilter,
      whine,
      whineGain,
      wind,
      windFilter,
      laser,
      laserGain,
    };
  }

  engine(s: EngineState): void {
    this.pump();
    const h = this.hum;
    const c = this.context;
    if (!h || !c) return;
    const t = c.currentTime;
    const near = s.outside ? clamp(1 - s.outside / 90, 0, 1) ** 2 : 1;
    const muffle = s.inside ? 0.62 : 1;
    const pitch = 1 - s.size * 0.32;
    const work = s.thrust * 0.7 + s.hover * 0.35 + s.boost * 0.5;
    const set = (p: AudioParam, v: number, k = 0.09) => p.setTargetAtTime(v, t, k);
    h.osc.forEach((o, i) =>
      set(
        o.frequency,
        [41, 41.7, 61.5][i]! * pitch * (1 + work * 0.55 + s.cruise * 0.9 + s.fold * 1.2),
      ),
    );
    set(h.lowFilter.frequency, (120 + work * 520 + s.cruise * 300 + s.fold * 500) * muffle);
    set(h.low.gain, (0.05 + work * 0.13 + s.cruise * 0.07 + s.fold * 0.12) * near);
    set(h.rushFilter.frequency, (260 + work * 900 + s.boost * 900 + s.heat * 700) * muffle);
    set(h.rush.gain, (work * 0.1 + s.boost * 0.14 + s.heat * 0.5 + s.fold * 0.16) * near);
    set(h.whine.frequency, 300 * pitch + s.cruise * 760 + s.boost * 160 + s.fold * 900, 0.2);
    set(h.whineGain.gain, (s.cruise * 0.016 + s.thrust * 0.005 + s.fold * 0.02) * near);
    this.windPhase += s.dt;
    const gust = 0.6 + 0.4 * Math.sin(this.windPhase * 0.4) * Math.sin(this.windPhase * 0.17 + 1);
    set(h.wind.gain, s.wind * 0.3 * gust, 0.5);
    set(h.windFilter.frequency, 340 + 420 * gust, 0.5);
    set(h.laser.frequency, 90 + s.laser * 210, 0.04);
    set(h.laserGain.gain, s.laser ? 0.05 + s.laser * 0.05 : 0, 0.03);
  }

  quiet(): void {
    this.engine({
      thrust: 0,
      hover: 0,
      boost: 0,
      cruise: 0,
      fold: 0,
      heat: 0,
      wind: 0,
      laser: 0,
      size: 0,
      inside: 1,
      outside: 999,
      dt: 0,
    });
  }

  // ----------------------------------------------------------------- effects

  play(sound: Sound, gain = 1, pan = 0): void {
    const c = this.context;
    if (!c || c.state !== 'running' || gain < 0.01) return;
    const out = c.createGain();
    out.gain.value = gain;
    const p = c.createStereoPanner();
    p.pan.value = pan;
    out.connect(p);
    p.connect(INTERFACE.has(sound) ? this.uiBus : this.effectBus);
    if (!INTERFACE.has(sound) && !sound.startsWith('step')) p.connect(this.room);
    const t = c.currentTime;
    const tone = (
      type: OscillatorType,
      from: number,
      to: number,
      len: number,
      level: number,
      delay = 0,
      attack = 0.003,
    ) => {
      const o = c.createOscillator();
      const g = c.createGain();
      o.type = type;
      o.frequency.setValueAtTime(from, t + delay);
      o.frequency.exponentialRampToValueAtTime(Math.max(1, to), t + delay + len);
      g.gain.setValueAtTime(0.0001, t + delay);
      g.gain.linearRampToValueAtTime(level, t + delay + attack);
      g.gain.exponentialRampToValueAtTime(0.0001, t + delay + len);
      o.connect(g).connect(out);
      o.start(t + delay);
      o.stop(t + delay + len + 0.02);
    };
    const hiss = (
      type: BiquadFilterType,
      from: number,
      to: number,
      len: number,
      level: number,
      delay = 0,
      q = 0.8,
      attack = 0.002,
    ) => {
      const s = c.createBufferSource();
      s.buffer = this.noise;
      s.loop = true;
      const f = c.createBiquadFilter();
      f.type = type;
      f.Q.value = q;
      f.frequency.setValueAtTime(from, t + delay);
      f.frequency.exponentialRampToValueAtTime(Math.max(20, to), t + delay + len);
      const g = c.createGain();
      g.gain.setValueAtTime(0.0001, t + delay);
      g.gain.linearRampToValueAtTime(level, t + delay + attack);
      g.gain.exponentialRampToValueAtTime(0.0001, t + delay + len);
      s.connect(f).connect(g).connect(out);
      s.start(t + delay, Math.random() * 1.5);
      s.stop(t + delay + len + 0.02);
    };
    const r = 1 + (Math.random() - 0.5) * 0.08;
    switch (sound) {
      case 'gun':
        tone('square', 880 * r, 120, 0.11, 0.13);
        tone('sine', 190 * r, 48, 0.13, 0.4);
        hiss('bandpass', 3600, 700, 0.09, 0.3);
        break;
      case 'enemyGun':
        tone('sawtooth', 560 * r, 90, 0.16, 0.22);
        hiss('bandpass', 1800, 400, 0.12, 0.3);
        break;
      case 'hit':
        tone('triangle', 1750, 1250, 0.05, 0.4);
        break;
      case 'shieldHit':
        tone('sine', 520 * r, 180, 0.3, 0.34);
        hiss('bandpass', 5200, 1600, 0.22, 0.3, 0, 4);
        break;
      case 'hullHit':
        tone('square', 130 * r, 42, 0.2, 0.36);
        hiss('lowpass', 2600, 200, 0.26, 0.8);
        break;
      case 'boom':
        tone('sine', 92, 24, 1.5, 0.9);
        hiss('lowpass', 1900, 70, 1.9, 1.1);
        hiss('bandpass', 4200, 600, 0.35, 0.5);
        break;
      case 'missile':
        hiss('bandpass', 700, 2600, 0.9, 0.7, 0, 1.4, 0.05);
        tone('sawtooth', 90, 230, 0.7, 0.15, 0, 0.08);
        break;
      case 'locked':
        for (let i = 0; i < 3; i++) tone('square', 1480, 1480, 0.055, 0.13, i * 0.08);
        break;
      case 'overheat':
        hiss('highpass', 5200, 1800, 0.9, 0.35, 0, 0.7, 0.03);
        tone('square', 210, 160, 0.4, 0.13);
        break;
      case 'crash':
        tone('triangle', 84, 30, 0.6, 0.9);
        hiss('lowpass', 1500, 120, 0.6, 1);
        tone('square', 317, 288, 0.32, 0.09);
        break;
      case 'crack':
        hiss('bandpass', 2400, 500, 0.22, 0.9);
        tone('sine', 150, 46, 0.35, 0.7);
        for (const [i, f] of [784, 988, 1319].entries())
          tone('sine', f, f, 0.5, 0.14, 0.05 + i * 0.05);
        break;
      case 'crackWeak':
        hiss('bandpass', 1400, 300, 0.25, 0.7);
        tone('sine', 120, 50, 0.3, 0.5);
        break;
      case 'pickup':
        tone('sine', 620, 940, 0.14, 0.3);
        tone('sine', 940, 1250, 0.2, 0.22, 0.09);
        break;
      case 'gear':
        tone('sawtooth', 70, 118, 1.3, 0.12, 0, 0.1);
        hiss('bandpass', 420, 720, 1.3, 0.2, 0, 2, 0.1);
        tone('triangle', 96, 60, 0.2, 0.6, 1.32);
        break;
      case 'land':
        tone('triangle', 74, 34, 0.5, 0.9);
        hiss('lowpass', 900, 120, 0.9, 0.5);
        break;
      case 'takeoff':
        hiss('bandpass', 240, 1100, 1.4, 0.6, 0, 0.8, 0.3);
        tone('sawtooth', 44, 96, 1.2, 0.16, 0, 0.3);
        break;
      case 'spool':
        tone('sawtooth', 55, 440, 2.8, 0.1, 0, 0.8);
        tone('sine', 110, 1320, 2.8, 0.13, 0, 1.2);
        hiss('bandpass', 300, 5200, 2.8, 0.25, 0, 3, 1.8);
        break;
      case 'fold':
      case 'jump':
        tone('sine', 220, 28, 1.6, 0.9);
        hiss('lowpass', 6500, 160, 2.2, 0.9);
        tone('sawtooth', 660, 55, 1.1, 0.16);
        break;
      case 'arrive':
        tone('sine', 46, 140, 0.35, 0.8);
        hiss('lowpass', 400, 5200, 0.45, 0.6, 0, 0.8, 0.3);
        tone('sine', 140, 38, 0.9, 0.6, 0.36);
        break;
      case 'cruiseOn':
        tone('sawtooth', 82, 330, 0.9, 0.12, 0, 0.2);
        hiss('bandpass', 400, 3200, 0.9, 0.4, 0, 1.4, 0.4);
        break;
      case 'cruiseOff':
        tone('sawtooth', 330, 62, 0.8, 0.12);
        hiss('bandpass', 2600, 260, 0.8, 0.4);
        break;
      case 'click':
        tone('square', 1250, 900, 0.03, 0.14);
        hiss('highpass', 5000, 5000, 0.02, 0.2);
        break;
      case 'hover':
        tone('sine', 2100, 1900, 0.025, 0.07);
        break;
      case 'open':
        tone('triangle', 220, 440, 0.12, 0.24);
        tone('triangle', 660, 660, 0.16, 0.1, 0.05);
        break;
      case 'close':
        tone('triangle', 440, 220, 0.12, 0.22);
        break;
      case 'confirm':
        tone('square', 659, 659, 0.06, 0.1);
        tone('square', 988, 988, 0.12, 0.1, 0.06);
        break;
      case 'deny':
        tone('square', 196, 185, 0.1, 0.14);
        tone('square', 147, 139, 0.18, 0.14, 0.1);
        break;
      case 'trade':
        tone('sine', 880, 880, 0.07, 0.2);
        tone('sine', 1175, 1175, 0.14, 0.2, 0.06);
        break;
      case 'reward':
        for (const [i, f] of [440, 523, 659, 988].entries())
          tone('triangle', f, f, 0.42, 0.2, i * 0.09);
        break;
      case 'notice':
        tone('sine', 988, 988, 0.09, 0.14);
        break;
      case 'warn':
        tone('square', 440, 440, 0.08, 0.1);
        tone('square', 440, 440, 0.08, 0.1, 0.14);
        break;
      case 'alert':
        for (let i = 0; i < 3; i++) tone('sawtooth', 620, 390, 0.13, 0.15, i * 0.16);
        break;
      case 'death':
        tone('sawtooth', 220, 27, 3, 0.2);
        hiss('lowpass', 2400, 60, 3, 0.7);
        break;
      case 'seat':
        hiss('bandpass', 900, 300, 0.2, 0.3);
        tone('triangle', 110, 80, 0.12, 0.4, 0.12);
        break;
      case 'step':
        tone('triangle', 130 * r, 60, 0.07, 0.5);
        hiss('bandpass', 2100 * r, 900, 0.05, 0.25);
        break;
      case 'stepSoft':
        hiss('lowpass', 900 * r, 260, 0.13, 0.6);
        break;
    }
    setTimeout(() => {
      out.disconnect();
      p.disconnect();
    }, 4500);
  }
}
