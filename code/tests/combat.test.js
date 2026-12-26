import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { KINDS } from '../src/combat/damageNumbers.js';
import { STATUSES } from '../src/combat/statusEffects.js';
import { ACTIONS, ATTRIBUTES, COMBAT, PHYSICS, PLAYER } from '../src/config.js';
import { ZONE_IDS } from '../src/data/zoneConnections.js';
import { AI, ENEMIES, SPAWNS } from '../src/enemies/enemyData.js';
import { STORY_FLAGS } from '../src/narrative/storyFlags.js';
import { groundHeight, riverDistance, slopeAt } from '../src/world/ground.js';
import { createHeadless } from './helpers.js';
import { duel } from './duels.js';

const dt = PHYSICS.step;
const still = { x: 0, z: 0 };
/** The middle of the last room of each dungeon: dry, flat and with nothing that hurts by itself. */

test('creatures start on free ground, away from the village and the water', () => {
  const { game, world } = createHeadless();
  const residents = game.combat.enemies.list.filter((e) => !e.spare);
  assert.equal(residents.length, SPAWNS.reduce((n, s) => n + s.count, 0));
  for (const e of residents) {
    assert.ok(!world.resolve({ x: e.pos.x, z: e.pos.z }, still, e.def.radius), `${e.type} ${e.group} inside something`);
    assert.ok(Math.hypot(e.pos.x, e.pos.z) > 45, `${e.type} too close to the village`);
    assert.ok(riverDistance(e.pos.x, e.pos.z) > 4);
  }
});

test('three clicks make a combo of three, and the last one hits hardest', () => {
  const { combat, e, run, log } = duel('pedregao');
  const taken = [];
  e.state = 'stagger';
  e.stun = 60;
  for (let i = 0; i < 3; i++) {
    const before = e.hp;
    combat.attack();
    run(0.3 / COMBAT.tempo);
    if (i === 2) run(0.3 / COMBAT.tempo);
    taken.push(before - e.hp);
  }
  assert.deepEqual(log.filter(([n]) => n === 'swing').map(([, i]) => i), [0, 1, 2]);
  assert.ok(taken[0] > 9 && taken[2] > taken[0] * 1.5, `${taken}`);
});

test('a click during a strike is remembered, not lost', () => {
  const { combat, run, log } = duel('garranho');
  combat.attack();
  run(0.12 / COMBAT.tempo);
  combat.attack();
  run(0.3 / COMBAT.tempo);
  assert.equal(log.filter(([n]) => n === 'swing').length, 2);
});

test('the blade is heard once, just before it can hit, and never when the blow was stopped before', () => {
  for (let i = 0; i < 3; i++) {
    const { combat, game, log } = duel('pedregao', 2.2); // the third one takes longer
    for (let k = 0; k < i; k++) { combat.attack(); for (let n = 0; n < 17 / COMBAT.tempo; n++) game.step(dt, still, false, false); }
    log.length = 0;
    combat.attack();
    let heard = null;
    for (let n = 0; n < 40; n++) {
      game.step(dt, still, false, false);
      const now = log.filter(([w]) => w === 'swing').length;
      assert.ok(now < 2, 'heard twice');
      if (now === 1 && heard === null) heard = game.actions.time;
      if (heard === null) assert.equal(log.filter(([w]) => w === 'hit').length, 0, 'it hit before it was heard');
    }
    const { hit } = ACTIONS[COMBAT.swings[i].action];
    assert.ok(heard >= hit - COMBAT.swish && heard < hit + dt, `blow ${i + 1} heard at ${heard}`);
  }
  const stops = {
    hurt: (h) => h.combat.damage(5, h.player.pos.x, h.player.pos.z + 1, null),
    roll: (h) => h.combat.dodge(),
    death: (h) => h.combat.damage(1e4, 0, 0, null),
  };
  for (const [how, stop] of Object.entries(stops)) {
    const h = duel('garranho', 3);
    h.combat.attack();
    h.run(dt * 2);
    assert.equal(h.game.actions.name, 'slash1');
    stop(h);
    h.run(0.6);
    assert.equal(h.log.filter(([n]) => n === 'swing').length, 0, `heard after ${how}`);
  }
});

test('a blow in the air keeps the jump going', () => {
  const { game, player } = createHeadless({ peaceful: true });
  const run = { x: 0, z: -1 };
  for (let i = 0; i < 20; i++) game.step(dt, run, false, false);
  game.step(dt, run, false, true);
  game.combat.attack();
  for (let i = 0; i < 10; i++) game.step(dt, run, false, false);
  assert.equal(game.actions.name, 'slash1');
  assert.equal(player.grounded, false);
  assert.ok(Math.hypot(player.vel.x, player.vel.z) > PLAYER.runSpeed * 0.95);
});

test('rolling avoids damage at the right moment and costs vigour', () => {
  const { combat, game, run } = duel('garranho');
  combat.dodge();
  run(0.1);
  assert.equal(combat.damage(20, 0, 0, null), 'dodged');
  assert.equal(game.attributes.hp, game.attributes.maxHp);
  assert.ok(game.attributes.vigor < ATTRIBUTES.maxVigor - COMBAT.dodge.vigor + 1);
  run(0.5);
  assert.equal(combat.damage(20, 0, 0, null), 'hurt');
  game.attributes.vigor = 3;
  run(0.4);
  const { x } = game.combat.target.pos;
  combat.dodge();
  game.attributes.vigor = 3;
  run(dt);
  assert.notEqual(game.actions.name, 'roll', 'no roll without vigour');
  assert.ok(Number.isFinite(x));
});

test('shield: reduces damage from the front only; a good parry staggers', () => {
  const { combat, game, player } = duel('pedregao');
  const front = (d) => [player.pos.x + Math.sin(player.yaw) * d, player.pos.z + Math.cos(player.yaw) * d];
  const hold = (s) => { for (let i = 0; i < s / dt; i++) game.step(dt, still, false, false, true); };
  const foe = combat.enemies.list.find((q) => q.alive);
  foe.state = 'stagger';
  foe.stun = 60;
  hold(0.1);
  assert.equal(combat.damage(30, ...front(2), foe), 'parried');
  const whole = game.attributes.maxHp;
  assert.equal(game.attributes.hp, whole);
  assert.ok(game.attributes.vigor > 90);
  hold(0.6);
  assert.equal(combat.damage(30, ...front(2), foe), 'blocked');
  assert.ok(whole - game.attributes.hp > 9.9 && whole - game.attributes.hp < 11.7, `${game.attributes.hp}`);
  hold(0.6);
  assert.equal(combat.damage(30, ...front(-2), foe), 'hurt');
});

test('the ring of the guardian can be jumped over', () => {
  const { combat, game, player, e } = duel('colosso', 4);
  combat.enemies.stagger(e, 60);
  const attack = ENEMIES.colosso.attacks[1];
  combat.waves.start(e, attack);
  const wave = combat.waves.list[0];
  let jumped = false;
  for (let i = 0; i < 120; i++) {
    const d = Math.hypot(player.pos.x - wave.x, player.pos.z - wave.z);
    const now = !jumped && d - wave.r < 2;
    if (now) jumped = true;
    game.step(dt, still, false, now);
  }
  assert.equal(game.attributes.hp, game.attributes.maxHp);
  combat.waves.start(e, attack);
  for (let i = 0; i < 120; i++) game.step(dt, still, false, false);
  assert.ok(Math.abs(game.attributes.maxHp - game.attributes.hp - attack.damage * ENEMIES.colosso.peril * game.progression.stats.taken) < 1e-6);
});

test('danger grows from land to land, and the great ones have a limit of their own', () => {
  const { valdourado, criptaEclipse, pantano, raizProfanada, planalto, fundicaoObsidiana, picos, bastiaoFrio, cidadelaCinza, boss } = COMBAT.peril;
  const road = [valdourado, criptaEclipse, pantano, planalto, picos, cidadelaCinza];
  for (let i = 1; i < road.length; i++) assert.ok(road[i] > road[i - 1]);
  assert.ok(raizProfanada > pantano && fundicaoObsidiana > planalto && bastiaoFrio > picos);
  assert.ok(boss < criptaEclipse && ENEMIES.general.peril <= 1); // the fights of the great ones are long: some have a limit below it
  for (const zone of Object.values(ZONE_IDS)) if (zone !== ZONE_IDS.FENDA_ABISMO) assert.ok(COMBAT.peril[zone] >= 1, zone); // nobody has built the Rift yet
});

test('falling: back in the village with full health and everything carried', () => {
  const { combat, game, player, run, log } = duel('garranho');
  game.gain('ferro', 3);
  combat.damage(500, 0, 0, null);
  run(1);
  assert.equal(game.attributes.hp, 0);
  run(1.4);
  assert.ok(log.some(([n]) => n === 'revived'));
  const stone = game.waystones.find((w) => w.id === 'vila');
  assert.ok(Math.hypot(player.pos.x - stone.x, player.pos.z - stone.z) < 3.6, 'by the Waystone of the village');
  assert.deepEqual([game.attributes.hp, game.inventory.count('ferro')], [game.attributes.maxHp, 3]);
});

test('a chase never stacks bodies nor crosses walls or rivers, and everyone goes home', () => {
  const { game, player, world, run } = createHeadless();
  const { list } = game.combat.enemies;
  for (const spawn of SPAWNS) {
    const group = list.filter((e) => e.group === spawn.group);
    const { x, z } = group[0].home;
    player.teleport(x + 7, z + 1);
    world.resolve(player.pos, player.vel, PLAYER.radius);
    let angle = 0;
    for (let i = 0; i < 60 * 12; i++) {
      game.attributes.restore();
      angle += 0.012;
      game.step(dt, { x: Math.sin(angle), z: Math.cos(angle) }, i % 200 < 120, false);
      if (i % 6) continue;
      for (const e of list) {
        if (!e.alive || !e.active) continue;
        const where = `${e.type} ${e.group} (${e.state}) at ${e.pos.x.toFixed(1)}, ${e.pos.z.toFixed(1)}`;
        assert.ok(Number.isFinite(e.pos.x + e.pos.y + e.yaw), where);
        assert.ok(riverDistance(e.pos.x, e.pos.z) > 3.2 || groundHeight(e.pos.x, e.pos.z) > -0.2, `in the water: ${where}`);
        for (const c of world.solids.cell(e.pos.x, e.pos.z)) if (c.type === 'circle' && !c.off) assert.ok(Math.hypot(e.pos.x - c.x, e.pos.z - c.z) > c.r + e.def.radius - 0.35, `inside ${c.kind}: ${where}`);
        for (const o of list) if (o.id > e.id && o.alive && o.active) assert.ok(Math.hypot(o.pos.x - e.pos.x, o.pos.z - e.pos.z) > (o.def.radius + e.def.radius) * 0.6, `stacked: ${where}`);
      }
    }
    // Out of reach but close enough to keep them awake.
    player.teleport(x + (x > 0 ? -1 : 1) * (AI.wake - 12), z);
    run(28);
    for (const e of group) if (e.active) assert.ok(Math.hypot(e.pos.x - e.home.x, e.pos.z - e.home.z) < e.def.patrol + 2.5, `${e.type} ${e.group} did not go home (${e.state})`);
  }
});

test('whoever is shot at the edge of its ground does not mend until left alone', () => {
  const { game, player, run } = createHeadless();
  const { enemies } = game.combat;
  const e = enemies.list.find((q) => q.type === 'colosso');
  const { x, z } = e.home;
  player.teleport(x + 8, z);
  run(0.2);
  e.pos.x = x + e.def.leash + 1;
  player.teleport(x + e.def.leash + 9, z);
  enemies.hurt(e, 60, player.pos.x, z, 0);
  let left = e.hp;
  for (let i = 0; i < 6; i++) {
    run(1);
    assert.ok(e.hp <= left, `it mended with the arrow still in it (${e.state})`);
    enemies.hurt(e, 10, player.pos.x, z, 0);
    left = e.hp;
  }
  player.teleport(x + 45, z);
  run(AI.sore + 6);
  assert.ok(e.hp > left, 'left alone, it does');
});

test('creatures come back only when nobody is near; the guardian never does', () => {
  const { game, player, run } = createHeadless();
  const { enemies } = game.combat;
  const small = enemies.list.find((e) => e.type === 'garranho');
  const boss = enemies.list.find((e) => e.type === 'colosso');
  player.teleport(small.home.x + 20, small.home.z);
  enemies.hurt(small, 1e4, 0, 0, 1);
  enemies.hurt(boss, 1e5, 0, 0, 1);
  small.respawn = 1;
  run(2);
  assert.equal(small.alive, false);
  player.teleport(0, 0);
  run(2);
  assert.equal(small.alive, true);
  run(5);
  assert.equal(boss.alive, false);
});

test('every creature reaches a player who stands anywhere on open ground around its post', () => {
  const { game, player, world } = createHeadless();
  const { enemies } = game.combat;
  let total = 0;
  for (const spawn of SPAWNS) {
    const e = enemies.list.find((q) => q.group === spawn.group);
    for (const o of enemies.list) { o.alive = o === e; o.respawn = Infinity; }
    let tried = 0;
    let reached = 0;
    for (let k = 0; k < 8; k++) {
      enemies.reset(e);
      const x = e.home.x + Math.sin((k / 8) * Math.PI * 2) * 7;
      const z = e.home.z + Math.cos((k / 8) * Math.PI * 2) * 7;
      if (world.resolve({ x, z }, still, 0.5)) continue;
      // Only where the ground between them is continuous.
      let open = world.clear(e.home.x, e.home.z, x, z, e.pos.y + 0.5);
      for (let t = 0; t <= 1; t += 0.05) if (slopeAt(e.home.x + (x - e.home.x) * t, e.home.z + (z - e.home.z) * t) > 1) open = false;
      if (!open) continue;
      tried++;
      player.teleport(x, z);
      e.state = 'chase';
      game.attributes.restore();
      for (let i = 0; i < 60 * 12 && game.attributes.hp === game.attributes.maxHp; i++) game.step(dt, still, false, false);
      if (game.attributes.hp < game.attributes.maxHp) reached++;
    }
    assert.equal(reached, tried, `${e.type} ${spawn.group}`);
    total += tried;
  }
  assert.ok(total > 50, `${total}`);
});

test('every kind of damage has a number of its own on the screen', () => {
  const kinds = new Set([...STATUSES, 'heal']);
  for (const file of ['combat', 'powers', 'lingering']) {
    const code = readFileSync(new URL(`../src/combat/${file}.js`, import.meta.url), 'utf8');
    for (const [, rest] of code.matchAll(/events\.dealt\((.*)\);/g)) for (const [, kind] of rest.matchAll(/'([a-z]+)'/g)) kinds.add(kind);
  }
  assert.ok(kinds.size >= 8, [...kinds].join());
  for (const kind of kinds) {
    assert.match(KINDS[kind]?.[0] ?? kind, /^#[0-9a-f]{6}$/);
    assert.ok(KINDS[kind][1] > 0.2, kind);
  }
});

test('a creature that gives up close to home is whole again soon, and does not stay hurt', () => {
  const { game, player, run } = createHeadless();
  const { enemies } = game.combat;
  const e = enemies.list.find((o) => o.type === 'pedregao' && !o.spare);
  player.teleport(e.pos.x, e.pos.z + 40, 0);
  run(0.2);
  e.hp = e.def.hp * 0.3;
  assert.equal(e.state, 'idle');
  run(3.2);
  assert.equal(e.hp, e.def.hp);
});

test('whoever throws things gives up when nothing it throws can arrive', () => {
  const h = createHeadless();
  const { game, player } = h;
  game.flags.set(STORY_FLAGS.ACT1_M1_CLEARED);
  game.flags.swear('ordem');
  game.go('valdourado_to_planalto');
  h.run(0.3);
  const { list } = game.combat.enemies;
  const e = list.find((o) => o.type === 'candeia');
  for (const o of list) if (o !== e) Object.assign(o, { alive: false, gone: true, respawn: Infinity });
  // Under the wall of the Observatory, where the lantern sees the player and the rock is between them.
  const [x, z] = [-5 + Math.sin((10 / 16) * Math.PI * 2) * 6, -1907 + Math.cos((10 / 16) * Math.PI * 2) * 6];
  Object.assign(e.home, { x: -5, z: -1907 });
  Object.assign(e.pos, { x: -5, z: -1907 });
  Object.assign(e, { state: 'chase', time: 0, stuck: 0, nearest: Infinity, rest: 0 });
  player.teleport(x, z, 0);
  let run = 0;
  let longest = 0;
  for (let i = 0; i < 60 * 40; i++) {
    h.run(1 / 60);
    player.pos.x = x;
    player.pos.z = z;
    game.attributes.restore();
    run = game.combat.enemies.hunting ? run + 1 / 60 : 0;
    longest = Math.max(longest, run);
  }
  assert.ok(longest < 20, `${longest.toFixed(1)} s of a chase that leads nowhere`);
});

test('two dodges can follow one another; the third waits until one is back, and they come back one at a time', () => {
  const { combat, game, log, run } = duel('garranho');
  const { charges, rest } = COMBAT.dodge;
  const once = () => {
    game.attributes.vigor = game.attributes.maxVigor;
    game.attributes.hp = game.attributes.maxHp;
    const before = game.actions.count;
    combat.dodge();
    run(0.7);
    return game.actions.count > before && log.filter(([n]) => n === 'rolled').length;
  };
  for (let i = 1; i <= charges; i++) assert.equal(once(), i);
  assert.equal(combat.dodges.left, 0);
  const denied = () => log.filter(([n, key]) => n === 'denied' && key === 'dodge').length;
  once();
  assert.equal(log.filter(([n]) => n === 'rolled').length, charges, 'the third does not go out');
  assert.equal(denied(), 1, 'and it says so');
  run(rest - combat.dodges.wait > 0 ? combat.dodges.wait + 0.05 : rest);
  assert.equal(combat.dodges.left, 1, 'one is back');
  run(rest + 0.05);
  assert.equal(combat.dodges.left, charges, 'and then the other');
  assert.equal(combat.dodges.wait, 0);
  combat.dodge();
  run(0.1);
  combat.reset();
  assert.equal(combat.dodges.left, charges, 'whole again after falling or loading');
});
