// Packs the public astronomy catalogues and planetary maps into runtime files.
// Usage: node tools/build-data.mjs <folder with the downloads>. Sources: docs/DATA.md
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import sharp from 'sharp';

const src = process.argv[2];
const file = (name) => join(src, name);
const LY = 3.261563777;

function parseCsv(text) {
  const rows = [];
  for (const line of text.split('\n')) {
    if (!line || line.startsWith('#')) continue;
    const cells = [];
    let cell = '';
    let quoted = false;
    for (const ch of line) {
      if (ch === '"') quoted = !quoted;
      else if (ch === ',' && !quoted) {
        cells.push(cell);
        cell = '';
      } else if (ch !== '\r') cell += ch;
    }
    cells.push(cell);
    rows.push(cells);
  }
  const head = rows.shift();
  return rows.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}

// J2000 equatorial to galactic, then to the game's Y-up frame (X to the core, Y to the north pole).
function toGame([x, y, z]) {
  const gx = -0.0548755604 * x - 0.8734370902 * y - 0.4838350155 * z;
  const gy = 0.4941094279 * x - 0.44482963 * y + 0.7469822445 * z;
  const gz = -0.867666149 * x - 0.1980763734 * y + 0.4559837762 * z;
  return [gx, gz, -gy];
}

function buildStars() {
  const stars = [];
  for (const r of parseCsv(readFileSync(file('hyg.csv'), 'utf8'))) {
    const dist = Number(r.dist);
    if (r.id === '0' || !(dist > 0) || dist >= 100000) continue;
    const pos = [Number(r.x), Number(r.y), Number(r.z)];
    const ci = r.ci === '' ? 0.8 : Number(r.ci);
    const teff = 4600 * (1 / (0.92 * ci + 1.7) + 1 / (0.92 * ci + 0.62));
    const greek =
      r.bayer && r.con ? `${r.bayer} ${r.con}` : r.flam && r.con ? `${r.flam} ${r.con}` : '';
    stars.push({
      pos,
      dist,
      mag: Number(r.absmag),
      teff,
      hip: Number(r.hip) || 0,
      name: r.proper || greek || (r.gl && dist < 30 ? r.gl.replace(/\s+/g, ' ') : ''),
    });
  }

  // Match exoplanet hosts to catalogue stars by direction and distance; add the rest.
  const cells = new Map();
  const key = (u) => `${Math.floor(u[0] * 60)},${Math.floor(u[1] * 60)},${Math.floor(u[2] * 60)}`;
  stars.forEach((s, i) => {
    s.dir = s.pos.map((v) => v / s.dist);
    const k = key(s.dir);
    if (!cells.has(k)) cells.set(k, []);
    cells.get(k).push(i);
  });
  const hosts = new Map();
  for (const p of parseCsv(readFileSync(file('exo.csv'), 'utf8'))) {
    if (!hosts.has(p.hostname)) hosts.set(p.hostname, []);
    hosts.get(p.hostname).push(p);
  }
  const planets = {};
  let matched = 0;
  for (const [host, list] of hosts) {
    const p = list[0];
    const ra = (Number(p.ra) * Math.PI) / 180;
    const dec = (Number(p.dec) * Math.PI) / 180;
    const dist = Number(p.sy_dist);
    const dir = [Math.cos(dec) * Math.cos(ra), Math.cos(dec) * Math.sin(ra), Math.sin(dec)];
    let best = -1;
    let bestAngle = dist < 15 ? 0.006 : 0.0012;
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++)
        for (let k = -1; k <= 1; k++)
          for (const s of cells.get(key(dir.map((v, a) => v + [i, j, k][a] / 60))) ?? []) {
            const angle = Math.hypot(...stars[s].dir.map((v, a) => v - dir[a]));
            if (angle < bestAngle && Math.abs(stars[s].dist / dist - 1) < 0.25) {
              best = s;
              bestAngle = angle;
            }
          }
    if (best < 0) {
      const teff = Number(p.st_teff) || 4500;
      const rad = Number(p.st_rad) || 0.8;
      best = stars.length;
      stars.push({
        pos: dir.map((v) => v * dist),
        dist,
        mag: 4.74 - 2.5 * Math.log10(rad * rad * (teff / 5772) ** 4),
        teff,
        hip: 0,
        name: host,
      });
    } else {
      matched++;
      if (!stars[best].name) stars[best].name = host;
    }
    planets[best] = list
      .map((q) => [
        q.pl_name.slice(host.length).trim() || 'b',
        Number(q.pl_orbsmax) ||
          Math.cbrt((Number(q.pl_orbper) / 365.25) ** 2 * (Number(q.st_mass) || 0.8)) ||
          0.1,
        Number(q.pl_rade) || 0,
        Number(q.pl_bmasse) || 0,
        Number(q.pl_orbeccen) || 0,
      ])
      .map((q) => q.map((v) => (typeof v === 'number' ? Number(v.toPrecision(4)) : v)))
      .sort((a, b) => a[1] - b[1]);
  }

  const n = stars.length;
  const buf = Buffer.alloc(4 + n * 19);
  buf.writeUInt32LE(n, 0);
  let o = 4;
  for (let axis = 0; axis < 3; axis++)
    for (const s of stars) o = buf.writeFloatLE(toGame(s.pos)[axis] * LY, o);
  for (const s of stars) o = buf.writeUInt32LE(s.hip, o);
  for (const s of stars) o = buf.writeInt16LE(Math.round(s.mag * 100), o);
  for (const s of stars)
    o = buf.writeUInt8(Math.max(20, Math.min(255, Math.round(s.teff / 100))), o);
  const names = {};
  stars.forEach((s, i) => s.name && (names[i] = s.name));
  writeFileSync('public/data/stars.bin', gzipSync(buf.subarray(0, o), { level: 9 }));
  writeFileSync(
    'public/data/stars.json.gz.bin',
    gzipSync(JSON.stringify({ names, planets }), { level: 9 }),
  );
  console.log(
    `${n} stars, ${hosts.size} planet hosts (${matched} matched to HYG), ${Object.keys(names).length} names`,
  );
}

// 16-bit elevation: quantised, predicted from the left and upper neighbours, gzipped.
function packHeights(name, w, h, step, sample) {
  const q = new Int16Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) q[y * w + x] = Math.round(sample(x, y) / step);
  const d = new Int16Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const a = x ? q[i - 1] : 0;
      const b = y ? q[i - w] : 0;
      const c = x && y ? q[i - w - 1] : 0;
      d[i] = q[i] - (x && y ? a + b - c : a + b);
    }
  // Split into byte planes, which compress far better.
  const bytes = Buffer.alloc(12 + w * h * 2);
  bytes.writeUInt32LE(w, 0);
  bytes.writeUInt32LE(h, 4);
  bytes.writeFloatLE(step, 8);
  for (let i = 0; i < d.length; i++) {
    const z = (d[i] << 1) ^ (d[i] >> 15);
    bytes[12 + i] = z & 255;
    bytes[12 + d.length + i] = (z >> 8) & 255;
  }
  const out = gzipSync(bytes, { level: 9 });
  writeFileSync(`public/planets/${name}.height.bin`, out);
  console.log(`${name} heights ${w}x${h}: ${(out.length / 1e6).toFixed(2)} MB`);
}

function resampler(get, sw, sh, w, h) {
  const kx = sw / w;
  const ky = sh / h;
  return (x, y) => {
    let sum = 0;
    let n = 0;
    for (let j = Math.floor(y * ky); j < Math.max(Math.floor(y * ky) + 1, (y + 1) * ky); j++)
      for (let i = Math.floor(x * kx); i < Math.max(Math.floor(x * kx) + 1, (x + 1) * kx); i++) {
        sum += get(Math.min(sw - 1, i), Math.min(sh - 1, j));
        n++;
      }
    return sum / n;
  };
}

function buildHeights() {
  // Output columns run from longitude -180 to +180, rows from north to south.
  const mars = readFileSync(file('mars16.img'));
  packHeights(
    'mars',
    2880,
    1440,
    12,
    resampler(
      (x, y) => mars.readInt16BE((y * 5760 + ((x + 2880) % 5760)) * 2),
      5760,
      2880,
      2880,
      1440,
    ),
  );
  const moon = readFileSync(file('moon16.img'));
  packHeights(
    'moon',
    2880,
    1440,
    12,
    resampler(
      (x, y) => moon.readInt16LE((y * 5760 + ((x + 2880) % 5760)) * 2) * 0.5,
      5760,
      2880,
      2880,
      1440,
    ),
  );

  // Classic NetCDF: altitude is the last variable, big-endian int16, rows south to north.
  const nc = readFileSync(file('etopo.nc'));
  const w = 5400 + 1;
  const h = 2700 + 1;
  const pad = nc.length - w * h * 2;
  const start = pad % 4 === 0 ? pad : pad - 2;
  const earth = (x, y) => nc.readInt16BE(start + ((h - 1 - y) * w + x) * 2);
  console.log(
    'earth check: Everest region',
    earth(Math.round((86.9 + 180) * 15), Math.round((90 - 27.95) * 15)),
    'mid Pacific',
    earth(300, 1350),
  );
  packHeights('earth', 4096, 2048, 14, resampler(earth, w, h, 4096, 2048));
}

async function buildColors() {
  const jobs = [
    ['8k_earth_daymap.jpg', 'earth', 4096, 82],
    ['8k_earth_clouds.jpg', 'earth_clouds', 4096, 60],
    ['8k_earth_nightmap.jpg', 'earth_night', 4096, 70],
    ['8k_mars.jpg', 'mars', 4096, 80],
    ['8k_moon.jpg', 'moon', 4096, 72],
    ['8k_mercury.jpg', 'mercury', 4096, 68],
    ['4k_venus_atmosphere.jpg', 'venus', 2048, 80],
    ['8k_jupiter.jpg', 'jupiter', 4096, 84],
    ['8k_saturn.jpg', 'saturn', 2048, 84],
    ['2k_uranus.jpg', 'uranus', 1024, 84],
    ['2k_neptune.jpg', 'neptune', 2048, 84],
  ];
  for (const [input, name, width, quality] of jobs) {
    const info = await sharp(file(input))
      .resize(width, width / 2)
      .webp({ quality })
      .toFile(`public/planets/${name}.webp`);
    console.log(`${name}: ${(info.size / 1e6).toFixed(2)} MB`);
  }
  const ring = await sharp(file('ring.png'))
    .resize(2048, 4, { fit: 'fill' })
    .webp({ quality: 90 })
    .toFile('public/planets/saturn_ring.webp');
  console.log(`saturn_ring: ${(ring.size / 1e3).toFixed(0)} kB`);
}

buildStars();
buildHeights();
await buildColors();
