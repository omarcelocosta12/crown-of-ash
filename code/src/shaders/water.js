import * as THREE from 'three';
import { ATMOSPHERE, LIGHT, PALETTE, WORLD } from '../config.js';
import { CROSSINGS } from '../world/mapData.js';
import { mirrorUniforms } from '../core/mirror.js';
import { noiseGLSL } from './noise.glsl.js';

/**
 * `shallow`, `deep`, `foam`: its colours. `bridge`: { x, z, halfWidth, halfLength } with foam at its posts; `decks`: up to three that shade it.
 * What it reflects comes last, over the colours the hour has already dimmed: the sky by the angle, and the banks where there is a mirror (core/mirror.js).
 * `shore`: how wide the foam at the banks is, and `glow` how strong the light of the waves on the bed. `over`: GLSL that changes `color` and `alpha` before the light of the hour, for what floats on it; `covered` is how much of the mirror it hides.
 */
export function createWaterMaterial({ shallow = PALETTE.water, deep = PALETTE.waterDeep, foam = '#F4E7CF', bridge = { ...WORLD.bridge, z: WORLD.river.z }, decks = CROSSINGS, shore = 1, glow = 0.5, over = '' } = {}) {
  const color = (hex) => ({ value: new THREE.Color(hex) });
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    fog: true,
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      ...mirrorUniforms, // the same for all of them
      uTime: { value: 0 },
      uShallow: color(shallow),
      uDeep: color(deep),
      uFoam: color(foam),
      uSky: color(ATMOSPHERE.fog),
      uTop: color(ATMOSPHERE.skyTop),
      uSunColor: color(PALETTE.light),
      uSun: { value: new THREE.Vector3(...LIGHT.sunDirection).normalize() },
      uBridge: { value: new THREE.Vector4(bridge.x, bridge.z, bridge.halfWidth, bridge.halfLength) },
      uDim: { value: new THREE.Color(1, 1, 1) },
      uRain: { value: 0 },
      uRise: { value: 0 }, // for water that goes up and down: added to `aDepth`
      uWader: { value: new THREE.Vector4(0, 0, 0, 0) }, // x, z, depth around the legs, speed
      uDecks: { value: decks.map((c) => new THREE.Vector4(c.x, c.z, c.halfWidth, c.yaw)) },
    },
    vertexShader: /* glsl */ `
#include <common>
#include <fog_pars_vertex>
attribute float aDepth;
attribute vec2 aFlow; // velocity in x and z, up to 1
uniform float uTime, uRain, uRise;
varying float vDepth;
varying vec2 vFlow;
varying vec3 vWorld;
void main() {
  vDepth = aDepth + uRise;
  vFlow = aFlow;
  vec3 transformed = position;
  float swell = sin(position.x * 1.1 - uTime * 1.5 + position.z * 0.7) + sin(position.x * 1.3 + uTime * 1.9 - position.z * 1.6) * 0.5;
  swell += uRain * (sin(position.x * 3.1 + uTime * 3.3 + position.z * 2.3) + sin(position.z * 3.7 - uTime * 2.7)) * 0.6;
  transformed.y += swell * 0.022 * smoothstep(0.0, 0.5, vDepth);
  vWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
  #include <project_vertex>
  #include <fog_vertex>
}`,
    fragmentShader: /* glsl */ `
#include <common>
#include <fog_pars_fragment>
uniform float uTime;
uniform vec3 uShallow, uDeep, uFoam, uSky, uTop, uSunColor, uSun, uDim;
uniform float uRain;
uniform vec4 uBridge, uWader;
varying float vDepth;
varying vec2 vFlow;
varying vec3 vWorld;
uniform sampler2D tMirror;
uniform mat4 uMirrorMatrix;
uniform float uMirror;
${noiseGLSL}
uniform vec4 uDecks[3];
// Rings where drops fall: one per cell, each at its own moment.
float rings(vec2 p, float t) {
  vec2 id = floor(p);
  float seed = fract(sin(dot(id, vec2(12.99, 78.23))) * 43758.5);
  float life = fract(t + seed);
  vec2 c = id + 0.3 + 0.4 * vec2(fract(seed * 17.0 + floor(t + seed) * 0.37), fract(seed * 31.0 + floor(t + seed) * 0.61));
  float d = length(p - c);
  return smoothstep(0.05, 0.0, abs(d - life * 0.3)) * (1.0 - life);
}
// Light gathered by the waves on the bed: thin lines where two moving patterns cross.
float caustic(vec2 p) {
  float a = vnoise(p * 1.9 + vec2(uTime * 0.33, uTime * 0.21));
  float b = vnoise(p * 2.3 + vec2(17.0 - uTime * 0.27, uTime * 0.3));
  return pow(1.0 - min(1.0, abs(a - b) * 1.7), 9.0);
}
float ripple(vec2 p, vec2 dir) {
  // Smeared along the current, so the marks show where the water goes.
  return (vnoise(p * 1.5 - dir * 0.55) + vnoise(p * 1.5) + vnoise(p * 1.5 + dir * 0.55)) / 3.0 * 0.62 + vnoise(p * 3.1 + 11.0) * 0.38;
}
// Two copies of the pattern drift with the current and take turns, so it never stretches.
float phaseA, phaseB, turnA;
float surface(vec2 p, vec2 flow, vec2 dir) {
  return mix(ripple(p - flow * phaseB + 37.0, dir), ripple(p - flow * phaseA, dir), turnA);
}
void main() {
  if (vDepth < -0.12) discard;
  float speed = length(vFlow);
  vec2 dir = vFlow / max(speed, 0.001) * min(1.0, speed * 1.5);
  vec2 p = vWorld.xz + vec2(sin(uTime * 0.21), cos(uTime * 0.17)) * (1.0 - speed) * 0.5;
  vec2 flow = vFlow * 1.35;
  float t = uTime * 0.5;
  phaseA = (fract(t) - 0.5) * 2.0;
  phaseB = (fract(t + 0.5) - 0.5) * 2.0;
  turnA = 1.0 - abs(phaseA);
  float h = surface(p, flow, dir);
  float hx = surface(p + vec2(0.12, 0.0), flow, dir) - h;
  float hy = surface(p + vec2(0.0, 0.12), flow, dir) - h;
  vec3 view = cameraPosition - vWorld;
  float away = length(view);
  view /= away;
  // Far away the small waves are smaller than a pixel: they lie down, or the water would shimmer.
  float calm = smoothstep(9.0, 75.0, away);
  float rough = (1.5 + 1.6 * uRain) * (1.0 - 0.72 * calm);
  vec3 n = normalize(vec3(-hx * rough, 1.0, -hy * rough));

  float deep = smoothstep(0.08, 1.05, vDepth);
  vec3 color = mix(uShallow * 1.7, uDeep * 1.7, deep);
  color *= 1.0 + (0.4 * h - 0.2) * (1.0 - 0.6 * calm);
  // Long light streaks that show where the water goes.
  float streak = smoothstep(0.6, 0.72, h) * (1.0 - smoothstep(0.76, 0.9, h));
  color += uShallow * streak * 0.4 * (1.0 - 0.75 * calm);

  // Near the bank the bed shows through, with the light of the waves moving over it.
  vec2 bed = vWorld.xz - view.xz / max(view.y, 0.25) * max(vDepth, 0.0) * 0.5;
  float seen = smoothstep(0.0, 0.12, vDepth) * (1.0 - smoothstep(0.35, 0.95, vDepth));
  color += uSunColor * caustic(bed + n.xz * 0.35) * seen * ${glow.toFixed(2)} * smoothstep(0.02, 0.3, uSun.y) * (1.0 - uRain);

  // Foam along the banks and around the bridge posts.
  float churn = mix(vnoise((p - flow * phaseB) * 2.6), vnoise((p - flow * phaseA) * 2.6), turnA) * 0.6 + vnoise(p * 6.0 + uTime * 0.5) * 0.4;
  float pulse = 0.05 * sin(uTime * 1.3 + (vWorld.x + vWorld.z) * 0.5);
  float bank = 1.0 - smoothstep(0.03, 0.34 + pulse, vDepth * ${(1 / shore).toFixed(2)} + (churn - 0.5) * 0.34);
  vec2 post = abs(vWorld.xz - uBridge.xy) - vec2(uBridge.z - 0.12, 1.5);
  float ring = 1.0 - smoothstep(0.16, 0.5, length(post * vec2(0.65, 1.0)) + (churn - 0.5) * 0.34);
  // Whoever stands in it: foam at the legs and rings that go away from them.
  float legs = 0.0;
  if (uWader.z > 0.0) {
    float away = length(vWorld.xz - uWader.xy);
    float stir = smoothstep(0.0, 0.12, uWader.z) * smoothstep(2.6, 0.3, away);
    legs = (1.0 - smoothstep(0.24, 0.52, away + (churn - 0.5) * 0.3)) * stir;
    color += uFoam * smoothstep(0.55, 1.0, sin(away * 11.0 - uTime * (3.0 + uWader.w))) * stir * (0.12 + 0.05 * uWader.w);
  }
  float foam = clamp(max(max(bank, ring), legs), 0.0, 1.0);
  foam = smoothstep(0.35, 0.6, foam);
  color = mix(color, uFoam * (0.82 + 0.2 * churn), foam * 0.88);

  // Soft shade under the bridges.
  for (int i = 0; i < 3; i++) {
    vec2 q = vWorld.xz - uDecks[i].xy - vec2(0.5, 0.0);
    float across = abs(uDecks[i].w > 0.5 ? q.y : q.x);
    color *= 1.0 - 0.42 * smoothstep(uDecks[i].z + 0.7, uDecks[i].z - 0.5, across) * step(dot(q, q), 64.0);
  }

  if (uRain > 0.01) color += uFoam * 0.34 * uRain * (rings(vWorld.xz * 1.6, uTime * 1.1) + rings(vWorld.xz * 2.3 + 7.3, uTime * 1.4));
  // The lower one looks, the more of the sky there is in it: pale near the horizon, deep above.
  float fresnel = 0.04 + 0.96 * pow(clamp(1.0 - dot(n, view), 0.0, 1.0), 4.0);
  float alpha = max(mix(0.42, 0.95, smoothstep(0.02, 0.75, vDepth)), fresnel);
  alpha = max(alpha, foam * 0.92) * smoothstep(-0.12, 0.02, vDepth);
  float covered = foam * 0.85;
  ${over}
  color *= uDim;
  vec3 bounce = reflect(-view, normalize(mix(vec3(0.0, 1.0, 0.0), n, 0.6)));
  float up = max(bounce.y, 0.0);
  // Without a mirror, what is low in it is the dark of the banks.
  vec3 sky = mix(mix(uDeep * 1.9 * uDim, uSky, 0.4 + 0.6 * uMirror), mix(uSky, uTop, smoothstep(0.1, 0.62, up)), smoothstep(0.02, 0.24, up));
  float toSun = max(dot(bounce, uSun), 0.0);
  sky += uSunColor * (pow(toSun, 24.0) * 0.35 + pow(toSun, 5.0) * 0.12);
  if (uMirror > 0.0) {
    // Longer up and down than across, as a brush would drag it.
    vec4 q = uMirrorMatrix * vec4(vWorld, 1.0);
    vec2 spot = q.xy / q.w + n.xz * vec2(0.32, 0.5) * (0.35 + 0.65 * calm) / (1.0 + away * 0.03);
    float soft = 0.7 + 1.1 * uRain;
    float drag = 0.012 + 0.012 * calm;
    vec3 banks = textureLod(tMirror, spot, soft).rgb * 0.4 + textureLod(tMirror, spot + vec2(0.0, drag), soft + 0.6).rgb * 0.3 + textureLod(tMirror, spot - vec2(0.0, drag), soft + 0.6).rgb * 0.3;
    sky = mix(sky, min(banks, vec3(1.6)), uMirror);
  }
  color = mix(color, sky, clamp(fresnel * (0.74 + 0.22 * uMirror), 0.0, 1.0) * (1.0 - covered));
  vec3 halfway = normalize(uSun + view);
  float glint = pow(max(dot(n, halfway), 0.0), 130.0);
  color += uSunColor * smoothstep(0.25, 0.75, glint) * 1.1 * (1.0 - 0.6 * calm) * (1.0 - covered);
  gl_FragColor = vec4(color, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`,
  });
}

/** Falling water: white threads that run down a strip with uv.y in metres. */
export function createFallMaterial() {
  const color = (hex) => ({ value: new THREE.Color(hex) });
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    fog: true,
    side: THREE.DoubleSide,
    uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), uTime: { value: 0 }, uDim: { value: new THREE.Color(1, 1, 1) }, uWater: color(PALETTE.water), uFoam: color('#F4E7CF') },
    vertexShader: /* glsl */ `
#include <common>
#include <fog_pars_vertex>
varying vec2 vUv;
void main() {
  vUv = uv;
  vec3 transformed = position;
  #include <project_vertex>
  #include <fog_vertex>
}`,
    fragmentShader: /* glsl */ `
#include <common>
#include <fog_pars_fragment>
uniform float uTime;
uniform vec3 uWater, uFoam, uDim;
varying vec2 vUv; // x: 0..1 across, y: metres down
${noiseGLSL}
void main() {
  float threads = vnoise(vec2(vUv.x * 15.0, vUv.y * 0.5 - uTime * 2.6)) * 0.6 + vnoise(vec2(vUv.x * 34.0 + 5.0, vUv.y * 0.9 - uTime * 3.6)) * 0.4;
  float white = smoothstep(0.36, 0.7, threads);
  float side = smoothstep(0.0, 0.2, min(vUv.x, 1.0 - vUv.x) + (threads - 0.5) * 0.16);
  vec3 color = mix(uWater * 1.9, uFoam * 1.02, white * 0.8);
  gl_FragColor = vec4(color * uDim, side * mix(0.72, 0.96, white));
  if (gl_FragColor.a < 0.01) discard;
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`,
  });
}
