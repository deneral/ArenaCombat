/**
 * GEAR UPGRADES — every weapon, armor piece and trinket can be raised from Lv 1 to Lv 20.
 *
 * Materials: each piece belongs to one monster (the one most of its forging materials come from; starter and
 * mixed gear use the shared pool). Every level is paid with materials from THAT pool only, moving up the rarity
 * ladder as the level rises: commons for Lv 1-5, uncommons to Lv 10, rares to Lv 16, epics from Lv 15 and one
 * legendary for the last level.
 *
 * Effects:
 *   Weapons  +5% base damage and +5% element / ailment buildup per level (x1.95 at Lv 20), identical for every class
 *   Armor / trinkets  unlock skill points at milestones: Lv 5 (+1 main skill), Lv 10 (a NEW skill), Lv 15 (+1 second
 *            skill), Lv 20 (another NEW skill and +1 main skill). Skills cap at level 5 across all gear as usual.
 */
import {
  PARTS, PART_ORDER, RARITIES, SKILLS, SLOTS,
  type GearDef, type MaterialSource, type PartId, type SkillId, type SkillPoints,
} from './data';

export const MAX_LEVEL = 20;
export const WEAPON_DAMAGE_PER_LEVEL = 0.05;
export const WEAPON_FX_PER_LEVEL = 0.05;
export const ARMOR_MILESTONES = [5, 10, 15, 20] as const;

const SOURCES: MaterialSource[] = ['fangmaw', 'stonehide', 'venomtail', 'sawclaw', 'cinderdrake', 'stormdrake'];

/** The monster whose materials pay for this piece's upgrades ('shared' = starter / mixed gear). */
export function gearSource(g: GearDef): MaterialSource {
  const count: Record<string, number> = {};
  for (const p of Object.keys(g.cost)) count[PARTS[p].source] = (count[PARTS[p].source] ?? 0) + (g.cost[p] ?? 0);
  let best: MaterialSource = 'shared';
  let bestN = 0;
  for (const src of [...SOURCES, 'shared'] as MaterialSource[]) {
    const n = count[src] ?? 0;
    // ties go to a specific monster over the shared pool
    if (n > bestN) {
      best = src;
      bestN = n;
    }
  }
  return best;
}

/** The five materials of a pool, ordered common -> legendary. */
export function poolParts(source: MaterialSource): PartId[] {
  return RARITIES.map((r) => PART_ORDER.find((id) => PARTS[id].source === source && PARTS[id].rarity === r.id)!);
}

/** [rarity index, amount] per level 1..20. */
const STEPS: [number, number][][] = [
  [[0, 2]], [[0, 3]], [[0, 3]], [[0, 4]], [[0, 3], [1, 1]], // 1-5
  [[1, 2]], [[1, 2], [0, 3]], [[1, 3]], [[1, 3], [0, 3]], [[1, 2], [2, 1]], // 6-10
  [[2, 1], [1, 2]], [[2, 2]], [[2, 2], [1, 2]], [[2, 2], [1, 3]], [[2, 2], [3, 1]], // 11-15
  [[2, 3]], [[2, 2], [3, 1]], [[2, 3], [3, 1]], [[2, 3], [3, 1]], [[3, 2], [4, 1]], // 16-20
];

/** Materials needed to go from level (toLevel - 1) to toLevel. */
export function upgradeCost(g: GearDef, toLevel: number): Record<PartId, number> {
  const lvl = Math.max(2, Math.min(MAX_LEVEL, Math.round(toLevel)));
  const pool = poolParts(gearSource(g));
  const out: Record<PartId, number> = {};
  for (const [r, n] of STEPS[lvl - 1]) out[pool[r]] = (out[pool[r]] ?? 0) + n;
  return out;
}

/** Everything needed to take a piece from Lv 1 to `toLevel`. */
export function totalUpgradeCost(g: GearDef, toLevel = MAX_LEVEL): Record<PartId, number> {
  const out: Record<PartId, number> = {};
  for (let l = 2; l <= toLevel; l++) for (const [p, n] of Object.entries(upgradeCost(g, l))) out[p] = (out[p] ?? 0) + n;
  return out;
}

const r1 = (x: number) => Math.round(x * 10) / 10;

export interface WeaponStats {
  damage: number;
  element?: { type: NonNullable<GearDef['element']>['type']; value: number };
  status?: { type: NonNullable<GearDef['status']>['type']; value: number };
}

/** Weapon numbers at an upgrade level. */
export function weaponStatsAt(g: GearDef, level: number): WeaponStats {
  const L = Math.max(1, Math.min(MAX_LEVEL, level)) - 1; // steps above Lv 1
  const out: WeaponStats = { damage: r1((g.damage ?? 0) * (1 + WEAPON_DAMAGE_PER_LEVEL * L)) };
  if (g.element) out.element = { type: g.element.type, value: r1(g.element.value * (1 + WEAPON_FX_PER_LEVEL * L)) };
  if (g.status) out.status = { type: g.status.type, value: r1(g.status.value * (1 + WEAPON_FX_PER_LEVEL * L)) };
  return out;
}

// ------------------------------------------------------------------ armor / trinket skills

const THEME: Record<MaterialSource, SkillId[]> = {
  fangmaw: ['counter_boost', 'evade_extender', 'element_up', 'attack_up', 'defense_up'],
  stonehide: ['defense_up', 'health_boost', 'stagger_up', 'counter_boost', 'attack_up'],
  venomtail: ['toxin_dmg', 'poison_up', 'paralysis_up', 'evade_extender', 'attack_up'],
  sawclaw: ['counter_boost', 'paralysis_up', 'evade_extender', 'attack_up', 'poison_up'],
  cinderdrake: ['element_up', 'attack_up', 'health_boost', 'defense_up', 'evade_extender'],
  stormdrake: ['evade_extender', 'element_up', 'paralysis_up', 'attack_up', 'counter_boost'],
  shared: ['attack_up', 'health_boost', 'defense_up', 'evade_extender', 'counter_boost'],
};

export interface ArmorMilestone {
  level: number;
  skill: SkillId;
  points: number;
  isNew: boolean; // the piece did not have this skill before
}

/** The four upgrade rewards of an armor piece / trinket (deterministic per piece). */
export function armorMilestones(g: GearDef): ArmorMilestone[] {
  const base = g.skills ?? {};
  const keys = Object.keys(base) as SkillId[];
  const main = keys[0];
  const second = keys[1] ?? keys[0];
  if (!main) return [];
  const pool = THEME[gearSource(g)];
  const shift = Math.max(0, SLOTS.findIndex((s) => s.id === g.slot)) + g.id.length;
  const rotated = pool.map((_, i) => pool[(i + shift) % pool.length]);
  const fresh = rotated.filter((id) => !(id in base));
  const newA = fresh[0] ?? main;
  const newB = fresh[1] ?? second;
  return [
    { level: 5, skill: main, points: 1, isNew: false },
    { level: 10, skill: newA, points: 1, isNew: !(newA in base) },
    { level: 15, skill: second, points: 1, isNew: false },
    { level: 20, skill: newB, points: 1, isNew: !(newB in base) },
    { level: 20, skill: main, points: 1, isNew: false },
  ];
}

/** Skill points gained from upgrades alone. */
export function armorBonusAt(g: GearDef, level: number): SkillPoints {
  const out: SkillPoints = {};
  for (const m of armorMilestones(g)) if (level >= m.level) out[m.skill] = (out[m.skill] ?? 0) + m.points;
  return out;
}

/** Base skills plus upgrade bonuses. */
export function skillsAt(g: GearDef, level: number): SkillPoints {
  const out: SkillPoints = { ...(g.skills ?? {}) };
  for (const [id, n] of Object.entries(armorBonusAt(g, level)) as [SkillId, number][]) out[id] = (out[id] ?? 0) + n;
  return out;
}

/** What the NEXT level gives (for the upgrade panel). */
export function nextRewardText(g: GearDef, level: number): string {
  if (level >= MAX_LEVEL) return 'Maxed out';
  const to = level + 1;
  if (g.slot === 'weapon') {
    const a = weaponStatsAt(g, level);
    const b = weaponStatsAt(g, to);
    const parts = [`Damage ${a.damage} → ${b.damage}`];
    if (a.element && b.element) parts.push(`element ${a.element.value} → ${b.element.value}`);
    if (a.status && b.status) parts.push(`buildup ${a.status.value} → ${b.status.value}`);
    return parts.join(' · ');
  }
  const here = armorMilestones(g).filter((m) => m.level === to);
  if (here.length) return here.map((m) => `${SKILLS[m.skill].name} +${m.points}${m.isNew ? ' (new skill)' : ''}`).join(' · ');
  const nxt = ARMOR_MILESTONES.find((l) => l > to);
  return nxt ? `Next skill reward at Lv ${nxt}` : '';
}
