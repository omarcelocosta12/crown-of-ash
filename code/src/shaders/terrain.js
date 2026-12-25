import * as THREE from 'three';
import { PALETTE, LIGHT, SHADING } from '../config.js';
import { surfaceTexture } from '../core/proceduralTextures.js';
import { SURFACE, SURFACES } from '../core/surfaces.js';
import { noiseGLSL } from './noise.glsl.js';
import { surfaceUniforms } from './stylized.js';

const tile = (id) => `${(1 / SURFACES[SURFACE[id]].size).toFixed(4)}`;
const layer = (id) => `${SURFACE[id]}.0`;

/** How many metres the shadow map reaches, where it is centred, and how far the sun carries a shadow for each metre of height (world/light.js). */
export const farShade = { uShadeReach: { value: LIGHT.shadowRange }, uShadeFrom: { value: new THREE.Vector2() }, uSunSlope: { value: new THREE.Vector2() } };

/**
 * Lambert material that paints grass, dirt, leaf litter, wet banks and rock from a mask. Where two
 * of them meet, the one whose texture stands higher comes through first.
 *
 * `contact`: red, what touches the ground; green, crowns and roofs, which give the shadows too far away for the shadow map.
 *
 * `look`, for another land: `key` (one for each look), `colors` (any of the ones below), `turf` and `soil` (surfaces), `pebbles` (0 to 1) and
 * `over`: GLSL that may change `ground` and `surfaceGloss` at the end, with `grain`, `mask`, `region` and `vGround` at hand.
 */
export function createTerrainMaterial(mask, regions, contact, extent, { key = 'valley', colors = {}, turf = 'meadow', soil = 'dirt', pebbles = 0.8, over = '' } = {}) {
  const material = new THREE.MeshLambertMaterial();
  const color = (hex) => ({ value: new THREE.Color(hex) });
  material.customProgramCacheKey = () => `terrain-${key}`;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, farShade, {
      uMask: { value: mask },
      uRegions: { value: regions },
      uContact: { value: contact },
      uSurfaces: { value: surfaceTexture() },
      uRelief: surfaceUniforms.uRelief,
      uCarve: surfaceUniforms.uCarve,
      uWet: surfaceUniforms.uWet,
      uExtent: { value: extent },
      uRed: color('#A8603F'),
      uMoss: color(PALETTE.moss),
      uDeep: color(PALETTE.foliageDeep),
      uGrass: color(PALETTE.grass),
      uGrassDeep: color(PALETTE.foliage),
      uGrassDry: color(PALETTE.grassDry),
      uEarth: color(PALETTE.earth),
      uEarthDark: color(PALETTE.earthDark),
      uShadow: color(PALETTE.shadow),
      uStone: color(PALETTE.stone),
    });
    for (const name in colors) shader.uniforms[name].value.set(colors[name]);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vGround;\nvarying vec3 vNormalWorld;\nvarying float vUp;\nvarying vec2 vSpot;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGround = position;\nvNormalWorld = normal;\nvUp = normal.y;\nvSpot = (modelMatrix * vec4(position, 1.0)).xz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vGround;
varying vec3 vNormalWorld;
varying float vUp;
varying vec2 vSpot;
uniform vec2 uShadeFrom, uSunSlope;
uniform float uShadeReach;
uniform sampler2D uMask, uRegions, uContact;
precision highp sampler2DArray;
uniform sampler2DArray uSurfaces;
uniform float uExtent, uRelief, uCarve, uWet;
float groundHeight; // of the relief, for the normal below
vec2 groundTilt = vec2(0.0); // the same, worked out over the ground itself where it is carved
uniform vec3 uGrass, uGrassDeep, uGrassDry, uEarth, uEarthDark, uShadow, uStone, uRed, uMoss, uDeep;
${noiseGLSL}
/** A tile at two sizes, so that the repetition does not show from afar. */
vec4 cover(vec2 p, float scale, float layer) {
  vec4 near = texture(uSurfaces, vec3(p * scale, layer));
  vec4 far = texture(uSurfaces, vec3((p.yx + 3.7) * scale * 0.29, layer));
  return vec4(near.rgb * far.rgb * 4.0, near.a * 0.7 + far.a * 0.3);
}`)
      .replace('#include <color_fragment>', `
{
  vec2 p = vGround.xz;
  vec4 mask = texture2D(uMask, p / (2.0 * uExtent) + 0.5);
  vec4 region = texture2D(uRegions, p / (2.0 * uExtent) + 0.5);
  float broad = vnoise(p * 0.16);
  float mid = vnoise(p * 0.9 + 7.0);
  float fine = vnoise(p * 4.3);
  float grain = mid * 0.55 + fine * 0.45;
  vec4 blades = cover(p, ${tile(turf)}, ${layer(turf)});
  vec4 soil = cover(p, ${tile(soil)}, ${layer(soil)});
  // Steep ground is unrolled from the side: seen from above its texture would stretch.
  vec2 wall = vec2(abs(vNormalWorld.x) > abs(vNormalWorld.z) ? p.y : p.x, vGround.y);
  vec4 cliff = cover(vUp > 0.86 ? p : wall, ${tile('rock')} * 0.45, ${layer('rock')});
  vec3 grass = mix(uGrassDeep, uGrass, smoothstep(0.2, 0.75, broad * 0.7 + grain * 0.3));
  grass = mix(grass, uGrassDry, smoothstep(0.52, 0.9, broad * 0.45 + mid * 0.55) * 0.75);
  // Each region leans to its own tone: deep in the forest, dry on the slope, mossy in the ruins, golden in the valley.
  grass = mix(grass, uDeep * (0.75 + 0.5 * grain), region.r * 0.62);
  grass = mix(grass, uGrassDry * (0.8 + 0.3 * grain), region.g * 0.6);
  grass = mix(grass, uMoss * (0.85 + 0.35 * grain), region.b * 0.4);
  grass = mix(grass, uGrassDry * vec3(1.02, 1.06, 0.85), region.a * smoothstep(0.35, 0.8, broad) * 0.55);
  grass *= (0.93 + 0.14 * fine) * mix(vec3(1.0), blades.rgb, 0.8);
  vec3 litter = mix(uEarthDark, uGrassDry, 0.25 + 0.5 * grain);
  vec3 earth = mix(uEarthDark, uEarth, 0.15 + 0.85 * smoothstep(0.2, 0.8, grain));
  earth = mix(earth, vec3(dot(earth, vec3(0.333))), 0.22) * (0.93 + 0.14 * vnoise(p * 5.0));
  earth = mix(earth, uRed * (0.7 + 0.5 * grain), region.g * 0.55);
  // Flat stones trodden into the earth: a few, broad, one to a cell of the grid at most.
  vec2 cell = floor(p * 1.15);
  float pick = hash21(cell);
  vec2 middle = vec2(0.32) + 0.36 * vec2(hash21(cell + 3.1), hash21(cell + 7.7));
  vec2 off = (fract(p * 1.15) - middle) * vec2(1.0, 1.0 + 0.5 * fract(pick * 5.0));
  off += 0.09 * (vec2(vnoise(p * 6.0), vnoise(p * 6.0 + 31.0)) - 0.5); // no two of the same outline, and none a coin
  float pebble = 1.0 - smoothstep(0.7, 1.0, length(off) / (0.12 + 0.17 * fract(pick * 7.0)));
  pebble *= step(0.6, pick) * smoothstep(0.42, 0.62, vnoise(p * 0.23 + 11.0)); // here and there, with bare earth between
  earth = mix(earth, mix(earth, uStone, 0.62) * (0.8 + 0.3 * fract(pick * 13.0)) * (1.0 - 0.9 * off.y), pebble * ${pebbles.toFixed(2)});
  earth *= mix(vec3(1.0), soil.rgb, 0.75);
  litter *= soil.rgb;
  vec3 ground = mix(grass, litter, smoothstep(0.35, 0.75, mask.g + (grain - 0.5) * 0.6) * 0.8);
  float dirt = smoothstep(0.42, 0.58, mask.r + (grain - 0.5) * 0.4 + (soil.a - blades.a) * 0.55);
  ground = mix(ground, earth, dirt);
  ground = mix(ground, mix(uEarthDark, uGrassDeep, 0.25 + 0.45 * mid) * 0.8, smoothstep(0.45, 0.8, mask.a));
  ground = mix(ground, mix(uEarthDark, uShadow, 0.35) * (0.8 + 0.4 * grain), smoothstep(0.3, 0.8, mask.b + (grain - 0.5) * 0.4));
  // Bare rock where it is steep, in layers.
  float steep = 1.0 - smoothstep(0.6, 0.78, vUp + (grain - 0.5) * 0.16);
  float strata = vnoise(vec2(vGround.y * 1.5 + mid * 0.8, broad * 6.0));
  vec3 rockColor = mix(uStone * 0.62, uStone * 0.95, strata) * (0.82 + 0.32 * fine);
  rockColor = mix(rockColor, uRed * (0.7 + 0.55 * strata), region.g * 0.45);
  rockColor = mix(rockColor, uMoss * 0.9, smoothstep(0.55, 0.8, mid) * (region.r + region.b) * 0.6);
  rockColor *= mix(vec3(1.0), cliff.rgb, 0.9);
  float bare = clamp(steep + (cliff.a - blades.a) * steep * (1.0 - steep) * 3.0, 0.0, 1.0) * (1.0 - smoothstep(0.4, 0.8, mask.b) * 0.6);
  ground = mix(ground, rockColor, bare);
  groundHeight = mix(mix(blades.a, soil.a, dirt), cliff.a * 1.8, bare);
  surfaceGloss = uWet * (0.15 + 0.5 * dirt) + 0.35 * smoothstep(0.3, 0.8, mask.b);
  ${over}
  diffuseColor.rgb = ground;
  float hollow = 0.0;
  float carvedSun = 1.0;
  float carving = uCarve * (1.0 - smoothstep(${(SHADING.carve.until * 0.45).toFixed(1)}, ${SHADING.carve.until.toFixed(1)}, length(vViewPosition)));
  vec2 alongX = dFdx(p);
  vec2 alongY = dFdy(p);
  if (carving > 0.0 && bare < 0.5) {
    // The surface that shows here, read a little to each side: its slope, and what stands between it and a low sun.
    bool onDirt = dirt > 0.5;
    float size = onDirt ? ${tile(soil)} : ${tile(turf)};
    float sheet = onDirt ? ${layer(soil)} : ${layer(turf)};
    float sure = carving * smoothstep(0.0, 0.3, abs(dirt - 0.5)) * (1.0 - 2.0 * bare);
    vec2 gx = alongX * size;
    vec2 gy = alongY * size;
    float own = textureGrad(uSurfaces, vec3(p * size, sheet), gx, gy).a;
    float east = textureGrad(uSurfaces, vec3((p + vec2(0.022, 0.0)) * size, sheet), gx, gy).a;
    float south = textureGrad(uSurfaces, vec3((p + vec2(0.0, 0.022)) * size, sheet), gx, gy).a;
    groundTilt = (vec2(east, south) - own) * (${SHADING.carve.tilt.toFixed(3)} / 0.022) * sure;
    float higher = 0.0;
    for (int i = 1; i <= 3; i++) {
      float rise = float(i) * 0.17;
      higher = max(higher, textureGrad(uSurfaces, vec3((p + uSunSlope * rise * ${SHADING.carve.depth.toFixed(3)}) * size, sheet), gx, gy).a - own - rise);
    }
    carvedSun = 1.0 - sure * 0.8 * smoothstep(0.0, 0.14, higher);
    hollow = sure * max(0.0, 0.5 - own) * ${(SHADING.carve.hollow * 0.7).toFixed(2)};
  }
  vec2 spot = p / (2.0 * uExtent) + 0.5;
  surfaceHidden = clamp(texture2D(uContact, spot).r * 0.85 + hollow, 0.0, 1.0);
  float beyond = smoothstep(uShadeReach - 4.0, uShadeReach, distance(vSpot, uShadeFrom));
  // The same crown at three heights makes a long shadow when the sun is low.
  vec2 way = uSunSlope / (2.0 * uExtent);
  float crownLow = textureLod(uContact, spot + way * 2.2, 0.0).g;
  float crownMid = textureLod(uContact, spot + way * 4.4, 0.0).g;
  float crownTop = textureLod(uContact, spot + way * 6.6, 0.0).g;
  surfaceSun = 1.0 - beyond * max(crownLow, max(crownMid, crownTop * 0.8)) * 0.92;
  surfaceSun *= carvedSun;
}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
if (dot(groundTilt, groundTilt) > 0.0) normal = normalize(normal - mat3(viewMatrix) * vec3(groundTilt.x, 0.0, groundTilt.y));
else if (uRelief > 0.0) {
  vec3 px = dFdx(-vViewPosition);
  vec3 py = dFdy(-vViewPosition);
  vec2 slope = vec2(dFdx(groundHeight), dFdy(groundHeight)) * uRelief * 1.6 * (1.0 - smoothstep(18.0, 46.0, length(vViewPosition)));
  vec3 r1 = cross(py, normal);
  vec3 r2 = cross(normal, px);
  float area = dot(px, r1);
  normal = normalize(abs(area) * normal - sign(area) * (slope.x * r1 + slope.y * r2));
}`);
  };
  return material;
}
