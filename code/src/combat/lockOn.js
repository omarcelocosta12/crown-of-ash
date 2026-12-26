// The locked target: which one, and when to let go.
import { LOCK } from '../config.js';
import { angleDelta } from '../core/math.js';

export function createLockOn({ player, enemies }) {
  const seen = new Set(); // already offered in this round
  const near = (e, reach) => e.alive && e.active && e.state !== 'mist' && e.state !== 'burrow' && Math.hypot(e.pos.x - player.pos.x, e.pos.z - player.pos.z) - e.def.radius < reach;
  const lock = {
    target: null,
    loose: false, // chosen with the mouse: blows go to it, but the camera and the feet stay free
    /** First press: whoever is nearest to the middle of the view. Then the others, and none. */
    next(viewYaw) {
      if (lock.loose && near(lock.target, LOCK.reach)) { // the one the mouse chose is held first
        lock.loose = false;
        seen.add(lock.target.id);
        return lock.target;
      }
      if (lock.loose) lock.clear(); // too far to be held: whoever is near comes first
      let best = null;
      let bestScore = Infinity;
      for (let i = 0; i < enemies.length; i++) {
        const e = enemies[i];
        if (e === lock.target || seen.has(e.id) || !near(e, LOCK.reach)) continue;
        const dx = e.pos.x - player.pos.x;
        const dz = e.pos.z - player.pos.z;
        const off = Math.abs(angleDelta(viewYaw, Math.atan2(dx, dz)));
        if (!lock.target && off > LOCK.arc) continue;
        const score = Math.hypot(dx, dz) + off * LOCK.turnCost;
        if (score < bestScore) {
          bestScore = score;
          best = e;
        }
      }
      if (!best) return lock.clear();
      seen.add(best.id);
      lock.target = best;
      return best;
    },
    clear() {
      seen.clear();
      lock.target = null;
      lock.loose = false;
      return null;
    },
    /** The enemy under the cursor becomes the target. `from` and `way` (of length 1): the line of sight through it. Nobody there: nothing changes. */
    pick(from, way) {
      let best = null;
      let nearest = Infinity;
      for (let i = 0; i < enemies.length; i++) {
        const e = enemies[i];
        if (!near(e, LOCK.click)) continue;
        // Where the line passes closest to the upright middle of the body.
        const x = from.x - e.pos.x;
        const y = from.y - e.pos.y;
        const z = from.z - e.pos.z;
        const along = x * way.x + y * way.y + z * way.z;
        const up = Math.max(0, Math.min(e.def.height, (y - way.y * along) / Math.max(1e-4, 1 - way.y * way.y)));
        const t = up * way.y - along;
        if (t < 0 || t > nearest) continue;
        const off = Math.hypot(x + way.x * t, y + way.y * t - up, z + way.z * t);
        if (off > e.def.radius + LOCK.slack + t * LOCK.slackPerMetre) continue;
        nearest = t;
        best = e;
      }
      if (best && best !== lock.target) {
        lock.clear();
        lock.target = best;
        lock.loose = true;
      }
      return best;
    },
    update() {
      if (lock.target && !near(lock.target, lock.loose ? LOCK.clickLeave : LOCK.leave)) lock.clear();
    },
  };
  return lock;
}
