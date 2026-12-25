// Whatever stands between the camera and the player, or right in front of the lens, gives way. Things that stay put
// (trees, columns, boulders) and big creatures open around the player; people go as a whole, because half a skirt
// left over the hero looks like a fault of the hero. Walls push the camera in instead.
// Nothing is thinned out with dots: how much is left chooses how many of the four samples of each pixel are drawn.
import * as THREE from 'three';
import { addSurface } from './stylized.js';

/** Chest of the player, in view space. */
export const playerView = { value: new THREE.Vector3(0, 0, -5) };

/** For a material that may be partly there. The alpha says how much and never reaches the canvas, or the page would be seen through it. */
export const SOFT = { alphaToCoverage: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.ZeroFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor };

/** Takes part of a thing away: `share`, in GLSL, is what is left of it (0 to 1). The grain, a fraction of one sample, only hides the steps between them. */
export const thinned = (share) => /* glsl */ `
{
  float left = ${share};
  if (left < 1.0) {
    float grain = fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715)))) - 0.5;
    left += grain * 0.25 * smoothstep(0.0, 0.2, left);
    if (left < 0.06) discard;
    presence = min(presence, clamp(left, 0.0, 1.0));
  }
}`;

/** Makes room for `thinned` in a shader. Its material needs `SOFT`. */
export function addPresence(shader) {
  if (shader.fragmentShader.includes('float presence')) return;
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <clipping_planes_fragment>', 'float presence = 1.0;\n#include <clipping_planes_fragment>')
    .replace('#include <opaque_fragment>', '#include <opaque_fragment>\ngl_FragColor.a = min(gl_FragColor.a, presence);');
}

/** `body`: metres from the origin of the mesh to the top of somebody who goes as a whole. */
export function addSeeThrough(shader, body = 0) {
  shader.uniforms.uPlayerView = playerView;
  addPresence(shader);
  if (body) {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uPlayerView;\nvarying float vHere;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
{
  // The line from the camera to the player and the upright of the body, seen from above.
  vec3 up = viewMatrix[1].xyz;
  vec3 at = (modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  vec3 flatAt = at - up * dot(at, up);
  vec3 way = uPlayerView - up * dot(uPlayerView, up);
  float s = clamp(dot(flatAt, way) / max(dot(way, way), 1e-6), 0.0, 1.0);
  float aside = smoothstep(0.42, 0.72, length(flatAt - way * s));
  float under = smoothstep(0.1, 0.5, dot(uPlayerView, up) * s - dot(at, up) - ${body.toFixed(2)}); // the line passes over the head
  float behind = smoothstep(0.86, 0.94, s);
  vHere = max(behind, min(max(aside, under), smoothstep(0.7, 1.4, length(flatAt))));
}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vHere;')
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>${thinned('vHere')}`);
    return;
  }
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nuniform vec3 uPlayerView;')
    .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
{
  vec3 p = -vViewPosition;
  float s = clamp(dot(p, uPlayerView) / dot(uPlayerView, uPlayerView), 0.0, 1.0);
  if (s < 0.9) ${thinned('min(smoothstep(0.45, 1.05, length(p - uPlayerView * s)), smoothstep(1.3, 2.7, length(p)))')}
}`);
}

/** Copies of a field (world/instances.js) that give way to their next level: `aFade` above 0, this one is going; below 0, it is arriving; 0, it is whole. */
export function addCrossfade(shader) {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nattribute float aFade;\nvarying float vFade;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFade = aFade;');
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying float vFade;')
    .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
if (vFade != 0.0) {
  float grain = fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715))));
  if (vFade > 0.0 ? grain < vFade : grain >= -vFade) discard;
}`);
}

export function createStoneMaterial(extra) {
  const material = new THREE.MeshLambertMaterial({ vertexColors: true, ...SOFT, ...extra });
  material.onBeforeCompile = (shader) => {
    addSurface(shader);
    addSeeThrough(shader);
    addCrossfade(shader);
  };
  material.customProgramCacheKey = () => 'stone';
  return material;
}
