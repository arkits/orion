import {
  BufferAttribute,
  DoubleSide,
  Material,
  Mesh,
  MeshStandardMaterial,
  Vector3,
  type BufferGeometry,
  type Object3D,
  type Texture,
} from 'three';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { asset } from '../core/fetch.ts';
import type { PilotSidecar } from './pilot.ts';

export interface Anchor {
  pos: [number, number, number];
  dir?: [number, number, number];
  radius?: number;
  color?: string;
  intensity?: number;
}

export interface WalkArea {
  id: string;
  min: [number, number];
  max: [number, number];
  floor: number | [number, number];
  axis?: 'x' | 'z';
  height: number;
}

export interface ShipSidecar {
  id: string;
  bounds: { min: [number, number, number]; max: [number, number, number] };
  groundY: number;
  anchors: Record<string, Anchor>;
  ramp: { closedAngle: number };
  doors: Record<string, { slide: [number, number, number]; pos: [number, number, number] }>;
  walk: WalkArea[];
}

export interface Box {
  min: [number, number, number];
  max: [number, number, number];
}

export interface StationSidecar {
  hangar: Box;
  pads: { pos: [number, number, number]; radius: number }[];
  approach: { pos: [number, number, number] };
  collision: Box[];
}

const NAMES = [
  'mintaka',
  'mintaka_lod',
  'alnitak',
  'alnitak_lod',
  'alnilam',
  'alnilam_lod',
  'raider',
  'raider_lod',
  'station',
  'station_lod',
  'outpost',
  'rocks',
  'minerals',
  'props',
  'pilot',
  'pilot_lod',
] as const;
/** Other people's ships and the things found out there. The menu does not wait for them. */
const LATE = [
  'warden',
  'warden_lod',
  'shuttle',
  'shuttle_lod',
  'prospector',
  'prospector_lod',
  'freighter',
  'freighter_lod',
  'frontier',
  'cavern',
] as const;
export type ModelName = (typeof NAMES)[number] | (typeof LATE)[number];

/** Lights and bounce inside a closed space, where the sky must not reach. */
export const indoor = {
  uSkyInside: { value: 0.04 },
  uBounce: { value: new Vector3(0.12, 0.12, 0.13) },
};

/** Keeps the environment and sky light out of a material used for interiors. */
export function shelter(material: MeshStandardMaterial): MeshStandardMaterial {
  const m = material.clone();
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, indoor);
    shader.fragmentShader = `uniform float uSkyInside;\nuniform vec3 uBounce;\n${shader.fragmentShader.replace(
      '#include <lights_fragment_maps>',
      /* glsl */ `#include <lights_fragment_maps>
      #if defined( RE_IndirectDiffuse )
        irradiance = irradiance * uSkyInside + uBounce * (0.7 + 0.3 * geometryNormal.y);
      #endif
      #if defined( RE_IndirectSpecular )
        radiance = radiance * uSkyInside + uBounce * 0.35;
      #endif`,
    )}`;
  };
  m.customProgramCacheKey = () => 'shelter';
  return m;
}

/** Every model the game uses, loaded once and cloned per instance. */
export class Models {
  readonly ships: Record<string, ShipSidecar> = {};
  station!: StationSidecar;
  pilot!: PilotSidecar;
  private readonly scenes = new Map<ModelName, Object3D>();

  static async load(onProgress: (done: number) => void): Promise<Models> {
    const models = new Models();
    let done = 0;
    const tick = () => onProgress(++done / (NAMES.length + 6));
    const json = async <T>(name: string) => {
      const response = await fetch(asset(`models/${name}.json`));
      if (!response.ok) throw new Error(`${name}.json: HTTP ${response.status}`);
      const data = (await response.json()) as T;
      tick();
      return data;
    };
    await Promise.all([
      ...NAMES.map(async (name) => {
        await models.fetch(name);
        tick();
      }),
      ...['mintaka', 'alnitak', 'alnilam', 'raider'].map(async (name) => {
        models.ships[name] = await json<ShipSidecar>(name);
      }),
      json<StationSidecar>('station').then((s) => (models.station = s)),
      json<PilotSidecar>('pilot').then((p) => (models.pilot = p)),
    ]);
    return models;
  }

  private readonly loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  private late: Promise<void> | null = null;

  private async fetch(name: ModelName): Promise<void> {
    const { scene } = await this.loader.loadAsync(asset(`models/${name}.glb`));
    scene.traverse((o) => {
      if (o instanceof Mesh) prepare(o);
    });
    this.scenes.set(name, scene);
  }

  /** Brings in the rest. Each ship appears once all of it is there. */
  loadRest(): Promise<void> {
    this.late ??= (async () => {
      const ships = ['warden', 'shuttle', 'prospector', 'freighter'] as const;
      await Promise.all([
        this.fetch('frontier'),
        this.fetch('cavern'),
        ...ships.map(async (name) => {
          const [response] = await Promise.all([
            fetch(asset(`models/${name}.json`)),
            this.fetch(name),
            this.fetch(`${name}_lod`),
          ]);
          if (!response.ok) throw new Error(`${name}.json: HTTP ${response.status}`);
          const sidecar = (await response.json()) as ShipSidecar;
          // Without gear they rest on their skids.
          sidecar.groundY ??= sidecar.bounds.min[1];
          this.ships[name] = sidecar;
        }),
      ]);
    })().catch((error: unknown) => {
      // The next one to need them tries again.
      this.late = null;
      throw error;
    });
    return this.late;
  }

  has(name: ModelName): boolean {
    return this.scenes.has(name);
  }

  get(name: ModelName): Object3D {
    return this.scenes.get(name)!;
  }

  clone(name: ModelName): Object3D {
    return this.get(name).clone(true);
  }

  /** One named part of a kit such as `rocks` or `outpost`. */
  part(name: ModelName, node: string): Object3D {
    const found = this.get(name).getObjectByName(node);
    if (!found) throw new Error(`${name} has no part ${node}`);
    return found;
  }
}

function prepare(mesh: Mesh): void {
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  for (const m of list) {
    if (!(m instanceof MeshStandardMaterial)) continue;
    for (const t of [m.map, m.normalMap, m.roughnessMap, m.emissiveMap] as (Texture | null)[])
      if (t) t.anisotropy = 8;
    if (m.name === 'GLASS') {
      mesh.castShadow = false;
      m.transparent = true;
      m.depthWrite = false;
      m.side = DoubleSide;
      m.opacity = 0.05;
      // Sky reflections would fog the pilot's view, so keep a trace of them.
      m.onBeforeCompile = (shader) => {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <lights_fragment_maps>',
          '#include <lights_fragment_maps>\n#if defined( RE_IndirectSpecular )\nradiance *= 0.16;\n#endif',
        );
      };
      m.customProgramCacheKey = () => 'glass';
      m.roughness = 0.04;
      m.metalness = 0;
      m.envMapIntensity = 1;
      mesh.renderOrder = 4;
    }
    if (m.name.startsWith('SCREEN')) flatUv(mesh.geometry);
    if (/^(EMIT|NAV|SCREEN)/.test(m.name)) mesh.castShadow = false;
  }
}

/** Lays a flat panel's picture across it; the models ship without texture coordinates here. */
function flatUv(g: BufferGeometry): void {
  if (g.getAttribute('uv')) return;
  const pos = g.getAttribute('position');
  const n = new Vector3().fromBufferAttribute(g.getAttribute('normal') as BufferAttribute, 0);
  const right = new Vector3(0, 1, 0).cross(n).normalize();
  const up = n.clone().cross(right);
  const at = Array.from({ length: pos.count }, (_, i) => {
    const p = new Vector3().fromBufferAttribute(pos as BufferAttribute, i);
    return [p.dot(right), p.dot(up)] as const;
  });
  const range = (k: 0 | 1) => {
    const v = at.map((a) => a[k]);
    return [Math.min(...v), Math.max(...v)] as const;
  };
  const [u0, u1] = range(0);
  const [v0, v1] = range(1);
  const uv = new Float32Array(at.flatMap(([u, v]) => [(u - u0) / (u1 - u0), (v - v0) / (v1 - v0)]));
  g.setAttribute('uv', new BufferAttribute(uv, 2));
}

export function materialsOf(object: Object3D): Material[] {
  const out = new Set<Material>();
  object.traverse((o) => {
    if (o instanceof Mesh)
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) out.add(m);
  });
  return [...out];
}
