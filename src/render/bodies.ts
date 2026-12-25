import {
  AdditiveBlending,
  DoubleSide,
  Mesh,
  PlaneGeometry,
  RingGeometry,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
  type Texture,
} from 'three';
import type { RingParams, StarBody } from '../galaxy/types.ts';

const LOG_VERT = '#include <common>\n#include <logdepthbuf_pars_vertex>';
const LOG_FRAG = '#include <common>\n#include <logdepthbuf_pars_fragment>';

/** A star's surface: granulation, sunspots, limb darkening, and a corona card. */
export function makeSun(
  star: StarBody,
  noise: Texture,
): { surface: Mesh; corona: Mesh; update(time: number, camera: Vector3): void } {
  const color = new Vector3(...star.color);
  const uniforms = {
    uColor: { value: color },
    uTime: { value: 0 },
    tNoise: { value: noise },
    uGain: { value: 60 },
  };
  const surface = new Mesh(
    new SphereGeometry(star.radius, 96, 64),
    new ShaderMaterial({
      uniforms,
      vertexShader: `${LOG_VERT}
        varying vec3 vN; varying vec3 vV; varying vec3 vP;
        void main() {
          vP = normalize(position);
          vN = normalize(normalMatrix * normal);
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          vV = normalize(-mvPosition.xyz);
          gl_Position = projectionMatrix * mvPosition;
          #include <logdepthbuf_vertex>
        }`,
      fragmentShader: `precision highp sampler3D;
        ${LOG_FRAG}
        varying vec3 vN; varying vec3 vV; varying vec3 vP;
        uniform vec3 uColor; uniform float uTime; uniform sampler3D tNoise; uniform float uGain;
        void main() {
          #include <logdepthbuf_fragment>
          float mu = max(0.0, dot(normalize(vN), normalize(vV)));
          float t = uTime * 0.0025;
          vec3 w = vec3(texture(tNoise, vP * 1.7 + t).a, texture(tNoise, vP.yzx * 1.7 - t).a, texture(tNoise, vP.zxy * 1.7).a) - 0.5;
          float g = texture(tNoise, vP * 9.0 + w * 0.6 + t * 2.0).g;
          float f = texture(tNoise, vP * 3.1 + w * 0.8 - t).r;
          float spots = smoothstep(0.24, 0.36, texture(tNoise, vP * 1.2 + w * 0.2).a + abs(vP.y) * 0.4);
          float limb = 0.32 + 0.68 * pow(mu, 0.55);
          vec3 c = uColor * (0.62 + 0.75 * g * f + 0.35 * pow(f, 3.0)) * mix(0.25, 1.0, spots) * limb;
          c = mix(c, c * vec3(1.0, 0.72, 0.5), (1.0 - mu) * 0.7);
          gl_FragColor = vec4(c * uGain, 1.0);
        }`,
    }),
  );
  const corona = new Mesh(
    new PlaneGeometry(2, 2),
    new ShaderMaterial({
      uniforms: { ...uniforms, uRatio: { value: 0.2 } },
      vertexShader: `${LOG_VERT}
        varying vec2 vP;
        void main() {
          vP = position.xy;
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          #include <logdepthbuf_vertex>
        }`,
      fragmentShader: `precision highp sampler3D;
        ${LOG_FRAG}
        varying vec2 vP;
        uniform vec3 uColor; uniform float uTime; uniform sampler3D tNoise; uniform float uRatio;
        void main() {
          #include <logdepthbuf_fragment>
          float r = length(vP);
          if (r > 1.0) discard;
          float a = atan(vP.y, vP.x);
          float d = max(0.0, r - uRatio) / uRatio;
          float rays = texture(tNoise, vec3(cos(a), sin(a), uTime * 0.002) * 0.9).r * 0.6 + texture(tNoise, vec3(cos(a), sin(a), d * 0.04 - uTime * 0.004) * 2.6).g * 0.4;
          float glow = exp(-d * 2.1) * (0.5 + rays) + 0.14 / (1.0 + d * d * 1.6) * (0.4 + rays);
          glow *= smoothstep(1.0, 0.3, r) * smoothstep(uRatio * 0.96, uRatio, r);
          gl_FragColor = vec4(uColor * glow * 7.0, 1.0);
        }`,
      blending: AdditiveBlending,
      depthWrite: false,
      transparent: true,
    }),
  );
  const ratio = 0.16;
  corona.scale.setScalar(star.radius / ratio);
  (corona.material as ShaderMaterial).uniforms.uRatio!.value = ratio;
  surface.frustumCulled = false;
  corona.frustumCulled = false;
  return {
    surface,
    corona,
    update(time) {
      uniforms.uTime.value = time;
    },
  };
}

/** Planetary rings with real or generated gaps, lit through and shadowed by the planet. */
export function makeRings(
  ring: RingParams,
  planetRadius: number,
  map: Texture | null,
  noise: Texture,
): Mesh<RingGeometry, ShaderMaterial> {
  const mesh = new Mesh(
    new RingGeometry(ring.inner, ring.outer, 256, 4),
    new ShaderMaterial({
      uniforms: {
        uInner: { value: ring.inner },
        uOuter: { value: ring.outer },
        uColor: { value: new Vector3(...ring.color) },
        uOpacity: { value: ring.opacity },
        uSeed: { value: (ring.seed % 97) / 9.7 },
        uRadius: { value: planetRadius },
        uSun: { value: new Vector3(1, 0, 0) },
        uSunLight: { value: new Vector3(1, 1, 1) },
        uCamera: { value: new Vector3() },
        tMap: { value: map },
        tNoise: { value: noise },
      },
      defines: map ? { MAPPED: '' } : {},
      vertexShader: `${LOG_VERT}
        varying vec3 vP;
        void main() {
          vP = position;
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          #include <logdepthbuf_vertex>
        }`,
      // The ring lies in the local XY plane; uSun and uCamera arrive in the same frame.
      fragmentShader: `precision highp sampler3D;
        ${LOG_FRAG}
        varying vec3 vP;
        uniform float uInner, uOuter, uOpacity, uSeed, uRadius;
        uniform vec3 uColor, uSun, uSunLight, uCamera;
        uniform sampler2D tMap;
        uniform sampler3D tNoise;
        void main() {
          #include <logdepthbuf_fragment>
          float r = length(vP.xy);
          float t = (r - uInner) / (uOuter - uInner);
          if (t < 0.0 || t > 1.0) discard;
          vec4 c;
          #ifdef MAPPED
          c = texture2D(tMap, vec2(t, 0.5));
          #else
          float a = texture(tNoise, vec3(t * 2.7, uSeed, 0.3)).r * 0.5 + texture(tNoise, vec3(t * 11.0, uSeed, 0.6)).r * 0.3 + texture(tNoise, vec3(t * 43.0, uSeed, 0.9)).g * 0.2;
          float gaps = smoothstep(0.36, 0.52, a);
          c = vec4(uColor * (0.7 + a * 0.6), gaps * 0.95);
          c.a *= smoothstep(0.0, 0.04, t) * smoothstep(1.0, 0.95, t);
          #endif
          vec3 view = uCamera - vP;
          float dist = length(view);
          // Close up the sheet breaks into streaks of ice.
          float grain = texture(tNoise, vec3(r / 9000.0, atan(vP.y, vP.x) * 40.0, uSeed)).g;
          c.a *= mix(1.0, 0.55 + grain, smoothstep(6.0e6, 2.0e5, dist));
          float along = dot(vP, uSun);
          float miss = length(vP - uSun * along);
          float shadow = along > 0.0 ? 1.0 : smoothstep(uRadius * 0.985, uRadius * 1.01, miss);
          float same = step(0.0, uSun.z * view.z);
          float phase = max(0.0, dot(normalize(view), -uSun));
          float lit = mix(0.32 * (1.0 - c.a * 0.7), 1.0, same) + pow(phase, 6.0) * 1.3 * (1.0 - c.a);
          vec3 color = c.rgb * uSunLight * shadow * lit * 0.62;
          float thin = smoothstep(0.0, 4000.0, abs(uCamera.z)) * 0.75 + 0.25;
          gl_FragColor = vec4(color, c.a * uOpacity * thin * smoothstep(200.0, 20000.0, dist));
        }`,
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
    }),
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.frustumCulled = false;
  return mesh;
}
