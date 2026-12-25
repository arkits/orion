import { DEPTH_GLSL, NOISE_GLSL } from './common.ts';

const HEAD = /* glsl */ `
precision highp float;
in vec2 vUv;
out vec4 outColor;
`;

export const COPY_FRAG = `${HEAD}uniform sampler2D tColor; void main() { outColor = texture(tColor, vUv); }`;

/** Karis-weighted 13-tap downsample. */
export const DOWN_FRAG = /* glsl */ `${HEAD}
uniform sampler2D tColor;
uniform vec2 uTexel;
uniform float uFirst;
// One pixel that is not a number would spread through every level and black out the frame.
bool bad(float v) { return (floatBitsToUint(v) & 0x7f800000u) == 0x7f800000u; }
vec3 s(vec2 o) {
  vec3 c = texture(tColor, vUv + o * uTexel).rgb;
  if (uFirst > 0.5 && (bad(c.r) || bad(c.g) || bad(c.b))) return vec3(0.0);
  return min(c, vec3(400.0));
}
vec3 w(vec3 a, vec3 b, vec3 c, vec3 d) {
  vec3 m = (a + b + c + d) * 0.25;
  return uFirst > 0.5 ? m / (1.0 + max(m.r, max(m.g, m.b)) * 0.35) : m;
}
void main() {
  vec3 a = s(vec2(-2, 2)), b = s(vec2(0, 2)), c = s(vec2(2, 2));
  vec3 d = s(vec2(-2, 0)), e = s(vec2(0, 0)), f = s(vec2(2, 0));
  vec3 g = s(vec2(-2, -2)), h = s(vec2(0, -2)), i = s(vec2(2, -2));
  vec3 j = s(vec2(-1, 1)), k = s(vec2(1, 1)), l = s(vec2(-1, -1)), m = s(vec2(1, -1));
  vec3 r = w(j, k, l, m) * 0.5 + w(a, b, d, e) * 0.125 + w(b, c, e, f) * 0.125 + w(d, e, g, h) * 0.125 + w(e, f, h, i) * 0.125;
  outColor = vec4(r, 1.0);
}`;

export const UP_FRAG = /* glsl */ `${HEAD}
uniform sampler2D tColor;
uniform sampler2D tBase;
uniform vec2 uTexel;
uniform float uSpread;
void main() {
  vec3 r = vec3(0.0);
  r += texture(tColor, vUv + vec2(-1, 1) * uTexel).rgb + texture(tColor, vUv + vec2(1, 1) * uTexel).rgb;
  r += texture(tColor, vUv + vec2(-1, -1) * uTexel).rgb + texture(tColor, vUv + vec2(1, -1) * uTexel).rgb;
  r += 2.0 * (texture(tColor, vUv + vec2(0, 1) * uTexel).rgb + texture(tColor, vUv + vec2(0, -1) * uTexel).rgb);
  r += 2.0 * (texture(tColor, vUv + vec2(1, 0) * uTexel).rgb + texture(tColor, vUv + vec2(-1, 0) * uTexel).rgb);
  r += 4.0 * texture(tColor, vUv).rgb;
  outColor = vec4(mix(texture(tBase, vUv).rgb, r / 16.0, uSpread), 1.0);
}`;

/** Log luminance, weighted to the middle of the frame. */
export const METER_FRAG = /* glsl */ `${HEAD}
uniform sampler2D tColor;
void main() {
  float sum = 0.0;
  for (int y = 0; y < 4; y++) for (int x = 0; x < 4; x++) {
    vec3 c = texture(tColor, vUv + (vec2(x, y) - 1.5) / 256.0).rgb;
    sum += log2(clamp(dot(c, vec3(0.2126, 0.7152, 0.0722)), 0.004, 60.0));
  }
  float w = exp(-dot(vUv - 0.5, vUv - 0.5) * 5.0);
  outColor = vec4(sum / 16.0 * w, w, 0.0, 1.0);
}`;

export const ADAPT_FRAG = /* glsl */ `${HEAD}
uniform sampler2D tMeter;
uniform sampler2D tPrevious;
uniform float uRate;
uniform vec2 uRange;
uniform float uKey;
void main() {
  vec2 m = textureLod(tMeter, vec2(0.5), 6.0).rg;
  float lum = exp2(m.r / max(m.g, 1e-4));
  float want = clamp(uKey / max(lum, 1e-4), uRange.x, uRange.y);
  float was = texture(tPrevious, vec2(0.5)).r;
  if (!(was > 0.0)) was = want;
  outColor = vec4(exp2(mix(log2(was), log2(want), uRate)));
}`;

export const COMPOSITE_FRAG = /* glsl */ `${HEAD}
${DEPTH_GLSL}
${NOISE_GLSL}
uniform sampler2D tColor;
uniform sampler2D tBloom;
uniform sampler2D tExposure;
uniform vec2 uResolution;
uniform float uBloom;
uniform float uTime;
uniform float uGrain;
uniform float uAberration;
uniform float uVignette;
uniform float uGamma;
uniform vec3 uSun;        // screen uv, z: strength
uniform vec3 uSunColor;
uniform float uFlare;
uniform float uHurt;
uniform float uFade;
uniform float uWarp;
uniform vec3 uFadeColor;
uniform float uHeat;

vec3 agx(vec3 v) {
  const mat3 inset = mat3(0.842479062253094, 0.0423282422610123, 0.0423756549057051,
    0.0784335999999992, 0.878468636469772, 0.0784336, 0.0792237451477643, 0.0791661274605434, 0.879142973793104);
  v = clamp((log2(max(inset * v, 1e-10)) + 12.47393) / 16.5, 0.0, 1.0);
  vec3 a = v * v;
  vec3 b = a * a;
  return 15.5 * b * a - 40.14 * b * v + 31.96 * b - 6.868 * a * v + 0.4298 * a + 0.1191 * v - 0.00232;
}
vec3 agxOut(vec3 v) {
  const mat3 outset = mat3(1.19687900512017, -0.0528968517574562, -0.0529716355144438,
    -0.0980208811401368, 1.15190312990417, -0.0980434501171241, -0.0990297440797205, -0.0989611768448433, 1.15107367264116);
  // A gentle S and extra saturation: AgX on its own is flat.
  float l = dot(v, vec3(0.2126, 0.7152, 0.0722));
  v = pow(max(v, 0.0), vec3(1.16));
  v = max(vec3(0.0), l + 1.32 * (v - l));
  return max(vec3(0.0), outset * v);
}

float ring(vec2 p, float r, float w) { return smoothstep(w, 0.0, abs(length(p) - r)); }

vec3 flare(vec2 uv) {
  if (uSun.z <= 0.0 || uFlare <= 0.0) return vec3(0.0);
  float seen = 0.0;
  for (int i = 0; i < 9; i++) {
    float a = float(i) * 2.4;
    vec2 at = uSun.xy + vec2(cos(a), sin(a)) * 0.0035 * sqrt(float(i));
    if (at.x > 0.0 && at.x < 1.0 && at.y > 0.0 && at.y < 1.0) seen += viewDistance(at) > 1.0e8 ? 1.0 / 9.0 : 0.0;
  }
  if (seen <= 0.0) return vec3(0.0);
  vec2 aspect = vec2(uResolution.x / uResolution.y, 1.0);
  vec2 d = (uv - uSun.xy) * aspect;
  float r = length(d);
  vec3 c = vec3(0.0);
  c += uSunColor * (0.05 / (0.035 + r * r * 26.0)) * 0.35;
  // Anamorphic streak.
  c += mix(uSunColor, vec3(0.35, 0.6, 1.0), 0.55) * exp(-abs(d.y) * 190.0) * exp(-abs(d.x) * 2.3) * 0.75;
  float a = atan(d.y, d.x);
  c += uSunColor * pow(max(0.0, sin(a * 7.0 + 0.6)), 22.0) * exp(-r * 5.5) * 0.3;
  vec2 axis = (vec2(0.5) - uSun.xy) * aspect;
  vec2 q = (uv - 0.5) * aspect;
  c += vec3(0.5, 0.95, 0.35) * smoothstep(0.06, 0.0, length(q - axis * 0.45)) * 0.035;
  c += vec3(1.0, 0.35, 0.2) * smoothstep(0.11, 0.09, length(q - axis * 0.9)) * 0.014;
  c += vec3(0.25, 0.55, 1.0) * smoothstep(0.045, 0.02, length(q - axis * 1.35)) * 0.03;
  c += vec3(0.7, 0.4, 1.0) * ring(q - axis * 1.1, 0.24, 0.014) * 0.018;
  return c * seen * uSun.z * uFlare;
}

void main() {
  vec2 uv = vUv;
  vec2 c = uv - 0.5;
  if (uHeat > 0.0) {
    uv += (vec2(ign(floor(gl_FragCoord.xy / 3.0) + uTime * 60.0), ign(floor(gl_FragCoord.yx / 3.0) - uTime * 47.0)) - 0.5) * 0.004 * uHeat;
  }
  float r2 = dot(c, c);
  vec2 shift = c * r2 * (uAberration * 0.012 + uWarp * 0.09);
  vec3 color = vec3(texture(tColor, uv - shift).r, texture(tColor, uv).g, texture(tColor, uv + shift).b);
  if (uWarp > 0.0) {
    vec3 sum = color;
    for (int i = 1; i < 7; i++) sum += texture(tColor, uv - c * float(i) * 0.022 * uWarp).rgb;
    // The middle of the view stays sharp longest.
    color = mix(color, sum / 7.0, max(uWarp, min(1.0, uWarp * 4.0) * smoothstep(0.03, 0.3, r2)));
  }
  vec3 bloom = texture(tBloom, uv).rgb;
  color = mix(color, bloom, uBloom);
  color += flare(uv) * 2.2;
  color *= texture(tExposure, vec2(0.5)).r;
  color *= mix(1.0, smoothstep(0.95, 0.12, r2 * 1.25), uVignette);
  color = agxOut(agx(color));
  // Faint split tone: warm highlights, cool shadows.
  float l = dot(color, vec3(0.3, 0.6, 0.1));
  color *= mix(vec3(0.95, 0.99, 1.06), vec3(1.012, 1.0, 0.985), smoothstep(0.0, 0.6, l));
  color = mix(color, vec3(l * 1.3, l * 0.16, l * 0.1) + vec3(0.12, 0.0, 0.005), uHurt * smoothstep(0.05, 0.42, r2));
  color = mix(color, uFadeColor, uFade);
  color = pow(max(color, 0.0), vec3(1.0 / uGamma));
  float g = hash13(vec3(gl_FragCoord.xy, fract(uTime) * 311.0)) - 0.5;
  color += g * (uGrain * 0.045 + 1.0 / 255.0);
  outColor = vec4(color, 1.0);
}`;

/** Light bending around the central black hole, with its accretion disc. */
export const BLACKHOLE_FRAG = /* glsl */ `
precision highp float;
precision highp sampler3D;
in vec2 vUv;
out vec4 outColor;
${DEPTH_GLSL}
uniform sampler2D tColor;
uniform samplerCube tSky;
uniform sampler3D tNoise;
uniform vec3 uCenter;      // hole relative to the camera, metres
uniform float uHoleRadius; // Schwarzschild radius
uniform float uSkyGain;
uniform mat3 uCameraRotation;
uniform vec2 uTanHalf;
uniform float uTime;
void main() {
  vec3 view = vec3((vUv * 2.0 - 1.0) * uTanHalf, -1.0);
  float stretch = length(view);
  vec3 dir = uCameraRotation * (view / stretch);
  float sceneT = viewDistance(vUv) * stretch;
  vec3 p = -uCenter / uHoleRadius;
  float along = -dot(p, dir);
  float miss = length(p + dir * along);
  vec4 scene = texture(tColor, vUv);
  if (sceneT < length(uCenter) * 0.6 || miss > 60.0 || along < 0.0 && length(p) > 60.0) { outColor = scene; return; }
  vec3 v = dir;
  if (length(p) > 62.0) p += dir * (along - sqrt(max(0.0, 3600.0 - miss * miss)));
  vec3 light = vec3(0.0);
  float through = 1.0;
  vec3 n = normalize(vec3(0.12, 1.0, 0.08));
  float h2 = dot(cross(p, v), cross(p, v));
  bool eaten = false;
  float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  for (int i = 0; i < 220; i++) {
    float r = length(p);
    if (r < 1.0) { eaten = true; break; }
    if (r > 64.0 && dot(p, v) > 0.0) break;
    float dt = clamp(r * 0.085, 0.03, 2.2) * (i == 0 ? jitter + 0.2 : 1.0);
    vec3 a = -1.5 * h2 * p / pow(r, 5.0);
    v = normalize(v + a * dt);
    vec3 q = p + v * dt;
    float s0 = dot(p, n);
    float s1 = dot(q, n);
    if (s0 * s1 < 0.0) {
      vec3 x = mix(p, q, s0 / (s0 - s1));
      float d = length(x);
      if (d > 2.6 && d < 17.0) {
        vec3 e1 = normalize(cross(n, vec3(0.0, 0.0, 1.0)));
        vec3 e2 = cross(n, e1);
        float ang = atan(dot(x, e2), dot(x, e1));
        float swirl = ang + 14.0 / pow(d, 1.5) * 1.0 + uTime * 1.6 / pow(d, 1.5);
        float t1 = texture(tNoise, vec3(cos(swirl) * d * 0.09, sin(swirl) * d * 0.09, d * 0.11)).r;
        float t2 = texture(tNoise, vec3(cos(swirl) * 0.4, sin(swirl) * 0.4, d * 0.55)).g;
        float dens = smoothstep(2.6, 3.4, d) * smoothstep(17.0, 7.0, d) * (0.25 + 1.2 * t1 * t2 + 0.35 * t2);
        vec3 orbit = normalize(cross(n, x));
        float beta = 0.62 / sqrt(d * 0.5);
        float doppler = pow(1.0 / (1.0 + beta * dot(orbit, v)), 3.2);
        float heat = pow(3.0 / d, 0.75);
        vec3 hot = mix(vec3(1.0, 0.24, 0.05), vec3(1.0, 0.82, 0.62), clamp(heat * doppler * 0.75, 0.0, 1.0));
        light += through * hot * dens * doppler * heat * 7.0;
        through *= 1.0 - clamp(dens * 0.85, 0.0, 0.96);
      }
    }
    p = q;
  }
  vec3 behind = vec3(0.0);
  if (!eaten) {
    float bend = 1.0 - dot(v, dir);
    vec3 bent = texture(tSky, v).rgb * uSkyGain;
    behind = mix(scene.rgb, bent, smoothstep(0.0, 0.0004, bend));
  }
  vec3 result = light + through * behind;
  outColor = vec4(mix(result, scene.rgb, smoothstep(52.0, 60.0, miss)), 1.0);
}`;
