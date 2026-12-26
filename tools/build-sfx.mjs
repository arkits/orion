// Packs the sound effect takes in assets/sfx into two files with an index:
//   public/audio/effects.mp3   one-shots and voice lines, one after another
//   public/audio/loops.mp3     engine and ambience loops, padded on both sides
//   src/audio/sprites.json     where each one starts and how long it is
// Every take is trimmed, set to the loudness given in the manifest and limited.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const RATE = 44100;
const SRC = 'assets/sfx';
const manifest = JSON.parse(readFileSync(`${SRC}/manifest.json`, 'utf8'));
const temp = mkdtempSync(join(tmpdir(), 'sfx-'));

const db = (x) => 10 ** (x / 20);

function decode(name) {
  const out = execFileSync(
    'ffmpeg',
    ['-v', 'error', '-i', `${SRC}/${name}.mp3`, '-ac', '1', '-ar', `${RATE}`, '-f', 'f32le', '-'],
    { maxBuffer: 1e9 },
  );
  return new Float32Array(out.buffer.slice(out.byteOffset, out.byteOffset + out.length));
}

/** Boosts or cuts around a frequency: [Hz, dB, Q]. */
function shape(x, bands = []) {
  for (const [hz, gain, q] of bands) {
    const a = 10 ** (gain / 40);
    const w = (2 * Math.PI * hz) / RATE;
    const k = Math.sin(w) / (2 * q);
    const a0 = 1 + k / a;
    const c = -2 * Math.cos(w);
    x = biquad(x, (1 + k * a) / a0, c / a0, (1 - k * a) / a0, c / a0, (1 - k / a) / a0);
  }
  return x;
}

function biquad(x, b0, b1, b2, a1, a2) {
  const y = new Float32Array(x.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x[i];
    y2 = y1;
    y1 = v;
    y[i] = v;
  }
  return y;
}

/** The loudness curve from ITU BS.1770: a high shelf, then a low cut. */
function weigh(x) {
  const shelf = biquad(x, 1.53512486, -2.69169619, 1.19839281, -1.69065929, 0.73248077);
  return biquad(shelf, 1, -2, 1, -1.99004745, 0.99007225);
}

/** Loudest stretch of `window` seconds, in dB. */
function loudest(x, window) {
  const y = weigh(x);
  const n = Math.min(y.length, Math.round(window * RATE));
  let sum = 0;
  let best = 0;
  for (let i = 0; i < y.length; i++) {
    sum += y[i] * y[i];
    if (i >= n) sum -= y[i - n] * y[i - n];
    if (i >= n - 1) best = Math.max(best, sum / n);
  }
  return 10 * Math.log10(best + 1e-12);
}

/** Look-ahead limiter: peaks above the ceiling pull the level down smoothly. */
function limit(x, ceiling = 0.84) {
  const ahead = Math.round(RATE * 0.003);
  const need = new Float32Array(x.length).fill(1);
  for (let i = 0; i < x.length; i++) {
    const over = Math.abs(x[i]) / ceiling;
    if (over > 1)
      for (let j = Math.max(0, i - ahead); j <= i; j++) need[j] = Math.min(need[j], 1 / over);
  }
  let g = 1;
  for (let i = 0; i < x.length; i++) {
    g = need[i] < g ? Math.max(need[i], g - g * 0.03) : g + (1 - g) * 0.0006;
    x[i] = Math.max(-0.97, Math.min(0.97, x[i] * g));
  }
  return x;
}

function scale(x, level, window) {
  const g = db(level - loudest(x, window));
  return limit(x.map((v) => v * g));
}

/** Cuts silence off both ends, keeps at most `max` seconds and fades out. */
function trim(x, max) {
  let peak = 0;
  for (const v of x) peak = Math.max(peak, Math.abs(v));
  let a = 0;
  while (Math.abs(x[a]) < peak * 0.06) a++;
  a = Math.max(0, a - Math.round(RATE * 0.004));
  let b = x.length - 1;
  while (Math.abs(x[b]) < peak * 0.004) b--;
  b = Math.min(b + 1, a + Math.round(max * RATE));
  const y = x.slice(a, b);
  const fadeIn = Math.round(RATE * 0.002);
  const fadeOut = Math.min(y.length >> 1, Math.round(RATE * Math.min(0.5, max * 0.3)));
  for (let i = 0; i < fadeIn; i++) y[i] *= i / fadeIn;
  for (let i = 0; i < fadeOut; i++) y[y.length - 1 - i] *= (i / fadeOut) ** 1.5;
  return y;
}

/** Evens out slow swells, then folds the end over the start so it never clicks. */
function seamless(x) {
  const n = x.length;
  const half = Math.round(RATE * 0.35);
  const sum = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) sum[i + 1] = sum[i] + x[i] * x[i];
  const total = sum[n] / n;
  const flat = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = i - half;
    const b = i + half;
    let s = sum[Math.min(n, b)] - sum[Math.max(0, a)];
    if (a < 0) s += sum[n] - sum[n + a];
    if (b > n) s += sum[b - n];
    const g = Math.sqrt(total / (s / (2 * half) + total * 0.02));
    flat[i] = x[i] * Math.min(3, g);
  }
  const cross = Math.round(RATE * 0.5);
  const y = flat.slice(0, n - cross);
  for (let i = 0; i < cross; i++) {
    const t = i / cross;
    y[i] = flat[i] * Math.sqrt(t) + flat[n - cross + i] * Math.sqrt(1 - t);
  }
  return y;
}

/** Splits a reading into lines at its pauses. */
function lines(x) {
  const step = Math.round(RATE * 0.01);
  const out = [];
  let start = -1;
  let quiet = 0;
  for (let i = 0; i + step < x.length; i += step) {
    let p = 0;
    for (let j = i; j < i + step; j++) p = Math.max(p, Math.abs(x[j]));
    if (p > 0.0126) {
      if (start < 0) start = i;
      quiet = 0;
    } else if (start >= 0 && ++quiet > 35) {
      out.push(x.slice(Math.max(0, start - step * 2), i - (quiet - 12) * step));
      start = -1;
    }
  }
  if (start >= 0) out.push(x.slice(Math.max(0, start - step * 2)));
  return out;
}

function pack(parts, gap) {
  const chunks = [];
  let at = 0;
  const put = (x) => {
    chunks.push(x);
    at += x.length;
  };
  put(new Float32Array(Math.round(RATE * 0.1)));
  const places = parts.map((x) => {
    const place = [at / RATE, x.length / RATE].map((v) => Math.round(v * 1e5) / 1e5);
    put(x);
    put(new Float32Array(Math.round(RATE * gap)));
    return place;
  });
  const all = new Float32Array(at);
  let o = 0;
  for (const c of chunks) {
    all.set(c, o);
    o += c.length;
  }
  return { all, places };
}

function encode(x, file, rate) {
  const raw = join(temp, 'raw.f32');
  writeFileSync(raw, Buffer.from(x.buffer, x.byteOffset, x.byteLength));
  const args = `-v error -y -f f32le -ar ${RATE} -ac 1 -i ${raw} -c:a libmp3lame -b:a ${rate} ${file}`;
  execFileSync('ffmpeg', args.split(' '));
  console.log(file, (x.length / RATE).toFixed(1), 's');
}

const index = { sounds: {}, voice: {}, radio: {}, loops: {} };

const shots = [];
for (const [name, s] of Object.entries(manifest.sounds))
  for (const take of s.takes) {
    const x = scale(trim(shape(decode(take), s.eq), s.max), s.level, 0.12);
    shots.push({ to: (index.sounds[name] ??= []), x });
  }
const said = lines(decode(manifest.voice.take));
if (said.length !== manifest.voice.lines.length)
  throw new Error(`Found ${said.length} lines, expected ${manifest.voice.lines.length}`);
for (const [i, x] of said.entries()) {
  const to = (index.voice[manifest.voice.lines[i]] = []);
  shots.push({ to, x: scale(trim(x, 4), manifest.voice.level, 0.3), voice: true });
}
// Radio takes are cut by the word times that came with them.
for (const { take, level, cuts } of manifest.radio) {
  const x = decode(take);
  for (const [name, [a, b]] of Object.entries(cuts)) {
    const to = (index.radio[name] = []);
    const line = trim(x.slice(Math.round(a * RATE), Math.round(b * RATE)), 6);
    shots.push({ to, x: scale(line, level, 0.3), voice: true });
  }
}
const effects = pack(
  shots.map((s) => s.x),
  0.06,
);
for (const [i, s] of shots.entries())
  s.to.push(...(s.voice ? effects.places[i] : [effects.places[i]]));
encode(effects.all, 'public/audio/effects.mp3', '112k');

const pad = Math.round(RATE * 0.12);
const names = Object.keys(manifest.loops);
const loops = pack(
  names.map((name) => {
    const x = scale(
      seamless(shape(decode(manifest.loops[name].take), manifest.loops[name].eq)),
      manifest.loops[name].level,
      3,
    );
    const y = new Float32Array(x.length + pad * 2);
    y.set(x.subarray(x.length - pad), 0);
    y.set(x, pad);
    y.set(x.subarray(0, pad), pad + x.length);
    return y;
  }),
  0.02,
);
for (const [i, name] of names.entries()) {
  const [at, length] = loops.places[i];
  const p = pad / RATE;
  index.loops[name] = [at + p, length - p * 2].map((v) => Math.round(v * 1e5) / 1e5);
}
encode(loops.all, 'public/audio/loops.mp3', '128k');
writeFileSync('src/audio/sprites.json', `${JSON.stringify(index, null, 2)}\n`);
execFileSync('npx', ['oxfmt', 'src/audio/sprites.json']);
rmSync(temp, { recursive: true });
