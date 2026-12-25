// What makes a fight fair: warnings that tell the truth, hands that answer, and no lock without a way out.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ACTIONS, COMBAT, PHYSICS, PLAYER, THREATS } from '../src/config.js';
import { angleDelta } from '../src/core/math.js';
import { CLASSES } from '../src/data/classesData.js';
import { landing } from '../src/enemies/ai.js';
import { AI, ENEMIES } from '../src/enemies/enemyData.js';
import { findThreats } from '../src/ui/threats.js';
import { createHeadless } from './helpers.js';

const dt = PHYSICS.step;
const still = { x: 0, z: 0 };
/** Open ground, one creature `d` metres to the south of the player, who looks at it. */
function field(type, d = 3, classId = 'guardiao', level = 10) {
  const h = createHeadless();
  h.game.load({ hero: { name: 'Test', class: classId }, progression: { level } });
  h.world.resolve = () => false;
  const { combat } = h.game;
  const { list } = combat.enemies;
  const e = list.find((q) => q.type === type && !q.spare) ?? list[0];
  if (e.type !== type) Object.assign(e, { type, def: ENEMIES[type], hp: ENEMIES[type].hp, attack: ENEMIES[type].attacks[0] });
  for (const o of list) if (o !== e) { o.alive = false; o.respawn = Infinity; }
  Object.assign(e, { alive: true, gone: false, asleep: false, respawn: 0 });
  e.home.x = e.pos.x = 1.6;
  e.home.z = e.pos.z = 8;
  h.player.teleport(1.6, 8 - d, 0);
  e.yaw = Math.PI;
  h.run(dt);
  return { ...h, combat, e, count: (name) => h.log.filter(([n]) => n === name).length };
}

test('every class keeps moving while it strikes, and bows and staffs can be used on the retreat', () => {
  for (const [id, c] of Object.entries(CLASSES)) {
    const h = field('garranho', 60, id);
    const from = h.player.pos.z;
    for (let i = 0; i < 180; i++) {
      h.combat.attack();
      h.game.step(dt, { x: 0, z: -1, look: 0 }, false, false);
    }
    const speed = (from - h.player.pos.z) / 3;
    if (c.basic.shot) assert.ok(speed > 2 && speed < PLAYER.backSpeed, `${id} backs away at ${speed.toFixed(1)} m/s`);
  }
});

test('a potion asked for in the middle of a blow is drunk as soon as the hands are free, whatever is clicked meanwhile', () => {
  const h = field('garranho', 60);
  h.game.gain('pocao', 1);
  h.game.attributes.hp = 40;
  const had = h.game.inventory.count('pocao');
  h.combat.attack();
  h.run(0.1);
  h.game.useSlot(0);
  for (let i = 0; i < 90; i++) {
    h.combat.attack();
    h.run(dt);
  }
  assert.equal(h.game.inventory.count('pocao'), had - 1);
  assert.ok(h.game.attributes.hp > 60);
});

test('an ability that is still resting says so', () => {
  const h = field('garranho', 60);
  h.game.usePower('F');
  h.run(1);
  assert.equal(h.count('denied'), 0);
  h.game.usePower('F');
  h.run(0.1);
  assert.deepEqual(h.log.filter(([n]) => n === 'denied').map((l) => l.slice(1)), [['F', 'cooling']]);
});

test('whoever is reeling from a blow cannot be struck again before they can move', () => {
  const h = field('garranho', 60);
  assert.equal(h.combat.damage(70, h.player.pos.x, h.player.pos.z + 2, null), 'hurt');
  assert.equal(h.game.actions.name, 'stun');
  let t = 0;
  while (!h.game.actions.free) {
    h.run(dt);
    t += dt;
    assert.equal(h.combat.damage(5, h.player.pos.x, h.player.pos.z + 2, null), 'dodged', `after ${t.toFixed(2)} s`);
  }
  h.run(0.2);
  assert.equal(h.combat.damage(5, h.player.pos.x, h.player.pos.z + 2, null), 'dodged', 'and there is time to roll away');
  h.run(0.4);
  assert.equal(h.combat.damage(5, h.player.pos.x, h.player.pos.z + 2, null), 'hurt');
  // What armour stops does not make anybody reel.
  h.run(2);
  h.game.attributes.hp = h.game.attributes.maxHp;
  h.combat.damage(26, h.player.pos.x, h.player.pos.z + 2, null);
  assert.equal(h.game.actions.name, 'hurt');
});

test('a charge only hurts on the line that was drawn, and a leap lands where the ground was marked', () => {
  for (const type in ENEMIES) {
    for (const a of ENEMIES[type].attacks) {
      if (a.burst || !(a.lane || (a.zone && a.lunge))) continue;
      for (const side of [0, 1]) {
        const { e, player, game, combat, run, log } = field(type, 3);
        const d = Math.min(a.range, a.charge ? 5 : 9) * 0.8 + e.def.radius;
        player.teleport(e.pos.x, e.pos.z - d, 0);
        run(dt);
        game.attributes.hp = game.attributes.maxHp = 1e4;
        Object.assign(e, { yaw: Math.PI, attack: a, state: 'windup', time: 0, rest: 0 });
        while (e.state === 'windup' && e.time < a.windup * 0.8) run(dt);
        // Aside, just off what is painted; or still.
        const ahead = landing(e);
        if (side && a.lane) player.teleport(player.pos.x + a.lane + PLAYER.radius + 0.06, player.pos.z, 0);
        if (side && a.zone) player.teleport(e.pos.x + Math.sin(e.yaw) * (ahead + a.reach + PLAYER.radius + 0.35), e.pos.z + Math.cos(e.yaw) * (ahead + a.reach + PLAYER.radius + 0.35), 0);
        const before = log.length;
        while (e.attack === a && (e.state === 'windup' || e.state === 'strike')) run(dt);
        assert.equal(log.slice(before).some(([n]) => n === 'hurt'), !side, `${type} ${a.id} ${side ? 'off the mark' : 'on the mark'}`);
        assert.ok(combat);
      }
    }
  }
});

test('the warning fills at the speed of the blow, also when a boss gets faster', () => {
  const { e, run } = field('colosso', 4);
  e.hp = e.def.hp * 0.3;
  [e.attack] = e.def.attacks;
  Object.assign(e, { state: 'windup', time: 0 });
  let last = 0;
  let steps = 0;
  while (e.state === 'windup') {
    last = e.time / e.attack.windup;
    run(dt);
    steps++;
  }
  assert.ok(last > 0.95, `it struck when the warning was ${last.toFixed(2)} full`);
  assert.ok(steps * dt < e.attack.windup * 0.85, 'and it is faster');
});

test('no blow comes with less than half a second of warning', () => {
  for (const [type, d] of Object.entries(ENEMIES)) {
    for (const a of d.attacks) for (const q of a.then ? [a, a.then] : [a]) {
      const w = (q.windup * (d.boss ? AI.hurry : 1)) / (d.overheats ? 1 + d.overheats.gain : 1);
      assert.ok(w >= 0.55, `${type} ${q.id} ${w.toFixed(2)} s`);
    }
  }
});

test('clicking without looking no longer keeps a creature from ever striking', () => {
  for (const type of ['garca', 'cinzento', 'mineiro', 'escorio']) {
    const h = field(type, 2);
    h.e.hp = 1e5;
    for (let t = 0; t < 8; t += dt) {
      h.combat.attack();
      h.run(dt, { x: 0, z: 0, look: 0 });
    }
    assert.ok(h.count('hurt') >= 2, `${type} struck ${h.count('hurt')} times in 8 s`);
  }
});

test('but the first blow, a full charge and an ability still break what it was preparing', () => {
  const h = field('cinzento', 1.6);
  h.e.hp = 1e5;
  const prepare = () => Object.assign(h.e, { state: 'windup', time: 0, attack: h.e.def.attacks[0] });
  prepare();
  h.combat.enemies.hurt(h.e, 1, 0, 0, 0, false);
  assert.equal(h.e.state, 'stagger');
  prepare();
  h.combat.enemies.hurt(h.e, 1, 0, 0, 0, false);
  assert.equal(h.e.state, 'windup', 'it holds its ground for a moment');
  h.combat.enemies.hurt(h.e, 1, 0, 0, 0, 2);
  assert.equal(h.e.state, 'stagger');
});

test('nothing shows damage that was not done', () => {
  const h = field('velador', 2.5);
  h.e.state = 'transform';
  h.e.phase = 0;
  h.e.time = 0;
  h.e.hp = h.e.def.hp * 0.5;
  h.combat.attack();
  h.run(0.4);
  assert.equal(h.count('dealt'), 0);
  assert.equal(h.count('immune'), 1);
});

test('the shield goes up as soon as a blow has been given', () => {
  const h = field('pedregao', 60);
  h.combat.attack();
  h.run(ACTIONS.slash1.free / COMBAT.tempo + 2 * dt, still, { block: true });
  assert.equal(h.combat.blocking, true);
});

test('however many there are, only three prepare a blow at the same time', () => {
  const h = field('garranho', 3);
  const { list } = h.combat.enemies;
  const many = list.filter((q) => q.type === 'garranho').slice(0, 9);
  many.forEach((o, i) => {
    Object.assign(o, { alive: true, gone: false, active: true, hp: 1e5, group: `g${i}`, state: 'chase', rest: 0 });
    o.home.x = o.pos.x = 1.6 + Math.sin(i * 0.7) * 3;
    o.home.z = o.pos.z = 5 + Math.cos(i * 0.7) * 3;
    o.yaw = angleDelta(0, i * 0.7 + Math.PI);
  });
  h.game.attributes.hp = h.game.attributes.maxHp = 1e5;
  let most = 0;
  for (let t = 0; t < 8; t += dt) {
    h.run(dt);
    most = Math.max(most, many.filter((o) => o.state === 'windup' || o.state === 'strike').length);
  }
  assert.ok(most >= 2 && most <= AI.atOnce, `${most} at once`);
});

test('what each blow is gets told: from behind, after a dodge, blocked, dodged', () => {
  const kinds = (h) => h.log.filter(([n]) => n === 'dealt').map((l) => l[3]);
  const h = field('pedregao', 1.7, 'ladino');
  h.combat.enemies.stagger(h.e, 60);
  h.e.yaw = 0; // its back to the player
  h.combat.attack();
  h.run(0.3);
  assert.deepEqual(kinds(h), ['back']);
  h.combat.opening = COMBAT.evade.time;
  h.combat.attack();
  h.run(0.3);
  assert.equal(kinds(h).at(-1), 'critical');
});

test('the veil of the Rogue does not heal whoever was already hurt', () => {
  const h = field('garca', 4, 'ladino');
  Object.assign(h.e, { state: 'chase', hp: 30, rest: 5 });
  h.game.usePower('R');
  h.run(4);
  assert.equal(h.e.hp, 30);
  h.combat.enemies.reset(h.e);
  assert.equal(h.e.hp, h.e.def.hp);
});

test('an arrow points at what is about to strike out of the picture, and only at that', () => {
  const h = field('garranho', 2);
  const out = Array.from({ length: THREATS.most }, () => ({}));
  const find = (seen) => findThreats(out, h.combat.enemies.list, h.combat.projectiles.list, h.player.pos, () => seen);
  assert.equal(find(false), 0);
  Object.assign(h.e, { state: 'windup', time: h.e.attack.windup / 2 });
  assert.equal(find(true), 0);
  assert.equal(find(false), 1);
  assert.ok(Math.abs(out[0].yaw) < 0.1 && Math.abs(out[0].full - 0.5) < 0.05);
  h.e.pos.z += 30;
  assert.equal(find(false), 0, 'too far to matter');
});
