// Fixed-step character movement. Knows nothing about keys or meshes.
import { PLAYER } from '../config.js';
import { RIDING } from '../data/mountsData.js';
import { angleDelta, approach, damp, lerp, smoothstep } from '../core/math.js';
import { climb, slide, wading } from '../core/slope.js';

export function createController(world, groundHeight) {
  const spawn = PLAYER.spawn;
  const pos = { x: spawn.x, y: groundHeight(spawn.x, spawn.z), z: spawn.z };
  const prev = { ...pos };
  const vel = { x: 0, y: 0, z: 0 };

  const state = {
    pos,
    vel,
    yaw: spawn.yaw,
    prevYaw: spawn.yaw,
    grounded: true,
    depth: 0, // metres of water around the legs
    swimming: false,
    surface: 0, // height of the water it swims in
    slick: 0, // how much of the grip the ice takes, 0 to 1; whoever sets it does so before every step
    speed: 0, // real horizontal speed, after collisions
    jumps: 0, // counters, so that the animation never misses an event
    landings: 0,
    landingSpeed: 0,
    teleports: 0,
    scale: 1, // slows the player down while the hands are busy
    moving: false, // someone is asking it to go somewhere
    busy: false, // the hands are doing something: what is left of its impulse fades slowly
    drive: null, // [x, z] velocity that replaces the keys (rolls and lunges)
    face: null, // yaw to keep facing, instead of the walking direction
    ride: null, // what carries it (mountsData.js)
    // Interpolated values for rendering.
    view: { x: pos.x, y: pos.y, z: pos.z, yaw: spawn.yaw },
    step,
    interpolate,
    teleport,
  };

  let coyote = 0;
  let buffer = 0;
  let hold = 1; // what the ice leaves of the grip
  /** What holds the feet: the ground, or the water once it is deep enough to float in. */
  const { swim } = PLAYER;
  function footing(x, z) {
    const ground = groundHeight(x, z);
    return state.ride || !world.swim ? ground : ground + Math.max(0, world.swim(x, z) - swim.draught);
  }

  let hindered = false; // against something solid, or on ground too steep to stand on

  /** How hard the feet push, in m/s². */
  function grip(moving) {
    if (state.swimming) return moving && state.scale > 0 ? swim.accel : swim.glide;
    if (state.ride && !hindered) return (moving ? RIDING.accel : RIDING.decel) * hold;
    if (moving && state.scale > 0) return hindered ? PLAYER.brace : PLAYER.accel * hold;
    return (hindered || state.busy ? PLAYER.settle : PLAYER.decel) * hold;
  }
  /** In the air: a nudge with the keys, and nothing without them. Only what goes over a run, after a slide, is lost. */
  function drift(moving) {
    if (Math.hypot(vel.x, vel.z) > PLAYER.runSpeed * (state.ride ? RIDING.speed : 1) * Math.max(1, state.scale) * 1.02) return PLAYER.settle;
    return moving ? PLAYER.airAccel : 0;
  }

  /** `wish` is a world-space direction with length 0..1. Whoever faces ahead (`face`) backs away slower. */
  function step(dt, wish, slow, jumpPressed) {
    prev.x = pos.x;
    prev.y = pos.y;
    prev.z = pos.z;
    state.prevYaw = state.yaw;

    const { ride } = state;
    hold = ride?.sure ? 1 : 1 - (1 - PLAYER.ice) * state.slick;
    state.slick = 0;
    const moving = state.moving = wish.x !== 0 || wish.z !== 0;
    let max = PLAYER.runSpeed * (ride ? RIDING.speed : 1);
    if (state.face !== null && moving) {
      const back = -(wish.x * Math.sin(state.face) + wish.z * Math.cos(state.face)) / Math.hypot(wish.x, wish.z);
      max = lerp(max, PLAYER.backSpeed, smoothstep(PLAYER.backArc[0], PLAYER.backArc[1], back));
    }
    if (slow) max = Math.min(max, PLAYER.walkSpeed);
    max *= state.scale;
    state.depth = world.depth?.(pos.x, pos.z) ?? 0;
    const deep = state.grounded && !ride && world.swim ? world.swim(pos.x, pos.z) : 0;
    state.swimming = deep > (state.swimming ? swim.until : swim.from);
    if (state.swimming) {
      state.surface = groundHeight(pos.x, pos.z) + deep;
      max = Math.min(max, (slow ? swim.slow : swim.speed) * state.scale);
    } else if (state.grounded && !ride?.wades) max *= wading(state.depth);
    const tx = state.drive ? state.drive[0] : wish.x * max;
    const tz = state.drive ? state.drive[1] : wish.z * max;
    const rate = state.drive ? PLAYER.driveAccel : state.grounded ? grip(moving) : drift(moving);
    // Move the velocity vector towards the target in a straight line.
    const dx = tx - vel.x;
    const dz = tz - vel.z;
    const gap = Math.hypot(dx, dz);
    if (gap > 1e-5) {
      const k = approach(0, gap, rate * dt) / gap;
      vel.x += dx * k;
      vel.z += dz * k;
    }
    if (state.face !== null || (moving && state.scale > 0)) {
      const target = state.face ?? Math.atan2(wish.x, wish.z);
      const left = angleDelta(state.yaw, target);
      state.yaw += Math.sign(left) * Math.min(Math.abs(left), ride ? Math.max(damp(0, Math.abs(left), RIDING.turn, dt), RIDING.turn * 0.4 * dt) : Math.max(damp(0, Math.abs(left), PLAYER.turnRate, dt), PLAYER.turnSpeed * dt));
    }

    // Too steep to stand on: slide down, without jumping up the cliff.
    const sliding = state.grounded && !state.swimming && slide(groundHeight, pos, vel, dt);
    buffer = jumpPressed ? PLAYER.jumpBuffer : Math.max(0, buffer - dt);
    coyote = sliding ? 0 : state.grounded ? PLAYER.coyoteTime : Math.max(0, coyote - dt);
    if (buffer > 0 && coyote > 0 && state.scale > 0.6 && !state.drive && !state.swimming) {
      vel.y = PLAYER.jumpSpeed;
      state.grounded = false;
      state.jumps++;
      buffer = coyote = 0;
    }

    pos.x += vel.x * dt;
    pos.z += vel.z * dt;
    hindered = world.resolve(pos, vel, PLAYER.radius, !ride) === true || sliding;
    climb(footing, prev, pos, vel, state.grounded);
    state.speed = Math.hypot(pos.x - prev.x, pos.z - prev.z) / dt;

    const ground = footing(pos.x, pos.z);
    if (state.grounded) {
      if (state.swimming) {
        pos.y = Math.max(groundHeight(pos.x, pos.z), damp(pos.y, ground, swim.rise, dt));
        vel.y = 0;
      } else if (pos.y - ground > PLAYER.snapDown) {
        state.grounded = false;
        vel.y = 0;
      } else {
        pos.y = ground;
        vel.y = 0;
      }
    } else {
      pos.y += vel.y * dt - 0.5 * PLAYER.gravity * dt * dt;
      vel.y -= PLAYER.gravity * dt;
      if (pos.y <= ground && vel.y <= 0) {
        state.landingSpeed = -vel.y;
        state.landings++;
        state.swimming = !ride && (world.swim?.(pos.x, pos.z) ?? 0) > swim.from; // falling in is a splash, not a blow
        pos.y = ground;
        vel.y = 0;
        state.grounded = true;
      } else if (pos.y < ground) {
        pos.y = ground;
      }
    }
  }

  function interpolate(alpha) {
    const v = state.view;
    v.x = lerp(prev.x, pos.x, alpha);
    v.y = lerp(prev.y, pos.y, alpha);
    v.z = lerp(prev.z, pos.z, alpha);
    v.yaw = state.prevYaw + angleDelta(state.prevYaw, state.yaw) * alpha;
  }

  function teleport(x, z, yaw = state.yaw) {
    pos.x = prev.x = x;
    pos.z = prev.z = z;
    pos.y = prev.y = groundHeight(x, z);
    vel.x = vel.y = vel.z = 0;
    state.yaw = state.prevYaw = yaw;
    state.grounded = true;
    state.teleports++;
    interpolate(1);
  }

  return state;
}
