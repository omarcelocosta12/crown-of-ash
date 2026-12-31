// The warrior's side of the fight: combo, dodge, block, parry, taking damage and falling.
import { ACTIONS, ATTRIBUTES, CHARGE, COMBAT, FEEL, PLAYER, SKILL, STATUS } from '../config.js';
import { suits } from '../data/impactData.js';
import { TAU, angleDelta } from '../core/math.js';
import { SHOTS } from '../data/classesData.js';
import { breathes, createEnemies, crossed, landing } from '../enemies/ai.js';
import { createLockOn } from './lockOn.js';
import { LEGENDARY, SHELL } from '../items/gearData.js';
import { createMastery } from './mastery.js';
import { createPowers } from './powers.js';
import { createProjectiles } from './projectiles.js';
import { createSkills } from './skills.js';
import { createStatusEffects } from './statusEffects.js';
import { createEruptions } from './eruptions.js';
import { createToxins } from './toxins.js';
import { createWaves } from './waves.js';

const { swings, dodge, block: guard } = COMBAT;

export function createCombat({ player, world, groundHeight, attributes, inventory, stats, abilities, level, hero, actions, events, onDeath, mastered = () => false, deed = () => {}, peril = () => 1 }) {
  const drive = [0, 0];
  const struck = new Set(); // already hit by this swing
  const { perks } = inventory;
  let blows = 0; // that landed, for the legendary weapon
  let shellRest = 0; // seconds until the Crown of Ash can raise its shell again
  let queued = 0; // seconds a click is still valid
  let queuedDodge = 0;
  const dodges = { left: dodge.charges, wait: 0 }; // at hand, and seconds until the next one is back
  let combo = 0;
  let sinceSwing = 9;
  let swing = null;
  let weight = 1; // what a slower blow gains
  let unheard = false; // the blade has not cut the air yet
  let mercy = 0;
  let guardTime = 0; // how long the shield has been up
  let guardRest = 9; // since it was last lowered
  let guardCalm = 9; // since something last fell on it
  let row = 0; // blows of the row that landed, for the heavy one
  let prey = null; // the last boss that was hit
  let rowTime = 0; // seconds in which a whole row still counts
  let driveTime = 0;
  let heldFor = 0; // seconds with the attack button down
  let holdSpent = false; // this press has already given what it had to give
  let evadedRoll = -1; // the roll that already gave its reward
  let counterTime = 0; // seconds left to answer a parry
  let breaker = 0; // seconds in which a blow let go at full strength still undoes what a great one gathers
  const farSpin = { ...SKILL.swing, assist: SKILL.wave.reach }; // with the wave, it aims further away
  const release = { ...CHARGE.swing, breaks: false };

  /** Whether a blow reaches the player: exactly the ground that was marked for it (shaders/warnings.js), or the arc of the arm. */
  function touches(e, a, dx, dz) {
    if (a.cross) {
      const { arms, wide, reach } = a.cross;
      const d = Math.hypot(dx, dz);
      if (d < e.def.radius || d - PLAYER.radius > reach) return false;
      const yaw = Math.atan2(dx, dz);
      for (let i = 0; i < arms; i++) {
        const off = angleDelta(crossed(e) + (i * TAU) / arms, yaw);
        if (Math.abs(off) < 1.57 && Math.abs(Math.sin(off)) * d < wide + PLAYER.radius * 0.5) return true;
      }
      return false;
    }
    if (a.cone) {
      const yaw = Math.atan2(dx, dz);
      return Math.abs(angleDelta(e.yaw, yaw)) < a.arc && Math.hypot(dx, dz) - PLAYER.radius < breathes(e, yaw, a.reach);
    }
    if (a.lane) {
      const s = Math.sin(e.yaw);
      const c = Math.cos(e.yaw);
      const ahead = dx * s + dz * c;
      return ahead > -e.def.radius && ahead - PLAYER.radius < a.reach + e.def.radius * 0.5 && Math.abs(dx * c - dz * s) < a.lane + PLAYER.radius * 0.5;
    }
    const far = landing(e);
    dx -= Math.sin(e.yaw) * far;
    dz -= Math.cos(e.yaw) * far;
    return Math.hypot(dx, dz) - PLAYER.radius < a.reach + (a.zone ? 0 : e.def.radius * 0.5) && Math.abs(angleDelta(e.yaw, Math.atan2(dx, dz))) < a.arc;
  }
  /** What a creature's blow is worth here and now: more from land to land (COMBAT.peril; the great ones have their own limit, and one of them `peril` in its data), and less when it is cursed. */
  const force = (e) => (e?.curse > 0 ? e.weak : 1) * (1 + (e?.fury ?? 0)) * Math.min(peril(), e?.def.peril ?? (e?.def.boss ? COMBAT.peril.boss : Infinity));
  const target = { pos: player.pos, dead: false, hidden: false, get yaw() { return player.yaw; } }; // `pos`: the player, or the double that stands in
  const { hitstop: HOLD, finish: FINISH } = COMBAT;
  let weighty = false; // whether the blow being dealt is a strong or a critical one
  /** Everything holds still for a moment. */
  function halt(seconds) {
    state.freeze = Math.max(state.freeze, seconds * FEEL.hold);
  }
  const close = (e) => Math.hypot(e.pos.x - player.pos.x, e.pos.z - player.pos.z) < FINISH.near;
  /** The same events, with the time that the great ones take. */
  const told = Object.assign(Object.create(events), {
    killed(e) {
      if (perks.reap) attributes.heal(attributes.maxHp * perks.reap);
      mastery.killed(e);
      if (close(e)) {
        if (weighty || e.def.boss) halt(HOLD.kill);
        if (e.def.boss) state.linger = FINISH.boss;
        else if (!enemies.hunting) state.linger = Math.max(state.linger, FINISH.last);
      }
      events.killed(e);
    },
    phase(e) {
      halt(HOLD.kill);
      state.linger = FINISH.phase;
      events.phase?.(e);
    },
  });
  /** What a blow leaves besides the pain: cold in the legs, and what some take for themselves. */
  function marked(e, slow = 0) {
    slow = Math.max(slow, e?.def.affix?.slow ?? 0);
    if (e?.def.affix?.venom && !target.dead) toxins.touch(e.def.affix.venom);
    if (slow && !target.dead) {
      attributes.slow = Math.max(attributes.slow, slow);
      events.slowed();
    }
    if (e?.def.drains && e.alive) {
      e.hp = Math.min(e.def.hp, e.hp + e.def.hp * e.def.drains);
      events.eerie?.(e, 'drink');
    }
  }
  const enemies = createEnemies({
    world, groundHeight, player: target, events: told,
    hits: {
      strike(e, a) {
        const dx = player.pos.x - e.pos.x;
        const dz = player.pos.z - e.pos.z;
        if (a.zone) events.slam(e, a);
        if (!touches(e, a, dx, dz)) return false;
        if (player.pos.y - e.pos.y > 1.3) return false;
        const result = state.damage(a.damage * force(e), e.pos.x, e.pos.z, e, a.cone || a.cross);
        if (result === 'hurt') marked(e, a.slow);
        if (result === 'hurt' && a.pulls && !target.dead) haul(e, a.pulls);
        if (result === 'hurt' && a.venom && !target.dead) toxins.touch(a.venom);
        if (result === 'hurt' && a.steals) {
          const n = Math.min(a.steals, inventory.count('ouro'));
          if (n && inventory.take({ ouro: n })) events.robbed(e, n);
        }
        return result !== 'dodged';
      },
      bolt(e, a) {
        const h = e.pos.y + 1.35;
        const twist = a.twist ?? 0;
        const x = e.pos.x + Math.sin(e.yaw) * 0.6;
        const z = e.pos.z + Math.cos(e.yaw) * 0.6;
        const n = a.fan ?? 1;
        const { pos } = target;
        const d = Math.hypot(pos.x - x, pos.z - z);
        for (let i = 0; i < n; i++) {
          // The middle one goes to the player; the others open to the sides.
          const yaw = Math.atan2(pos.x - x, pos.z - z) + (i - (n - 1) / 2) * (a.spread ?? 0) + twist;
          projectiles.fire(e, x, h, z, x + Math.sin(yaw) * d, pos.y + 1, z + Math.cos(yaw) * d, a.projectile, a.damage * force(e));
        }
        events.bolt(e);
      },
      /** Something poisonous left on the ground. */
      spill(e, { r, time }) { toxins.spill(e.pos.x, e.pos.z, r, time); },
      /** Where it fell the ground gives way, after a warning. */
      remains(e, b) { eruptions.at(e.pos.x, e.pos.z, e, { damage: e.def.attacks[0].damage * b.part, burst: b }); },
      burst(e, a) {
        eruptions.start(e, a);
        if (a.burst.line) events.slam(e, a);
      },
      wave(e, a) {
        waves.start(e, a);
        events.slam(e, a);
      },
    },
  });
  const projectiles = createProjectiles({
    world, groundHeight,
    onPlayer(p) {
      const result = state.damage(p.damage, p.x - p.vx, p.z - p.vz, p.owner, true);
      if (result === 'hurt') marked(p.owner, p.owner?.def.frosts);
      return result;
    },
    onEnemy: (e, p) => {
      const damage = p.damage * 2 * enemies.openness(e, p.x - p.vx, p.z - p.vz);
      events.hit(e, p.x, p.y, p.z, false);
      events.dealt(e, damage, 'counter');
      enemies.hurt(e, damage, p.x, p.z, 5, true);
      halt(HOLD.critical);
    },
    onEnd(p) {
      events.boltEnd(p);
      const mud = p.owner.def.spits;
      if (mud && !p.returned) toxins.spill(p.x, p.z, mud.r, mud.time);
    },
  });
  const waves = createWaves({ groundHeight, onPlayer(w) {
    const result = state.damage(w.damage * force(w.owner), w.x, w.z, w.owner, true);
    if (result === 'hurt') marked(null, w.slow);
    return result;
  } });

  const eruptions = createEruptions({ groundHeight, player, onBurst: (o) => events.erupted(o), onPlayer: (o) => state.damage(o.damage * force(o.owner), o.x, o.z, o.owner, true) });
  /** Pain without a blow: nothing stops it. `kind`: as in damageNumbers.js. */
  function ache(amount, kind) {
    if (target.dead || mercy > 0.6) return; // not right after getting up
    if (kind === 'burn') amount *= inventory.charm.temper ?? 1;
    attributes.hurt(amount);
    events.ailed(amount, kind);
    if (attributes.dead) die();
  }
  const toxins = createToxins({ attributes, groundHeight, hurt: (amount) => ache(amount * (inventory.charm.purge ?? 1), 'poison') });
  const lock = createLockOn({ player, enemies: enemies.list });
  const status = createStatusEffects({ enemies: enemies.list, events, hurt(e, amount, kind) {
    amount *= powers.boost;
    events.dealt(e, amount, kind);
    enemies.wound(e, amount);
  } });
  const skills = createSkills({ player, enemies: enemies.list, world, groundHeight, land(e, amount, x, z) {
    const damage = amount * powers.boost * enemies.openness(e, x, z);
    events.hit(e, e.pos.x, e.pos.y + Math.min(1.1, e.def.height * 0.6), e.pos.z, true);
    events.dealt(e, damage, 'strong');
    if (inventory.gear('espada').burn) status.apply(e, 'burn', damage);
    weighty = true;
    enemies.hurt(e, damage, x, z, 5, true);
    weighty = false;
    halt(HOLD.heavy);
  } });
  const mastery = createMastery({ player, attributes, hero, events, on: mastered, deed });
  /** On the floor of a fight: it reels, or lost its feet. */
  const reeling = (e) => e.state === 'stagger' || e.bare > 0;
  /** One more blow of a row that landed. With `of` of them the heavy one is worth the most. */
  function counted(n, of, e) {
    if (e?.def.boss) prey = e;
    row = n;
    if (row < of) return;
    row = 0;
    rowTime = COMBAT.mighty.window;
  }
  const powers = createPowers({
    reeling,
    /** A whole row came just before: read once, by the heavy blow that follows it. */
    chained() {
      const whole = rowTime > 0;
      rowTime = 0;
      return whole;
    },
    /** A shot of the usual kind landed. */
    shotLanded: (e) => counted(row + 1, 3, e),
    perks, legend: () => (inventory.rarity('armadura') === 3 ? LEGENDARY.armadura.heal : 0),
    mastery,
    player, enemies, world, groundHeight, attributes, hero, stats, abilities, level, actions, events, status, aim,
    weapon: () => blade(),
    mercy: (time) => { mercy = Math.max(mercy, time); },
    /** Damage from an ability or something that flew. */
    land(e, damage, x, z, heavy, force, great = false) {
      if (untouched(e)) return;
      const critical = state.opening > 0;
      if (critical) {
        damage *= COMBAT.evade.bonus;
        state.opening = 0;
      }
      damage *= powers.sway(e) * oiled(e);
      mastery.struck(e);
      const open = enemies.openness(e, x, z);
      if (open < 1) events.guarded(e);
      const ticks = !heavy && force < 2; // burning ground, rain, a totem: again and again, and not a blow
      events.hit(e, e.pos.x, e.pos.y + Math.min(1.15, e.def.height * 0.6), e.pos.z, heavy, ticks);
      events.dealt(e, damage * open, critical || (great && heavy) ? 'critical' : heavy || great ? 'strong' : 'normal');
      powers.landed(e, damage * open);
      weighty = critical || great || !!heavy;
      enemies.hurt(e, damage * open, x, z, force, heavy);
      if (breaker > 0 && enemies.undo(e)) breaker = 0;
      if (weighty && !ticks) halt(critical || great ? HOLD.critical : HOLD.heavy);
      weighty = false;
    },
    spin(wish) {
      startSwing(wish, stats.skill > 1 ? farSpin : SKILL.swing);
      sinceSwing = 9;
      if (stats.skill > 1) skills.launch(blade() * SKILL.wave.damage, player.face);
      events.skill(stats.skill);
    },
    /** Puts out what is flying at the player. */
    quench(reach) {
      for (const p of projectiles.list) {
        if (!p.live || p.returned || Math.hypot(p.x - player.pos.x, p.z - player.pos.z) > reach) continue;
        p.live = false;
        events.boltEnd(p);
      }
      waves.clear();
    },
  });
  /** An oil on the weapon, against what it is made for. */
  const oiled = (e) => (attributes.oil > 0 && suits(attributes.oiled, e.voice) ? ATTRIBUTES.oilBonus : 1);
  /** The weapon, with everything that makes the hero stronger: the less health, the more for some. */
  const blade = () => inventory.gear('espada').damage * stats.damage * (1 + attributes.taste('damage')) * inventory.tool('damage') * (attributes.sharp > 0 ? 1 + state.sharpBonus : 1)
    * (stats.fury > 1 ? 1 + (stats.fury - 1) * (1 - attributes.hp / attributes.maxHp) : 1);

  /** The enemy a strike should go to: near, and roughly where the player is heading. */
  function aim(yaw, reach, arc) {
    const t = lock.target;
    if (t?.alive && Math.hypot(t.pos.x - player.pos.x, t.pos.z - player.pos.z) - t.def.radius < reach + 1.5) return t;
    let best = null;
    let bestScore = Infinity;
    for (let i = 0; i < enemies.list.length; i++) {
      const e = enemies.list[i];
      if (!e.alive || !e.active) continue;
      const dx = e.pos.x - player.pos.x;
      const dz = e.pos.z - player.pos.z;
      const d = Math.hypot(dx, dz) - e.def.radius;
      const off = Math.abs(angleDelta(yaw, Math.atan2(dx, dz)));
      if (d > reach || off > arc) continue;
      const score = d + off * 1.2;
      if (score < bestScore) {
        bestScore = score;
        best = e;
      }
    }
    return best;
  }
  const yawTo = (o) => Math.atan2(o.pos.x - player.pos.x, o.pos.z - player.pos.z);
  /** Where a blow without an enemy goes: where the player looks, or where they are going. */
  const heading = (wish) => wish.look ?? (wish.x !== 0 || wish.z !== 0 ? Math.atan2(wish.x, wish.z) : player.yaw);

  function startSwing(wish, special = null) {
    const { basic } = hero.def;
    const chain = basic.swings ?? swings;
    if (!special) combo = sinceSwing < COMBAT.comboGap ? (combo + 1) % chain.length : 0;
    swing = special ?? chain[combo];
    const moving = wish.x !== 0 || wish.z !== 0;
    const ahead = heading(wish);
    const foe = aim(ahead, special?.assist ?? COMBAT.assist.reach, moving ? COMBAT.assist.arc * 0.6 : COMBAT.assist.arc);
    const yaw = foe ? yawTo(foe) : ahead;
    player.face = yaw;
    struck.clear();
    actions.force(swing.action, null, null);
    if (!special) actions.rate = (basic.rate ?? 1) * COMBAT.tempo * powers.tempo;
    weight = special ? 1 : 1 / COMBAT.tempo;
    powers.recall();
    // A step into the strike, unless the enemy is already within reach.
    const gap = foe ? Math.hypot(foe.pos.x - player.pos.x, foe.pos.z - player.pos.z) - foe.def.radius - 1 : 1;
    const speed = swing.lunge * Math.min(1, Math.max(0, gap));
    if (player.grounded) { // a jump goes on as it was
      drive[0] = Math.sin(yaw) * speed;
      drive[1] = Math.cos(yaw) * speed;
      player.drive = drive;
      driveTime = COMBAT.lungeTime;
    }
    unheard = !special;
  }

  /** Bows and staffs: turns to the enemy and lets go. */
  function throwShot(wish, kind, damage, back = 0) {
    const moving = wish.x !== 0 || wish.z !== 0;
    const ahead = heading(wish);
    const foe = aim(ahead, SHOTS[kind].reach, moving ? 1.1 : 1.5);
    player.face = foe ? yawTo(foe) : ahead;
    swing = null;
    const usual = kind === hero.def.basic.shot;
    const { action, strong = action } = hero.def.basic;
    powers.send(usual ? action : strong, kind, usual ? damage / COMBAT.tempo : damage, 1, 0, back);
    if (usual) actions.rate = COMBAT.tempo * powers.tempo;
  }

  function strike() {
    const answering = counterTime > 0 && stats.counter > 0;
    const echo = inventory.rarity('espada') === 3 && (blows + 1) % LEGENDARY.espada.every === 0 ? LEGENDARY.espada.bonus : 1;
    const whole = blade() * echo * swing.damage * weight * (answering ? STATUS.counterDamage : 1) * (state.opening > 0 ? COMBAT.evade.bonus : 1);
    const { burn } = inventory.gear('espada');
    let landed = 0;
    let first = null;
    const critical = answering || echo > 1 || state.opening > 0 || powers.veil > 0;
    weighty = critical || !!swing.heavy;
    for (let i = 0; i < enemies.list.length; i++) {
      const e = enemies.list[i];
      if (!e.alive || !e.active || struck.has(e.id)) continue;
      const dx = e.pos.x - player.pos.x;
      const dz = e.pos.z - player.pos.z;
      const d = Math.hypot(dx, dz);
      if (d - e.def.radius > swing.reach || Math.abs(e.pos.y - player.pos.y) > 2.2) continue;
      if (d > e.def.radius + 0.5 && Math.abs(angleDelta(player.yaw, Math.atan2(dx, dz))) > swing.arc) continue;
      struck.add(e.id);
      if (untouched(e)) continue;
      if (!landed++) first = e;
      const k = (d - e.def.radius * 0.7) / d;
      const open = enemies.openness(e, player.pos.x, player.pos.z);
      const edge = powers.edge(e);
      const damage = whole * open * edge * powers.sway(e) * oiled(e);
      if (open < 1) events.guarded(e);
      events.hit(e, player.pos.x + dx * k, player.pos.y + Math.min(1.15, e.def.height * 0.6), player.pos.z + dz * k, !!swing.heavy);
      events.dealt(e, damage, answering ? 'counter' : echo > 1 ? 'critical' : state.opening > 0 || powers.veil > 0 ? 'critical' : edge > 1 ? 'back' : swing.heavy ? 'strong' : 'normal');
      if (swing.breaks) status.apply(e, 'bleed', damage);
      if (burn && swing.heavy) status.apply(e, 'burn', damage);
      if (powers.behind(e)) powers.hasten(mastery.back());
      powers.landed(e, damage);
      powers.brand(e);
      enemies.hurt(e, damage, player.pos.x, player.pos.z, swing.push, swing.breaks ? 2 : swing.heavy);
      if (breaker > 0 && enemies.undo(e)) breaker = 0;
      if (answering && e.alive && !e.def.boss) enemies.stagger(e, e.def.stagger * 2);
    }
    weighty = false;
    if (landed) {
      blows++;
      const chain = hero.def.basic.swings ?? swings;
      const n = chain.indexOf(swing);
      if (n >= 0) counted(n === 0 ? 1 : row === n ? n + 1 : 0, chain.length, first);
      powers.unveil();
      powers.repay();
      if (first && swing.heavy && perks.burst) powers.burst(first, whole * perks.burst);
    }
    if (landed && swing.spark && first) powers.spark(first);
    if (landed && hero.def.rage) attributes.fuel(hero.def.rage.hit * weight * (swing.heavy ? 1.5 : 1) * stats.regen);
    if (!landed) return;
    if (critical) halt(HOLD.critical);
    else if (swing.heavy) halt(HOLD.heavy);
    state.opening = 0;
    if (answering) counterTime = 0;
  }

  /** Says that a blow does nothing now, instead of showing damage that was not done. */
  function untouched(e) {
    if (!enemies.beyond(e)) return false;
    events.immune(e);
    return true;
  }

  /** Seconds each dodge takes to come back. */
  const restOf = () => dodge.rest * (1 - perks.roll);
  function refill() {
    dodges.left = dodge.charges;
    dodges.wait = 0;
  }

  function roll(wish) {
    if (dodges.left < 1) {
      events.denied('dodge', 'cooling');
      return;
    }
    if (!attributes.effort(dodge.vigor * (1 - perks.roll))) {
      events.tired();
      return;
    }
    if (dodges.left-- === dodge.charges) dodges.wait = restOf();
    const moving = wish.x !== 0 || wish.z !== 0;
    const yaw = moving ? Math.atan2(wish.x, wish.z) : player.yaw + Math.PI; // without a direction, backwards
    drive[0] = Math.sin(yaw) * dodge.speed;
    drive[1] = Math.cos(yaw) * dodge.speed;
    player.drive = drive;
    driveTime = dodge.time;
    player.face = moving ? yaw : player.yaw;
    actions.backwards = !moving;
    actions.force('roll');
    sinceSwing = 9;
    events.rolled();
  }

  const state = {
    mastery,
    enemies, projectiles, waves, target, lock, skills, status, powers, toxins, eruptions, ache,
    charge: 0, // 0 to 1, while the button is held
    slow: 0, // seconds in which the enemies move slowly, after a dodge at the last moment
    opening: 0, // and in which the next blow is worth more
    freeze: 0, // seconds the world stands still after a good hit
    blows: 0, // taken so far
    linger: 0, // and in which it then runs slow
    /** Whether the blow that is being dealt is a strong or a critical one. Read by who draws the end of a creature. */
    get weighty() { return weighty; },
    blocking: false,
    guard: 1, // what the arm behind the shield still bears (COMBAT.block.guard)
    open: 0, // seconds until a shield that was beaten down can go up again
    /** The heavy blow would be worth the most now: on a boss, after a whole row or while it cannot stand. */
    get primed() { return !!prey && prey.alive && prey.active && (rowTime > 0 || reeling(prey)); },
    sharpBonus: 0.35,
    ward: 1, // what is left of every blow, while somebody else stands between it and the player
    /** In a duel with another warden (player/duelling.js): { pace, face }. Creatures do not see the hero meanwhile, and the server says how fast the legs are. */
    apart: null,
    get dead() { return target.dead; },
    /** What the player keeps facing with free hands: the locked enemy, where they look, or null for wherever they go. */
    facing: (wish) => (lock.target && !lock.loose ? yawTo(lock.target) : wish.look ?? null),
    /** Both hands are for swimming. */
    attack() { if (!player.swimming) queued = COMBAT.buffer; },
    dodge() {
      if (player.swimming) return;
      if (dodges.left < 1 && dodges.wait > COMBAT.buffer) events.denied('dodge', 'cooling');
      else queuedDodge = COMBAT.buffer;
    },
    dodges,
    /** Seconds each dodge takes to come back, for the bar. */
    get dodgeRest() { return restOf(); },
    /** `key`: one of KEYS. */
    power(key) { powers.ask(key); },
    /** Part of the usual pace that is left to the feet while the hands are busy with a blow. */
    get footing() { return (COMBAT.footing[actions.name] ?? 0) * (swing ? hero.def.basic.feet ?? 1 : 1); },
    /** A blow or a dodge was asked for and has not come out yet. */
    get asked() { return queued > 0 || queuedDodge > 0; },
    get countering() { return counterTime > 0 && stats.counter > 0; },

    /** Everything that hurts the player goes through here. Returns what happened. */
    damage(amount, fromX, fromZ, attacker, ranged = false) {
      if (target.dead) return 'dodged';
      if (actions.name === 'roll' && actions.time > dodge.safeFrom && actions.time < dodge.safeTo) {
        if (attacker && evadedRoll !== actions.count) {
          evadedRoll = actions.count;
          state.slow = state.opening = COMBAT.evade.time + perks.evade;
          attributes.vigor = Math.min(attributes.maxVigor, attributes.vigor + COMBAT.evade.vigor);
          events.evaded();
        }
        return 'dodged';
      }
      if (mercy > 0) return 'dodged';
      const from = Math.atan2(fromX - player.pos.x, fromZ - player.pos.z);
      if (state.blocking && Math.abs(angleDelta(player.yaw, from)) < guard.arc) {
        if (guardTime < guard.parryWindow * stats.parry * (1 + perks.parry)) {
          counterTime = STATUS.counterTime;
          attributes.spend(guard.parryVigor, true);
          halt(HOLD.parry);
          mercy = 0.25;
          if (!ranged && attacker) {
            // Some keep their feet until the last blow of a row, and then lose them for longer.
            const { steady, opens = 1 } = attacker.attack ?? {};
            if (!steady) enemies.stagger(attacker, attacker.def.stagger * 2.2 * opens);
            const d = Math.hypot(attacker.pos.x - player.pos.x, attacker.pos.z - player.pos.z) || 1;
            attacker.knock.x += ((attacker.pos.x - player.pos.x) / d) * guard.parryPush * attacker.def.push;
            attacker.knock.z += ((attacker.pos.z - player.pos.z) / d) * guard.parryPush * attacker.def.push;
          }
          powers.brace(mastery.parried());
          powers.hasten(perks.sooner);
          events.parried(from);
          return 'parried';
        }
        const cost = amount * guard.vigor * stats.blockVigor;
        const bears = guard.guard;
        state.guard -= Math.max(bears.least, (amount / attributes.maxHp) * bears.wears * stats.blockVigor * (1 - inventory.gear('escudo').block * 0.5)) * (attacker?.def?.boss ? bears.great : 1);
        guardCalm = 0;
        const beaten = state.guard <= 0;
        if (beaten) {
          state.guard = 0;
          state.open = bears.open;
        }
        const holds = !beaten && attributes.vigor >= cost * (attributes.rage?.effort ?? 1);
        attributes.effort(cost, true);
        const through = soften(amount, ranged) * (1 - inventory.gear('escudo').block) * stats.leak * (holds ? 1 : 1.6);
        attributes.hurt(through);
        mercy = COMBAT.mercy * 0.5;
        push(from, holds ? 3 : 6);
        if (inventory.rarity('escudo') === 3) attributes.vigor = Math.min(attributes.maxVigor, attributes.vigor + LEGENDARY.escudo.vigor);
        events.blocked(from, holds, through);
        shell();
        if (!holds) halt(HOLD.broken);
        suffered(amount * 0.5, attacker);
        if (attributes.dead) return die();
        if (!holds) {
          state.blocking = false;
          actions.force('stun');
        }
        return 'blocked';
      }
      const taken = soften(amount, ranged);
      if (taken <= 0) { // a shell of light took it all: nobody flinches under one
        mercy = COMBAT.mercy * 0.5;
        push(from, 2);
        return 'blocked';
      }
      attributes.hurt(taken);
      const reels = taken > attributes.maxHp * COMBAT.reel;
      // Never struck again before the hands answer, and with time for a roll.
      mercy = ACTIONS[reels ? 'stun' : 'hurt'].free + COMBAT.mercy;
      if (reels) halt(HOLD.hurt);
      push(from, reels ? 8 : 4.5);
      events.hurt(taken, from, reels);
      shell();
      suffered(amount, attacker);
      if (attributes.dead) return die();
      swing = null;
      actions.force(reels ? 'stun' : 'hurt');
      return 'hurt';
    },
    /** Back on their feet in the village, with everything they had. `whole`: only gone to another land, as they are. */
    revive(whole = false) {
      target.dead = false;
      mercy = 1.5;
      if (!whole) attributes.restore();
      actions.stop();
      enemies.calm();
      projectiles.clear();
      waves.clear();
      toxins.clear();
      eruptions.clear();
      skills.clear();
      powers.clear();
      lock.clear();
      state.charge = counterTime = state.slow = state.opening = state.linger = 0;
      state.ward = 1;
      player.drive = null;
      player.face = null;
    },

    /** Before a saved or a new game is put in place. */
    reset() {
      state.revive();
      state.freeze = state.linger = 0;
      state.blocking = false;
      actions.stance = null;
      queued = queuedDodge = driveTime = mercy = heldFor = 0;
      refill();
      state.guard = 1;
      state.open = row = rowTime = 0;
      powers.reset();
      holdSpent = false;
      swing = null;
    },

    /** Runs before the player moves. Returns true while the hands are busy fighting. */
    before(dt, wish, wantsBlock, held = false) {
      shellRest = Math.max(0, shellRest - dt);
      queued = Math.max(0, queued - dt);
      queuedDodge = Math.max(0, queuedDodge - dt);
      if (dodges.left < dodge.charges && (dodges.wait -= dt) <= 0) dodges.wait = ++dodges.left < dodge.charges ? restOf() : 0;
      counterTime = Math.max(0, counterTime - dt);
      mercy = Math.max(0, mercy - dt);
      guardCalm += dt;
      rowTime = Math.max(0, rowTime - dt);
      if (state.open > 0 && (state.open -= dt) <= 0) state.guard = guard.guard.back;
      breaker = Math.max(0, breaker - dt);
      if (held) heldFor += dt;
      else {
        heldFor = 0;
        holdSpent = false;
      }
      sinceSwing += dt;
      if (target.dead) {
        state.blocking = false;
        state.charge = 0;
        actions.stance = null;
        return true;
      }
      if (driveTime > 0) {
        driveTime -= dt;
        if (driveTime <= 0) player.drive = null;
      }
      const helpless = (actions.name === 'hurt' || actions.name === 'stun') && !actions.free;
      // A roll interrupts almost anything: that is what makes it reliable.
      if (queuedDodge > 0 && !helpless && !(actions.name === 'roll' && !actions.free) && player.grounded) {
        queuedDodge = 0;
        swing = null;
        roll(wish);
      } else if (queued > 0 && !powers.waiting && !helpless && (actions.free || idle())) {
        queued = 0;
        const { shot, damage, back } = hero.def.basic;
        if (shot) throwShot(wish, shot, damage, back);
        else startSwing(wish);
      }
      const before = actions.count;
      if (powers.before(dt, wish, !helpless && (actions.free || idle() || actions.name === 'charge') && player.grounded)) {
        if (actions.name !== 'spin') swing = null;
      }
      if (powers.moving > 0) {
        player.drive = powers.drive;
        driveTime = powers.moving;
        powers.moving = 0;
      }
      if (actions.count !== before) state.charge = 0;
      target.hidden = (powers.veil > 0 && !powers.double.live) || state.apart !== null;
      target.pos = powers.double.live ? powers.double : player.pos;
      charging(dt, wish, wantsBlock, held, helpless);
      const attacking = ATTACKS.has(actions.name);
      const free = !actions.name || actions.free || idle();
      const up = wantsBlock && free && player.grounded && state.open <= 0 && (attributes.vigor > 0 || !!attributes.rage);
      if (up && !state.blocking) {
        // Tapping the key again and again does not give a parry each time.
        guardTime = guardRest < guard.parryRest ? guard.parryWindow : 0;
        if (actions.name) actions.stop();
      }
      if (!up && state.blocking) guardRest = 0;
      state.blocking = up;
      actions.stance = up ? 'block' : null;
      if (up) {
        guardTime += dt;
        const foe = (lock.loose ? null : lock.target) ?? aim(player.yaw, 9, 2.2);
        const moving = wish.x !== 0 || wish.z !== 0;
        player.face = foe ? yawTo(foe) : wish.look ?? (moving ? null : player.yaw);
      } else {
        guardRest += dt;
        if (state.open <= 0 && guardCalm > guard.guard.rest) state.guard = Math.min(1, state.guard + dt / guard.guard.mends);
      }
      return attacking || BUSY.has(actions.name);
    },

    /** Runs after the player moved. */
    after(dt) {
      if (swing && actions.name === swing.action) {
        const { hit } = ACTIONS[swing.action];
        if (unheard && actions.time >= hit - COMBAT.swish) {
          unheard = false;
          events.swing(ARCS.indexOf(swing.action));
        }
        if (actions.time >= hit && actions.time < hit + (swing.active ?? COMBAT.active)) strike();
        sinceSwing = 0;
      }
      const theirs = state.slow > 0 ? dt * COMBAT.evade.slow : dt;
      state.slow = Math.max(0, state.slow - dt);
      // The strike of this reward may still be on its way when the time runs slow.
      state.opening = Math.max(0, state.opening - dt * 0.6);
      state.active = enemies.step(theirs);
      projectiles.step(theirs, player, enemies.list);
      waves.step(theirs, player);
      eruptions.step(theirs);
      skills.step(dt);
      powers.step(dt);
      status.step(dt);
      toxins.step(dt, player);
      lock.update();
      // Bodies do not overlap. The heavier the creature, the less it gives way.
      for (let i = 0; i < enemies.list.length; i++) {
        const e = enemies.list[i];
        if (!e.alive || !e.active) continue;
        const dx = player.pos.x - e.pos.x;
        const dz = player.pos.z - e.pos.z;
        const room = e.def.radius + PLAYER.radius;
        const d = Math.hypot(dx, dz);
        if (d >= room || d < 1e-4 || player.pos.y > e.pos.y + e.def.height) continue;
        if (actions.name === 'roll' && !e.def.boss) continue; // slips past
        const give = Math.min(0.85, e.def.push);
        const over = (room - d) / d;
        player.pos.x += dx * over * (1 - give);
        player.pos.z += dz * over * (1 - give);
        e.pos.x -= dx * over * give;
        e.pos.z -= dz * over * give;
        world.resolve(player.pos, player.vel, PLAYER.radius, !player.ride);
      }
    },
  };

  /** Armour, and the amulet against what comes from afar. */
  const soften = (amount, ranged) => powers.soften(amount * state.ward * (1 - inventory.gear('armadura').guard) * inventory.tool('taken') * attributes.hide * (ranged ? inventory.charm.resist ?? 1 : 1));

  /** Holding the button after a strike gathers strength; letting go spends it. */
  function charging(dt, wish, wantsBlock, held, helpless) {
    if (actions.name !== 'charge') {
      state.charge = 0;
      if (!held || holdSpent || helpless || wantsBlock || heldFor < CHARGE.delay || !actions.free || !player.grounded) return;
      if (attributes.vigor < CHARGE.vigor && !attributes.rage) {
        holdSpent = true;
        events.tired();
        return;
      }
      actions.force('charge');
      holdSpent = true;
      swing = null;
      events.charging();
      return;
    }
    if (wantsBlock) {
      actions.stop();
      state.charge = 0;
      return;
    }
    const foe = aim(player.yaw, 7, 1.7);
    player.face = foe ? yawTo(foe) : heading(wish);
    const before = state.charge;
    state.charge = Math.min(1, before + dt / CHARGE.time);
    if (state.charge === 1 && before < 1) events.charged();
    if (held) return;
    const power = state.charge;
    state.charge = 0;
    actions.stop();
    if (power < CHARGE.least) return;
    attributes.effort(CHARGE.vigor, true);
    const [least, most] = CHARGE.damage;
    release.damage = (least + (most - least) * ((power - CHARGE.least) / (1 - CHARGE.least))) * stats.charged;
    release.breaks = power === 1;
    if (release.breaks) breaker = COMBAT.breaker;
    const { charged } = hero.def.basic;
    if (charged) throwShot(wish, charged, release.damage);
    else startSwing(wish, release);
    sinceSwing = 9;
    events.heavy(release.breaks);
  }

  /** Pain has two uses: rage, and giving it back. */
  /** The whole Crown of Ash, when there is little life left. */
  function shell() {
    if (!perks.shell || shellRest > 0 || attributes.dead || attributes.hp >= attributes.maxHp * SHELL.below) return;
    shellRest = SHELL.rest;
    powers.shelter(attributes.maxHp * perks.shell, SHELL.lasts);
  }

  function suffered(amount, attacker) {
    state.blows++;
    if (hero.def.rage) attributes.fuel(amount * hero.def.rage.hurt * stats.regen);
    powers.answer(attacker, amount);
  }

  /** Doing something a fight may interrupt. A potion on its way to the mouth is not: only a roll or a blow spills it. */
  const idle = () => CIVIL.has(actions.name) && !(actions.name === 'drink' && actions.time < ACTIONS.drink.hit);

  /** On the end of a chain: towards whoever holds it, over what comes out of the ground on the way. */
  // The feet go on sliding once the chain lets go, this much farther in all: a lot for whoever reels, hardly for others.
  const SLIDES = { reeling: 1.32, standing: 1.04 };
  function haul(e, { speed, time, shards }) {
    const a = Math.atan2(e.pos.x - player.pos.x, e.pos.z - player.pos.z);
    const d = Math.max(0, Math.hypot(e.pos.x - player.pos.x, e.pos.z - player.pos.z) - e.def.radius - 1.2);
    const slides = actions.name === 'stun' ? SLIDES.reeling : SLIDES.standing;
    const go = Math.min(speed, d / (time * slides));
    shove[0] = Math.sin(a) * go;
    shove[1] = Math.cos(a) * go;
    player.drive = shove;
    driveTime = time;
    eruptions.at(player.pos.x + shove[0] * time * slides, player.pos.z + shove[1] * time * slides, e, shards);
  }
  const shove = [0, 0];
  function push(from, speed) {
    shove[0] = -Math.sin(from) * speed;
    shove[1] = -Math.cos(from) * speed;
    player.drive = shove;
    driveTime = 0.12;
  }

  function die() {
    target.dead = true;
    player.drive = null;
    driveTime = 0;
    swing = null;
    actions.force('die', null, onDeath);
    return 'hurt';
  }
  return state;
}

/** Actions that a fight may interrupt. */
const ATTACKS = new Set(['slash1', 'slash2', 'slash3', 'heavy', 'spin', 'charge', 'cast', 'blast', 'shoot', 'stab', 'slam', 'ward', 'rush', 'hurl', 'leap', 'roar', 'call']);
const ARCS = ['slash1', 'slash2', 'slash3']; // the trail each strike leaves
const BUSY = new Set(['roll', 'hurt', 'stun']);
const CIVIL = new Set(['mine', 'gather', 'open', 'rest', 'drink', 'whistle']);
