export const FULLSCREEN_VERT = /* glsl */ `
out vec2 vUv;
void main() {
  vUv = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(vUv * 2.0 - 1.0, 0.5, 1.0);
}`;

/** Turns the depth buffer back into a distance along the view axis. */
export const DEPTH_GLSL = /* glsl */ `
uniform highp sampler2D tDepth;
uniform vec2 uNearFar;
uniform float uLogDepth;
// View-space distance in front of the camera; huge for empty sky.
float viewDistance(vec2 uv) {
  float d = texture(tDepth, uv).r;
  if (uLogDepth > 0.5) return d >= 0.99999 ? 1e30 : exp2(d * log2(uNearFar.y + 1.0)) - 1.0;
  return d <= 0.0 ? 1e30 : uNearFar.x / d;
}`;

export const NOISE_GLSL = /* glsl */ `
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
float hash13(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
vec3 hash33(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.xxy + p.yxx) * p.zyx);
}`;
