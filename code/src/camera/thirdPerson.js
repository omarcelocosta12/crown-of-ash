import { CAMERA, FEEL, LOCK, PLAYER } from '../config.js';
import { angleDelta, clamp, damp, dampMoving, smoothstep } from '../core/math.js';

export function createThirdPersonCamera(camera, world, groundHeight, player, reducedMotion, prefs) {
  const view = player.view;
  let yaw = view.yaw + Math.PI; // the camera sits on this side of the player
  let pitch = CAMERA.startPitch;
  let distance = CAMERA.startDistance;
  let targetYaw = yaw;
  let targetPitch = pitch;
  let targetDistance = distance;
  let free = 1; // unobstructed fraction of the arm, smoothed on the way out
  let spin = 0; // orbit speed, rad/s
  let lift = 0;
  let climb = 0;
  let dip = 0;
  let landings = 0;
  let trauma = 0; // shake, 0 to 1
  let clock = 0;
  let kick = 0; // a blow pushes the view the way it was going
  let kickYaw = 0;
  let punch = 0; // a heavy blow pulls the picture in for an instant
  const lens = camera.fov;
  let focus = null; // { x, y, z } of the locked enemy
  let held = false; // the player is turning it: nothing else may
  let glide = null; // the yaw it is going round to, by itself, for a conversation
  let talking = false; // somebody speaks, with a window over the lower half of the picture
  let bow = 0; // how far down it looks because of that
  let looking = 0;
  let lid = null; // (x, z) => the ceiling, indoors
  const look = { x: 0, y: 0, z: 0 };
  const pivot = { x: view.x, y: view.y + CAMERA.pivotHeight, z: view.z };
  const last = { ...pivot };
  let tall = 0; // the great enemy it is fighting, in metres
  let towering = 0;
  let raised = 0; // on a saddle it looks from higher up, and from further away

  function orbit(dx, dy) {
    const k = CAMERA.sensitivity * prefs.sensitivity;
    glide = null;
    targetYaw -= dx * k;
    targetPitch = clamp(targetPitch + dy * k * (prefs.invertY ? -1 : 1), CAMERA.minPitch, CAMERA.maxPitch);
  }

  function zoom(delta) {
    targetDistance = clamp(targetDistance * Math.exp(delta * CAMERA.zoomStep), CAMERA.minDistance, CAMERA.maxDistance);
  }

  function terrainFraction(ox, oy, oz, dx, dy, dz) {
    // March outwards; stop at the first sample under the ground clearance.
    const steps = 14;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      if (oy + dy * t < groundHeight(ox + dx * t, oz + dz * t) + CAMERA.radius) {
        let lo = (i - 1) / steps;
        let hi = t;
        for (let k = 0; k < 5; k++) {
          const m = (lo + hi) / 2;
          if (oy + dy * m < groundHeight(ox + dx * m, oz + dz * m) + CAMERA.radius) hi = m;
          else lo = m;
        }
        return lo;
      }
    }
    return 1;
  }

  /** How much to raise the far end of the arm so that it passes over rising ground. */
  function liftOver(ox, oy, oz, dx, dy, dz, clearance) {
    const steps = 12;
    let most = 0;
    for (let i = 2; i <= steps; i++) {
      const t = i / steps;
      const ground = groundHeight(ox + dx * t, oz + dz * t);
      const rise = ground - view.y; // on flat ground the arm shortens instead
      if (rise <= 0) continue;
      const need = ground + clearance - (oy + dy * t);
      most = Math.max(most, clamp(need, 0, rise * 1.5) / t);
    }
    return Math.min(most, CAMERA.maxLift);
  }

  function update(dt) {
    if (focus) {
      // Behind the warrior, seen from the enemy; the mouse can still pull it aside.
      const behind = Math.atan2(view.x - focus.x, view.z - focus.z);
      if (!held) {
        const near = Math.min(1, Math.hypot(view.x - focus.x, view.z - focus.z) / LOCK.close);
        targetYaw += clamp(damp(0, angleDelta(targetYaw, behind), LOCK.pull * near, dt), -LOCK.turn * dt, LOCK.turn * dt);
      }
      look.x = focus.x;
      look.y = focus.y;
      look.z = focus.z;
    }
    if (glide !== null) {
      const left = angleDelta(targetYaw, glide);
      if (held || focus || Math.abs(left) < 0.004) glide = null;
      else targetYaw += reducedMotion ? left : damp(0, left, CAMERA.aside.ease, dt);
    }
    looking = damp(looking, focus ? LOCK.look : 0, 6, dt);
    bow = damp(bow, talking ? CAMERA.aside.down : 0, reducedMotion ? 60 : CAMERA.aside.ease, dt);
    const before = yaw;
    yaw = damp(yaw, targetYaw, CAMERA.rotateDamp, dt);
    spin = dt > 0 ? damp(spin, clamp((yaw - before) / dt, -4, 4), 14, dt) : spin;
    pitch = damp(pitch, targetPitch, CAMERA.rotateDamp, dt);
    raised = damp(raised, player.ride ? 1 : 0, CAMERA.zoomDamp * 0.6, dt);
    towering = damp(towering, clamp((tall - CAMERA.giant.from) / (CAMERA.giant.full - CAMERA.giant.from), 0, 1), reducedMotion ? 60 : CAMERA.giant.damp, dt);
    distance = damp(distance, targetDistance + CAMERA.saddle.back * raised + CAMERA.giant.back * towering, CAMERA.zoomDamp, dt);

    const goalY = view.y + CAMERA.pivotHeight + CAMERA.saddle.up * raised + CAMERA.giant.up * towering;
    pivot.x = dampMoving(pivot.x, last.x, view.x, CAMERA.followDamp, dt);
    pivot.z = dampMoving(pivot.z, last.z, view.z, CAMERA.followDamp, dt);
    pivot.y = dampMoving(pivot.y, last.y, goalY, CAMERA.followDampY, dt);
    last.x = view.x;
    last.y = goalY;
    last.z = view.z;

    if (player.landings !== landings) {
      landings = player.landings;
      // Only after a fall: running and jumping must not make the view bounce.
      if (!reducedMotion) dip = clamp((player.landingSpeed - PLAYER.jumpSpeed * 1.1) / 6, 0, 1) * CAMERA.landingDip;
    }
    dip = damp(dip, 0, 8, dt);

    // With the back to a wall it looks from above, instead of ending inside the player.
    const room = distance * world.castCamera(view.x, goalY, view.z, Math.sin(yaw) * distance, 0, Math.cos(yaw) * distance, CAMERA.radius);
    climb = damp(climb, CAMERA.climb * (1 - smoothstep(CAMERA.climbFull, CAMERA.climbFrom, room)), 5, dt);
    const up = Math.max(pitch, Math.min(pitch + climb, CAMERA.maxPitch));
    const cp = Math.cos(up);
    const ex = pivot.x + Math.sin(yaw) * cp * distance;
    const ey = pivot.y + Math.sin(up) * distance - dip;
    const ez = pivot.z + Math.cos(yaw) * cp * distance;

    // Test from the real head position, which is always in free space.
    const ox = view.x;
    const oy = goalY;
    const oz = view.z;
    const dx = ex - ox;
    const dz = ez - oz;
    // The comfortable height is eased into; the bare minimum over the ground is immediate.
    const comfortable = liftOver(ox, oy, oz, dx, ey - oy, dz, CAMERA.slopeClearance);
    const minimum = liftOver(ox, oy, oz, dx, ey - oy, dz, CAMERA.radius + 0.1);
    lift = Math.max(minimum, damp(lift, comfortable, CAMERA.recoverDamp, dt));
    let dy = ey - oy + lift;
    if (lid) dy = Math.min(dy, Math.min(lid(ox, oz), lid(ox + dx, oz + dz)) - CAMERA.radius - oy);
    const hit = Math.min(world.castCamera(ox, oy, oz, dx, dy, dz, CAMERA.radius), terrainFraction(ox, oy, oz, dx, dy, dz));
    // Look ahead along the current movement, to start moving in before something gets in the way.
    let ahead = hit;
    for (let i = 1; i <= CAMERA.lookAheadSteps; i++) {
      const t = (i / CAMERA.lookAheadSteps) * CAMERA.lookAhead;
      const c = Math.cos(spin * t);
      const n = Math.sin(spin * t);
      const h = world.castCamera(ox + player.vel.x * t, oy, oz + player.vel.z * t, dx * c + dz * n, dy, dz * c - dx * n, CAMERA.radius);
      // The further ahead, the gentler the reaction. 0 means the player will stop before getting there.
      if (h > 0) ahead = Math.min(ahead, h + (1 - h) * (i - 1) / CAMERA.lookAheadSteps * 0.6);
    }
    free = damp(free, ahead, ahead < free ? CAMERA.approachDamp : CAMERA.recoverDamp, dt);
    // Whatever happens, never on the far side of a wall.
    free = Math.min(free, hit);

    const x = ox + dx * free;
    const z = oz + dz * free;
    const y = Math.max(oy + dy * free, groundHeight(x, z) + CAMERA.radius * 0.8);
    camera.position.set(x, y, z);
    // The look target blends towards the head when the arm gets short.
    const near = looking * Math.min(1, 5 / Math.max(1, Math.hypot(look.x - pivot.x, look.z - pivot.z)));
    const lx = pivot.x + (look.x - pivot.x) * near;
    const lz = pivot.z + (look.z - pivot.z) * near;
    // Something tall and close must not turn the view to the sky.
    const highest = y + Math.hypot(lx - x, lz - z) * LOCK.steepest;
    camera.lookAt(lx, Math.min(pivot.y - dip + (look.y - pivot.y) * near, Math.max(highest, pivot.y - dip)), lz);
    if (bow > 0.0005) camera.rotateX(-bow);
    if (punch > 0) {
      punch = Math.max(0, punch - dt * CAMERA.punch.back);
      camera.fov = lens - CAMERA.punch.angle * punch * punch;
      camera.updateProjectionMatrix();
    }
    if (kick > 0) {
      const k = kick * kick * CAMERA.kick.turn;
      const off = angleDelta(yaw + Math.PI, kickYaw); // to the left of the view when positive
      camera.rotateX(-k * Math.cos(off) * 0.6);
      camera.rotateY(k * Math.sin(off) * 0.6);
      camera.rotateZ(k * Math.sin(off));
      kick = Math.max(0, kick - dt * CAMERA.kick.back);
    }
    if (trauma > 0.001) {
      // Only turns the view: moving it could push it through a wall.
      clock += dt;
      const k = trauma * trauma * CAMERA.shakeAngle;
      camera.rotateX(k * Math.sin(clock * 61));
      camera.rotateY(k * Math.sin(clock * 47 + 1));
      camera.rotateZ(k * 0.7 * Math.sin(clock * 53 + 2));
      trauma = Math.max(0, trauma - dt * 2.6);
    }
  }

  /** Somebody at x, z speaks: when the player stands in front of them, or they are out of the picture, it goes round to the side with more room. */
  function regard(x, z) {
    if (held || focus) return;
    talking = true;
    const to = Math.atan2(x - view.x, z - view.z);
    const off = angleDelta(targetYaw + Math.PI, to); // from the middle of the picture to whoever speaks
    const { least, most, to: want } = CAMERA.aside;
    if (Math.abs(off) >= least && Math.abs(off) <= most) return;
    const room = (side) => {
      const a = to - side * want + Math.PI;
      const cp = Math.cos(pitch);
      return world.castCamera(view.x, view.y + CAMERA.pivotHeight, view.z, Math.sin(a) * cp * distance, Math.sin(pitch) * distance, Math.cos(a) * cp * distance, CAMERA.radius);
    };
    const near = off < 0 ? -1 : 1;
    const side = room(-near) > room(near) + 0.15 ? -near : near;
    glide = to - side * want + Math.PI;
  }

  function reset(newYaw = view.yaw + Math.PI) {
    focus = null;
    glide = null;
    talking = false;
    bow = 0;
    looking = 0;
    yaw = targetYaw = newYaw;
    pivot.x = last.x = view.x;
    pivot.y = last.y = view.y + CAMERA.pivotHeight;
    pivot.z = last.z = view.z;
    free = 1;
    lift = 0;
    climb = 0;
  }

  return {
    orbit,
    zoom,
    /** A blow, and the way it pushes in the world, if any. Off with reduced motion or with FEEL.shake at 0. */
    shake(amount, towards = null) {
      if (reducedMotion) return;
      const force = Math.min(1, amount * FEEL.shake * prefs.shake);
      if (towards !== null && force >= kick) {
        kick = force;
        kickYaw = towards;
      }
      trauma = Math.min(1, Math.max(trauma, towards === null ? force : force * 0.6));
    },
    /** The blows that matter: 0 to 1. */
    punch(amount) {
      if (!reducedMotion) punch = Math.min(1, Math.max(punch, amount * FEEL.shake * prefs.shake));
    },
    update,
    regard,
    reset,
    /** Point to keep in the picture, or null. */
    set focus(point) { focus = point; },
    /** Whether the player is turning it. */
    set held(down) { held = down; },
    setView(newYaw, newPitch, newDistance) {
      reset(newYaw);
      pitch = targetPitch = newPitch;
      distance = targetDistance = newDistance;
    },
    get yaw() {
      return yaw;
    },
    /** How tall the great enemy is that the player is fighting, or 0: it stands further back for that one. */
    set giant(height) { tall = height; },
    /** Whether it is on its way round to somebody. */
    get gliding() { return glide !== null || (talking && CAMERA.aside.down - bow > 0.001); },
    /** The conversation is over: it looks ahead again. */
    part() { talking = false; },
    /** The height it stays under, by place; null under the sky. */
    set lid(at) { lid = at; },
  };
}
