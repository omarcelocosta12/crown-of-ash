// The end of every shader, the same whether the scene goes straight to the screen (Baixo) or to
// the buffer of the effects, where colours stay linear until the last pass (core/composer.js).
import * as THREE from 'three';

/** Mist that lies over the water and the low ground, from 0 to 1. An array, so that every material shares it. */
export const lowMist = new Float32Array([0.2]);

/** Changes the fog of every material. Called once, before the first one is created. */
export function prepareOutput() {
  const chunk = THREE.ShaderChunk;
  chunk.fog_pars_vertex = chunk.fog_pars_vertex.replace('varying float vFogDepth;', 'varying float vFogDepth;\n\tvarying float vFogHeight;');
  chunk.fog_vertex = chunk.fog_vertex.replace('vFogDepth = - mvPosition.z;', 'vFogDepth = - mvPosition.z;\n\tvFogHeight = dot(viewMatrix[1].xyz, mvPosition.xyz) + cameraPosition.y;');
  chunk.fog_pars_fragment = chunk.fog_pars_fragment.replace('varying float vFogDepth;', 'varying float vFogDepth;\n\tvarying float vFogHeight;\n\tuniform float uLowMist[1];');
  if (!chunk.fog_vertex.includes('vFogHeight') || !chunk.fog_pars_fragment.includes('uLowMist')) throw new Error('The fog of Three.js has changed');
  // Fog goes before tone mapping. It is mixed near the space of the screen, which keeps distances readable.
  chunk.tonemapping_fragment = /* glsl */ `
#ifdef USE_FOG
{
  float mist = smoothstep(fogNear, fogFar, vFogDepth);
  mist = max(mist, uLowMist[0] * smoothstep(0.35, -0.55, vFogHeight) * smoothstep(6.0, 60.0, vFogDepth));
  vec3 through = mix(sqrt(max(gl_FragColor.rgb, 0.0)), sqrt(fogColor), mist);
  gl_FragColor.rgb = through * through;
}
#endif
${chunk.tonemapping_fragment}`;
  chunk.fog_fragment = '';
  // For colours chosen by eye on the screen: written as they are, or taken back to linear light.
  chunk.display_fragment = /* glsl */ `
#ifndef TONE_MAPPING
  gl_FragColor.rgb = pow(max(gl_FragColor.rgb, 0.0), vec3(2.2));
#endif`;
  // The same for light that is added over the scene: keeps its hue and its soft edges.
  chunk.glow_fragment = /* glsl */ `
#ifndef TONE_MAPPING
{
  float peak = max(max(gl_FragColor.r, gl_FragColor.g), max(gl_FragColor.b, 1e-4));
  gl_FragColor.rgb = pow(max(gl_FragColor.rgb, 0.0) / peak, vec3(2.2)) * pow(peak, 1.5) * 1.35;
}
#endif`;
  THREE.UniformsLib.fog.uLowMist = { value: lowMist };
  for (const shader of Object.values(THREE.ShaderLib)) if (shader.uniforms?.fogColor) shader.uniforms.uLowMist = { value: lowMist };
}

/** The colour that shows as `color` once tone mapping has taken its share of the dark end. */
export function beforeToneMapping(color, target = color) {
  const low = Math.min(color.r, color.g, color.b);
  const lift = low < 0.04 ? Math.sqrt(Math.max(low, 0) / 6.25) - low : 0.04;
  return target.setRGB(color.r + lift, color.g + lift, color.b + lift);
}
