/**
 * Orion's soundtrack, written as code. Every track sits on one 124 BPM grid so
 * the game can cross-fade between them on the beat.
 *
 *   node tools/music/compose.mjs [track ...]
 *
 * Writes public/audio/<track>.mp3. Needs ffmpeg.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  Buffer2,
  acid,
  clap,
  delay,
  duck,
  fm,
  kick,
  master,
  noise,
  note,
  pad,
  pluck,
  random,
  reverb,
  sub,
} from './synth.mjs';

const BPM = 124;
const BEAT = 60 / BPM;
const BAR = BEAT * 4;
const S16 = BEAT / 4;
const TAIL = 7;

/** Buses shared by every track. */
function desk(bars) {
  const s = bars * BAR + TAIL;
  const b = () => new Buffer2(s);
  return { dry: b(), pump: b(), space: b(), echo: b(), drums: b(), kicks: [], length: s };
}
function mix(d, o = {}) {
  const {
    hall = 0.5,
    seconds = 4.5,
    echo = 0.5,
    feedback = 0.55,
    depth = 0.65,
    damping = 3800,
  } = o;
  const ech = delay(d.echo, S16 * 3, feedback);
  d.space.add(ech, 0.45);
  const wet = reverb(d.space, { seconds, damping });
  if (d.kicks.length) {
    duck(d.pump, d.kicks, depth);
    duck(wet, d.kicks, depth * 0.55);
  }
  return new Buffer2(d.length).add(d.dry).add(d.pump).add(d.drums).add(ech, echo).add(wet, hall);
}
const chord = (...names) => names.map(note);

const TRACKS = {
  /** Main menu: a machine room humming in A minor, opening up over a minute. */
  menu(rand) {
    const d = desk(32);
    const chords = [
      chord('A2', 'E3', 'G3', 'C4', 'B4'),
      chord('F2', 'C3', 'E3', 'A3', 'G4'),
      chord('D2', 'A2', 'F3', 'C4', 'E4'),
      chord('E2', 'B2', 'A3', 'D4', 'F4'),
    ];
    const roots = ['A1', 'F1', 'D1', 'E1'].map(note);
    for (let b = 0; b < 32; b += 4) {
      const c = chords[(b / 4) % 4];
      const p = new Buffer2(d.length);
      pad(p, b * BAR, 4 * BAR, c, {
        gain: 0.026,
        cutoff: 500 + b * 22,
        sweep: 900,
        attack: 1.2,
        rand,
      });
      d.pump.add(p);
      d.space.add(p, 0.5);
    }
    const riff = [0, null, 0, 12, null, 0, 7, null, 0, null, 10, 12, null, 3, null, 7];
    for (let b = 4; b < 32; b += 4) {
      const root = roots[(b / 4) % 4] + 12;
      const steps = [];
      for (let i = 0; i < 64; i++) {
        const v = riff[i % 16];
        steps.push(
          v === null || (i > 48 && rand() < 0.2)
            ? null
            : {
                n: root + v,
                accent: i % 16 === 3 || i % 16 === 10,
                slide: i % 16 === 11 || i % 16 === 6,
              },
        );
      }
      const a = new Buffer2(d.length);
      acid(a, b * BAR, S16, steps, {
        gain: 0.13,
        cutoff: 150 + b * 9,
        env: 500 + b * 55,
        res: 0.72,
      });
      d.pump.add(a);
      d.echo.add(a, 0.16);
    }
    for (let b = 0; b < 32; b++) {
      const t = b * BAR;
      const full = b >= 8 && b % 16 !== 15;
      for (let q = 0; q < 4; q++) {
        if (b >= 4 && !(b % 16 === 15 && q > 1)) {
          kick(d.drums, t + q * BEAT, { gain: b < 8 ? 0.45 : 0.62 });
          d.kicks.push(t + q * BEAT);
        }
        if (b >= 6)
          noise(d.drums, t + (q + 0.5) * BEAT, 0.2, { gain: 0.12, from: 7600, decay: 0.045, rand });
      }
      if (full) {
        for (const q of [1, 3]) {
          clap(d.drums, t + q * BEAT, 0.16, rand);
          clap(d.space, t + q * BEAT, 0.07, rand);
        }
        for (let i = 0; i < 16; i++)
          noise(d.drums, t + i * S16 + (i % 2 ? S16 * 0.12 : 0), 0.06, {
            gain: 0.03 + (i % 4 === 2 ? 0.03 : 0),
            from: 9800,
            decay: 0.014,
            pan: 0.35 + 0.3 * rand(),
            rand,
          });
      }
      if (b >= 4)
        for (const s of [0, 3, 6, 10])
          sub(d.pump, t + s * S16, S16 * 1.6, roots[Math.floor(b / 4) % 4] + 12, { gain: 0.2 });
    }
    // The three-note belt motif: three stars, slightly out of line.
    const motif = [
      [0, 'E5'],
      [3, 'G5'],
      [6.5, 'B5'],
      [16, 'E5'],
      [19, 'A5'],
      [22.5, 'C6'],
    ];
    for (let b = 8; b < 32; b += 4)
      for (const [s, n] of motif)
        for (const bus of [d.echo, d.space])
          fm(bus, b * BAR + s * S16, 0.4, note(n), {
            gain: 0.1,
            ratio: 2.01,
            index: 1.6,
            decay: 0.8,
            pan: 0.3 + 0.4 * rand(),
          });
    noise(d.space, 28 * BAR, 4 * BAR, {
      gain: 0.05,
      from: 300,
      to: 7000,
      mode: 'band',
      res: 0.6,
      attack: 4 * BAR - 0.1,
      decay: 0.1,
      rand,
    });
    return mix(d, { hall: 0.55, seconds: 4 });
  },

  /** Open space: no drums at first, a slow D dorian drift with glass on top. */
  calm(rand) {
    const d = desk(48);
    const chords = [
      chord('D2', 'A2', 'E3', 'F3', 'C4'),
      chord('Bb1', 'F2', 'D3', 'A3', 'E4'),
      chord('G1', 'D2', 'Bb2', 'F3', 'C4'),
      chord('A1', 'E2', 'D3', 'G3', 'B3'),
      chord('D2', 'A2', 'F3', 'G3', 'E4'),
      chord('C2', 'G2', 'E3', 'B3', 'D4'),
    ];
    chords.forEach((c, k) => {
      const p = new Buffer2(d.length);
      pad(p, k * 8 * BAR, 8 * BAR, c, {
        gain: 0.03,
        cutoff: 380,
        sweep: 700,
        attack: 4.5,
        release: 3.4,
        rand,
      });
      d.dry.add(p, 0.8);
      d.space.add(p, 0.9);
      sub(d.dry, k * 8 * BAR, 7.6 * BAR, c[0], { gain: 0.13, grit: 0.08, release: 1.2 });
    });
    const scale = ['D5', 'E5', 'F5', 'A5', 'B5', 'C6', 'E6'].map(note);
    let at = 2;
    let i = 3;
    while (at < 47 * 4) {
      i = Math.max(0, Math.min(scale.length - 1, i + Math.floor(rand() * 5) - 2));
      const pan = 0.15 + 0.7 * rand();
      fm(d.echo, at * BEAT, 0.5, scale[i], {
        gain: 0.075,
        ratio: 3.01,
        index: 1.1,
        decay: 1.5,
        pan,
      });
      fm(d.space, at * BEAT, 0.5, scale[i], {
        gain: 0.09,
        ratio: 3.01,
        index: 1.1,
        decay: 1.5,
        pan,
      });
      at += [1.5, 2, 3, 3.5, 4.5][Math.floor(rand() * 5)];
    }
    // A pulse arrives half way, far off, like another ship's engine.
    for (let b = 16; b < 48; b++) {
      const c = chords[Math.floor(b / 8)];
      const level = Math.min(1, (b - 16) / 8) * Math.min(1, (48 - b) / 4);
      for (let s = 0; s < 16; s++) {
        if (![0, 3, 6, 8, 11, 14].includes(s)) continue;
        const n = c[1 + ((s * 5 + b) % 4)] + 12;
        pluck(d.echo, b * BAR + s * S16, n, {
          gain: 0.04 * level,
          cutoff: 900 + 900 * Math.sin(b * 0.4) ** 2,
          decay: 0.16,
          pan: s % 2 ? 0.25 : 0.75,
        });
      }
      if (b % 2 === 0) {
        kick(d.space, b * BAR, { gain: 0.24 * level, tune: 40, punch: 60, click: 0 });
        kick(d.dry, b * BAR, { gain: 0.2 * level, tune: 40, punch: 60, click: 0 });
      }
    }
    return mix(d, { hall: 0.95, seconds: 8, echo: 0.6, feedback: 0.62, damping: 3000 });
  },

  /** On the ground: E minor, warmer, plucked, with a lot of air. */
  surface(rand) {
    const d = desk(48);
    const chords = [
      chord('E2', 'B2', 'G3', 'D4', 'F#4'),
      chord('C2', 'G2', 'E3', 'B3', 'D4'),
      chord('A1', 'E2', 'C3', 'G3', 'B3'),
      chord('B1', 'F#2', 'E3', 'A3', 'C#4'),
      chord('E2', 'B2', 'F#3', 'G3', 'D4'),
      chord('G1', 'D2', 'B2', 'F#3', 'A3'),
    ];
    chords.forEach((c, k) => {
      const p = new Buffer2(d.length);
      pad(p, k * 8 * BAR, 8 * BAR, c, {
        gain: 0.024,
        cutoff: 300,
        sweep: 480,
        attack: 3.2,
        release: 3,
        rand,
      });
      d.dry.add(p);
      d.space.add(p, 0.8);
      for (let b = 0; b < 8; b += 2)
        sub(d.dry, (k * 8 + b) * BAR, BAR * 1.6, c[0], { gain: 0.12, grit: 0.12, release: 0.6 });
    });
    const figure = [0, 2, 4, 3, 1, 4, 2, 3];
    for (let b = 0; b < 48; b++) {
      if (b % 8 === 7) continue;
      const c = chords[Math.floor(b / 8)];
      for (let s = 0; s < 8; s++) {
        if (rand() < 0.24) continue;
        const n = c[figure[(s + (b % 3)) % 8]] + 12;
        const g = 0.06 * (0.6 + 0.4 * rand());
        fm(d.dry, b * BAR + s * S16 * 2 + rand() * 0.008, 0.2, n, {
          gain: g,
          ratio: 1,
          index: 1.8,
          decay: 0.5,
          bite: 0.2,
          pan: 0.3 + s * 0.055,
        });
        fm(d.echo, b * BAR + s * S16 * 2, 0.2, n, {
          gain: g * 0.7,
          ratio: 1,
          index: 1.4,
          decay: 0.4,
          pan: 0.5,
        });
      }
      if (b >= 8) {
        noise(d.space, b * BAR + 2 * BEAT, 0.5, {
          gain: 0.05,
          from: 2300,
          mode: 'band',
          decay: 0.09,
          rand,
        });
        if (b % 2 === 0) kick(d.dry, b * BAR, { gain: 0.22, tune: 42, punch: 70, click: 0.03 });
        if (b % 4 === 3)
          kick(d.dry, b * BAR + BEAT * 2.5, { gain: 0.15, tune: 42, punch: 70, click: 0.03 });
      }
    }
    for (let b = 0; b < 48; b += 6)
      noise(d.space, b * BAR, 6 * BAR, {
        gain: 0.035,
        from: 350 + 300 * rand(),
        to: 500 + 600 * rand(),
        mode: 'band',
        res: 0.55,
        attack: 3 * BAR,
        decay: 1.6,
        wide: 0.9,
        rand,
      });
    return mix(d, { hall: 0.8, seconds: 6.5, echo: 0.55, feedback: 0.5, damping: 3400 });
  },

  /** Cruise and fold: a sixteenth-note engine that never sits down. */
  travel(rand) {
    const d = desk(32);
    const chords = [
      chord('A2', 'E3', 'B3', 'C4', 'G4'),
      chord('A2', 'F3', 'A3', 'C4', 'E4'),
      chord('A2', 'D3', 'A3', 'C4', 'F4'),
      chord('G2', 'D3', 'B3', 'E4', 'F#4'),
    ];
    for (let k = 0; k < 8; k++) {
      const c = chords[k % 4];
      const p = new Buffer2(d.length);
      pad(p, k * 4 * BAR, 4 * BAR, c, {
        gain: 0.024,
        cutoff: 700,
        sweep: 1500,
        attack: 0.9,
        release: 1.5,
        rand,
      });
      d.pump.add(p);
      d.space.add(p, 0.5);
    }
    const order = [0, 2, 3, 4, 2, 3, 1, 4, 3, 2, 4, 1, 3, 4, 2, 3];
    for (let b = 0; b < 32; b++) {
      const c = chords[Math.floor(b / 4) % 4];
      const open = 0.5 - 0.5 * Math.cos((b / 16) * Math.PI);
      for (let s = 0; s < 16; s++) {
        const n = c[order[s]] + (s % 8 > 4 ? 24 : 12);
        const pan = 0.5 + 0.36 * Math.sin((b * 16 + s) * 0.39);
        pluck(d.pump, b * BAR + s * S16, n, {
          gain: 0.055 * (s % 4 ? 0.75 : 1),
          cutoff: 900 + 3200 * open,
          decay: 0.1 + 0.07 * open,
          pan,
        });
        if (s % 3 === 0)
          pluck(d.echo, b * BAR + s * S16, n, { gain: 0.04, cutoff: 1800, decay: 0.1, pan });
      }
      for (let q = 0; q < 4; q++) {
        if (b % 16 < 14) {
          kick(d.drums, b * BAR + q * BEAT, { gain: 0.5 });
          d.kicks.push(b * BAR + q * BEAT);
        }
        for (const o of [0.5, 0.75])
          sub(d.pump, (b * 4 + q + o) * BEAT, S16 * 0.8, c[0] - 12, { gain: 0.2 });
        noise(d.drums, (b * 4 + q + 0.5) * BEAT, 0.2, {
          gain: 0.09,
          from: 8200,
          decay: 0.05,
          rand,
        });
      }
      if (b >= 8 && b % 4 !== 3)
        for (let s = 0; s < 16; s++)
          noise(d.drums, b * BAR + s * S16, 0.05, {
            gain: 0.035 * (s % 4 === 3 ? 1.5 : 1),
            from: 10500,
            decay: 0.012,
            pan: s % 2 ? 0.3 : 0.7,
            rand,
          });
      if (b % 8 === 7)
        noise(d.space, b * BAR, BAR, {
          gain: 0.09,
          from: 500,
          to: 9000,
          mode: 'band',
          res: 0.5,
          attack: BAR - 0.05,
          decay: 0.04,
          rand,
        });
    }
    return mix(d, { hall: 0.45, seconds: 3.4, echo: 0.5, depth: 0.7 });
  },

  /** Combat: E phrygian, two acid lines arguing over a broken kick. */
  combat(rand) {
    const d = desk(32);
    const E = note('E2');
    const a1 = [0, 0, 12, 0, 1, null, 0, 12, 0, 3, 0, null, 1, 0, 10, 12];
    const a2 = [null, 12, null, 13, null, 12, 15, null, 12, null, 10, null, 13, null, 12, 8];
    for (let k = 0; k < 8; k++) {
      const shift = [0, 0, 1, 0, 5, 3, 1, -2][k];
      const make = (seq, up) =>
        Array.from({ length: 64 }, (_, i) => {
          const v = seq[i % 16];
          return v === null
            ? null
            : {
                n: E + shift + v + up,
                accent: i % 16 === 2 || i % 7 === 0,
                slide: i % 16 === 7 || i % 16 === 14,
              };
        });
      const x = new Buffer2(d.length);
      acid(x, k * 4 * BAR, S16, make(a1, 0), {
        gain: 0.17,
        cutoff: 200 + k * 40,
        env: 1500 + k * 180,
        res: 0.8,
        drive: 3,
      });
      d.pump.add(x);
      d.echo.add(x, 0.1);
      if (k >= 2) {
        const y = new Buffer2(d.length);
        acid(y, k * 4 * BAR, S16, make(a2, 12), {
          gain: 0.075,
          cutoff: 500,
          env: 2600,
          res: 0.86,
          square: true,
          drive: 2.4,
          decay: 0.09,
        });
        d.pump.add(y);
        d.echo.add(y, 0.4);
      }
      const p = new Buffer2(d.length);
      pad(
        p,
        k * 4 * BAR,
        4 * BAR,
        [E + 12, E + 19, E + 25].map((n) => n + shift),
        { gain: 0.02, cutoff: 500, sweep: 1400, attack: 0.4, release: 0.8, rand },
      );
      d.pump.add(p);
      d.space.add(p, 0.5);
    }
    const kicks = [0, 3, 6, 8, 11, 14];
    for (let b = 0; b < 32; b++) {
      const t = b * BAR;
      const steps =
        b % 8 === 7
          ? [0, 2, 4, 6, 8, 9, 10, 11, 12, 13, 14, 15]
          : b % 2
            ? kicks
            : [0, 4, 8, 10, 12];
      for (const s of steps) {
        kick(d.drums, t + s * S16, { gain: 0.62, decay: 0.2, tune: 48 });
        d.kicks.push(t + s * S16);
      }
      for (const s of [4, 12]) {
        clap(d.drums, t + s * S16, 0.24, rand);
        clap(d.space, t + s * S16, 0.1, rand);
        noise(d.drums, t + s * S16, 0.2, {
          gain: 0.16,
          from: 210,
          mode: 'band',
          res: 0.75,
          decay: 0.05,
          rand,
        });
      }
      for (let s = 0; s < 16; s++)
        noise(d.drums, t + s * S16, 0.06, {
          gain: s % 4 === 2 ? 0.12 : 0.055,
          from: 8800,
          decay: s % 4 === 2 ? 0.05 : 0.016,
          pan: 0.4 + 0.2 * rand(),
          rand,
        });
      if (b % 4 === 0)
        for (const [s, n] of [
          [0, 25],
          [3, 24],
          [6, 31],
        ]) {
          for (const v of [0, 7, 12])
            pluck(d.space, t + s * S16, E + n + v - 12, { gain: 0.09, cutoff: 3600, decay: 0.2 });
          pluck(d.echo, t + s * S16, E + n, { gain: 0.09, cutoff: 3600, decay: 0.2 });
        }
    }
    return mix(d, { hall: 0.38, seconds: 2.4, echo: 0.42, depth: 0.55 });
  },
};

const wanted = process.argv.slice(2);
mkdirSync('public/audio', { recursive: true });
for (const [name, compose] of Object.entries(TRACKS)) {
  if (wanted.length && !wanted.includes(name)) continue;
  const t0 = performance.now();
  const wav = join(tmpdir(), `orion-${name}.wav`);
  writeFileSync(wav, master(compose(random(name.length * 7919 + 17))));
  const result = spawnSync(
    'ffmpeg',
    [
      '-y',
      '-loglevel',
      'error',
      '-i',
      wav,
      '-codec:a',
      'libmp3lame',
      '-b:a',
      '128k',
      `public/audio/${name}.mp3`,
    ],
    { stdio: 'inherit' },
  );
  if (result.status !== 0) throw new Error(`ffmpeg failed on ${name}`);
  rmSync(wav);
  console.log(name, `${Math.round(performance.now() - t0)} ms`);
}
