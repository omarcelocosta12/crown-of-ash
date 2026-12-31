// The effects of every preset but Low: the scene in linear light with four samples per pixel, soft shade in the
// corners, a glow only around what really shines, the grade, and a last look for steps along the edges (SMAA), which
// also reaches what the samples do not see: cut leaves far away and light against the sky. Then it goes to the pixels of the screen (shaders/finish.js). Low draws straight to the screen.
// Only the scene pays for four samples and wide colours; what comes after it is written to plain buffers.
import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { BLOOM, MOOD, OCCLUSION } from '../config.js';
import { createFinish } from '../shaders/finish.js';
import { createGrade, graded } from '../shaders/grade.js';
import { createOcclusionBlur, createOcclusionMaterial } from '../shaders/occlusion.js';

class Bloom extends UnrealBloomPass {
  constructor() {
    super(new THREE.Vector2(256, 256), BLOOM.strength, BLOOM.radius, BLOOM.threshold);
    this.size = 1; // part of the resolution
    // Coloured light glows; white cloth, plaster and clouds in the sun do not.
    this.materialHighPassFilter.fragmentShader = /* glsl */ `
uniform sampler2D tDiffuse;
uniform float luminosityThreshold;
varying vec2 vUv;
void main() {
  vec3 c = min(texture2D(tDiffuse, vUv).rgb, vec3(4.0));
  float top = max(c.r, max(c.g, c.b));
  float low = min(c.r, min(c.g, c.b));
  float shine = top * smoothstep(0.42, 0.7, 1.0 - low / max(top, 1e-3));
  gl_FragColor = vec4(c * smoothstep(luminosityThreshold, luminosityThreshold + 0.3, shine), 1.0);
}`;
  }

  setSize(width, height) {
    super.setSize(width * this.size, height * this.size);
  }

  /** The glow by itself, for the last pass to add: drawing it over the scene would resolve its samples twice. */
  get glow() {
    return this.renderTargetsHorizontal[0].texture;
  }

  render(renderer, texture) {
    const draw = (material, target) => {
      this._fsQuad.material = material;
      renderer.setRenderTarget(target);
      this._fsQuad.render(renderer);
    };
    this.highPassUniforms.tDiffuse.value = texture;
    this.highPassUniforms.luminosityThreshold.value = this.threshold;
    draw(this.materialHighPassFilter, this.renderTargetBright);
    let from = this.renderTargetBright;
    for (let i = 0; i < this.nMips; i++) {
      const { colorTexture, direction } = this.separableBlurMaterials[i].uniforms;
      colorTexture.value = from.texture;
      direction.value = UnrealBloomPass.BlurDirectionX;
      draw(this.separableBlurMaterials[i], this.renderTargetsHorizontal[i]);
      colorTexture.value = this.renderTargetsHorizontal[i].texture;
      direction.value = UnrealBloomPass.BlurDirectionY;
      draw(this.separableBlurMaterials[i], this.renderTargetsVertical[i]);
      from = this.renderTargetsVertical[i];
    }
    const { bloomStrength, bloomRadius, bloomTintColors } = this.compositeMaterial.uniforms;
    bloomStrength.value = this.strength;
    bloomRadius.value = this.radius;
    bloomTintColors.value = this.bloomTintColors;
    draw(this.compositeMaterial, this.renderTargetsHorizontal[0]);
  }
}

/** The shade of the corners: three small passes over the depth of the scene. */
class Occlusion {
  constructor(samples) {
    const plain = { depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter };
    this.on = true;
    this.targets = [new THREE.WebGLRenderTarget(4, 4, plain), new THREE.WebGLRenderTarget(4, 4, plain)];
    this.look = createOcclusionMaterial(samples);
    this.blur = createOcclusionBlur();
    this.quad = new FullScreenQuad(null);
    this.size = new THREE.Vector2();
  }

  get texture() {
    return this.targets[0].texture;
  }

  setSize(width, height) {
    this.size.set(Math.ceil(width / 2), Math.ceil(height / 2));
    for (const t of this.targets) t.setSize(this.size.x, this.size.y);
    this.look.uniforms.uTexel.value.set(1 / width, 1 / height);
  }

  render(renderer, depth, camera) {
    const { quad, look, blur, size } = this;
    const u = look.uniforms;
    const tall = Math.tan((camera.fov * Math.PI) / 360) / camera.zoom;
    u.tDepth.value = depth;
    u.uLens.value.set(camera.near, camera.far);
    u.uView.value.set(tall * camera.aspect, tall);
    const [a, b] = this.targets;
    quad.material = look;
    renderer.setRenderTarget(a);
    quad.render(renderer);
    quad.material = blur;
    blur.uniforms.tShade.value = a.texture;
    blur.uniforms.uStep.value.set(1 / size.x, 0);
    renderer.setRenderTarget(b);
    quad.render(renderer);
    blur.uniforms.tShade.value = b.texture;
    blur.uniforms.uStep.value.set(0, 1 / size.y);
    renderer.setRenderTarget(a);
    quad.render(renderer);
  }

  dispose() {
    for (const o of [...this.targets, this.look, this.blur, this.quad]) o.dispose();
  }
}

export function createComposer(renderer, scene, camera) {
  const { extensions } = renderer;
  let supported = extensions.has('EXT_color_buffer_float') || extensions.has('EXT_color_buffer_half_float');
  let set = null; // everything below, while there are effects

  function build(samples) {
    const world = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 });
    world.depthTexture = new THREE.DepthTexture(4, 4, THREE.UnsignedIntType);
    const plain = new THREE.WebGLRenderTarget(4, 4, { depthBuffer: false });
    const smoothed = new THREE.WebGLRenderTarget(4, 4, { depthBuffer: false });
    const bloom = new Bloom();
    const occlusion = new Occlusion(samples);
    const grade = createGrade();
    const smooth = new SMAAPass();
    for (const t of [smooth._edgesRT, smooth._weightsRT]) t.texture.type = THREE.UnsignedByteType; // edges and shares, from 0 to 1
    const finish = createFinish();
    const quad = new FullScreenQuad(grade);
    const u = grade.uniforms;
    u.tDiffuse.value = world.texture;
    u.tDepth.value = world.depthTexture;
    u.tGlow.value = bloom.glow;
    u.tShade.value = occlusion.texture;
    return { world, plain, smoothed, bloom, occlusion, grade, smooth, finish, quad, samples, smoothing: true, checked: false };
  }
  function drop() {
    if (!set) return;
    set.world.depthTexture.dispose();
    for (const o of [set.world, set.plain, set.bloom, set.occlusion, set.grade, set.smooth, set.smoothed, set.finish, set.quad]) o.dispose();
    set = null;
  }
  /** A card that says yes and then cannot do it would leave the screen black: it goes on without effects. */
  function works() {
    if (set.checked) return true;
    set.checked = true;
    renderer.setRenderTarget(set.world);
    const gl = renderer.getContext();
    const good = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    renderer.setRenderTarget(null);
    if (good) return true;
    supported = false;
    drop();
    return false;
  }

  return {
    passes: () => set,
    /** Whether the picture is drawn apart, and only then put on the canvas: the two may have different sizes. */
    get apart() { return Boolean(set); },
    /** The effects gave a black picture here: never again on this card. */
    refuse() {
      supported = false;
      drop();
    },
    /** `size`: resolution of the glow, or 0 to draw without effects. `shade`: how many samples the shade of the corners takes. */
    use(size, shade = OCCLUSION.samples) {
      if (!supported || !size) return drop();
      if (set?.samples !== shade) drop();
      set ??= build(shade);
      set.bloom.size = size;
    },
    resize(width, height, ratio) {
      if (!set) return;
      const w = Math.floor(width * ratio);
      const h = Math.floor(height * ratio);
      for (const part of [set.world, set.plain, set.smoothed, set.bloom, set.occlusion, set.smooth]) part.setSize(w, h);
      set.finish.uniforms.uSize.value.set(w, h);
      set.grade.uniforms.uShadeSize.value.copy(set.occlusion.size);
    },
    /** Night and caves ask for more glow and more contrast. */
    mood(night, cave) {
      if (!set) return;
      const n = night * (1 - cave);
      const { uniforms } = set.grade;
      set.bloom.strength = BLOOM.strength * (1 + MOOD.night.bloom * n + MOOD.cave.bloom * cave);
      uniforms.uWarm.value = 1 - MOOD.night.warm * n - MOOD.cave.warm * cave;
      uniforms.uContrast.value = graded().contrast + MOOD.night.contrast * n + MOOD.cave.contrast * cave;
      uniforms.uVignette.value = graded().vignette + MOOD.night.vignette * n + MOOD.cave.vignette * cave;
    },
    render() {
      if (!set || !works()) return void renderer.render(scene, camera);
      const { world, plain, smoothed, bloom, occlusion, grade, smooth, finish, quad } = set;
      renderer.setRenderTarget(world);
      renderer.render(scene, camera);
      if (occlusion.on) occlusion.render(renderer, world.depthTexture, camera);
      bloom.render(renderer, world.texture);
      const u = grade.uniforms;
      u.uShade.value = occlusion.on ? OCCLUSION.power : 0;
      u.uLens.value.set(camera.near, camera.far);
      if (scene.fog) u.uFogged.value.set(scene.fog.near, scene.fog.far);
      renderer.setRenderTarget(plain);
      quad.material = grade;
      quad.render(renderer);
      if (set.smoothing) smooth.render(renderer, smoothed, plain);
      renderer.setRenderTarget(null);
      quad.material = finish;
      finish.uniforms.tDiffuse.value = (set.smoothing ? smoothed : plain).texture;
      quad.render(renderer);
    },
  };
}
