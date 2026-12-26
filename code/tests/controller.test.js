// How the character moves: speeds, how fast it answers, the air, where it faces.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { COMBAT, PHYSICS, PLAYER, POINTER } from '../src/config.js';
import { createCollisionWorld, box } from '../src/core/collision.js';
import { angleDelta } from '../src/core/math.js';
import { createInput } from '../src/core/input.js';
import { createController } from '../src/player/controller.js';
import { createHeadless } from './helpers.js';

const dt = PHYSICS.step;
const flat = () => 0;
const empty = { resolve() {} };
const O = { x: 0, z: 0 };
const [N, S, E, W] = [{ x: 0, z: -1 }, { x: 0, z: 1 }, { x: 1, z: 0 }, { x: -1, z: 0 }];
const d = Math.SQRT1_2;
const NORTH = Math.PI; // the yaw that looks north
const near = (a, b, by, what) => assert.ok(Math.abs(a - b) <= by, `${what}: ${a} instead of ${b}`);
const speedOf = (p) => Math.hypot(p.vel.x, p.vel.z);

function runner({ world = empty, ground = flat, yaw = NORTH } = {}) {
  const player = createController(world, ground);
  player.teleport(0, 0, yaw);
  const go = (seconds, wish = O, { slow = false, jump = false } = {}) => {
    for (let i = 0; i < Math.round(seconds / dt); i++) player.step(dt, wish, slow, jump && i === 0);
  };
  return { player, go };
}
/** Milliseconds until `done`. */
function until(player, wish, done, slow = false) {
  for (let i = 1; i < 120; i++) {
    player.step(dt, wish, slow, false);
    if (done()) return i * dt * 1000;
  }
  return Infinity;
}

test('facing ahead: forwards and sideways at a run, diagonals no faster, backwards slower', () => {
  const ways = [[N, 1], [E, 1], [W, 1], [{ x: d, z: -d }, 1], [{ x: -d, z: -d }, 1], [S, 0.64], [{ x: d, z: d }, 0.64], [{ x: -d, z: d }, 0.64]];
  for (const [wish, part] of ways) {
    const { player, go } = runner();
    player.face = NORTH;
    go(1, wish);
    near(player.speed, PLAYER.runSpeed * part, PLAYER.runSpeed * 0.01, `speed towards ${wish.x}, ${wish.z}`);
    near(angleDelta(player.yaw, NORTH), 0, 1e-6, 'it stopped facing ahead');
    go(1, wish, { slow: true });
    near(player.speed, PLAYER.walkSpeed, 0.01, `walking towards ${wish.x}, ${wish.z}`);
  }
});

test('without the right button it turns to where it runs, at the same speed every way', () => {
  for (const wish of [N, S, E, W, { x: d, z: d }, { x: -d, z: -d }]) {
    const { player, go } = runner();
    go(0.5, wish);
    near(player.speed, PLAYER.runSpeed, 0.01, 'speed');
    near(angleDelta(player.yaw, Math.atan2(wish.x, wish.z)), 0, 1e-6, 'yaw');
  }
});

test('starting, stopping and turning take a few hundredths of a second', () => {
  const { player, go } = runner();
  assert.ok(until(player, N, () => player.speed > 0) <= 17, 'it moves in the very first step');
  go(1, N);
  const start = runner().player;
  assert.ok(until(start, N, () => start.speed > PLAYER.runSpeed * 0.9) <= 70);
  assert.ok(until(player, O, () => player.speed < 0.3) <= 80);
  go(1, N);
  assert.ok(until(player, E, () => player.vel.x > PLAYER.runSpeed * 0.9 && Math.abs(player.vel.z) < 1) <= 100);
  go(1, N);
  assert.ok(until(player, S, () => player.vel.z > PLAYER.runSpeed * 0.9) <= 120);
  const turned = runner().player;
  assert.ok(until(turned, S, () => Math.abs(angleDelta(turned.yaw, 0)) < 0.05) <= 200, 'half a turn');
});

test('the mouse is followed exactly, at any speed a hand turns it', () => {
  const { player } = runner();
  let look = NORTH;
  for (let i = 0; i < 120; i++) {
    look += 8 * dt;
    player.face = look;
    player.step(dt, N, false, false);
    assert.ok(Math.abs(angleDelta(player.yaw, look)) < 1e-6, `behind by ${angleDelta(player.yaw, look)}`);
  }
});

test('pressing and letting go of the right button in the middle of a run never makes it jump', () => {
  const { player, go } = runner();
  go(0.5, E);
  let last = player.yaw;
  let slowest = Infinity;
  for (let i = 0; i < 120; i++) {
    player.face = i % 60 < 30 ? NORTH : null;
    player.step(dt, E, false, false);
    assert.ok(Math.abs(angleDelta(last, player.yaw)) < 0.45, `turns ${angleDelta(last, player.yaw)} in one step`);
    last = player.yaw;
    slowest = Math.min(slowest, player.speed);
  }
  near(slowest, PLAYER.runSpeed, 0.01, 'speed');
});

test('a jump keeps the run, without keys and with the body turning; landing does not stop it', () => {
  const fly = (wish, turn = 0) => {
    const { player, go } = runner();
    go(0.5, N);
    go(dt, N, { jump: true });
    let time = 0;
    let least = Infinity;
    while (!player.grounded) {
      if (turn) player.face = NORTH + turn * (time += dt);
      player.step(dt, wish, false, false);
      least = Math.min(least, speedOf(player));
    }
    return { player, go, least };
  };
  const free = fly(O);
  near(free.least, PLAYER.runSpeed, 1e-6, 'speed in the air');
  near(free.player.vel.z, -PLAYER.runSpeed, 1e-6, 'direction');
  const turning = fly(O, 3);
  near(turning.player.vel.z, -PLAYER.runSpeed, 1e-6, 'direction while turning');
  assert.ok(Math.abs(angleDelta(turning.player.yaw, NORTH)) > 1.5, 'the body turns in the air');
  const held = fly(N);
  for (let i = 0; i < 20; i++) {
    held.go(dt, N);
    near(held.player.speed, PLAYER.runSpeed, 1e-6, 'after landing');
  }
  // Little control: the keys bend the flight, and never turn it around.
  const back = fly(S);
  assert.ok(back.player.vel.z < -2 && back.player.vel.z > -PLAYER.runSpeed + 1.5, `${back.player.vel.z}`);
  const { player, go } = runner();
  go(dt, O, { jump: true });
  while (!player.grounded) player.step(dt, N, false, false);
  assert.ok(player.vel.z < -1.5 && player.vel.z > -4, `from standing ${player.vel.z}`);
});

test('slopes: the same speed up and down, and none up a cliff', () => {
  for (const slope of [0.3, 0.8, 1.1]) {
    for (const wish of [N, S, E]) {
      const { player, go } = runner({ ground: (x, z) => -z * slope });
      go(1, wish);
      near(player.speed, PLAYER.runSpeed, 0.01, `on ${slope}`);
      assert.ok(player.grounded, `leaves the ground on ${slope}`);
    }
  }
  const cliff = runner({ ground: (x, z) => -z * 2 });
  cliff.go(1, N);
  assert.ok(cliff.player.pos.z > 0, 'it climbed a cliff');
  const still = runner({ ground: (x, z) => -z * 2 });
  still.go(1);
  assert.ok(still.player.pos.z > 2, 'it stood on a cliff');
});

test('walls: it slides along them, and turning away is as quick as ever', () => {
  const world = createCollisionWorld([box(0, -2, 30, 0.5)]);
  const { player, go } = runner({ world });
  player.teleport(-8, 0, NORTH);
  go(1.5, { x: d, z: -d });
  near(player.pos.z, -1.5 + PLAYER.radius, 0.02, 'distance to the wall');
  near(player.vel.x, PLAYER.runSpeed * d, 0.05, 'along the wall');
  go(1, N);
  assert.ok(player.speed < 0.05, 'it trembles against the wall');
  assert.ok(until(player, S, () => player.speed > PLAYER.runSpeed * 0.9) <= 90);
});

test('the same run at 30, 60 and 144 frames per second', () => {
  const ends = [30, 60, 144].map((fps) => {
    const { player } = runner();
    let left = 0;
    for (let i = 0; i < fps * 3; i++) {
      left += 1 / fps;
      const t = i / fps;
      const wish = t < 1 ? N : t < 2 ? { x: d, z: d } : W;
      while (left >= dt - 1e-9) {
        player.face = t < 1.5 ? NORTH : null;
        player.step(dt, wish, false, false);
        left -= dt;
      }
    }
    player.interpolate(left / dt);
    return { ...player.view };
  });
  for (const e of ends) {
    near(e.x, ends[1].x, 0.12, 'x');
    near(e.z, ends[1].z, 0.12, 'z');
    near(angleDelta(e.yaw, ends[1].yaw), 0, 0.02, 'yaw');
  }
});

test('in the game: facing ahead with the right button, and the locked enemy whatever the button', () => {
  const { game, player, run } = createHeadless();
  const e = game.combat.enemies.list.find((q) => q.type === 'colosso');
  for (const o of game.combat.enemies.list) if (o !== e) { o.alive = false; o.respawn = Infinity; }
  run(0.5, { ...E, look: NORTH });
  near(angleDelta(player.yaw, NORTH), 0, 1e-6, 'looking');
  near(player.speed, PLAYER.runSpeed, 0.01, 'sideways');
  run(0.5, E);
  near(angleDelta(player.yaw, Math.PI / 2), 0, 1e-6, 'running');
  // Around the enemy, always turned to it.
  player.teleport(e.pos.x, e.pos.z + 7, NORTH);
  e.stun = 60;
  e.state = 'stagger';
  run(dt); // it wakes up
  game.combat.lock.next(NORTH);
  assert.equal(game.combat.lock.target, e);
  for (let i = 0; i < 90; i++) {
    game.step(dt, i < 45 ? E : { ...S, look: 0 }, false, false);
    if (i > 5) near(angleDelta(player.yaw, Math.atan2(e.pos.x - player.pos.x, e.pos.z - player.pos.z)), 0, 0.03, `facing it at step ${i}`);
  }
  near(speedOf(player), PLAYER.backSpeed, 0.2, 'backing away from it');
});

test('a blow goes where the player looks, even while running sideways', () => {
  const { game, player, run } = createHeadless({ peaceful: true });
  run(0.4, { ...E, look: NORTH });
  game.combat.attack();
  run(0.2, { ...E, look: NORTH });
  assert.equal(game.actions.name, 'slash1');
  near(angleDelta(player.yaw, NORTH), 0, 0.01, 'the blow');
  // With free hands again, it goes on running at once.
  run(0.35 / COMBAT.tempo - 0.2, { ...E, look: NORTH });
  assert.ok(player.vel.x > PLAYER.runSpeed * 0.9, `${player.vel.x}`);
});

/** The input, with a window that only keeps the listeners. */
function keyboard(lock = null) {
  const heard = {};
  const listen = (type, f) => { (heard[type] ??= []).push(f); };
  const element = { addEventListener: listen, setPointerCapture() {}, classList: { add() {}, remove() {} } };
  const page = { addEventListener: listen, hidden: false };
  const before = { window: globalThis.window, document: globalThis.document };
  globalThis.window = { addEventListener: listen };
  globalThis.document = page;
  lock?.(element, page);
  const input = createInput(element, lock ? () => lock.clock : undefined);
  Object.assign(globalThis, before);
  input.enabled = input.started = true;
  const send = (type, e) => heard[type].forEach((f) => f({ type, preventDefault() {}, repeat: false, pointerId: 1, clientX: 0, clientY: 0, ...e }));
  const press = (code) => send('keydown', { code });
  const release = (code) => send('keyup', { code });
  const read = () => {
    input.read();
    return [input.x, input.z];
  };
  return { input, send, press, release, read };
}

test('Num Lock or Z runs on its own until pressed again, W, S or a window', () => {
  const { input, press, release, read } = keyboard();
  const tap = (code) => { press(code); release(code); };
  for (const auto of ['NumLock', 'KeyZ']) {
  tap(auto);
  assert.deepEqual(read(), [0, 1]);
  press('KeyD');
  assert.deepEqual(read(), [1, 1], 'it can still be steered');
  release('KeyD');
  tap(auto);
  assert.deepEqual(read(), [0, 0]);
  for (const stop of ['KeyW', 'KeyS']) {
    tap(auto);
    press(stop);
    assert.deepEqual(read(), [0, stop === 'KeyW' ? 1 : -1]);
    release(stop);
    assert.deepEqual(read(), [0, 0], stop);
  }
  tap(auto);
  input.clear(); // what every window does
  assert.deepEqual(read(), [0, 0]);
  }
});

test('the right button turns the character, and the left one still attacks meanwhile', () => {
  const { input, send, read } = keyboard();
  let blows = 0;
  let turned = 0;
  input.onAttack = () => blows++;
  input.onOrbit = (x) => { turned += x; };
  send('pointerdown', { button: 2, buttons: 2 });
  read();
  assert.equal(input.turning, true);
  send('pointermove', { button: 0, buttons: 3 }); // the left one arrives as a movement
  send('pointermove', { button: -1, buttons: 3, clientX: 30 });
  read();
  assert.deepEqual([blows, turned, input.hold, input.turning, input.z], [1, 30, true, true, 0], 'both buttons do not run');
  send('pointermove', { button: 2, buttons: 1 });
  read();
  assert.deepEqual([input.turning, input.hold], [false, true]);
});

/** A browser that holds the mouse: `answer` is what it says to each request ('yes', 'no', 'throw' or 'later'). */
function locking(answer = 'yes') {
  const browser = (element, page) => {
    Object.assign(browser, { element, page });
    page.pointerLockElement = null;
    page.exitPointerLock = () => {
      browser.exits++;
      page.pointerLockElement = null;
      browser.changed();
    };
    element.setPointerCapture = () => {
      if (page.pointerLockElement) throw new Error('InvalidStateError');
      browser.captures++;
    };
    element.requestPointerLock = () => {
      browser.asked++;
      if (browser.answer === 'throw') throw new Error('NotSupportedError');
      if (browser.answer === 'no') return { catch: (f) => f(new Error('denied')) };
      if (browser.answer === 'yes') browser.grant();
      return undefined; // Safari gives no promise
    };
  };
  return Object.assign(browser, { answer, clock: 10000, asked: 0, exits: 0, captures: 0, changed: () => {}, grant() {
    browser.page.pointerLockElement = browser.element;
    browser.changed();
  } });
}
function held(answer) {
  const browser = locking(answer);
  const k = keyboard(browser);
  browser.changed = () => k.send('pointerlockchange', {});
  const turned = [];
  k.input.onOrbit = (x, y) => turned.push([x, y]);
  const drag = (x, more = {}) => k.send('pointermove', { button: -1, buttons: 2, clientX: x, ...more });
  return { ...k, browser, turned, drag, locked: () => browser.page.pointerLockElement !== null };
}

test('dragging with the right button holds the mouse in the picture, and a mere click never does', () => {
  const { input, send, drag, browser, turned, locked, read } = held();
  send('pointerdown', { button: 2, buttons: 2 });
  drag(POINTER.after - 2);
  send('pointerup', { button: 2, buttons: 0 });
  assert.deepEqual([browser.asked, locked()], [0, false], 'a click with a tremor');

  send('pointerdown', { button: 2, buttons: 2, clientX: 100 });
  drag(100 + POINTER.after + 4);
  assert.deepEqual([browser.asked, locked()], [1, true]);
  send('lostpointercapture', {}); // what taking the lock does to the capture
  read();
  assert.equal(input.turning, true, 'the drag goes on');
  turned.length = 0;
  drag(110, { movementX: 900, movementY: -900 }); // the first one after the lock can be a jump
  drag(110, { movementX: 12, movementY: -5 });
  drag(110, { movementX: 5000, movementY: -5000 });
  assert.deepEqual(turned, [[12, -5], [POINTER.most, -POINTER.most]], 'by how far the mouse moved, never a wild jump');

  let blows = 0;
  input.onAttack = () => blows++;
  send('pointermove', { button: 0, buttons: 3 }); // the left button, while held: asking to capture would throw
  read();
  assert.deepEqual([blows, input.hold, input.turning], [1, true, true]);
  send('pointermove', { button: 0, buttons: 2 });

  send('pointerup', { button: 2, buttons: 0 });
  read();
  assert.deepEqual([locked(), browser.exits, input.turning], [false, 1, false], 'the cursor is back when the button goes up');
});

test('the mouse is let go by a window, by leaving the page and by Escape, and is not asked for again at once', () => {
  for (const leave of ['clear', 'blur', 'visibilitychange']) {
    const { input, send, drag, browser, locked, read } = held();
    send('pointerdown', { button: 2, buttons: 2 });
    drag(40);
    assert.ok(locked(), leave);
    if (leave === 'clear') input.clear();
    else {
      browser.page.hidden = true;
      send(leave, {});
    }
    read();
    assert.deepEqual([locked(), input.turning], [false, false], leave);
    // Too soon: Chrome would refuse.
    send('pointerdown', { button: 2, buttons: 2 });
    drag(90);
    assert.equal(browser.asked, 1, leave);
    send('pointerup', { button: 2, buttons: 0 });
    browser.clock += POINTER.again + 1;
    send('pointerdown', { button: 2, buttons: 2 });
    drag(140);
    assert.deepEqual([browser.asked, locked()], [2, true], leave);
  }

  const { send, drag, browser, turned, locked, read, input } = held();
  send('pointerdown', { button: 2, buttons: 2 });
  drag(40);
  browser.page.pointerLockElement = null; // Escape: the browser takes it back by itself
  browser.changed();
  read();
  assert.deepEqual([input.turning, browser.exits, browser.captures], [true, 0, 2], 'the button is still down: it turns by the cursor, as before');
  turned.length = 0;
  drag(55);
  assert.deepEqual(turned, [[15, 0]]);
  assert.equal(browser.asked, 1, 'not while the player may have wanted the cursor');
  browser.clock += POINTER.wary + 1;
  drag(60);
  assert.ok(locked());
});

test('a browser that refuses to hold the mouse changes nothing', () => {
  for (const answer of ['no', 'throw']) {
    const { send, drag, browser, turned, locked, read, input } = held(answer);
    send('pointerdown', { button: 2, buttons: 2 });
    drag(30);
    drag(50);
    read();
    assert.deepEqual([turned, locked(), input.turning, browser.asked], [[[30, 0], [20, 0]], false, true, 1], answer);
    send('lostpointercapture', {});
    read();
    assert.equal(input.turning, false, 'and losing the capture ends the drag, as it always did');
  }
  // Safari says no with an event.
  const { send, drag, browser, turned, locked } = held('later');
  send('pointerdown', { button: 2, buttons: 2 });
  drag(30);
  send('pointerlockerror', {});
  drag(50);
  assert.deepEqual([turned, locked(), browser.asked], [[[30, 0], [20, 0]], false, 1]);

  // The answer comes after the button went up: given back at once.
  const late = held('later');
  late.send('pointerdown', { button: 2, buttons: 2 });
  late.drag(30);
  late.send('pointerup', { button: 2, buttons: 0 });
  late.browser.grant();
  assert.deepEqual([late.locked(), late.browser.exits], [false, 1]);
});
