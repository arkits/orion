import {
  AdditiveBlending,
  BackSide,
  CylinderGeometry,
  DynamicDrawUsage,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  NormalBlending,
  PlaneGeometry,
  ShaderMaterial,
  Vector3,
  type Blending,
  type Data3DTexture,
  type Scene,
} from 'three';
import { clamp } from '../core/math.ts';
import { EFFECTS_LAYER } from '../render/pipeline.ts';

const QUAD = new PlaneGeometry(2, 2);

function instanced(attributes: Record<string, number>, capacity: number): InstancedBufferGeometry {
  const g = new InstancedBufferGeometry();
  g.index = QUAD.index;
  g.setAttribute('position', QUAD.getAttribute('position'));
  for (const [name, size] of Object.entries(attributes)) {
    const a = new InstancedBufferAttribute(new Float32Array(capacity * size), size);
    a.setUsage(DynamicDrawUsage);
    g.setAttribute(name, a);
  }
  g.instanceCount = 0;
  return g;
}

/** Glowing line segments that face the camera: bolts, beams, streaks. */
class Beams {
  readonly mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private n = 0;
  constructor(private readonly capacity: number) {
    this.mesh = new Mesh(
      instanced({ aFrom: 3, aTo: 3, aColor: 4 }, capacity),
      new ShaderMaterial({
        vertexShader: /* glsl */ `
          #include <common>
          #include <logdepthbuf_pars_vertex>
          attribute vec3 aFrom; attribute vec3 aTo; attribute vec4 aColor;
          varying vec2 vP; varying vec3 vColor;
          void main() {
            vec3 a = (viewMatrix * vec4(aFrom, 1.0)).xyz;
            vec3 b = (viewMatrix * vec4(aTo, 1.0)).xyz;
            vec3 p = mix(a, b, position.y * 0.5 + 0.5);
            vec3 along = b - a;
            vec3 side = normalize(cross(along, -p) + vec3(1e-6));
            // Never thinner than a pixel or so, or distant bolts vanish.
            float w = max(aColor.w, length(p) * 0.0011);
            p += side * position.x * w;
            vP = position.xy; vColor = aColor.rgb;
            vec4 mvPosition = vec4(p, 1.0);
            gl_Position = projectionMatrix * mvPosition;
            #include <logdepthbuf_vertex>
          }`,
        fragmentShader: /* glsl */ `
          #include <common>
          #include <logdepthbuf_pars_fragment>
          varying vec2 vP; varying vec3 vColor;
          void main() {
            #include <logdepthbuf_fragment>
            float r = abs(vP.x);
            float ends = 1.0 - pow(abs(vP.y), 6.0);
            float core = exp(-r * r * 26.0);
            float halo = exp(-r * r * 4.0) * 0.35;
            gl_FragColor = vec4((vColor * (core + halo) + vec3(core * core) * dot(vColor, vec3(0.25))) * ends, 1.0);
          }`,
        blending: AdditiveBlending,
        depthWrite: false,
        transparent: true,
        side: 2,
      }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 8;
    this.mesh.layers.set(EFFECTS_LAYER);
  }
  begin(): void {
    this.n = 0;
  }
  add(from: Vector3, to: Vector3, r: number, g: number, b: number, width: number): void {
    if (this.n >= this.capacity) return;
    const a = this.mesh.geometry.attributes;
    a.aFrom!.setXYZ(this.n, from.x, from.y, from.z);
    a.aTo!.setXYZ(this.n, to.x, to.y, to.z);
    a.aColor!.setXYZW(this.n, r, g, b, width);
    this.n++;
  }
  end(): void {
    const g = this.mesh.geometry;
    g.instanceCount = this.n;
    this.mesh.visible = this.n > 0;
    for (const k of ['aFrom', 'aTo', 'aColor']) g.attributes[k]!.needsUpdate = true;
  }
}

export type SpriteKind = 'glow' | 'fire' | 'smoke' | 'ring' | 'spark';
const KIND: Record<SpriteKind, number> = { glow: 0, fire: 1, smoke: 2, ring: 3, spark: 4 };

interface Particle {
  pos: Vector3;
  vel: Vector3;
  age: number;
  life: number;
  size: number;
  grow: number;
  drag: number;
  color: [number, number, number];
  gain: number;
  kind: SpriteKind;
  seed: number;
}

/** Camera-facing puffs of fire, smoke, light and dust. */
class Sprites {
  readonly mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  readonly particles: Particle[] = [];
  constructor(
    private readonly capacity: number,
    noise: Data3DTexture,
    blending: Blending,
  ) {
    this.mesh = new Mesh(
      instanced({ aPos: 4, aColor: 4, aLook: 4 }, capacity),
      new ShaderMaterial({
        uniforms: { tNoise: { value: noise }, uLight: { value: new Vector3(1, 1, 1) } },
        defines: blending === AdditiveBlending ? { GLOWING: 1 } : {},
        vertexShader: /* glsl */ `
          #include <common>
          #include <logdepthbuf_pars_vertex>
          attribute vec4 aPos; attribute vec4 aColor; attribute vec4 aLook;
          varying vec2 vP; varying vec4 vColor; varying vec4 vLook;
          void main() {
            float s = sin(aLook.z), c = cos(aLook.z);
            vec4 mvPosition = viewMatrix * vec4(aPos.xyz, 1.0);
            mvPosition.xy += mat2(c, s, -s, c) * position.xy * aPos.w;
            vP = position.xy; vColor = aColor; vLook = aLook;
            gl_Position = projectionMatrix * mvPosition;
            #include <logdepthbuf_vertex>
          }`,
        fragmentShader: /* glsl */ `
          precision highp sampler3D;
          #include <common>
          #include <logdepthbuf_pars_fragment>
          uniform sampler3D tNoise; uniform vec3 uLight;
          varying vec2 vP; varying vec4 vColor; varying vec4 vLook;
          void main() {
            #include <logdepthbuf_fragment>
            float r = length(vP);
            if (r > 1.0) discard;
            float kind = vLook.x, age = vLook.y;
            float a = 0.0; vec3 c = vColor.rgb;
            vec4 n = texture(tNoise, vec3(vP * 0.42, vLook.z + age * 0.25));
            if (kind < 0.5) a = pow(1.0 - r, 2.4);
            else if (kind < 1.5) {
              float body = smoothstep(1.0, 0.0, r + (n.r - 0.45) * 1.3 + age * 0.7);
              float heat = clamp(body * 1.6 - age * 0.9, 0.0, 1.0);
              c = vColor.rgb * mix(vec3(0.5, 0.06, 0.01), vec3(1.0, 0.85, 0.6), heat * heat) * (0.3 + 4.0 * heat * heat);
              a = body;
            } else if (kind < 2.5) {
              a = smoothstep(1.0, 0.15, r + (n.r - 0.5) * 1.1) * 0.8;
              c = vColor.rgb * uLight * (0.6 + 0.6 * n.g + 0.3 * vP.y);
            } else if (kind < 3.5) a = exp(-pow((r - 0.82) * 16.0, 2.0)) * (0.5 + n.r);
            else a = exp(-r * r * 9.0);
            a *= vColor.a;
            #ifdef GLOWING
              gl_FragColor = vec4(c * a, 1.0);
            #else
              gl_FragColor = vec4(c, a);
            #endif
          }`,
        blending,
        depthWrite: false,
        transparent: true,
      }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = blending === AdditiveBlending ? 9 : 7;
    this.mesh.layers.set(EFFECTS_LAYER);
  }
  add(p: Particle): void {
    if (this.particles.length >= this.capacity) this.particles.shift();
    this.particles.push(p);
  }
  update(camera: Vector3, dt: number): void {
    const list = this.particles;
    let w = 0;
    for (const p of list) {
      p.age += dt;
      if (p.age < p.life) list[w++] = p;
    }
    list.length = w;
    const a = this.mesh.geometry.attributes;
    list.forEach((p, i) => {
      p.vel.multiplyScalar(Math.exp(-p.drag * dt));
      p.pos.addScaledVector(p.vel, dt);
      const t = p.age / p.life;
      const size = p.size * (1 + p.grow * (1 - (1 - t) ** 3));
      a.aPos!.setXYZW(i, p.pos.x - camera.x, p.pos.y - camera.y, p.pos.z - camera.z, size);
      const fade = p.kind === 'smoke' ? Math.min(1, t * 8) * (1 - t) ** 1.3 : (1 - t) ** 1.5;
      const g = p.gain;
      a.aColor!.setXYZW(i, p.color[0] * g, p.color[1] * g, p.color[2] * g, fade);
      a.aLook!.setXYZW(i, KIND[p.kind], t, p.seed, 0);
    });
    const g = this.mesh.geometry;
    g.instanceCount = list.length;
    this.mesh.visible = list.length > 0;
    for (const k of ['aPos', 'aColor', 'aLook']) g.attributes[k]!.needsUpdate = true;
  }
}

/** Light streaming past while folding or jumping. */
class Tunnel {
  readonly mesh: Mesh<CylinderGeometry, ShaderMaterial>;
  constructor(noise: Data3DTexture) {
    this.mesh = new Mesh(
      new CylinderGeometry(1, 1, 24, 64, 1, true).rotateX(Math.PI / 2),
      new ShaderMaterial({
        uniforms: {
          tNoise: { value: noise },
          uTime: { value: 0 },
          uAmount: { value: 0 },
          uGain: { value: 1 },
          uDeep: { value: 0 },
          uTint: { value: new Vector3(0.6, 0.9, 1) },
        },
        vertexShader: /* glsl */ `
          varying vec3 vP;
          void main() {
            vP = position;
            vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * mat3(modelMatrix) * position, 1.0);
            gl_Position = vec4(p.xy, 0.0, p.w);
          }`,
        fragmentShader: /* glsl */ `
          precision highp sampler3D;
          uniform sampler3D tNoise; uniform float uTime, uAmount, uGain, uDeep; uniform vec3 uTint;
          varying vec3 vP;
          void main() {
            float a = atan(vP.y, vP.x);
            vec2 ring = vec2(cos(a), sin(a));
            float z = vP.z;
            float streak = texture(tNoise, vec3(ring * 5.5, z * 0.012 + uTime * 0.5)).g;
            float fine = texture(tNoise, vec3(ring * 13.0, z * 0.02 + uTime * 0.9)).g;
            float swirl = texture(tNoise, vec3(ring * 0.8 + z * 0.05, z * 0.045 + uTime * 0.35)).r;
            float lines = pow(streak, 7.0) * 9.0 + pow(fine, 9.0) * 16.0;
            float ahead = smoothstep(0.0, 11.0, abs(z));
            float end = smoothstep(12.0, 7.0, abs(z));
            vec3 deep = mix(vec3(0.02, 0.1, 0.35), vec3(1.0, 0.25, 0.06), swirl * swirl * 1.3);
            vec3 c = uTint * lines * (0.35 + ahead) + deep * swirl * 1.5 * uDeep;
            c += vec3(1.0, 0.95, 0.85) * pow(ahead, 6.0) * uDeep * 1.2;
            gl_FragColor = vec4(c * uAmount * uGain * mix(end, 1.0, uDeep * 0.85), 1.0);
          }`,
        blending: AdditiveBlending,
        depthTest: false,
        depthWrite: false,
        side: BackSide,
      }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -900;
    this.mesh.visible = false;
  }
}

/** All short-lived effects. World positions are system metres in doubles. */
export class Effects {
  readonly tunnel: Tunnel;
  /** Brightness that reads the same in sun and shade. */
  lamp = 1;
  private readonly glow: Sprites;
  private readonly smoke: Sprites;
  private readonly beams = new Beams(1400);
  private readonly segments: {
    from: Vector3;
    to: Vector3;
    color: [number, number, number];
    width: number;
  }[] = [];
  private readonly motes: Vector3[] = [];
  private readonly a = new Vector3();
  private readonly b = new Vector3();

  constructor(scene: Scene, noise: Data3DTexture) {
    this.glow = new Sprites(1600, noise, AdditiveBlending);
    this.smoke = new Sprites(700, noise, NormalBlending);
    this.tunnel = new Tunnel(noise);
    scene.add(this.glow.mesh, this.smoke.mesh, this.beams.mesh, this.tunnel.mesh);
    for (let i = 0; i < 220; i++)
      this.motes.push(new Vector3(Math.random(), Math.random(), Math.random()));
  }

  /** Draws a glowing segment this frame only. */
  beam(from: Vector3, to: Vector3, color: [number, number, number], width: number): void {
    this.segments.push({ from: from.clone(), to: to.clone(), color, width });
  }

  puff(
    kind: SpriteKind,
    pos: Vector3,
    vel: Vector3,
    size: number,
    life: number,
    color: [number, number, number],
    gain: number,
    grow = 1,
    drag = 0,
  ): void {
    (kind === 'smoke' ? this.smoke : this.glow).add({
      pos: pos.clone(),
      vel: vel.clone(),
      age: 0,
      life,
      size,
      grow,
      drag,
      color,
      gain: kind === 'smoke' ? gain : gain * this.lamp,
      kind,
      seed: Math.random() * 6.283,
    });
  }

  private scatter(speed: number): Vector3 {
    const v = new Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5);
    return v.normalize().multiplyScalar(speed * (0.3 + Math.random() * 0.7));
  }

  explosion(at: Vector3, drift: Vector3, size: number): void {
    this.puff('glow', at, drift, size * 5, 0.35, [1, 0.85, 0.65], 14, 0.4);
    this.puff('ring', at, drift, size * 1.2, 0.9, [1, 0.6, 0.3], 4, 5);
    for (let i = 0; i < 16; i++)
      this.puff(
        'fire',
        at.clone().add(this.scatter(size * 0.5)),
        this.scatter(size * 1.3).add(drift),
        size * (0.4 + Math.random() * 0.7),
        0.9 + Math.random() * 1.1,
        [1, 0.8, 0.6],
        5,
        1.6,
        1.2,
      );
    for (let i = 0; i < 12; i++)
      this.puff(
        'smoke',
        at.clone().add(this.scatter(size * 0.4)),
        this.scatter(size * 0.8).add(drift),
        size * (0.5 + Math.random() * 0.6),
        2.5 + Math.random() * 2.5,
        [0.1, 0.09, 0.09],
        1,
        2.4,
        0.9,
      );
    for (let i = 0; i < 46; i++)
      this.puff(
        'spark',
        at,
        this.scatter(size * 9).add(drift),
        size * 0.05 + 0.12,
        0.8 + Math.random() * 1.8,
        [1, 0.62, 0.25],
        14,
        -0.6,
        0.5,
      );
  }

  impact(at: Vector3, drift: Vector3, color: [number, number, number], size = 1): void {
    this.puff('glow', at, drift, size * 2.4, 0.16, color, 8, 0.6);
    for (let i = 0; i < 7; i++)
      this.puff(
        'spark',
        at,
        this.scatter(size * 26).add(drift),
        size * 0.16,
        0.45,
        color,
        9,
        -0.6,
        1.5,
      );
  }

  dust(
    at: Vector3,
    up: Vector3,
    spread: number,
    amount: number,
    tint: [number, number, number],
  ): void {
    for (let i = 0; i < amount; i++) {
      const side = this.scatter(1);
      side.addScaledVector(up, -side.dot(up)).normalize();
      this.puff(
        'smoke',
        at.clone().addScaledVector(side, spread * Math.random()),
        side
          .multiplyScalar(spread * (1.4 + Math.random()))
          .addScaledVector(up, 1 + Math.random() * 2),
        spread * 0.35,
        1.2 + Math.random() * 1.6,
        tint,
        1,
        2.8,
        1.3,
      );
    }
  }

  /**
   * Uploads this frame. `velocity` drives the dust streaks that make speed
   * readable in empty space.
   */
  update(
    camera: Vector3,
    velocity: Vector3,
    dt: number,
    light: Vector3,
    streaks: number,
    time: number,
  ): void {
    this.smoke.mesh.material.uniforms.uLight!.value = light;
    this.glow.update(camera, dt);
    this.smoke.update(camera, dt);
    const { a, b, beams } = this;
    beams.begin();
    const k = this.lamp;
    for (const s of this.segments) {
      a.copy(s.from).sub(camera);
      b.copy(s.to).sub(camera);
      beams.add(a, b, s.color[0] * k, s.color[1] * k, s.color[2] * k, s.width);
    }
    this.segments.length = 0;
    const speed = velocity.length();
    if (streaks > 0.01 && speed > 2) {
      const box = 160;
      const v = velocity.clone().multiplyScalar(clamp(speed, 0, 4000) / speed);
      const len = clamp(v.length() * 0.022, 0.05, 60);
      const dir = v.clone().normalize();
      const move = Math.min(v.length() * dt, box * 0.45);
      const glow = 0.16 * streaks * clamp(speed / 60, 0.15, 1) * k;
      for (const m of this.motes) {
        m.addScaledVector(dir, -move / box);
        m.x -= Math.floor(m.x);
        m.y -= Math.floor(m.y);
        m.z -= Math.floor(m.z);
        a.set((m.x - 0.5) * box, (m.y - 0.5) * box, (m.z - 0.5) * box);
        const d = a.length();
        const f = clamp((d - 5) / 12, 0, 1) * clamp((box * 0.5 - d) / 25, 0, 1) * glow;
        if (f < 0.002) continue;
        b.copy(a).addScaledVector(dir, len);
        beams.add(a, b, 0.75 * f, 0.88 * f, f, 0.02);
      }
    }
    beams.end();
    this.tunnel.mesh.material.uniforms.uTime!.value = time % 1000;
  }

  clear(): void {
    this.glow.particles.length = 0;
    this.smoke.particles.length = 0;
    this.segments.length = 0;
  }
}
