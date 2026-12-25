// How animals walk, trot and gallop: a foot on the ground stays where it is while the body goes over it, and the legs
// fold to reach it. The same for the animals drawn in code and for the modelled ones: only the lengths change.
import { clamp } from '../core/math.js';

const TAU = Math.PI * 2;
const LEGS = ['FR', 'FL', 'BR', 'BL'];

/** Each way of going: `stride`, metres for one turn of the four legs; `duty`, how much of it each foot is on the ground;
 * `lift`, how high the feet pass; `feet`, when each one lands (front right, front left, back right, back left).
 * `bounce`, `pitch` and `flex` move the body, and `knees` says where the front and the back legs bend: 1 ahead, -1 behind. `tail` goes up and `ears` go back in a gallop. */
const WALK = [0.75, 0.25, 0.5, 0];
const TROT = [0, 0.5, 0.5, 0];
const GALLOP = [0.46, 0.58, 0, 0.1];
export const GAITS = {
  corca: { walk: { stride: 0.82, duty: 0.58, lift: 0.1, feet: WALK }, run: { stride: 3.2, duty: 0.16, lift: 0.26, feet: GALLOP }, bounce: 0.06, pitch: 0.13, flex: 0.16, knees: [1, -1], low: 0.035, tail: 1.1 },
  ovelha: { walk: { stride: 0.56, duty: 0.6, lift: 0.06, feet: WALK }, run: { stride: 0.95, duty: 0.38, lift: 0.1, feet: TROT }, bounce: 0.02, pitch: 0.02, flex: 0.02, knees: [1, -1], low: 0.025, tail: 0.2 },
  raposa: { walk: { stride: 0.64, duty: 0.38, lift: 0.06, feet: TROT }, run: { stride: 1.75, duty: 0.14, lift: 0.11, feet: GALLOP }, bounce: 0.04, pitch: 0.12, flex: 0.24, knees: [1, -1], low: 0.02, tail: 0.75 },
  lebre: { walk: { stride: 0.46, duty: 0.36, lift: 0.05, feet: [0.46, 0.54, 0, 0.03] }, run: { stride: 1.9, duty: 0.1, lift: 0.09, feet: [0.4, 0.54, 0, 0.03] }, bounce: 0.05, pitch: 0.22, flex: 0.34, knees: [-1, 1], low: 0.015, tail: 0.3, ears: 1.15 },
};
GAITS.lontra = { walk: { stride: 0.42, duty: 0.5, lift: 0.04, feet: TROT }, run: { stride: 1.1, duty: 0.2, lift: 0.06, feet: GALLOP }, bounce: 0.03, pitch: 0.14, flex: 0, knees: [1, -1], low: 0.01, tail: 0.2 };
GAITS.veado = GAITS.corca;
/** What carries the hero (player/mountView.js). A gallop has to cover four metres and a half at each stride. */
GAITS.cavalo = { walk: { stride: 1.9, duty: 0.6, lift: 0.13, feet: WALK }, run: { stride: 4.4, duty: 0.2, lift: 0.36, feet: GALLOP }, bounce: 0.07, pitch: 0.075, flex: 0.06, knees: [1, -1], low: 0.04, tail: 0.75, ears: 0.25 };
GAITS.alce = { ...GAITS.cavalo, walk: { stride: 2.05, duty: 0.62, lift: 0.2, feet: WALK }, run: { stride: 4.6, duty: 0.21, lift: 0.42, feet: GALLOP }, bounce: 0.075, pitch: 0.06, tail: 0.3 };
GAITS.carneiro = { ...GAITS.cavalo, walk: { stride: 1.5, duty: 0.6, lift: 0.11, feet: WALK }, run: { stride: 3.5, duty: 0.2, lift: 0.28, feet: GALLOP }, bounce: 0.08, pitch: 0.1, tail: 0.3 };
GAITS.urso = { ...GAITS.cavalo, walk: { stride: 1.5, duty: 0.64, lift: 0.1, feet: WALK }, run: { stride: 3.7, duty: 0.22, lift: 0.24, feet: GALLOP }, bounce: 0.085, pitch: 0.11, flex: 0.12, tail: 0.1 };

/** What they do standing still. `down`: with the head in the grass (`far` is how much the neck stretches); `rest`: the rest of the time. */
const DRAWN = { down: { chest: 0, neck: 1.75, head: -0.62, far: 0 } };
export const STILL = {
  corca: { down: { chest: 0.2, neck: 1.8, head: -0.5, far: 0.16 } },
  ovelha: { down: { chest: 0.08, neck: 0.85, head: -0.35, far: 0.12 } },
  raposa: DRAWN,
  lebre: { down: { chest: 0.1, neck: 0.5, head: -0.1, far: 0 }, rest: { drop: 0.055, pitch: -0.3 } },
};

/** Lengths and angles of the legs, from the place of the joints. */
export function measure({ index, rest }) {
  const legs = LEGS.map((name) => {
    const leg = index[`leg${name}`];
    const shin = rest[leg + 1];
    const foot = rest[leg + 2];
    const front = name[0] === 'F';
    const from = front ? rest[index.chest] : null;
    return {
      leg, front, y: rest[leg].y, z: rest[leg].z,
      a: Math.hypot(shin.y, shin.z), b: Math.hypot(foot.y, foot.z),
      turnA: Math.atan2(shin.z, shin.y), turnB: Math.atan2(foot.z, foot.y),
      // Where the ankle is when it stands.
      footY: rest[0].y + (from?.y ?? 0) + rest[leg].y + shin.y + foot.y,
      footZ: rest[0].z + (from?.z ?? 0) + rest[leg].z + shin.z + foot.z,
    };
  });
  return { legs, high: rest[0].y };
}

/** `v`: { joints, index, rest, size, legs (from `measure`), still, gait } and what it remembers between frames. */
export function createWalker(rig, joints, gait, still = DRAWN) {
  return { joints, index: rig.index, rest: rig.rest, legs: measure(rig), gait, still, size: 1, walk: 0, gallop: 0, neck: 0, phase: 0, gone: 0, fresh: true };
}

/** `gone`: metres since it was born. `down`: how much the head goes to the grass. */
export function stepWalker(v, now, dt, { speed, walk, run, down, id, gone }) {
  const { joints, index, rest, gait, legs } = v;
  const { rest: sit, down: graze } = v.still;
  const k = v.fresh ? 1 : 1 - Math.exp(-9 * dt);
  v.walk += (clamp((speed / walk) * 1.6, 0, 1) - v.walk) * k;
  v.gallop += (clamp((speed - walk * 1.3) / (run * 0.85 - walk * 1.3), 0, 1) - v.gallop) * k;
  v.neck += (down - v.neck) * k * 0.45;
  const g = v.gallop;
  const w = v.walk;
  const stride = gait.walk.stride + (gait.run.stride - gait.walk.stride) * g;
  const duty = gait.walk.duty + (gait.run.duty - gait.walk.duty) * g;
  const lift = gait.walk.lift + (gait.run.lift - gait.walk.lift) * g;
  if (!v.fresh) v.phase = (v.phase + Math.max(0, gone - v.gone) / (stride * v.size)) % 1;
  v.gone = gone;
  const p = v.phase * TAU;
  const breath = Math.sin(now * 1.7 + id);
  const quiet = (1 - w) * (sit ? 1 : 0);

  // In a gallop the back opens over the push of the hind legs and closes when the four are gathered under it.
  const pitch = -gait.pitch * g * w * Math.cos(p - 1.9) + (sit ? sit.pitch * quiet * (1 - v.neck * 0.8) : 0);
  const bend = gait.flex * g * w * Math.cos(p - 5.3) - pitch * 0.35 * quiet + graze.chest * v.neck;
  const y = rest[0].y - gait.low * w + (gait.walk.lift * 0.12 * (1 - g) + gait.bounce * g) * w * Math.cos(p * 2 - 4.4) - (sit ? sit.drop * quiet * (1 - v.neck * 0.4) : 0) + breath * 0.003;
  joints[0].position.y = y;
  joints[0].rotation.x = pitch;
  joints[index.chest].rotation.x = bend;

  const chest = rest[index.chest];
  const chestY = y + chest.y * Math.cos(pitch) - chest.z * Math.sin(pitch);
  const chestZ = rest[0].z + chest.y * Math.sin(pitch) + chest.z * Math.cos(pitch);
  for (let i = 0; i < 4; i++) {
    const l = legs.legs[i];
    const turn = l.front ? pitch + bend : pitch;
    const hipY = (l.front ? chestY : y) + l.y * Math.cos(turn) - l.z * Math.sin(turn);
    const hipZ = (l.front ? chestZ : rest[0].z) + l.y * Math.sin(turn) + l.z * Math.cos(turn);
    // On the ground it goes back as fast as the body goes on; in the air it comes forward again.
    const lands = gait.walk.feet[i] + (gait.run.feet[i] - gait.walk.feet[i]) * g;
    const t = (v.phase - lands + 2) % 1;
    const reach = stride * duty;
    let z = reach * (0.5 - t / duty);
    let up = 0;
    let toe = 0;
    if (t > duty) {
      const u = (t - duty) / (1 - duty);
      z = reach * (u * u * (3 - 2 * u) - 0.5);
      const arc = Math.sin(u * Math.PI);
      up = lift * arc;
      toe = (0.75 + 0.5 * g) * arc * (1 - u * 0.7);
    }
    let dy = l.footY + up * w - hipY;
    let dz = l.footZ + (z + reach * 0.12 * g) * w - hipZ;
    const far = Math.hypot(dy, dz);
    const d = clamp(far, Math.abs(l.a - l.b) + 0.004, (l.a + l.b) * 0.999);
    dy *= d / far;
    dz *= d / far;
    const knee = Math.acos(clamp((l.a * l.a + d * d - l.b * l.b) / (2 * l.a * d), -1, 1)) * gait.knees[l.front ? 0 : 1];
    const toward = Math.atan2(dz, dy) - knee;
    const upper = toward - l.turnA;
    const lower = Math.atan2(dz - Math.sin(toward) * l.a, dy - Math.cos(toward) * l.a) - l.turnB;
    joints[l.leg].rotation.x = upper - turn;
    joints[l.leg + 1].rotation.x = lower - upper;
    joints[l.leg + 2].rotation.x = toe * w - lower;
  }

  const eat = v.neck;
  const nibble = eat > 0.6 ? Math.sin(now * 6 + id) * 0.05 : 0;
  const alone = (1 - w) * (1 - eat);
  const neck = joints[index.neck];
  const head = joints[index.head];
  neck.rotation.set(eat * graze.neck + g * 0.3 - (pitch + bend) * 0.7 * (1 - eat) + breath * 0.02, Math.sin(now * 0.5 + id * 2) * 0.25 * (1 - w), 0);
  head.rotation.set(eat * graze.head + nibble - g * 0.2, Math.sin(now * 0.37 + id) * 0.3 * alone, 0);
  const long = 1 + graze.far * eat;
  const r = rest[index.head];
  head.position.set(r.x * long, r.y * long, r.z * long);
  joints[index.tail].rotation.set(g * gait.tail, Math.sin(now * (eat > 0.5 ? 2.2 : 5) + id) * 0.25, 0);
  if (gait.ears) joints[index.crown].rotation.x = -gait.ears * g - 0.18 * (1 - g) + 0.08 * Math.sin(now * 0.9 + id * 3) * (1 - g);
  v.fresh = false;
}
