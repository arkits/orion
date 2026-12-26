/** Development view: puts a camera anywhere in any system. Not part of the game build. */
import { Vector3, Matrix4 } from 'three';
import { Catalog } from './galaxy/catalog.ts';
import { latLon } from './galaxy/latlon.ts';
import { buildSystem } from './galaxy/system.ts';
import { World } from './game/world.ts';
import { WorkerPool } from './planet/pool.ts';
import { Pipeline } from './render/pipeline.ts';
import { makeCloudNoise, makeGround } from './render/resources.ts';

const canvas = document.querySelector('canvas')!;
const pipeline = new Pipeline(canvas, {
  renderScale: 1,
  msaa: 4,
  shadows: 2048,
  airSteps: 16,
  cloudSteps: 40,
  terrainDetail: 1,
  bloom: 1,
  grain: 0.4,
  aberration: 0.5,
  gamma: 1,
  flare: 1,
});
const pool = new WorkerPool();
const [catalog, ground, noise] = await Promise.all([
  Catalog.load(),
  makeGround(pool),
  makeCloudNoise(pool),
]);
const world = new World(pipeline, catalog, pool, ground, noise);
pipeline.look.fade = 0;
const camera = new Vector3();
let running = false;
let last = performance.now();
const lab = {
  pipeline,
  world,
  catalog,
  camera,
  enter(id: string) {
    const star = catalog.byId(id) ?? catalog.search(id, 1)[0]!;
    world.enter(buildSystem(star, catalog.planetsOf(star)));
    return world.system!.bodies.map((b) => `${b.name}:${b.kind}`);
  },
  /** Over a point on a body, looking along a heading with a pitch, all in degrees. */
  async over(
    name: string,
    lat: number,
    lon: number,
    altitude: number,
    heading: number,
    pitch: number,
  ) {
    const body = world.system!.bodies.find((b) => b.name === name)!;
    const dir = new Vector3(...latLon(lat, lon)).applyQuaternion(body.rotation);
    const planet = await world.require(body);
    const ground =
      altitude < 1e5 ? planet.heightAt(body.position.clone().addScaledVector(dir, body.radius)) : 0;
    camera.copy(body.position).addScaledVector(dir, body.radius + ground + altitude);
    lab.look(dir, body.rotation, heading, pitch);
    running = true;
    return { ground };
  },
  /** Finds the longitude where the sun stands at an elevation. */
  sunLon(name: string, lat: number, elevation: number) {
    const body = world.system!.bodies.find((b) => b.name === name)!;
    const sun = body.position.clone().negate().normalize();
    let best = 0;
    let err = 9;
    for (let lon = -180; lon < 180; lon += 0.5) {
      const e =
        Math.asin(new Vector3(...latLon(lat, lon)).applyQuaternion(body.rotation).dot(sun)) *
        57.29578;
      if (Math.abs(e - elevation) < err) {
        err = Math.abs(e - elevation);
        best = lon;
      }
    }
    return best;
  },
  look(up: Vector3, _r: unknown, heading: number, pitch: number) {
    const north = new Vector3(0, 1, 0).addScaledVector(up, -up.y).normalize();
    const east = new Vector3().crossVectors(north, up);
    const h = heading / 57.29578;
    const p = pitch / 57.29578;
    const f = north
      .multiplyScalar(Math.cos(h))
      .addScaledVector(east, Math.sin(h))
      .multiplyScalar(Math.cos(p))
      .addScaledVector(up, Math.sin(p));
    pipeline.camera.quaternion.setFromRotationMatrix(new Matrix4().lookAt(new Vector3(), f, up));
  },
  at(position: Vector3, target: Vector3) {
    camera.copy(position);
    pipeline.camera.quaternion.setFromRotationMatrix(
      new Matrix4().lookAt(new Vector3(), target.clone().sub(position), new Vector3(0, 1, 0)),
    );
    running = true;
  },
  settled: () => [...world.loaded.values()].every((p) => p.planet.settled),
  info: () => ({
    calls: pipeline.renderer.info.render.calls,
    tris: pipeline.renderer.info.render.triangles,
    chunks: [...world.loaded.values()].map((p) => [p.planet.body.name, p.planet.chunksShown]),
    size: [pipeline.width, pipeline.height],
    reversed: pipeline.reversed,
    ms: frameMs,
  }),
  V: Vector3,
};
let frameMs = 0;
Object.assign(window, { lab });
const loop = (now: number) => {
  requestAnimationFrame(loop);
  const dt = Math.min(0.1, (now - last) / 1000);
  frameMs += (now - last - frameMs) * 0.05;
  last = now;
  if (running) {
    const f = world.update(camera, dt);
    pipeline.render(f);
  }
};
requestAnimationFrame(loop);
