/**
 * Static game data: enemies, monster parts, gear, forge recipes.
 * Everything is plain data — the hub UI and combat both read from here.
 */

export type AilmentType = 'poison' | 'paralysis' | 'stagger';
export type Ailments = Record<AilmentType, number>;

export type ElementType = 'fire' | 'water' | 'thunder';

export const ELEMENTS: Record<ElementType, { name: string; color: string; hex: number }> = {
  fire: { name: 'Fire', color: '#ff7a3c', hex: 0xff7a3c },
  water: { name: 'Water', color: '#4cb4ff', hex: 0x4cb4ff },
  thunder: { name: 'Thunder', color: '#ffe14a', hex: 0xffe14a },
};
export const ELEMENT_ORDER: ElementType[] = ['fire', 'water', 'thunder'];

// ---------------------------------------------------------------- skills (Monster Hunter style)
// Armor and trinkets carry ONLY skills (1-3 per piece). Points from all gear add up per skill,
// capped at the skill's max level. Weapons never carry skills.

export type SkillId =
  | 'attack_up' | 'element_up'
  | 'poison_up' | 'paralysis_up' | 'stagger_up' | 'toxin_dmg'
  | 'evade_extender' | 'health_boost' | 'defense_up' | 'counter_boost';

/** Aggregated numeric effects of all active skills. */
export interface SkillMods {
  attackMult: number; // physical damage multiplier
  elementMult: number; // element damage multiplier
  poisonBuild: number; // weapon poison buildup multiplier
  paralysisBuild: number; // weapon paralysis buildup multiplier
  staggerBuild: number; // weapon stagger buildup multiplier
  poisonDmg: number; // poison tick damage multiplier
  iframes: number; // extra dodge i-frame seconds
  hp: number; // extra max HP
  defense: number; // fraction of damage ignored
  counterDmg: number; // extra counterattack damage multiplier
}

export const NEUTRAL_MODS: SkillMods = {
  attackMult: 1, elementMult: 1, poisonBuild: 1, paralysisBuild: 1, staggerBuild: 1,
  poisonDmg: 1, iframes: 0, hp: 0, defense: 0, counterDmg: 0,
};

export interface SkillDef {
  id: SkillId;
  name: string;
  max: number;
  desc: string; // short explanation
  /** Effect text for a level (1..max). */
  effect: (level: number) => string;
  /** Numeric contribution at a level (added to NEUTRAL_MODS). */
  mods: (level: number) => Partial<SkillMods>;
}

const pct = (v: number) => `${Math.round(v * 100)}%`;

export const SKILLS: Record<SkillId, SkillDef> = {
  attack_up: {
    id: 'attack_up', name: 'Attack Up', max: 5, desc: 'Raw weapon damage.',
    effect: (l) => `+${pct(l * 0.04)} physical damage`,
    mods: (l) => ({ attackMult: l * 0.04 }),
  },
  element_up: {
    id: 'element_up', name: 'Elemental Attack', max: 5, desc: 'Fire / Water / Thunder weapons.',
    effect: (l) => `+${pct(l * 0.06)} element damage`,
    mods: (l) => ({ elementMult: l * 0.06 }),
  },
  poison_up: {
    id: 'poison_up', name: 'Poison Attack', max: 5, desc: 'Poison weapons.',
    effect: (l) => `+${pct(l * 0.1)} poison buildup`,
    mods: (l) => ({ poisonBuild: l * 0.1 }),
  },
  paralysis_up: {
    id: 'paralysis_up', name: 'Paralysis Attack', max: 5, desc: 'Paralysis weapons.',
    effect: (l) => `+${pct(l * 0.1)} paralysis buildup`,
    mods: (l) => ({ paralysisBuild: l * 0.1 }),
  },
  stagger_up: {
    id: 'stagger_up', name: 'Stagger Attack', max: 5, desc: 'Stagger weapons.',
    effect: (l) => `+${pct(l * 0.1)} stagger buildup`,
    mods: (l) => ({ staggerBuild: l * 0.1 }),
  },
  toxin_dmg: {
    id: 'toxin_dmg', name: 'Toxic Blow', max: 5, desc: 'Hurts more while poisoned.',
    effect: (l) => `+${pct(l * 0.15)} poison damage`,
    mods: (l) => ({ poisonDmg: l * 0.15 }),
  },
  evade_extender: {
    id: 'evade_extender', name: 'Evade Extender', max: 5, desc: 'Longer dodge invulnerability.',
    effect: (l) => `+${(l * 0.012).toFixed(3)}s dodge i-frames`,
    mods: (l) => ({ iframes: l * 0.012 }),
  },
  health_boost: {
    id: 'health_boost', name: 'Health Boost', max: 5, desc: 'More max HP.',
    effect: (l) => `+${l * 8} max HP`,
    mods: (l) => ({ hp: l * 8 }),
  },
  defense_up: {
    id: 'defense_up', name: 'Defense Up', max: 5, desc: 'Take less damage.',
    effect: (l) => `-${pct(l * 0.02)} damage taken`,
    mods: (l) => ({ defense: l * 0.02 }),
  },
  counter_boost: {
    id: 'counter_boost', name: 'Counter Boost', max: 5, desc: 'Stronger counter after a perfect dodge.',
    effect: (l) => `+${pct(l * 0.1)} counter damage`,
    mods: (l) => ({ counterDmg: l * 0.1 }),
  },
};
export const SKILL_ORDER: SkillId[] = [
  'attack_up', 'element_up', 'poison_up', 'paralysis_up', 'stagger_up', 'toxin_dmg',
  'evade_extender', 'health_boost', 'defense_up', 'counter_boost',
];

export type PartId =
  | 'sentinel_plate' | 'sentinel_core'
  | 'berserker_hide' | 'berserker_fang' | 'venom_gland'
  | 'colossus_bone' | 'colossus_shard';

export interface PartDef { id: PartId; name: string; desc: string; color: string }

export const PARTS: Record<PartId, PartDef> = {
  sentinel_plate: { id: 'sentinel_plate', name: 'Sentinel Plate', desc: 'Dull alloy plating.', color: '#9aa4b8' },
  sentinel_core: { id: 'sentinel_core', name: 'Sentinel Core', desc: 'Hums with static charge.', color: '#ffe14a' },
  berserker_hide: { id: 'berserker_hide', name: 'Berserker Hide', desc: 'Tough, scarred leather.', color: '#c9694a' },
  berserker_fang: { id: 'berserker_fang', name: 'Berserker Fang', desc: 'Razor sharp, still warm.', color: '#ff7a5c' },
  venom_gland: { id: 'venom_gland', name: 'Venom Gland', desc: 'Drips green toxin.', color: '#6be04a' },
  colossus_bone: { id: 'colossus_bone', name: 'Colossus Bone', desc: 'Dense, heavy marrow-bone.', color: '#d8cfb8' },
  colossus_shard: { id: 'colossus_shard', name: 'Colossus Shard', desc: 'Crystal from the creature’s heart.', color: '#7fd0ff' },
};

export const PART_ORDER: PartId[] = [
  'sentinel_plate', 'sentinel_core', 'berserker_hide', 'berserker_fang', 'venom_gland', 'colossus_bone', 'colossus_shard',
];

// ---------------------------------------------------------------- enemies

export interface DropDef { part: PartId; min: number; max: number; chance: number }

export interface EnemyDef {
  id: string;
  name: string;
  desc: string;
  color: number; // torso tint
  glow: number; // emissive telegraph tint
  visualScale: number;
  maxHp: number;
  speedMult: number;
  damageMult: number;
  windupMult: number;
  rangeMult: number;
  /** Buildup needed to trigger each ailment. */
  thresholds: Ailments;
  /** Elemental damage multiplier (>1 weak, <1 resistant). */
  elemMult: Record<ElementType, number>;
  drops: DropDef[];
}

export const ENEMIES: EnemyDef[] = [
  {
    id: 'sentinel', name: 'The Sentinel', desc: 'Balanced. Patient. A fair first opponent.',
    color: 0x141519, glow: 0xff2418, visualScale: 1, maxHp: 120, speedMult: 1, damageMult: 1, windupMult: 1, rangeMult: 1,
    thresholds: { poison: 80, paralysis: 110, stagger: 100 },
    elemMult: { fire: 1, water: 0.8, thunder: 1.5 },
    drops: [
      { part: 'sentinel_plate', min: 2, max: 3, chance: 1 },
      { part: 'sentinel_core', min: 1, max: 1, chance: 0.4 },
    ],
  },
  {
    id: 'berserker', name: 'The Berserker', desc: 'Fast and aggressive. Short windups, lighter hits.',
    color: 0x2a1410, glow: 0xff6a20, visualScale: 0.95, maxHp: 100, speedMult: 1.3, damageMult: 0.9, windupMult: 0.78, rangeMult: 1,
    thresholds: { poison: 60, paralysis: 130, stagger: 70 },
    elemMult: { fire: 0.6, water: 1.5, thunder: 1 },
    drops: [
      { part: 'berserker_hide', min: 2, max: 3, chance: 1 },
      { part: 'berserker_fang', min: 1, max: 1, chance: 0.4 },
      { part: 'venom_gland', min: 1, max: 2, chance: 0.5 },
    ],
  },
  {
    id: 'colossus', name: 'The Colossus', desc: 'Slow and huge. Wide slams, brutal damage.',
    color: 0x1b1a22, glow: 0xb040ff, visualScale: 1.2, maxHp: 210, speedMult: 0.72, damageMult: 1.4, windupMult: 1.18, rangeMult: 1.2,
    thresholds: { poison: 150, paralysis: 210, stagger: 170 },
    elemMult: { fire: 1.5, water: 1, thunder: 0.7 },
    drops: [
      { part: 'colossus_bone', min: 2, max: 4, chance: 1 },
      { part: 'colossus_shard', min: 1, max: 2, chance: 0.45 },
    ],
  },
];

export function enemyById(id: string): EnemyDef {
  return ENEMIES.find((e) => e.id === id) ?? ENEMIES[0];
}

// ---------------------------------------------------------------- gear

export type SlotId = 'weapon' | 'helm' | 'shoulders' | 'chest' | 'legs' | 'boots' | 'arms' | 'trinket';

export const SLOTS: { id: SlotId; label: string }[] = [
  { id: 'weapon', label: 'Weapon' },
  { id: 'helm', label: 'Helm' },
  { id: 'shoulders', label: 'Shoulders' },
  { id: 'chest', label: 'Chest' },
  { id: 'legs', label: 'Legs' },
  { id: 'boots', label: 'Boots' },
  { id: 'arms', label: 'Arms' },
  { id: 'trinket', label: 'Trinket' },
];

export type SkillPoints = Partial<Record<SkillId, number>>;

export interface GearDef {
  id: string;
  slot: SlotId;
  name: string;
  desc: string;
  /** WEAPONS ONLY: plain raw damage. */
  damage?: number;
  /** WEAPONS ONLY: elemental damage per hit (scaled by enemy weakness)... */
  element?: { type: ElementType; value: number };
  /** ...OR an ailment buildup value per hit. A weapon never has both. */
  status?: { type: AilmentType; value: number };
  /** ARMOR / TRINKETS ONLY: 1-3 skills (points add up across all gear). */
  skills?: SkillPoints;
  cost: Partial<Record<PartId, number>>; // empty = starter (free, owned from the start)
}

type SetPiece = { slot: SlotId; label: string; w: number };
const armorSlots: SetPiece[] = [
  { slot: 'helm', label: 'Helm', w: 0.8 },
  { slot: 'shoulders', label: 'Pauldrons', w: 0.8 },
  { slot: 'chest', label: 'Cuirass', w: 1.4 },
  { slot: 'legs', label: 'Greaves', w: 1.0 },
  { slot: 'boots', label: 'Boots', w: 0.6 },
  { slot: 'arms', label: 'Bracers', w: 0.7 },
];

interface ArmorSet {
  key: string;
  name: string;
  common: PartId;
  rare: PartId;
  desc: string;
  skills: Record<string, SkillPoints>; // per slot, 1-3 skills each
}

const armorSets: ArmorSet[] = [
  {
    key: 'sentinel', name: 'Sentinel', common: 'sentinel_plate', rare: 'sentinel_core',
    desc: 'Control and guard: paralysis, defense, mobility.',
    skills: {
      helm: { paralysis_up: 1, defense_up: 1 },
      shoulders: { defense_up: 1, health_boost: 1 },
      chest: { paralysis_up: 2, defense_up: 1, health_boost: 1 },
      legs: { defense_up: 1, evade_extender: 1 },
      boots: { evade_extender: 1 },
      arms: { paralysis_up: 1, attack_up: 1 },
    },
  },
  {
    key: 'berserker', name: 'Berserker', common: 'berserker_hide', rare: 'berserker_fang',
    desc: 'Offense: raw damage, poison, element.',
    skills: {
      helm: { attack_up: 1, poison_up: 1 },
      shoulders: { attack_up: 1, element_up: 1 },
      chest: { attack_up: 2, poison_up: 1, toxin_dmg: 1 },
      legs: { element_up: 1, evade_extender: 1 },
      boots: { evade_extender: 1, attack_up: 1 },
      arms: { poison_up: 1, toxin_dmg: 1 },
    },
  },
  {
    key: 'colossus', name: 'Colossus', common: 'colossus_bone', rare: 'colossus_shard',
    desc: 'Heavy: stagger, health, counters.',
    skills: {
      helm: { stagger_up: 1, health_boost: 1 },
      shoulders: { health_boost: 1, defense_up: 1 },
      chest: { stagger_up: 2, health_boost: 2, defense_up: 1 },
      legs: { stagger_up: 1, counter_boost: 1 },
      boots: { health_boost: 1 },
      arms: { stagger_up: 1, counter_boost: 1 },
    },
  },
];

const armor: GearDef[] = [];
for (const s of armorSlots) {
  for (const set of armorSets) {
    armor.push({
      id: `${set.key}_${s.slot}`,
      slot: s.slot,
      name: `${set.name} ${s.label}`,
      desc: set.desc,
      skills: set.skills[s.slot],
      cost: { [set.common]: Math.max(1, Math.round(2 * s.w)), [set.rare]: 1 },
    });
  }
}

export const GEAR: GearDef[] = [
  // ---- weapons: plain raw damage + (element OR status)
  { id: 'iron_blade', slot: 'weapon', name: 'Iron Blade', desc: 'Standard issue. Honest steel, no frills.',
    damage: 10, cost: {} },
  { id: 'venom_fang', slot: 'weapon', name: 'Venom Fang', desc: 'Bathed in beast venom.',
    damage: 9, status: { type: 'poison', value: 30 }, cost: { berserker_fang: 2, venom_gland: 3 } },
  { id: 'storm_sabre', slot: 'weapon', name: 'Storm Sabre', desc: 'Charged with a Sentinel Core.',
    damage: 9, status: { type: 'paralysis', value: 28 }, cost: { sentinel_core: 3, sentinel_plate: 2 } },
  { id: 'colossus_maul', slot: 'weapon', name: 'Colossus Maul', desc: 'Crushing weight. Breaks posture.',
    damage: 13, status: { type: 'stagger', value: 40 }, cost: { colossus_bone: 4, colossus_shard: 2 } },
  { id: 'flame_blade', slot: 'weapon', name: 'Flame Blade', desc: 'Forged in beast fire.',
    damage: 10, element: { type: 'fire', value: 14 }, cost: { berserker_fang: 2, berserker_hide: 2 } },
  { id: 'tide_saber', slot: 'weapon', name: 'Tide Saber', desc: 'Cold and fluid.',
    damage: 10, element: { type: 'water', value: 14 }, cost: { colossus_shard: 2, sentinel_plate: 2 } },
  { id: 'thunder_edge', slot: 'weapon', name: 'Thunder Edge', desc: 'Crackles on contact.',
    damage: 10, element: { type: 'thunder', value: 14 }, cost: { sentinel_core: 2, sentinel_plate: 2 } },
  // ---- armor (skills only)
  ...armor,
  // ---- trinkets (skills only)
  { id: 'power_charm', slot: 'trinket', name: 'Power Charm', desc: 'Raw power.',
    skills: { attack_up: 2 }, cost: { sentinel_plate: 2, berserker_fang: 1 } },
  { id: 'elemental_charm', slot: 'trinket', name: 'Elemental Charm', desc: 'Sharpens elemental weapons.',
    skills: { element_up: 2, attack_up: 1 }, cost: { sentinel_core: 1, berserker_fang: 1, colossus_shard: 1 } },
  { id: 'venom_charm', slot: 'trinket', name: 'Venom Charm', desc: 'For poison builds.',
    skills: { poison_up: 2, toxin_dmg: 1 }, cost: { venom_gland: 2 } },
  { id: 'static_charm', slot: 'trinket', name: 'Static Charm', desc: 'For paralysis builds.',
    skills: { paralysis_up: 2 }, cost: { sentinel_core: 2 } },
  { id: 'titan_charm', slot: 'trinket', name: 'Titan Charm', desc: 'For stagger builds.',
    skills: { stagger_up: 2, counter_boost: 1 }, cost: { colossus_bone: 3 } },
  { id: 'phantom_charm', slot: 'trinket', name: 'Phantom Charm', desc: 'Dodge masters.',
    skills: { evade_extender: 2, counter_boost: 1 }, cost: { berserker_fang: 2, colossus_shard: 1 } },
  { id: 'vital_charm', slot: 'trinket', name: 'Vital Charm', desc: 'Tough as nails.',
    skills: { health_boost: 2, defense_up: 1 }, cost: { berserker_hide: 3 } },
];

export function gearById(id: string): GearDef | undefined {
  return GEAR.find((g) => g.id === id);
}

export function gearForSlot(slot: SlotId): GearDef[] {
  return GEAR.filter((g) => g.slot === slot);
}
