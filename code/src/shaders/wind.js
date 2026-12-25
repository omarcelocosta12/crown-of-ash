// Wind for instanced plants.
import * as THREE from 'three';
import { ATMOSPHERE } from '../config.js';
import { addLeafCards } from './leafCards.js';
import { SOFT, addCrossfade, addSeeThrough } from './seeThrough.js';
import { addSurface } from './stylized.js';

export const windUniforms = {
  uTime: { value: 0 },
  uWind: { value: ATMOSPHERE.wind },
  uPlayer: { value: new THREE.Vector3() }, // world space, feet
  uGrassFar: { value: 46 }, // metres to the last blade, from the graphics preset
};

const vertexHead = /* glsl */ `#include <common>
attribute float aSway;
uniform float uTime;
uniform float uWind;
uniform vec3 uPlayer;
uniform float uGrassFar;`;

const vertexBody = (grass) => /* glsl */ `#include <begin_vertex>
#ifdef USE_INSTANCING
{
  vec3 origin = instanceMatrix[3].xyz;
  mat3 turn = mat3(instanceMatrix);
  float scale2 = dot(turn[0], turn[0]);
  float phase = dot(origin.xz, vec2(0.16, 0.11));
  float gust = sin(uTime * 0.8 - phase) * 0.6 + sin(uTime * 1.9 - phase * 2.7) * 0.4;
  vec3 push = vec3(0.86, 0.0, 0.5) * (0.35 + gust) * uWind * ${grass ? '0.16' : '0.13'};
  push.y = sin(uTime * 4.2 + position.x * 2.6 + position.z * 3.1 + phase * 6.0) * ${grass ? '0.0' : '0.022'};
  ${grass ? `
  vec2 away = origin.xz - uPlayer.xz;
  float near = length(away);
  float level = 1.0 - smoothstep(0.5, 1.2, abs(origin.y - uPlayer.y));
  push.xz += away / max(near, 0.05) * (1.0 - smoothstep(0.25, 0.95, near)) * 0.3 * level;
  push.y -= (1.0 - smoothstep(0.1, 0.75, near)) * 0.16 * level;
  // Shrink with distance, so that far grass does not shimmer.
  transformed *= 1.0 - smoothstep(uGrassFar - 12.0, uGrassFar, distance(origin.xz, cameraPosition.xz));` : ''}
  transformed += (push * turn) / scale2 * aSway;
}
#endif`;

// Cut leaves have soft edges: their alpha chooses how many samples of a pixel they fill (`SOFT`).
export function createPlantMaterial({ grass = false, seeThrough = false, cards = false, ...params } = {}) {
  const material = new THREE.MeshLambertMaterial({ vertexColors: true, ...((cards || seeThrough) && SOFT), ...params });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, windUniforms);
    shader.vertexShader = shader.vertexShader.replace('#include <common>', vertexHead).replace('#include <begin_vertex>', vertexBody(grass));
    // Leaves and blades have hand-made normals: light both sides the same way.
    shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(vNormal);');
    if (!grass) addSurface(shader);
    if (cards) {
      addLeafCards(shader);
      addCrossfade(shader);
    }
    if (seeThrough) addSeeThrough(shader);
  };
  material.customProgramCacheKey = () => `plant-${grass}-${seeThrough}-${cards}`;
  return material;
}

/** Leaves seen from afar: only the side that faces out is drawn, which is half the work. Crowns look the same; the boughs of a pine need both sides until they are far. */
export const createFarLeafMaterial = () => createPlantMaterial({ cards: true });

/** Shadow pass with the same movement. */
export function createPlantDepthMaterial() {
  const material = new THREE.MeshDepthMaterial();
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, windUniforms);
    shader.vertexShader = shader.vertexShader.replace('#include <common>', vertexHead).replace('#include <begin_vertex>', vertexBody(false));
    addLeafCards(shader, { shadow: true });
  };
  material.customProgramCacheKey = () => 'plant-depth';
  return material;
}
