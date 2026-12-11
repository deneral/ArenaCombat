/** Conditional skill effects, kept pure. */
import type { SkillId } from './data';

export type Levels = Record<SkillId, number>;

export interface HitContext {
  hpFrac: number;
  enemyHpFrac: number;
  helpless: boolean; // staggered or paralyzed
  adrenaline: boolean;
  combo: number;
  charged: boolean;
  roll: number; // 0..1 for crits
}

export function hitBonus(s: Levels, c: HitContext): { mult: number; crit: boolean } {
  let b = 0;
  if (c.helpless) b += 0.12 * s.opportunist;
  if (c.hpFrac >= 1) b += 0.08 * s.peak_performance;
  if (c.hpFrac < 0.4) b += 0.06 * s.resentment;
  if (c.enemyHpFrac < 0.3) b += 0.08 * s.executioner;
  if (c.adrenaline) b += 0.1 * s.adrenaline;
  if (c.charged) b += 0.1 * s.charge_master;
  b += 0.02 * s.combo_rush * Math.min(5, c.combo);
  const crit = c.roll < 0.08 * s.critical_eye;
  return { mult: (1 + b) * (crit ? 1.5 + 0.15 * s.critical_boost : 1), crit };
}

export const damageTaken = (raw: number, defense: number) => (raw * 1000) / (1000 + defense);
