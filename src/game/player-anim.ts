/**
 * PLAYER ANIMATION — procedural, capsule-only, no THREE dependency (unit testable).
 *
 * A capsule is rotationally symmetric, so yaw is invisible. Everything is therefore told with:
 *   lean   – the top of the capsule tips toward / away from something (forward + right, radians)
 *   whirl  – the top circles around (spin attacks read as a wobbling top)
 *   tumble – a full roll around a horizontal axis (dodge rolls)
 *   squash – volume-preserving squash & stretch (sy = length scale, sx = sz = widen / sqrt(sy))
 *   air    – hop height; the body is otherwise always grounded so leaning never sinks into the floor
 *   shake  – high-frequency tremble (charging, impacts)
 *   glow   – emissive flash (hurt, counter-ready, charge heat)
 * plus weapon hands (position / orientation of the sword, daggers or great sword in the body frame)
 * and a spring layer (flinch / recoil / pulses) that overshoots and settles on top.
 *
 * Pipeline per frame:  AnimInput (game state) -> computeTarget() authored Pose
 *   -> PlayerAnimator smoothing + springs -> resolvePose() -> numbers the Player applies to the mesh.
 *
 * Local frame: +Z = toward the enemy (forward), "right" = the character's right hand.
 */
import { CONFIG } from './config';
import { WEAPON_CLASSES, type WeaponType } from './data';
import { WEAPON_TIP, type WeaponXf } from './weapons';

// ------------------------------------------------------------------ types

export interface Pose {
  leanF: number; // top moves forward (+) / backward (-)
  leanR: number; // top moves to the character's right (+) / left (-)
  whirlAmp: number; // radius of the circling lean
  whirlAng: number; // angle of the circling lean (rad, not smoothed)
  tumble: number; // roll angle (rad, not smoothed)
  tumbleR: number; // roll travel direction, local right component (unit)
  tumbleF: number; // roll travel direction, local forward component (unit)
  ball: number; // 0..1 treat the body as a ball for ground clearance (tumbling)
  sy: number; // length scale (squash < 1 < stretch)
  widen: number; // extra radial scale
  air: number; // height above the ground contact (m)
  shake: number; // tremble amplitude (rad)
  glow: number; // emissive flash 0..1
  glowHex: number;
  rate: number; // smoothing multiplier (>1 = snappier)
  // weapon hands in the BODY frame (+Z forward, right = -X). a = main hand, b = off hand (daggers only)
  ax: number; ay: number; az: number; arx: number; ary: number; arz: number; aSpin: number;
  bx: number; by: number; bz: number; brx: number; bry: number; brz: number; bSpin: number; bvis: number;
}

export const REST: Readonly<Pose> = {
  leanF: 0, leanR: 0, whirlAmp: 0, whirlAng: 0, tumble: 0, tumbleR: 0, tumbleF: 1, ball: 0,
  sy: 1, widen: 1, air: 0, shake: 0, glow: 0, glowHex: 0xffffff, rate: 1,
  ax: 0, ay: 0, az: 0, arx: 0, ary: 0, arz: 0, aSpin: 0, bx: 0, by: 0, bz: 0, brx: 0, bry: 0, brz: 0, bSpin: 0, bvis: 0,
};

export interface Resolved {
  /** body.position.y (local, the group already sits at half capsule height) */
  oy: number;
  leanF: number; // pitch (rad) applied as rotation.x
  leanR: number; // roll  (rad) applied as rotation.z
  tumble: number;
  axisX: number; // tumble axis in the body frame (unit, horizontal)
  axisZ: number;
  sx: number;
  sy: number;
  sz: number;
  glow: number;
  glowHex: number;
  /** Weapon hands, ready for placeWeapon(). */
  wa: WeaponXf;
  wb: WeaponXf;
}

export type DodgeStyle = 'roll' | 'slide';
export type AnimDodgePhase = 'startup' | 'active' | 'recovery';
export type AnimAttackPhase = 'approach' | 'charge' | 'windup' | 'active' | 'recovery';

export interface AnimInput {
  /** Equipped weapon class (drives the hand poses). */
  weapon: WeaponType;
  dead: boolean;
  deadT: number;
  victory: boolean;
  victoryT: number;
  counterReady: boolean;
  /** Sword & shield: shield raised (guard state). */
  guard: null | { t: number; perfect: number; riposte: boolean };
  dodge: null | {
    phase: AnimDodgePhase;
    t: number;
    startup: number;
    active: number;
    recovery: number;
    r: number; // travel direction in the character's frame: right component
    f: number; // forward component
    style: DodgeStyle;
  };
  attack: null | {
    phase: AnimAttackPhase;
    t: number;
    weapon: WeaponType;
    step: number;
    windup: number;
    active: number;
    recovery: number;
    charge: number; // 0..1 while charging
    chargeLevel: number; // -1 none, 0 charged, 1 max (while charging OR for the release strike)
    charged: boolean; // this swing is a charge release
    power: number; // 0 normal, 1 an empowered swing (Riposte, Counter-Thrust, Snaring Lash)
  };
}

export const IDLE_INPUT: AnimInput = {
  weapon: 'sword', dead: false, deadT: 0, victory: false, victoryT: 0, counterReady: false, guard: null, dodge: null, attack: null,
};

// ------------------------------------------------------------------ math helpers

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
const TAU = Math.PI * 2;

type Ease = (t: number) => number;
export const ease = {
  lin: ((t) => t) as Ease,
  out2: ((t) => 1 - (1 - t) * (1 - t)) as Ease,
  out3: ((t) => 1 - Math.pow(1 - t, 3)) as Ease,
  in2: ((t) => t * t) as Ease,
  in3: ((t) => t * t * t) as Ease,
  io: ((t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)) as Ease,
  sine: ((t) => 0.5 - 0.5 * Math.cos(Math.PI * t)) as Ease,
  back: ((t) => {
    const c1 = 1.25;
    const c3 = c1 + 1;
    return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
  }) as Ease,
};

function P(o: Partial<Pose>): Pose {
  return { ...REST, ...o };
}

const NUM_KEYS = ['leanF', 'leanR', 'whirlAmp', 'whirlAng', 'tumble', 'tumbleR', 'tumbleF', 'ball', 'sy', 'widen', 'air', 'shake', 'glow', 'rate',
  'ax', 'ay', 'az', 'arx', 'ary', 'arz', 'aSpin', 'bx', 'by', 'bz', 'brx', 'bry', 'brz', 'bSpin', 'bvis'] as const;

export function mixPose(a: Pose, b: Pose, k: number): Pose {
  const out = { ...a };
  for (const key of NUM_KEYS) out[key] = lerp(a[key], b[key], k);
  out.glowHex = k < 0.5 ? a.glowHex : b.glowHex;
  return out;
}

type Key = [t: number, pose: Pose, ease?: Ease];

/** Piecewise pose track over normalized time 0..1. Each key's ease shapes the segment that ENDS on it. */
function track(keys: Key[], p: number): Pose {
  const x = clamp01(p);
  if (x <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    if (x <= keys[i][0]) {
      const [t0, p0] = keys[i - 1];
      const [t1, p1, e] = keys[i];
      const k = t1 > t0 ? (x - t0) / (t1 - t0) : 1;
      return mixPose(p0, p1, (e ?? ease.lin)(k));
    }
  }
  return keys[keys.length - 1][1];
}

const prog = (t: number, dur: number) => (dur > 1e-6 ? clamp01(t / dur) : 1);

/** Capsule geometry numbers (match Player). */
function dims() {
  const R = CONFIG.player.radius;
  const H = CONFIG.player.capsuleHeight;
  return { R, H, half: H / 2, hl: (H - 2 * R) / 2 };
}

/** Lowest point of a scaled, tilted capsule below its center (m). Verified against real geometry in tests. */
export function capsuleExtent(sx: number, sy: number, tilt: number): number {
  const { R, hl } = dims();
  const c = Math.cos(tilt);
  const s = Math.sin(tilt);
  return hl * sy * c + R * Math.sqrt((sy * c) * (sy * c) + (sx * s) * (sx * s));
}

// ------------------------------------------------------------------ authored poses

const STANCE = P({ sy: 0.93, leanF: 0.12, widen: 1.02 }); // low fighting crouch (dagger combo)

function idle(t: number, counterReady: boolean): Pose {
  const I = CONFIG.anim.idle;
  const b = Math.sin(t * 5.4);
  const sway = Math.sin(t * 2.1 + 0.6);
  if (counterReady) {
    return P({
      sy: 0.95 + 0.012 * b, leanF: 0.16, leanR: 0.03 * sway, widen: 1.02,
      glow: 0.25 + 0.2 * (0.5 + 0.5 * Math.sin(t * 10)), glowHex: 0x36e0d8,
    });
  }
  return P({ sy: 1 + 0.018 * I * b, leanF: 0.05 * I + 0.012 * I * b, leanR: 0.028 * I * sway });
}

function dodgePose(d: NonNullable<AnimInput['dodge']>): Pose {
  const A = CONFIG.anim;
  const style = d.style;
  const len = Math.hypot(d.r, d.f) || 1;
  const r = d.r / len;
  const f = d.f / len;

  if (style === 'roll') {
    const squash = A.rollSquash;
    const full = TAU * Math.round(Math.max(1, A.rollSpins));
    const dirR = { tumbleR: r, tumbleF: f };
    if (d.phase === 'startup') {
      const k = ease.out3(prog(d.t, d.startup));
      // anticipation: crouch and dip toward the roll
      return mixPose(REST, P({ sy: 0.82, widen: 1.06, leanF: f * 0.3, leanR: r * 0.3, rate: 2, ...dirR }), k);
    }
    if (d.phase === 'active') {
      const p = prog(d.t, d.active);
      const into = ease.out2(clamp01(p / 0.18)); // fold into a ball in the first moments
      const hop = Math.sin(Math.PI * p);
      return P({
        sy: lerp(0.82, squash, into), widen: lerp(1.06, 1.02, into),
        leanF: f * 0.3 * (1 - into), leanR: r * 0.3 * (1 - into),
        tumble: full * ease.io(p), ball: into, air: 0.1 * hop, rate: 3, ...dirR,
      });
    }
    const p = prog(d.t, d.recovery);
    // unroll: pop up with overshoot while skidding forward, leaning into the travel direction
    const lean = 0.42 * Math.sin(Math.PI * p);
    return P({
      sy: lerp(squash, 1, ease.back(p)), widen: lerp(1.02, 1, p),
      leanF: f * lean, leanR: r * lean, tumble: full, tumbleR: r, tumbleF: f, ball: 1 - ease.out2(clamp01(p / 0.3)), rate: 2,
    });
  }

  // slide: feet lead, the torso lags behind and the body skids low along the ground
  const lean = A.slideLean;
  const back = { leanF: -f * lean, leanR: -r * lean };
  if (d.phase === 'startup') {
    const k = ease.out3(prog(d.t, d.startup));
    return mixPose(REST, P({ sy: 0.88, widen: 1.04, leanF: -f * lean * 0.35, leanR: -r * lean * 0.35, rate: 2 }), k);
  }
  if (d.phase === 'active') {
    const p = prog(d.t, d.active);
    const k = ease.out3(clamp01(p / 0.55));
    const wob = Math.sin(p * 9) * 0.04 * (1 - p);
    return P({
      sy: lerp(0.88, 0.76, k), widen: lerp(1.04, 1.1, k),
      leanF: lerp(-f * lean * 0.35, back.leanF, k) + wob, leanR: lerp(-r * lean * 0.35, back.leanR, k) - wob,
      shake: 0.012, rate: 3,
    });
  }
  const p = prog(d.t, d.recovery);
  return P({
    sy: lerp(0.76, 1, ease.back(p)), widen: lerp(1.1, 1, p),
    leanF: back.leanF * (1 - ease.out3(p)), leanR: back.leanR * (1 - ease.out3(p)), rate: 2,
  });
}

// ---- attacks

const SWORD_COIL = P({ leanF: -0.22, leanR: 0.42, sy: 0.93, widen: 1.03 });
const SWORD_MID = P({ leanF: 0.3, leanR: -0.1, sy: 1.1, widen: 0.96 });
const SWORD_END = P({ leanF: 0.42, leanR: -0.58, sy: 1.03 });

function swordPose(a: NonNullable<AnimInput['attack']>): Pose {
  if (a.phase === 'windup') return mixPose(REST, SWORD_COIL, ease.out3(prog(a.t, a.windup)));
  if (a.phase === 'active') {
    return { ...track([[0, SWORD_COIL], [0.45, SWORD_MID, ease.out3], [1, SWORD_END, ease.out2]], prog(a.t, a.active)), rate: 3.5 };
  }
  return mixPose(SWORD_END, REST, ease.back(prog(a.t, a.recovery)));
}

const GS_UP = P({ leanF: -0.62, leanR: 0.32, sy: 1.22, widen: 0.94, air: 0.28 });
const GS_SLAM = P({ leanF: 0.85, leanR: -0.3, sy: 0.72, widen: 1.2 });

function greatswordPose(a: NonNullable<AnimInput['attack']>): Pose {
  const lvl = a.charged ? a.chargeLevel : -1;
  const up = lvl >= 1 ? P({ ...GS_UP, leanF: -0.8, sy: 1.3, air: 0.38 }) : lvl === 0 ? P({ ...GS_UP, leanF: -0.72, sy: 1.26, air: 0.32 }) : GS_UP;
  const slam = lvl >= 1 ? P({ ...GS_SLAM, leanF: 1.05, sy: 0.62, widen: 1.28 }) : lvl === 0 ? P({ ...GS_SLAM, leanF: 0.95, sy: 0.67, widen: 1.24 }) : GS_SLAM;
  const chargedEntry = chargePose(1, lvl < 0 ? 0 : lvl);

  if (a.phase === 'windup') {
    const p = prog(a.t, a.windup);
    if (a.charged) return mixPose(chargedEntry, up, ease.out3(p));
    return track([[0, REST], [0.6, P({ leanF: -0.35, leanR: 0.25, sy: 1.14, air: 0.14 }), ease.out3], [1, up, ease.io]], p);
  }
  if (a.phase === 'active') {
    const p = prog(a.t, a.active);
    if (lvl >= 1) {
      // max charge: whirl the top twice, then drive it into the ground
      const spin = ease.io(clamp01(p / 0.8));
      const base = mixPose(up, slam, ease.in3(p));
      return { ...base, whirlAmp: 0.5 * Math.sin(Math.PI * clamp01(p / 0.9)), whirlAng: TAU * 2 * spin, rate: 3.5 };
    }
    return { ...mixPose(up, slam, ease.in3(p)), rate: 3.5 };
  }
  const p = prog(a.t, a.recovery);
  const tremor = 0.05 * Math.exp(-p * 12) * Math.sin(p * 90);
  const held = track([[0, slam], [0.32, slam], [1, REST, ease.back]], p);
  return { ...held, leanF: held.leanF + tremor, shake: 0.02 * (1 - p) };
}

function daggerPose(a: NonNullable<AnimInput['attack']>): Pose {
  const step = a.step;
  if (step === 3) {
    const coil = P({ leanF: -0.3, sy: 0.8, widen: 1.08 });
    const end = P({ leanF: 0.5, sy: 1.12, widen: 0.97, whirlAmp: 0.34 });
    if (a.phase === 'windup') return mixPose(STANCE, coil, ease.out3(prog(a.t, a.windup)));
    if (a.phase === 'active') {
      const p = prog(a.t, a.active);
      return { ...mixPose(coil, end, ease.out2(p)), whirlAmp: 0.5 * Math.sin(Math.PI * p) + 0.34 * p, whirlAng: TAU * ease.io(p), rate: 3.5 };
    }
    const p = prog(a.t, a.recovery);
    const base = mixPose(end, REST, ease.back(p));
    return { ...base, whirlAmp: 0.34 * (1 - p) * (1 - p), whirlAng: TAU + Math.PI * 3 * p };
  }

  // hits 1-2: crossing slashes (right->left, then left->right); hit 3: thrust
  const dir = a.step === 1 ? -1 : 1;
  const thrust = a.step === 2;
  const coil = thrust ? P({ leanF: -0.25, sy: 0.88, widen: 1.05 }) : P({ leanR: 0.36 * dir, leanF: -0.08, sy: 0.9, widen: 1.04 });
  const end = thrust ? P({ leanF: 0.62, leanR: 0.08, sy: 1.14, widen: 0.95 }) : P({ leanR: -0.42 * dir, leanF: 0.36, sy: 1.05, widen: 0.98 });
  if (a.phase === 'windup') return mixPose(STANCE, coil, ease.out3(prog(a.t, a.windup)));
  if (a.phase === 'active') return { ...mixPose(coil, end, ease.out2(prog(a.t, a.active))), rate: 4 };
  return mixPose(end, STANCE, ease.out3(prog(a.t, a.recovery)));
}

/** Spear thrust: coil back, drive the point home, settle. power=1: the leaping Counter-Thrust (aims up into the leap). */
function spearPose(a: NonNullable<AnimInput['attack']>): Pose {
  const lvl = a.power > 0.5 ? 1 : 0;
  const coil = lvl ? P({ leanF: -0.34, sy: 0.9, widen: 1.06 }) : P({ leanF: -0.18, sy: 0.94, widen: 1.03 });
  const end = lvl
    ? P({ leanF: 0.55, sy: 1.14, widen: 0.95, air: 0.16 })
    : P({ leanF: 0.5, sy: 1.1, widen: 0.96 });
  if (a.phase === 'windup') return mixPose(REST, coil, ease.out3(prog(a.t, a.windup)));
  if (a.phase === 'active') return { ...mixPose(coil, end, ease.out2(prog(a.t, a.active))), rate: 4 };
  const p = prog(a.t, a.recovery);
  return { ...mixPose(end, REST, ease.back(p)), air: end.air * (1 - ease.out2(p)) };
}

/** Whip crack: coil the lash overhead, snap it forward. power=1: the full-whirl Snaring Lash. */
function whipPose(a: NonNullable<AnimInput['attack']>): Pose {
  const lvl = a.power > 0.5 ? 1 : 0;
  const coil = P({ leanF: -0.16, leanR: 0.36, sy: 0.94, widen: 1.05 });
  const end = P({ leanF: 0.34, sy: 1.04, widen: 0.98 });
  if (a.phase === 'windup') return mixPose(REST, coil, ease.out3(prog(a.t, a.windup)));
  if (a.phase === 'active') {
    const p = prog(a.t, a.active);
    const base = { ...mixPose(coil, end, ease.out2(p)), rate: 3.5 };
    if (!lvl) return base;
    // the snare whirls the whole arm around the body once; amplitude ramps 0 -> peak -> 0 (no pops)
    return { ...base, whirlAmp: 0.55 * Math.sin(Math.PI * p), whirlAng: TAU * ease.io(p) };
  }
  return mixPose(end, REST, ease.out3(prog(a.t, a.recovery)));
}

/** Bow: quick shot snaps; the draw is a steady aim (shake builds, glow heats). */
function bowPose(a: NonNullable<AnimInput['attack']>): Pose {
  if (a.phase === 'charge') return chargePose(a.charge, a.chargeLevel);
  const aim = P({ leanF: 0.1, sy: 0.96, widen: 1.03 });
  const snap = P({ leanF: 0.24, sy: 1.06, widen: 0.97 });
  if (a.phase === 'windup') return mixPose(REST, aim, ease.out2(prog(a.t, a.windup)));
  if (a.phase === 'active') return { ...mixPose(aim, snap, ease.out2(prog(a.t, a.active))), rate: 4 };
  // recoil: the release kicks the body back a touch
  const p = prog(a.t, a.recovery);
  return { ...mixPose(snap, REST, ease.out3(p)), shake: 0.012 * (1 - p), leanF: 0.24 * (1 - p) - 0.06 * p };
}

/** Guard stance (sword & shield): crouched behind the raised buckler. */
function guardPose(g: NonNullable<AnimInput['guard']>): Pose {
  const settle = Math.min(1, g.t / 0.12);
  const inPerfect = g.perfect > 0;
  const pulse = 0.5 + 0.5 * Math.sin(g.t * 22);
  return P({
    leanF: 0.14 * settle, sy: 0.88, widen: 1.07, rate: 2.5,
    glow: g.riposte ? 0.4 : inPerfect ? 0.2 + 0.35 * pulse : 0,
    glowHex: g.riposte ? 0xffd27a : 0x36e0d8,
  });
}

/** Great sword charge-up. f = charge fraction 0..1, level = charge level reached (-1..1). */
function chargePose(f: number, level: number): Pose {
  return P({
    leanF: -0.3 - 0.25 * f, leanR: 0.1, sy: 0.9 - 0.15 * f, widen: 1 + 0.07 * f,
    shake: 0.012 + 0.05 * f, glow: 0.12 + 0.5 * f, glowHex: level >= 1 ? 0xff3a18 : level === 0 ? 0xff9a20 : 0xffe08a,
  });
}

function approachPose(weapon: WeaponType): Pose {
  if (weapon === 'dagger') return P({ leanF: 0.72, sy: 1.05, widen: 0.97, rate: 2 });
  if (weapon === 'greatsword') return P({ leanF: 0.46, sy: 0.98, widen: 1.03, shake: 0.02, rate: 1.5 });
  if (weapon === 'spear') return P({ leanF: 0.4, sy: 0.97, widen: 1.04, rate: 2 });
  return P({ leanF: 0.56, leanR: -0.05, sy: 1.1, widen: 0.96, rate: 2 });
}

function attackPose(a: NonNullable<AnimInput['attack']>): Pose {
  if (a.phase === 'approach') return approachPose(a.weapon);
  if (a.phase === 'charge') return chargePose(a.charge, a.chargeLevel);
  switch (a.weapon) {
    case 'dagger': return daggerPose(a);
    case 'greatsword': return greatswordPose(a);
    case 'spear': return spearPose(a);
    case 'whip': return whipPose(a);
    case 'bow': return bowPose(a);
    default: return swordPose(a);
  }
}

function deathPose(t: number): Pose {
  const fall = 0.62;
  const p = clamp01(t / fall);
  const down = ease.in2(p);
  const landed = Math.max(0, t - fall);
  const bounce = 0.09 * Math.exp(-landed * 9) * Math.abs(Math.sin(landed * 16));
  const splat = Math.exp(-landed * 14);
  return P({
    leanF: -(Math.PI / 2) * down - 0.06 * Math.exp(-landed * 8) * Math.sin(landed * 20),
    leanR: 0.14 * Math.sin(p * Math.PI),
    sy: lerp(1, 0.9, down) - 0.08 * splat, widen: 1 + 0.06 * splat,
    air: bounce, rate: 2.5,
  });
}

function victoryPose(t: number): Pose {
  // three cheerful hops that settle into a stretch
  const hops = 3;
  const dur = 0.52;
  const k = t / dur;
  if (k >= hops) return P({ sy: 1.03 + 0.02 * Math.sin(t * 5.4), leanF: 0.02 });
  const ph = k - Math.floor(k);
  const arc = Math.sin(Math.PI * ph);
  const decay = 1 - Math.floor(k) * 0.28;
  const crouch = ph < 0.18 ? ease.out2(ph / 0.18) : 0;
  return P({ air: 0.34 * decay * arc, sy: 1 + 0.12 * arc - 0.14 * crouch * (1 - arc), widen: 1 - 0.04 * arc + 0.05 * crouch, leanF: -0.06 * arc });
}


// ---- weapon hands

const TAU_ = Math.PI * 2;
const WKEYS = ['ax', 'ay', 'az', 'arx', 'ary', 'arz', 'aSpin', 'bx', 'by', 'bz', 'brx', 'bry', 'brz', 'bSpin', 'bvis'] as const;

interface Hand { x?: number; y?: number; z?: number; rx?: number; ry?: number; rz?: number; spin?: number }

/** A weapon-only pose (every non-weapon channel stays at rest, so mixPose / track work on it). */
function H(a: Hand, b?: Hand): Pose {
  return P({
    ax: a.x ?? 0, ay: a.y ?? 0, az: a.z ?? 0, arx: a.rx ?? 0, ary: a.ry ?? 0, arz: a.rz ?? 0, aSpin: a.spin ?? 0,
    ...(b ? { bx: b.x ?? 0, by: b.y ?? 0, bz: b.z ?? 0, brx: b.rx ?? 0, bry: b.ry ?? 0, brz: b.rz ?? 0, bSpin: b.spin ?? 0, bvis: 1 } : {}),
  });
}

/** A hand circling the body at yaw (0 = in front, + = toward the left), radius R, height y. The blade follows. */
const orbit = (yaw: number, R: number, y: number, z0 = 0): Hand => ({ x: Math.sin(yaw) * R, y, z: z0 + Math.cos(yaw) * R, ry: yaw });

// NOTE: hand rotations are relative to the LEANING body (weapon quaternion = body quaternion * hand), so poses with a
// big body lean (great sword rear-up / slam) author a smaller rx than the blade angle they want to see.
// sword rx: 0 = blade straight up, PI/2 = blade forward, negative = leaning back. ry swings the blade around the body.
// Shield hand (b): the buckler's disc faces +Z (forward) with no rotation; x + = the character's LEFT side.
const SW = {
  ready: H({ x: -0.72, y: 0.1, z: 0.22, rx: 0.9, rz: -0.18 }, { x: 0.4, y: 0.12, z: 0.3, rx: 0.25, ry: 0.35 }),
  tuck: H({ x: -0.3, y: -0.05, z: 0.22, rx: 0.25 }, { x: 0.28, y: -0.05, z: 0.18, rx: 0.4, ry: 0.3 }),
  dash: H({ x: -0.5, y: 0.1, z: -0.1, rx: -0.6, rz: -0.1 }, { x: 0.45, y: 0.1, z: 0.05, rx: 0.2, ry: 0.4 }),
  counter: H({ ...orbit(-1.2, 0.55, 0.1), rx: 1.4 }, { x: 0.42, y: 0.2, z: 0.42, rx: 0.3, ry: 0.3 }),
  victory: H({ x: -0.4, y: 0.7, z: 0.1, rx: 0.15, rz: 0.15 }, { x: 0.4, y: 0.72, z: 0.15, rx: 0.1, ry: 0.2 }),
  death: H({ x: -0.6, y: -0.3, z: 0.35, rx: 1.5 }, { x: 0.5, y: -0.3, z: 0.2, rx: 1.2 }),
  wind: H({ ...orbit(-1.35, 0.55, 0.15, -0.05), rx: 1.45 }, { x: 0.52, y: 0.1, z: 0.1, rx: 0.5, ry: 0.45 }),
  mid: H({ ...orbit(0, 0.6, 0.1), rx: 1.5 }, { x: 0.5, y: 0.14, z: 0.18, rx: 0.35, ry: 0.4 }),
  end: H({ ...orbit(1.25, 0.6, 0.05), rx: 1.5 }, { x: 0.48, y: 0.1, z: 0.14, rx: 0.3, ry: 0.35 }),
  guard: H({ x: -0.34, y: -0.02, z: 0.12, rx: 0.55, rz: -0.1 }, { x: 0.12, y: 0.26, z: 0.56, rx: 0.12, ry: 0.22 }),
};

const DG = {
  ready: H({ x: -0.62, y: 0.05, z: 0.28, rx: 1.2, rz: -0.3 }, { x: 0.62, y: 0.05, z: 0.28, rx: 1.2, rz: 0.3 }),
  tuck: H({ x: -0.28, y: -0.05, z: 0.18, rx: 0.3 }, { x: 0.28, y: -0.05, z: 0.18, rx: 0.3 }),
  dash: H({ x: -0.4, y: 0, z: -0.1, rx: -0.9 }, { x: 0.4, y: 0, z: -0.1, rx: -0.9 }),
  counter: H({ ...orbit(-1.0, 0.45, 0.05, -0.05), rx: 1.4 }, { x: 0.4, y: 0.05, z: 0.4, rx: 1.3, rz: 0.3 }),
  victory: H({ x: -0.25, y: 0.65, z: 0.1, rx: 0.1, rz: 0.3 }, { x: 0.25, y: 0.65, z: 0.1, rx: 0.1, rz: -0.3 }),
  death: H({ x: -0.55, y: -0.3, z: 0.3, rx: 1.5 }, { x: 0.55, y: -0.3, z: 0.3, rx: 1.5 }),
  guardL: { x: 0.4, y: 0.05, z: 0.45, rx: 1.3, rz: 0.3, ry: -0.2 } as Hand,
  guardR: { x: -0.4, y: 0.05, z: 0.45, rx: 1.3, rz: -0.3, ry: 0.2 } as Hand,
};

const GS = {
  ready: H({ x: -0.55, y: 0.1, z: 0.08, rx: -0.4, rz: 0.4 }),
  tuck: H({ x: -0.2, y: 0.25, z: -0.1, rx: -0.4, rz: 0.5 }),
  dash: H({ x: -0.4, y: -0.1, z: -0.2, rx: -1.6, rz: 0.3 }),
  counter: H({ x: -0.25, y: 0.55, z: -0.1, rx: -0.8, rz: 0.2 }),
  victory: H({ x: -0.35, y: 0.7, z: 0, rx: -0.1, rz: 0.2 }),
  death: H({ x: -0.6, y: -0.3, z: 0.3, rx: 1.5 }),
  charge: H({ x: -0.4, y: 0, z: -0.35, rx: -0.85, rz: 0.35 }),
  up: H({ x: -0.3, y: 0.8, z: -0.1, rx: -0.35, rz: 0.2 }),
  slam: H({ x: -0.5, y: 0.18, z: 0.8, rx: 0.6, rz: 0.7 }),
  upHi: H({ x: -0.3, y: 0.95, z: -0.15, rx: -0.25, rz: 0.15 }),
  slamHi: H({ x: -0.5, y: 0.2, z: 0.9, rx: 0.1, rz: 0.7 }),
  spin: H({ x: -0.55, y: 0.85, z: 0, rx: 0.8, ry: -1.57 }),
};

// Spear: couched at the side, driven straight from the hip. rx: PI/2 = point forward.
const SP = {
  ready: H({ x: -0.55, y: 0.15, z: -0.1, rx: 0.45, rz: -0.28 }),
  tuck: H({ x: -0.3, y: 0.3, z: -0.2, rx: -0.2, rz: -0.3 }),
  dash: H({ x: -0.45, y: 0.1, z: -0.2, rx: -0.9, rz: -0.15 }),
  counter: H({ x: -0.35, y: 0.3, z: -0.15, rx: 0.2, rz: -0.25 }),
  victory: H({ x: -0.3, y: 0.75, z: 0.05, rx: 0.05, rz: -0.1 }),
  death: H({ x: -0.55, y: -0.3, z: 0.25, rx: 1.5 }),
  coil: H({ x: -0.5, y: 0.1, z: -0.35, rx: 0.55, rz: -0.2 }),
  thrust: H({ x: -0.2, y: 0.12, z: 0.72, rx: 1.5 }),
  thrustHi: H({ x: -0.22, y: 0.1, z: 1.1, rx: 1.15 }),
  coilHi: H({ x: -0.5, y: 0.05, z: -0.5, rx: 0.6, rz: -0.15 }),
};

// Whip: hanging low at the hip; the crack whirls the whole arm around the body.
const WP = {
  ready: H({ x: -0.6, y: -0.1, z: 0.16, rx: 0.35, rz: 0.18 }),
  tuck: H({ x: -0.35, y: -0.05, z: 0.05, rx: 0.6, rz: 0.2 }),
  dash: H({ x: -0.5, y: 0.05, z: -0.15, rx: -0.8, rz: 0.15 }),
  counter: H({ ...orbit(-1.1, 0.5, 0.1), rx: 1.1, rz: 0.2 }),
  victory: H({ x: -0.3, y: 0.7, z: 0.05, rx: 0.1, rz: 0.15 }),
  death: H({ x: -0.55, y: -0.3, z: 0.25, rx: 1.5 }),
  coil: H({ x: -0.55, y: 0.45, z: -0.28, rx: -0.5, rz: 0.3 }),
  crack: H({ x: -0.5, y: 0.05, z: 0.66, rx: 1.35, rz: 0.1 }),
};

// Bow: held vertical at the side, raised square to the front for the draw and the shot.
const BW = {
  ready: H({ x: 0.45, y: 0.12, z: 0.24, rx: 0.12, ry: 0.2 }),
  tuck: H({ x: 0.4, y: 0.05, z: 0.05, rx: 0.3, ry: 0.25 }),
  dash: H({ x: 0.45, y: 0.1, z: -0.15, rx: -0.6, ry: 0.2 }),
  counter: H({ x: 0.42, y: 0.25, z: 0.3, rx: 0.05, ry: 0.15 }),
  victory: H({ x: 0.35, y: 0.72, z: 0.1, rx: 0.1, ry: 0.2 }),
  death: H({ x: 0.5, y: -0.3, z: 0.25, rx: 1.5 }),
  draw: H({ x: 0.06, y: 0.38, z: 0.5, rx: 0.02, ry: 0.06 }),
  aim: H({ x: 0.08, y: 0.4, z: 0.55, rx: 0.02, ry: 0.05 }),
  snap: H({ x: 0.1, y: 0.4, z: 0.36, rx: 0.06, ry: 0.05 }),
};

type AttackIn = NonNullable<AnimInput['attack']>;

function swordHands(a: AttackIn): Pose {
  if (a.phase === 'windup') return mixPose(SW.ready, SW.wind, ease.out3(prog(a.t, a.windup)));
  if (a.phase === 'active') return track([[0, SW.wind], [0.45, SW.mid, ease.out3], [1, SW.end, ease.out2]], prog(a.t, a.active));
  return mixPose(SW.end, SW.ready, ease.back(prog(a.t, a.recovery)));
}

function daggerHands(a: AttackIn): Pose {
  const step = a.step;
  const D = DG;
  let coil: Pose;
  let end: Pose;
  if (step === 3) {
    coil = H({ x: -0.3, y: 0, z: -0.15, rx: 1.4, ry: -0.5 }, { x: 0.3, y: 0, z: -0.15, rx: 1.4, ry: 0.5 });
    const spin = H({ x: -0.55, y: 0.05, z: 0, rx: 1.5, ry: -1.57 }, { x: 0.55, y: 0.05, z: 0, rx: 1.5, ry: 1.57 });
    if (a.phase === 'windup') return mixPose(D.ready, coil, ease.out3(prog(a.t, a.windup)));
    if (a.phase === 'active') {
      const p = prog(a.t, a.active);
      const base = mixPose(coil, spin, ease.out2(clamp01(p * 3)));
      return { ...base, aSpin: TAU_ * ease.io(p), bSpin: TAU_ * ease.io(p) };
    }
    const base = mixPose(spin, D.ready, ease.back(prog(a.t, a.recovery)));
    return { ...base, aSpin: TAU_, bSpin: TAU_ };
  }
  if (step === 2) {
    coil = H({ x: -0.35, y: 0.05, z: -0.05, rx: 1.4 }, { x: 0.35, y: 0.05, z: -0.05, rx: 1.4 });
    end = H({ x: -0.2, y: 0.05, z: 0.85, rx: 1.5 }, { x: 0.2, y: 0.05, z: 0.85, rx: 1.5 });
  } else if (step === 1) {
    coil = H(D.guardR, { ...orbit(1.1, 0.45, 0.1), rx: 1.4 });
    end = H(D.guardR, { ...orbit(-0.9, 0.45, 0.05), rx: 1.4 });
  } else {
    coil = H({ ...orbit(-1.1, 0.45, 0.1), rx: 1.4 }, D.guardL);
    end = H({ ...orbit(0.9, 0.45, 0.05), rx: 1.4 }, D.guardL);
  }
  if (a.phase === 'windup') return mixPose(D.ready, coil, ease.out3(prog(a.t, a.windup)));
  if (a.phase === 'active') return mixPose(coil, end, ease.out2(prog(a.t, a.active)));
  return mixPose(end, D.ready, ease.out3(prog(a.t, a.recovery)));
}

function greatswordHands(a: AttackIn): Pose {
  const lvl = a.charged ? a.chargeLevel : -1;
  const up = lvl >= 0 ? GS.upHi : GS.up;
  const slam = lvl >= 0 ? GS.slamHi : GS.slam;
  if (a.phase === 'charge') return mixPose(GS.ready, GS.charge, ease.out2(clamp01(a.charge * 3)));
  if (a.phase === 'windup') {
    const p = prog(a.t, a.windup);
    return a.charged ? mixPose(GS.charge, up, ease.out3(p)) : mixPose(GS.ready, up, ease.io(p));
  }
  if (a.phase === 'active') {
    const p = prog(a.t, a.active);
    if (lvl >= 1) {
      // max charge: lift the blade level, whirl it twice around the body, then bring it down
      if (p < 0.25) return mixPose(up, GS.spin, ease.out2(p / 0.25));
      if (p < 0.75) return { ...GS.spin, aSpin: TAU_ * 2 * ease.io((p - 0.25) / 0.5) };
      return { ...mixPose(GS.spin, slam, ease.in2((p - 0.75) / 0.25)), aSpin: TAU_ * 2 };
    }
    return mixPose(up, slam, ease.in3(p));
  }
  const p = prog(a.t, a.recovery);
  const held = track([[0, slam], [0.32, slam], [1, GS.ready, ease.back]], p);
  return lvl >= 1 ? { ...held, aSpin: TAU_ * 2 } : held;
}

function spearHands(a: AttackIn): Pose {
  const hi = a.power > 0.5;
  const coil = hi ? SP.coilHi : SP.coil;
  const thrust = hi ? SP.thrustHi : SP.thrust;
  if (a.phase === 'windup') return mixPose(SP.ready, coil, ease.out3(prog(a.t, a.windup)));
  if (a.phase === 'active') return { ...mixPose(coil, thrust, ease.out2(prog(a.t, a.active))), rate: 4.5 };
  return mixPose(thrust, SP.ready, ease.out3(prog(a.t, a.recovery)));
}

function whipHands(a: AttackIn): Pose {
  const lvl = a.power > 0.5;
  if (a.phase === 'windup') return mixPose(WP.ready, WP.coil, ease.out3(prog(a.t, a.windup)));
  if (a.phase === 'active') {
    const p = prog(a.t, a.active);
    const base = mixPose(WP.coil, WP.crack, ease.out2(p));
    if (!lvl) return { ...base, rate: 4 };
    return { ...base, rate: 4, aSpin: TAU_ * ease.io(p) }; // the snare whirls the lash around the body
  }
  const p = prog(a.t, a.recovery);
  const base = mixPose(WP.crack, WP.ready, ease.out3(p));
  return lvl ? { ...base, aSpin: TAU_ } : base;
}

function bowHands(a: AttackIn): Pose {
  if (a.phase === 'charge') return mixPose(BW.ready, BW.draw, ease.out2(clamp01(a.charge * 3)));
  if (a.phase === 'windup') return mixPose(BW.draw, BW.aim, ease.out2(prog(a.t, a.windup)));
  if (a.phase === 'active') return { ...mixPose(BW.aim, BW.snap, ease.out3(prog(a.t, a.active))), rate: 4 };
  return mixPose(BW.snap, BW.ready, ease.out3(prog(a.t, a.recovery)));
}

/** Weapon held along the tumble axis (body frame: axis = (f, 0, r)), centered on the body. */
function rollHold(w: WeaponType, r: number, f: number): Pose {
  const len = Math.hypot(r, f) || 1;
  const dx = f / len;
  const dz = r / len;
  const ry = Math.atan2(dx, dz);
  const half = WEAPON_TIP[w] / 2;
  const hand = (side: number): Hand => ({ x: -half * dx - dz * side, y: 0, z: -half * dz + dx * side, rx: Math.PI / 2, ry });
  return w === 'dagger' ? H(hand(0.14), hand(-0.14)) : H(hand(0));
}

/** Weapon-hand channels for the current state. */
function weaponChannels(input: AnimInput, t: number): Pose {
  const w = input.weapon;
  const T = w === 'dagger' ? DG : w === 'greatsword' ? GS : w === 'spear' ? SP : w === 'whip' ? WP : w === 'bow' ? BW : SW;
  if (input.dead) return T.death;
  if (input.dodge) {
    const d = input.dodge;
    // rolling: hold the weapon along the roll axis (a spit through the ball) so it spins in place instead of
    // sweeping through the floor; sliding: keep it tucked against the body
    const hold = d.style === 'roll' ? rollHold(w, d.r, d.f) : T.tuck;
    if (d.phase === 'startup') return mixPose(T.ready, hold, ease.out3(prog(d.t, d.startup)));
    if (d.phase === 'active') return hold;
    return mixPose(hold, T.ready, ease.out3(prog(d.t, d.recovery)));
  }
  if (input.guard) {
    // shield planted square in front, blade resting at the hip
    const k = ease.out3(clamp01(input.guard.t / 0.12));
    return mixPose(SW.ready, SW.guard, k);
  }
  if (input.attack) {
    const a = input.attack;
    if (a.phase === 'approach') return T.dash;
    switch (a.weapon) {
      case 'dagger': return daggerHands(a);
      case 'greatsword': return greatswordHands(a);
      case 'spear': return spearHands(a);
      case 'whip': return whipHands(a);
      case 'bow': return bowHands(a);
      default: return swordHands(a);
    }
  }
  if (input.victory) return T.victory;
  if (input.counterReady) return T.counter;
  const b = Math.sin(t * 5.4 + 0.5);
  return { ...T.ready, ay: T.ready.ay + 0.014 * b, by: T.ready.by + 0.014 * b, arx: T.ready.arx + 0.03 * Math.sin(t * 2.1) };
}

/** The authored target pose for the current game state (before smoothing / springs). */
export function computeTarget(input: AnimInput, t: number): Pose {
  let pose: Pose;
  if (input.dead) pose = deathPose(input.deadT);
  else if (input.dodge) pose = dodgePose(input.dodge);
  else if (input.guard) pose = guardPose(input.guard);
  else if (input.attack) pose = attackPose(input.attack);
  else if (input.victory) pose = victoryPose(input.victoryT);
  else pose = idle(t, input.counterReady);
  const wc = weaponChannels(input, t);
  const out: Pose = { ...pose };
  for (const k of WKEYS) out[k] = wc[k];
  return scaleIntensity(out, CONFIG.anim.intensity);
}

/** Global exaggeration: scales how far the pose departs from rest. Angles that must stay exact (tumble) are untouched. */
export function scaleIntensity(p: Pose, I: number): Pose {
  if (I === 1) return p;
  return {
    ...p,
    leanF: p.leanF * I, leanR: p.leanR * I, whirlAmp: p.whirlAmp * I,
    sy: 1 + (p.sy - 1) * I, widen: 1 + (p.widen - 1) * I, air: p.air * I, shake: p.shake * I,
  };
}

// ------------------------------------------------------------------ resolve (pose -> mesh numbers)

/** Time-based tremble (rad), deterministic from t so it is testable. */
function tremble(shake: number, t: number): { f: number; r: number } {
  if (shake <= 0) return { f: 0, r: 0 };
  return { f: shake * Math.sin(t * 71.3) * Math.cos(t * 23.1), r: shake * Math.sin(t * 59.7 + 1.3) };
}

/** Turn a pose into concrete transform numbers, keeping the capsule grounded. */
export function resolvePose(p: Pose, t: number): Resolved {
  const { half } = dims();
  const sh = tremble(p.shake, t);
  const leanF = p.leanF + p.whirlAmp * Math.cos(p.whirlAng) + sh.f;
  const leanR = p.leanR + p.whirlAmp * Math.sin(p.whirlAng) + sh.r;
  const sy = Math.max(0.3, p.sy);
  const sx = Math.max(0.3, p.widen) / Math.sqrt(sy);
  const tilt = Math.min(Math.PI / 2, Math.hypot(leanF, leanR));

  let ext = capsuleExtent(sx, sy, tilt);
  if (p.ball > 0) {
    // tumbling: the lowest point is the worst case over every orientation
    let worst = 0;
    for (let i = 0; i <= 12; i++) worst = Math.max(worst, capsuleExtent(sx, sy, (i / 12) * (Math.PI / 2)));
    ext = lerp(ext, worst, p.ball);
  }

  const m = Math.hypot(p.tumbleF, p.tumbleR) || 1;
  // rotating the top toward travel direction (r right, f forward) = rotation around axis (f, 0, r) in the body frame
  return {
    oy: ext - half + p.air,
    leanF, leanR,
    tumble: p.tumble,
    axisX: p.tumbleF / m,
    axisZ: p.tumbleR / m,
    sx, sy, sz: sx,
    glow: clamp01(p.glow),
    glowHex: p.glowHex,
    wa: { x: p.ax, y: p.ay, z: p.az, rx: p.arx, ry: p.ary, rz: p.arz, spin: p.aSpin, vis: 1 },
    wb: { x: p.bx, y: p.by, z: p.bz, rx: p.brx, ry: p.bry, rz: p.brz, spin: p.bSpin, vis: p.bvis },
  };
}

// ------------------------------------------------------------------ spring layer + animator

class Spring {
  x = 0;
  v = 0;
  step(dt: number, k: number, c: number): void {
    const a = -k * this.x - c * this.v;
    this.v += a * dt;
    this.x += this.v * dt;
  }
  kick(v: number): void {
    this.v += v;
  }
}

export class PlayerAnimator {
  private cur: Pose = { ...REST };
  private t = 0;
  private sF = new Spring();
  private sR = new Spring();
  private sS = new Spring();
  private flash = 0;
  private flashHex = 0xff3a2a;
  /** Last resolved pose (read by debug UI / afterimages). */
  last: Resolved = resolvePose(REST, 0);

  reset(): void {
    this.cur = { ...REST };
    this.sF = new Spring();
    this.sR = new Spring();
    this.sS = new Spring();
    this.flash = 0;
  }

  /** Flinch away from a hit. (r, f) = direction the body is knocked, in the character's frame. */
  hurt(r: number, f: number): void {
    const H = CONFIG.anim.hurt;
    const m = Math.hypot(r, f) || 1;
    this.sF.kick((f / m) * 5.2 * H);
    this.sR.kick((r / m) * 5.2 * H);
    this.sS.kick(-2.6 * H);
    this.flash = 1;
    this.flashHex = 0xff3a2a;
  }

  /** Small recoil when our own swing connects (pairs with hitstop). */
  impact(strength = 1): void {
    this.sF.kick(-2.2 * strength);
    this.sS.kick(-1.4 * strength);
  }

  /** Pulse (e.g. a great sword charge level was reached). */
  pulse(): void {
    this.sS.kick(3.2);
    this.flash = Math.max(this.flash, 0.7);
    this.flashHex = 0xffd27a;
  }

  /** Advance one step. Smoothing and springs run in sim time so hitstop / slow-mo affect them naturally. */
  update(dt: number, input: AnimInput): Resolved {
    this.t += dt;
    const target = computeTarget(input, this.t);
    const k = 1 - Math.exp(-CONFIG.anim.follow * target.rate * dt);
    const c = this.cur;
    for (const key of NUM_KEYS) {
      if (key === 'tumble' || key === 'whirlAng' || key === 'aSpin' || key === 'bSpin' || key === 'tumbleR' || key === 'tumbleF' || key === 'rate') c[key] = target[key];
      else c[key] = lerp(c[key], target[key], k);
    }
    c.glowHex = target.glowHex;

    this.sF.step(dt, 150, 10);
    this.sR.step(dt, 150, 10);
    this.sS.step(dt, 170, 11);
    this.flash = Math.max(0, this.flash - dt * 4.2);

    const out: Pose = { ...c };
    out.leanF += this.sF.x;
    out.leanR += this.sR.x;
    out.sy += this.sS.x;
    out.widen -= this.sS.x * 0.5;
    if (this.flash > out.glow) {
      out.glow = this.flash;
      out.glowHex = this.flashHex;
    }
    this.last = resolvePose(out, this.t);
    return this.last;
  }

  /** Evaluate an authored pose exactly (no smoothing / springs). Used by the dev panel clip scrubber. */
  evaluate(input: AnimInput): Resolved {
    this.last = resolvePose(computeTarget(input, this.t), this.t);
    return this.last;
  }
}

// ------------------------------------------------------------------ clips (dev panel scrubber + tests)

export interface AnimClip {
  id: string;
  label: string;
  group: 'Dodge' | 'Sword' | 'Daggers' | 'Great Sword' | 'Spear' | 'Whip' | 'Longbow' | 'Body';
  duration: number; // seconds at 1x
  at: (t: number, weapon?: WeaponType) => AnimInput; // input at absolute time t (0..duration)
}

function dodgeClip(id: string, label: string, r: number, f: number, style: DodgeStyle): AnimClip {
  const dur = () => CONFIG.player.dodge.startup + CONFIG.player.dodge.active + CONFIG.player.dodge.recovery;
  return {
    id, label, group: 'Dodge',
    get duration() { return dur(); },
    at: (t, w = 'sword') => {
      const D = CONFIG.player.dodge;
      const base = { startup: D.startup, active: D.active, recovery: D.recovery, r, f, style };
      let dodge: NonNullable<AnimInput['dodge']>;
      if (t < D.startup) dodge = { ...base, phase: 'startup', t };
      else if (t < D.startup + D.active) dodge = { ...base, phase: 'active', t: t - D.startup };
      else dodge = { ...base, phase: 'recovery', t: t - D.startup - D.active };
      return { ...IDLE_INPUT, weapon: w, dodge };
    },
  };
}

function attackClip(weapon: WeaponType, step: number, id: string, label: string, group: AnimClip['group'], power = 0): AnimClip {
  const s = WEAPON_CLASSES[weapon].steps[step];
  const dur = s.windup + s.active + s.recovery;
  return {
    id, label, group, duration: dur,
    at: (t) => {
      const base = { weapon, step, windup: s.windup, active: s.active, recovery: s.recovery, charge: 0, chargeLevel: -1, charged: false, power };
      let attack: NonNullable<AnimInput['attack']>;
      if (t < s.windup) attack = { ...base, phase: 'windup', t };
      else if (t < s.windup + s.active) attack = { ...base, phase: 'active', t: t - s.windup };
      else attack = { ...base, phase: 'recovery', t: t - s.windup - s.active };
      return { ...IDLE_INPUT, weapon, attack };
    },
  };
}

function releaseClip(weapon: WeaponType, level: number, id: string, label: string): AnimClip {
  const ch = WEAPON_CLASSES[weapon].charge!;
  const rel = ch.release;
  const dur = rel.windup + rel.active + rel.recovery;
  const group: AnimClip['group'] = weapon === 'greatsword' ? 'Great Sword' : 'Longbow';
  return {
    id, label, group, duration: dur,
    at: (t) => {
      const base = { weapon, step: 0, windup: rel.windup, active: rel.active, recovery: rel.recovery, charge: 0, chargeLevel: level, charged: true, power: 0 };
      let attack: NonNullable<AnimInput['attack']>;
      if (t < rel.windup) attack = { ...base, phase: 'windup', t };
      else if (t < rel.windup + rel.active) attack = { ...base, phase: 'active', t: t - rel.windup };
      else attack = { ...base, phase: 'recovery', t: t - rel.windup - rel.active };
      return { ...IDLE_INPUT, weapon, attack };
    },
  };
}

function chargeClip(weapon: WeaponType, id: string, label: string): AnimClip {
  const lv = WEAPON_CLASSES[weapon].charge!.levels;
  return {
    id, label, group: weapon === 'greatsword' ? 'Great Sword' : 'Longbow', duration: lv[lv.length - 1].time + 0.25,
    at: (t) => ({
      ...IDLE_INPUT, weapon,
      attack: { phase: 'charge', t, weapon, step: 0, windup: 0, active: 0, recovery: 0, charge: clamp01(t / lv[lv.length - 1].time), chargeLevel: lv.reduce((acc, l, i) => (t >= l.time ? i : acc), -1), charged: false, power: 0 },
    }),
  };
}

function dashClip(weapon: WeaponType, id: string, label: string, group: AnimClip['group']): AnimClip {
  return {
    id, label, group, duration: 0.42,
    at: (t) => ({
      ...IDLE_INPUT,
      weapon,
      attack: { phase: 'approach', t, weapon, step: 0, windup: 0, active: 0, recovery: 0, charge: 0, chargeLevel: -1, charged: false, power: 0 },
    }),
  };
}

export const ANIM_CLIPS: AnimClip[] = [
  dodgeClip('roll_fwd', 'Roll forward', 0, 1, 'roll'),
  dodgeClip('roll_back', 'Roll back', 0, -1, 'roll'),
  dodgeClip('roll_left', 'Roll left', -1, 0, 'roll'),
  dodgeClip('roll_right', 'Roll right', 1, 0, 'roll'),
  dodgeClip('roll_diag', 'Roll diagonal', 0.7071, 0.7071, 'roll'),
  dodgeClip('slide_back', 'Slide back', 0, -1, 'slide'),
  dodgeClip('slide_left', 'Slide left', -1, 0, 'slide'),
  dodgeClip('slide_right', 'Slide right', 1, 0, 'slide'),
  dodgeClip('slide_fwd', 'Slide forward', 0, 1, 'slide'),

  attackClip('sword', 0, 'sword_slash', 'Slash', 'Sword'),
  dashClip('sword', 'sword_dash', 'Dash in', 'Sword'),
  {
    id: 'sword_guard', label: 'Guard (perfect block window)', group: 'Sword', duration: 1.4,
    at: (t) => ({
      ...IDLE_INPUT, weapon: 'sword',
      guard: { t, perfect: Math.max(0, 1 - t / 0.3), riposte: t > 0.7 },
    }),
  },

  attackClip('dagger', 0, 'dagger_1', 'Hit 1 (right slash)', 'Daggers'),
  attackClip('dagger', 1, 'dagger_2', 'Hit 2 (left slash)', 'Daggers'),
  attackClip('dagger', 2, 'dagger_3', 'Hit 3 (thrust)', 'Daggers'),
  attackClip('dagger', 3, 'dagger_4', 'Hit 4 (whirl finisher)', 'Daggers'),
  dashClip('dagger', 'dagger_dash', 'Dash in', 'Daggers'),

  attackClip('greatsword', 0, 'gs_swing', 'Overhead swing', 'Great Sword'),
  chargeClip('greatsword', 'gs_charge', 'Charge (0 → max)'),
  releaseClip('greatsword', -1, 'gs_release_0', 'Quick release'),
  releaseClip('greatsword', 0, 'gs_release_1', 'Charged release'),
  releaseClip('greatsword', 1, 'gs_release_2', 'Max charge release'),
  dashClip('greatsword', 'gs_dash', 'Dash in', 'Great Sword'),

  attackClip('spear', 0, 'spear_poke', 'Thrust', 'Spear'),
  attackClip('spear', 0, 'spear_skewer', 'Counter-Thrust (leap)', 'Spear', 1),
  dashClip('spear', 'spear_dash', 'Dash in', 'Spear'),

  attackClip('whip', 0, 'whip_crack', 'Crack', 'Whip'),
  attackClip('whip', 0, 'whip_snare', 'Snaring Lash (whirl)', 'Whip', 1),
  dashClip('whip', 'whip_dash', 'Dash in', 'Whip'),

  attackClip('bow', 0, 'bow_quick', 'Quick shot', 'Longbow'),
  chargeClip('bow', 'bow_draw', 'Draw (0 → full)'),
  releaseClip('bow', 0, 'bow_release_1', 'Drawn release'),
  releaseClip('bow', 1, 'bow_release_2', 'Full draw release'),

  { id: 'idle', label: 'Idle (breathing)', group: 'Body', duration: 2.4, at: (_t, w = 'sword') => ({ ...IDLE_INPUT, weapon: w }) },
  { id: 'ready', label: 'Counter ready', group: 'Body', duration: 1.2, at: (_t, w = 'sword') => ({ ...IDLE_INPUT, weapon: w, counterReady: true }) },
  { id: 'death', label: 'Defeated', group: 'Body', duration: 1.4, at: (t, w = 'sword') => ({ ...IDLE_INPUT, weapon: w, dead: true, deadT: t }) },
  { id: 'victory', label: 'Victory hops', group: 'Body', duration: 2.2, at: (t, w = 'sword') => ({ ...IDLE_INPUT, weapon: w, victory: true, victoryT: t }) },
];

export function clipById(id: string): AnimClip | undefined {
  return ANIM_CLIPS.find((c) => c.id === id);
}

/** Which dodge style a direction gets. `auto`: backward = slide, everything else = roll. */
export function dodgeStyleFor(f: number): DodgeStyle {
  const s = CONFIG.anim.dodgeStyle;
  if (s === 'roll' || s === 'slide') return s;
  return f < -0.5 ? 'slide' : 'roll';
}
