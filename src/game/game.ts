import { Mesh, Object3D, PointLight, Quaternion, SpotLight, Vector3 } from 'three';
import type { Audio, Line, Radio, Sound } from '../audio/audio.ts';
import { Input } from '../core/input.ts';
import { clamp, damp, saturate, smoothstep } from '../core/math.ts';
import { Catalog, SOL_ID, starDistance } from '../galaxy/catalog.ts';
import { arrivalPoint, buildSystem } from '../galaxy/system.ts';
import type { StarRef, StarSystem } from '../galaxy/types.ts';
import { WorkerPool } from '../planet/pool.ts';
import { Pipeline, type FrameInfo } from '../render/pipeline.ts';
import { makeCloudNoise, makeGround } from '../render/resources.ts';
import { saveSettings, type Settings } from '../settings.ts';
import { ui, type Panel } from '../ui/store.ts';
import { Models } from './assets.ts';
import { Combat, DECOY_RANGE, lookAlong, type Missile, type Npc, type Pickup } from './combat.ts';
import { Craft, idleControls, type Controls } from './craft.ts';
import {
  COMMODITIES,
  ORE_NAMES,
  SHIPS,
  UPGRADES,
  upgradePrice,
  type CommodityId,
  type OreKind,
  type ShipId,
  type UpgradeId,
} from './data.ts';
import { Comms } from './comms.ts';
import { Courses } from './courses.ts';
import { Crew } from './crew.ts';
import { portsOf, pushMarket, quote, type Mission, type Port } from './economy.ts';
import { Effects } from './fx.ts';
import { MiningRig, type Seam } from './mining.ts';
import { Jobs } from './jobs.ts';
import { foldArrival, navPoints, type NavPoint } from './nav.ts';
import { Places, type Ground } from './places.ts';
import { AsteroidFields, Scatter, hitSphere, type Rock } from './rocks.ts';
import {
  activeShip,
  cargoSpace,
  cargoUsed,
  carries,
  freightUsed,
  holdFree,
  loadProfile,
  newProfile,
  newShip,
  storeProfile,
  upgradeFactor,
  type OwnedShip,
  type Profile,
} from './save.ts';
import { Scenery, type Prop } from './scenery.ts';
import { ShipModel } from './ship-model.ts';
import { Signals, type Beacon, type Task } from './signals.ts';
import { makeSortie, type Sortie, type SortieId } from './sorties.ts';
import { Traffic } from './traffic.ts';
import { Autoland, Fold, Jump } from './travel.ts';
import { TUTORIAL } from './tutorial.ts';
import { Walker } from './walker.ts';
import { World } from './world.ts';

export interface Notice {
  text: string;
  tone: 'info' | 'good' | 'warn' | 'bad';
  at: number;
  life: number;
}

/** High enough for the curve of the Earth to fill the bottom of the menu. */
const MENU_ALTITUDE = 60_000;

export type Mode = 'menu' | 'seat' | 'foot' | 'dead';
const LAMPS = 8;
const FORWARD = new Vector3(0, 0, -1);
const now = () => Date.now() / 1000;

/** Something floating free that the tractor beam can bring in. */
export type Loot = Pickup & { prop: Prop };

/** Seconds a scan keeps rocks marked, and until the next one. */
const SCAN_LASTS = 40;
const SCAN_WAIT = 5;

interface MapHandle {
  drag(dx: number, dy: number, pan: boolean): void;
  wheel(dy: number): void;
}

/** Decoy charges carried, and seconds to reload one. */
export const DECOYS = 2;
const DECOY_RELOAD = 9;

/** Everything that happens while the game runs. The interface reads its public fields. */
export class Game {
  mode: Mode = 'menu';
  profile!: Profile;
  craft!: Craft;
  walker = new Walker();
  chase = false;
  paused = false;
  time = 0;
  controls: Controls = idleControls();
  /** Virtual stick, -1..1. */
  stick = { x: 0, y: 0 };
  tool: 'guns' | 'laser' = 'guns';
  firing = false;
  lights = true;
  port: Port | null = null;
  navs: NavPoint[] = [];
  nav: NavPoint | null = null;
  destination: StarRef | null = null;
  lock: Npc | null = null;
  lockOn = 0;
  /** Decoy charges, with a part for the one reloading. */
  decoys = DECOYS;
  /** The missile closest to the ship, if one is chasing it. */
  threat: Missile | null = null;
  private beep = 0;
  private lastKill = -9;
  spool = 0;
  spoolKind: 'fold' | 'jump' | null = null;
  fold: Fold | null = null;
  jump: Jump | null = null;
  autoland: Autoland | null = null;
  ground: Ground | null = null;
  cruiseLimit = 0;
  masked = false;
  readonly rig = new MiningRig();
  prompt: { key: 'interact' | 'leaveSeat' | 'tool'; text: string } | null = null;
  notices: Notice[] = [];
  hitMarker = 0;
  hurt: { dir: Vector3; at: number }[] = [];
  readonly pickups: Loot[] = [];
  /** How closely the ship is skimming something at speed, 0..1, and for how long. */
  skim = 0;
  skimTime = 0;
  /** Game time the last scan was made. */
  scanned = -99;
  /** The mission being flown from the main menu, if any. */
  sortie: Sortie | null = null;
  /** Between places, with the screen dark. */
  travelling = false;
  /** Called when a quick fold ends. */
  private hopped: (() => void) | null = null;
  readonly eye = new Vector3();
  heatFx = 0;
  frameMs = 16;
  lastFrame: FrameInfo | null = null;
  readonly camera = new Vector3();

  readonly input: Input;
  models!: Models;
  world!: World;
  places!: Places;
  fields!: AsteroidFields;
  scatter!: Scatter;
  fx!: Effects;
  combat!: Combat;
  scenery!: Scenery;
  readonly comms: Comms;
  readonly traffic = new Traffic(this);
  readonly signals = new Signals(this);
  readonly courses = new Courses(this);
  readonly crew = new Crew(this);
  readonly jobs = new Jobs(this);
  catalog!: Catalog;
  drawScreens: ((game: Game, dt: number) => void) | null = null;
  drawHud: ((game: Game, dt: number) => void) | null = null;
  /** Set while the star map draws instead of the world. */
  overlay: ((dt: number) => void) | null = null;
  /** The star map while it is open, for the pad to steer. */
  map: MapHandle | null = null;
  steerMap(map: MapHandle | null): void {
    this.map = map;
  }

  private readonly lamps: PointLight[] = [];
  private readonly headlight = new SpotLight(0xf4f8ff, 0, 900, 0.5, 0.6, 1.6);
  private readonly tool3d = new Object3D();
  private shake = 0;
  /** Give in the seat, and in the boom of the outside camera. */
  private readonly sway = new Vector3();
  private readonly drag = new Vector3();
  /** Where the pilot's head is turned. */
  private readonly gaze = { yaw: 0, pitch: 0 };
  /** Light streaming past in cruise, 0..1. */
  private stream = 0;
  private readonly chasePos = new Vector3();
  private readonly chaseRot = new Quaternion();
  private readonly free = { yaw: 0, pitch: 0 };
  /** How far the outside camera is let out, 0..1. */
  private boom = 1;
  private gunIndex = 0;
  private gunTimer = 0;
  private saveTimer = 0;
  private slowFrames = 0;
  private fastFrames = 0;
  private respawnAt = 0;
  private menuTime = 0;
  private last = 0;
  private encounter = 0;
  private lampLevel = 1;
  private wasWarm = false;

  constructor(
    readonly canvas: HTMLCanvasElement,
    readonly pipeline: Pipeline,
    public settings: Settings,
    readonly audio: Audio,
  ) {
    this.input = new Input(canvas, settings.bindings);
    this.comms = new Comms(audio);
    this.input.onUnlock = () => {
      if (ui.get().screen === 'play' && !ui.get().panel) this.open('pause');
    };
    window.addEventListener('resize', () => pipeline.resize());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && ui.get().screen === 'play' && !ui.get().panel) this.open('pause');
    });
    window.addEventListener('beforeunload', () => {
      if (ui.get().screen === 'play') this.save();
    });
  }

  async load(onProgress: (done: number, status: string) => void): Promise<void> {
    const pool = new WorkerPool();
    const parts = { catalog: 0, ground: 0, noise: 0, models: 0 };
    const report = (status: string) =>
      onProgress(
        parts.catalog * 0.15 + parts.ground * 0.15 + parts.noise * 0.1 + parts.models * 0.5,
        status,
      );
    const [catalog, ground, noise, models] = await Promise.all([
      Catalog.load().then((c) => ((parts.catalog = 1), report('Charting 113,330 stars'), c)),
      makeGround(pool).then((g) => ((parts.ground = 1), report('Grinding regolith'), g)),
      makeCloudNoise(pool).then((n) => ((parts.noise = 1), report('Seeding weather'), n)),
      Models.load((p) => ((parts.models = p), report('Rolling ships out of the hangar'))),
    ]);
    this.catalog = catalog;
    this.models = models;
    const { pipeline } = this;
    const { scene } = pipeline;
    this.world = new World(pipeline, catalog, pool, ground, noise);
    this.places = new Places(models, this.world);
    this.fields = new AsteroidFields(scene, models);
    this.scatter = new Scatter(scene, models);
    this.fx = new Effects(scene, noise);
    this.scenery = new Scenery(scene);
    this.combat = new Combat(
      models,
      this.fx,
      {
        playerHit: (damage, from, hull) => this.onHit(damage, from, hull),
        killed: (npc, mine, by) => this.onKill(npc, mine, by),
        fired: (at, player) => {
          const sound = player ? (this.spec.id === 'mintaka' ? 'gun' : 'gunHeavy') : 'enemyGun';
          this.hear(sound, at, 1600, 0.8);
        },
        launched: (at) => this.hear('missile', at, 5000, 0.8),
        boom: (at, size) => this.hear('boom', at, 9000, clamp(size / 7, 0.5, 1.3)),
        struck: () => {
          if (this.sortie) this.sortie.hits++;
          this.hitMarker = 0.18;
          this.audio.play('hit', 0.5);
        },
      },
      scene,
    );
    for (let i = 0; i < LAMPS; i++) {
      const l = new PointLight(0xffffff, 0, 60, 2);
      this.lamps.push(l);
      scene.add(l);
    }
    scene.add(this.headlight, this.headlight.target);
    this.buildTool();
    onProgress(0.92, 'Compiling light');
    const saved = loadProfile();
    ui.set({ hasSave: !!saved });
    await this.enterMenu(saved);
    onProgress(1, 'Ready');
    // The rest of the fleet can come while the player reads the menu.
    void models.loadRest().catch(() => undefined);
  }

  private buildTool(): void {
    const tool = this.models.part('props', 'tool').clone(true);
    const hands = this.models.part('props', 'hands').clone(true);
    this.tool3d.add(tool, hands);
    this.tool3d.traverse((o) => {
      if (o instanceof Mesh) o.castShadow = false;
    });
    this.tool3d.visible = false;
    this.pipeline.scene.add(this.tool3d);
  }

  // ---------------------------------------------------------------- systems

  get system(): StarSystem {
    return this.world.system!;
  }
  get ship(): OwnedShip {
    return activeShip(this.profile);
  }
  get spec() {
    return SHIPS[this.profile.active];
  }
  get jumpRange(): number {
    return this.spec.jumpRange * upgradeFactor(this.ship, 'drive');
  }
  get tutorial() {
    return this.settings.hints ? (TUTORIAL[this.profile.tutorial] ?? null) : null;
  }

  private enterSystem(star: StarRef, prepare?: (system: StarSystem) => void): void {
    this.jobs.reset();
    this.crew.reset();
    this.combat.clear();
    this.traffic.reset();
    this.signals.reset();
    this.courses.reset();
    this.comms.clear();
    this.fields.reset();
    this.fields.keepOut.length = 0;
    this.scatter.clear();
    this.clearPickups();
    const system = buildSystem(star, this.catalog.planetsOf(star));
    prepare?.(system);
    this.world.enter(system);
    this.places.enter(system);
    this.navs = navPoints(system);
    this.nav = null;
    this.lock = null;
    this.port = null;
    this.ground = null;
    this.pipeline.resetExposure();
  }

  private clearPickups(): void {
    for (const p of this.pickups) this.scenery.remove(p.prop);
    this.pickups.length = 0;
  }

  private buildCraft(): void {
    this.craft?.model.dispose();
    const { spec, ship } = this;
    const engine = upgradeFactor(ship, 'engine');
    const model = new ShipModel(this.models, spec.id);
    this.craft = new Craft(
      model,
      {
        speed: spec.speed * engine,
        boost: spec.boost * engine,
        accel: spec.accel * engine,
        strafe: spec.strafe * engine,
        turn: spec.turn.map((t) => t * (0.7 + 0.3 * engine)) as [number, number, number],
        agility: spec.agility,
      },
      spec.hull,
      spec.shield * upgradeFactor(ship, 'shield'),
      spec.recharge * upgradeFactor(ship, 'shield'),
    );
    this.craft.hull = spec.hull * clamp(ship.hull, 0.05, 1);
    this.pipeline.scene.add(model.root);
  }

  /** Puts the ship on a pad and the pilot in the seat. */
  private async placeAtPort(portId: string): Promise<void> {
    const c = this.craft;
    const clear = -c.model.sidecar.groundY;
    const station = this.places.stations.find((s) => s.station.id === portId);
    if (station) {
      const pad = this.places.pads[0]!.pos;
      c.pos.copy(this.places.fromStation(station, new Vector3(pad[0], pad[1] + clear, pad[2])));
      c.rot.copy(station.station.rotation);
      this.port = station.station;
    } else {
      const nav = this.navs.find((n) => n.key === portId && n.kind === 'settlement');
      if (!nav?.body) return this.placeAtPort(this.system.stations[0]!.id);
      const planet = await this.world.require(nav.body);
      const up = nav.at.clone().sub(nav.body.position).normalize();
      c.pos.copy(nav.at).addScaledVector(up, planet.heightAt(nav.at) + 1.2 + clear);
      const side = new Vector3(0, 1, 0).cross(up).normalize();
      c.rot.copy(lookAlong(side, up));
      this.port = nav.body.settlements.find((s) => s.id === portId) ?? null;
    }
    c.vel.set(0, 0, 0);
    c.model.gear = 1;
    c.model.gearDown = true;
    this.camera.copy(c.pos);
    this.world.update(this.camera, 0);
    this.places.update(this.camera, 1);
    this.ground = this.places.ground(c.pos);
    c.landed = this.ground;
  }

  /** Sets the ship flying at a place, with everything about it settled. */
  putShip(at: Vector3, rot: Quaternion, speed: number): void {
    const c = this.craft;
    c.landed = null;
    c.pos.copy(at);
    c.rot.copy(rot);
    c.rate.set(0, 0, 0);
    c.vel.copy(c.forward).multiplyScalar(speed);
    c.boostCharge = 1;
    c.boostSpent = false;
    c.model.gearDown = false;
    c.model.gear = 0;
    this.autoland = null;
    this.port = null;
    this.stick.x = this.stick.y = 0;
    this.controls.cruise = false;
    this.controls.throttle = 0.6;
    this.chaseRot.copy(rot);
    this.camera.copy(at);
    this.world.update(this.camera, 0);
    this.ground = this.places.ground(at);
  }

  /** Brings a wrecked ship back as it was. */
  revive(hull: number): void {
    const c = this.craft;
    c.dead = false;
    c.hull = hull;
    c.shield = c.maxShield;
    c.model.root.visible = true;
    this.mode = 'seat';
    this.pipeline.look.hurt = 0;
  }

  /** Hangs the ship in space where a jump would have dropped it. */
  private placeAtEdge(): void {
    const c = this.craft;
    c.pos.copy(arrivalPoint(this.system));
    const host = this.system.stations[0]?.body ?? this.system.bodies[0];
    const look = (host ?? this.system.stars[0]!).position.clone().sub(c.pos);
    c.rot.copy(lookAlong(look.normalize(), new Vector3(0, 1, 0)));
    c.model.gearDown = false;
    c.model.gear = 0;
    this.camera.copy(c.pos);
    this.world.update(this.camera, 0);
    this.ground = null;
  }

  async enterMenu(profile: Profile | null): Promise<void> {
    this.mode = 'menu';
    this.pipeline.look.push = 1.5;
    this.input.enabled = false;
    this.input.unlock();
    this.fold = this.jump = this.autoland = null;
    this.profile =
      profile ??
      newProfile('Pilot', SOL_ID, homePort(buildSystem(this.catalog.byId(SOL_ID)!, [])).id);
    this.enterSystem(this.catalog.byId(SOL_ID)!);
    this.buildCraft();
    const c = this.craft;
    const home = homePort(this.system);
    const earth = home.body!;
    // Over the day side whatever the date, with the sun behind the camera's shoulder.
    const sun = this.system.stars[0]!.position.clone().sub(earth.position).normalize();
    const side = new Vector3(0, 1, 0).cross(sun).normalize();
    const up = sun
      .clone()
      .multiplyScalar(0.5)
      .addScaledVector(sun.clone().cross(side), 0.52)
      .addScaledVector(side, -0.69)
      .normalize();
    c.pos.copy(earth.position).addScaledVector(up, earth.radius + MENU_ALTITUDE);
    const ahead = sun.addScaledVector(up, -sun.dot(up)).normalize().applyAxisAngle(up, 2.4);
    c.rot.copy(lookAlong(ahead, up));
    c.model.gearDown = false;
    c.model.gear = 0;
    c.vel.set(0, 0, 0);
    this.menuTime = 0;
    this.camera.copy(c.pos);
    await this.world.require(earth);
    ui.set({ screen: 'menu', panel: null, behind: null });
    this.audio.music('menu');
  }

  /** What stops a quick trip right now, or null. */
  travelBlock(star: StarRef | null): string | null {
    const c = this.craft;
    if (this.sortie) return 'Finish the mission first';
    if (c.dead || this.fold || this.jump || this.travelling) return 'Not now';
    if (this.combat.hostiles.some((n) => n.craft.pos.distanceTo(c.pos) < 8000))
      return 'Not with hostiles close by';
    if (this.jobs.bound) return 'The convoy needs you';
    if (this.profile.missions.some((m) => m.kind === 'smuggle' && !m.done))
      return 'Not with unmarked crates aboard: fly them in yourself';
    if (star && this.jumpCost(star) > this.ship.fuel) return 'Not enough fuel';
    return null;
  }

  /** Skips the flight: docked at a port, or hanging above anything else. */
  async fastTravel(star: StarRef | null, key: string | null): Promise<void> {
    const why = this.travelBlock(star);
    if (why) return this.notice(why, 'warn', 3);
    this.travelling = true;
    this.close();
    this.spoolKind = null;
    this.audio.play('fold', 0.9);
    await sleep(40);
    await this.fadeTo(1, 0.6);
    this.paused = true;
    try {
      if (star) {
        this.ship.fuel = Math.max(0, this.ship.fuel - this.jumpCost(star));
        this.profile.stats.lightYears += starDistance(this.system.star.pos, star.pos);
        this.enterSystem(star);
        if (!this.profile.visited.includes(star.id)) this.profile.visited.push(star.id);
        this.craft.pos.copy(arrivalPoint(this.system));
      } else {
        this.jobs.reset();
        this.crew.reset();
        this.combat.clear();
        this.traffic.reset();
        this.signals.reset();
        this.courses.reset();
        this.clearPickups();
      }
      this.fx.clear();
      this.autoland = null;
      this.destination = null;
      this.port = null;
      this.takeSeat(true);
      const c = this.craft;
      c.landed = null;
      c.shedding = false;
      const nav =
        this.navs.find((n) => n.key === key) ??
        (star ? this.navs.find((n) => n.kind === 'station') : undefined);
      if (nav?.kind === 'station' || nav?.kind === 'settlement') {
        await this.placeAtPort(nav.key);
        const { body } = this.ground ?? {};
        if (body && !this.profile.landedOn.includes(body.id)) this.profile.landedOn.push(body.id);
      } else if (nav?.kind === 'course') {
        const planet = await this.world.require(nav.body!);
        await this.models.loadRest().catch(() => undefined);
        const spec = nav.body!.courses.find((s) => s.id === nav.key)!;
        if (this.models.has('cavern'))
          this.courses.line(this.courses.open(spec, nav.body!, planet));
      } else {
        if (nav) {
          const sun = this.system.stars[0]!.position;
          const { at, look } = foldArrival(nav, c.pos, sun, this.places);
          c.pos.copy(at);
          c.rot.copy(lookAlong(look.clone().sub(at).normalize(), new Vector3(0, 1, 0)));
          if (nav.body) await this.world.require(nav.body);
          this.camera.copy(c.pos);
          this.world.update(this.camera, 0);
          this.ground = this.places.ground(c.pos);
        } else this.placeAtEdge();
        c.model.gearDown = false;
        c.model.gear = 0;
        c.vel.copy(c.forward).multiplyScalar(150);
        this.controls.throttle = 0.4;
      }
      this.nav = null;
      this.chaseRot.copy(c.rot);
      await this.settleWorld(2600);
      this.pipeline.resetExposure();
      this.audio.play('arrive', 0.9);
      const port = this.port as Port | null;
      if (port) {
        this.notice(`Docked at ${port.name}`, 'good');
        this.deliver(port);
        this.jobs.docked(port.id);
      } else this.notice(`Arrived: ${nav?.name ?? this.system.star.name}`, 'info', 3);
    } finally {
      this.travelling = false;
      this.paused = !!ui.get().panel;
      this.save();
      ui.touch();
      void this.fadeTo(0, 1);
    }
  }

  /** Flies a mission from the main menu, on a borrowed ship and a throwaway profile. */
  async startSortie(id: SortieId, ship: ShipId): Promise<void> {
    await this.fadeTo(1, 0.4);
    ui.set({ screen: 'play', panel: null, behind: null });
    this.paused = true;
    this.input.enabled = false;
    this.sortie?.clear();
    const sol = this.catalog.byId(SOL_ID)!;
    const p = newProfile('Pilot', SOL_ID, homePort(buildSystem(sol, [])).id);
    p.ships = [newShip(ship)];
    p.active = ship;
    p.tutorial = TUTORIAL.length;
    this.profile = p;
    this.sortie = makeSortie(this, id, ship);
    this.fold = this.jump = this.autoland = null;
    this.spoolKind = null;
    this.destination = null;
    this.pipeline.look.push = 1;
    this.pipeline.look.hurt = 0;
    this.heatFx = 0;
    const { sortie } = this;
    this.enterSystem(sol, (system) => sortie.prepare(system));
    this.buildCraft();
    this.craft.model.gearDown = false;
    this.craft.model.gear = 0;
    this.fx.clear();
    this.tool = 'guns';
    this.decoys = DECOYS;
    this.notices = [];
    this.takeSeat(true);
    await this.models.loadRest().catch(() => undefined);
    try {
      await this.sortie.setup();
    } catch (error) {
      this.sortie = null;
      await this.enterMenu(loadProfile());
      throw error;
    }
    const c = this.craft;
    this.camera.copy(c.pos);
    this.chaseRot.copy(c.rot);
    this.world.update(this.camera, 0);
    await this.settleWorld(3500);
    this.pipeline.resetExposure();
    this.paused = false;
    this.input.clear();
    this.input.enabled = true;
    this.input.lock();
    await this.fadeTo(0, 1);
  }

  private debrief(): void {
    this.paused = true;
    this.input.enabled = false;
    this.input.unlock();
    this.overlay = null;
    ui.set({ screen: 'debrief', panel: null, behind: null });
  }

  async start(fresh: boolean, callsign = 'Pilot'): Promise<void> {
    await this.fadeTo(1, 0.5);
    this.pipeline.look.push = 1;
    ui.set({ status: 'Prepping the deck' });
    const sol = this.catalog.byId(SOL_ID)!;
    if (fresh) this.profile = newProfile(callsign, SOL_ID, homePort(buildSystem(sol, [])).id);
    const p = this.profile;
    const star = this.catalog.byId(p.system) ?? sol;
    this.enterSystem(star);
    this.buildCraft();
    this.fx.clear();
    if (p.at.kind === 'docked') await this.placeAtPort(p.at.port);
    else if (p.at.kind === 'arrival') this.placeAtEdge();
    else {
      const at = p.at;
      const c = this.craft;
      const body = this.system.bodies.find((b) => b.id === at.body) ?? null;
      c.pos.set(...at.pos);
      c.rot.set(...at.rot);
      if (body) {
        c.pos.applyQuaternion(body.rotation).add(body.position);
        c.rot.premultiply(body.rotation);
        await this.world.require(body);
      }
      this.camera.copy(c.pos);
      this.world.update(this.camera, 0);
      this.ground = this.places.ground(c.pos);
      if (at.landed) c.landed = this.ground;
      c.model.gearDown = at.landed;
      c.model.gear = at.landed ? 1 : 0;
    }
    this.takeSeat(true);
    this.chase = false;
    ui.set({ screen: 'play', panel: null, behind: null });
    this.input.enabled = true;
    this.input.lock();
    this.notices = [];
    this.save();
    await this.settleWorld(2600);
    this.pipeline.resetExposure();
    await this.fadeTo(0, 1.4);
    if (fresh) this.audio.say('welcome');
    this.audio.music('calm');
  }

  /** Waits for the ground near the camera, within reason. */
  async settleWorld(timeout: number): Promise<void> {
    const until = performance.now() + timeout;
    await sleep(120);
    while (performance.now() < until) {
      const near = this.world.nearest;
      if (!near || near.altitude > near.body.radius * 0.6 || near.planet?.settled) return;
      await sleep(60);
    }
  }

  fadeTo(value: number, seconds: number): Promise<void> {
    const { look } = this.pipeline;
    const from = look.fade;
    const t0 = performance.now();
    return new Promise((done) => {
      const tick = () => {
        const t = saturate((performance.now() - t0) / 1000 / seconds);
        look.fade = from + (value - from) * t;
        if (t < 1) setTimeout(tick, 16);
        else done();
      };
      tick();
    });
  }

  save(): void {
    const p = this.profile;
    const c = this.craft;
    if (!p || !c || this.mode === 'menu' || c.dead || this.jump || this.fold) return;
    if (this.sortie || this.travelling) return;
    const s = this.ship;
    s.hull = c.hull / c.maxHull;
    p.system = this.system.star.id;
    if (this.port && c.landed) p.at = { kind: 'docked', port: this.port.id };
    else {
      const near = this.world.nearest;
      const body = near && near.altitude < near.body.radius * 4 ? near.body : null;
      const pos = c.pos.clone();
      const rot = c.rot.clone();
      if (body) {
        const inv = body.rotation.clone().invert();
        pos.sub(body.position).applyQuaternion(inv);
        rot.premultiply(inv);
      }
      p.at = {
        kind: 'space',
        body: body?.id ?? null,
        pos: pos.toArray(),
        rot: [rot.x, rot.y, rot.z, rot.w],
        landed: !!c.landed,
      };
    }
    storeProfile(p);
    ui.set({ hasSave: true });
  }

  notice(text: string, tone: Notice['tone'] = 'info', life = 4.5): void {
    const old = this.notices.find((n) => n.text === text && this.time - n.at < n.life);
    if (old) {
      old.at = this.time;
      return;
    }
    this.notices.push({ text, tone, at: this.time, life });
    if (this.notices.length > 5) this.notices.shift();
    this.audio.play(tone === 'bad' ? 'alert' : tone === 'warn' ? 'warn' : 'notice', 0.5);
  }

  /** Seconds since 1970: the clock markets and contract boards run on. */
  get now(): number {
    return Date.now() / 1000;
  }

  /** Hands the screen to another scene until the returned function is called. */
  takeScreen(frame: (dt: number) => void): () => void {
    const { exposureMin, exposureMax, fade } = this.pipeline.look;
    this.overlay = frame;
    return () => {
      this.overlay = null;
      Object.assign(this.pipeline.look, { exposureMin, exposureMax, fade });
    };
  }

  quitToMenu(): void {
    this.save();
    this.paused = false;
    // A mission never was part of the career, so the saved one comes back.
    const career = this.sortie ? loadProfile() : this.profile;
    this.sortie?.clear();
    this.sortie = null;
    this.pipeline.look.hurt = 0;
    void this.enterMenu(career);
  }

  // ------------------------------------------------------------------ panels

  open(panel: Exclude<Panel, null>): void {
    const from = ui.get().panel;
    ui.set({ panel, behind: panel === 'settings' || panel === 'controls' ? from : null });
    this.input.enabled = false;
    this.input.clear();
    this.input.unlock();
    this.paused = ui.get().screen === 'play' && panel !== 'map' && panel !== 'port';
    this.audio.play('open', 0.6);
    if (panel === 'pause') this.save();
  }

  close(): void {
    const { behind, screen } = ui.get();
    if (behind) {
      ui.set({ panel: behind, behind: null });
      return;
    }
    ui.set({ panel: null });
    this.overlay = null;
    this.audio.play('close', 0.5);
    if (screen === 'play') {
      this.paused = false;
      this.input.clear();
      this.input.enabled = true;
      this.input.lock();
    }
  }

  applySettings(next: Settings): void {
    this.settings = next;
    this.pipeline.settings = next.graphics;
    this.pipeline.dynamicScale = next.dynamicResolution ? this.pipeline.dynamicScale : 1;
    this.pipeline.resize();
    this.input.bindings = next.bindings;
    this.audio.volume(next.volume);
    saveSettings(next);
    ui.set({ settings: next });
  }

  // -------------------------------------------------------------------- loop

  run(): void {
    const loop = (t: number) => {
      requestAnimationFrame(loop);
      const raw = Math.min(0.25, (t - this.last) / 1000);
      this.last = t;
      this.frame(Math.min(raw, 0.05), raw);
    };
    requestAnimationFrame((t) => {
      this.last = t;
      requestAnimationFrame(loop);
    });
  }

  frame(dt: number, raw: number): void {
    this.frameMs += (raw * 1000 - this.frameMs) * 0.06;
    this.governor(raw);
    this.input.poll();
    if (this.overlay) {
      this.time += dt;
      if (this.mode === 'seat' || this.mode === 'foot') this.simulate(dt);
      this.overlay(dt);
      this.input.endFrame();
      return;
    }
    if (!this.paused) {
      this.time += dt;
      if (this.mode === 'menu') this.menuCamera(dt);
      else this.simulate(dt);
    } else dt = 0;
    this.draw(dt);
    this.input.endFrame();
  }

  /** Trades resolution for frame rate, slowly enough not to be seen. */
  private governor(raw: number): void {
    if (!this.settings.dynamicResolution || document.hidden) return;
    if (raw > 1 / 48) this.slowFrames++;
    else if (raw < 1 / 57) this.fastFrames++;
    const p = this.pipeline;
    if (this.slowFrames > 40) {
      if (p.dynamicScale > 0.55) {
        p.dynamicScale = Math.max(0.55, p.dynamicScale - 0.1);
        p.resize();
      }
      this.slowFrames = this.fastFrames = 0;
    } else if (this.fastFrames > 600) {
      if (p.dynamicScale < 1 && this.slowFrames < 4) {
        p.dynamicScale = Math.min(1, p.dynamicScale + 0.1);
        p.resize();
      }
      this.slowFrames = this.fastFrames = 0;
    }
  }

  private menuCamera(dt: number): void {
    this.menuTime += dt;
    const c = this.craft;
    const a = 0.72 + Math.sin(this.menuTime * 0.045) * 0.55;
    const r = c.radius * 2.5 + 4;
    const offset = new Vector3(
      Math.sin(a) * r,
      r * (0.2 + 0.09 * Math.sin(this.menuTime * 0.07)),
      -Math.cos(a) * r,
    );
    this.camera.copy(c.pos).add(offset.applyQuaternion(c.rot));
    // The ship sits right of centre, clear of the menu column.
    const dir = c.pos.clone().sub(this.camera).normalize();
    const up = c.up;
    const right = new Vector3().crossVectors(dir, up).normalize();
    dir.addScaledVector(right, -0.36).addScaledVector(up, 0.02).normalize();
    this.pipeline.camera.quaternion.copy(lookAlong(dir, up));
    c.thrust = 0.35 + 0.05 * Math.sin(this.menuTime * 0.8);
    if (this.pipeline.look.fade > 0 && ui.get().screen === 'menu')
      this.pipeline.look.fade = Math.max(0, this.pipeline.look.fade - dt * 0.7);
  }

  private simulate(dt: number): void {
    const c = this.craft;
    this.profile.played += dt;
    this.saveTimer += dt;
    if (this.saveTimer > 45) {
      this.saveTimer = 0;
      this.save();
    }
    this.hitMarker = Math.max(0, this.hitMarker - dt);
    this.shake *= Math.exp(-4.5 * dt);
    this.prompt = null;
    this.firing = false;
    if (this.mode === 'dead') {
      if (!this.sortie && this.time > this.respawnAt && ui.get().screen !== 'dead') {
        ui.set({ screen: 'dead', panel: null });
        this.input.enabled = false;
        this.input.unlock();
      }
    } else {
      this.hotkeys();
      if (this.mode === 'seat') this.pilot(dt);
      else this.onFoot(dt);
    }
    if (!c.dead) this.moveShip(dt);
    this.combat.update(
      dt,
      c.dead ? null : c,
      this.camera,
      this.fields,
      this.lampLevel,
      this.time,
      (p, r) => this.places.collide(p, r),
    );
    this.updatePickups(dt);
    this.traffic.update(dt);
    this.signals.update(dt);
    this.courses.update(dt);
    this.jobs.update(dt);
    this.crew.update(dt);
    this.comms.update(this.time);
    if (this.sortie) {
      this.sortie.update(dt);
      if (this.sortie.result && (this.sortie.hold -= dt) < 0) return this.debrief();
    }
    this.placeCamera(dt);
    this.updateTutorial();
    this.updateAudio(dt);
  }

  private hotkeys(): void {
    const i = this.input;
    if (i.hit('pause')) return this.open('pause');
    if (i.hit('map')) return this.open('map');
    if (i.hit('journal')) return this.open('journal');
    if (i.hit('camera') && this.mode === 'seat') {
      this.chase = !this.chase;
      this.chaseRot.copy(this.craft.rot);
    }
    if (this.jobs.choice) {
      const n = (['answer1', 'answer2', 'answer3'] as const).findIndex((a) => i.hit(a));
      if (n >= 0) {
        this.jobs.answer(n);
        // The same keys pick tools and give orders.
        i.swallow();
      }
    }
    if (i.hit('lights')) {
      this.lights = !this.lights;
      this.audio.play('click', 0.6);
    }
    if (!this.input.locked && i.hit('fire')) i.lock();
  }

  // ------------------------------------------------------------------ flying

  /** How far the pilot has turned their head away from straight ahead, 0..1. */
  get glance(): number {
    if (this.mode !== 'seat') return 1;
    return clamp(Math.hypot(this.free.yaw, this.free.pitch) * 4, 0, 1);
  }

  private pilot(dt: number): void {
    const { input: i, craft: c, controls: k, settings } = this;
    const busy = !!this.fold || !!this.jump;
    const looking = i.down('freelook') || (this.chase && i.down('altFire'));
    const sens = 0.0021 * settings.sensitivity;
    const flip = settings.invertY ? -1 : 1;
    if (looking) {
      this.free.yaw -= i.dx * sens;
      this.free.pitch = clamp(this.free.pitch - i.dy * sens, -1.3, 1.3);
    } else {
      this.free.yaw *= Math.exp(-7 * dt);
      this.free.pitch *= Math.exp(-7 * dt);
      this.stick.x += i.dx * sens * 0.95;
      this.stick.y += i.dy * sens * 0.95 * flip;
      const m = Math.hypot(this.stick.x, this.stick.y);
      if (m > 1) {
        this.stick.x /= m;
        this.stick.y /= m;
      }
      const ease = Math.exp(-(m < 0.12 ? 3.5 : 0.55) * dt);
      this.stick.x *= ease;
      this.stick.y *= ease;
    }
    const curve = (v: number) => Math.sign(v) * Math.max(0, Math.abs(v) - 0.03) ** 1.35;
    const [lx, ly, rx, ry] = i.sticks;
    k.yaw = clamp(-curve(this.stick.x) - rx, -1, 1);
    k.pitch = clamp(-curve(this.stick.y) - ry * flip, -1, 1);
    k.roll = clamp(i.axis('rollLeft', 'rollRight') - i.padRoll, -1, 1);
    k.x = clamp(i.axis('strafeRight', 'strafeLeft') + lx, -1, 1);
    k.y = i.axis('strafeUp', 'strafeDown');
    const step = i.axis('throttleUp', 'throttleDown') - ly;
    const before = k.throttle;
    k.throttle = clamp(k.throttle + step * dt * 0.75 - i.wheel * 0.05, -0.3, 1);
    // A notch at zero, so stopping does not need care.
    if (before > 0 && k.throttle < 0 && step < 0) k.throttle = 0;
    if (before === 0 && step < 0 && !i.hit('throttleDown')) k.throttle = 0;
    if (i.hit('stop')) {
      k.throttle = 0;
      k.cruise = false;
    }
    k.boost = i.down('boost') && !c.landed;
    if (i.hit('decouple')) {
      k.decoupled = !k.decoupled;
      this.notice(k.decoupled ? 'Decoupled: momentum is yours' : 'Coupled flight', 'info', 2.5);
    }
    const speed = c.vel.length();
    if (c.model.gearDown && !c.landed && !this.autoland && speed > 75 && k.throttle > 0.3) {
      const g = this.ground;
      if (!g || g.altitude > 60) {
        c.model.gearDown = false;
        this.audio.play('gear', 0.6);
        this.audio.say('gearUp');
      }
    }
    if (i.hit('gear') && !c.landed) {
      c.model.gearDown = !c.model.gearDown;
      this.audio.play('gear', 0.8);
      this.audio.say(c.model.gearDown ? 'gearDown' : 'gearUp');
    }
    if (i.hit('tool')) {
      this.tool = this.tool === 'guns' ? 'laser' : 'guns';
      this.audio.play('click', 0.8);
      this.notice(this.tool === 'guns' ? 'Cannons' : 'Mining laser', 'info', 2);
    }
    if (i.hit('scan')) this.scan();
    if (i.hit('respond') && !this.courses.respond()) this.signals.respond();
    if (i.hit('wingAttack')) this.crew.attack();
    if (i.hit('wingForm')) this.crew.toggle();
    if (i.hit('cruise')) this.toggleCruise();
    if (i.hit('nextTarget')) this.targetAhead();
    if (i.hit('nearestHostile')) this.targetHostile();
    if (i.hit('fold')) this.engage();
    if (i.hit('autoland')) this.startAutoland();

    if (c.landed) {
      if (this.port) {
        this.prompt = { key: 'interact', text: `${this.port.name} services` };
        if (i.hit('interact')) return this.open('port');
      } else this.prompt = { key: 'leaveSeat', text: 'Leave the seat' };
    }
    if (i.hit('leaveSeat') && !busy) return this.leaveSeat();
    if (!busy && !c.landed) this.weapons(dt);
    else this.rig.aim(null, null, 0);
    this.updateSpool(dt);
    this.updateLock(dt);
    this.defend(dt);
  }

  toggleCruise(): void {
    const k = this.controls;
    if (k.cruise) {
      k.cruise = false;
      this.audio.play('cruiseOff', 0.8);
      this.audio.say('cruiseOff');
      return;
    }
    const why = this.craft.landed
      ? 'Lift off first'
      : this.masked
        ? 'Drive masked: hostiles close by'
        : this.places.hangarAt(this.craft.pos, 120)
          ? 'Clear the station first'
          : null;
    if (why) return this.notice(why, 'warn', 3);
    k.cruise = true;
    k.decoupled = false;
    k.throttle = Math.max(k.throttle, 0.75);
    this.craft.model.gearDown = false;
    this.audio.play('cruiseOn', 0.8);
    this.audio.say('cruiseOn');
  }

  private moveShip(dt: number): void {
    const { craft: c, controls: k } = this;
    const near = this.world.nearest;
    const air = this.world.light.air;
    this.ground = this.places.ground(c.pos);
    const g = this.ground;
    if (this.jump) return this.stepJump(dt);
    if (this.fold) {
      if (this.fold.step(c, dt)) this.endFold();
      return;
    }
    this.cruiseLimit = this.findCruiseLimit();
    const hostile = this.combat.hostiles.some((n) => n.craft.pos.distanceTo(c.pos) < 5000);
    if (hostile && !this.masked && k.cruise) {
      k.cruise = false;
      this.notice('Cruise dropped: hostiles', 'bad');
    }
    this.masked = hostile;
    const seated = this.mode === 'seat';
    const ctl = seated ? k : idleControls();
    if (c.landed) return this.stayLanded(c, ctl, dt);
    if (this.autoland) {
      const push = k.x || k.y || Math.abs(k.pitch) > 0.5 || Math.abs(k.yaw) > 0.5;
      if (seated && push) {
        this.autoland = null;
        this.notice('Automatic landing off', 'info', 2.5);
      } else {
        const done = this.autoland.step(c, dt);
        if (done || (g && g.altitude < this.clearance() + 0.4)) this.touchDown(g);
        return;
      }
    }
    if (k.cruise && near && near.altitude < 260 && near.body.landable) {
      k.cruise = false;
      k.throttle = Math.min(k.throttle, 0.5);
    }
    const gravity = near
      ? near.body.gravity *
        (near.body.radius / Math.max(near.body.radius, near.altitude + near.body.radius)) ** 2
      : 0;
    const down = near ? near.body.position.clone().sub(c.pos).normalize() : new Vector3(0, -1, 0);
    const { boostOn } = c;
    c.step(ctl, dt, this.cruiseLimit, gravity, down, air);
    if (c.boostOn && !boostOn) {
      this.shake = Math.max(this.shake, 0.5);
      this.audio.play('takeoff', 0.45);
    } else if (boostOn && c.boostSpent) {
      this.audio.play('cruiseOff', 0.5);
      this.notice('Boost empty: let go to recharge', 'warn', 2.5);
    }
    c.pos.addScaledVector(c.vel, dt);
    this.hitThings(dt);
    // Friction with thick air at speed.
    const speed = c.vel.length();
    const heat = saturate((speed - 1500) / 5000) * saturate(air * 14);
    this.heatFx += (heat - this.heatFx) * damp(2, dt);
    // The airframe talks: a tremble on boost, a buffet in thick air.
    const buffet = saturate(speed / 1600) * saturate(air * 1.5) * 0.22;
    this.shake = Math.max(this.shake, this.heatFx * 0.35, c.boosting * 0.1 + buffet);
    this.wake(dt);
    this.leaveTrails(air);
    this.updateSkim(dt);
  }

  /** Speed close to something solid pays: it fills the boost back up. */
  private updateSkim(dt: number): void {
    const { craft: c, ground: g } = this;
    const speed = c.vel.length();
    let near = 0;
    const pace = saturate((speed - c.perf.speed * 0.6) / (c.perf.speed * 0.4));
    if (pace > 0 && !c.landed && !c.cruising && !this.autoland && this.mode === 'seat') {
      if (g && g.kind !== 'hangar') {
        // Beside a cliff it is the way to the rock face that counts.
        const lean = g.altitude < 400 ? Math.max(0.2, g.up.dot(g.normal)) : 1;
        near = 1 - (g.altitude * lean - this.clearance()) / 110;
        near = Math.max(near, 1 - (g.ceiling - this.clearance()) / 60);
        if (this.courses.inside && this.places.walls(c.pos, c.radius + 26, g))
          near = Math.max(near, 0.7);
      }
      for (const r of this.fields.rocks) {
        if (r.left <= 0) continue;
        const gap = r.pos.distanceTo(c.pos) - r.size * 0.9 - c.radius * 0.6;
        if (gap < 80) near = Math.max(near, 1 - gap / 80);
      }
      if (near <= 0 && this.places.collide(c.pos, c.radius * 0.55 + 45)) near = 0.7;
      for (const n of this.combat.npcs)
        if (n.craft.radius > 30 && n.craft.pos.distanceTo(c.pos) < n.craft.radius * 0.6 + 60)
          near = Math.max(near, 0.7);
    }
    const want = saturate(near * 1.6) * pace;
    this.skim += (want - this.skim) * damp(want > this.skim ? 9 : 3, dt);
    if (this.skim < 0.08) {
      if (this.skimTime > 4 && !this.sortie)
        this.notice(`Skimmed for ${this.skimTime.toFixed(1)} s`, 'good', 3);
      this.skimTime = 0;
      return;
    }
    this.skimTime += dt;
    c.boostCharge = Math.min(1, c.boostCharge + this.skim * 0.26 * dt);
    if (c.boostCharge > 0.3) c.boostSpent = false;
    this.shake = Math.max(this.shake, this.skim * 0.13);
  }

  /** Lights up the ore in every rock around the ship. */
  scan(): void {
    if (this.time - this.scanned < SCAN_WAIT) return;
    if (!this.fields.field)
      return this.notice('Nothing to scan: ore is in the asteroid fields', 'warn', 3);
    this.scanned = this.time;
    const c = this.craft;
    this.audio.play('spool', 0.35);
    this.audio.play('confirm', 0.7);
    for (let i = 0; i < 3; i++)
      this.fx.puff('ring', c.pos, c.vel, 30 + i * 40, 1.1 + i * 0.25, [0.5, 1, 0.9], 1.4, 14);
    const seen = this.fields.around(c.pos, 6000);
    const rare = seen.filter((r) => r.ore === 'exotic').length;
    this.notice(
      rare ? `${seen.length} rocks, ${rare} exotic` : `${seen.length} rocks in range`,
      rare ? 'good' : 'info',
      3,
    );
  }

  /** Rocks worth pointing out, best first. More of them while a scan is fresh. */
  get rocks(): Rock[] {
    const fresh = this.time - this.scanned < SCAN_LASTS;
    if (!this.fields.field || (this.tool !== 'laser' && !fresh)) return [];
    const c = this.craft;
    const list = this.fields.around(c.pos, fresh ? 6000 : 2200);
    const near = list.slice(0, fresh ? 10 : 7);
    if (fresh)
      near.push(
        ...list
          .slice(10)
          .filter((r) => r.ore === 'exotic')
          .slice(0, 4),
      );
    return near;
  }

  /** Marks set by whatever is going on. */
  get beacons(): Beacon[] {
    if (this.sortie) return this.sortie.beacons();
    if (this.jobs.active) return this.jobs.beacons;
    const course = this.courses.beacons;
    return course.length ? course : this.signals.beacons;
  }
  get task(): Task | null {
    if (this.jobs.active) return this.jobs.task;
    return this.sortie?.task ?? this.courses.task ?? this.signals.scene?.task ?? null;
  }

  jolt(k: number): void {
    this.shake = Math.max(this.shake, k);
  }

  /** Keeps a wingman at a place beside the player. */
  formUp(n: Npc, offset: Vector3, dt: number): void {
    const { craft: c } = this;
    const m = n.craft;
    const slot = c.toWorld(offset.clone());
    const want = slot.sub(m.pos).multiplyScalar(0.9);
    if (want.length() > 420) want.setLength(420);
    m.vel.lerp(want.add(c.vel), damp(3, dt));
    m.pos.addScaledVector(m.vel, dt);
    m.rot.slerp(c.rot, damp(2.2, dt));
    m.thrust += (c.thrust - m.thrust) * damp(3, dt);
    m.boosting += (c.boosting - m.boosting) * damp(3, dt);
  }

  /** Wing-tip ribbons: vapour from hard turns and speed in air, ions under boost in space. */
  private leaveTrails(air: number): void {
    const { craft: c, world } = this;
    const speed = c.vel.length();
    const pull = Math.hypot(c.rate.x, c.rate.y * 0.6) * saturate((speed - 90) / 250);
    const wet = saturate(air * 1.4) * saturate(pull * 1.1 + (speed - 700) / 700);
    const ions = c.boosting * (1 - wet);
    const l = world.light;
    const white = l.color.clone().multiplyScalar(0.12).add(l.sky.clone().multiplyScalar(0.16));
    const [r, g, b] = gunColor(this.spec.id);
    const k = 0.22 * this.lampLevel;
    const color: [number, number, number] =
      wet > ions ? [white.x, white.y, white.z] : [r * k, g * k, b * k];
    c.model.tips.forEach((tip, i) =>
      this.fx.trail(
        `me/${i}`,
        c.toWorld(tip.clone()),
        Math.max(wet, ions * 0.8),
        color,
        wet > ions ? 0.2 : 0.1,
        wet > ions ? 1.3 : 0.7,
      ),
    );
  }

  /** Dust or spray torn off the surface by a ship passing low and fast. */
  private wake(dt: number): void {
    const { craft: c, ground: g } = this;
    if (!g?.body || g.kind === 'pad') return;
    const speed = c.vel.length();
    const reach = c.radius * 4 + 18;
    const force = (1 - g.altitude / reach) * saturate((speed - 40) / 160);
    if (force <= 0) return;
    this.wakeDue += dt * 130 * force;
    const water = g.kind === 'water';
    const tint: [number, number, number] = water
      ? [0.8, 0.88, 0.92]
      : (g.body.terrain.palette.mid.map((v) => 0.25 + v * 0.75) as [number, number, number]);
    for (; this.wakeDue > 1; this.wakeDue--) {
      const back = Math.random() * (speed * dt + c.radius) - c.radius * 0.6;
      const at = c.pos
        .clone()
        .addScaledVector(g.up, -g.altitude + 0.4)
        .addScaledVector(c.vel, -back / Math.max(speed, 1));
      const side = new Vector3().crossVectors(c.vel, g.up).normalize();
      const s = (Math.random() - 0.5) * 2;
      at.addScaledVector(side, s * c.radius * 0.8);
      // The plume is dragged along under the ship before it falls behind.
      const vel = side
        .multiplyScalar(s * (6 + force * 16))
        .addScaledVector(g.up, 2 + Math.random() * (water ? 11 : 6) * force)
        .addScaledVector(c.vel, 0.72 + Math.random() * 0.22);
      const life = 0.7 + Math.random() * 0.7;
      this.fx.puff('smoke', at, vel, 1.2 + c.radius * 0.12, life, tint, 1, 3.4, 0.9);
    }
  }
  private wakeDue = 0;

  /** How fast this feels: 0 at rest, 1 flat out, on a scale that fits cruise as well. */
  private get rush(): number {
    const c = this.craft;
    if (c.landed || this.fold || this.jump) return 0;
    const v = c.vel.length();
    if (c.cruising || v > c.perf.boost)
      return clamp(0.55 + Math.log10(Math.max(v, 100) / 1000) * 0.11, 0.2, 1);
    return clamp(v / c.perf.boost, 0, 1) ** 0.75 * 0.75;
  }

  clearance(): number {
    const s = this.craft.model.sidecar;
    return this.craft.model.gear > 0.5 ? -s.groundY : -s.bounds.min[1] - 0.6;
  }

  private findCruiseLimit(): number {
    const c = this.craft;
    let limit = CRUISE_TOP;
    for (const b of this.system.bodies) {
      const alt = c.pos.distanceTo(b.position) - b.radius;
      limit = Math.min(limit, Math.max(alt, 0) * 0.36);
    }
    const near = this.world.nearest;
    if (near) limit = Math.min(limit, Math.max(near.altitude, 0) * 0.36);
    for (const s of this.system.stars)
      limit = Math.min(limit, Math.max(0, c.pos.distanceTo(s.position) - s.radius * 1.4) * 0.36);
    for (const s of this.system.stations)
      limit = Math.min(limit, Math.max(0, c.pos.distanceTo(s.position) - 700) * 0.45);
    if (this.fields.field) limit = Math.min(limit, 1400);
    return Math.max(limit, c.perf.speed * 0.5);
  }

  private hitThings(_dt: number): void {
    const c = this.craft;
    const g = this.places.ground(c.pos);
    this.ground = g;
    const down = this.clearance();
    const steep = !!g && g.up.dot(g.normal) < 0.8;
    const walls = g ? this.places.walls(c.pos, c.radius * 0.6, g) : null;
    if (walls) this.scrape(walls);
    else if (g && steep && g.altitude < down)
      this.scrape(g.normal.clone().multiplyScalar((down - g.altitude) * g.up.dot(g.normal)));
    else if (g && g.altitude < down) {
      const vn = -c.vel.dot(g.up);
      const flat = c.vel.clone().addScaledVector(g.up, vn);
      const level = c.up.dot(g.normal);
      const gentle = vn < 14 && flat.length() < 40 && level > 0.75;
      if (c.model.gear > 0.5 && gentle && this.controls.y <= 0) return this.touchDown(g);
      c.pos.addScaledVector(g.up, down - g.altitude);
      if (vn > 0) {
        const racing = this.courses.inside;
        c.vel.addScaledVector(g.up, vn * 1.25).multiplyScalar(racing ? 0.95 : 0.82);
        const drag = racing ? 0.02 : 0.14;
        const damage = Math.max(0, vn - 10) * 1.5 + Math.max(0, flat.length() - 90) * drag;
        this.crash(damage, c.pos.clone().addScaledVector(g.up, -down));
        this.fx.dust(c.pos.clone().addScaledVector(g.up, -down), g.up, 5, 10, this.groundTint(g));
      }
      this.controls.cruise = false;
      if (!this.courses.inside) this.controls.throttle *= 0.6;
    } else if (
      g &&
      g.altitude < 26 &&
      c.hover > 0.25 &&
      g.kind !== 'hangar' &&
      Math.random() < 0.35
    )
      this.fx.dust(
        c.pos.clone().addScaledVector(g.up, -g.altitude + 0.4),
        g.up,
        c.radius * 0.7,
        1,
        this.groundTint(g),
      );
    const solid =
      this.places.collide(c.pos, c.radius * 0.55) ??
      this.courses.collide(c.pos, c.radius * 0.5) ??
      this.fields.collide(c.pos, c.radius * 0.6);
    const push = solid ?? this.combat.bump(c.pos, c.radius * 0.5);
    if (push) {
      c.pos.add(push);
      const n = push.normalize();
      const vn = -c.vel.dot(n);
      if (vn > 0) {
        c.vel.addScaledVector(n, vn * 1.35);
        // Clipping another ship in a fight hurts, but does not end it.
        const damage = Math.min(Math.max(0, vn - 12) * 0.9, solid ? Infinity : 45);
        this.crash(damage, c.pos.clone().addScaledVector(n, -c.radius * 0.6));
        this.controls.cruise = false;
      }
    }
  }

  /** A brush with a cliff: pushed off it, slowed, and hurt by how squarely it was met. */
  private scrape(push: Vector3): void {
    const c = this.craft;
    c.pos.add(push);
    const n = push.normalize();
    const vn = -c.vel.dot(n);
    this.controls.cruise = false;
    if (vn <= 0) return;
    const at = c.pos.clone().addScaledVector(n, -c.radius * 0.5);
    c.vel.addScaledVector(n, vn * 1.3).multiplyScalar(0.96);
    this.crash(Math.max(1, (vn - 12) * 0.55), at);
    if (this.ground) this.fx.dust(at, n, 4, 6, this.groundTint(this.ground));
  }

  /** Colour of what the thrusters kick up: soil, or spray over the sea. */
  private groundTint(g: Ground): [number, number, number] {
    if (g.kind === 'water' && g.body?.kind !== 'lava') return [0.62, 0.68, 0.72];
    const p = this.world.nearest?.body.terrain.palette.mid ?? [0.4, 0.4, 0.4];
    return [p[0] * 0.5, p[1] * 0.5, p[2] * 0.5];
  }

  private crash(damage: number, at: Vector3): void {
    const c = this.craft;
    if (damage < 0.5) return;
    c.hit(damage);
    this.shake = Math.min(1.4, this.shake + damage * 0.03);
    this.fx.impact(at, c.vel, [1, 0.7, 0.35], 2);
    this.audio.play('crash', clamp(damage / 40, 0.2, 1));
    if (damage > 12) this.pipeline.look.hurt = Math.max(this.pipeline.look.hurt, 0.5);
    if (c.hull <= 0) this.die('Hull lost on impact');
  }

  private touchDown(g: Ground | null): void {
    const c = this.craft;
    if (!g) return;
    this.autoland = null;
    c.landed = g;
    c.vel.set(0, 0, 0);
    this.controls.throttle = 0;
    this.controls.cruise = false;
    this.stick.x = this.stick.y = 0;
    this.audio.play('land', 0.9);
    this.audio.say('touchdown');
    this.shake = Math.max(this.shake, 0.25);
    if (g.kind !== 'hangar')
      this.fx.dust(
        c.toWorld(new Vector3(0, c.model.sidecar.groundY, 0)),
        g.up,
        c.radius,
        16,
        this.groundTint(g),
      );
    this.port = g.station ?? (g.kind === 'pad' ? g.settlement : null);
    // The trip is over, so its marker goes and the next step can set its own.
    if (this.nav && (this.nav.key === this.port?.id || this.nav.key === g.body?.id))
      this.nav = null;
    if (g.body && !this.profile.landedOn.includes(g.body.id)) {
      this.profile.landedOn.push(g.body.id);
      this.notice(`First landing on ${g.body.name}`, 'good', 6);
    }
    if (this.port) {
      this.notice(`Docked at ${this.port.name}`, 'good');
      this.deliver(this.port);
      this.jobs.docked(this.port.id);
    }
    this.save();
  }

  private stayLanded(c: Craft, k: Controls, dt: number): void {
    const g = this.ground;
    if (g) c.settle(g, this.clearance(), dt);
    if (k.y > 0 || k.throttle > 0.08) {
      if (this.ramped() || c.model.ramp > 0.1) {
        c.model.rampOpen = false;
        this.notice('Closing the ramp', 'info', 2);
        this.controls.throttle = 0;
        return;
      }
      c.landed = null;
      if (g?.station) this.comms.say('clearOut', g.station.name, this.time, { gap: 90 });
      this.port = null;
      c.vel.copy(g?.up ?? c.up).multiplyScalar(7);
      c.pos.addScaledVector(g?.up ?? c.up, 0.15);
      this.audio.play('takeoff', 0.9);
    }
  }

  private ramped(): boolean {
    return this.craft.model.rampOpen;
  }

  startAutoland(): void {
    const c = this.craft;
    if (this.autoland) {
      this.autoland = null;
      return this.notice('Automatic landing off', 'info', 2.5);
    }
    if (c.landed || this.fold || this.jump) return;
    c.model.gearDown = true;
    this.controls.cruise = false;
    const clear = -c.model.sidecar.groundY;
    const dock = this.places.stations.find((s) => s.station.position.distanceTo(c.pos) < 9000);
    if (dock) {
      const pad = this.places.pads[0]!.pos;
      const approach = new Vector3(...this.models.station.approach.pos);
      this.autoland = Autoland.station(dock, c, new Vector3(...pad), clear, approach);
      this.notice(`${dock.station.name} has your ship`, 'info');
      this.comms.say('clearIn', dock.station.name, this.time, { gap: 90 });
      this.audio.play('confirm', 0.8);
      return;
    }
    const g = this.places.ground(c.pos);
    if (g && g.ceiling < Infinity) return this.notice('Not under a roof', 'warn', 3);
    if (g && g.altitude < 12000) {
      const town = this.places.settlementNear(c.pos, 9000);
      const to = town ? town.origin.clone().addScaledVector(g.up, 1.2) : null;
      this.autoland = Autoland.surface(
        c,
        g.up,
        g.altitude,
        clear,
        to,
        (p) => this.places.ground(p)?.altitude ?? Infinity,
      );
      this.notice(town ? `Landing at ${town.settlement.name}` : 'Landing here', 'info');
      this.audio.play('confirm', 0.8);
      return;
    }
    this.notice('Nothing to land on: get under 12 km, or within 9 km of a station', 'warn');
  }

  // --------------------------------------------------------- fold and jump

  /** Folds to the nav point, or jumps when a star is plotted. */
  engage(): void {
    if (this.spoolKind) {
      this.spoolKind = null;
      this.spool = 0;
      return this.notice('Drive spool cancelled', 'info', 2);
    }
    if (this.fold || this.jump) return;
    const why = this.driveBlock();
    if (why) return this.notice(why, 'warn', 3.5);
    this.spoolKind = this.destination ? 'jump' : 'fold';
    this.spool = 0;
    this.controls.cruise = false;
    this.autoland = null;
    this.craft.model.gearDown = false;
    this.audio.play('spool', 0.9);
    this.audio.say('jumpCharging');
  }

  driveBlock(): string | null {
    const c = this.craft;
    if (c.landed) return 'Lift off first';
    if (this.places.hangarAt(c.pos, 60)) return 'Clear the hangar first';
    if (this.masked) return 'Drive masked: hostiles close by';
    if (this.courses.racing) return 'Not during a run';
    if (this.jobs.bound) return 'The convoy needs you here';
    const g = this.ground;
    if (g && g.altitude < 1500) return 'Too low: climb above 1.5 km';
    if (this.destination) {
      if (this.jumpCost(this.destination) > this.ship.fuel) return 'Not enough fuel for that jump';
      return null;
    }
    if (!this.nav) return 'No destination: open the map or press target';
    if (this.nav.at.distanceTo(c.pos) - this.nav.radius < 4e5 && this.nav.kind !== 'body')
      return 'Too close to fold: use cruise';
    if (this.nav.kind === 'body' && this.nav.at.distanceTo(c.pos) < this.nav.radius * 1.9)
      return 'Already there';
    return null;
  }

  /** What stops a short fold to a signal, or null. */
  hopBlock(): string | null {
    const c = this.craft;
    if (this.fold || this.jump) return 'Already folding';
    if (c.landed) return 'Lift off first';
    if (this.places.hangarAt(c.pos, 60)) return 'Clear the hangar first';
    if (this.masked) return 'Drive masked: hostiles close by';
    if (this.ground && this.ground.altitude < 1500) return 'Too low: climb above 1.5 km';
    return null;
  }

  /** A quick fold to somewhere that is not on the map. */
  hop(at: Vector3, name: string, then: () => void): void {
    const c = this.craft;
    this.spoolKind = null;
    this.spool = 0;
    this.autoland = null;
    this.controls.cruise = false;
    c.model.gearDown = false;
    this.hopped = then;
    const beyond = at.clone().multiplyScalar(2).sub(c.pos);
    this.fold = new Fold(c, at, beyond, name, this.system, 5.5);
    this.audio.play('fold', 1);
  }

  jumpCost(star: StarRef): number {
    return starDistance(star.pos, this.system.star.pos) / this.jumpRange;
  }

  private updateSpool(dt: number): void {
    if (!this.spoolKind) {
      this.spool = Math.max(0, this.spool - dt);
      return;
    }
    const why = this.driveBlock();
    if (why) {
      this.spoolKind = null;
      this.notice(why, 'warn');
      return;
    }
    this.spool += dt / (this.spoolKind === 'jump' ? 4 : 2.8);
    this.shake = Math.max(this.shake, this.spool * 0.12);
    if (this.spool < 1) return;
    this.spool = 0;
    const kind = this.spoolKind;
    this.spoolKind = null;
    if (kind === 'fold' && this.nav) {
      const sun = this.system.stars[0]!.position;
      const { at, look } = foldArrival(this.nav, this.craft.pos, sun, this.places);
      this.fold = new Fold(this.craft, at, look, this.nav.name, this.system);
      this.audio.play('fold', 1);
    } else if (kind === 'jump' && this.destination) {
      this.jump = new Jump(this.destination);
      this.audio.play('fold', 1);
    }
  }

  private endFold(): void {
    const nav = this.nav;
    const long = this.fold!.distance;
    this.fold = null;
    this.controls.throttle = 0.35;
    this.audio.play('arrive', 1);
    this.shake = 0.5;
    if (this.hopped) {
      const then = this.hopped;
      this.hopped = null;
      return then();
    }
    this.jobs.landed = this.time;
    if (nav) this.notice(`Arrived: ${nav.name}`, 'info', 3);
    this.ambush(nav, long);
    this.save();
  }

  /** Raiders wait where contracts say, and sometimes where they do not. */
  private ambush(nav: NavPoint | null, distance: number): void {
    const { system, profile } = this;
    const wanted = profile.missions.find(
      (m) =>
        m.kind === 'bounty' &&
        m.system === system.star.id &&
        m.target === nav?.key &&
        m.done < m.kills!,
    );
    let n = 0;
    if (wanted) n = wanted.kills! - wanted.done;
    else if (this.jobs.expected) return;
    else if (profile.tutorial >= 5 && distance > 1e8 && this.time > this.encounter) {
      const risk = nav?.kind === 'field' ? 0.7 : nav?.kind === 'station' ? 0.05 : 0.2;
      if (Math.random() < risk * (1.15 - system.security)) {
        n = 1 + Math.floor(Math.random() * 2.4);
        // A wing draws a bigger crowd.
        if (Math.random() < this.crew.flyers.length * 0.45) n++;
      }
    }
    if (n) this.spawnRaiders(n, wanted ? 1 + Math.min(3, wanted.kills! - 1) : undefined);
  }

  spawnRaiders(n: number, level?: number, line?: Radio): void {
    const c = this.craft;
    this.encounter = this.time + 240;
    const lvl = level ?? clamp(Math.floor(this.profile.stats.kills / 6), 0, 5);
    const side = new Vector3(1, 0, 0).applyQuaternion(c.rot);
    for (let i = 0; i < Math.min(n, 5); i++) {
      const at = c.pos
        .clone()
        .addScaledVector(c.forward, 2600 + i * 180)
        .addScaledVector(side, (i - n / 2) * 260)
        .addScaledVector(c.up, Math.random() * 400 - 100);
      const raider = this.combat.spawnRaider(at, c.pos, lvl);
      this.traffic.foldIn(raider, at, c.pos.clone().sub(at), 220);
      if (line && !i) this.comms.say(line, raider.name, this.time + 1.5, { gap: 60 });
    }
    this.alarm(n);
  }

  /** Tells the pilot about company and picks the nearest. */
  alarm(n: number): void {
    this.notice(n > 1 ? `${n} raiders ahead` : 'Raider ahead', 'bad', 5);
    this.audio.say('hostile', true);
    this.targetHostile();
  }

  private stepJump(dt: number): void {
    const j = this.jump!;
    const c = this.craft;
    c.thrust = c.boosting = 1;
    c.vel.copy(c.forward).multiplyScalar(300);
    c.rate.multiplyScalar(0.92);
    // Wait in the tunnel until the far side exists.
    if (j.t < 0.55 || j.ready) j.t = Math.min(1, j.t + dt / j.duration);
    if (j.t >= 0.5 && !j.swapped) {
      j.swapped = true;
      const from = this.system.star;
      const cost = this.jumpCost(j.star);
      this.ship.fuel = Math.max(0, this.ship.fuel - cost);
      this.profile.stats.lightYears += starDistance(from.pos, j.star.pos);
      this.enterSystem(j.star);
      this.destination = null;
      c.pos.copy(arrivalPoint(this.system));
      const host =
        this.system.stations[0]?.body ??
        this.system.bodies.find((b) => b.landable) ??
        this.system.bodies[0];
      const look = (host?.position ?? this.system.stars[0]!.position).clone().sub(c.pos);
      c.rot.copy(lookAlong(look.normalize(), new Vector3(0, 1, 0)));
      this.chaseRot.copy(c.rot);
      this.camera.copy(c.pos);
      if (!this.profile.visited.includes(j.star.id)) this.profile.visited.push(j.star.id);
      const ready = host ? this.world.require(host).catch(() => null) : Promise.resolve();
      void Promise.race([ready, sleep(9000)]).then(() => (j.ready = true));
    }
    if (j.t >= 1) {
      this.jump = null;
      this.controls.throttle = 0.4;
      this.audio.play('arrive', 1);
      this.audio.say('jumpComplete');
      this.shake = 0.7;
      const s = this.system;
      this.notice(`${s.star.name}`, 'good', 6);
      if (s.stations.length) this.nav = this.navs[0] ?? null;
      this.save();
      ui.touch();
    }
  }

  // ----------------------------------------------------------------- targets

  setNav(key: string | null): void {
    this.nav = this.navs.find((n) => n.key === key) ?? null;
    if (this.nav) this.destination = null;
    this.audio.play('confirm', 0.6);
    ui.touch();
  }

  plot(star: StarRef | null): void {
    this.destination = star && star.id !== this.system.star.id ? star : null;
    if (this.destination) this.nav = null;
    this.audio.play('confirm', 0.6);
    ui.touch();
  }

  private targetAhead(): void {
    const c = this.craft;
    const f = FORWARD.clone().applyQuaternion(this.pipeline.camera.quaternion);
    let best = 0.35;
    let npc: Npc | null = null;
    let nav: NavPoint | null = null;
    const v = new Vector3();
    for (const n of this.combat.npcs) {
      const a = f.angleTo(v.copy(n.craft.pos).sub(c.pos));
      if (a < best && v.length() < 15000) {
        best = a * 0.6;
        npc = n;
      }
    }
    for (const n of this.navs) {
      v.copy(n.at).sub(c.pos);
      const size = Math.atan2(n.radius, v.length());
      const a = Math.max(0, f.angleTo(v) - size * 0.8) + (n.kind === 'settlement' ? 0.02 : 0);
      if (a < best) {
        best = a;
        nav = n;
        npc = null;
      }
    }
    if (npc) {
      this.lock = npc;
      this.lockOn = 0;
      this.audio.play('confirm', 0.6);
    } else if (nav) this.setNav(nav.key);
  }

  private targetHostile(): void {
    const c = this.craft;
    const list = this.combat.hostiles.sort(
      (a, b) => a.craft.pos.distanceToSquared(c.pos) - b.craft.pos.distanceToSquared(c.pos),
    );
    const i = this.lock ? list.indexOf(this.lock) : -1;
    this.lock = list[(i + 1) % Math.max(1, list.length)] ?? null;
    this.lockOn = 0;
  }

  private updateLock(dt: number): void {
    if (this.lock && !this.combat.npcs.includes(this.lock)) {
      this.lock = this.combat.hostiles[0] ?? null;
      this.lockOn = 0;
    }
    const n = this.lock;
    if (!n || n.stance !== 'hostile' || !this.ship.missiles) {
      this.lockOn = 0;
      return;
    }
    const v = n.craft.pos.clone().sub(this.craft.pos);
    const ok = v.length() < 6000 && this.craft.forward.angleTo(v) < 0.34;
    const was = this.lockOn;
    this.lockOn = clamp(this.lockOn + (ok ? dt / 1.5 : -dt * 1.5), 0, 1);
    if (was < 1 && this.lockOn >= 1) {
      this.audio.play('locked', 0.8);
      if (this.time - this.lastKill > 2) this.audio.say('targetLocked');
    }
  }

  /** Decoy charges, and the alarm that asks for them. */
  private defend(dt: number): void {
    const { craft: c, input: i } = this;
    this.decoys = Math.min(DECOYS, this.decoys + dt / DECOY_RELOAD);
    this.threat = this.combat.inbound(c);
    if (this.threat) {
      const d = this.threat.pos.distanceTo(c.pos);
      this.beep -= dt;
      if (this.beep <= 0) {
        this.audio.play('incoming', 0.75);
        // The beeps close up as it does.
        this.beep = clamp(d / 2600, 0.16, 0.9);
      }
      this.audio.say('missileInbound', true);
    } else this.beep = 0;
    if (!i.hit('decoy') || c.landed) return;
    if (this.decoys < 1) return this.notice('Decoys reloading', 'warn', 1.6);
    this.decoys--;
    const near = this.threat;
    const fooled = this.combat.release(c, 0.92);
    this.audio.play('decoy', 0.9);
    if (fooled) this.notice('Missile decoyed', 'good', 2.5);
    else if (near && near.pos.distanceTo(c.pos) > DECOY_RANGE)
      this.notice('Too early: let it come closer', 'warn', 2.5);
  }

  // ----------------------------------------------------------------- weapons

  private weapons(dt: number): void {
    const { craft: c, input: i, ship, spec } = this;
    this.gunTimer -= dt;
    const dir = c.forward;
    const trigger = i.down('fire') && !this.controls.cruise;
    if (this.tool === 'laser') {
      const nose = c.toWorld(c.model.anchor(c.model.sidecar.anchors.mining ? 'mining' : 'gun_0'));
      const hit = this.fields.raycast(c.pos, dir, 1500);
      const at = hit ? c.pos.clone().addScaledVector(dir, hit.distance) : null;
      this.rig.aim(hit?.rock ?? null, at, hit?.distance ?? 0);
      this.firing = trigger;
      if (trigger) {
        const end = at ?? nose.clone().addScaledVector(dir, 1500);
        this.beamFx(nose, end, !!at);
      }
      if (trigger && at && hit) {
        // The spot under the beam glows hotter as the charge builds.
        const heat = this.rig.charge;
        const size = 1.5 + heat * Math.min(9, 2 + hit.rock.size * 0.1);
        this.fx.puff('glow', at, new Vector3(), size, 0.09, [1, 0.45 + heat * 0.3, 0.2], 3, 0.4);
      }
      const power = spec.mining * upgradeFactor(ship, 'laser');
      const out = this.rig.update(trigger && !!hit, power, dt);
      if (out && hit) {
        this.fields.worked.set(hit.rock.key, hit.rock.left);
        this.crack(hit.rock, out.ore, out.result, at!);
        if (out.result === 'burst') this.crash(clamp(26 - hit.distance * 0.02, 4, 26), at!);
      }
      return;
    }
    this.rig.aim(null, null, 0);
    if (this.fields.field && !this.combat.hostiles.length && !trigger) {
      const rock = this.fields.raycast(c.pos, dir, 1500);
      if (rock) this.prompt = { key: 'tool', text: 'Mining laser' };
    }
    this.firing = trigger && !c.overheated;
    if (this.firing && this.gunTimer <= 0) {
      const guns = c.model.anchors('gun_');
      const muzzle = c.toWorld(guns[this.gunIndex++ % guns.length]!.clone());
      let aim = c.pos.clone().addScaledVector(dir, 900);
      // Gentle help: bend shots toward the lead point when the nose is close to it.
      let best = 0.055;
      for (const n of this.combat.hostiles) {
        const lead = Combat.lead(c.pos, c.vel, n.craft.pos, n.craft.vel);
        const a = dir.angleTo(lead.clone().sub(c.pos));
        if (a < best && n.craft.pos.distanceTo(c.pos) < 2600) {
          best = a;
          aim = lead;
        }
      }
      if (this.sortie) this.sortie.shots++;
      this.combat.fire(
        c,
        muzzle,
        aim.sub(muzzle).normalize(),
        spec.damage * upgradeFactor(ship, 'guns'),
        gunColor(spec.id),
        // From the seat the guns are an arm's length away.
        this.chase ? 1.1 : 0.3,
      );
      this.gunTimer = 1 / spec.fireRate;
      c.heat += 0.062 * (7 / spec.fireRate) * 0.9;
      if (c.heat >= 1) {
        c.overheated = true;
        this.audio.play('overheat', 0.8);
        this.audio.say('overheated');
      }
      this.shake = Math.max(this.shake, 0.06);
    }
    if (i.hit('missile')) {
      if (!ship.missiles) this.notice('No missiles left', 'warn', 2);
      else if (this.lockOn < 1 || !this.lock) this.notice('No lock', 'warn', 1.6);
      else {
        const rails = c.model.anchors('missile_');
        ship.missiles--;
        this.combat.launch(
          c,
          c.toWorld(rails[ship.missiles % rails.length]!.clone()),
          this.lock.craft,
          95,
        );
        this.audio.play('missile', 1);
      }
    }
  }

  private beamFx(from: Vector3, to: Vector3, hit: boolean): void {
    const heat = this.rig.charge;
    const inBand = heat >= this.rig.lo && heat <= this.rig.hi;
    const c: [number, number, number] = inBand ? [2, 5, 0.6] : [5, 2.4 - heat * 1.6, 0.5];
    const w = 0.09 + 0.05 * Math.sin(this.time * 60);
    this.fx.beam(from, to, c, w);
    this.fx.beam(from, to, [c[0] * 0.3, c[1] * 0.3, c[2] * 0.3], w * 4);
    if (hit && Math.random() < 0.7) this.fx.impact(to, new Vector3(), [1, 0.75, 0.3], 0.8);
  }

  /** Ore torn out of an asteroid drifts free, and the tractor beam reels it in. */
  private crack(
    rock: Rock,
    ore: [CommodityId, number][],
    result: 'clean' | 'weak' | 'burst',
    at: Vector3,
  ): void {
    const { fx, craft: c } = this;
    const size = Math.min(14, 3 + rock.size * 0.12);
    const out = at.clone().sub(rock.pos).normalize();
    if (result === 'burst') this.collectOre([], result, at, size);
    else {
      fx.dust(at, out, size, 8, [0.3, 0.28, 0.26]);
      const lit = ORE_LIGHT[rock.ore];
      fx.puff('glow', at, new Vector3(), size * 2.4, 0.4, lit, 7, 0.6);
      for (let i = 0; i < 14; i++) {
        const v = out
          .clone()
          .multiplyScalar(20 + Math.random() * 60)
          .add(jumble(60));
        fx.puff('spark', at, v, 0.5, 0.9, lit, 9, -0.5, 0.6);
      }
      this.audio.play(result === 'clean' ? 'crack' : 'crackWeak', 0.9);
    }
    for (const [id, n] of ore)
      for (let left = n; left > 0;) {
        const units = Math.min(left, result === 'clean' ? 2 : 3);
        left -= units;
        const vel = out
          .clone()
          .multiplyScalar(18 + Math.random() * 22)
          .add(jumble(26));
        this.drop(at.clone().add(jumble(size)), vel, id, units, `chunk_${rock.ore}`, 90);
      }
    if (rock.left > 0 || !this.models.has('frontier')) return;
    // Nothing left inside: the shell falls apart.
    fx.explosion(rock.pos, new Vector3(), Math.min(16, rock.size * 0.35));
    fx.dust(rock.pos, c.up, rock.size * 0.8, 16, [0.34, 0.31, 0.28]);
    for (let i = 0; i < 12; i++) {
      const from = jumble(rock.size * 0.7);
      this.scenery.add(this.models.part('frontier', `shard_${i % 4}`), rock.pos.clone().add(from), {
        vel: from.clone().multiplyScalar(0.25).add(jumble(6)),
        spin: jumble(1.6),
        life: 7 + Math.random() * 6,
        scale: rock.size * (0.06 + Math.random() * 0.12),
      });
    }
  }

  /** Sets something loose for the player to pick up. */
  drop(
    pos: Vector3,
    vel: Vector3,
    commodity: CommodityId,
    units: number,
    look: 'crate' | 'pod' | `chunk_${OreKind}`,
    life = 240,
  ): Loot {
    const fancy = look !== 'crate' && this.models.has('frontier');
    const model = fancy
      ? this.models.part('frontier', look)
      : this.models.part('props', 'container');
    const ore = look.startsWith('chunk');
    const loot: Loot = {
      pos: pos.clone(),
      vel: vel.clone(),
      kind: ore ? 'ore' : 'salvage',
      commodity,
      units,
      life,
      prop: this.scenery.add(model, pos, {
        spin: jumble(1),
        scale: ore ? 0.9 + units * 0.35 : 1,
        gain: ore ? 1.8 : 1.4,
      }),
    };
    this.pickups.push(loot);
    return loot;
  }

  private collectOre(
    ore: [CommodityId, number][],
    result: 'clean' | 'weak' | 'burst',
    at: Vector3,
    size: number,
  ): void {
    if (result === 'burst') {
      this.fx.explosion(at, new Vector3(), size);
      this.audio.play('burst', 0.9);
      this.notice('Overcharged: the seam blew apart', 'bad', 3);
      return;
    }
    this.fx.dust(at, this.craft.up, size, 8, [0.3, 0.28, 0.26]);
    this.audio.play(result === 'clean' ? 'crack' : 'crackWeak', 0.9);
    let free = holdFree(this.profile);
    for (const [id, n] of ore) {
      const take = Math.min(free, n);
      free -= take;
      if (take) {
        this.ship.cargo[id] = (this.ship.cargo[id] ?? 0) + take;
        this.profile.stats.mined += take;
        this.notice(`+${take} ${COMMODITIES[id].name}`, 'good', 3.5);
      }
      if (take < n) this.notice('Hold is full', 'warn', 3);
    }
    ui.touch();
  }

  /** Plays a sound somewhere in the world: quieter, duller and to one side. */
  hear(sound: Sound, at: Vector3, range: number, gain = 1): void {
    const far = clamp(at.distanceTo(this.camera) / range, 0, 1);
    this.audio.play(sound, gain * (1 - far) ** 2, this.panTo(at), far);
  }
  private panTo(at: Vector3): number {
    const v = at.clone().sub(this.camera);
    if (v.lengthSq() < 1) return 0;
    return clamp(
      v.normalize().applyQuaternion(this.pipeline.camera.quaternion.clone().invert()).x,
      -0.9,
      0.9,
    );
  }

  private onHit(damage: number, from: Vector3, hull: boolean): void {
    this.shake = Math.min(1.2, this.shake + damage * 0.03);
    this.input.rumble(hull ? 0.9 : 0.35, 0.6, 60 + damage * 4);
    this.hurt.push({ dir: from.clone().sub(this.craft.pos).normalize(), at: this.time });
    if (this.hurt.length > 6) this.hurt.shift();
    this.audio.play(hull ? 'hullHit' : 'shieldHit', 0.8, this.panTo(from));
    if (hull) this.pipeline.look.hurt = Math.max(this.pipeline.look.hurt, 0.35);
    if (this.autoland) this.autoland = null;
    if (this.craft.hull <= 0) this.die('Shot down');
  }

  private onKill(npc: Npc, mine: boolean, by: Npc | undefined): void {
    if (this.lock === npc) this.lock = null;
    this.sortie?.killed(npc, mine);
    const who = this.crew.of(by);
    this.jobs.killed(npc, mine || !!who);
    if (this.crew.of(npc)) return this.crew.lost(npc);
    if ((!mine && !who) || npc.stance !== 'hostile') return;
    if (mine) this.lastKill = this.time;
    // Nobody pays for a dead patrol.
    if (npc.role === 'patrol') return;
    const p = this.profile;
    if (mine) p.stats.kills++;
    if (this.sortie) return this.audio.say('targetDestroyed');
    if (who) {
      const share = this.crew.scored(who, npc.bounty);
      this.earn(share);
      this.notice(`${who.name} got ${npc.name}. Your share ${share} cr`, 'good', 5);
    } else {
      this.earn(npc.bounty);
      this.notice(`${npc.name} destroyed. Bounty ${npc.bounty} cr`, 'good', 5);
      this.audio.say('targetDestroyed');
      this.crew.cheer();
    }
    for (const m of p.missions)
      if (m.kind === 'bounty' && m.system === this.system.star.id && m.done < m.kills!) {
        m.done++;
        if (m.done >= m.kills!) this.complete(m);
        else this.notice(`${m.done} of ${m.kills} raiders`, 'info', 3);
        break;
      }
    const loot: CommodityId[] = [
      'alloy',
      'electronics',
      'munitions',
      'fuelcells',
      'machinery',
      'platinum',
      'synths',
    ];
    const n = 1 + Math.floor(Math.random() * 2);
    for (let i = 0; i < n; i++)
      this.drop(
        npc.craft.pos,
        npc.craft.vel.clone().multiplyScalar(0.25).add(jumble(8)),
        loot[Math.floor(Math.random() * loot.length)]!,
        1 + Math.floor(Math.random() * 3),
        'crate',
      );
    ui.touch();
  }

  private updatePickups(dt: number): void {
    const c = this.craft;
    for (const p of this.pickups.slice()) {
      p.life -= dt;
      p.vel.multiplyScalar(Math.exp(-0.35 * dt));
      const rel = c.pos.clone().sub(p.pos);
      const d = rel.length();
      const ore = p.kind === 'ore';
      const age = 90 - p.life;
      // Freshly cracked ore tumbles for a moment before the beam finds it.
      if (!c.dead && d < (ore ? 1800 : 420) && (!ore || age > 0.7)) {
        const pull = ore ? 160 + Math.min(420, age * 130) : 60;
        p.vel.lerp(rel.normalize().multiplyScalar(pull).add(c.vel), damp(ore ? 2.6 : 2, dt));
        this.fx.beam(p.pos, c.pos, ore ? [0.1, 0.13, 0.05] : [0.05, 0.16, 0.18], 0.3);
      }
      p.pos.addScaledVector(p.vel, dt);
      p.prop.pos.copy(p.pos);
      let gone = p.life < 0;
      if (d < c.radius + 7 + p.vel.distanceTo(c.vel) * dt && !c.dead) {
        gone = true;
        const id = p.commodity as CommodityId;
        const take = Math.min(holdFree(this.profile), p.units);
        if (take) {
          this.ship.cargo[id] = (this.ship.cargo[id] ?? 0) + take;
          if (ore) {
            this.profile.stats.mined += take;
            this.sortie?.mined(id, take);
          }
          this.gain(id, take);
          this.audio.play('pickup', ore ? 0.5 : 0.8);
        } else this.notice('Hold is full', 'warn', 3);
      }
      if (gone) {
        this.scenery.remove(p.prop);
        this.pickups.splice(this.pickups.indexOf(p), 1);
      }
    }
  }

  /** Says what came aboard, adding to the line already showing. */
  private gain(id: CommodityId, units: number): void {
    const { name } = COMMODITIES[id];
    const old = this.notices.find((n) => n.text.endsWith(` ${name}`) && n.text[0] === '+');
    if (old && this.time - old.at < 3) {
      old.text = `+${Number(old.text.slice(1).split(' ')[0]) + units} ${name}`;
      old.at = this.time - 0.2;
    } else this.notice(`+${units} ${name}`, 'good', 3.5);
    ui.touch();
  }

  // ----------------------------------------------------------------- on foot

  leaveSeat(): void {
    const c = this.craft;
    if (this.fold || this.jump) return;
    if (this.sortie) return this.notice('Not during a mission', 'warn', 2);
    this.mode = 'foot';
    this.controls.cruise = false;
    this.controls.throttle = c.landed ? 0 : this.controls.throttle;
    this.spoolKind = null;
    this.walker.enterShip(c.model.anchor('seatExit'), 0);
    this.chase = false;
    if (c.landed) {
      c.model.rampOpen = true;
      this.audio.play('ramp', 0.8);
    } else this.controls.throttle = 0;
    this.audio.play('seat', 0.8);
  }

  private takeSeat(quiet = false): void {
    this.mode = 'seat';
    this.craft.model.rampOpen = false;
    this.controls = idleControls();
    this.stick.x = this.stick.y = 0;
    this.free.yaw = this.free.pitch = 0;
    this.chaseRot.copy(this.craft.rot);
    if (!quiet) this.audio.play('seat', 0.8);
  }

  private onFoot(dt: number): void {
    const { input: i, walker: w, craft: c } = this;
    const sens = 0.0021 * this.settings.sensitivity;
    const [lx, ly, rx, ry] = i.sticks;
    w.look(
      i.dx * sens + rx * dt * 2.6,
      (i.dy * sens + ry * dt * 2.2) * (this.settings.invertY ? -1 : 1),
    );
    const fwd = clamp(i.axis('throttleUp', 'throttleDown') - ly, -1, 1);
    const side = clamp(i.axis('strafeRight', 'strafeLeft') + lx, -1, 1);
    const run = i.down('boost');
    if (w.inside) {
      if (c.model.openDoors(w.feet, dt)) this.audio.play('door', 0.7);
      const out = w.stepInside(c, fwd, side, run, dt);
      const g = this.places.ground(c.toWorld(w.feet.clone()));
      if (out && g) {
        w.stepOut(c, g);
        this.onStepOut(g);
      }
      const near = (name: string, r: number) => w.feet.distanceTo(c.model.anchor(name)) < r;
      if (near('seatExit', 1.3)) {
        this.prompt = { key: 'interact', text: 'Take the seat' };
        if (i.hit('interact') || i.hit('leaveSeat')) return this.takeSeat();
      } else if (
        Math.hypot(w.feet.x - c.model.anchor('bed').x, w.feet.z - c.model.anchor('bed').z) < 1.7
      ) {
        this.prompt = { key: 'interact', text: 'Rest and save' };
        if (i.hit('interact')) {
          this.save();
          this.notice('Saved', 'good', 2.5);
        }
      } else if (c.landed) {
        const ramp = c.model.sidecar.walk.find((a) => a.id === 'ramp')!;
        if (w.feet.z > ramp.min[1] - 2.2) {
          this.prompt = {
            key: 'interact',
            text: c.model.rampOpen ? 'Close the ramp' : 'Open the ramp',
          };
          if (i.hit('interact') && w.feet.z < ramp.min[1] + 0.3) {
            c.model.rampOpen = !c.model.rampOpen;
            this.audio.play('ramp', 0.9);
          }
        }
      }
    } else {
      c.model.openDoors(null, dt);
      const g = this.places.ground(w.feet);
      if (g) {
        const gravity = g.kind === 'hangar' ? 9.8 : (g.body?.gravity ?? 9.8);
        const back = w.stepOutside(this.places, c, g, gravity, fwd, side, run, i.down('jump'), dt);
        if (back) this.audio.play('step', 0.5);
        if (w.jetting && Math.random() < 0.6)
          this.fx.puff(
            'smoke',
            w.feet,
            g.up.clone().multiplyScalar(-6),
            0.25,
            0.7,
            [0.6, 0.6, 0.65],
            0.6,
            2,
          );
      }
      const at = this.portNear();
      if (at) {
        this.prompt = { key: 'interact', text: `${at.name} terminal` };
        if (i.hit('interact')) {
          this.port = at;
          return this.open('port');
        }
      } else this.handheld(dt);
    }
    if (w.stepped)
      this.audio.play(w.inside || this.ground?.kind === 'hangar' ? 'step' : 'stepSoft', 0.35);
  }

  private onStepOut(g: Ground): void {
    if (!g.body) return;
    for (const m of this.profile.missions)
      if (m.kind === 'survey' && m.target === g.body.id) this.complete(m);
  }

  /** A port terminal within arm's reach. */
  private portNear(): Port | null {
    const w = this.walker;
    for (const o of this.places.outposts.values())
      if (o.terminal.distanceTo(w.feet) < 3.4) return o.settlement;
    const bay = this.places.hangarAt(w.feet, 2);
    if (bay)
      for (const t of this.places.hangarTerminals(bay))
        if (t.distanceTo(w.feet) < 3.2) return bay.station;
    return null;
  }

  private handheld(dt: number): void {
    const { input: i, walker: w } = this;
    const eye = new Vector3();
    const rot = new Quaternion();
    w.view(this.craft, eye, rot);
    const dir = FORWARD.clone().applyQuaternion(rot);
    let seam: (Seam & { pos: Vector3 }) | null = null;
    let range = 9;
    for (const d of this.scatter.deposits) {
      if (d.left <= 0) continue;
      const t = hitSphere(eye, dir, d.pos, d.size * 0.75);
      if (t !== null && t < range) {
        range = t;
        seam = d;
      }
    }
    const at = seam ? eye.clone().addScaledVector(dir, range) : null;
    this.rig.aim(seam, at, range);
    const trigger = i.down('fire');
    this.firing = trigger;
    if (trigger) {
      const tip = eye.clone().add(new Vector3(0.3, -0.25, -0.95).applyQuaternion(rot));
      this.beamFxSmall(tip, at ?? eye.clone().addScaledVector(dir, 9), !!at);
    }
    const out = this.rig.update(trigger && !!seam, 1.3, dt);
    if (out && seam && at) {
      this.scatter.worked.set(seam.key, seam.left);
      this.collectOre(out.ore, out.result, at, 0.7);
      if (out.result === 'burst') this.pipeline.look.hurt = 0.6;
    }
    if (seam && !trigger) this.prompt = null;
  }

  private beamFxSmall(from: Vector3, to: Vector3, hit: boolean): void {
    const heat = this.rig.charge;
    const inBand = heat >= this.rig.lo && heat <= this.rig.hi;
    const c: [number, number, number] = inBand ? [1.6, 4, 0.5] : [4, 2 - heat * 1.3, 0.4];
    this.fx.beam(from, to, c, 0.012);
    if (hit && Math.random() < 0.5) this.fx.impact(to, new Vector3(), [1, 0.75, 0.3], 0.06);
  }

  // ----------------------------------------------------------- death and money

  private die(why: string): void {
    const c = this.craft;
    if (c.dead) return;
    c.dead = true;
    c.model.root.visible = false;
    this.fx.explosion(c.pos, c.vel, c.radius);
    this.audio.play('boom', 1);
    this.audio.play('death', 1);
    this.mode = 'dead';
    this.respawnAt = this.time + 3.2;
    this.fold = null;
    this.autoland = null;
    this.spoolKind = null;
    this.deathNote = why;
    this.chasePos.copy(this.camera);
    if (this.courses.insured && !this.sortie) {
      // Courses are flown under the marshals' insurance.
      this.respawnAt = Infinity;
      this.notice('Wrecked. Back to the start', 'bad', 4);
      void sleep(1300).then(() => this.courses.restart(true));
      return;
    }
    this.profile.stats.deaths++;
    this.sortie?.finish(false);
    this.save();
  }
  deathNote = '';

  /** What the insurer charges to print a replacement. */
  get excess(): number {
    return Math.min(this.profile.credits, Math.round(this.spec.price * 0.03));
  }

  async respawn(): Promise<void> {
    await this.fadeTo(1, 0.4);
    const p = this.profile;
    p.credits -= this.excess;
    const s = this.ship;
    s.cargo = {};
    s.hull = 1;
    s.fuel = Math.max(s.fuel, 0.5);
    // Whatever was aboard, or relied on this ship, went with it.
    p.missions = p.missions.filter(
      (m) => !carries(m) && m.kind !== 'convoy' && !(m.kind === 'recover' && m.done),
    );
    const port = (this.system.stations.length ? homePort(this.system) : portsOf(this.system)[0])
      ?.id;
    if (port) p.at = { kind: 'docked', port };
    else {
      p.system = SOL_ID;
      p.at = { kind: 'docked', port: homePort(buildSystem(this.catalog.byId(SOL_ID)!, [])).id };
    }
    this.pipeline.look.hurt = 0;
    await this.start(false);
  }

  /** Pays the pilot. Half goes to the patrol while there are fines to work off. */
  earn(credits: number): void {
    const p = this.profile;
    if (credits > 0) p.stats.earned += credits;
    const kept = Math.min(p.fines ?? 0, Math.ceil(credits / 2));
    if (kept > 0) {
      p.fines! -= kept;
      credits -= kept;
      this.notice(
        p.fines ? `${kept.toLocaleString('en-US')} cr went to your fines` : 'Fines paid off',
        'info',
        3,
      );
    }
    p.credits += credits;
    ui.touch();
  }

  /** Settles with the patrol, as far as the money goes. */
  payFines(): void {
    const p = this.profile;
    const n = Math.min(p.fines ?? 0, p.credits);
    if (n <= 0) return this.audio.play('deny', 0.7);
    p.fines! -= n;
    p.credits -= n;
    this.audio.play('trade', 0.8);
    this.save();
    ui.touch();
  }

  accept(m: Mission): boolean {
    const p = this.profile;
    if (p.missions.length >= 6)
      return (this.notice('Six contracts at once is the limit', 'warn'), false);
    if (carries(m) && holdFree(p) < m.units!)
      return (this.notice(`Needs ${m.units} units of free hold`, 'warn'), false);
    p.missions.push({ ...m });
    p.taken.push(m.id);
    if (p.taken.length > 200) p.taken.shift();
    this.audio.play('confirm', 0.8);
    this.save();
    ui.touch();
    return true;
  }

  abandon(id: string): void {
    if (this.jobs.active?.id === id) this.jobs.reset();
    this.profile.missions = this.profile.missions.filter((m) => m.id !== id);
    ui.touch();
  }

  complete(m: Mission): void {
    this.profile.missions = this.profile.missions.filter((x) => x.id !== m.id);
    this.earn(m.reward);
    this.notice(`Contract paid: ${m.reward.toLocaleString('en-US')} cr`, 'good', 6);
    this.audio.play('reward', 1);
    this.audio.say('contractComplete');
  }

  /** Hands over whatever contracts are due at a port. */
  deliver(port: Port): void {
    const s = this.ship;
    for (const m of this.profile.missions.slice()) {
      if (m.target !== port.id) continue;
      if (m.kind === 'haul' || (m.kind === 'recover' && m.done)) this.complete(m);
      if (m.kind === 'ore' && (s.cargo[m.commodity!] ?? 0) >= m.units!) {
        s.cargo[m.commodity!]! -= m.units!;
        this.complete(m);
      }
    }
  }

  buy(id: CommodityId, units: number): void {
    const port = this.port!;
    const p = this.profile;
    const q = quote(port, id, now(), p.pressure);
    const n = Math.min(units, q.stock, holdFree(p), Math.floor(p.credits / q.buy));
    if (n <= 0) return this.audio.play('deny', 0.7);
    p.credits -= n * q.buy;
    this.ship.cargo[id] = (this.ship.cargo[id] ?? 0) + n;
    pushMarket(p.pressure, port.id, id, -n, now());
    this.audio.play('trade', 0.8);
    this.save();
    ui.touch();
  }

  sell(id: CommodityId, units: number): void {
    const port = this.port!;
    const p = this.profile;
    const have = this.ship.cargo[id] ?? 0;
    const n = Math.min(units, have);
    if (n <= 0) return this.audio.play('deny', 0.7);
    const q = quote(port, id, now(), p.pressure);
    this.ship.cargo[id] = have - n;
    this.earn(n * q.sell);
    pushMarket(p.pressure, port.id, id, n, now());
    this.sold += n;
    this.audio.play('trade', 0.8);
    this.deliver(port);
    this.save();
    ui.touch();
  }
  sold = 0;

  get repairCost(): number {
    const c = this.craft;
    return Math.round((1 - c.hull / c.maxHull) * this.spec.price * 0.02);
  }
  get refuelCost(): number {
    return Math.round((1 - this.ship.fuel) * (400 + this.spec.price * 0.004));
  }
  get rearmCost(): number {
    return (this.spec.missiles - this.ship.missiles) * 220;
  }

  service(kind: 'repair' | 'refuel' | 'rearm'): void {
    const p = this.profile;
    const cost =
      kind === 'repair' ? this.repairCost : kind === 'refuel' ? this.refuelCost : this.rearmCost;
    if (cost <= 0) return;
    if (p.credits < cost) {
      this.audio.play('deny', 0.7);
      return this.notice('Not enough credits', 'warn', 2.5);
    }
    p.credits -= cost;
    if (kind === 'repair') this.craft.hull = this.craft.maxHull;
    if (kind === 'refuel') this.ship.fuel = 1;
    if (kind === 'rearm') this.ship.missiles = this.spec.missiles;
    this.audio.play('trade', 0.8);
    this.save();
    ui.touch();
  }

  buyUpgrade(id: UpgradeId): void {
    const s = this.ship;
    const level = s.upgrades[id] ?? 0;
    const cost = upgradePrice(id, level);
    if (level >= 3 || this.profile.credits < cost) return this.audio.play('deny', 0.7);
    this.profile.credits -= cost;
    s.upgrades[id] = level + 1;
    this.audio.play('reward', 0.8);
    this.notice(`${UPGRADES[id].name} level ${level + 1} fitted`, 'good');
    this.swapHull();
    this.save();
    ui.touch();
  }

  /** Buys a ship, or walks over to one already owned. */
  chooseShip(id: ShipId): void {
    const p = this.profile;
    if (id === p.active) return;
    const owned = p.ships.find((s) => s.id === id);
    if (!owned) {
      if (p.credits < SHIPS[id].price) return this.audio.play('deny', 0.7);
      p.credits -= SHIPS[id].price;
      p.ships.push(newShip(id));
    }
    const from = this.ship;
    const to = p.ships.find((s) => s.id === id)!;
    const load = cargoUsed(from) + freightUsed(p);
    if (load > cargoSpace(to)) {
      this.notice(
        `${SHIPS[id].name} holds ${cargoSpace(to)}, you carry ${load}. Sell some first`,
        'warn',
      );
      this.audio.play('deny', 0.7);
      this.save();
      ui.touch();
      return;
    }
    // The dock crew moves everything across.
    to.cargo = from.cargo;
    from.cargo = {};
    this.ship.hull = this.craft.hull / this.craft.maxHull;
    p.active = id;
    this.audio.play('reward', 0.8);
    this.swapHull();
    this.save();
    ui.touch();
  }

  private swapHull(): void {
    const at = this.port;
    this.ship.hull = clamp(this.ship.hull, 0.05, 1);
    const inSeat = this.mode === 'seat' || this.walker.inside;
    this.buildCraft();
    if (at) void this.placeAtPort(at.id);
    if (inSeat) this.takeSeat(true);
    else this.craft.model.rampOpen = true;
  }

  // ---------------------------------------------------------------- tutorial

  private updateTutorial(): void {
    const step = this.tutorial;
    if (!step || this.mode === 'dead') return;
    if (step.nav && !this.nav && !this.destination && !this.fold) {
      const key = step.nav(this);
      if (key) this.nav = this.navs.find((n) => n.key === key) ?? null;
    }
    if (!step.done(this)) return;
    this.profile.tutorial++;
    this.earn(step.reward);
    this.audio.play('reward', 0.7);
    this.save();
  }

  // ------------------------------------------------------------------ camera

  private placeCamera(dt: number): void {
    const { craft: c, pipeline } = this;
    const cam = pipeline.camera;
    const shake = this.shake * this.settings.shake;
    const jitter = (f: number) => Math.sin(this.time * f) * Math.sin(this.time * f * 0.37 + 1.3);
    let fov = this.settings.fov;
    if (this.mode === 'foot') {
      this.walker.view(c, this.camera, cam.quaternion);
      if (this.input.down('altFire')) fov *= 0.62;
    } else if (this.mode === 'dead') {
      this.camera.copy(this.chasePos);
    } else if (!this.chase) {
      // The body lags behind the seat: pressed back by the engines, thrown forward by braking.
      const accel = new Vector3(
        -c.rate.y * 0.035 - lean(c.felt.x, 60) * 0.05,
        c.rate.x * 0.026 - lean(c.felt.y, 60) * 0.045,
        -lean(c.felt.z, 160) * 0.06 + (c.cruising ? 0.015 : 0),
      ).multiplyScalar(this.settings.shake);
      this.sway.lerp(accel, damp(5, dt));
      const eye = c.model.anchor('camera').add(this.sway);
      eye.y += this.spec.eye;
      eye.x += jitter(71) * shake * 0.03;
      eye.y += jitter(83) * shake * 0.03;
      c.toWorld(eye);
      this.camera.copy(eye);
      cam.quaternion
        .copy(c.rot)
        .multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), this.free.yaw))
        .multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), this.free.pitch - 0.02));
      if (this.input.down('altFire')) fov *= 0.6;
    } else {
      const [back, up] = this.spec.camera;
      this.chaseRot.slerp(c.rot, damp(c.landed ? 8 : 5.5, dt));
      const q = this.chaseRot
        .clone()
        .multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), this.free.yaw))
        .multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), this.free.pitch));
      // Engines pull the ship away from the camera, brakes throw it back.
      const drag = new Vector3(
        -lean(c.felt.x, 60) * 0.08,
        -lean(c.felt.y, 60) * 0.06,
        -lean(c.felt.z, 160) * (c.felt.z < 0 ? 0.42 : 0.2) + (c.cruising ? 0.12 : 0),
      ).multiplyScalar(back);
      this.drag.lerp(drag, damp(4, dt));
      const offset = new Vector3(0, up, back).add(this.drag).applyQuaternion(q);
      // Between walls the camera comes in closer rather than looking out from the rock.
      let boom = 1;
      for (; boom > 0.3; boom -= 0.14) {
        this.camera.copy(c.pos).addScaledVector(offset, boom);
        const g = this.places.ground(this.camera);
        if (!g || (g.altitude > 1.5 && g.ceiling > 1.5) || g.up.dot(g.normal) > 0.9) break;
      }
      this.boom += (boom - this.boom) * damp(boom < this.boom ? 14 : 2.5, dt);
      this.camera.copy(c.pos).addScaledVector(offset, this.boom);
      const g = this.places.ground(this.camera);
      if (g && g.altitude < 1.5 && g.altitude > -12)
        this.camera.addScaledVector(g.up, 1.5 - g.altitude);
      else if (g && g.ceiling < 1.5) this.camera.addScaledVector(g.up, g.ceiling - 1.5);
      cam.quaternion
        .copy(q)
        .multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -0.07));
    }
    cam.quaternion
      .multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), jitter(57) * shake * 0.02))
      .multiply(
        new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), jitter(67) * shake * 0.014),
      );
    fov +=
      (this.mode === 'seat' ? this.rush * 11 + c.boosting * 7 : 0) +
      (this.fold ? this.fold.depth * 16 : 0) +
      (this.jump ? this.jump.depth * 20 : 0);
    if (this.mode !== 'seat') fov = Math.min(fov, this.settings.fov);
    const next = cam.fov + (fov - cam.fov) * damp(7, dt);
    if (Math.abs(next - cam.fov) > 0.01) {
      cam.fov = next;
      cam.updateProjectionMatrix();
    }
  }

  // -------------------------------------------------------------------- draw

  private draw(dt: number): void {
    const { pipeline, world, craft: c, camera } = this;
    const indoors = this.places.hangarAt(camera, 0) ? 1 : 0;
    world.indoors += (indoors - world.indoors) * (dt ? damp(3, dt) : 0);
    world.shelter(c.pos.distanceTo(camera) < 200 ? c.pos : camera, dt);
    const frame = world.update(camera, dt);
    this.lastFrame = frame;
    this.lampLevel = clamp(1 / pipeline.look.exposureMax, 0.3, 5);
    const lamp = this.lampLevel;
    this.fx.lamp = lamp;
    this.places.update(camera, lamp);
    this.places.animate(camera, c.pos, this.time, dt);
    this.fields.update(this.system.fields, camera, dt);
    this.scatter.update(world, camera);

    this.combat.place(camera);
    this.scenery.update(camera, dt, lamp);
    this.courses.draw(camera, lamp);
    c.model.root.position.copy(c.pos).sub(camera);
    c.model.root.quaternion.copy(c.rot);
    c.model.manned = this.mode === 'seat' || this.mode === 'menu';
    if (c.model.pilot && c.model.manned) {
      const seen = this.mode === 'menu' || this.chase;
      c.model.pilot.headless = !seen;
      this.gaze.yaw += (this.free.yaw + c.rate.y * 0.35 - this.gaze.yaw) * damp(6, dt);
      this.gaze.pitch += (this.free.pitch + c.rate.x * 0.25 - this.gaze.pitch) * damp(6, dt);
      c.model.pilot.fly(this.spec.id, this.gaze, c.felt, this.time);
    }
    c.model.update({
      main: c.thrust,
      hover: c.hover,
      boost: c.boosting,
      lamp,
      time: this.time,
      dt,
      distance: c.pos.distanceTo(camera),
    });
    if (this.mode === 'seat') {
      c.model.openDoors(null, dt);
      if (this.drawScreens) this.drawScreens(this, dt);
    }

    this.placeLamps(lamp);
    this.placeTool(lamp);
    const fold = this.fold?.depth ?? 0;
    const jump = this.jump?.depth ?? 0;
    const tunnel = this.fx.tunnel.mesh;
    const rush = this.mode === 'seat' ? this.rush : 0;
    const stream = c.cruising ? clamp((rush - 0.5) * 0.28, 0, 0.12) : 0;
    this.stream += (stream - this.stream) * damp(1.5, dt);
    const amount = Math.max(fold * 0.75, jump, this.stream);
    tunnel.visible = amount > 0.005;
    tunnel.quaternion.copy(c.rot);
    const tu = tunnel.material.uniforms;
    tu.uAmount!.value = amount;
    tu.uDeep!.value = jump;
    // In cruise the way ahead stays clear.
    tu.uClear!.value = amount > this.stream ? 0 : 1;
    tu.uGain!.value = 1.3 * lamp;
    const blur = c.boosting * 0.1 + (rush > 0.4 ? (rush - 0.4) * 0.12 : 0);
    pipeline.look.warp = Math.max(fold * 0.35, jump * 0.5, this.spool * 0.16, blur);
    world.dim = 1 - jump;
    pipeline.look.hurt *= Math.exp(-2.2 * dt);
    const low = this.mode === 'seat' && c.hull / c.maxHull < 0.25 ? 0.12 : 0;
    pipeline.look.hurt = Math.max(pipeline.look.hurt, low);
    pipeline.look.heat = this.heatFx;

    const drift = this.mode === 'foot' || this.fold || this.jump ? new Vector3() : c.vel;
    const dusty = this.mode === 'menu' || c.landed ? 0 : c.cruising ? 1 : 0.8;
    const light = world.light.color
      .clone()
      .multiplyScalar(0.45)
      .add(world.light.sky.clone().multiplyScalar(0.5))
      .addScalar(0.1);
    this.fx.update(camera, drift, dt, light, dusty * (indoors ? 0 : 1), this.time);

    const focus =
      this.mode === 'foot' && !this.walker.inside ? new Vector3() : c.pos.clone().sub(camera);
    const half =
      world.indoors > 0.3
        ? 190
        : this.mode === 'foot' && !this.walker.inside
          ? 70
          : c.radius * 1.5 + 10;
    if (focus.length() > 2000) focus.set(0, 0, 0);
    world.focusShadow(focus, half, this.settings.graphics.shadows);
    pipeline.render(frame);
    if (this.drawHud) this.drawHud(this, dt);
  }

  private placeLamps(lamp: number): void {
    const { craft: c, camera, world } = this;
    const want: { at: Vector3; color: string; power: number; range: number; near: number }[] = [];
    const d = c.pos.distanceTo(camera);
    if (d < 60)
      for (const [name, a] of Object.entries(c.model.sidecar.anchors)) {
        if (!name.startsWith('light_')) continue;
        const at = c.toWorld(new Vector3(...a.pos));
        want.push({
          at,
          color: a.color ?? '#ffffff',
          power: 2.6 * (a.intensity ?? 1),
          range: 9,
          near: at.distanceTo(camera),
        });
      }
    const bay = this.places.hangarAt(camera, 90);
    if (bay)
      for (const [x, z, color] of [
        [32, -160, '#ffe9cf'],
        [-32, -160, '#ffe9cf'],
        [0, -215, '#dfeaff'],
        [0, -122, '#ffdcb8'],
      ] as const) {
        const at = this.places.fromStation(bay, new Vector3(x, 17, z));
        want.push({ at, color, power: 1500, range: 150, near: at.distanceTo(camera) * 0.06 });
      }
    for (const o of this.places.outposts.values()) {
      if (o.origin.distanceTo(camera) > 600) continue;
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2 + 0.5;
        const at = new Vector3(Math.cos(a) * 26, 7, Math.sin(a) * 26)
          .applyQuaternion(o.rotation)
          .add(o.origin);
        want.push({
          at,
          color: '#ffe2bd',
          power: 90,
          range: 60,
          near: at.distanceTo(camera) * 0.3,
        });
      }
    }
    for (const l of this.courses.view?.lamps(camera) ?? [])
      want.push({ ...l, near: l.at.distanceTo(camera) * 0.12 });
    want.sort((a, b) => a.near - b.near);
    this.lamps.forEach((l, i) => {
      const w = want[i];
      if (!w) {
        l.intensity = 0;
        return;
      }
      l.position.copy(w.at).sub(camera);
      l.color.set(w.color);
      l.intensity = w.power * lamp;
      l.distance = w.range;
    });
    const h = this.headlight;
    const dark = this.lights && this.mode !== 'menu';
    if (this.mode === 'foot' && !this.walker.inside) {
      h.position.set(0.1, 0.25, 0).applyQuaternion(this.pipeline.camera.quaternion);
      h.target.position.set(0, -0.6, -10).applyQuaternion(this.pipeline.camera.quaternion);
      h.intensity = dark ? 34 * lamp : 0;
      h.distance = 90;
    } else {
      h.position.copy(c.toWorld(c.model.anchor('headlight_0').setX(0))).sub(camera);
      h.target.position.copy(c.toWorld(new Vector3(0, -8, -100))).sub(camera);
      // Down in the dark the beam opens up, so walls show as well as the way ahead.
      const deep = 1 - world.open.sun;
      h.angle = 0.5 * (1 + 0.75 * deep);
      h.penumbra = 0.6 + 0.4 * deep;
      h.intensity = dark && !c.dead ? (2600 + 6500 * deep) * lamp : 0;
      h.distance = 1400;
    }
    h.target.updateMatrixWorld();
  }

  private placeTool(_lamp: number): void {
    const t = this.tool3d;
    const show = this.mode === 'foot' && !this.walker.inside;
    t.visible = show;
    if (!show) return;
    const q = this.pipeline.camera.quaternion;
    const w = this.walker;
    const sway = Math.sin(w.stride) * 0.012 * w.bob;
    const kick = this.firing ? Math.sin(this.time * 80) * 0.0015 : 0;
    // Held out and low, so it never blocks the ground ahead.
    t.position.set(0.3 + sway, -0.31 - Math.abs(sway) + kick, -0.62).applyQuaternion(q);
    t.quaternion.copy(q);
  }

  private updateAudio(dt: number): void {
    const c = this.craft;
    const inside = this.mode === 'seat' ? !this.chase : this.walker.inside;
    const bay = !!this.places.hangarAt(this.camera);
    const beam = this.firing && (this.tool === 'laser' || this.mode === 'foot');
    this.audio.engine({
      ship: this.spec.id,
      power: c.dead ? 0 : c.landed && this.mode === 'foot' ? 0.35 : 1,
      thrust: c.dead ? 0 : c.thrust,
      hover: c.dead ? 0 : c.hover,
      boost: c.boosting,
      cruise: c.cruising ? clamp(Math.log10(Math.max(10, c.vel.length())) / 6, 0, 1) : 0,
      fold: Math.max(this.fold?.depth ?? 0, this.jump?.depth ?? 0),
      heat: this.heatFx,
      rush: this.mode === 'seat' ? this.rushSound() : 0,
      wind:
        (this.mode === 'foot' && !this.walker.inside && !bay ? 1 : 0) *
        saturate(this.world.light.air * 1.2),
      laser: beam ? (this.mode === 'foot' ? 0.6 : 1) : 0,
      charge: beam ? this.rig.charge : 0,
      jet: this.mode === 'foot' && this.walker.jetting ? 1 : 0,
      hangar: bay ? 1 : 0,
      inside,
      outside:
        this.mode === 'foot' && !this.walker.inside
          ? Math.max(0.1, c.pos.distanceTo(this.camera) - c.radius)
          : 0,
    });
    const fight = this.combat.hostiles.some((n) => n.craft.pos.distanceTo(c.pos) < 7000);
    const g = this.ground;
    if (this.mode !== 'dead')
      this.audio.music(
        fight
          ? 'combat'
          : this.fold || this.jump || c.cruising
            ? 'travel'
            : g && g.kind !== 'hangar' && g.altitude < 9000
              ? 'surface'
              : 'calm',
      );
    this.callouts();
    const fuel = this.ship;
    if (!c.landed && !this.jump) fuel.fuel = Math.min(1, fuel.fuel + dt * 0.0007);
    if (this.heatFx > 0.4 !== this.wasWarm) {
      this.wasWarm = this.heatFx > 0.4;
      if (this.wasWarm) this.notice('Entry heating', 'warn', 3);
    }
  }

  /** Air over the hull in an atmosphere; in space, only what the engines shake loose. */
  private rushSound(): number {
    const c = this.craft;
    if (c.dead || c.landed) return 0;
    const air = saturate(this.world.light.air * 1.6) * saturate(c.vel.length() / 900) ** 0.7;
    return Math.max(air, c.boosting * 0.35, this.stream);
  }

  /** What the ship says out loud when its state crosses a line. */
  private callouts(): void {
    const { craft: c, said } = this;
    const g = this.ground;
    const fall = g && !c.landed ? -c.vel.dot(g.up) : 0;
    const now = {
      shieldsDown: c.shield <= 0,
      hullCritical: c.hull < c.maxHull * 0.3,
      fuelLow: this.ship.fuel < 0.12,
      holdFull: holdFree(this.profile) <= 0,
      atmosphere: !!g?.body?.atmosphere && g.altitude < g.body.atmosphere.height * 0.8,
      pullUp: !!g && !this.autoland && !this.courses.inside && fall > 25 && g.altitude < fall * 3.2,
    };
    const quiet = c.dead || !this.audible;
    this.audible = this.mode !== 'dead' && !this.fold && !this.jump;
    for (const line of Object.keys(now) as (keyof typeof now)[]) {
      const on = now[line];
      if (on && !said[line] && !quiet) this.audio.say(line, line !== 'atmosphere');
      said[line] = on;
    }
  }
  private readonly said: Partial<Record<Line, boolean>> = {};
  private audible = false;

  oreName(): string {
    return this.rig.seam ? ORE_NAMES[this.rig.seam.ore] : '';
  }
}

/** Presses a value toward -1..1; `half` is what gives one half. */
const lean = (v: number, half: number) => v / (half + Math.abs(v));

/** The fastest cruise, a tenth of light speed: minutes between planets, not hours. */
const CRUISE_TOP = 3e7;

/** A random push of up to `r` along each axis. */
const jumble = (r: number) =>
  new Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(r * 2);

const ORE_LIGHT: Record<OreKind, [number, number, number]> = {
  metal: [1, 0.6, 0.25],
  ice: [0.5, 0.85, 1],
  crystal: [0.75, 1, 0.2],
  exotic: [1, 0.3, 0.85],
};

const gunColor = (id: ShipId): [number, number, number] =>
  id === 'mintaka' ? [3.2, 6, 1] : id === 'alnitak' ? [7, 1.4, 0.5] : [6.4, 3.4, 0.5];

/** The station over Earth where every career starts. */
const homePort = (system: StarSystem) =>
  system.stations.find((s) => s.body?.id === 'sol/earth') ?? system.stations[0]!;

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
export const smooth = smoothstep;
