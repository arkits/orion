import {
  BufferAttribute,
  BufferGeometry,
  Group,
  Matrix3,
  Matrix4,
  Mesh,
  Quaternion,
  Sphere,
  Vector3,
  type ShaderMaterial,
  type Texture,
  type WebGLRenderer,
} from 'three';
import { asset, fetchGzip } from '../core/fetch.ts';
import type { Body } from '../galaxy/types.ts';
import { Air, cloudUniforms } from '../render/air.ts';
import { carveCourse, type Along, type Cut } from './course.ts';
import { chunkIndices, faceToDir, type ChunkData } from './chunk.ts';
import { Heightmap } from './heightmap.ts';
import { DETAIL_PERIOD, terrainMaterial, type TerrainTextures } from './material.ts';
import type { WorkerPool } from './pool.ts';
import { roofPieces, type RoofData } from './roof.ts';
import { Terrain } from './terrain.ts';

const heightmaps = new Map<string, Promise<ArrayBuffer>>();
let sharedIndex: BufferAttribute | null = null;
let nextWorld = 1;

const MORPH_TIME = 0.45;
/** Triangles wider than this many pixels are split; small ones cost far more than they show. */
const TRIANGLE_PIXELS = 6;
/** Depth in metres from which the bed no longer shows and the sea can be drawn coarsely. */
const SEA_DEPTH = -45;
/** Metres of level ground around the middle of a settlement. */
export const SITE_RADIUS = 210;

class Node {
  children: Node[] | null = null;
  mesh: Mesh<BufferGeometry, ShaderMaterial> | null = null;
  requested = false;
  readonly dir = { x: 0, y: 0, z: 0 };
  /** Body-space centre and bounding radius, refined once the mesh arrives. */
  cx: number;
  cy: number;
  cz: number;
  bound: number;
  readonly spacing: number;
  born = 0;
  lastUsed = 0;
  minHeight = 0;
  /** Nothing but deep water: flat, so it needs few triangles. */
  sea = false;

  constructor(
    readonly face: number,
    readonly level: number,
    readonly x: number,
    readonly y: number,
    radius: number,
    height: number,
  ) {
    const size = 2 / 2 ** level;
    faceToDir(face, -1 + (x + 0.5) * size, -1 + (y + 0.5) * size, this.dir);
    this.cx = this.dir.x * (radius + height);
    this.cy = this.dir.y * (radius + height);
    this.cz = this.dir.z * (radius + height);
    this.spacing = (size / 64) * radius * (Math.PI / 4);
    this.bound = this.spacing * 64 * 0.78;
  }
}

export interface PlanetFrame {
  /** Camera position in system metres. */
  camera: Vector3;
  cameraRotation: Quaternion;
  sunDir: Vector3;
  /** Unattenuated sunlight at the planet. */
  sunLight: Vector3;
  fill: Vector3;
  /** Radians per pixel. */
  pixelAngle: number;
  detail: number;
  time: number;
  dt: number;
}

export interface PlanetAssets {
  renderer: WebGLRenderer;
  pool: WorkerPool;
  textures: TerrainTextures;
  cloudNoise: Texture;
  loadMap: (name: string, srgb: boolean) => Promise<Texture>;
}

/** One world on screen: a cube-sphere quadtree of mesh chunks built in workers. */
export class Planet {
  readonly group = new Group();
  readonly terrain: Terrain;
  readonly air: Air | null;
  readonly cloudUniforms: ReturnType<typeof cloudUniforms> | null = null;
  private material: ShaderMaterial | null = null;
  private roots: Node[] = [];
  private world = nextWorld++;
  private ready = false;
  private disposed = false;
  private readonly local = new Vector3();
  private readonly inverse = new Quaternion();
  private readonly toView = new Matrix4();
  private wanted: { node: Node; score: number }[] = [];
  private inFlight = 0;
  private tick = 0;
  private maxLevel: number;
  private map: Heightmap | null = null;
  chunksShown = 0;

  private constructor(
    readonly body: Body,
    private readonly assets: PlanetAssets,
    map: ArrayBuffer | null,
  ) {
    this.map = map ? new Heightmap(map) : null;
    if (body.settlements.length && !body.terrain.sites.length) {
      // Settlements stand on ground levelled to the terrain's own height there.
      const raw = new Terrain(body.terrain, this.map);
      body.terrain.sites = body.settlements.map((s) => ({
        dir: s.dir,
        radius: SITE_RADIUS,
        height: Math.max(raw.hasSea ? 6 : -1e9, raw.raw(...s.dir, 40)),
      }));
    }
    if (body.courses.length && !body.terrain.cuts) {
      const raw = new Terrain({ ...body.terrain, sites: [] }, this.map);
      const toSun = body.position
        .clone()
        .negate()
        .normalize()
        .applyQuaternion(body.rotation.clone().invert());
      body.terrain.sun = [toSun.x, toSun.y, toSun.z];
      body.terrain.cuts = body.courses.map((c) =>
        carveCourse(c, body.radius, (x, y, z) => raw.raw(x, y, z, 40), raw.hasSea),
      );
    }
    this.terrain = new Terrain(body.terrain, this.map);
    this.air = body.atmosphere ? new Air(assets.renderer, body.radius, body.atmosphere) : null;
    if (body.clouds)
      this.cloudUniforms = cloudUniforms(assets.cloudNoise, body.clouds, null, body.terrain.seed);
    assets.pool.broadcast({
      type: 'world',
      world: this.world,
      params: body.terrain,
      heightmap: map,
    });
    this.group.quaternion.copy(body.rotation);
    this.group.name = body.name;
    // Stop at roughly half-metre triangles; gas giants never need that.
    this.maxLevel = body.landable
      ? Math.max(3, Math.ceil(Math.log2((body.radius * Math.PI) / 2 / 64 / 0.6)))
      : 7;
    for (let f = 0; f < 6; f++) this.roots.push(new Node(f, 0, 0, 0, body.radius, 0));
  }

  static async load(body: Body, assets: PlanetAssets): Promise<Planet> {
    let map: ArrayBuffer | null = null;
    if (body.terrain.heightmap) {
      const name = body.terrain.heightmap;
      if (!heightmaps.has(name))
        heightmaps.set(name, fetchGzip(asset(`planets/${name}.height.bin`)));
      map = await heightmaps.get(name)!;
    }
    const planet = new Planet(body, assets, map);
    const [color, night, clouds] = await Promise.all([
      body.colorMap ? assets.loadMap(body.colorMap, true) : null,
      body.nightMap ? assets.loadMap(body.nightMap, true) : null,
      body.clouds?.map ? assets.loadMap(body.clouds.map, false) : null,
    ]);
    if (clouds && planet.cloudUniforms) {
      planet.cloudUniforms.tCloudMap!.value = clouds;
      planet.cloudUniforms.uCloudMapped!.value = 1;
    }
    planet.material = terrainMaterial({
      body,
      textures: assets.textures,
      air: planet.air?.uniforms ?? null,
      clouds: planet.cloudUniforms,
      colorMap: color,
      nightMap: night,
    });
    planet.ready = true;
    return planet;
  }

  /** Terrain height in metres above the reference radius for a system-space position. */
  heightAt(system: Vector3): number {
    const p = this.toLocal(system, this.scratch);
    const up = p.length() - this.body.radius;
    p.normalize();
    const roof = this.roofAt(p, up);
    if (roof && up > (roof.under + roof.top) / 2) return roof.top;
    const h = this.terrain.height(p.x, p.y, p.z);
    return this.terrain.hasSea && h < 0 ? 0 : h;
  }

  /** Metres above the reference radius of the rock overhead, or Infinity under open sky. */
  ceilingAt(system: Vector3): number {
    const p = this.toLocal(system, this.scratch);
    const up = p.length() - this.body.radius;
    const roof = this.roofAt(p.normalize(), up);
    return roof && up <= (roof.under + roof.top) / 2 ? roof.under : Infinity;
  }

  /** Where a place lies in a passage, if it is over or in one. */
  along(system: Vector3): { cut: Cut; at: Along } | null {
    const p = this.toLocal(system, this.scratch).normalize();
    for (const cut of this.terrain.cuts) {
      const at = cut.near(p.x, p.y, p.z);
      if (at) return { cut, at };
    }
    return null;
  }

  /** Daylight at a place: `open` as in `Terrain.shade`, with the glow of crystals. */
  shadeAt(system: Vector3): { open: number; glow: number } {
    const p = this.toLocal(system, this.scratch);
    const up = p.length() - this.body.radius;
    p.normalize();
    const roof = this.roofAt(p, up);
    if (roof && up > roof.top - 4) return { open: 1, glow: 0 };
    this.terrain.shade(p.x, p.y, p.z, up, this.shadeOut);
    return this.shadeOut;
  }
  private readonly shadeOut = { open: 1, glow: 0 };

  private roofAt(p: Vector3, up: number): { under: number; top: number } | null {
    for (const cut of this.terrain.cuts) {
      if (!cut.p.roofs.length) continue;
      const at = cut.near(p.x, p.y, p.z);
      if (!at) continue;
      // Far above it makes no difference what the roof is made of.
      if (up > at.floor + at.depth + 4000) return null;
      if (cut.under(at.u, at.side) <= 0) return null;
      const top = this.terrain.land(cut, p.x, p.y, p.z, at);
      const under = Math.min(at.floor + cut.vault(p.x, p.y, p.z, at.side, at.depth), top - 5);
      return { under, top };
    }
    return null;
  }
  private readonly scratch = new Vector3();

  toLocal(system: Vector3, out: Vector3): Vector3 {
    return out
      .copy(system)
      .sub(this.body.position)
      .applyQuaternion(this.inverse.copy(this.body.rotation).invert());
  }

  /** Is every chunk the camera needs on screen already built? */
  get settled(): boolean {
    return this.ready && this.wanted.length === 0 && this.inFlight === 0;
  }

  update(frame: PlanetFrame): void {
    this.group.position.copy(this.body.position).sub(frame.camera);
    if (!this.ready || !this.material) return;
    this.tick++;
    const u = this.material.uniforms;
    this.inverse.copy(this.body.rotation).invert();
    (u.uSunDirBody!.value as Vector3).copy(frame.sunDir).applyQuaternion(this.inverse);
    (u.uSunLight!.value as Vector3).copy(frame.sunLight);
    (u.uFill!.value as Vector3).copy(frame.fill);
    u.uClock!.value = frame.time % 4096;
    this.toView.makeRotationFromQuaternion(
      frame.cameraRotation.clone().invert().multiply(this.body.rotation),
    );
    (u.uBodyToView!.value as Matrix3).setFromMatrix4(this.toView);
    if (this.cloudUniforms) this.cloudUniforms.uTime!.value = frame.time;

    const cam = this.toLocal(frame.camera, this.local);
    const R = this.body.radius;
    const camR = cam.length();
    const altitude = camR - R;
    // Anything past the horizon, allowing for tall mountains there, is invisible.
    const peak = this.body.landable ? 9000 : 0;
    const reach =
      Math.sqrt(Math.max(0, altitude) * (2 * R + Math.max(0, altitude))) +
      Math.sqrt(peak * (2 * R + peak)) +
      1000;

    this.wanted.length = 0;
    this.chunksShown = 0;
    const threshold = frame.pixelAngle * (TRIANGLE_PIXELS / frame.detail);
    for (const root of this.roots) this.visit(root, cam, reach, threshold, frame);

    this.wanted.sort((a, b) => b.score - a.score);
    const limit = this.assets.pool.size * 2;
    for (const { node } of this.wanted) {
      if (this.inFlight >= limit) break;
      this.request(node, frame);
    }
    if (this.tick % 90 === 0) for (const root of this.roots) this.prune(root);
    if (this.tick % 20 === 1) this.updateRoofs(cam);
  }

  private readonly roofs = new Map<string, Mesh<BufferGeometry, ShaderMaterial> | null>();

  /** Fetches the roofs of caves within sight, and lets go of those far behind. */
  private updateRoofs(cam: Vector3): void {
    const { cuts } = this.terrain;
    for (let c = 0; c < cuts.length; c++) {
      const cut = cuts[c]!;
      for (let r = 0; r < cut.p.roofs.length; r++) {
        const [a, b] = cut.p.roofs[r]!;
        cut.place((a + b) / 2, 0, this.roofDir);
        const { x, y, z } = this.roofDir;
        const R = this.body.radius + cut.p.floor[Math.floor((a + b) / 2)]!;
        const away = Math.hypot(x * R - cam.x, y * R - cam.y, z * R - cam.z);
        const key = `${c}/${r}`;
        if (away < 24000 && !this.roofs.has(key)) {
          this.roofs.set(key, null);
          for (let i = roofPieces(this.terrain, c, r) - 1; i >= 0; i--) {
            const own = `${key}/${i}`;
            void this.assets.pool
              .run<RoofData | null>({ type: 'roof', world: this.world, cut: c, roof: r, piece: i })
              .then((data) => {
                if (data && !this.disposed && this.roofs.has(key))
                  this.roofs.set(own, this.attachRoof(data));
              });
          }
        } else if (away > 40000 && this.roofs.has(key))
          for (const [k, mesh] of this.roofs)
            if (k === key || k.startsWith(`${key}/`)) {
              mesh?.removeFromParent();
              mesh?.geometry.dispose();
              this.roofs.delete(k);
            }
      }
    }
  }
  private readonly roofDir = { x: 0, y: 0, z: 0 };

  private attachRoof(data: RoofData): Mesh<BufferGeometry, ShaderMaterial> {
    const g = new BufferGeometry();
    g.setIndex(new BufferAttribute(data.index, 1));
    g.setAttribute('position', new BufferAttribute(data.position, 3));
    g.setAttribute('aNormal', new BufferAttribute(data.normal, 4, true));
    g.setAttribute('aColor', new BufferAttribute(data.color, 4, true));
    g.setAttribute('aCover', new BufferAttribute(data.cover, 4, true));
    g.setAttribute('aExtra', new BufferAttribute(data.extra, 2));
    g.boundingSphere = new Sphere(new Vector3(), data.radius);
    const mesh = new Mesh(g, this.material!);
    mesh.position.set(...data.center);
    mesh.receiveShadow = true;
    this.place(mesh, () => 0);
    this.group.add(mesh);
    return mesh;
  }

  private visit(
    node: Node,
    cam: Vector3,
    reach: number,
    threshold: number,
    frame: PlanetFrame,
  ): void {
    node.lastUsed = this.tick;
    const dx = node.cx - cam.x;
    const dy = node.cy - cam.y;
    const dz = node.cz - cam.z;
    const dist = Math.max(0.5, Math.sqrt(dx * dx + dy * dy + dz * dz) - node.bound);
    if (node.level > 1 && dist > reach) {
      this.hide(node);
      return;
    }
    if (!node.mesh) this.want(node, node.spacing / dist + (node.level === 0 ? 1e6 : 0));
    const split =
      node.level < this.maxLevel && node.spacing / dist > (node.sea ? threshold * 8 : threshold);
    if (split && node.mesh) {
      if (!node.children) {
        const h = node.minHeight;
        node.children = [0, 1, 2, 3].map(
          (i) =>
            new Node(
              node.face,
              node.level + 1,
              node.x * 2 + (i & 1),
              node.y * 2 + (i >> 1),
              this.body.radius,
              h,
            ),
        );
      }
      if (node.children.every((c) => c.mesh)) {
        node.mesh.visible = false;
        for (const c of node.children) this.visit(c, cam, reach, threshold, frame);
        return;
      }
      for (const c of node.children) {
        c.lastUsed = this.tick;
        this.hide(c);
        if (!c.mesh) this.want(c, node.spacing / dist);
      }
    } else if (node.children) for (const c of node.children) this.hide(c);
    if (node.mesh) {
      if (!node.mesh.visible) node.mesh.visible = true;
      this.chunksShown++;
    }
  }

  private want(node: Node, score: number): void {
    if (!node.requested) this.wanted.push({ node, score });
  }

  private hide(node: Node): void {
    if (node.mesh) node.mesh.visible = false;
    if (node.children) for (const c of node.children) this.hide(c);
  }

  private request(node: Node, frame: PlanetFrame): void {
    node.requested = true;
    this.inFlight++;
    const { face, level, x, y } = node;
    void this.assets.pool
      .run<ChunkData | null>({ type: 'chunk', world: this.world, face, level, x, y })
      .then((data) => {
        this.inFlight--;
        if (this.disposed || !data) return;
        this.attach(node, data, frame.time);
      });
  }

  private attach(node: Node, data: ChunkData, time: number): void {
    const g = new BufferGeometry();
    sharedIndex ??= new BufferAttribute(chunkIndices(), 1);
    g.setIndex(sharedIndex);
    g.setAttribute('position', new BufferAttribute(data.position, 3));
    g.setAttribute('aNormal', new BufferAttribute(data.normal, 4, true));
    g.setAttribute('aColor', new BufferAttribute(data.color, 4, true));
    g.setAttribute('aCover', new BufferAttribute(data.cover, 4, true));
    g.setAttribute('aExtra', new BufferAttribute(data.extra, 2));
    g.boundingSphere = new Sphere(new Vector3(), data.radius + data.skirt);
    const mesh = new Mesh(g, this.material!);
    const [cx, cy, cz] = data.center;
    mesh.position.set(cx, cy, cz);
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    mesh.visible = false;
    node.cx = cx;
    node.cy = cy;
    node.cz = cz;
    node.bound = data.radius;
    node.minHeight = data.minHeight;
    // Coarse chunks could be stepping over an island.
    node.sea = this.terrain.hasSea && data.top < SEA_DEPTH && node.spacing < 600;
    node.mesh = mesh;
    node.born = time;
    let shownAt = -1;
    this.place(mesh, () => {
      if (shownAt < 0) shownAt = performance.now();
      return node.level === 0
        ? 0
        : Math.max(0, 1 - (performance.now() - shownAt) / (MORPH_TIME * 1000));
    });
    this.group.add(mesh);
  }

  /** Tells the shared material where on the globe each mesh sits, just before it is drawn. */
  private place(mesh: Mesh<BufferGeometry, ShaderMaterial>, morph: () => number): void {
    const center = mesh.position.clone();
    const wrap = (v: number) => ((v % DETAIL_PERIOD) + DETAIL_PERIOD) % DETAIL_PERIOD;
    const offset = new Vector3(wrap(center.x), wrap(center.y), wrap(center.z));
    mesh.onBeforeRender = (_r, _s, _c, _g, material) => {
      const m = material as ShaderMaterial;
      if (!m.uniforms?.uCenter) return;
      (m.uniforms.uCenter.value as Vector3).copy(center);
      (m.uniforms.uDetailOffset!.value as Vector3).copy(offset);
      m.uniforms.uMorph!.value = morph();
      m.uniformsNeedUpdate = true;
    };
  }

  private prune(node: Node): void {
    if (!node.children) return;
    const stale = node.children.every((c) => this.tick - c.lastUsed > 420);
    if (stale) {
      for (const c of node.children) this.free(c);
      node.children = null;
    } else for (const c of node.children) this.prune(c);
  }

  private free(node: Node): void {
    if (node.mesh) {
      this.group.remove(node.mesh);
      // The index is shared by every chunk; detach it so dispose leaves it alone.
      node.mesh.geometry.setIndex(null);
      node.mesh.geometry.dispose();
      node.mesh = null;
    }
    if (node.children) for (const c of node.children) this.free(c);
    node.children = null;
  }

  dispose(): void {
    this.disposed = true;
    for (const root of this.roots) this.free(root);
    this.roots.length = 0;
    for (const mesh of this.roofs.values()) mesh?.geometry.dispose();
    this.roofs.clear();
    this.material?.dispose();
    this.air?.dispose();
    this.assets.pool.broadcast({ type: 'drop', world: this.world });
    this.group.removeFromParent();
  }
}
