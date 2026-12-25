import { Rng, hash32 } from '../core/rng.ts';
import { asset, fetchGzip } from '../core/fetch.ts';
import { SUN, armStrength, starDensity } from './density.ts';
import { spectralFromTeff } from './startypes.ts';
import type { SpectralClass, StarRef } from './types.ts';

/** Letter, semi-major axis (AU), radius (Earths, 0 unknown), mass (Earths, 0 unknown), eccentricity. */
export type ExoplanetRow = [string, number, number, number, number];

export const SECTOR = 20;
export const SOL_ID = 'sol';
export const SGR_A_ID = 'sgra';

const SOL: StarRef = {
  id: SOL_ID,
  name: 'Sol',
  pos: SUN,
  mag: 4.83,
  teff: 5772,
  spectral: 'G',
  real: true,
};

const SGR_A: StarRef = {
  id: SGR_A_ID,
  name: 'Sagittarius A*',
  pos: [0, 0, 0],
  mag: -2,
  teff: 6000,
  spectral: 'X',
  real: true,
};

interface Generated {
  spectral: SpectralClass;
  teff: number;
  mag: number;
}

/** Present-day mass function, simplified to the classes a pilot can tell apart. */
const CLASSES: readonly { w: number; make: (r: Rng) => Generated }[] = [
  { w: 0.71, make: (r) => ({ spectral: 'M', teff: r.range(2500, 3700), mag: r.range(9, 15.5) }) },
  { w: 0.125, make: (r) => ({ spectral: 'K', teff: r.range(3800, 5150), mag: r.range(5.9, 8.8) }) },
  { w: 0.065, make: (r) => ({ spectral: 'G', teff: r.range(5250, 5950), mag: r.range(4.3, 5.8) }) },
  { w: 0.028, make: (r) => ({ spectral: 'F', teff: r.range(6050, 7400), mag: r.range(2.6, 4.2) }) },
  {
    w: 0.0075,
    make: (r) => ({ spectral: 'A', teff: r.range(7600, 9900), mag: r.range(0.6, 2.5) }),
  },
  {
    w: 0.0012,
    make: (r) => ({ spectral: 'B', teff: r.range(10500, 28000), mag: r.range(-4, 0.4) }),
  },
  {
    w: 0.00002,
    make: (r) => ({ spectral: 'O', teff: r.range(30500, 42000), mag: r.range(-6.2, -4) }),
  },
  {
    w: 0.004,
    make: (r) => ({ spectral: 'K', teff: r.range(3900, 4900), mag: r.range(-0.6, 1.8) }),
  },
  {
    w: 0.0004,
    make: (r) => ({ spectral: 'M', teff: r.range(3000, 3650), mag: r.range(-5.5, -1) }),
  },
  {
    w: 0.054,
    make: (r) => ({ spectral: 'D', teff: r.range(6600, 22000), mag: r.range(10.5, 14) }),
  },
  { w: 0.0008, make: (r) => ({ spectral: 'N', teff: 40000, mag: r.range(18, 21) }) },
];
const CLASS_WEIGHTS = CLASSES.map((c) => c.w);

export class Catalog {
  readonly count: number;
  /** Sun-relative light years, one array per axis. */
  readonly x: Float32Array;
  readonly y: Float32Array;
  readonly z: Float32Array;
  readonly hip: Uint32Array;
  readonly mag: Int16Array;
  readonly teff: Uint8Array;
  readonly names: Record<string, string>;
  readonly planets: Record<string, ExoplanetRow[]>;
  private grid = new Map<string, number[]>();
  private sectors = new Map<string, StarRef[]>();

  constructor(
    data: ArrayBuffer,
    extra: { names: Record<string, string>; planets: Record<string, ExoplanetRow[]> },
  ) {
    const n = new DataView(data).getUint32(0, true);
    this.count = n;
    let at = 4;
    const take = (bytes: number) => data.slice(at, (at += bytes));
    this.x = new Float32Array(take(n * 4));
    this.y = new Float32Array(take(n * 4));
    this.z = new Float32Array(take(n * 4));
    this.hip = new Uint32Array(take(n * 4));
    this.mag = new Int16Array(take(n * 2));
    this.teff = new Uint8Array(take(n));
    this.names = extra.names;
    this.planets = extra.planets;
    for (let i = 0; i < n; i++) {
      const key = this.gridKey(this.x[i]! + SUN[0], this.y[i]! + SUN[1], this.z[i]! + SUN[2]);
      const cell = this.grid.get(key);
      if (cell) cell.push(i);
      else this.grid.set(key, [i]);
    }
  }

  static async load(): Promise<Catalog> {
    const [bin, json] = await Promise.all([
      fetchGzip(asset('data/stars.bin')),
      fetchGzip(asset('data/stars.json.gz.bin')),
    ]);
    return new Catalog(bin, JSON.parse(new TextDecoder().decode(json)));
  }

  private gridKey(x: number, y: number, z: number): string {
    return `${Math.floor(x / SECTOR)},${Math.floor(y / SECTOR)},${Math.floor(z / SECTOR)}`;
  }

  real(i: number): StarRef {
    const teff = this.teff[i]! * 100;
    const mag = this.mag[i]! / 100;
    const hip = this.hip[i]!;
    return {
      id: `r:${i}`,
      name: this.names[i] ?? (hip ? `HIP ${hip}` : `ORN-R ${i}`),
      pos: [this.x[i]! + SUN[0], this.y[i]! + SUN[1], this.z[i]! + SUN[2]],
      mag,
      teff,
      spectral: spectralFromTeff(teff, mag),
      real: true,
    };
  }

  /** Every star in one 20 ly cube: catalogue stars plus the ones nobody has charted. */
  sector(sx: number, sy: number, sz: number): StarRef[] {
    const key = `${sx},${sy},${sz}`;
    const cached = this.sectors.get(key);
    if (cached) return cached;
    const stars: StarRef[] = (this.grid.get(key) ?? []).map((i) => this.real(i));
    if (sx === Math.floor(SUN[0] / SECTOR) && sy === Math.floor(SUN[1] / SECTOR) && sz === 0)
      stars.push(SOL);
    if (sx === 0 && sy === 0 && sz === 0) stars.push(SGR_A);

    const rng = new Rng(hash32(sx, sy, sz, 0x0410));
    const cx = (sx + 0.5) * SECTOR;
    const cy = (sy + 0.5) * SECTOR;
    const cz = (sz + 0.5) * SECTOR;
    const expected = starDensity(cx, cy, cz) * SECTOR ** 3;
    // The galactic core would need thousands per sector; the brightest are enough to fly by.
    const n = Math.min(160, Math.floor(expected + rng.next()));
    for (let i = 0; i < n; i++) {
      const pos: [number, number, number] = [
        (sx + rng.next()) * SECTOR,
        (sy + rng.next()) * SECTOR,
        (sz + rng.next()) * SECTOR,
      ];
      const made = CLASSES[rng.weighted(CLASS_WEIGHTS)]!.make(rng);
      const fromSun = Math.hypot(pos[0] - SUN[0], pos[1] - SUN[1], pos[2] - SUN[2]);
      // Near home the catalogue is complete, and anything visible to the eye is already in it.
      if (fromSun < 65) continue;
      if (made.mag + 5 * Math.log10(fromSun / 32.6) < 8.5) continue;
      stars.push({
        id: `p:${sx}:${sy}:${sz}:${i}`,
        name: sectorName(sx, sy, sz, i),
        pos,
        ...made,
        real: false,
      });
    }
    if (this.sectors.size > 6000) this.sectors.clear();
    this.sectors.set(key, stars);
    return stars;
  }

  near(pos: readonly number[], radius: number): StarRef[] {
    const out: StarRef[] = [];
    const lo = pos.map((v) => Math.floor((v - radius) / SECTOR));
    const hi = pos.map((v) => Math.floor((v + radius) / SECTOR));
    for (let x = lo[0]!; x <= hi[0]!; x++)
      for (let y = lo[1]!; y <= hi[1]!; y++)
        for (let z = lo[2]!; z <= hi[2]!; z++)
          for (const star of this.sector(x, y, z))
            if (starDistance(star.pos, pos) <= radius) out.push(star);
    return out;
  }

  byId(id: string): StarRef | null {
    if (id === SOL_ID) return SOL;
    if (id === SGR_A_ID) return SGR_A;
    const parts = id.split(':');
    if (parts[0] === 'r') {
      const i = Number(parts[1]);
      return i >= 0 && i < this.count ? this.real(i) : null;
    }
    const [sx, sy, sz] = parts.slice(1, 4).map(Number);
    return this.sector(sx!, sy!, sz!).find((s) => s.id === id) ?? null;
  }

  search(query: string, limit = 12): StarRef[] {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const formal = catalogName(q);
    const hits: { star: StarRef; score: number }[] = [];
    for (const s of [SOL, SGR_A])
      if (s.name.toLowerCase().includes(q))
        hits.push({ star: s, score: s.name.toLowerCase() === q ? -2 : -1 });
    for (const [index, name] of Object.entries(this.names)) {
      const n = name.toLowerCase();
      let at = n.indexOf(q);
      if (at < 0) at = n.indexOf(formal);
      if (at < 0) continue;
      const i = Number(index);
      const dist = Math.hypot(this.x[i]!, this.y[i]!, this.z[i]!);
      hits.push({
        star: this.real(i),
        score: (n === q || n === formal ? 0 : at === 0 ? 1 : 2) + dist / 1e5,
      });
    }
    return hits
      .sort((a, b) => a.score - b.score)
      .slice(0, limit)
      .map((h) => h.star);
  }

  planetsOf(star: StarRef): ExoplanetRow[] {
    return star.id.startsWith('r:') ? (this.planets[star.id.slice(2)] ?? []) : [];
  }
}

const GREEK =
  'alpha:alp beta:bet gamma:gam delta:del epsilon:eps zeta:zet eta:eta theta:the iota:iot kappa:kap lambda:lam mu:mu nu:nu xi:xi omicron:omi pi:pi rho:rho sigma:sig tau:tau upsilon:ups phi:phi chi:chi psi:psi omega:ome';
/** Genitives people type, to the abbreviations the catalogue uses. */
const CONSTELLATIONS =
  'andromedae:and aquarii:aqr aquilae:aql arae:ara arietis:ari aurigae:aur bootis:boo cancri:cnc capricorni:cap carinae:car cassiopeiae:cas centauri:cen cephei:cep ceti:cet columbae:col crucis:cru cygni:cyg delphini:del doradus:dor draconis:dra eridani:eri fornacis:for geminorum:gem gruis:gru herculis:her hydrae:hya hydri:hyi indi:ind leonis:leo leporis:lep librae:lib lupi:lup lyrae:lyr ophiuchi:oph orionis:ori pavonis:pav pegasi:peg persei:per phoenicis:phe pictoris:pic piscium:psc puppis:pup sagittarii:sgr scorpii:sco sculptoris:scl serpentis:ser tauri:tau trianguli:tri tucanae:tuc velorum:vel virginis:vir volantis:vol';
const WORDS = new Map(
  `${GREEK} ${CONSTELLATIONS}`.split(' ').map((w) => w.split(':') as [string, string]),
);
/** Stars the catalogue lists only under their proper names. */
const ALIASES: Record<string, string> = {
  'eps eri': 'ran',
  'alp cen': 'rigil kentaurus',
  'alpha cen': 'rigil kentaurus',
  '55 cnc': 'copernicus',
  '51 peg': 'helvetios',
  '47 uma': 'chalawan',
  '47 ursae majoris': 'chalawan',
  'ups and': 'titawin',
  'mu ara': 'cervantes',
  '40 eri': 'keid',
};

/** "Tau Ceti" as the catalogue spells it: "tau cet". */
function catalogName(typed: string): string {
  const gliese = /^(?:gliese|gj)\s*(\d+.*)$/.exec(typed);
  if (gliese) return `gl ${gliese[1]}`;
  const words = typed.split(/\s+/);
  const known = words.length > 1 && WORDS.has(words[words.length - 1]!);
  const q = known ? words.map((w) => WORDS.get(w) ?? w).join(' ') : typed;
  return ALIASES[q] ?? q;
}

export function starDistance(a: readonly number[], b: readonly number[]): number {
  return Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);
}

const ARM_CODES: Record<string, string> = {
  Perseus: 'PER',
  'Sagittarius-Carina': 'SGC',
  'Scutum-Centaurus': 'SCC',
  'Norma-Outer': 'NOR',
  'Orion Spur': 'ORI',
  'Galactic Bar': 'BAR',
};

function sectorName(sx: number, sy: number, sz: number, i: number): string {
  const arm = armStrength(sx * SECTOR, sz * SECTOR).name;
  const code = hash32(sx, sy, sz).toString(36).toUpperCase().padStart(7, '0').slice(-5);
  return `${ARM_CODES[arm] ?? 'ORN'} ${code.slice(0, 3)}-${code.slice(3)} ${i + 1}`;
}

export function regionName(pos: readonly number[]): string {
  const r = Math.hypot(pos[0]!, pos[2]!);
  if (r < 600) return 'Galactic Centre';
  const arm = armStrength(pos[0]!, pos[2]!);
  if (Math.abs(pos[1]!) > 3000) return 'Galactic Halo';
  if (r > 50000) return 'Outer Rim';
  if (arm.value < 0.25 && arm.name !== 'Galactic Bar') return 'Interarm Gulf';
  return arm.name === 'Galactic Bar' || arm.name === 'Orion Spur' ? arm.name : `${arm.name} Arm`;
}
