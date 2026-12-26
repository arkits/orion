import type { Quaternion, Vector3 } from 'three';

export type SpectralClass = 'O' | 'B' | 'A' | 'F' | 'G' | 'K' | 'M' | 'L' | 'D' | 'N' | 'X';

/** A star as the galaxy knows it. Positions are galactocentric light years, Y toward galactic north. */
export interface StarRef {
  /** `r:<n>` for catalogue stars, `p:<x>:<y>:<z>:<i>` for generated ones. */
  id: string;
  name: string;
  pos: [number, number, number];
  /** Absolute visual magnitude. */
  mag: number;
  teff: number;
  spectral: SpectralClass;
  real: boolean;
}

export type BodyKind =
  | 'terran'
  | 'ocean'
  | 'desert'
  | 'barren'
  | 'lava'
  | 'ice'
  | 'toxic'
  | 'gas'
  | 'icegiant';

export interface AtmosphereParams {
  /** Thickness of the visible shell in metres. */
  height: number;
  /** Rayleigh scattering coefficients at the surface, per metre. */
  rayleigh: [number, number, number];
  rayleighScale: number;
  mie: number;
  mieScale: number;
  mieColor: [number, number, number];
  mieG: number;
  /** Ozone-like absorption, per metre. */
  absorb: [number, number, number];
  /** Surface pressure in atmospheres. */
  pressure: number;
}

export interface CloudParams {
  coverage: number;
  bottom: number;
  top: number;
  color: [number, number, number];
  /** Name of an equirectangular coverage map in public/planets. */
  map?: string;
  banding: number;
}

export interface Palette {
  low: [number, number, number];
  mid: [number, number, number];
  high: [number, number, number];
  rock: [number, number, number];
  snow: [number, number, number];
  water: [number, number, number];
}

export interface TerrainParams {
  kind: BodyKind;
  seed: number;
  radius: number;
  /** Peak relief in true metres, before `squash`. */
  relief: number;
  /** Size of every landform against the real thing. */
  squash: number;
  /** Radius before the game's scale, for reading real elevation maps. */
  trueRadius: number;
  /** Continental noise value that sits at sea level; no ocean when undefined. */
  seaLevel?: number;
  continents: number;
  mountains: number;
  craters: number;
  dunes: number;
  canyons: number;
  /** 0..1, how much of the surface can be snow or frost. */
  frost: number;
  vegetation: number;
  palette: Palette;
  /** Real elevation data in public/planets. */
  heightmap?: string;
  sites: SitePatch[];
  /** Passages worked out from `Body.courses` once the ground is known. */
  cuts?: CutParams[];
  /** Which way the star is, in body axes, for the shade inside cuts. */
  sun?: [number, number, number];
}

/** A canyon or a cave to fly through: where it starts, where it heads, and how far. */
export interface CourseSpec {
  id: string;
  name: string;
  kind: 'canyon' | 'cave';
  dir: [number, number, number];
  /** Radians from north, clockwise. */
  heading: number;
  /** Metres. */
  length: number;
  seed: number;
  /** Colour of the light the crystals give, in caves. */
  glow?: [number, number, number];
  /** Cut into ice, not rock. */
  ice?: boolean;
}

/** The same passage as the ground sees it: a line of points with a floor. */
export interface CutParams {
  kind: CourseSpec['kind'];
  seed: number;
  /** Unit directions, three numbers a point, evenly spaced. */
  dirs: number[];
  /** Metres above the reference radius, and metres from there up to the rim. */
  floor: number[];
  depth: number[];
  /** Metres between points. */
  step: number;
  /** Half the width of the floor, and the width of each wall. */
  half: number;
  wall: number;
  /** Stretches with rock overhead, in points along the line. */
  roofs: [from: number, to: number][];
  ice?: boolean;
}

/** An area levelled for a settlement. */
export interface SitePatch {
  dir: [number, number, number];
  radius: number;
  height: number;
}

export interface RingParams {
  inner: number;
  outer: number;
  color: [number, number, number];
  opacity: number;
  seed: number;
  map?: string;
}

export interface Settlement {
  id: string;
  name: string;
  dir: [number, number, number];
  economy: EconomyKind;
  seed: number;
}

export type EconomyKind =
  | 'mining'
  | 'refinery'
  | 'agricultural'
  | 'industrial'
  | 'hightech'
  | 'military'
  | 'frontier';

export interface Body {
  id: string;
  name: string;
  kind: BodyKind;
  parent: Body | null;
  /** Metres, at the game's scale. */
  radius: number;
  /** Kilograms. */
  mass: number;
  gravity: number;
  /** Metres from the parent (or star), at the game's scale. */
  orbit: number;
  period: number;
  temperature: number;
  /** System-space metres. */
  position: Vector3;
  /** Body-fixed axes to system axes. */
  rotation: Quaternion;
  landable: boolean;
  terrain: TerrainParams;
  atmosphere: AtmosphereParams | null;
  clouds: CloudParams | null;
  rings: RingParams | null;
  /** Equirectangular colour map in public/planets. */
  colorMap?: string;
  nightMap?: string;
  settlements: Settlement[];
  courses: CourseSpec[];
  real: boolean;
  blurb: string;
}

export interface Station {
  id: string;
  name: string;
  body: Body | null;
  position: Vector3;
  rotation: Quaternion;
  economy: EconomyKind;
  seed: number;
}

/** A place in deep space with rocks to mine. */
export interface AsteroidField {
  id: string;
  name: string;
  position: Vector3;
  radius: number;
  seed: number;
  richness: number;
}

export interface StarBody {
  name: string;
  spectral: SpectralClass;
  teff: number;
  radius: number;
  /** Solar luminosities. */
  luminosity: number;
  mass: number;
  color: [number, number, number];
  position: Vector3;
}

export interface StarSystem {
  star: StarRef;
  stars: StarBody[];
  bodies: Body[];
  stations: Station[];
  fields: AsteroidField[];
  /** Galactic axes to system axes, for drawing the sky. */
  skyRotation: Quaternion;
  /** 0 lawless .. 1 patrolled. */
  security: number;
  population: number;
}
