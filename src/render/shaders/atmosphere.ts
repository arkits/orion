import { DEPTH_GLSL, NOISE_GLSL } from './common.ts';

/** Uniform block shared by every shader that needs to know about one planet's air. */
export const AIR_UNIFORMS = /* glsl */ `
uniform float uRadius;
uniform float uAirHeight;
uniform vec3 uRayleigh;
uniform float uRayleighScale;
uniform vec3 uMieScatter;
uniform float uMieExtinction;
uniform float uMieScale;
uniform float uMieG;
uniform vec3 uAbsorb;
`;

export const AIR_GLSL = /* glsl */ `
const float PI = 3.14159265359;

void airDensity(float h, out vec3 rayleigh, out vec3 mie, out vec3 extinction) {
  float dr = exp(-max(h, 0.0) / uRayleighScale);
  float dm = exp(-max(h, 0.0) / uMieScale);
  // Ozone sits in a layer about three scale heights up.
  float dz = max(0.0, 1.0 - abs(h - uRayleighScale * 3.1) / (uRayleighScale * 1.9));
  rayleigh = uRayleigh * dr;
  mie = uMieScatter * dm;
  extinction = rayleigh + vec3(uMieExtinction * dm) + uAbsorb * dz;
}

float topDistance(float h, float mu) {
  float r = uRadius + h;
  float rt = uRadius + uAirHeight;
  float b = r * mu;
  float c = (uAirHeight - h) * (rt + r);
  return -b + sqrt(max(0.0, b * b + c));
}

/** Ray against the ground from height h; negative when it misses. */
float groundDistance(float h, float mu) {
  float r = uRadius + h;
  float b = r * mu;
  float c = h * (2.0 * uRadius + h);
  float d = b * b - c;
  return (d < 0.0 || b > 0.0) ? -1.0 : -b - sqrt(d);
}

vec2 transmittanceUv(float h, float mu) {
  float big = sqrt(uAirHeight * (2.0 * uRadius + uAirHeight));
  float rho = sqrt(max(0.0, h * (2.0 * uRadius + h)));
  float d = topDistance(h, mu);
  float dMin = uAirHeight - h;
  float dMax = rho + big;
  return vec2(clamp((d - dMin) / (dMax - dMin), 0.0, 1.0), clamp(rho / big, 0.0, 1.0));
}

float rayleighPhase(float c) { return 3.0 / (16.0 * PI) * (1.0 + c * c); }
float hg(float c, float g) {
  float d = 1.0 + g * g - 2.0 * g * c;
  return (1.0 - g * g) / (4.0 * PI * d * sqrt(d));
}
`;

/** Lookups for shaders that only read the tables. */
export const AIR_LOOKUP_GLSL = /* glsl */ `
uniform sampler2D tTransmittance;
uniform sampler2D tMulti;
uniform sampler2D tIrradiance;

vec3 sunTransmittance(float h, float mu) {
  h = clamp(h, 0.0, uAirHeight);
  float r = uRadius + h;
  float horizon = -sqrt(max(0.0, h * (2.0 * uRadius + h))) / r;
  vec2 uv = transmittanceUv(h, mu);
  uv = uv * vec2(255.0 / 256.0, 63.0 / 64.0) + vec2(0.5 / 256.0, 0.5 / 64.0);
  return texture(tTransmittance, uv).rgb * smoothstep(horizon - 0.012, horizon + 0.012, mu);
}
vec3 multiScatter(float h, float mu) {
  vec2 uv = vec2(mu * 0.5 + 0.5, clamp(h / uAirHeight, 0.0, 1.0));
  return texture(tMulti, uv * (31.0 / 32.0) + 0.5 / 32.0).rgb;
}
vec3 skyIrradiance(float mu) {
  return texture(tIrradiance, vec2(mu * 0.5 + 0.5, 0.5)).rgb;
}
`;

const OUT = /* glsl */ `
in vec2 vUv;
layout(location = 0) out vec4 outColor;
`;

export const TRANSMITTANCE_FRAG = /* glsl */ `
precision highp float;
${AIR_UNIFORMS}${AIR_GLSL}${OUT}
void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5) / vec2(255.0, 63.0);
  float big = sqrt(uAirHeight * (2.0 * uRadius + uAirHeight));
  float rho = big * uv.y;
  float r = sqrt(rho * rho + uRadius * uRadius);
  float h = max(0.0, rho * rho / (r + uRadius));
  float dMin = uAirHeight - h;
  float dMax = rho + big;
  float d = dMin + uv.x * (dMax - dMin);
  float mu = d < 1.0 ? 1.0 : clamp((big * big - rho * rho - d * d) / (2.0 * r * d), -1.0, 1.0);
  vec3 depth = vec3(0.0);
  float dt = d / 48.0;
  for (int i = 0; i < 48; i++) {
    float t = (float(i) + 0.5) * dt;
    float ri = sqrt(t * t + 2.0 * r * mu * t + r * r);
    vec3 a, b, e;
    airDensity(ri - uRadius, a, b, e);
    depth += e * dt;
  }
  outColor = vec4(exp(-depth), 1.0);
}`;

/** Hillaire 2020: all bounces after the first, folded into one small table. */
export const MULTI_FRAG = /* glsl */ `
precision highp float;
${AIR_UNIFORMS}${AIR_GLSL}${AIR_LOOKUP_GLSL}${OUT}
void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5) / 31.0;
  float mu = uv.x * 2.0 - 1.0;
  float h = uv.y * uAirHeight;
  vec3 sun = vec3(sqrt(max(0.0, 1.0 - mu * mu)), mu, 0.0);
  vec3 second = vec3(0.0);
  vec3 transfer = vec3(0.0);
  for (int i = 0; i < 64; i++) {
    float cz = 1.0 - 2.0 * (float(i) + 0.5) / 64.0;
    float a = float(i) * 2.39996323;
    float sz = sqrt(1.0 - cz * cz);
    vec3 dir = vec3(cos(a) * sz, cz, sin(a) * sz);
    float ground = groundDistance(h, cz);
    float far = ground > 0.0 ? ground : topDistance(h, cz);
    vec3 through = vec3(1.0);
    float dt = far / 20.0;
    for (int s = 0; s < 20; s++) {
      float t = (float(s) + 0.3) * dt;
      vec3 p = vec3(0.0, uRadius + h, 0.0) + dir * t;
      float r = length(p);
      vec3 ray, mie, ext;
      airDensity(r - uRadius, ray, mie, ext);
      vec3 step = exp(-ext * dt);
      vec3 gain = through * (1.0 - step) / max(ext, vec3(1e-12));
      transfer += gain * (ray + mie) / 64.0;
      second += gain * (ray + mie) / (4.0 * PI) * sunTransmittance(r - uRadius, dot(p, sun) / r) / 64.0;
      through *= step;
    }
    if (ground > 0.0) {
      vec3 p = normalize(vec3(0.0, uRadius + h, 0.0) + dir * ground);
      float c = dot(p, sun);
      second += through * sunTransmittance(0.0, c) * max(0.0, c) * 0.25 / PI / 64.0;
    }
  }
  outColor = vec4(second / max(1.0 - transfer, vec3(0.05)), 1.0);
}`;

/** Light from the whole sky onto level ground, by sun elevation. */
export const IRRADIANCE_FRAG = /* glsl */ `
precision highp float;
${AIR_UNIFORMS}${AIR_GLSL}${AIR_LOOKUP_GLSL}${OUT}
void main() {
  float mu = (gl_FragCoord.x - 0.5) / 63.0 * 2.0 - 1.0;
  vec3 sun = vec3(sqrt(max(0.0, 1.0 - mu * mu)), mu, 0.0);
  vec3 total = vec3(0.0);
  for (int i = 0; i < 64; i++) {
    float cz = sqrt((float(i) + 0.5) / 64.0);
    float a = float(i) * 2.39996323;
    float sz = sqrt(1.0 - cz * cz);
    vec3 dir = vec3(cos(a) * sz, cz, sin(a) * sz);
    float c = dot(dir, sun);
    float far = topDistance(2.0, cz);
    vec3 through = vec3(1.0);
    float last = 0.0;
    for (int s = 0; s < 16; s++) {
      float q = (float(s) + 1.0) / 16.0;
      float next = far * q * q;
      float t = mix(last, next, 0.5);
      float dt = next - last;
      last = next;
      vec3 p = vec3(0.0, uRadius + 2.0, 0.0) + dir * t;
      float r = length(p);
      vec3 ray, mie, ext;
      airDensity(r - uRadius, ray, mie, ext);
      float ms = dot(p, sun) / r;
      vec3 source = sunTransmittance(r - uRadius, ms) * (ray * rayleighPhase(c) + mie * hg(c, uMieG))
        + multiScatter(r - uRadius, ms) * (ray + mie);
      vec3 step = exp(-ext * dt);
      total += through * source * (1.0 - step) / max(ext, vec3(1e-12));
      through *= step;
    }
  }
  // Cosine-weighted samples: the pdf cancels cos/pi.
  outColor = vec4(total * PI / 64.0, 1.0);
}`;

export const CLOUD_UNIFORMS = /* glsl */ `
uniform highp sampler3D tCloudNoise;
uniform sampler2D tCloudMap;
uniform float uCloudMapped;
uniform float uCloudCoverage;
uniform vec2 uCloudShell;
uniform vec3 uCloudSeed;
uniform float uCloudBanding;
uniform float uTime;
`;

/** Large-scale cloud cover for a body-fixed direction. 0 clear, 1 overcast. */
export const CLOUD_COVER_GLSL = /* glsl */ `
float cloudCover(vec3 dir, float lod) {
  vec3 q = dir + uCloudSeed;
  if (uCloudMapped > 0.5) {
    vec2 uv = vec2(atan(-dir.z, dir.x) / 6.2831853 + 0.5, 0.5 + asin(clamp(dir.y, -1.0, 1.0)) / 3.1415927);
    float c = textureLod(tCloudMap, uv, max(0.0, lod - 5.0)).r;
    float n = textureLod(tCloudNoise, q * 17.0, max(0.0, lod - 3.0)).r - 0.5;
    return clamp(smoothstep(0.1, 0.72, c + n * 0.22), 0.0, 1.0);
  }
  float drift = uTime * 0.000012;
  vec3 warp = vec3(
    textureLod(tCloudNoise, q * 0.9 + drift, 0.0).a,
    textureLod(tCloudNoise, q.zxy * 0.9, 0.0).a,
    textureLod(tCloudNoise, q.yzx * 0.9, 0.0).a) - 0.5;
  vec3 s = q + warp * 0.42;
  float band = 0.5 + 0.5 * cos(dir.y * 11.0 + warp.x * 3.0);
  float n = textureLod(tCloudNoise, s * 1.3, 0.0).a * 0.55
    + textureLod(tCloudNoise, s * 3.7 + drift * 2.0, 0.0).a * 0.29
    + textureLod(tCloudNoise, s * 11.0, max(0.0, lod - 4.0)).r * 0.2;
  n = mix(n, n * 0.6 + band * 0.42, uCloudBanding);
  float edge = 1.02 - uCloudCoverage;
  return smoothstep(edge - 0.06, edge + 0.26, n);
}`;

/**
 * Full-screen pass: volumetric clouds plus aerial perspective for one planet.
 * Works from the ground, from orbit and anywhere between.
 */
export const ATMOSPHERE_FRAG = /* glsl */ `
precision highp float;
precision highp sampler3D;
${AIR_UNIFORMS}${AIR_GLSL}${AIR_LOOKUP_GLSL}${CLOUD_UNIFORMS}${DEPTH_GLSL}${NOISE_GLSL}${CLOUD_COVER_GLSL}${OUT}
uniform sampler2D tColor;
uniform vec3 uCameraUp;    // unit vector from the planet centre to the camera
uniform float uCameraHeight;
uniform mat3 uCameraRotation;
uniform vec2 uTanHalf;
uniform mat3 uToBody;
uniform vec3 uSunDir;
uniform vec3 uSunLight;
uniform vec3 uCloudColor;
uniform float uCloudsOn;
uniform float uFrame;
uniform float uPixelAngle;

// Height above the reference sphere along the ray, without losing precision near the ground.
float heightAt(float t, float mu) {
  float q = uCameraHeight * (2.0 * uRadius + uCameraHeight) + 2.0 * t * (uRadius + uCameraHeight) * mu + t * t;
  return q / (sqrt(max(0.0, q + uRadius * uRadius)) + uRadius);
}

// Entry and exit of the sphere at altitude a. x > y means a miss.
vec2 shell(float a, float mu) {
  float r = uRadius + uCameraHeight;
  float b = r * mu;
  float c = (uCameraHeight - a) * (r + uRadius + a);
  float d = b * b - c;
  if (d < 0.0) return vec2(1.0, -1.0);
  d = sqrt(d);
  return vec2(-b - d, -b + d);
}

// Below zero is clear air, more so the further the nearest cloud.
float cloudDensity(vec3 dir, float h, float lod) {
  float y = clamp((h - uCloudShell.x) / (uCloudShell.y - uCloudShell.x), 0.0, 1.0);
  float cover = cloudCover(dir, lod);
  if (cover < 0.01) return -1.0;
  // Thin cover grows low, flat puffs; only a full sky builds to the top of the layer.
  float top = mix(0.34, 1.0, smoothstep(0.15, 0.85, cover));
  float profile = smoothstep(0.0, 0.1, y) * smoothstep(top, top * (0.25 + cover * 0.3), y);
  // The noise is 64 texels a side; lod counts from the largest tile, 21 km.
  vec3 p = dir * (uRadius + h) / 21000.0 + uCloudSeed + vec3(uTime * 0.00018, 0.0, 0.0);
  float base = textureLod(tCloudNoise, p, max(0.0, lod)).r;
  // A sky that is overcast all round is a smooth deck, not heaps.
  float heap = 1.0 - 0.72 * smoothstep(0.75, 0.95, uCloudCoverage);
  float d = cover * profile - (1.0 - base) * 0.46 * heap;
  // A thin veil of ice drifts over and between the heaps.
  float veil = smoothstep(0.1, 0.65, cover) * smoothstep(0.6, 0.72, y) * smoothstep(1.0, 0.86, y) * heap;
  if (veil > 0.0) {
    float s = textureLod(tCloudNoise, p * vec3(0.45, 1.3, 0.45) + 0.4, max(0.0, lod - 1.0)).r;
    float f = textureLod(tCloudNoise, p * vec3(2.1, 5.0, 2.1), max(0.0, lod + 1.2)).r;
    veil *= smoothstep(0.5, 0.95, s * 0.65 + f * 0.45) * mix(0.03, 0.085, smoothstep(-3.0, -1.0, lod));
  }
  if (d <= 0.0) return veil > 0.002 ? veil : d - 0.12;
  // Heaps a kilometre across, and smaller ones on their backs.
  vec3 q = p * 2.4 + base * 0.12;
  d -= (1.0 - textureLod(tCloudNoise, q, max(0.0, lod + 1.3)).g) * 0.46 * heap;
  if (d > 0.0) {
    float e = lod < 2.5 ? textureLod(tCloudNoise, q * 3.9 + vec3(0.0, uTime * 0.0004, 0.0), max(0.0, lod + 3.2)).g : 0.55;
    float w = lod < 0.0 ? textureLod(tCloudNoise, q * 15.0 + e * 0.4, max(0.0, lod + 5.2)).b : 0.55;
    e = e * 0.68 + w * 0.32;
    // Billows on top, torn wisps underneath.
    d -= mix(e, 1.0 - e, smoothstep(0.05, 0.3, y)) * 0.3 * heap * (1.0 - 0.6 * smoothstep(0.1, 0.5, d));
  }
  return max(min(d * 4.5, 1.0), veil);
}

void main() {
  vec3 color = texture(tColor, vUv).rgb;
  vec3 view = vec3((vUv * 2.0 - 1.0) * uTanHalf, -1.0);
  float stretch = length(view);
  vec3 dir = uCameraRotation * (view / stretch);
  float sceneT = viewDistance(vUv) * stretch;
  float mu = dot(dir, uCameraUp);

  vec2 air = shell(uAirHeight, mu);
  if (air.x > air.y || air.y < 0.0 || air.x > sceneT) {
    outColor = vec4(color, 1.0);
    return;
  }
  float start = max(air.x, 0.0);
  float ground = groundDistance(uCameraHeight, mu);
  float end = min(air.y, sceneT);
  // Never march through the planet. A ray that only skims below the reference sphere is
  // looking across a lowland, though, and has air all the way.
  if (ground > 0.0 && sceneT > 1e29) {
    float lowest = heightAt(-(uRadius + uCameraHeight) * mu, mu);
    if (lowest < -0.012 * uRadius) end = min(end, ground);
  }
  float jitter = ign(gl_FragCoord.xy + 5.588238 * mod(uFrame, 64.0));

  float cosSun = dot(dir, uSunDir);
  vec3 camera = uCameraUp * (uRadius + uCameraHeight);

  // Clouds first, so the haze march can fold them in at the right depth.
  float cloudT = -1.0;
  vec3 cloudLight = vec3(0.0);
  float cloudClear = 1.0;
  if (uCloudsOn > 0.5) {
    vec2 outer = shell(uCloudShell.y, mu);
    vec2 inner = shell(uCloudShell.x, mu);
    if (outer.x < outer.y && outer.y > 0.0) {
      float a = max(outer.x, 0.0);
      float b = outer.y;
      if (inner.x < inner.y) {
        if (uCameraHeight < uCloudShell.x) a = max(a, inner.y);
        else if (inner.x > 0.0) b = min(b, inner.x);
      }
      b = min(b, sceneT);
      float thick = uCloudShell.y - uCloudShell.x;
      b = min(b, a + max(thick * 26.0, 90000.0));
      if (b > a) {
        float budget = 40.0 / float(CLOUD_STEPS);
        float phase = mix(hg(cosSun, 0.62), hg(cosSun, -0.22), 0.42) + 0.035;
        float weight = 0.0;
        float sumT = 0.0;
        float t = a + thick * 0.025 * budget * jitter;
        for (int i = 0; i < CLOUD_STEPS + 24; i++) {
          if (t > b || cloudClear < 0.03) break;
          float stride = max(thick * 0.1, (t - a) * 0.09) * budget;
          float h = heightAt(t, mu);
          vec3 pos = camera + dir * t;
          vec3 up = normalize(pos);
          float lod = log2(max(0.001, t * uPixelAngle / 328.0));
          float d = cloudDensity(uToBody * up, h, lod);
          // Short steps inside cloud, longer ones the further it is.
          float dt = stride * (d > 0.0 ? (d < 0.09 ? 0.5 : 0.25) : clamp(-d * 4.0, 0.25, 1.0));
          if (d <= 0.001) {
            t += dt;
            continue;
          }
          float shade = 0.0;
          float reach = thick * 0.035;
          float at = 0.0;
          float ms = dot(up, uSunDir);
          for (int s = 0; s < 4; s++) {
            at += reach;
            vec3 lp = pos + uSunDir * at;
            float lh = h + at * ms;
            if (lh > uCloudShell.y) break;
            shade += max(0.0, cloudDensity(uToBody * normalize(lp), lh, lod + 0.7 * float(s))) * reach;
            reach *= 2.2;
          }
          float ext = d * 0.014;
          float tau = shade * 0.014;
          // Two scattering octaves keep thick cloud from going black.
          float lit = exp(-tau) * phase + exp(-tau * 0.24) * 0.055 + exp(-tau * 0.06) * 0.02;
          float powder = 1.0 - 0.55 * exp(-d * 5.0);
          // Light bounced about inside a cloud loses less of its blue than the direct beam.
          vec3 through = sunTransmittance(h, ms);
          through = mix(through, vec3(max(through.r, max(through.g, through.b))), 0.45 * smoothstep(0.05, 0.5, ms));
          vec3 sun = through * uSunLight * lit * powder * 2.9;
          float y = (h - uCloudShell.x) / thick;
          vec3 sky = skyIrradiance(ms) * uSunLight * (0.28 + 0.5 * y) / PI * 1.3;
          float clear = exp(-ext * dt);
          vec3 source = (sun + sky) * uCloudColor;
          if (uCloudCoverage > 0.8) {
            // Long pale and dark streaks, dragged round the planet by the wind.
            vec3 w = uToBody * up + uCloudSeed;
            vec3 bent = w * vec3(0.7, 2.6, 0.7) + 0.3 * textureLod(tCloudNoise, w * 0.8, 1.0).a;
            float streak = textureLod(tCloudNoise, bent, max(0.0, lod - 5.0)).a * 0.7
              + textureLod(tCloudNoise, bent * 3.7, max(0.0, lod - 3.0)).a * 0.3;
            source *= mix(vec3(0.5, 0.42, 0.34), vec3(1.12, 1.14, 1.2), smoothstep(0.3, 0.7, streak));
          }
          cloudLight += source * cloudClear * (1.0 - clear);
          weight += cloudClear * (1.0 - clear);
          sumT += t * cloudClear * (1.0 - clear);
          cloudClear *= clear;
          t += dt;
        }
        if (weight > 0.001) cloudT = sumT / weight;
        cloudClear = cloudClear < 0.03 ? 0.0 : cloudClear;
      }
    }
  }

  vec3 light = vec3(0.0);
  vec3 through = vec3(1.0);
  float pr = rayleighPhase(cosSun);
  float pm = hg(cosSun, uMieG);
  float span = end - start;
  float last = 0.0;
  bool clouded = cloudT > 0.0;
  // From inside the air, samples crowd toward the camera where the density is.
  float bend = uCameraHeight < uAirHeight ? 2.0 : 1.0;
  for (int i = 0; i < AIR_STEPS; i++) {
    float t = start + span * pow((float(i) + jitter) / float(AIR_STEPS), bend);
    float next = span * pow(float(i + 1) / float(AIR_STEPS), bend);
    float dt = next - last;
    last = next;
    if (clouded && t > cloudT) {
      light += through * cloudLight;
      through *= cloudClear;
      clouded = false;
    }
    float h = heightAt(t, mu);
    vec3 up = normalize(camera + dir * t);
    float ms = dot(up, uSunDir);
    vec3 ray, mie, ext;
    airDensity(h, ray, mie, ext);
    vec3 source = sunTransmittance(h, ms) * (ray * pr + mie * pm) + multiScatter(h, ms) * (ray + mie);
    vec3 step = exp(-ext * dt);
    light += through * source * (1.0 - step) / max(ext, vec3(1e-12)) * uSunLight;
    through *= step;
  }
  if (clouded) {
    light += through * cloudLight;
    through *= cloudClear;
  }
  // A bright sky drowns the stars behind it.
  if (sceneT > 1e29) {
    float glare = dot(light, vec3(0.2, 0.7, 0.1));
    color *= mix(1.0, smoothstep(2.0, 60.0, max(color.r, color.g)), smoothstep(0.02, 0.35, glare));
  }
  outColor = vec4(color * through + light, 1.0);
}`;
