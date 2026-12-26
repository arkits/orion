import {
  RepeatWrapping,
  ShaderMaterial,
  Texture,
  UniformsLib,
  UniformsUtils,
  Vector3,
  Vector4,
  Matrix3,
  type IUniform,
} from 'three';
import type { Body } from '../galaxy/types.ts';
import {
  AIR_GLSL,
  AIR_LOOKUP_GLSL,
  AIR_UNIFORMS,
  CLOUD_COVER_GLSL,
  CLOUD_UNIFORMS,
} from '../render/shaders/atmosphere.ts';

/**
 * Ground detail repeats inside this many metres, so offsets stay small and exact. Every
 * texture scale in the shader has to divide it, or neighbouring chunks do not line up.
 */
export const DETAIL_PERIOD = 4096;

const VERT = /* glsl */ `
#include <common>
#include <shadowmap_pars_vertex>
#include <logdepthbuf_pars_vertex>
attribute vec4 aNormal;
attribute vec4 aColor;
attribute vec4 aCover;
attribute vec2 aExtra;
uniform vec3 uCenter;
uniform vec3 uDetailOffset;
uniform float uMorph;
varying vec3 vNormalB;
varying vec3 vUp;
varying vec3 vDetail;
varying vec3 vColor;
varying vec4 vCover;
varying float vOpen;
varying float vHeight;
varying vec3 vView;
void main() {
  vec3 up = normalize(uCenter + position);
  vec3 transformed = position + up * aExtra.y * uMorph;
  vUp = up;
  vNormalB = aNormal.xyz;
  vDetail = transformed + uDetailOffset;
  vColor = aColor.rgb * aColor.rgb;
  vCover = aCover;
  vOpen = aColor.a;
  vHeight = aExtra.x;
  vec4 mvPosition = modelViewMatrix * vec4(transformed, 1.0);
  vView = -mvPosition.xyz;
  gl_Position = projectionMatrix * mvPosition;
  vec3 transformedNormal = normalMatrix * aNormal.xyz;
  vec4 worldPosition = modelMatrix * vec4(transformed, 1.0);
  #include <logdepthbuf_vertex>
  #include <shadowmap_vertex>
}`;

const FRAG = /* glsl */ `
#define PHYSICALLY_CORRECT_LIGHTS
#include <common>
#include <packing>
#include <bsdfs>
#include <lights_pars_begin>
#include <shadowmap_pars_fragment>
#include <logdepthbuf_pars_fragment>
#ifdef HAS_AIR
${AIR_UNIFORMS.replace(/;/g, ';\n')}
${AIR_GLSL.replace('const float PI = 3.14159265359;', '')}
${AIR_LOOKUP_GLSL}
#endif
#ifdef HAS_CLOUDS
${CLOUD_UNIFORMS}
${CLOUD_COVER_GLSL}
#endif
uniform sampler2D tRock;
uniform sampler2D tSoil;
#ifdef HAS_COLORMAP
uniform sampler2D tColorMap;
#endif
#ifdef HAS_NIGHTMAP
uniform sampler2D tNightMap;
#endif
uniform vec3 uSunDirBody;
uniform vec3 uSunLight;
uniform vec3 uFill;
uniform vec3 uWater;
uniform vec3 uRockTint;
uniform vec3 uCaveGlow;
uniform float uClock;
uniform float uGlow;
uniform vec4 uPhotoColor;
uniform mat3 uBodyToView;
varying vec3 vNormalB;
varying vec3 vUp;
varying vec3 vDetail;
varying vec3 vColor;
varying vec4 vCover;
varying float vOpen;
varying float vHeight;
varying vec3 vView;

// Screen-space slopes of vDetail, taken before any branch.
vec3 slopeX;
vec3 slopeY;

// Blend weights for the three projections. Weak ones drop to zero, so they are never sampled.
vec3 triplanar(vec3 n, float sharp) {
  vec3 w = pow(abs(n), vec3(sharp));
  w = max(w / (w.x + w.y + w.z) - 0.04, 0.0);
  return w / (w.x + w.y + w.z);
}

// Triplanar normal (xyz) and height (w) from one of the ground textures.
vec4 ground(sampler2D tex, vec3 p, vec3 w, float scale) {
  p /= scale;
  vec3 gx = slopeX / scale;
  vec3 gy = slopeY / scale;
  vec4 sum = vec4(0.0);
  if (w.x > 0.0) {
    vec3 t = textureGrad(tex, p.zy, gx.zy, gy.zy).rgb;
    sum += vec4(0.0, t.g * 2.0 - 1.0, t.r * 2.0 - 1.0, t.b) * w.x;
  }
  if (w.y > 0.0) {
    vec3 t = textureGrad(tex, p.xz, gx.xz, gy.xz).rgb;
    sum += vec4(t.r * 2.0 - 1.0, 0.0, t.g * 2.0 - 1.0, t.b) * w.y;
  }
  if (w.z > 0.0) {
    vec3 t = textureGrad(tex, p.xy, gx.xy, gy.xy).rgb;
    sum += vec4(t.r * 2.0 - 1.0, t.g * 2.0 - 1.0, 0.0, t.b) * w.z;
  }
  return sum;
}

float ggx(float nh, float a) { float d = nh * nh * (a * a - 1.0) + 1.0; return a * a / (PI * d * d); }
float smith(float nl, float nv, float a) {
  return 0.5 / max(1e-4, nl * sqrt(nv * nv * (1.0 - a * a) + a * a) + nv * sqrt(nl * nl * (1.0 - a * a) + a * a));
}

void main() {
  #include <logdepthbuf_fragment>
  vec3 up = normalize(vUp);
  vec3 n = normalize(vNormalB);
  float dist = length(vView);
  vec3 view = vView / dist;
  vec3 albedo = vColor;
  float rock = vCover.x;
  float snow = vCover.y;
  // Under rock the third channel holds crystal light instead.
  float cave = 1.0 - smoothstep(0.34, 0.5, vOpen);
  float plants = vCover.z * (1.0 - cave);
  float sand = vCover.w;
  float rough = 0.95;
  float f0 = 0.035;
  vec3 glow = vec3(0.0);
  float sunUp = dot(up, uSunDirBody);
  slopeX = dFdx(vDetail);
  slopeY = dFdy(vDetail);

  #ifdef HAS_COLORMAP
  {
    // Sample with a seam-free derivative across the date line.
    float lon = atan(-up.z, up.x) / 6.2831853;
    vec2 uv = vec2(lon + 0.5, 0.5 + asin(clamp(up.y, -1.0, 1.0)) / 3.14159265);
    float lod = log2(max(1e-6, length(vec2(length(dFdx(up)), length(dFdy(up))))) * 4096.0 / 6.2831853);
    vec3 photo = textureLod(tColorMap, uv, max(0.0, lod)).rgb;
    photo = mix(vec3(dot(photo, vec3(0.3, 0.59, 0.11))), photo, uPhotoColor.w) * uPhotoColor.rgb;
    #ifdef GAS
    albedo = photo;
    #else
    // Close up, keep the photo's hue but let the local ground cover decide the pattern.
    float near = 1.0 - smoothstep(30000.0, 600000.0, dist);
    float lum = dot(photo, vec3(0.3, 0.59, 0.11));
    float own = dot(vColor, vec3(0.3, 0.59, 0.11));
    vec3 tinted = photo * mix(1.0, clamp(own / max(lum, 0.01), 0.45, 1.9), 0.55);
    albedo = mix(photo, tinted, near);
    albedo = mix(albedo, uRockTint * (0.6 + 0.8 * lum / max(0.05, own)), rock * near * 0.45);
    #endif
  }
  #endif

  #ifndef GAS
  float detailFade = 1.0 - smoothstep(9000.0, 60000.0, dist);
  #ifdef HAS_WATER
  // The bed cannot be seen through deep water.
  if (vHeight < -45.0) detailFade = 0.0;
  #endif
  if (detailFade > 0.0) {
    vec3 w = triplanar(n, 5.0);
    float mid = 1.0 - smoothstep(300.0, 2400.0, dist);
    float close = 1.0 - smoothstep(20.0, 110.0, dist);
    vec4 r1 = ground(tRock, vDetail, w, 512.0);
    vec4 r2 = vec4(0.0, 0.0, 0.0, 0.5);
    vec4 s1 = ground(tSoil, vDetail, w, 64.0);
    vec4 s2 = r2;
    if (mid > 0.0) {
      r2 = mix(r2, ground(tRock, vDetail, w, 32.0), mid);
      s2 = mix(s2, ground(tSoil, vDetail, w, 4.0), mid);
    }
    float height = mix(s1.w * 0.5 + s2.w * 0.5, r1.w * 0.5 + r2.w * 0.5, 0.5);
    // Rock breaks through where the noise stands proud.
    float stone = smoothstep(0.32, 0.62, rock + (r1.w - 0.5) * 0.75 * detailFade);
    vec3 bump = mix(s1.xyz * 0.35 + s2.xyz * 0.55, r1.xyz * 0.95 + r2.xyz * 0.9, stone);
    if (close > 0.0) bump += mix(ground(tSoil, vDetail, w, 1.0).xyz * 0.55, ground(tRock, vDetail, w, 4.0).xyz * 0.8, stone) * close;
    bump *= 1.0 - snow * 0.72;
    n = normalize(n + bump * 0.85 * detailFade);
    float cavity = mix(1.0, 0.6 + 0.8 * height, detailFade * (1.0 - snow * 0.6));
    #ifndef HAS_COLORMAP
    albedo = mix(albedo, uRockTint * (0.8 + r1.w * 0.5), (stone - rock) * 0.6 * detailFade);
    #endif
    albedo *= cavity;
    albedo = mix(albedo, albedo * vec3(0.82, 1.12, 0.72), plants * (s1.w - 0.35) * mid);
  }
  rough = mix(rough, 0.55, snow);
  #endif

  float seaDepth = 0.0;
  #ifdef HAS_WATER
  seaDepth = -vHeight;
  float wet = smoothstep(0.0, 0.6, seaDepth + 0.3);
  if (seaDepth > -0.3) {
    vec3 bed = albedo * 0.5;
    float murk = 1.0 - exp(-max(0.0, seaDepth) * 0.075);
    #ifdef LAVA
    vec3 lw = triplanar(up, 4.0);
    vec3 flow = vDetail + uClock * vec3(0.16, 0.11, -0.13);
    float crust = ground(tRock, flow, lw, 256.0).w * 0.62 + ground(tRock, flow, lw, 64.0).w * 0.38;
    // The veins shrink below a pixel far out; settle on their average glow.
    crust = mix(crust, 0.52, smoothstep(3000.0, 16000.0, dist));
    float veins = smoothstep(0.57, 0.38, crust);
    float broad = 1.0 - smoothstep(20000.0, 400000.0, dist);
    vec3 hot = uWater * mix(0.35, veins * 1.7 + 0.05, broad);
    glow = hot * 9.0 * wet * uGlow;
    albedo = mix(albedo, vec3(0.02), wet);
    #else
    #ifdef HAS_COLORMAP
    vec3 deep = mix(uWater, albedo * 0.32, 0.6);
    #else
    vec3 deep = uWater;
    #endif
    vec3 sea = mix(bed, deep, murk);
    // Shallow shelves glow turquoise.
    sea += vec3(0.0, 0.05, 0.045) * exp(-max(0.0, seaDepth) * 0.035) * murk;
    albedo = mix(albedo, sea, wet);
    vec3 wave = vec3(0.0);
    float a = 1.0 - smoothstep(200.0, 5000.0, dist);
    float b = 1.0 - smoothstep(3000.0, 60000.0, dist);
    vec3 w = triplanar(up, 4.0);
    float s = uClock;
    if (b > 0.0) {
      wave += (ground(tSoil, vDetail + vec3(s * 1.7, s * 1.1, -s * 1.3), w, 128.0).xyz + ground(tSoil, vDetail - vec3(s * 1.2, -s * 0.9, s * 1.9), w, 64.0).xyz) * 0.09 * b;
      if (a > 0.0) wave += ground(tSoil, vDetail + vec3(-s * 0.8, s * 0.6, s * 0.7), w, 16.0).xyz * 0.13 * a;
      // Long swell, and wide patches where wind roughens the water or leaves it slick.
      wave += ground(tRock, vDetail + vec3(s * 3.1, -s * 1.4, s * 2.3), w, 1024.0).xyz * 0.05 * b;
      float gust = ground(tRock, vDetail + s * 2.0, w, 4096.0).w * 0.6 + ground(tSoil, vDetail - s * 1.3, w, 2048.0).w * 0.4;
      wave *= mix(0.45, 1.5, smoothstep(0.3, 0.7, gust));
      albedo = mix(albedo, albedo * mix(0.78, 1.3, smoothstep(0.3, 0.7, gust)), wet * b);
    }
    float foam = smoothstep(1.6, 0.1, seaDepth) * a;
    if (foam > 0.0) foam *= smoothstep(0.42, 0.62, ground(tSoil, vDetail + s * 0.4, w, 8.0).w);
    n = normalize(mix(n, up + wave, wet));
    rough = mix(rough, mix(0.26, 0.09, b), wet);
    f0 = mix(f0, 0.02, wet);
    albedo = mix(albedo, vec3(0.75), foam * wet);
    #endif
  }
  #endif

  vec3 nv = normalize(uBodyToView * n);
  float shadow = 1.0;
  vec3 sun = uSunLight;
  vec3 ambient = uFill;
  #ifdef HAS_AIR
  float h = max(0.0, vHeight);
  sun *= sunTransmittance(h, sunUp);
  vec3 sky = skyIrradiance(sunUp) * uSunLight;
  // Slopes see less sky.
  ambient += sky * (0.35 + 0.65 * max(0.0, dot(n, up)));
  #else
  sun *= smoothstep(-0.004, 0.012, sunUp);
  #endif
  #ifdef HAS_CLOUDS
  {
    vec3 at = up * uRadius;
    float up1 = max(0.12, sunUp);
    vec3 hit = normalize(at + uSunDirBody * (uCloudShell.x - vHeight) / up1);
    float cover = cloudCover(hit, 3.0);
    sun *= mix(1.0, 0.13, cover * cover);
    ambient *= mix(1.0, 0.72, cover);
  }
  #endif

  // Shade inside canyons, and caves lit only from their mouths and by what grows there.
  sun *= clamp(vOpen * 2.0 - 1.0, 0.0, 1.0);
  ambient *= mix(min(1.0, vOpen * 2.0), 1.0, 0.03) * mix(0.62, 1.0, smoothstep(0.5, 1.0, vOpen));
  ambient += uCaveGlow * cave * (vCover.z * vCover.z + 0.05);

  float a = rough * rough;
  float nvw = clamp(dot(nv, view), 0.02, 1.0);
  vec3 lit = vec3(0.0);
  vec3 spec = vec3(0.0);
  #if NUM_DIR_LIGHTS > 0
  {
    #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
    DirectionalLightShadow s = directionalLightShadows[0];
    shadow = getShadow(directionalShadowMap[0], s.shadowMapSize, s.shadowIntensity, s.shadowBias, s.shadowRadius, vDirectionalShadowCoord[0]);
    #endif
    vec3 l = directionalLights[0].direction;
    float nl = max(0.0, dot(nv, l));
    vec3 hv = normalize(l + view);
    float vh = clamp(dot(view, hv), 0.0, 1.0);
    float fr = f0 + (1.0 - f0) * pow(1.0 - vh, 5.0);
    lit += sun * shadow * nl / PI;
    spec += sun * shadow * nl * fr * ggx(clamp(dot(nv, hv), 0.0, 1.0), a) * smith(nl, nvw, a);
  }
  #endif
  #if NUM_POINT_LIGHTS > 0
  for (int i = 0; i < NUM_POINT_LIGHTS; i++) {
    vec3 d = pointLights[i].position + vView;
    float r = length(d);
    lit += pointLights[i].color * getDistanceAttenuation(r, pointLights[i].distance, pointLights[i].decay) * max(0.0, dot(nv, d / r)) / PI;
  }
  #endif
  #if NUM_SPOT_LIGHTS > 0
  for (int i = 0; i < NUM_SPOT_LIGHTS; i++) {
    vec3 d = spotLights[i].position + vView;
    float r = length(d);
    float c = dot(d / r, spotLights[i].direction);
    float cone = smoothstep(spotLights[i].coneCos, spotLights[i].penumbraCos, c);
    lit += spotLights[i].color * cone * getDistanceAttenuation(r, spotLights[i].distance, spotLights[i].decay) * max(0.0, dot(nv, d / r)) / PI;
  }
  #endif
  vec3 color = albedo * (lit + ambient / PI) + spec + glow;

  #if defined(HAS_WATER) && !defined(LAVA)
  if (seaDepth > 0.0) {
    float fr = 0.02 + 0.98 * pow(1.0 - nvw, 5.0);
    #ifdef HAS_AIR
    // Facets tipped toward the horizon mirror its brighter, paler sky.
    float tilt = max(0.0, dot(reflect(-view, nv), normalize(uBodyToView * up)));
    color += fr * sky / PI * mix(1.7, 0.7, smoothstep(0.0, 0.5, tilt));
    #endif
  }
  #endif
  #ifdef HAS_NIGHTMAP
  {
    vec2 uv = vec2(atan(-up.z, up.x) / 6.2831853 + 0.5, 0.5 + asin(clamp(up.y, -1.0, 1.0)) / 3.14159265);
    vec3 night = textureLod(tNightMap, uv, 0.0).rgb;
    float grain = texture2D(tSoil, vDetail.xz / 1024.0).b;
    float city = smoothstep(0.12, 0.75, night.r);
    color += vec3(1.0, 0.62, 0.28) * city * city * 0.9 * smoothstep(0.06, -0.12, sunUp) * (0.4 + grain) * smoothstep(3000.0, 60000.0, dist);
  }
  #endif
  gl_FragColor = vec4(color, 1.0);
}`;

/** Tint, then saturation. */
const PHOTO_COLOR: Record<string, [number, number, number, number]> = {
  'sol/mars': [1, 0.94, 0.74, 0.62],
  'sol/earth': [1, 1, 1, 0.84],
};

export interface TerrainTextures {
  rock: Texture;
  soil: Texture;
}

export interface TerrainMaterialInput {
  body: Body;
  textures: TerrainTextures;
  air: Record<string, IUniform> | null;
  clouds: Record<string, IUniform> | null;
  colorMap: Texture | null;
  nightMap: Texture | null;
}

/** Bare rock. Ice moons are clean ice once the stained crust is gone. */
const rockTint = (body: Body) => {
  const tint = new Vector3(...body.terrain.palette.rock);
  if (body.courses.some((c) => c.ice)) tint.lerp(new Vector3(0.3, 0.44, 0.56), 0.75);
  return tint;
};
const caveGlow = (body: Body) => body.courses.find((c) => c.glow)?.glow;

export function terrainMaterial(input: TerrainMaterialInput): ShaderMaterial {
  const { body, textures } = input;
  const gas = !body.landable;
  const defines: Record<string, string> = {};
  if (input.air) defines.HAS_AIR = '';
  if (input.clouds) defines.HAS_CLOUDS = '';
  if (input.colorMap) defines.HAS_COLORMAP = '';
  if (input.nightMap) defines.HAS_NIGHTMAP = '';
  if (gas) defines.GAS = '';
  if (body.terrain.seaLevel !== undefined && !gas) defines.HAS_WATER = '';
  if (body.kind === 'lava') defines.LAVA = '';
  textures.rock.wrapS = textures.rock.wrapT = RepeatWrapping;
  textures.soil.wrapS = textures.soil.wrapT = RepeatWrapping;
  const uniforms: Record<string, IUniform> = {
    ...UniformsUtils.clone(UniformsLib.lights),
    // The published maps are colour-stretched; this brings them back to what an eye would see.
    uPhotoColor: { value: new Vector4(...(PHOTO_COLOR[body.id] ?? [1, 1, 1, 1])) },
    uCenter: { value: new Vector3() },
    uDetailOffset: { value: new Vector3() },
    uMorph: { value: 0 },
    tRock: { value: textures.rock },
    tSoil: { value: textures.soil },
    tColorMap: { value: input.colorMap },
    tNightMap: { value: input.nightMap },
    uSunDirBody: { value: new Vector3(1, 0, 0) },
    uSunLight: { value: new Vector3(1, 1, 1) },
    uFill: { value: new Vector3() },
    uWater: { value: new Vector3(...body.terrain.palette.water) },
    uRockTint: { value: rockTint(body) },
    uCaveGlow: { value: new Vector3(...(caveGlow(body) ?? [0, 0, 0])) },
    uClock: { value: 0 },
    uGlow: { value: 1 },
    uBodyToView: { value: new Matrix3() },
    uRadius: { value: body.radius },
    ...input.air,
    ...input.clouds,
  };
  if (!input.air && input.clouds) delete defines.HAS_CLOUDS;
  return new ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms,
    defines,
    lights: true,
  });
}
