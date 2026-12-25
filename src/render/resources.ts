import {
  Data3DTexture,
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  RGBAFormat,
  RepeatWrapping,
  SRGBColorSpace,
  NoColorSpace,
  TextureLoader,
  UnsignedByteType,
  ClampToEdgeWrapping,
  type Texture,
} from 'three';
import { asset } from '../core/fetch.ts';
import type { TerrainTextures } from '../planet/material.ts';
import type { WorkerPool } from '../planet/pool.ts';

const loader = new TextureLoader();
const maps = new Map<string, Promise<Texture>>();

/** Equirectangular planet map from public/planets. */
export function loadMap(name: string, srgb: boolean): Promise<Texture> {
  let job = maps.get(name);
  if (!job) {
    job = loader.loadAsync(asset(`planets/${name}.webp`)).then((t) => {
      t.colorSpace = srgb ? SRGBColorSpace : NoColorSpace;
      t.wrapS = RepeatWrapping;
      t.wrapT = ClampToEdgeWrapping;
      t.anisotropy = 8;
      t.minFilter = LinearMipmapLinearFilter;
      t.needsUpdate = true;
      return t;
    });
    maps.set(name, job);
  }
  return job;
}

export async function makeCloudNoise(pool: WorkerPool, size = 64): Promise<Data3DTexture> {
  const data = await pool.run<Uint8Array<ArrayBuffer>>({ type: 'clouds', size });
  const t = new Data3DTexture(data, size, size, size);
  t.format = RGBAFormat;
  t.type = UnsignedByteType;
  t.wrapS = t.wrapT = t.wrapR = RepeatWrapping;
  t.minFilter = LinearMipmapLinearFilter;
  t.magFilter = LinearFilter;
  t.generateMipmaps = true;
  t.unpackAlignment = 4;
  t.needsUpdate = true;
  return t;
}

export async function makeGround(pool: WorkerPool, size = 1024): Promise<TerrainTextures> {
  const make = async (kind: 'rock' | 'soil') => {
    const data = await pool.run<Uint8Array<ArrayBuffer>>({ type: 'detail', size, kind });
    const t = new DataTexture(data, size, size, RGBAFormat, UnsignedByteType);
    t.wrapS = t.wrapT = RepeatWrapping;
    t.minFilter = LinearMipmapLinearFilter;
    t.magFilter = LinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 8;
    t.needsUpdate = true;
    return t;
  };
  const [rock, soil] = await Promise.all([make('rock'), make('soil')]);
  return { rock, soil };
}
