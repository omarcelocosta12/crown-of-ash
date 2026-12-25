// Player as a circle against circles and oriented boxes, in the xz plane.
// For the player every collider is infinitely tall. Those marked `camera` also stop the
// camera, between `bottom` and `top`; `cameraOnly` ones stop nothing else. Setting `off`
// disables a collider. A `field` has no shape: `push(pos, vel)` takes back whoever went too far, and
// `depth(x, z)` says how much of it there is (deep water, world/depth.js).

import { createSpatialHash } from './spatialHash.js';

export const circle = (x, z, r, extra) => ({ type: 'circle', x, z, r, bottom: -5, top: 3, camera: false, ...extra });

export function box(x, z, halfX, halfZ, yaw = 0, extra) {
  // Local x axis = (cos, -sin), matching Object3D.rotation.y.
  return { type: 'box', x, z, hx: halfX, hz: halfZ, yaw, cos: Math.cos(yaw), sin: Math.sin(yaw), bottom: -5, top: 3, camera: false, ...extra };
}

const PAD = 1.9; // larger than the radius of anything that moves
const REACH = 10.5; // longest camera arm

let stamp = 0; // of each question asked, shared by all worlds because they may share colliders

export function createCollisionWorld(first, half = 210) {
  const colliders = [...first];
  const solids = createSpatialHash(half, 4);
  const blockers = createSpatialHash(half, 8);
  const near = []; // reused by castCamera
  const fields = [];

  function add(c) {
    if (c.type === 'field') {
      fields.push(c);
      return;
    }
    const ex = c.type === 'circle' ? c.r : Math.abs(c.cos) * c.hx + Math.abs(c.sin) * c.hz;
    const ez = c.type === 'circle' ? c.r : Math.abs(c.sin) * c.hx + Math.abs(c.cos) * c.hz;
    c.stamp = 0;
    if (!c.cameraOnly) solids.insert(c, c.x, c.z, ex + PAD, ez + PAD);
    if (c.camera || c.cameraOnly) blockers.insert(c, c.x, c.z, ex + 0.5, ez + 0.5);
  }
  for (const c of colliders) add(c);

  /** Pushes `pos` out of every solid and removes the inward part of `vel`, so it slides. `swimmer`: deep water does not stop it. */
  function resolve(pos, vel, radius, swimmer = false) {
    let touched = false;
    for (let pass = 0; pass < 5; pass++) {
      const list = solids.cell(pos.x, pos.z);
      let moved = false;
      for (let i = 0; i < list.length; i++) {
        const c = list[i];
        if (c.off) continue;
        let nx;
        let nz;
        let depth;
        if (c.type === 'circle') {
          nx = pos.x - c.x;
          nz = pos.z - c.z;
          const d = Math.sqrt(nx * nx + nz * nz);
          depth = c.r + radius - d;
          if (depth <= 0) continue;
          if (d > 1e-6) {
            nx /= d;
            nz /= d;
          } else {
            nx = 1;
            nz = 0;
          }
        } else {
          const dx = pos.x - c.x;
          const dz = pos.z - c.z;
          const lx = dx * c.cos - dz * c.sin;
          const lz = dx * c.sin + dz * c.cos;
          const qx = Math.max(-c.hx, Math.min(c.hx, lx));
          const qz = Math.max(-c.hz, Math.min(c.hz, lz));
          let ax = lx - qx;
          let az = lz - qz;
          const d = Math.sqrt(ax * ax + az * az);
          if (d > 1e-6) {
            depth = radius - d;
            if (depth <= 0) continue;
            ax /= d;
            az /= d;
          } else {
            // Centre inside the box: leave through the nearest face.
            const px = c.hx - Math.abs(lx);
            const pz = c.hz - Math.abs(lz);
            if (px < pz) {
              ax = Math.sign(lx) || 1;
              az = 0;
              depth = px + radius;
            } else {
              ax = 0;
              az = Math.sign(lz) || 1;
              depth = pz + radius;
            }
          }
          nx = ax * c.cos + az * c.sin;
          nz = -ax * c.sin + az * c.cos;
        }
        pos.x += nx * depth;
        pos.z += nz * depth;
        const into = vel.x * nx + vel.z * nz;
        if (into < 0) {
          vel.x -= nx * into;
          vel.z -= nz * into;
        }
        moved = touched = true;
      }
      for (let i = 0; i < fields.length; i++) if (!(swimmer && fields[i].swim) && fields[i].push(pos, vel)) moved = touched = true;
      if (!moved) break;
    }
    return touched;
  }

  /** Fraction (0..1) of the segment o + d that is free for a sphere of the given radius. */
  function castCamera(ox, oy, oz, dx, dy, dz, radius) {
    let best = 1;
    near.length = 0;
    blockers.query(ox + dx * 0.5, oz + dz * 0.5, Math.min(REACH, Math.hypot(dx, dz)) * 0.5, near);
    stamp++;
    for (let i = 0; i < near.length; i++) {
      const c = near[i];
      if (c.stamp === stamp || c.off) continue;
      c.stamp = stamp;
      let enter = 0;
      let far = best;
      // Vertical slab.
      const lo = c.bottom - radius;
      const hi = c.top + radius;
      if (Math.abs(dy) < 1e-6) {
        if (oy < lo || oy > hi) continue;
      } else {
        const a = (lo - oy) / dy;
        const b = (hi - oy) / dy;
        enter = Math.max(enter, Math.min(a, b));
        far = Math.min(far, Math.max(a, b));
        if (enter > far) continue;
      }
      const px = ox - c.x;
      const pz = oz - c.z;
      if (c.type === 'circle') {
        const r = c.r + radius;
        const a = dx * dx + dz * dz;
        const b = px * dx + pz * dz;
        const k = px * px + pz * pz - r * r;
        if (a < 1e-9) {
          if (k > 0) continue;
        } else {
          const disc = b * b - a * k;
          if (disc < 0) continue;
          const root = Math.sqrt(disc);
          enter = Math.max(enter, (-b - root) / a);
          far = Math.min(far, (-b + root) / a);
        }
      } else {
        const lx = px * c.cos - pz * c.sin;
        const lz = px * c.sin + pz * c.cos;
        const ex = dx * c.cos - dz * c.sin;
        const ez = dx * c.sin + dz * c.cos;
        const hx = c.hx + radius;
        const hz = c.hz + radius;
        if (Math.abs(ex) < 1e-6) {
          if (Math.abs(lx) > hx) continue;
        } else {
          const a = (-hx - lx) / ex;
          const b = (hx - lx) / ex;
          enter = Math.max(enter, Math.min(a, b));
          far = Math.min(far, Math.max(a, b));
        }
        if (Math.abs(ez) < 1e-6) {
          if (Math.abs(lz) > hz) continue;
        } else {
          const a = (-hz - lz) / ez;
          const b = (hz - lz) / ez;
          enter = Math.max(enter, Math.min(a, b));
          far = Math.min(far, Math.max(a, b));
        }
      }
      if (enter <= far && enter < best) best = enter;
    }
    return best;
  }

  /** Whether something small at height `y` touches a solid object. Borders do not count. */
  function blocks(p, r, y) {
    const list = solids.cell(p.x, p.z);
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      if (c.off || c.kind === 'border' || c.kind === 'ore' || (c.top !== undefined && y > c.top)) continue;
      const dx = p.x - c.x;
      const dz = p.z - c.z;
      if (c.type === 'circle' ? Math.hypot(dx, dz) < c.r + r : Math.abs(dx * c.cos - dz * c.sin) < c.hx + r && Math.abs(dx * c.sin + dz * c.cos) < c.hz + r) return true;
    }
    return false;
  }

  /** Whether the straight line between two points is free, at a height, or from one height to another. */
  const point = { x: 0, z: 0 };
  function clear(ax, az, bx, bz, y, end = y) {
    const n = Math.ceil(Math.hypot(bx - ax, bz - az) / 0.35); // closer than the thinnest trunk
    for (let i = 1; i < n; i++) {
      point.x = ax + ((bx - ax) * i) / n;
      point.z = az + ((bz - az) * i) / n;
      if (blocks(point, 0.2, y + ((end - y) * i) / n)) return false;
    }
    return true;
  }

  /** Metres of water at a point. */
  function depth(x, z) {
    let most = 0;
    for (let i = 0; i < fields.length; i++) most = Math.max(most, fields[i].depth(x, z));
    return most;
  }
  /** Metres of water the hero can swim in. */
  function swim(x, z) {
    let most = 0;
    for (let i = 0; i < fields.length; i++) if (fields[i].swim) most = Math.max(most, fields[i].depth(x, z));
    return most;
  }

  /** What a zone brings with it the first time someone goes there. */
  function extend(list) {
    for (const c of list) {
      colliders.push(c);
      add(c);
    }
  }

  return { colliders, resolve, castCamera, blocks, clear, depth, swim, solids, extend };
}
