// The locked target: which one, and when to let go.
import { LOCK } from '../config.js';
import { angleDelta } from '../core/math.js';

export function createLockOn({ player, enemies }) {
  const seen = new Set(); // already offered in this round
  const near = (e, reach) => e.alive && e.active && e.state !== 'mist' && e.state !== 'burrow' && Math.hypot(e.pos.x - player.pos.x, e.pos.z - player.pos.z) - e.def.radius < reach;
  const lock = {
    target: null,
    /** First press: whoever is nearest to the middle of the view. Then the others, and none. */
    next(viewYaw) {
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
      return null;
    },
    update() {
      if (lock.target && !near(lock.target, LOCK.leave)) lock.clear();
    },
  };
  return lock;
}
