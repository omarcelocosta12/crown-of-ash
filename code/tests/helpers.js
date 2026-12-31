// A whole game without a screen.
import { PHYSICS } from '../src/config.js';
import { createCollisionWorld } from '../src/core/collision.js';
import { createGame } from '../src/game.js';
import { createController } from '../src/player/controller.js';
import { groundHeight } from '../src/world/ground.js';
import { createLayout } from '../src/world/layout.js';
import { CHESTS } from '../src/world/mapData.js';
import { PLAYER } from '../src/config.js';

const EVENTS = 'daylight rerun gifted work board boss waved mounted dismounted gain struck picked fished skinned opened rested used slot open talk relic accepted completed progress swing hit killed slam bolt boltEnd rolled hurt blocked parried tired revived noticed windup camp woke xp levelled dealt status slowed broken unwarded charging charged heavy skill healed refused encounter feat crypt passage phase ranked titled learned ended sworn checkpoint echo gate robbed guarded bounty wild power shot shotEnd evaded arced ailed rite eerie erupted siege washed trade ate denied immune found'.split(' ');
const layout = createLayout();

export function createHeadless({ peaceful = false, today = () => 20000 } = {}) {
  const log = [];
  const events = Object.fromEntries(EVENTS.map((name) => [name, (...args) => { log.push([name, ...args]); }]));
  const world = createCollisionWorld(layout.colliders);
  const player = createController(world, groundHeight);
  const fresh = { ...layout, nodes: layout.nodes.map((n) => ({ ...n })) };
  const game = createGame({ player, layout: fresh, world, chests: CHESTS.map((c) => ({ ...c, open: false })), events, today });
  const still = { x: 0, z: 0 };
  if (peaceful) for (const e of game.combat.enemies.list) { e.alive = false; e.respawn = Infinity; }
  const run = (seconds, wish = still, { block = false, hold = false } = {}) => {
    for (let i = 0; i < Math.round(seconds / PHYSICS.step); i++) game.step(PHYSICS.step, wish, false, false, block, hold);
  };
  /** Stands next to something, looking at it. */
  const visit = (o, d = 1.4) => {
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      const p = { x: o.x + Math.sin(a) * d, z: o.z + Math.cos(a) * d };
      if (world.resolve({ ...p }, { x: 0, z: 0 }, 0.4)) continue;
      player.teleport(p.x, p.z, a + Math.PI);
      run(1 / 60);
      return;
    }
    throw new Error(`no room next to ${o.x}, ${o.z}`);
  };
  return { game, player, world, log, run, visit, layout: fresh };
}

/** In a room of a dungeon, or in the corner beside a doorway, which belongs to none: never more than a step away. */
export const indoors = (plan, { x, z }) => [[0, 0], [0.9, 0], [-0.9, 0], [0, 0.9], [0, -0.9]].some(([dx, dz]) => plan.roomAt(x + dx, z + dz));

/** Seconds that are plenty to walk a line, however long it is: twice what running takes, and some more. */
export const plenty = (points) => 20 + (points.slice(1).reduce((sum, [x, z], i) => sum + Math.hypot(x - points[i][0], z - points[i][1]), 0) / PLAYER.runSpeed) * 2;
