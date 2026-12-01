/**
 * CENTRAL CONFIG — every important combat parameter lives here.
 * All values are seconds / meters / raw damage units unless noted.
 * The debug panel (backquote `) mutates this object live at runtime.
 */

export type Vec2 = { x: number; z: number };

export type AttackDef = {
  name: string;
  windup: number;
  active: number;
  recovery: number;
  damage: number;
  staggerDamage: number;
  range: number;
  telegraph: 'arc' | 'line' | 'circle';
  hitbox: 'arc' | 'line' | 'circle';
  // lunge-only
  lungeSpeed?: number;
  lungeMaxDistance?: number;
  lockAimAt?: number;
  // sweep-only
  arcSpanDeg?: number;
  // decision gates
  minRange: number;
  maxRange: number;
  weight: number;
};

export type AttackId = 'sweep' | 'lunge' | 'slam';

export interface AttackConfig {
  name: string;
  windup: number;
  active: number;
  recovery: number;
  damage: number;
  staggerDamage: number;
  range: number;
  telegraph: 'arc' | 'line' | 'circle';
  hitbox: 'arc' | 'line' | 'circle';
  lungeSpeed?: number;
  lungeMaxDistance?: number;
  lockAimAt?: number;
  arcSpanDeg?: number;
  minRange: number;
  maxRange: number;
  weight: number;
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
    maxHp: 100,
    faceLerp: 10,
    /** Basic attack (LMB). Three phases like the enemy attacks. */
    attack: {
      windup: 0.08,
      active: 0.11,
      recovery: 0.34,
      range: 2.45, // measured center-to-center; enemy radius added at test time
      damage: 9,
      staggerDamage: 12,
      lungeStep: 0.55, // small forward step during attack
      inputBuffer: 0.16,
    },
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

  enemy: {
    radius: 0.62,
    capsuleHeight: 2.1,
    maxHp: 120, // default only — each enemy def overrides it
    moveSpeed: 2.6,
    strafeSpeed: 1.9,
    turnLerp: 6.5,
    preferredMin: 4.0,
    preferredMax: 5.6,
    observeMin: 0.55, // observation pause after recovery (s)
    observeMax: 1.25,
    minPauseBetweenAttacks: 1.15, // never attacks continuously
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
    poison: { duration: 6, tickEvery: 0.5, tickDamage: 2.2 },
    paralysis: { duration: 2.4 },
    stagger: {
      duration: 2.6, // staggered (vulnerable) duration
      damageTakenMultiplier: 1.5, // extra damage taken while staggered
    },
  },

  /** The three enemy attack patterns — data driven, never hardcoded in the AI. */
  attacks: {
    sweep: {
      name: 'Horizontal Sweep',
      windup: 0.85,
      active: 0.16,
      recovery: 0.95,
      damage: 12,
      staggerDamage: 0,
      range: 3.3, // hitbox arc radius
      arcSpanDeg: 175, // hitbox arc width
      telegraph: 'arc' as const,
      hitbox: 'arc' as const,
      minRange: 0,
      maxRange: 4.4,
      weight: 1.0,
    },
    lunge: {
      name: 'Forward Strike',
      windup: 1.05,
      active: 0.3,
      recovery: 1.1,
      damage: 16,
      staggerDamage: 0,
      range: 1.25, // hitbox circle radius around lunge nose
      telegraph: 'line' as const,
      hitbox: 'line' as const,
      lungeSpeed: 10.5,
      lungeMaxDistance: 3.6,
      lockAimAt: 0.65, // fraction of windup after which aim locks
      minRange: 3.2,
      maxRange: 9.5,
      weight: 1.0,
    },
    slam: {
      name: 'Ground Slam',
      windup: 1.3,
      active: 0.18,
      recovery: 1.7,
      damage: 22,
      staggerDamage: 0,
      range: 4.15, // AoE radius centered on the enemy
      telegraph: 'circle' as const,
      hitbox: 'circle' as const,
      minRange: 0,
      maxRange: 5.2,
      weight: 1.0,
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

export const ATTACK_IDS: AttackId[] = ['sweep', 'lunge', 'slam'];
