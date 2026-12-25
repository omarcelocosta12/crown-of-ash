// A second ring of shadows, wider and coarser, on Ultra: it lives in the right half of the shadow map (world/light.js).
// On the other levels the numbers below are zero and every material reads its one map.
import * as THREE from 'three';

/** How a place in the first map is found in the second: what it is multiplied by and whether there is one, then what is added. An array, so that every material shares it. */
export const farRing = new Float32Array(8);

const PCF = /* glsl */ `
#if NUM_DIR_LIGHT_SHADOWS > 0 && defined( SHADOWMAP_TYPE_PCF )
uniform vec4 uFarRing[2];
// The edge of a shadow is a smooth slope: looks at fixed places, weighed so that together they are a soft square of
// texels (the filters of Castaño). Three.js turns five of them by a different angle in each pixel, which leaves grain on everybody.
// One map: four looks, three texels.
float mapShade(sampler2DShadow map, vec2 size, vec3 spot) {
  vec2 at = spot.xy * size + 0.5;
  vec2 base = floor(at);
  vec2 f = at - base;
  base -= 0.5;
  vec2 w0 = 3.0 - 2.0 * f, w1 = 1.0 + 2.0 * f;
  vec2 a = (base + (2.0 - f) / w0 - 1.0) / size, b = (base + f / w1 + 1.0) / size;
  return (w0.x * w0.y * texture(map, vec3(a, spot.z)) + w1.x * w0.y * texture(map, vec3(b.x, a.y, spot.z))
    + w0.x * w1.y * texture(map, vec3(a.x, b.y, spot.z)) + w1.x * w1.y * texture(map, vec3(b, spot.z))) * 0.0625;
}
// Two rings, half a map for each: nine looks, five texels.
float ringShade(sampler2DShadow map, vec2 size, vec3 spot, float side) {
  vec2 texel = 1.0 / size;
  vec2 at = spot.xy * size + 0.5;
  vec2 base = floor(at);
  vec2 f = at - base;
  base = (base - 0.5) * texel;
  vec3 wx = vec3(4.0 - 3.0 * f.x, 7.0, 1.0 + 3.0 * f.x);
  vec3 wy = vec3(4.0 - 3.0 * f.y, 7.0, 1.0 + 3.0 * f.y);
  vec3 ox = vec3((3.0 - 2.0 * f.x) / wx.x - 2.0, (3.0 + f.x) / wx.y, f.x / wx.z + 2.0) * texel.x;
  vec3 oy = vec3((3.0 - 2.0 * f.y) / wy.x - 2.0, (3.0 + f.y) / wy.y, f.y / wy.z + 2.0) * texel.y;
  float sum = 0.0;
  for (int i = 0; i < 3; i++) for (int k = 0; k < 3; k++) {
    // Looks stay clear of the middle, or one ring would read the other.
    vec2 p = clamp(base + vec2(ox[i], oy[k]), texel * 1.5, 1.0 - texel * 1.5);
    sum += wx[i] * wy[k] * texture(map, vec3((p.x + side) * 0.5, p.y, spot.z));
  }
  return sum / 144.0;
}
float sunShade(sampler2DShadow map, vec2 size, float intensity, float bias, float radius, vec4 coord) {
  vec3 spot = coord.xyz / coord.w;
  vec2 side = abs(spot.xy - 0.5) * 2.0;
  if (uFarRing[0].w == 0.0) return max(side.x, side.y) < 1.0 && spot.z <= 1.0 ? mix(1.0, mapShade(map, size, vec3(spot.xy, spot.z + bias)), intensity) : 1.0;
  float beyond = smoothstep(0.84, 0.97, max(side.x, side.y));
  float shade = 1.0;
  if (beyond < 1.0 && spot.z <= 1.0) shade = ringShade(map, size, vec3(spot.xy, spot.z + bias), 0.0);
  if (beyond > 0.0) {
    vec3 wide = spot * uFarRing[0].xyz + uFarRing[1].xyz;
    side = abs(wide.xy - 0.5) * 2.0;
    float out2 = smoothstep(0.92, 0.99, max(side.x, side.y));
    float second = out2 < 1.0 && wide.z <= 1.0 ? ringShade(map, size, vec3(wide.xy, wide.z + bias * 1.5), 1.0) : 1.0;
    shade = mix(shade, mix(second, 1.0, out2), beyond);
  }
  return mix(1.0, shade, intensity);
}
#endif`;

/** Teaches the Lambert materials to read both. Called once, before the first one is used. */
export function prepareFarShadow() {
  const { ShaderChunk, ShaderLib } = THREE;
  const call = 'getShadow( directionalShadowMap[ i ]';
  if (!ShaderChunk.lights_fragment_begin.includes(call) || !ShaderChunk.shadowmap_pars_fragment.includes('SHADOWMAP_TYPE_PCF')) throw new Error('The shadows of Three.js have changed');
  ShaderChunk.shadowmap_pars_fragment += PCF;
  ShaderChunk.lights_fragment_begin = ShaderChunk.lights_fragment_begin.replace(call, 'sunShade( directionalShadowMap[ i ]');
  ShaderLib.lambert.uniforms.uFarRing = { value: farRing };
}
