// Soft shade in the corners and under things, read from the depth of the finished scene: how much of what is around
// each point stands in front of it. Half the resolution, a turn of the samples that repeats every four pixels and a
// blur exactly that wide, so that no grain is left to swim when the camera moves.
import * as THREE from 'three';
import { OCCLUSION, SHADING } from '../config.js';

const quad = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

/** Distances up to this many metres fit in two bytes next to the shade. */
const REACH = 90;
const pack = /* glsl */ `
vec2 packAway(float away) {
  float k = clamp(away / ${REACH.toFixed(1)}, 0.0, 1.0) * 255.0;
  return vec2(floor(k) / 255.0, fract(k));
}`;
const unpack = /* glsl */ `
float awayOf(vec4 s) { return (s.y + s.z / 255.0) * ${REACH.toFixed(1)}; }`;

/** Metres in front of the camera, from what the depth buffer holds. `uLens`: near, far. */
export const depthGLSL = /* glsl */ `
float metres(float depth) { return uLens.x * uLens.y / (uLens.y - depth * (uLens.y - uLens.x)); }`;

/** First pass. `samples`: how many points around each one. */
export function createOcclusionMaterial(samples) {
  return new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    defines: { SAMPLES: samples },
    uniforms: {
      tDepth: { value: null },
      uLens: { value: new THREE.Vector2(0.1, 600) },
      uView: { value: new THREE.Vector2(1, 1) }, // tangents of half the view, across and up
      uTexel: { value: new THREE.Vector2(1, 1) }, // of the depth
      uUntil: { value: OCCLUSION.until },
    },
    vertexShader: quad,
    fragmentShader: /* glsl */ `
uniform highp sampler2D tDepth;
uniform vec2 uLens, uView, uTexel;
uniform float uUntil;
${depthGLSL}
${pack}
// By whole pixels: half way between two of them, rounding could take the same one twice and give flat ground a slope.
vec3 at(ivec2 pixel) {
  pixel = clamp(pixel, ivec2(0), textureSize(tDepth, 0) - 1);
  float z = metres(texelFetch(tDepth, pixel, 0).r);
  return vec3(((vec2(pixel) + 0.5) * uTexel * 2.0 - 1.0) * uView * z, -z);
}
// The side whose slope is gentler belongs to the same surface.
vec3 slope(vec3 p, vec3 before, vec3 after) {
  vec3 a = p - before;
  vec3 b = after - p;
  return abs(a.z) < abs(b.z) ? a : b;
}
void main() {
  ivec2 here = ivec2(gl_FragCoord.xy) * 2;
  vec3 p = at(here);
  float away = -p.z;
  if (away > uUntil) {
    gl_FragColor = vec4(1.0, packAway(away), 1.0);
    return;
  }
  vec3 n = normalize(cross(
    slope(p, at(here - ivec2(1, 0)), at(here + ivec2(1, 0))),
    slope(p, at(here - ivec2(0, 1)), at(here + ivec2(0, 1)))));
  // Near the camera the reach gets smaller, or a shoulder would shade half the screen.
  float reach = min(${OCCLUSION.reach.toFixed(2)}, away * ${OCCLUSION.widest.toFixed(3)});
  vec2 wide = reach / (2.0 * uView * away * uTexel); // in pixels
  ivec2 cell = ivec2(gl_FragCoord.xy) & 3;
  int turn = ((cell.x ^ cell.y) & 1) * 8 + (cell.y & 1) * 4 + (((cell.x ^ cell.y) >> 1) & 1) * 2 + ((cell.y >> 1) & 1);
  float phase = float(turn) * 0.392699;
  float r2 = reach * reach;
  float sum = 0.0;
  for (int i = 0; i < SAMPLES; i++) {
    float k = (float(i) + 0.5 + float(turn & 3) * 0.25 - 0.375) / float(SAMPLES);
    float a = k * 2.399963 * float(SAMPLES) + phase;
    vec3 v = at(here + ivec2(vec2(cos(a), sin(a)) * wide * k)) - p;
    float vv = dot(v, v);
    float f = max(r2 - vv, 0.0) / r2;
    sum += f * f * max(dot(v, n) - ${OCCLUSION.bias.toFixed(4)} * (1.0 + away * 0.12), 0.0) / (vv + 0.02 * r2);
  }
  float open = max(0.0, 1.0 - sum * reach * ${OCCLUSION.strength.toFixed(2)} / float(SAMPLES));
  gl_FragColor = vec4(mix(open, 1.0, smoothstep(uUntil * 0.6, uUntil, away)), packAway(away), 1.0);
}`,
  });
}

/** Then a blur along one side at a time, which stops at the edges of things. */
export function createOcclusionBlur() {
  return new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    uniforms: { tShade: { value: null }, uStep: { value: new THREE.Vector2() } },
    vertexShader: quad,
    fragmentShader: /* glsl */ `
uniform sampler2D tShade;
uniform vec2 uStep;
varying vec2 vUv;
${unpack}
void main() {
  vec4 middle = texture2D(tShade, vUv);
  float away = awayOf(middle);
  float tight = 1.0 / (0.06 + away * 0.012);
  float sum = middle.x;
  float all = 1.0;
  for (int i = -2; i <= 2; i++) {
    if (i == 0) continue;
    vec4 s = texture2D(tShade, vUv + uStep * float(i));
    float w = (abs(i) == 2 ? 0.5 : 1.0) * max(0.0, 1.0 - abs(awayOf(s) - away) * tight);
    sum += s.x * w;
    all += w;
  }
  gl_FragColor = vec4(sum / all, middle.yz, 1.0);
}`,
  });
}

/** For the last pass: the shade of a pixel, from the four around it that are at the same distance. It goes violet, not grey, and leaves what shines alone. */
export const shadeGLSL = /* glsl */ `
uniform sampler2D tShade;
uniform highp sampler2D tDepth;
uniform vec2 uShadeSize, uLens, uFogged;
uniform float uShade;
${depthGLSL}
${unpack}
vec3 shaded(vec3 color, vec2 uv) {
  float away = metres(texture2D(tDepth, uv).r);
  if (away > ${OCCLUSION.until.toFixed(1)}) return color;
  vec2 spot = uv * uShadeSize - 0.5;
  vec2 first = floor(spot);
  vec2 part = spot - first;
  float tight = 1.0 / (0.05 + away * 0.02);
  float sum = 0.0;
  float all = 0.0;
  for (int i = 0; i < 4; i++) {
    vec2 o = vec2(float(i & 1), float(i >> 1));
    vec4 s = texture2D(tShade, (first + o + 0.5) / uShadeSize);
    vec2 near = mix(1.0 - part, part, o);
    float w = near.x * near.y * max(0.02, 1.0 - abs(awayOf(s) - away) * tight);
    sum += s.x * w;
    all += w;
  }
  float hidden = (1.0 - sum / all) * uShade * (1.0 - smoothstep(uFogged.x, uFogged.y, away));
  float top = max(color.r, max(color.g, color.b));
  hidden *= 1.0 - 0.85 * smoothstep(0.9, 2.2, top);
  return color * mix(vec3(1.0), vec3(${SHADING.hidden.map((v) => v.toFixed(3)).join(', ')}), hidden);
}`;
