/**
 * Pure combat math — no THREE / DOM dependency so it can be unit tested with vitest.
 * All shapes live on the XZ plane (y is irrelevant, entities are grounded).
 */

export interface Circle {
  x: number;
  z: number;
  r: number;
}

/** Angle helpers — radians, 0 = +Z axis, CCW positive when viewed from above (+Y). */
export function angleOf(x: number, z: number): number {
  return Math.atan2(x, z);
}

export function angleDelta(a: number, b: number): number {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return Math.abs(d);
}

export function dist2D(ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  return Math.sqrt(dx * dx + dz * dz);
}

/**
 * ARC hitbox (Horizontal Sweep): sector centered on the enemy, facing `heading`.
 * @param spanHalf half-angle of the arc in radians (span/2).
 */
export function pointInArc(
  px: number,
  pz: number,
  pr: number,
  cx: number,
  cz: number,
  heading: number,
  radius: number,
  spanHalf: number
): boolean {
  const d = dist2D(cx, cz, px, pz);
  if (d > radius + pr) return false;
  const toPoint = angleOf(px - cx, pz - cz);
  return angleDelta(toPoint, heading) <= spanHalf;
}

/** Distance from point P to segment AB (used for the swept lunge hitbox). */
export function pointSegDist(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number
): number {
  const abx = bx - ax;
  const abz = bz - az;
  const apx = px - ax;
  const apz = pz - az;
  const lenSq = abx * abx + abz * abz;
  let t = lenSq > 1e-8 ? (apx * abx + apz * abz) / lenSq : 0;
  t = Math.max(0, Math.min(1, t));
  const cx = ax + abx * t;
  const cz = az + abz * t;
  return dist2D(px, pz, cx, cz);
}

/**
 * LINE hitbox (Forward Strike): the lunge nose travels from A to B; the player is hit
 * if their capsule circle intersects the swept segment anywhere.
 */
export function pointInLunge(
  px: number,
  pz: number,
  pr: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
  hitRadius: number
): boolean {
  return pointSegDist(px, pz, ax, az, bx, bz) <= hitRadius + pr;
}

/** CIRCLE hitbox (Ground Slam): simple radial overlap. */
export function pointInCircle(
  px: number,
  pz: number,
  pr: number,
  cx: number,
  cz: number,
  radius: number
): boolean {
  return dist2D(px, pz, cx, cz) <= radius + pr;
}

/** CIRCLE hitbox used by the player's melee (range includes target radius). */
export function meleeInRange(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  range: number,
  targetRadius: number
): boolean {
  return dist2D(ax, az, bx, bz) <= range + targetRadius;
}

/**
 * PERFECT DODGE DETECTION (pure core).
 * Called every simulation frame while an enemy hitbox is ACTIVE.
 * Returns 'hit' | 'perfect' | 'miss' — resolved once per attack instance by the caller.
 */
export type DodgeOverlapResult = 'hit' | 'perfect' | 'miss';

export function resolveAttackOverlap(
  overlaps: boolean,
  playerInvulnerable: boolean,
  attackAlreadyResolved: boolean
): DodgeOverlapResult {
  if (!overlaps || attackAlreadyResolved) return 'miss';
  if (playerInvulnerable) return 'perfect';
  return 'hit';
}

/**
 * Direction helper: WASD -> world direction given a camera forward basis.
 * forward = where the camera looks (towards the enemy), projected on XZ.
 */
export function dodgeDirFromKey(
  key: 'forward' | 'back' | 'left' | 'right',
  fwdX: number,
  fwdZ: number
): { x: number; z: number } {
  // normalize forward
  const len = Math.hypot(fwdX, fwdZ) || 1;
  const fx = fwdX / len;
  const fz = fwdZ / len;
  // Camera-right on the XZ plane (three.js is right-handed, Y up): right = forward x up.
  // Looking down -Z, right is +X; looking down +Z, right is -X.
  const rx = -fz;
  const rz = fx;
  switch (key) {
    case 'forward':
      return { x: fx, z: fz };
    case 'back':
      return { x: -fx + 0, z: -fz + 0 }; // +0 normalizes -0
    case 'left':
      return { x: -rx + 0, z: -rz + 0 };
    case 'right':
      return { x: rx + 0, z: rz + 0 };
  }
}

/** Dodge velocity profile: startup ramps in, active holds fast, recovery decays. */
export function dodgeSpeedAt(phase: 'startup' | 'active' | 'recovery', phaseT: number, cfg: {
  startup: number;
  active: number;
  recovery: number;
  distance: number;
}): number {
  const { startup, active, recovery, distance } = cfg;
  // area under curve normalized so total displacement ~= distance
  const peak = distance / (0.5 * startup * 0.55 + active * 1 + 0.5 * recovery * 0.45);
  switch (phase) {
    case 'startup':
      return peak * (phaseT / Math.max(startup, 1e-4)) * 0.55 + peak * 0.15;
    case 'active':
      return peak;
    case 'recovery':
      return peak * 0.45 * (1 - phaseT / Math.max(recovery, 1e-4));
  }
}

/**
 * Screen-space swipe -> world dodge direction (camera-relative, any angle).
 * sx: screen right is +, sy: screen DOWN is + (swipe up = forward).
 */
export function dodgeDirFromScreen(sx: number, sy: number, fwdX: number, fwdZ: number): { x: number; z: number } {
  const len = Math.hypot(fwdX, fwdZ) || 1;
  const fx = fwdX / len;
  const fz = fwdZ / len;
  const rx = -fz;
  const rz = fx;
  const f = -sy; // swipe up (negative screen y) = forward
  const r = sx;
  const m = Math.hypot(f, r) || 1;
  return { x: (fx * f + rx * r) / m + 0, z: (fz * f + rz * r) / m + 0 };
}


/**
 * Nearest-surface query against a union of circles (a monster's body).
 * gap = distance from the point to the closest surface (negative = inside),
 * (nx, nz) = unit vector from the nearest circle's center toward the point (push-out direction).
 */
export function circleGap(px: number, pz: number, circles: Circle[]): { gap: number; nx: number; nz: number } {
  let best = Infinity;
  let bx = 0;
  let bz = 1;
  for (const c of circles) {
    const dx = px - c.x;
    const dz = pz - c.z;
    const d = Math.hypot(dx, dz);
    const gap = d - c.r;
    if (gap < best) {
      best = gap;
      if (d > 1e-6) {
        bx = dx / d;
        bz = dz / d;
      }
    }
  }
  return { gap: best, nx: bx, nz: bz };
}

/** Rotate a local-frame offset (x right, z forward) by a heading (0 = +Z) into world XZ. */
export function localToWorld(heading: number, lx: number, lz: number): { x: number; z: number } {
  const c = Math.cos(heading);
  const s = Math.sin(heading);
  return { x: lx * c + lz * s, z: -lx * s + lz * c };
}
