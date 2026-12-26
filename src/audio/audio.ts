import { asset } from '../core/fetch.ts';
import { SoundEffects, type EngineState, type Line, type Radio, type Sound } from './effects.ts';

export type { EngineState, Line, Radio, Sound };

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

interface Playing {
  track: Track;
  gain: GainNode;
  next: number;
  loop: number;
  sources: AudioBufferSourceNode[];
}

/** Music with beat-aligned cross-fades, and the buses every sound runs through. */
export class Audio {
  private context: AudioContext | null = null;
  private master!: GainNode;
  private musicBus!: GainNode;
  private effectBus!: GainNode;
  private uiBus!: GainNode;
  private voiceBus!: GainNode;
  private duck!: GainNode;
  private readonly buffers = new Map<Track, Promise<AudioBuffer | null>>();
  private now: Playing | null = null;
  private wanted: Track | null = null;
  private pending: { track: Track; since: number } | null = null;
  private epoch = 0;
  private levels = { master: 0.8, music: 0.7, effects: 0.8, interface: 0.7, voice: 0.8 };
  private readonly effects = new SoundEffects();

  /** Fetches the effects early, so the first click already has a sound. */
  preload(): void {
    void this.effects.load();
  }

  /** Browsers only allow sound after a click or key press. */
  unlock(): void {
    if (this.context) {
      if (this.context.state === 'suspended') void this.context.resume();
      return;
    }
    // A fixed rate, because the device's own can change under us, for one when headphones go in.
    const c = new AudioContext({ latencyHint: 'interactive', sampleRate: 44100 });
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
    this.voiceBus = bus();
    this.duck = c.createGain();
    this.duck.connect(this.musicBus);
    const effects = c.createGain();
    effects.connect(this.effectBus);
    this.effects.attach(c, {
      effects,
      ui: this.uiBus,
      voice: this.voiceBus,
      duck: this.duck,
    });
    void this.effects.load();
    this.epoch = c.currentTime + 0.1;
    this.volume(this.levels);
    if (this.wanted) {
      const t = this.wanted;
      this.wanted = null;
      this.music(t);
    }
  }

  volume(v: {
    master: number;
    music: number;
    effects: number;
    interface: number;
    voice: number;
  }): void {
    this.levels = v;
    if (!this.context) return;
    const t = this.context.currentTime;
    const set = (g: GainNode, x: number) => g.gain.setTargetAtTime(x * x, t, 0.05);
    set(this.master, v.master);
    set(this.musicBus, v.music);
    set(this.effectBus, v.effects);
    set(this.uiBus, v.interface);
    set(this.voiceBus, v.voice);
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
    gain.connect(this.duck);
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

  // ----------------------------------------------------------------- effects

  engine(s: EngineState): void {
    this.pump();
    this.effects.engine(s);
  }

  quiet(): void {
    this.engine({
      ship: 'mintaka',
      power: 0,
      thrust: 0,
      hover: 0,
      boost: 0,
      cruise: 0,
      fold: 0,
      heat: 0,
      wind: 0,
      rush: 0,
      laser: 0,
      charge: 0,
      jet: 0,
      hangar: 0,
      inside: false,
      outside: 0,
    });
  }

  play(sound: Sound, gain = 1, pan = 0, far = 0): void {
    this.effects.play(sound, gain, pan, far);
  }

  say(line: Line, urgent = false): void {
    this.effects.say(line, urgent);
  }

  radio(line: Radio, urgent = false): 'on' | 'busy' | 'off' {
    return this.effects.radio(line, urgent);
  }
}
