/**
 * Balance + progression tests: weapon classes deal equal damage per second, same-tier weapons share stats across
 * classes, upgrades are paid from the right monster's pool and scale identically everywhere.
 */
import { describe, expect, test } from 'vitest';
import {
  ENEMIES, GEAR, PARTS, RARITIES, SKILLS, TARGET_DPS_MULT, WEAPON_CLASSES, holdsButton, rotationDps,
  type GearDef, type WeaponType,
} from '../src/game/data';
import {
  MAX_LEVEL, armorBonusAt, armorMilestones, gearSource, poolParts, skillsAt, totalUpgradeCost, upgradeCost, weaponStatsAt,
} from '../src/game/upgrades';
import { CONFIG } from '../src/game/config';
import { circleGap, localToWorld } from '../src/game/combat-math';

const CLASSES: WeaponType[] = ['sword', 'dagger', 'greatsword', 'spear', 'whip', 'bow'];
const weapons = GEAR.filter((g) => g.slot === 'weapon');

describe('weapon balance', () => {
  test('every class main rotation deals the same damage per second (within 3%)', () => {
    for (const c of CLASSES) {
      const primary = rotationDps(c).find((r) => r.primary)!;
      expect(Math.abs(primary.dps / TARGET_DPS_MULT - 1), `${c} ${primary.name} = ${primary.dps.toFixed(3)}`).toBeLessThan(0.03);
    }
  });

  test('every other rotation (tap swing, max charge) stays within 15% of the target', () => {
    for (const c of CLASSES) for (const r of rotationDps(c)) expect(Math.abs(r.dps / TARGET_DPS_MULT - 1), `${c} ${r.name}`).toBeLessThan(0.15);
  });

  test('ailment buildup per hit scales exactly like damage, so buildup per second is balanced too', () => {
    for (const c of CLASSES) {
      const W = WEAPON_CLASSES[c];
      for (const st of W.steps) expect(st.statusMult).toBeCloseTo(st.dmgMult, 5);
      if (W.charge) {
        for (const l of W.charge.levels) expect(l.statusMult).toBeCloseTo(l.dmgMult, 5);
        expect(W.charge.release.statusMult).toBeCloseTo(W.charge.release.dmgMult, 5);
      }
    }
  });

  test('daggers hit small and finish big; great sword hits hardest per swing', () => {
    const d = WEAPON_CLASSES.dagger.steps;
    expect(d[3].dmgMult).toBeGreaterThan(d[0].dmgMult * 1.4);
    expect(WEAPON_CLASSES.greatsword.steps[0].dmgMult).toBeGreaterThan(WEAPON_CLASSES.sword.steps[0].dmgMult * 2);
  });

  test('the six classes are six distinct mechanics with distinct rhythms', () => {
    const kinds = new Set(CLASSES.map((c) => WEAPON_CLASSES[c].mechanic.kind));
    expect(kinds.size).toBe(6);
    expect(kinds).toEqual(new Set(['riposte', 'chain', 'temper', 'skewer', 'snare', 'deadeye']));
  });

  test('reach reads as designed: dagger < sword < great sword < spear < whip; only the bow is ranged', () => {
    const reach = (c: WeaponType) => WEAPON_CLASSES[c].steps[0].range;
    expect(reach('dagger')).toBeLessThan(reach('sword'));
    expect(reach('sword')).toBeLessThan(reach('greatsword'));
    expect(reach('greatsword')).toBeLessThan(reach('spear'));
    expect(reach('spear')).toBeLessThan(reach('whip'));
    expect(WEAPON_CLASSES.bow.ranged).toBe(true);
    for (const c of CLASSES) if (c !== 'bow') expect(WEAPON_CLASSES[c].ranged ?? false).toBe(false);
    // ranged classes never dash in: the quick shot fires from where you stand
    expect(WEAPON_CLASSES.bow.steps[0].lunge).toBe(0);
  });

  test('dagger animations are short: a full chain takes about a second', () => {
    const t = WEAPON_CLASSES.dagger.steps.reduce((a, s) => a + s.windup + s.active + s.recovery, 0);
    expect(t).toBeLessThan(1.1);
    for (const s of WEAPON_CLASSES.dagger.steps.slice(0, 3)) expect(s.windup + s.active + s.recovery).toBeLessThan(0.25);
  });

  test('weapon stats depend on tier, never on class', () => {
    const category = (g: GearDef) => {
      const top = Math.max(...Object.keys(g.cost).map((p) => RARITIES.findIndex((r) => r.id === PARTS[p].rarity)), -1);
      return { g, top };
    };
    for (const { g, top } of weapons.map(category)) {
      const legendary = top === 4;
      if (g.element) {
        expect(g.damage, g.id).toBe(legendary ? 12 : 10);
        expect(g.element.value, g.id).toBe(legendary ? 22 : top >= 3 ? 18 : 14);
      } else if (g.status) {
        const v = { poison: legendary ? 60 : 30, paralysis: 28, stagger: 40 }[g.status.type];
        expect(g.damage, g.id).toBe(legendary ? 12 : 9);
        expect(g.status.value, g.id).toBe(v);
      } else {
        expect(g.damage, g.id).toBe(10);
      }
    }
  });

  test('every class has a mechanic, a dodge-cancel rule and the dagger cancels the most', () => {
    for (const c of CLASSES) {
      const W = WEAPON_CLASSES[c];
      expect(W.mechanic.name.length).toBeGreaterThan(3);
      expect(W.mechanic.desc.length).toBeGreaterThan(40);
    }
    expect(WEAPON_CLASSES.dagger.dodgeCancel.windup).toBe(true);
    expect(WEAPON_CLASSES.dagger.dodgeCancel.recovery).toBe(0);
    expect(WEAPON_CLASSES.sword.dodgeCancel.recovery).toBeLessThan(WEAPON_CLASSES.greatsword.dodgeCancel.recovery);
    // only daggers may cancel the wind-up itself; the great sword holds its swing the longest
    for (const c of CLASSES) if (c !== 'dagger') expect(WEAPON_CLASSES[c].dodgeCancel.windup).toBe(false);
  });

  test('longbow charges like the great sword: hold, two levels, a stronger release', () => {
    const B = WEAPON_CLASSES.bow.charge!;
    expect(B.holdToCharge).toBeGreaterThan(0.15);
    expect(B.levels.map((l) => l.label)).toEqual(['DRAWN', 'FULL DRAW']);
    expect(B.levels[1].dmgMult).toBeGreaterThan(B.levels[0].dmgMult);
    expect(B.release.dmgMult).toBeGreaterThan(0);
    expect(holdsButton(WEAPON_CLASSES.bow)).toBe(B.holdToCharge);
    expect(holdsButton(WEAPON_CLASSES.sword)).toBe((WEAPON_CLASSES.sword.mechanic as { holdToGuard: number }).holdToGuard);
    expect(holdsButton(WEAPON_CLASSES.spear)).toBeNull();
  });
});

describe('upgrades', () => {
  test('every piece of gear has a material source', () => {
    const sources = ['fangmaw', 'stonehide', 'venomtail', 'sawclaw', 'cinderdrake', 'stormdrake', 'shared'];
    for (const g of GEAR) expect(sources).toContain(gearSource(g));
    expect(gearSource(GEAR.find((g) => g.id === 'iron_blade')!)).toBe('shared');
    expect(gearSource(GEAR.find((g) => g.id === 'flame_blade')!)).toBe('fangmaw');
    expect(gearSource(GEAR.find((g) => g.id === 'granite_crusher')!)).toBe('stonehide');
    expect(gearSource(GEAR.find((g) => g.id === 'venom_fang')!)).toBe('venomtail');
    expect(gearSource(GEAR.find((g) => g.id === 'sawclaw_fangs')!)).toBe('sawclaw');
    expect(gearSource(GEAR.find((g) => g.id === 'cinderbreaker')!)).toBe('cinderdrake');
    expect(gearSource(GEAR.find((g) => g.id === 'tempest_blade')!)).toBe('stormdrake');
  });

  test('every level is paid ONLY with materials from that piece\'s monster pool', () => {
    for (const g of GEAR) {
      const pool = new Set(poolParts(gearSource(g)));
      for (let l = 1; l <= MAX_LEVEL; l++) {
        const cost = upgradeCost(g, l);
        expect(Object.keys(cost).length).toBeGreaterThan(0);
        for (const [p, n] of Object.entries(cost)) {
          expect(pool.has(p), `${g.id} lv${l} uses ${p}`).toBe(true);
          expect(n).toBeGreaterThan(0);
        }
      }
    }
  });

  test('materials climb the rarity ladder: commons first, one legendary at the end', () => {
    const g = GEAR.find((x) => x.id === 'flame_blade')!;
    const top = (l: number) => Math.max(...Object.keys(upgradeCost(g, l)).map((p) => RARITIES.findIndex((r) => r.id === PARTS[p].rarity)));
    for (let l = 1; l <= 4; l++) expect(top(l)).toBe(0);
    expect(top(5)).toBe(1);
    expect(top(10)).toBe(2);
    expect(top(15)).toBe(3);
    expect(top(20)).toBe(4);
    // each band has a rarity ceiling (level 16 is a deliberate breather between epic levels)
    const ceiling = (l: number) => (l < 5 ? 0 : l < 10 ? 1 : l < 15 ? 2 : l < 20 ? 3 : 4);
    for (let l = 1; l <= MAX_LEVEL; l++) expect(top(l), `lv${l}`).toBeLessThanOrEqual(ceiling(l));
    const total = totalUpgradeCost(g);
    const legend = poolParts('fangmaw')[4];
    expect(total[legend]).toBe(1);
    expect(MAX_LEVEL).toBe(20);
  });

  test('weapons: +5% damage and +5% element / buildup per level, x1.95 at level 20, same for every class', () => {
    for (const g of weapons) {
      const b = weaponStatsAt(g, 1);
      const m = weaponStatsAt(g, MAX_LEVEL);
      expect(b.damage).toBe(g.damage);
      expect(m.damage).toBeCloseTo((g.damage ?? 0) * 1.95, 0);
      if (g.element) expect(m.element!.value).toBeCloseTo(g.element.value * 1.95, 0);
      if (g.status) expect(m.status!.value).toBeCloseTo(g.status.value * 1.95, 0);
      let prev = 0;
      for (let l = 0; l <= MAX_LEVEL; l++) {
        const d = weaponStatsAt(g, l).damage;
        expect(d).toBeGreaterThanOrEqual(prev);
        prev = d;
      }
    }
    // balance survives upgrading: identical ratio for sword, dagger and great sword
    const ratio = (id: string) => weaponStatsAt(GEAR.find((x) => x.id === id)!, 12).damage / weaponStatsAt(GEAR.find((x) => x.id === id)!, 0).damage;
    expect(ratio('iron_blade')).toBeCloseTo(ratio('hunter_daggers'), 5);
    expect(ratio('iron_blade')).toBeCloseTo(ratio('ironbound_greatsword'), 5);
  });

  test('armor and trinkets unlock skills at levels 5 / 10 / 15 / 20, including NEW skills', () => {
    for (const g of GEAR.filter((x) => x.slot !== 'weapon')) {
      const ms = armorMilestones(g);
      expect(ms.map((m) => m.level)).toEqual([5, 10, 15, 20, 20]);
      for (const m of ms) expect(SKILLS[m.skill], `${g.id} ${m.skill}`).toBeDefined();
      const total = (lv: number) => Object.values(armorBonusAt(g, lv)).reduce((a, b) => a + (b ?? 0), 0);
      expect(total(4)).toBe(0);
      expect(total(5)).toBe(1);
      expect(total(10)).toBe(2);
      expect(total(15)).toBe(3);
      expect(total(20)).toBe(5);
      // at least one milestone is a skill the piece did not have
      expect(ms.some((m) => m.isNew), g.id).toBe(true);
      // never loses base skills
      const sk = skillsAt(g, 20);
      for (const [id, n] of Object.entries(g.skills ?? {})) expect(sk[id as keyof typeof sk]).toBeGreaterThanOrEqual(n!);
    }
  });
});

describe('monster timing and collision data', () => {
  const wind = (id: string) => (CONFIG.attacks as Record<string, { windup: number }>)[id].windup;
  const avg = (e: string) => {
    const d = ENEMIES.find((x) => x.id === e)!;
    return d.attacks.reduce((a, x) => a + wind(x.id), 0) / d.attacks.length;
  };

  test('windups follow a colossus rhythm: the bear is slowest, the wolf quickest, nothing is a blink', () => {
    for (const e of ENEMIES.filter((x) => x.id !== 'stonehide')) expect(avg('stonehide')).toBeGreaterThan(avg(e.id));
    for (const e of ENEMIES.filter((x) => x.id !== 'fangmaw')) expect(avg('fangmaw')).toBeLessThan(avg(e.id));
    expect(avg('stonehide')).toBeGreaterThan(2.1);
    for (const id of Object.keys(CONFIG.attacks)) {
      const a = (CONFIG.attacks as Record<string, { windup: number; chain?: { windup: number } }>)[id];
      expect(a.windup, id).toBeGreaterThanOrEqual(0.6); // even chained follow-ups are readable
    }
    // the bear's committed moves telegraph for ages; the mantis's quickest cut still reads
    for (const id of ['slam', 'charge']) expect(wind(id)).toBeGreaterThanOrEqual(2.0);
    expect(wind('shear')).toBeGreaterThanOrEqual(0.6);
  });

  test('circleGap measures to the nearest surface and returns the push-out normal', () => {
    const circles = [{ x: 0, z: 0, r: 1 }, { x: 0, z: 2, r: 0.5 }];
    expect(circleGap(0, 5, circles).gap).toBeCloseTo(2.5, 5);
    expect(circleGap(3, 0, circles).gap).toBeCloseTo(2, 5);
    const inside = circleGap(0.2, 0, circles);
    expect(inside.gap).toBeLessThan(0);
    const out = circleGap(0, 3, circles);
    expect(out.nz).toBeCloseTo(1, 5);
    expect(localToWorld(Math.PI / 2, 0, 1).x).toBeCloseTo(1, 5);
  });
});

describe('no gear rarity', () => {
  test('every piece starts equal: same stats, 2 skill points, same price', () => {
    for (const g of GEAR) {
      if (g.slot === 'weapon') {
        expect(g.damage).toBe(g.status ? 9 : 10);
        if (g.element) expect(g.element.value).toBe(14);
      } else expect(Object.values(g.skills!).reduce((a, b) => a + b, 0)).toBe(2);
      if (Object.keys(g.cost).length) expect(Object.values(g.cost).sort()).toEqual([2, 4]);
    }
  });
});
