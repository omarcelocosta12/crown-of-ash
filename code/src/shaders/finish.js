// The last pass: from the picture as it was drawn to the pixels of the screen. The scene may be drawn with fewer of
// them, and what the browser does with that is a blur; here edges are followed (Catmull-Rom) and small detail comes
// back, only where there is room for it (after the contrast adaptive sharpening of AMD), so nothing gets a bright outline.
import * as THREE from 'three';
import { FINISH } from '../config.js';

/** Added to the level of detail of the pictures people and creatures wear: the scene has fewer pixels than the screen, and what is lost there does not come back. */
export const CRISP = FINISH.bias.toFixed(2);
export const crispMap = (shader) => { shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', THREE.ShaderChunk.map_fragment.replace('texture2D( map, vMapUv )', `texture2D( map, vMapUv, ${CRISP} )`)); };

export function createFinish() {
  return new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    uniforms: { tDiffuse: { value: null }, uSize: { value: new THREE.Vector2(1, 1) }, uCrisp: { value: FINISH.crisp } },
    vertexShader: /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`,
    fragmentShader: /* glsl */ `
uniform sampler2D tDiffuse;
uniform vec2 uSize; // of the picture as it was drawn
uniform float uCrisp;
varying vec2 vUv;
vec3 at(vec2 p) { return texture2D(tDiffuse, p / uSize).rgb; }
void main() {
  vec2 p = vUv * uSize;
  vec2 mid = floor(p - 0.5) + 0.5;
  vec2 f = p - mid;
  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
  vec2 w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f));
  vec2 w3 = f * f * (-0.5 + 0.5 * f);
  vec2 w12 = w1 + w2;
  vec2 m = mid + w2 / w12;
  vec3 core = at(m);
  vec3 up = at(vec2(m.x, mid.y - 1.0)), down = at(vec2(m.x, mid.y + 2.0));
  vec3 left = at(vec2(mid.x - 1.0, m.y)), right = at(vec2(mid.x + 2.0, m.y));
  float a = w12.x * w12.y, b = w12.x * w0.y, c = w12.x * w3.y, d = w0.x * w12.y, e = w3.x * w12.y;
  vec3 colour = (core * a + up * b + down * c + left * d + right * e) / (a + b + c + d + e);
  vec3 n = at(p + vec2(0.0, -1.0)), s = at(p + vec2(0.0, 1.0)), w = at(p + vec2(-1.0, 0.0)), t = at(p + vec2(1.0, 0.0));
  vec3 low = min(core, min(min(n, s), min(w, t))), high = max(core, max(max(n, s), max(w, t)));
  vec3 room = sqrt(clamp(min(low, 1.0 - high) / max(high, 1e-3), 0.0, 1.0));
  float k = -dot(room, vec3(0.25, 0.5, 0.25)) * uCrisp;
  colour = (colour + (n + s + w + t) * k) / (1.0 + 4.0 * k);
  gl_FragColor = vec4(clamp(colour, low, high), 1.0);
}`,
  });
}
