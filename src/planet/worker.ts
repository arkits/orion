import type { TerrainParams } from '../galaxy/types.ts';
import { buildChunk } from './chunk.ts';
import { Heightmap } from './heightmap.ts';
import { buildRoof } from './roof.ts';
import { cloudNoise, detailTexture } from './textures.ts';
import { Terrain } from './terrain.ts';

export type WorkerRequest =
  | { type: 'world'; world: number; params: TerrainParams; heightmap: ArrayBuffer | null }
  | { type: 'drop'; world: number }
  | { type: 'chunk'; id: number; world: number; face: number; level: number; x: number; y: number }
  | { type: 'roof'; id: number; world: number; cut: number; roof: number; piece: number }
  | { type: 'clouds'; id: number; size: number }
  | { type: 'detail'; id: number; size: number; kind: 'rock' | 'soil' };

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
  postMessage(message: unknown, transfer?: Transferable[]): void;
};
const worlds = new Map<number, Terrain>();

scope.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const m = event.data;
  switch (m.type) {
    case 'world':
      worlds.set(m.world, new Terrain(m.params, m.heightmap ? new Heightmap(m.heightmap) : null));
      break;
    case 'drop':
      worlds.delete(m.world);
      break;
    case 'chunk': {
      const terrain = worlds.get(m.world);
      if (!terrain) {
        scope.postMessage({ id: m.id, result: null });
        break;
      }
      const c = buildChunk(terrain, m.face, m.level, m.x, m.y);
      scope.postMessage({ id: m.id, result: c }, [
        c.position.buffer,
        c.normal.buffer,
        c.color.buffer,
        c.cover.buffer,
        c.extra.buffer,
      ]);
      break;
    }
    case 'roof': {
      const terrain = worlds.get(m.world);
      const r = terrain ? buildRoof(terrain, m.cut, m.roof, m.piece) : null;
      scope.postMessage(
        { id: m.id, result: r },
        r
          ? [
              r.position.buffer,
              r.normal.buffer,
              r.color.buffer,
              r.cover.buffer,
              r.extra.buffer,
              r.index.buffer,
            ]
          : [],
      );
      break;
    }
    case 'clouds': {
      const result = cloudNoise(m.size);
      scope.postMessage({ id: m.id, result }, [result.buffer]);
      break;
    }
    case 'detail': {
      const result = detailTexture(m.size, m.kind);
      scope.postMessage({ id: m.id, result }, [result.buffer]);
      break;
    }
  }
};
