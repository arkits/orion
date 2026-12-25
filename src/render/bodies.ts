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
import { smoothstep } from '../core/math.ts';
import type { RingParams, StarBody } from '../galaxy/types.ts';

const LOG_VERT = '#include <common>\n#include <logdepthbuf_pars_vertex>';
const LOG_FRAG = '#include <common>\n#include <logdepthbuf_pars_fragment>';

/** A star's surface: granulation, sunspots, limb darkening, and a corona card. */
export function makeSun(
  star: StarBody,
  noise: Texture,
): { surface: Mesh; corona: Mesh; update(time: number, distance: number, exposure: number): void } {
  const color = new Vector3(...star.color);
  const uniforms = {
    uColor: { value: color },
    uTime: { value: 0 },
    tNoise: { value: noise },
    uGain: { value: 60 },
    uFilter: { value: 0 },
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
        uniform vec3 uColor; uniform float uTime; uniform sampler3D tNoise; uniform float uGain; uniform float uFilter;
        void main() {
          #include <logdepthbuf_fragment>
          float mu = max(0.0, dot(normalize(vN), normalize(vV)));
          float t = uTime * 0.0025;
          vec3 w = vec3(texture(tNoise, vP * 1.7 + t).a, texture(tNoise, vP.yzx * 1.7 - t).a, texture(tNoise, vP.zxy * 1.7).a) - 0.5;
          // Plasma cells at three sizes, the largest dragged into swirls.
          float broad = texture(tNoise, vP * 2.3 + w * 0.9 - t).r;
          float cells = texture(tNoise, vP * 8.0 + w * 0.7 + t * 2.0).g;
          float grain = texture(tNoise, vP * 31.0 + w * 1.6 - t * 5.0).b;
          float heat = 0.46 * broad + 0.34 * cells + 0.2 * grain;
          // Active regions sit in two belts either side of the equator: bright faculae round dark spots.
          float belt = smoothstep(0.62, 0.38, abs(vP.y)) * smoothstep(0.03, 0.2, abs(vP.y));
          float field = texture(tNoise, vP * 2.3 + w * 0.05 + 0.37).a + (texture(tNoise, vP * 9.0).a - 0.5) * 0.12;
          float active_ = smoothstep(0.62, 0.74, field) * belt;
          float penumbra = smoothstep(0.735, 0.755, field) * belt;
          float umbra = smoothstep(0.765, 0.78, field) * belt;
          float level = 0.22 + 1.5 * pow(smoothstep(0.2, 0.85, heat), 1.35);
          level += active_ * (1.0 - penumbra) * (0.35 + 0.5 * cells);
          level *= mix(1.0, 0.42 + 0.2 * grain, penumbra) * mix(1.0, 0.3, umbra);
          level *= 0.34 + 0.66 * pow(mu, 0.5);
          // Cooler gas is redder: colour follows brightness along the star's own curve.
          vec3 c = uColor * pow(uColor * vec3(1.0, 0.44, 0.1), vec3(uFilter * clamp(1.35 - level * 0.55, 0.0, 1.3))) * level;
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
        uniform vec3 uColor; uniform float uTime; uniform sampler3D tNoise; uniform float uRatio; uniform float uFilter;
        void main() {
          #include <logdepthbuf_fragment>
          float r = length(vP);
          if (r > 1.0) discard;
          float a = atan(vP.y, vP.x);
          float d = max(0.0, r - uRatio) / uRatio;
          float rays = texture(tNoise, vec3(cos(a), sin(a), uTime * 0.002) * 0.9).r * 0.6 + texture(tNoise, vec3(cos(a), sin(a), d * 0.04 - uTime * 0.004) * 2.6).g * 0.4;
          float glow = exp(-d * 2.1) * (0.5 + rays) + 0.14 / (1.0 + d * d * 1.6) * (0.4 + rays);
          glow *= smoothstep(1.0, 0.3, r) * smoothstep(uRatio * 0.96, uRatio, r);
          vec3 tint = pow(uColor * vec3(1.0, 0.5, 0.16), vec3(uFilter * (0.55 + 0.5 * min(d, 1.5))));
          gl_FragColor = vec4(uColor * tint * glow * mix(7.0, 3.6, uFilter), 1.0);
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
    update(time, distance, exposure) {
      uniforms.uTime.value = time;
      // A point of glare from afar; close by, the canopy filters it until the surface shows.
      const near = smoothstep(0.055, 0.2, star.radius / distance);
      uniforms.uFilter.value = near;
      uniforms.uGain.value = 60 * (2.6 / exposure / 60) ** near;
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
          c.a *= mix(1.0, 0.55 + grain, smoothstep(1.2e6, 6.0e4, dist));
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
