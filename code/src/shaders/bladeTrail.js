// The light that a blade leaves behind. It follows the real weapon: each picture adds where its base and its tip are,
// and the ribbon between them fades from the oldest end.
import * as THREE from 'three';

const KEPT = 18; // pictures remembered
const FINE = 4; // pieces between two of them, so that a fast blow is still a curve
const LIFE = 0.21; // seconds

export function createBladeTrail() {
  const rows = (KEPT - 1) * FINE + 1;
  const position = new THREE.BufferAttribute(new Float32Array(rows * 6), 3).setUsage(THREE.DynamicDrawUsage);
  const look = new THREE.BufferAttribute(new Float32Array(rows * 4), 2).setUsage(THREE.DynamicDrawUsage); // across, how old
  const index = [];
  for (let i = 0; i < rows - 1; i++) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', position);
  geometry.setAttribute('aLook', look);
  geometry.setIndex(index);
  const uniforms = { uColor: { value: new THREE.Color() }, uShow: { value: 1 } };
  const mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
    uniforms, transparent: true, depthWrite: false, side: THREE.DoubleSide, premultipliedAlpha: true,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    vertexShader: 'attribute vec2 aLook;\nvarying vec2 vLook;\nvoid main() { vLook = aLook; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: /* glsl */ `
uniform vec3 uColor; uniform float uShow;
varying vec2 vLook;
void main() {
  float fresh = clamp(1.0 - vLook.y, 0.0, 1.0);
  // The tail thins towards the tip, which is where a blade is fastest.
  float body = smoothstep(0.05 + 0.75 * vLook.y, 1.0, vLook.x) * fresh * fresh;
  float streak = 0.7 + 0.3 * sin(vLook.x * 52.0 + sin(vLook.x * 19.0) * 3.0);
  float edge = smoothstep(0.84, 0.97, vLook.x) * fresh;
  float light = (body * streak * 0.95 + edge * 1.3) * uShow;
  // It also covers what is behind: over sunlit stone, light alone is not seen.
  gl_FragColor = vec4(mix(uColor, vec3(1.0, 0.97, 0.9), edge * fresh * fresh) * light, min(0.85, light * 0.62));
  #include <glow_fragment>
}`,
  }));
  mesh.visible = false;
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  const kept = new Float32Array(KEPT * 7); // base, tip, age; the newest one first
  let count = 0;
  const curve = (a, b, c, d, t) => 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
  return {
    mesh,
    clear() { count = 0; },
    /** `base` and `tip` in the world, or null when the blade is not striking. */
    update(dt, base, tip, color, show = 1) {
      for (let i = 0; i < count; i++) kept[i * 7 + 6] += dt / LIFE;
      while (count && kept[(count - 1) * 7 + 6] >= 1) count--;
      if (base && dt > 0) {
        kept.copyWithin(7, 0, (KEPT - 1) * 7);
        kept[0] = base.x; kept[1] = base.y; kept[2] = base.z;
        kept[3] = tip.x; kept[4] = tip.y; kept[5] = tip.z;
        kept[6] = 0;
        count = Math.min(KEPT, count + 1);
        uniforms.uColor.value.setStyle(color, THREE.LinearSRGBColorSpace);
        uniforms.uShow.value = show;
      }
      mesh.visible = count > 1;
      if (!mesh.visible) return;
      let row = 0;
      for (let i = 0; i < count - 1; i++) {
        const a = Math.max(0, i - 1) * 7;
        const b = i * 7;
        const c = b + 7;
        const d = Math.min(count - 1, i + 2) * 7;
        for (let f = 0; f < (i === count - 2 ? FINE + 1 : FINE); f++) {
          const t = f / FINE;
          for (let end = 0; end < 2; end++) {
            const o = end * 3;
            position.setXYZ(row * 2 + end, curve(kept[a + o], kept[b + o], kept[c + o], kept[d + o], t), curve(kept[a + o + 1], kept[b + o + 1], kept[c + o + 1], kept[d + o + 1], t), curve(kept[a + o + 2], kept[b + o + 2], kept[c + o + 2], kept[d + o + 2], t));
            look.setXY(row * 2 + end, end, kept[b + 6] + (kept[c + 6] - kept[b + 6]) * t);
          }
          row++;
        }
      }
      geometry.setDrawRange(0, (row - 1) * 6);
      position.needsUpdate = look.needsUpdate = true;
    },
  };
}
