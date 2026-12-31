import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PerspectiveCamera, Vector3 } from 'three';
import { CAMERA, LOCK, PHYSICS, PLAYER, WORLD, SETTINGS } from '../src/config.js';
import { createThirdPersonCamera } from '../src/camera/thirdPerson.js';
import { createCollisionWorld } from '../src/core/collision.js';
import { angleDelta } from '../src/core/math.js';
import { createRandom } from '../src/core/random.js';
import { createController } from '../src/player/controller.js';
import { groundHeight } from '../src/world/ground.js';
import { createLayout } from '../src/world/layout.js';

const layout = createLayout();
const world = createCollisionWorld(layout.colliders);

function createSim(w = world, ground = groundHeight) {
  const player = createController(w, ground);
  const camera = new PerspectiveCamera();
  const follow = createThirdPersonCamera(camera, w, ground, player, false, SETTINGS);
  let acc = 0;
  const frame = (dt, wish) => {
    acc += dt;
    while (acc >= PHYSICS.step) {
      player.step(PHYSICS.step, wish, false, false);
      acc -= PHYSICS.step;
    }
    player.interpolate(acc / PHYSICS.step);
    follow.update(dt);
  };
  return { player, camera, follow, frame };
}

test('against somebody very tall it stands further back, and comes home afterwards', () => {
  const { player, camera, follow, frame } = createSim(createCollisionWorld([]), () => 0);
  const still = { x: 0, z: 0 };
  const far = () => Math.hypot(camera.position.x - player.view.x, camera.position.z - player.view.z);
  for (let i = 0; i < 60; i++) frame(1 / 60, still);
  const [usual, height] = [far(), camera.position.y];
  follow.giant = 5.5;
  for (let i = 0; i < 300; i++) frame(1 / 60, still);
  assert.ok(far() > usual + 2 && camera.position.y > height + 0.5, `${usual} to ${far()}`);
  follow.giant = 1.9;
  for (let i = 0; i < 300; i++) frame(1 / 60, still);
  assert.ok(Math.abs(far() - usual) < 0.05);
});

test('no jitter between camera and player when frame times are uneven', () => {
  const empty = createCollisionWorld([]);
  const random = createRandom(5);
  const { player, camera, frame } = createSim(empty, () => 0);
  const wish = { x: 0, z: -1 };
  for (let i = 0; i < 200; i++) frame(1 / 60, wish);
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < 600; i++) {
    frame(random.range(0.004, 0.034), wish);
    const gap = camera.position.z - player.view.z;
    min = Math.min(min, gap);
    max = Math.max(max, gap);
  }
  assert.ok(max - min < 0.002, `gap varies by ${max - min} m`);
});

test('camera ends up in the same place at 30, 60 and 144 FPS', () => {
  const results = [30, 60, 144].map((fps) => {
    const { camera, follow, frame } = createSim(createCollisionWorld([]), () => 0);
    follow.orbit(200, 40);
    follow.zoom(300);
    for (let i = 0; i < fps * 0.5; i++) frame(1 / fps, { x: 0, z: 0 });
    return camera.position.clone();
  });
  assert.ok(results[0].distanceTo(results[1]) < 0.02);
  assert.ok(results[2].distanceTo(results[1]) < 0.02);
});

test('camera never enters the ground, houses or ruin', () => {
  const random = createRandom(77);
  const spots = [[0, 3], [-9, 5], [10, 2], [8, -30], [-13, 9.5], [15, 7.6], [4, -15], [-36, 8], [33, -30], [8, -80], [8, -110], [118, -140], [-24, 12]];
  for (const [x, z] of spots) {
    const { player, camera, follow, frame } = createSim();
    const free = { x, z };
    world.resolve(free, { x: 0, z: 0 }, PLAYER.radius);
    player.teleport(free.x, free.z);
    follow.reset();
    let angle = 0;
    for (let i = 0; i < 60 * 40; i++) {
      if (i % 25 === 0) angle += random.range(-2, 2);
      follow.orbit(random.range(-30, 34), random.range(-14, 14));
      if (i % 90 === 0) follow.zoom(random.range(-900, 1200));
      frame(1 / 60, { x: Math.sin(angle), z: Math.cos(angle) });
      const c = camera.position;
      assert.ok(c.y > groundHeight(c.x, c.z) + 0.15, `under the ground at ${c.x}, ${c.z}`);
      for (const k of layout.colliders) {
      if (k.off) continue;
        if (!k.camera && !k.cameraOnly) continue;
        if (c.y < k.bottom || c.y > k.top) continue;
        const dx = c.x - k.x;
        const dz = c.z - k.z;
        const inside = k.type === 'circle'
          ? Math.hypot(dx, dz) < k.r
          : Math.abs(dx * k.cos - dz * k.sin) < k.hx && Math.abs(dx * k.sin + dz * k.cos) < k.hz;
        assert.ok(!inside, `inside ${k.kind} at ${c.x}, ${c.y}, ${c.z}`);
      }
    }
  }
});

test('zoom stays within limits', () => {
  const { player, camera, follow, frame } = createSim(createCollisionWorld([]), () => -100);
  player.teleport(0, 0);
  follow.reset();
  for (const [delta, expected] of [[1e5, CAMERA.maxDistance], [-1e5, CAMERA.minDistance]]) {
    follow.zoom(delta);
    for (let i = 0; i < 200; i++) frame(1 / 60, { x: 0, z: 0 });
    const v = player.view;
    const d = Math.hypot(camera.position.x - v.x, camera.position.y - v.y - CAMERA.pivotHeight, camera.position.z - v.z);
    assert.ok(Math.abs(d - expected) < 0.01, `${d} instead of ${expected}`);
  }
});

test('no sudden camera jumps on the way from the plaza to the ruin and back', () => {
  const { player, camera, follow, frame } = createSim();
  const points = WORLD.path.points;
  frame(1 / 60, { x: 0, z: 0 });
  const last = camera.position.clone();
  let worst = 0;
  let where;
  for (const [x, z] of [...points, ...[...points].reverse()]) {
    for (let i = 0; i < 600 && Math.hypot(x - player.pos.x, z - player.pos.z) > 0.7; i++) {
      const want = Math.atan2(player.pos.x - x, player.pos.z - z);
      const d = Math.atan2(Math.sin(want - follow.yaw), Math.cos(want - follow.yaw));
      follow.orbit((-d * 0.05) / CAMERA.sensitivity, 0);
      const l = Math.hypot(x - player.pos.x, z - player.pos.z);
      frame(1 / 60, { x: (x - player.pos.x) / l, z: (z - player.pos.z) / l });
      const step = camera.position.distanceTo(last);
      if (step > worst) {
        worst = step;
        where = `${player.pos.x.toFixed(1)}, ${player.pos.z.toFixed(1)}`;
      }
      last.copy(camera.position);
    }
  }
  console.log(`  largest camera step: ${worst.toFixed(2)} m at ${where}`);
  // The way back starts with a half turn, which alone moves the camera 0.8 m per frame.
  assert.ok(worst < 1, `camera jumps ${worst} m at ${where}`);
});

test('sudden camera jumps are rare when wandering around the houses', () => {
  const random = createRandom(31);
  let jumps = 0;
  let frames = 0;
  for (let run = 0; run < 30; run++) {
    const { player, camera, follow, frame } = createSim();
    let angle = random() * 7;
    frame(1 / 60, { x: 0, z: 0 });
    const last = camera.position.clone();
    for (let i = 0; i < 60 * 20; i++) {
      if (i % 50 === 0) angle += random.range(-1.2, 1.2);
      if (Math.hypot(player.pos.x, player.pos.z) > 17) angle = Math.atan2(-player.pos.x, -player.pos.z);
      follow.orbit(Math.sin(i * 0.02 + run) * 5, 0);
      frame(1 / 60, { x: Math.sin(angle), z: Math.cos(angle) });
      if (camera.position.distanceTo(last) > 1) jumps++;
      last.copy(camera.position);
      frames++;
    }
  }
  console.log(`  ${jumps} jumps over 1 m in ${frames / 3600} minutes of play`);
  assert.ok(jumps < (frames / 3600) * 4);
});

test('the camera keeps its distance and height while running, turning around and jumping', () => {
  const { player, camera, frame } = createSim(createCollisionWorld([]), () => 0);
  const v = player.view;
  const place = () => [Math.hypot(camera.position.x - v.x, camera.position.z - v.z), camera.position.y];
  for (let i = 0; i < 60; i++) frame(1 / 60, { x: 0, z: 0 });
  const [far, high] = place();
  let most = 0;
  let sway = 0;
  for (let i = 0; i < 60 * 8; i++) {
    // Half a second each way: forwards, right, left, back, still.
    const way = [[0, -1], [1, 0], [-1, 0], [0, 1], [0, 0]][Math.floor(i / 30) % 5];
    frame(1 / 60, { x: way[0], z: way[1] });
    most = Math.max(most, Math.abs(place()[0] - far));
    sway = Math.max(sway, Math.abs(camera.position.x - v.x));
    assert.ok(Math.abs(place()[1] - high) < 1e-6, 'it goes up or down on flat ground');
  }
  console.log(`  camera: distance changes ${most.toFixed(2)} m, sideways ${sway.toFixed(2)} m`);
  assert.ok(most < 0.17 && sway < 0.17);
  // A jump on the run lands without a bounce.
  player.step(PHYSICS.step, { x: 0, z: -1 }, false, true);
  let lowest = Infinity;
  for (let i = 0; i < 120; i++) {
    frame(1 / 60, { x: 0, z: -1 });
    lowest = Math.min(lowest, camera.position.y);
  }
  assert.equal(player.landings, 1);
  assert.ok(lowest > high - 0.02, `sinks ${high - lowest} m`);
});

test('the mouse turns it with no delay that can be felt', () => {
  const { follow, frame } = createSim(createCollisionWorld([]), () => 0);
  const from = follow.yaw;
  const whole = -200 * CAMERA.sensitivity;
  follow.orbit(200, 0);
  frame(1 / 60, { x: 0, z: 0 });
  assert.ok((follow.yaw - from) / whole > 0.6, 'most of it in the first frame');
  frame(1 / 60, { x: 0, z: 0 });
  frame(1 / 60, { x: 0, z: 0 });
  assert.ok((follow.yaw - from) / whole > 0.94, 'and the rest in the next two');
});

test('it never turns on its own while the player is turning it, not even locked on', () => {
  const { player, follow, frame } = createSim(createCollisionWorld([]), () => 0);
  follow.focus = { x: player.pos.x + 6, y: 1, z: player.pos.z };
  follow.held = true;
  const { yaw } = follow;
  for (let i = 0; i < 60; i++) frame(1 / 60, { x: 0, z: -1 });
  assert.equal(follow.yaw, yaw);
  follow.held = false;
  for (let i = 0; i < 60 * (6 / LOCK.pull); i++) frame(1 / 60, { x: 0, z: 0 });
  assert.ok(Math.abs(Math.sin((follow.yaw - yaw) / 2)) > 0.2, 'then it goes back behind the player');
});

test('the one it follows passes behind the hero in a leap: it comes round, never faster than an eye can follow', () => {
  const { player, follow, frame } = createSim(createCollisionWorld([]), () => 0);
  const boss = { x: player.pos.x, y: 1, z: player.pos.z + 6 };
  follow.focus = boss;
  for (let i = 0; i < 240; i++) frame(1 / 60, { x: 0, z: 0 });
  const settled = follow.yaw;
  boss.z = player.pos.z - 6;
  boss.x += 0.3;
  let fastest = 0;
  for (let i = 0; i < 240; i++) {
    const { yaw } = follow;
    frame(1 / 60, { x: 0, z: 0 });
    fastest = Math.max(fastest, Math.abs(angleDelta(yaw, follow.yaw)) * 60);
  }
  assert.ok(Math.abs(angleDelta(settled, follow.yaw)) > 2.8, 'it is behind the hero again');
  assert.ok(fastest < LOCK.turn * 1.3, `${fastest.toFixed(1)} radians a second`);
});

test('without a hand on it, running never turns it', () => {
  const { follow, frame } = createSim(createCollisionWorld([]), () => 0);
  const { yaw } = follow;
  for (let i = 0; i < 240; i++) frame(1 / 60, { x: Math.sin(i / 20), z: Math.cos(i / 20) });
  assert.equal(follow.yaw, yaw);
});

test('whoever speaks from behind the hero ends up beside them, and whoever is already in sight moves nothing', () => {
  const { player, camera, follow, frame } = createSim(createCollisionWorld([]), () => 0);
  const still = { x: 0, z: 0 };
  frame(1 / 60, still);
  const { x, z } = player.view;
  const ahead = follow.yaw + Math.PI;
  const at = (a, d = 2) => [x + Math.sin(a) * d, z + Math.cos(a) * d];
  const off = (a) => Math.abs(angleDelta(follow.yaw + Math.PI, a));

  follow.regard(...at(ahead + 0.6));
  for (let i = 0; i < 180; i++) frame(1 / 60, still);
  assert.ok(Math.abs(angleDelta(follow.yaw + Math.PI, ahead)) < 1e-6, 'they could be seen');

  for (const a of [ahead, ahead + 0.1, ahead + Math.PI, ahead - 1.5]) {
    follow.reset(ahead - Math.PI);
    follow.regard(...at(a));
    for (let i = 0; i < 240; i++) frame(1 / 60, still);
    assert.ok(Math.abs(off(a) - CAMERA.aside.to) < 0.02, `${off(a)}`);
  }

  const gaze = new Vector3();
  const down = () => camera.getWorldDirection(gaze).y;
  follow.reset(ahead - Math.PI);
  frame(1 / 60, still);
  const before = down();
  follow.regard(...at(ahead));
  for (let i = 0; i < 240; i++) frame(1 / 60, still);
  assert.ok(down() < before - 0.1, 'the window covers the lower half: both stand higher in the picture');
  assert.ok(!follow.gliding, 'and then it rests');
  follow.part();
  for (let i = 0; i < 240; i++) frame(1 / 60, still);
  assert.ok(Math.abs(down() - before) < 0.01);

  follow.reset(ahead - Math.PI);
  follow.held = true;
  follow.regard(...at(ahead));
  for (let i = 0; i < 60; i++) frame(1 / 60, still);
  assert.ok(off(ahead) < 1e-6, 'never while the player is turning it');
});
