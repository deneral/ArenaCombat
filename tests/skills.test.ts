import { describe, expect, test } from 'vitest';
import { GEAR, SKILLS, SKILL_ORDER } from '../src/game/data';
import { hitBonus, damageTaken, type Levels } from '../src/game/skillfx';

const none = Object.fromEntries(SKILL_ORDER.map((i) => [i, 0])) as Levels;
const ctx = { hpFrac: 1, enemyHpFrac: 1, helpless: false, adrenaline: false, combo: 0, charged: false, roll: 0.99 };

describe('skills', () => {
  test('caps are 1, 3 or 5 and every skill is obtainable', () => {
    for (const id of SKILL_ORDER) {
      expect([1, 3, 5]).toContain(SKILLS[id].max);
      expect(GEAR.some((g) => g.skills?.[id])).toBe(true);
    }
  });
  test('conditional bonuses and defense', () => {
    expect(hitBonus(none, ctx).mult).toBe(1);
    expect(hitBonus({ ...none, peak_performance: 3 }, ctx).mult).toBeCloseTo(1.24);
    expect(hitBonus({ ...none, critical_eye: 5 }, { ...ctx, roll: 0.1 })).toEqual({ mult: 1.5, crit: true });
    expect(damageTaken(200, 1000)).toBe(100);
  });
});
