// The painted look shared by everything that is lit: a soft step from light to shade, cold shadows
// and warm light, plus the surface of each piece (core/surfaces.js) and the light its neighbours hide.
import * as THREE from 'three';
import { surfaceTexture } from '../core/proceduralTextures.js';
import { SURFACE, SURFACES } from '../core/surfaces.js';
import { ASPECT, SHADING } from '../config.js';

const COUNT = SURFACES.length;
export const surfaceUniforms = {
  uSurfaces: { value: null },
  uLayers: { value: SURFACES.map((s) => new THREE.Vector3(s.strength, s.bump, s.gloss)) },
  uRelief: { value: SHADING.relief }, // 0 on the lowest preset
  uCarve: { value: 0 }, // High and Ultra: the hollows of stone, wood and ground hold some shade
  uWet: { value: 0 },
  uWear: { value: new THREE.Vector2(ASPECT.wear, ASPECT.rust) }, // 0 on the lowest preset
};

/** Changes the lights of every Lambert material. Called once, before the first one is used. */
export function paintTheLight() {
  THREE.ShaderChunk.lights_lambert_pars_fragment = /* glsl */ `
varying vec3 vViewPosition;
float surfaceHidden = 0.0; // light hidden by what is around, 0 to 1
float surfaceGloss = 0.0;
float surfaceMetal = 0.0; // 1 for bare metal, which throws the light back hard
float surfaceSun = 1.0; // of the sun that gets here, where the shadow map does not reach
float surfaceThin = 0.0; // 1 for leaves: the sun shows through them

struct LambertMaterial {
  vec3 diffuseColor;
  float specularStrength;
};

void RE_Direct_Lambert(const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in LambertMaterial material, inout ReflectedLight reflectedLight) {
  float facing = dot(geometryNormal, directLight.direction);
  // Half Lambert with a gentle step: round shapes keep a clear lit side.
  float ramp = smoothstep(${SHADING.ramp[0].toFixed(3)}, ${SHADING.ramp[1].toFixed(3)}, facing * 0.5 + 0.5);
  vec3 irradiance = ramp * directLight.color * (1.0 - 0.45 * surfaceHidden) * surfaceSun;
  // A warm band where light turns into shade, as if it went a little under the skin.
  float band = ramp * (1.0 - ramp) * 4.0;
  irradiance *= mix(vec3(1.0), vec3(1.1, 0.97, 0.9), band * ${SHADING.band.toFixed(3)});
  reflectedLight.directDiffuse += irradiance * BRDF_Lambert(material.diffuseColor);
  if (surfaceThin > 0.0) {
    float through = pow(saturate(dot(geometryViewDir, -directLight.direction)), 3.0) * (1.0 - 0.6 * ramp);
    reflectedLight.directDiffuse += directLight.color * vec3(1.0, 0.95, 0.5) * through * surfaceThin * 0.55 * BRDF_Lambert(material.diffuseColor);
  }
  if (surfaceGloss > 0.0) {
    vec3 halfway = normalize(directLight.direction + geometryViewDir);
    float shine = pow(saturate(dot(geometryNormal, halfway)), 14.0 + 60.0 * surfaceGloss);
    reflectedLight.directDiffuse += directLight.color * ramp * shine * surfaceGloss * (0.12 + 0.5 * surfaceMetal) * (0.35 + material.diffuseColor);
  }
}

void RE_IndirectDiffuse_Lambert(const in vec3 irradiance, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in LambertMaterial material, inout ReflectedLight reflectedLight) {
  // The hidden corners do not go grey: they go violet.
  vec3 dim = mix(vec3(1.0), vec3(${SHADING.hidden.map((v) => v.toFixed(3)).join(', ')}), surfaceHidden);
  reflectedLight.indirectDiffuse += irradiance * dim * BRDF_Lambert(material.diffuseColor);
}

#define RE_Direct RE_Direct_Lambert
#define RE_IndirectDiffuse RE_IndirectDiffuse_Lambert
`;
  const { lambert } = THREE.ShaderLib;
  const sum = /vec3 outgoingLight = [^;]+;/;
  if (!sum.test(lambert.fragmentShader)) throw new Error('The Lambert shader of Three.js has changed');
  lambert.fragmentShader = lambert.fragmentShader.replace(sum, (line) => `${line}
{
  const vec3 WEIGHTS = vec3(0.3, 0.59, 0.11);
  float lit = dot(reflectedLight.directDiffuse, WEIGHTS);
  lit /= lit + dot(reflectedLight.indirectDiffuse, WEIGHTS) + 1e-4;
  outgoingLight *= mix(vec3(${SHADING.shade.map((v) => v.toFixed(3)).join(', ')}), vec3(${SHADING.light.map((v) => v.toFixed(3)).join(', ')}), smoothstep(0.1, 0.75, lit));
}`);
}

/**
 * The light of a painted figure, just before the end of a Lambert shader: light and shade are in its paint already, so the sun of the
 * game only leans on them. White steel does not burn and the side in shade keeps its colours. `but`: what has a light of its own (0 to 1).
 */
/** Keeps the strongest of the three colours of `v` under what the screen can show, with the other two in proportion: a low sun turns no skin white nor any cloth pink. */
export const unburnt = (v) => /* glsl */ `{ float most = max(${v}.r, max(${v}.g, ${v}.b)); if (most > ${SHADING.figure.calm.toFixed(3)}) ${v} *= (${SHADING.figure.calm.toFixed(3)} + ${(SHADING.figure.top - SHADING.figure.calm).toFixed(3)} * (1.0 - exp((${SHADING.figure.calm.toFixed(3)} - most) / ${(SHADING.figure.top - SHADING.figure.calm).toFixed(3)}))) / most; }`;
export const figureLight = (but = '0.0') => /* glsl */ `
{
  const vec3 W = vec3(0.2126, 0.7152, 0.0722);
  vec3 own = max(diffuseColor.rgb, vec3(0.004));
  vec3 light = (outgoingLight - totalEmissiveRadiance) / own;
  float had = max(dot(light, W), 0.0001);
  float now = ${SHADING.figure.full.toFixed(3)} * (1.0 - exp(-had * ${SHADING.figure.gain.toFixed(3)})) + ${SHADING.figure.lift.toFixed(3)} * smoothstep(0.0, 0.3, had);
  vec3 seen = own * light * (now / had);
  seen = max(mix(vec3(dot(seen, W)), seen, ${SHADING.figure.colour.toFixed(3)}), vec3(0.0));
  ${unburnt('seen')}
  outgoingLight = mix(seen + totalEmissiveRadiance, outgoingLight, ${but});
}`;

/** Adds the surface to a Lambert material whose geometry comes from the Builder. */
export function addSurface(shader) {
  surfaceUniforms.uSurfaces.value = surfaceTexture();
  Object.assign(shader.uniforms, surfaceUniforms);
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>
attribute vec4 aSurface;
varying vec2 vSurfaceUv;
varying float vHidden;
flat varying float vLayer;
flat varying vec3 vLook;
uniform vec3 uLayers[${COUNT}];`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>
vSurfaceUv = uv;
#ifdef USE_INSTANCING
  // Each copy starts at another place of the texture.
  vSurfaceUv = uv * length(instanceMatrix[0].xyz) + fract(instanceMatrix[3].xz * vec2(0.37, 0.73));
#endif
vLayer = aSurface.x;
vHidden = aSurface.y / 255.0;
vLook = uLayers[int(aSurface.x)];`);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>
uniform sampler2DArray uSurfaces;
uniform float uRelief, uCarve, uWet;
uniform vec2 uWear;
varying vec2 vSurfaceUv;
varying float vHidden;
flat varying float vLayer;
flat varying vec3 vLook;
float surfaceHeight = 0.5;
float wearHash(vec2 p) { p = fract(p * vec2(123.34, 345.45)); p += dot(p, p + 34.345); return fract(p.x * p.y); }
float wearNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(wearHash(i), wearHash(i + vec2(1.0, 0.0)), f.x), mix(wearHash(i + vec2(0.0, 1.0)), wearHash(i + vec2(1.0, 1.0)), f.x), f.y);
}`)
    .replace('#include <color_fragment>', `#include <color_fragment>
{
  vec4 surface = texture(uSurfaces, vec3(vSurfaceUv, vLayer));
  surfaceHeight = surface.a;
  diffuseColor.rgb *= mix(vec3(1.0), surface.rgb * 2.0, vLook.x);
  surfaceHidden = vHidden;
  if (uCarve > 0.0) surfaceHidden = clamp(vHidden + uCarve * (0.42 - surfaceHeight) * min(vLook.y, 1.2) * ${SHADING.carve.hollow.toFixed(2)} * (1.0 - smoothstep(18.0, 40.0, length(vViewPosition))), 0.0, 1.0);
  // How rough each point is: what stands out was polished by use, what lies low keeps the dust.
  float polish = smoothstep(0.3, 0.72, surfaceHeight);
  surfaceGloss = vLook.z * mix(1.0, 0.12 + 1.75 * polish, uWear.x);
  surfaceMetal = uWear.x * (abs(vLayer - ${SURFACE.metal}.0) < 0.5 || abs(vLayer - ${SURFACE.plate}.0) < 0.5 ? 1.0 : 0.0);
  if (uWear.y > 0.0 && abs(vLayer - ${SURFACE.metal}.0) < 0.5) {
    // Bare iron: rust begins in the hollows, in broad patches, and has no shine at all.
    float eaten = uWear.y * smoothstep(0.6, 0.72, wearNoise(vSurfaceUv * 5.3 + 5.0) * 0.6 + wearNoise(vSurfaceUv * 17.0) * 0.28 + (1.0 - polish) * 0.16);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.17, 0.062, 0.026) * (0.65 + 0.9 * surfaceHeight), eaten * 0.8);
    surfaceGloss *= 1.0 - eaten;
  }
  surfaceGloss += uWet * 0.3;
}`)
    .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
vec2 dx = dFdx(vSurfaceUv);
vec2 dy = dFdy(vSurfaceUv);
vec3 px = dFdx(-vViewPosition);
vec3 py = dFdy(-vViewPosition);
float reliefWorth = vLook.y;
float reliefNear = 1.0 - smoothstep(26.0, 44.0, length(vViewPosition));
if (uRelief * reliefWorth * reliefNear > 0.0) { // leaves have none, and far away nobody sees it
  // Relief: the slope of the height across the screen, as Three.js does with a bump map.
  vec2 slope = vec2(textureGrad(uSurfaces, vec3(vSurfaceUv + dx, vLayer), dx, dy).a, textureGrad(uSurfaces, vec3(vSurfaceUv + dy, vLayer), dx, dy).a) - surfaceHeight;
  slope *= uRelief * vLook.y;
  slope *= reliefNear;
  vec3 r1 = cross(py, normal);
  vec3 r2 = cross(normal, px);
  float area = dot(px, r1) * faceDirection;
  normal = normalize(abs(area) * normal - sign(area) * (slope.x * r1 + slope.y * r2));
}`);
}

/** For everything that stands still and is not see-through. */
export function createSolidMaterial(params) {
  const material = new THREE.MeshLambertMaterial({ vertexColors: true, ...params });
  material.onBeforeCompile = addSurface;
  material.customProgramCacheKey = () => 'solid';
  return material;
}
