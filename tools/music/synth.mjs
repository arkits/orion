/** A small offline synthesiser. Everything Orion's soundtrack is made of. */
export const RATE = 44100;
const TAU = Math.PI * 2;

export class Buffer2 {
  constructor(seconds) {
    this.n = Math.ceil(seconds * RATE);
    this.l = new Float32Array(this.n);
    this.r = new Float32Array(this.n);
  }
  add(other, gain = 1) {
    for (let i = 0; i < Math.min(this.n, other.n); i++) {
      this.l[i] += other.l[i] * gain;
      this.r[i] += other.r[i] * gain;
    }
    return this;
  }
}

/** Repeatable randomness, so a rebuild gives the same record. */
export function random(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const midi = (n) => 440 * 2 ** ((n - 69) / 12);

/** Note name such as `A2` or `F#3` to a MIDI number. */
export function note(name) {
  const m = /^([A-G])([#b]?)(-?\d)$/.exec(name);
  const base = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[m[1]];
  return base + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0) + (Number(m[3]) + 1) * 12;
}

/** State-variable filter that stays stable under fast sweeps. */
export class Filter {
  constructor() {
    this.a = 0;
    this.b = 0;
    this.low = this.band = this.high = 0;
  }
  run(x, cutoff, res) {
    const g = Math.tan((Math.PI * Math.min(cutoff, RATE * 0.45)) / RATE);
    const k = 2 - 1.97 * res;
    const a1 = 1 / (1 + g * (g + k));
    const v3 = x - this.b;
    const v1 = a1 * this.a + g * a1 * v3;
    const v2 = this.b + g * v1;
    this.a = 2 * v1 - this.a;
    this.b = 2 * v2 - this.b;
    this.low = v2;
    this.band = v1;
    this.high = x - k * v1 - v2;
    return v2;
  }
}

/** Band-limited saw step. */
const blep = (t, dt) => {
  if (t < dt) {
    t /= dt;
    return t + t - t * t - 1;
  }
  if (t > 1 - dt) {
    t = (t - 1) / dt;
    return t * t + t + t + 1;
  }
  return 0;
};

const adsr = (t, len, a, d, s, r) => {
  if (t < 0) return 0;
  const on = t < a ? t / a : s + (1 - s) * Math.exp(-(t - a) / d);
  if (t < len) return on;
  const at = len < a ? len / a : s + (1 - s) * Math.exp(-(len - a) / d);
  return at * Math.exp(-(t - len) / r);
};

/** Wide detuned saws through a slow filter. */
export function pad(out, start, len, notes, o = {}) {
  const {
    gain = 0.1,
    cutoff = 900,
    sweep = 600,
    res = 0.15,
    attack = 1.6,
    release = 1.8,
    rand = Math.random,
    spread = 0.9,
  } = o;
  const i0 = Math.floor(start * RATE);
  const n = Math.min(out.n - i0, Math.floor((len + release * 4) * RATE));
  for (const m of notes) {
    const voices = 6;
    for (let v = 0; v < voices; v++) {
      const f = midi(m) * 2 ** (((v - 2.5) * 5.2 + (rand() - 0.5) * 3) / 1200);
      let p = rand();
      const pan = 0.5 + (v / (voices - 1) - 0.5) * spread;
      const gl = Math.cos((pan * Math.PI) / 2) * gain;
      const gr = Math.sin((pan * Math.PI) / 2) * gain;
      const filter = new Filter();
      const lfo = 0.05 + rand() * 0.12;
      const lp = rand() * TAU;
      const dt = f / RATE;
      for (let i = 0; i < n; i++) {
        const t = i / RATE;
        p += dt;
        if (p > 1) p -= 1;
        const saw = 2 * p - 1 - blep(p, dt);
        const env = adsr(t, len, attack, 4, 0.8, release);
        const c = cutoff + sweep * (0.5 + 0.5 * Math.sin(TAU * lfo * t + lp)) * env;
        const y = filter.run(saw, c, res) * env;
        out.l[i0 + i] += y * gl;
        out.r[i0 + i] += y * gr;
      }
    }
  }
}

/** Acid line: one oscillator, a screaming filter, slides and accents. */
export function acid(out, start, stepLen, steps, o = {}) {
  const {
    gain = 0.2,
    cutoff = 240,
    env = 1900,
    res = 0.82,
    decay = 0.16,
    square = false,
    drive = 2.2,
    open = () => 1,
  } = o;
  const filter = new Filter();
  const filter2 = new Filter();
  let p = 0;
  let f = 0;
  let amp = 0;
  let sweep = 0;
  const total = Math.floor(steps.length * stepLen * RATE);
  const i0 = Math.floor(start * RATE);
  let held = null;
  for (let i = 0; i < total + RATE * 0.3 && i0 + i < out.n; i++) {
    const at = i / RATE / stepLen;
    const k = Math.floor(at);
    const s = k < steps.length ? steps[k] : null;
    const phase = at - k;
    if (s && s !== held) {
      held = s;
      if (!s.slide) {
        sweep = s.accent ? 1.5 : 1;
        if (f === 0) f = midi(s.n);
      }
    }
    if (!s) held = null;
    const gate = s && phase < (s.hold ? 1 : 0.62) ? 1 : 0;
    amp += (gate * (s?.accent ? 1.25 : 0.9) - amp) * (gate ? 0.02 : 0.004);
    if (s) f += (midi(s.n) - f) * (s.slide ? 0.0009 : 0.05);
    sweep *= Math.exp(-1 / RATE / (s?.accent ? decay * 1.5 : decay));
    const dt = f / RATE;
    p += dt;
    if (p > 1) p -= 1;
    let x = 2 * p - 1 - blep(p, dt);
    if (square) {
      const q = (p + 0.5) % 1;
      x = (x - (2 * q - 1 - blep(q, dt))) * 0.7;
    }
    const c = (cutoff + env * sweep * sweep) * open(i / RATE / (total / RATE));
    let y = filter.run(x, c, res);
    y = filter2.run(y, c * 1.3, 0.1);
    y = Math.tanh(y * drive) * amp * gain;
    out.l[i0 + i] += y;
    out.r[i0 + i] += y;
  }
}

/** Round low note with a touch of grit. */
export function sub(out, start, len, m, o = {}) {
  const { gain = 0.3, grit = 0.25, release = 0.05 } = o;
  const i0 = Math.floor(start * RATE);
  const f = midi(m);
  const n = Math.min(out.n - i0, Math.floor((len + release * 5) * RATE));
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    const e = adsr(t, len, 0.006, 0.5, 0.75, release);
    const s = Math.sin(TAU * f * t);
    const y = (s + grit * Math.tanh(3 * Math.sin(TAU * f * 2 * t + s))) * e * gain;
    out.l[i0 + i] += y;
    out.r[i0 + i] += y;
  }
}

/** Two-operator FM: bells, glass and plucks. */
export function fm(out, start, len, m, o = {}) {
  const {
    gain = 0.12,
    ratio = 3.5,
    index = 2.4,
    decay = 0.9,
    bite = 0.25,
    pan = 0.5,
    attack = 0.003,
    release = 0.4,
  } = o;
  const i0 = Math.floor(start * RATE);
  const f = midi(m);
  const n = Math.min(out.n - i0, Math.floor((len + decay * 5) * RATE));
  const gl = Math.cos((pan * Math.PI) / 2) * gain;
  const gr = Math.sin((pan * Math.PI) / 2) * gain;
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    const e =
      Math.min(1, t / attack) *
      Math.exp(-t / decay) *
      (t > len ? Math.exp(-(t - len) / release) : 1);
    if (t > 0.05 && e < 1e-4) break;
    const mod = Math.sin(TAU * f * ratio * t) * index * Math.exp(-t / (decay * bite));
    const y = Math.sin(TAU * f * t + mod) * e;
    out.l[i0 + i] += y * gl;
    out.r[i0 + i] += y * gr;
  }
}

/** Short filtered saw for arpeggios. */
export function pluck(out, start, m, o = {}) {
  const { gain = 0.1, cutoff = 2600, decay = 0.14, res = 0.4, pan = 0.5, detune = 7 } = o;
  const i0 = Math.floor(start * RATE);
  const n = Math.min(out.n - i0, Math.floor(decay * 7 * RATE));
  const gl = Math.cos((pan * Math.PI) / 2) * gain;
  const gr = Math.sin((pan * Math.PI) / 2) * gain;
  for (const cents of [-detune, detune]) {
    const f = midi(m) * 2 ** (cents / 1200);
    const dt = f / RATE;
    const filter = new Filter();
    let p = cents > 0 ? 0.33 : 0;
    for (let i = 0; i < n; i++) {
      const t = i / RATE;
      p += dt;
      if (p > 1) p -= 1;
      const e = Math.min(1, t / 0.002) * Math.exp(-t / decay);
      const y = filter.run(2 * p - 1 - blep(p, dt), 180 + cutoff * e * e, res) * e;
      out.l[i0 + i] += y * gl;
      out.r[i0 + i] += y * gr;
    }
  }
}

export function kick(out, start, o = {}) {
  const { gain = 0.9, tune = 46, punch = 210, decay = 0.26, click = 0.25 } = o;
  const i0 = Math.floor(start * RATE);
  let p = 0;
  for (let i = 0; i < RATE * decay * 5 && i0 + i < out.n; i++) {
    const t = i / RATE;
    p += (tune + punch * Math.exp(-t / 0.022) + 900 * Math.exp(-t / 0.0025)) / RATE;
    const y =
      (Math.tanh(1.7 * Math.sin(TAU * p)) * Math.exp(-t / decay) +
        click * Math.exp(-t / 0.002) * Math.sin(i * 1.9)) *
      gain *
      Math.min(1, t / 0.0006);
    out.l[i0 + i] += y;
    out.r[i0 + i] += y;
  }
}

/** Filtered noise: hats, shakers, claps, wind and risers. */
export function noise(out, start, len, o = {}) {
  const {
    gain = 0.2,
    from = 8000,
    to = from,
    res = 0.2,
    mode = 'high',
    attack = 0.0008,
    decay = 0.05,
    pan = 0.5,
    rand = Math.random,
    wide = 0.3,
  } = o;
  const i0 = Math.floor(start * RATE);
  const n = Math.min(out.n - i0, Math.floor(len * RATE));
  const fl = new Filter();
  const fr = new Filter();
  const gl = Math.cos((pan * Math.PI) / 2) * gain * 1.4;
  const gr = Math.sin((pan * Math.PI) / 2) * gain * 1.4;
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    const e = Math.min(1, t / attack) * (t > attack ? Math.exp(-(t - attack) / decay) : 1);
    const c = from * (to / from) ** (i / n);
    const a = rand() * 2 - 1;
    const b = a * (1 - wide) + (rand() * 2 - 1) * wide;
    fl.run(a, c, res);
    fr.run(b, c, res);
    out.l[i0 + i] += fl[mode] * e * gl;
    out.r[i0 + i] += fr[mode] * e * gr;
  }
}

export function clap(out, start, gain, rand) {
  for (const d of [0, 0.011, 0.023])
    noise(out, start + d, 0.02, {
      gain: gain * 0.7,
      from: 1500,
      mode: 'band',
      res: 0.5,
      decay: 0.006,
      rand,
    });
  noise(out, start + 0.03, 0.3, {
    gain,
    from: 1400,
    mode: 'band',
    res: 0.4,
    decay: 0.075,
    rand,
    wide: 0.8,
  });
}

/** Ping-pong echo, in place on a send. */
export function delay(input, time, feedback, tone = 3200) {
  const out = new Buffer2(input.n / RATE);
  const d = Math.floor(time * RATE);
  const fl = new Filter();
  const fr = new Filter();
  for (let i = d; i < input.n; i++) {
    const l = input.l[i - d] * 0.8 + input.r[i - d] * 0.2 + out.r[i - d] * feedback;
    const r = out.l[i - d] * feedback + input.r[i - d] * 0.15;
    out.l[i] = fl.run(l, tone, 0) - 0;
    out.r[i] = fr.run(r, tone, 0);
  }
  return out;
}

/** Eight-line feedback network with slow modulation: large, dark and smooth. */
export function reverb(input, o = {}) {
  const { seconds = 4, damping = 3800, predelay = 0.02, low = 160 } = o;
  const out = new Buffer2(input.n / RATE);
  const lens = [1557, 1871, 2243, 2659, 3109, 3607, 4129, 4783].map((v) => Math.floor(v * 1.35));
  const lines = lens.map((n) => new Float32Array(n + 64));
  const heads = lens.map(() => 0);
  const damp = lens.map(() => 0);
  const gains = lens.map((n) => 10 ** ((-3 * n) / RATE / seconds));
  const dc = Math.exp((-TAU * damping) / RATE);
  const pre = Math.floor(predelay * RATE);
  const hl = new Filter();
  const hr = new Filter();
  const v = new Float64Array(8);
  for (let i = 0; i < input.n; i++) {
    const xl = i >= pre ? input.l[i - pre] : 0;
    const xr = i >= pre ? input.r[i - pre] : 0;
    let sum = 0;
    for (let k = 0; k < 8; k++) {
      const line = lines[k];
      const size = line.length;
      const mod = 20 * (1 + Math.sin((i / RATE) * (0.31 + k * 0.07) * TAU + k));
      const at = (heads[k] - lens[k] + mod + size * 2) % size;
      const j = Math.floor(at);
      const f = at - j;
      const y = line[j] * (1 - f) + line[(j + 1) % size] * f;
      damp[k] = y * (1 - dc) + damp[k] * dc;
      v[k] = damp[k] * gains[k];
      sum += v[k];
    }
    sum *= 0.25;
    for (let k = 0; k < 8; k++) {
      const line = lines[k];
      line[heads[k]] = (k & 1 ? xr : xl) * 0.4 + (v[k] - sum);
      heads[k] = (heads[k] + 1) % line.length;
    }
    const l = v[0] - v[2] + v[4] - v[6];
    const r = v[1] - v[3] + v[5] - v[7];
    hl.run(l, low, 0);
    hr.run(r, low, 0);
    out.l[i] = hl.high * 0.8;
    out.r[i] = hr.high * 0.8;
  }
  return out;
}

/** Pumps a buffer down on every kick. */
export function duck(buffer, times, depth = 0.7, release = 0.2) {
  let k = 0;
  const sorted = [...times].sort((a, b) => a - b);
  for (let i = 0; i < buffer.n; i++) {
    const t = i / RATE;
    while (k + 1 < sorted.length && sorted[k + 1] <= t) k++;
    const since = t - (sorted[k] ?? 1e9);
    if (since < 0 || since > release * 5) continue;
    const g = 1 - depth * Math.exp(-since / release) * Math.min(1, since / 0.004 + 0.2);
    buffer.l[i] *= g;
    buffer.r[i] *= g;
  }
  return buffer;
}

/** Gentle limiter and level, then 16-bit WAV bytes. */
export function master(buffer, target = 0.9, drive = 1.15) {
  let peak = 0;
  const hl = new Filter();
  const hr = new Filter();
  const shelves = [0, 1].map(() => [new Filter(), new Filter()]);
  for (let i = 0; i < buffer.n; i++) {
    hl.run(buffer.l[i], 26, 0);
    hr.run(buffer.r[i], 26, 0);
    // Tilt: a little less boom, a little more air.
    const [l, r] = [hl.high, hr.high].map((x, k) => {
      const lo = shelves[k][0].run(x, 120, 0);
      shelves[k][1].run(x, 2600, 0);
      return x - lo * 0.28 + shelves[k][1].high * 0.85;
    });
    buffer.l[i] = Math.tanh(l * drive);
    buffer.r[i] = Math.tanh(r * drive);
    peak = Math.max(peak, Math.abs(buffer.l[i]), Math.abs(buffer.r[i]));
  }
  const g = target / peak;
  const bytes = Buffer.alloc(44 + buffer.n * 4);
  bytes.write('RIFF', 0);
  bytes.writeUInt32LE(36 + buffer.n * 4, 4);
  bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(2, 22);
  bytes.writeUInt32LE(RATE, 24);
  bytes.writeUInt32LE(RATE * 4, 28);
  bytes.writeUInt16LE(4, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36);
  bytes.writeUInt32LE(buffer.n * 4, 40);
  for (let i = 0; i < buffer.n; i++) {
    bytes.writeInt16LE(Math.round(buffer.l[i] * g * 32767), 44 + i * 4);
    bytes.writeInt16LE(Math.round(buffer.r[i] * g * 32767), 46 + i * 4);
  }
  return bytes;
}
