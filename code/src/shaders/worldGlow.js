// Light that spells, blows, crystals and windows throw on what is around them. Not real lights: a few places in a
// uniform that every Lambert material reads, without shadows. Which ones shine now is decided here, once per frame.
import * as THREE from 'three';
import { GLOW } from '../config.js';
import { createFlashGuard } from '../core/flashGuard.js';
import { smoothstep } from '../core/math.js';

const SLOTS = GLOW.brief + GLOW.steady;
/** Two vec4 for each place: where it is for the camera and 1 / reach², then its colour. The first empty one ends the list. */
export const glowSlots = new Float32Array(SLOTS * 8); // an array, so that every material shares it

/** Teaches every Lambert material to read the places. Called once, after paintTheLight(). */
export function prepareGlow() {
  const { lambert } = THREE.ShaderLib;
  const end = '#include <lights_fragment_end>';
  if (!lambert.fragmentShader.includes(end)) throw new Error('The Lambert shader of Three.js has changed');
  lambert.uniforms.uWorldGlow = { value: glowSlots };
  lambert.fragmentShader = lambert.fragmentShader
    .replace('#include <common>', `#include <common>\nuniform vec4 uWorldGlow[${SLOTS * 2}];`)
    .replace(end, `${end}
vec3 thrown = vec3(0.0);
for (int i = 0; i < ${SLOTS}; i++) {
  vec4 place = uWorldGlow[i * 2];
  if (place.w <= 0.0) break;
  vec3 to = place.xyz + vViewPosition;
  float far = dot(to, to);
  float near = 1.0 - far * place.w;
  if (near <= 0.0) continue;
  // It wraps around what it touches, so that a small light still shows the whole of a body.
  float ramp = smoothstep(-0.4, 0.85, dot(normal, to) * inversesqrt(far + 0.01));
  thrown += uWorldGlow[i * 2 + 1].rgb * (near * near * ramp);
}
// Many at once, or one very near, bend instead of adding up: the stones under a spell keep their drawing.
thrown /= 1.0 + 0.32 * max(thrown.r, max(thrown.g, thrown.b));
reflectedLight.directDiffuse += thrown * diffuseColor.rgb * (1.0 - 0.4 * surfaceHidden);`);
}

const tones = new Map();
/** The colour of a light, kept so that a frame never has to read a text. */
function toneOf(hex) {
  let c = tones.get(hex);
  if (!c) tones.set(hex, (c = new THREE.Color(hex)));
  return c;
}

/** Something that always shines. `share`: how much of it, 0 to 1, for whoever turns it up and down. */
export const shineAt = (x, y, z, hex, reach = GLOW.piece.reach, power = GLOW.piece.power) => ({ x, y, z, color: new THREE.Color(hex), reach, power, share: 1, d: 0 });

/**
 * Where the pieces that shine by themselves are: their points put together in cells, moved a little out of the wall.
 * `meshes` have vertex colours and lie still. For `steady` below.
 */
export function shinesOf(meshes, { cell = 2.4, reach = GLOW.piece.reach, power = GLOW.piece.power } = {}) {
  const cells = new Map();
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  for (const mesh of meshes) {
    const { position, normal, color } = mesh.geometry.attributes;
    mesh.updateWorldMatrix(true, false);
    for (let i = 0; i < position.count; i++) {
      p.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld);
      const key = `${Math.floor(p.x / cell)},${Math.floor(p.y / cell)},${Math.floor(p.z / cell)}`;
      let c = cells.get(key);
      if (!c) cells.set(key, (c = { x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0, r: 0, g: 0, b: 0, n: 0 }));
      c.x += p.x; c.y += p.y; c.z += p.z;
      if (normal) {
        n.fromBufferAttribute(normal, i).transformDirection(mesh.matrixWorld);
        c.nx += n.x; c.ny += n.y; c.nz += n.z;
      }
      if (color) { c.r += color.getX(i); c.g += color.getY(i); c.b += color.getZ(i); } else { c.r++; c.g++; c.b++; }
      c.n++;
    }
  }
  return [...cells.values()].map((c) => {
    const top = Math.max(c.r, c.g, c.b, 1e-4);
    return { x: c.x / c.n + (c.nx / c.n) * 0.9, y: c.y / c.n, z: c.z / c.n + (c.nz / c.n) * 0.9, color: new THREE.Color(c.r / top, c.g / top, c.b / top), reach, power, share: 1, d: 0 };
  });
}

/** `calm`: for whoever asked for less movement. Lights come up slowly and stay low. */
export function createWorldGlow({ calm = false } = {}) {
  const guard = createFlashGuard();
  const brief = Array.from({ length: GLOW.pool }, () => ({ live: false, x: 0, y: 0, z: 0, color: null, reach: 1, power: 0, age: 0, life: 1, rise: 0, now: 0 }));
  const held = Array.from({ length: GLOW.held }, () => ({ x: 0, y: 0, z: 0, color: null, reach: 1, now: 0 }));
  const chosen = Array(SLOTS).fill(null);
  const strength = new Float32Array(SLOTS);
  const nearest = Array(GLOW.steady + 1).fill(null);
  const at = new THREE.Vector3();
  let holding = 0;
  let count = 0; // of the slots in use
  let most = GLOW.brief;

  /** Puts it among the brightest, if there is room for it. */
  function choose(o, value) {
    let i = count < most ? count++ : most - 1;
    if (chosen[i] && i === most - 1 && strength[i] >= value) return;
    while (i > 0 && strength[i - 1] < value) {
      chosen[i] = chosen[i - 1];
      strength[i] = strength[i - 1];
      i--;
    }
    chosen[i] = o;
    strength[i] = value;
  }

  const state = {
    guard,
    /** From the graphics preset: how many brief lights, and how many of the ones that stay. */
    limit: { brief: GLOW.brief, steady: GLOW.steady },
    get used() { return count; },
    /** A light that comes and goes. `reach` in metres; `power`, 1 for a strong spell; `rise`: seconds until it is full. */
    flash(x, y, z, hex, reach, power, life = 0.35, rise = 0.03) {
      let o = brief[0];
      for (let i = 0; i < brief.length; i++) {
        const b = brief[i];
        if (!b.live) { o = b; break; }
        if (b.age / b.life > o.age / o.life) o = b;
      }
      // Never more than three flashes in a second: the others only swell.
      const soft = calm || !guard.take();
      o.live = true;
      o.x = x; o.y = y; o.z = z;
      o.color = toneOf(hex);
      o.reach = reach;
      o.power = power * (soft ? 0.4 : 1);
      o.rise = soft ? Math.max(rise, 0.22) : rise;
      o.life = Math.max(life, o.rise + 0.12);
      o.age = 0;
    },
    /** A light that is there in this frame only: call it again in the next one. */
    hold(x, y, z, hex, reach, power) {
      if (holding >= held.length || power <= 0) return;
      const o = held[holding++];
      o.x = x; o.y = y; o.z = z;
      o.color = toneOf(hex);
      o.reach = reach;
      o.now = power;
    },
    clear() {
      for (let i = 0; i < brief.length; i++) brief[i].live = false;
      holding = 0;
    },
    /** `lists`: what shines by itself, near or far, from `shineAt` and `shinesOf`; `off: true` puts one out. `dark`: 0 at noon, 1 at night and below the ground. */
    update(dt, view, camera, dark, lists) {
      guard.update(dt);
      count = 0;
      most = state.limit.brief;
      chosen.fill(null);
      const loud = GLOW.noon + (1 - GLOW.noon) * dark;
      for (let i = 0; i < brief.length; i++) {
        const o = brief[i];
        if (!o.live) continue;
        o.age += dt;
        if (o.age >= o.life) { o.live = false; continue; }
        const left = 1 - Math.max(0, o.age - o.rise) / (o.life - o.rise);
        o.now = o.power * Math.min(1, o.age / Math.max(o.rise, 1e-3)) * left * left;
        const d = Math.hypot(o.x - view.x, o.z - view.z);
        if (o.now > 0.004 && d < GLOW.seen) choose(o, o.now * (1 - d / GLOW.seen));
      }
      for (let i = 0; i < holding; i++) {
        const o = held[i];
        const d = Math.hypot(o.x - view.x, o.z - view.z);
        if (d < GLOW.seen) choose(o, o.now * (1 - d / GLOW.seen));
      }
      holding = 0;
      const passing = count;
      // The ones that stay hand over by fading, the same as the real lights (surroundings.js).
      const { steady } = state.limit;
      if (steady > 0 && dark > 0.02) {
        nearest.fill(null);
        for (let l = 0; l < lists.length; l++) {
          const list = lists[l];
          if (!list) continue;
          for (let i = 0; i < list.length; i++) {
            const o = list[i];
            if (o.off || o.share * o.power < 0.02) continue;
            o.d = Math.hypot(o.x - view.x, o.z - view.z);
            if (o.d > GLOW.seen) continue;
            let k = steady;
            if (nearest[k] && nearest[k].d <= o.d) continue;
            while (k > 0 && (!nearest[k - 1] || nearest[k - 1].d > o.d)) {
              nearest[k] = nearest[k - 1];
              k--;
            }
            nearest[k] = o;
          }
        }
        const edge = nearest[steady]?.d ?? GLOW.seen;
        for (let i = 0; i < steady && nearest[i]; i++) {
          const o = nearest[i];
          const show = o.power * o.share * (1 - smoothstep(edge * 0.8, edge, o.d)) * dark;
          if (show < 0.004) continue;
          chosen[count] = o;
          strength[count++] = show;
        }
      }
      for (let i = 0; i < SLOTS; i++) {
        const o = i < count ? chosen[i] : null;
        const s = i * 8;
        if (!o) {
          glowSlots[s + 3] = 0;
          break;
        }
        at.set(o.x, o.y, o.z).applyMatrix4(camera.matrixWorldInverse);
        const k = GLOW.power * (i < passing ? o.now * loud : strength[i]);
        glowSlots[s] = at.x;
        glowSlots[s + 1] = at.y;
        glowSlots[s + 2] = at.z;
        glowSlots[s + 3] = 1 / (o.reach * o.reach);
        glowSlots[s + 4] = o.color.r * k;
        glowSlots[s + 5] = o.color.g * k;
        glowSlots[s + 6] = o.color.b * k;
      }
    },
  };
  return state;
}
