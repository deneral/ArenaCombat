/**
 * CENTRAL CONFIG — every important combat parameter lives here.
 * All values are seconds / meters / raw damage units unless noted.
 * The debug panel (backquote `) mutates this object live at runtime.
 */

export type Vec2 = { x: number; z: number };

export type HitShape = 'arc' | 'line' | 'circle';
export type AttackId = string;

/**
 * One monster attack. Every attack LOCKS ITS AIM when the windup (red glow) starts:
 * the arc heading, dash direction or target circle is fixed on the player's position
 * at that instant and never tracks afterwards — so it is always dodgeable.
 */
export interface AttackConfig {
  name: string;
  windup: number;
  active: number;
  recovery: number;
  damage: number;
  /** arc: sector radius · line: hit radius around the moving tip · circle: AoE radius */
  range: number;
  telegraph: HitShape;
  hitbox: HitShape;
  arcSpanDeg?: number;
  /** line: tip speed (m/s) and reach */
  lungeSpeed?: number;
  lungeMaxDistance?: number;
  /** line: does the monster itself travel along the line? (default true) */
  moveSelf?: boolean;
  /** line: extra reach of the weapon tip ahead of the body nose (e.g. a scorpion tail), metres */
  tipOffset?: number;
  /** line: dash exactly to the locked player position (+ overshoot), capped by lungeMaxDistance */
  dashToTarget?: boolean;
  /** circle: centered on the monster (default) or on the locked player position */
  center?: 'self' | 'target';
  /** monster sinks into the ground during windup and erupts at the locked target (needs center:'target') */
  burrow?: boolean;
  /** follow-up attack executed right after this one (aim re-locks on the player) */
  chain?: { to: AttackId; chance: number; windup: number };
  /** false = only reachable through a chain */
  selectable?: boolean;
  /** decision gates (distance monster -> player when choosing) */
  minRange: number;
  maxRange: number;
}

export const CONFIG = {
  meta: {
    version: '1.0.0',
    fixedClampDt: 1 / 20, // max sim step per frame (s)
  },

  arena: {
    radius: 13.5,
    wallHeight: 1.3,
    groundColor: 0x8d8d92,
    wallColor: 0x2a2c33,
    fogDensity: 0.014,
  },

  camera: {
    fov: 57,
    distance: 6.4, // base horizontal distance behind player
    height: 2.35, // above player
    rightOffset: 0.95, // over-the-right-shoulder offset
    minDistance: 3.6,
    maxDistance: 10.5,
    separationGain: 0.34, // extra distance per unit of player-enemy separation
    posDamp: 7.5, // position smoothing (higher = snappier)
    lookDamp: 9.0,
    lookTargetEnemyBias: 0.62, // 0 = look at player, 1 = look at enemy
    lookHeight: 1.25,
    groundClearance: 0.55, // camera never goes below this height
    fovKickPerfect: 9, // FOV punch on perfect dodge
    shakeMax: 0.13, // max positional shake (m)
  },

  player: {
    radius: 0.42,
    capsuleHeight: 1.75,
    maxHp: 1000,
    faceLerp: 10,
    // attack timings / damage come from the equipped weapon class (see WEAPON_CLASSES in data.ts)
    attackInputBuffer: 0.16, // seconds an early attack press is remembered
    /** Pressing attack when out of reach: the player dashes in to hit range first. Ranged weapons never dash. */
    approach: { speed: 22, maxTime: 0.42, stopMargin: 0.3 },
    /** Directional dodge (WASD). Startup -> active(i-frames) -> recovery. */
    dodge: {
      startup: 0.07,
      active: 0.2, // invulnerability window
      recovery: 0.16,
      distance: 4.4, // total horizontal displacement (m)
      inputBuffer: 0.18,
      afterimageInterval: 0.03,
    },
  },

  /** Longbow projectiles (arrow flight + hit radius). */
  bow: {
    arrowSpeed: 36, // m/s
    arrowRadius: 0.32, // hit radius around the arrow tip
    maxDist: 32, // arrows die after this travel (m)
  },

  /**
   * Procedural player animation (see player-anim.ts). The capsule never changes shape in the mesh
   * sense: motion is conveyed with lean, squash & stretch, tumble, whirl and spring overshoot.
   */
  anim: {
    intensity: 1, // global exaggeration of every pose (0 = rigid capsule, 2 = cartoony)
    idle: 1, // breathing / weight-shift amount
    hurt: 1, // flinch strength when hit
    rollSquash: 0.64, // body height multiplier while tumbling (smaller = tighter ball)
    rollSpins: 1, // full tumbles per roll
    slideLean: 0.95, // backward lean of the slide (rad)
    dodgeStyle: 'auto' as 'auto' | 'roll' | 'slide', // auto: forward / sideways = roll, backward = slide
    follow: 26, // pose smoothing (higher = snappier, lower = floatier)
    dust: true, // dust puffs when rolling / sliding / dashing
  },

  enemy: {
    radius: 0.62, // default only — each monster def sets its own
    capsuleHeight: 2.1,
    maxHp: 1200, // default only — each enemy def overrides it
    moveSpeed: 2.6,
    strafeSpeed: 1.9,
    turnLerp: 6.5,
    preferredMin: 4.0, // defaults — each monster overrides in EnemyDef.ai
    preferredMax: 5.6,
    observeMin: 0.45, // observation pause after recovery (s)
    observeMax: 1.0,
    minPauseBetweenAttacks: 0.9, // never attacks continuously
  },

  /**
   * Ailments. Buildup is applied per hit from the equipped weapon (values on
   * weapons) and accumulates on the enemy. Crossing the enemy's threshold
   * triggers the ailment; buildup decays when you stop hitting.
   */
  ailments: {
    decayDelay: 2.0, // seconds without taking a hit before buildup decays
    decayRate: 6, // buildup units / s (each ailment)
    thresholdMult: 1.0, // global multiplier on every enemy's thresholds (debug)
    poison: { duration: 6, tickEvery: 0.5, tickDamage: 22 },
    paralysis: { duration: 2.4 },
    stagger: {
      duration: 2.6, // staggered (vulnerable) duration
      damageTakenMultiplier: 1.5, // extra damage taken while staggered
    },
  },

  /** Attack library — each monster picks from this by id (see EnemyDef.attacks in data.ts). */
  attacks: {
    // WINDUPS follow a colossus rhythm: the heavier the species, the longer and more readable the telegraph
    // (wolf ~0.85-1.3s, mantis ~0.78-1.9s, scorpion ~1.05-2.1s, drakes ~1.3-1.8s, bear ~1.9-2.7s). The red glow,
    // the ground telegraph and the creature's wind-up pose all run on exactly this timer.
    // ---- Fangmaw (wolf): fast, short windups
    snap: {
      name: 'Snap', windup: 0.85, active: 0.12, recovery: 0.55, damage: 90, range: 2.7, arcSpanDeg: 85,
      telegraph: 'arc', hitbox: 'arc', minRange: 0, maxRange: 3.4,
    },
    pounce: {
      name: 'Pounce', windup: 1.3, active: 0.4, recovery: 1.0, damage: 140, range: 1.0,
      telegraph: 'line', hitbox: 'line', lungeSpeed: 19, lungeMaxDistance: 8.5, dashToTarget: true,
      minRange: 3.8, maxRange: 11,
    },
    rend: {
      name: 'Rending Claws', windup: 0.95, active: 0.12, recovery: 0.4, damage: 80, range: 2.9, arcSpanDeg: 130,
      telegraph: 'arc', hitbox: 'arc', chain: { to: 'rend_b', chance: 0.85, windup: 0.6 }, minRange: 0, maxRange: 3.4,
    },
    rend_b: {
      name: 'Rending Claws II', windup: 0.6, active: 0.14, recovery: 0.95, damage: 120, range: 3.1, arcSpanDeg: 150,
      telegraph: 'arc', hitbox: 'arc', selectable: false, minRange: 0, maxRange: 4,
    },
    // ---- Stonehide (bear): heavy paws, rear-up slam, rockslide charge
    maul: {
      name: 'Mauling Paws', windup: 1.9, active: 0.18, recovery: 1.3, damage: 240, range: 3.7, arcSpanDeg: 110,
      telegraph: 'arc', hitbox: 'arc', chain: { to: 'rake', chance: 0.35, windup: 1.0 }, minRange: 0, maxRange: 4.6,
    },
    rake: {
      name: 'Raking Claws', windup: 1.0, active: 0.16, recovery: 1.5, damage: 180, range: 3.4, arcSpanDeg: 180,
      telegraph: 'arc', hitbox: 'arc', selectable: false, minRange: 0, maxRange: 4.4,
    },
    slam: {
      name: 'Ground Slam', windup: 2.7, active: 0.2, recovery: 1.8, damage: 260, range: 4.7,
      telegraph: 'circle', hitbox: 'circle', minRange: 0, maxRange: 5.6,
    },
    charge: {
      name: 'Rockslide Charge', windup: 2.2, active: 0.55, recovery: 1.7, damage: 220, range: 1.1,
      telegraph: 'line', hitbox: 'line', lungeSpeed: 13, lungeMaxDistance: 11, dashToTarget: true,
      minRange: 3.8, maxRange: 12.5,
    },
    // ---- Venomtail (scorpion): reach and ambush
    pinch: {
      name: 'Claw Pinch', windup: 1.05, active: 0.12, recovery: 0.8, damage: 110, range: 3.3, arcSpanDeg: 100,
      telegraph: 'arc', hitbox: 'arc', minRange: 0, maxRange: 3.9,
    },
    stinger: {
      name: 'Tail Stinger', windup: 1.5, active: 0.25, recovery: 1.15, damage: 150, range: 0.75,
      telegraph: 'line', hitbox: 'line', lungeSpeed: 24, lungeMaxDistance: 3.4, dashToTarget: true, tipOffset: 0.9,
      minRange: 1.5, maxRange: 6.4,
    },
    burrow: {
      name: 'Burrow Ambush', windup: 2.1, active: 0.22, recovery: 1.2, damage: 180, range: 2.7,
      telegraph: 'circle', hitbox: 'circle', center: 'target', burrow: true, minRange: 4, maxRange: 13,
    },
    // ---- Sawclaw (mantis): blade-limb duelist
    shear: {
      name: 'Shearing Scythes', windup: 0.78, active: 0.12, recovery: 0.5, damage: 100, range: 2.95, arcSpanDeg: 115,
      telegraph: 'arc', hitbox: 'arc', chain: { to: 'shear_b', chance: 0.8, windup: 0.55 }, minRange: 0, maxRange: 3.6,
    },
    shear_b: {
      name: 'Shearing Scythes II', windup: 0.62, active: 0.14, recovery: 0.9, damage: 130, range: 3.15, arcSpanDeg: 150,
      telegraph: 'arc', hitbox: 'arc', selectable: false, minRange: 0, maxRange: 4,
    },
    whirl: {
      name: 'Scythe Whirl', windup: 1.9, active: 0.32, recovery: 1.0, damage: 150, range: 3.0,
      telegraph: 'circle', hitbox: 'circle', minRange: 0, maxRange: 3.5,
    },
    // ---- Drakes: tail sweep, leaping bite, rearing elemental spit
    sweep: {
      name: 'Tail Sweep', windup: 1.35, active: 0.22, recovery: 0.95, damage: 140, range: 3.9, arcSpanDeg: 210,
      telegraph: 'arc', hitbox: 'arc', minRange: 0, maxRange: 4.8,
    },
    ember_spit: {
      name: 'Ember Spit', windup: 1.8, active: 0.22, recovery: 1.15, damage: 170, range: 2.2,
      telegraph: 'circle', hitbox: 'circle', center: 'target', minRange: 4.2, maxRange: 14,
    },
    spark_spit: {
      name: 'Arc Bolt', windup: 1.45, active: 0.18, recovery: 0.9, damage: 140, range: 1.9,
      telegraph: 'circle', hitbox: 'circle', center: 'target', minRange: 3.8, maxRange: 13,
    },
  } satisfies Record<string, AttackConfig>,

  perfectDodge: {
    slowmoScale: 0.2, // time scale during perfect dodge
    slowmoHold: 0.85, // real seconds held at slowmoScale
    slowmoRelease: 0.35, // ramp back time
    staggerGain: 6, // stagger buildup added by a perfect dodge
    counterWindow: 2.0, // counterattack opportunity duration (s)
    counterDamageMult: 1.4,
    counterStaggerMult: 2.1, // multiplies ALL ailment buildup on the counter hit
  },

  hitstop: {
    onPlayerHit: { duration: 0.09, scale: 0.05 },
    onEnemyHit: { duration: 0.11, scale: 0.05 },
  },

  /** Global tuning knobs exposed in the debug panel. */
  tuning: {
    enemySpeedMult: 1.0,
    enemyDamageMult: 1.0,
    windupMult: 1.0, // scales every enemy windup
    playerDamageMult: 1.0,
  },
};

export type MutableConfig = typeof CONFIG;

export const ATTACK_IDS: AttackId[] = Object.keys(CONFIG.attacks);
