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
 * plus a spring layer (flinch / recoil / pulses) that overshoots and settles on top.
 *
 * Pipeline per frame:  AnimInput (game state) -> computeTarget() authored Pose
 *   -> PlayerAnimator smoothing + springs -> resolvePose() -> numbers the Player applies to the mesh.
 *
 * Local frame: +Z = toward the enemy (forward), "right" = the character's right hand.
 */
import { CONFIG } from './config';
import { WEAPON_CLASSES, type WeaponType } from './data';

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
}

export const REST: Readonly<Pose> = {
  leanF: 0, leanR: 0, whirlAmp: 0, whirlAng: 0, tumble: 0, tumbleR: 0, tumbleF: 1, ball: 0,
  sy: 1, widen: 1, air: 0, shake: 0, glow: 0, glowHex: 0xffffff, rate: 1,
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
}

export type DodgeStyle = 'roll' | 'slide';
export type AnimDodgePhase = 'startup' | 'active' | 'recovery';
export type AnimAttackPhase = 'approach' | 'charge' | 'windup' | 'active' | 'recovery';

export interface AnimInput {
  dead: boolean;
  deadT: number;
  victory: boolean;
  victoryT: number;
  counterReady: boolean;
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
  };
}

export const IDLE_INPUT: AnimInput = {
  dead: false, deadT: 0, victory: false, victoryT: 0, counterReady: false, dodge: null, attack: null,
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

const NUM_KEYS = ['leanF', 'leanR', 'whirlAmp', 'whirlAng', 'tumble', 'tumbleR', 'tumbleF', 'ball', 'sy', 'widen', 'air', 'shake', 'glow', 'rate'] as const;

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
  const dir = step === 1 ? -1 : 1;
  const thrust = step === 2;
  const coil = thrust ? P({ leanF: -0.25, sy: 0.88, widen: 1.05 }) : P({ leanR: 0.36 * dir, leanF: -0.08, sy: 0.9, widen: 1.04 });
  const end = thrust ? P({ leanF: 0.62, leanR: 0.08, sy: 1.14, widen: 0.95 }) : P({ leanR: -0.42 * dir, leanF: 0.36, sy: 1.05, widen: 0.98 });
  if (a.phase === 'windup') return mixPose(STANCE, coil, ease.out3(prog(a.t, a.windup)));
  if (a.phase === 'active') return { ...mixPose(coil, end, ease.out2(prog(a.t, a.active))), rate: 4 };
  return mixPose(end, STANCE, ease.out3(prog(a.t, a.recovery)));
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
  return P({ leanF: 0.56, leanR: -0.05, sy: 1.1, widen: 0.96, rate: 2 });
}

function attackPose(a: NonNullable<AnimInput['attack']>): Pose {
  if (a.phase === 'approach') return approachPose(a.weapon);
  if (a.phase === 'charge') return chargePose(a.charge, a.chargeLevel);
  switch (a.weapon) {
    case 'dagger': return daggerPose(a);
    case 'greatsword': return greatswordPose(a);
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

/** The authored target pose for the current game state (before smoothing / springs). */
export function computeTarget(input: AnimInput, t: number): Pose {
  let pose: Pose;
  if (input.dead) pose = deathPose(input.deadT);
  else if (input.dodge) pose = dodgePose(input.dodge);
  else if (input.attack) pose = attackPose(input.attack);
  else if (input.victory) pose = victoryPose(input.victoryT);
  else pose = idle(t, input.counterReady);
  return scaleIntensity(pose, CONFIG.anim.intensity);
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
      if (key === 'tumble' || key === 'whirlAng' || key === 'tumbleR' || key === 'tumbleF' || key === 'rate') c[key] = target[key];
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
  group: 'Dodge' | 'Sword' | 'Daggers' | 'Great Sword' | 'Body';
  duration: number; // seconds at 1x
  at: (t: number) => AnimInput; // input at absolute time t (0..duration)
}

function dodgeClip(id: string, label: string, r: number, f: number, style: DodgeStyle): AnimClip {
  const dur = () => CONFIG.player.dodge.startup + CONFIG.player.dodge.active + CONFIG.player.dodge.recovery;
  return {
    id, label, group: 'Dodge',
    get duration() { return dur(); },
    at: (t) => {
      const D = CONFIG.player.dodge;
      const base = { startup: D.startup, active: D.active, recovery: D.recovery, r, f, style };
      let dodge: NonNullable<AnimInput['dodge']>;
      if (t < D.startup) dodge = { ...base, phase: 'startup', t };
      else if (t < D.startup + D.active) dodge = { ...base, phase: 'active', t: t - D.startup };
      else dodge = { ...base, phase: 'recovery', t: t - D.startup - D.active };
      return { ...IDLE_INPUT, dodge };
    },
  };
}

function attackClip(weapon: WeaponType, step: number, id: string, label: string, group: AnimClip['group']): AnimClip {
  const s = WEAPON_CLASSES[weapon].steps[step];
  const dur = s.windup + s.active + s.recovery;
  return {
    id, label, group, duration: dur,
    at: (t) => {
      const base = { weapon, step, windup: s.windup, active: s.active, recovery: s.recovery, charge: 0, chargeLevel: -1, charged: false };
      let attack: NonNullable<AnimInput['attack']>;
      if (t < s.windup) attack = { ...base, phase: 'windup', t };
      else if (t < s.windup + s.active) attack = { ...base, phase: 'active', t: t - s.windup };
      else attack = { ...base, phase: 'recovery', t: t - s.windup - s.active };
      return { ...IDLE_INPUT, attack };
    },
  };
}

function releaseClip(level: number, id: string, label: string): AnimClip {
  const ch = WEAPON_CLASSES.greatsword.charge!;
  const rel = ch.release;
  const dur = rel.windup + rel.active + rel.recovery;
  return {
    id, label, group: 'Great Sword', duration: dur,
    at: (t) => {
      const base = { weapon: 'greatsword' as WeaponType, step: 0, windup: rel.windup, active: rel.active, recovery: rel.recovery, charge: 0, chargeLevel: level, charged: true };
      let attack: NonNullable<AnimInput['attack']>;
      if (t < rel.windup) attack = { ...base, phase: 'windup', t };
      else if (t < rel.windup + rel.active) attack = { ...base, phase: 'active', t: t - rel.windup };
      else attack = { ...base, phase: 'recovery', t: t - rel.windup - rel.active };
      return { ...IDLE_INPUT, attack };
    },
  };
}

function dashClip(weapon: WeaponType, id: string, label: string, group: AnimClip['group']): AnimClip {
  return {
    id, label, group, duration: 0.42,
    at: (t) => ({
      ...IDLE_INPUT,
      attack: { phase: 'approach', t, weapon, step: 0, windup: 0, active: 0, recovery: 0, charge: 0, chargeLevel: -1, charged: false },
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

  attackClip('dagger', 0, 'dagger_1', 'Hit 1 (right slash)', 'Daggers'),
  attackClip('dagger', 1, 'dagger_2', 'Hit 2 (left slash)', 'Daggers'),
  attackClip('dagger', 2, 'dagger_3', 'Hit 3 (thrust)', 'Daggers'),
  attackClip('dagger', 3, 'dagger_4', 'Hit 4 (whirl finisher)', 'Daggers'),
  dashClip('dagger', 'dagger_dash', 'Dash in', 'Daggers'),

  attackClip('greatsword', 0, 'gs_swing', 'Overhead swing', 'Great Sword'),
  {
    id: 'gs_charge', label: 'Charge (0 → max)', group: 'Great Sword', duration: 1.4,
    at: (t) => {
      const lv = WEAPON_CLASSES.greatsword.charge!.levels;
      const level = lv.reduce((acc, l, i) => (t >= l.time ? i : acc), -1);
      return {
        ...IDLE_INPUT,
        attack: { phase: 'charge', t, weapon: 'greatsword', step: 0, windup: 0, active: 0, recovery: 0, charge: clamp01(t / lv[lv.length - 1].time), chargeLevel: level, charged: false },
      };
    },
  },
  releaseClip(-1, 'gs_release_0', 'Quick release'),
  releaseClip(0, 'gs_release_1', 'Charged release'),
  releaseClip(1, 'gs_release_2', 'Max charge release'),
  dashClip('greatsword', 'gs_dash', 'Dash in', 'Great Sword'),

  { id: 'idle', label: 'Idle (breathing)', group: 'Body', duration: 2.4, at: () => ({ ...IDLE_INPUT }) },
  { id: 'ready', label: 'Counter ready', group: 'Body', duration: 1.2, at: () => ({ ...IDLE_INPUT, counterReady: true }) },
  { id: 'death', label: 'Defeated', group: 'Body', duration: 1.4, at: (t) => ({ ...IDLE_INPUT, dead: true, deadT: t }) },
  { id: 'victory', label: 'Victory hops', group: 'Body', duration: 2.2, at: (t) => ({ ...IDLE_INPUT, victory: true, victoryT: t }) },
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
