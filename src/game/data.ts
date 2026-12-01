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

export type SkillId = 'attack_up';

export interface SkillDef {
  id: SkillId;
  name: string;
  max: number; // max points that count
  /** Effect text for a given level (1..max). */
  effect: (level: number) => string;
}

/** Attack Up: +4% physical damage per point (max +20% at 5). */
export const ATTACK_UP_PER_POINT = 0.04;

export const SKILLS: Record<SkillId, SkillDef> = {
  attack_up: {
    id: 'attack_up',
    name: 'Attack Up',
    max: 5,
    effect: (l) => `+${Math.round(l * ATTACK_UP_PER_POINT * 100)}% physical damage`,
  },
};
export const SKILL_ORDER: SkillId[] = ['attack_up'];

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

export interface GearStats {
  damage: number; // weapon base damage / bonus damage
  hp: number;
  defense: number; // fraction of damage ignored (0..1)
  poison: number; // ailment buildup per hit
  paralysis: number;
  stagger: number;
  iframes: number; // extra dodge i-frame seconds
}

export const ZERO_STATS: GearStats = { damage: 0, hp: 0, defense: 0, poison: 0, paralysis: 0, stagger: 0, iframes: 0 };

export interface GearDef {
  id: string;
  slot: SlotId;
  name: string;
  desc: string;
  stats: Partial<GearStats>;
  /** Weapons only: elemental damage added per hit (scaled by the enemy's weakness). */
  element?: { type: ElementType; value: number };
  /** Skill points granted (weapons and/or armor). Points from all gear add up. */
  skills?: Partial<Record<SkillId, number>>;
  cost: Partial<Record<PartId, number>>; // empty = starter (free, owned from the start)
}

const armorSlots: { slot: SlotId; label: string; w: number; atk: number }[] = [
  { slot: 'helm', label: 'Helm', w: 0.8, atk: 1 },
  { slot: 'shoulders', label: 'Pauldrons', w: 0.8, atk: 1 },
  { slot: 'chest', label: 'Cuirass', w: 1.4, atk: 2 },
  { slot: 'legs', label: 'Greaves', w: 1.0, atk: 1 },
  { slot: 'boots', label: 'Boots', w: 0.6, atk: 0 },
  { slot: 'arms', label: 'Bracers', w: 0.7, atk: 1 },
];

const armorSets = [
  {
    key: 'sentinel', name: 'Sentinel', common: 'sentinel_plate' as PartId, rare: 'sentinel_core' as PartId,
    desc: 'Balanced plating.', stats: (w: number): Partial<GearStats> => ({ hp: Math.round(6 * w), defense: +(0.02 * w).toFixed(3) }),
  },
  {
    key: 'berserker', name: 'Berserker', common: 'berserker_hide' as PartId, rare: 'berserker_fang' as PartId,
    desc: 'Light and vicious. Trades defense for Attack Up.', stats: (w: number): Partial<GearStats> => ({ hp: Math.round(2 * w) }),
  },
  {
    key: 'colossus', name: 'Colossus', common: 'colossus_bone' as PartId, rare: 'colossus_shard' as PartId,
    desc: 'Heavy and sturdy.', stats: (w: number): Partial<GearStats> => ({ hp: Math.round(10 * w), defense: +(0.03 * w).toFixed(3) }),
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
      stats: set.stats(s.w),
      skills: set.key === 'berserker' && s.atk > 0 ? { attack_up: s.atk } : undefined,
      cost: { [set.common]: Math.max(1, Math.round(2 * s.w)), [set.rare]: 1 },
    });
  }
}

export const GEAR: GearDef[] = [
  // ---- weapons: damage + ailment values per hit
  { id: 'iron_blade', slot: 'weapon', name: 'Iron Blade', desc: 'Standard issue. Honest steel.',
    stats: { damage: 9, stagger: 12 }, cost: {} },
  { id: 'venom_fang', slot: 'weapon', name: 'Venom Fang', desc: 'Bathed in beast venom. Stacks poison.',
    stats: { damage: 8, poison: 26, stagger: 6 }, skills: { attack_up: 1 }, cost: { berserker_fang: 2, venom_gland: 3 } },
  { id: 'storm_sabre', slot: 'weapon', name: 'Storm Sabre', desc: 'Charged with a Sentinel Core. Builds paralysis.',
    stats: { damage: 8, paralysis: 24, stagger: 6 }, cost: { sentinel_core: 3, sentinel_plate: 2 } },
  { id: 'colossus_maul', slot: 'weapon', name: 'Colossus Maul', desc: 'Crushing weight. Breaks posture.',
    stats: { damage: 12, stagger: 40 }, cost: { colossus_bone: 4, colossus_shard: 2 } },
  { id: 'tri_fang', slot: 'weapon', name: 'Tri-Fang', desc: 'A little of everything.',
    stats: { damage: 10, poison: 14, paralysis: 12, stagger: 14 }, skills: { attack_up: 1 }, cost: { berserker_fang: 2, sentinel_core: 2, colossus_shard: 2 } },
  // ---- elemental weapons (element damage is added on top of physical, scaled by enemy weakness)
  { id: 'flame_blade', slot: 'weapon', name: 'Flame Blade', desc: 'Forged in beast fire. Fire damage.',
    stats: { damage: 9, stagger: 8 }, element: { type: 'fire', value: 12 }, skills: { attack_up: 1 },
    cost: { berserker_fang: 2, berserker_hide: 2 } },
  { id: 'tide_saber', slot: 'weapon', name: 'Tide Saber', desc: 'Cold and fluid. Water damage.',
    stats: { damage: 9, stagger: 8 }, element: { type: 'water', value: 12 }, skills: { attack_up: 1 },
    cost: { colossus_shard: 2, sentinel_plate: 2 } },
  { id: 'thunder_edge', slot: 'weapon', name: 'Thunder Edge', desc: 'Crackles on contact. Thunder damage.',
    stats: { damage: 9, stagger: 8 }, element: { type: 'thunder', value: 12 }, skills: { attack_up: 1 },
    cost: { sentinel_core: 2, sentinel_plate: 2 } },
  // ---- armor
  ...armor,
  // ---- trinkets
  { id: 'venom_charm', slot: 'trinket', name: 'Venom Charm', desc: '+8 poison buildup per hit.',
    stats: { poison: 8 }, cost: { venom_gland: 2 } },
  { id: 'static_charm', slot: 'trinket', name: 'Static Charm', desc: '+8 paralysis buildup per hit.',
    stats: { paralysis: 8 }, cost: { sentinel_core: 2 } },
  { id: 'titan_charm', slot: 'trinket', name: 'Titan Charm', desc: '+10 stagger buildup per hit.',
    stats: { stagger: 10 }, cost: { colossus_bone: 3 } },
  { id: 'phantom_charm', slot: 'trinket', name: 'Phantom Charm', desc: 'Dodge i-frames last 0.05s longer.',
    stats: { iframes: 0.05 }, cost: { berserker_fang: 2, colossus_shard: 1 } },
  { id: 'power_charm', slot: 'trinket', name: 'Power Charm', desc: 'Attack Up +2.',
    stats: {}, skills: { attack_up: 2 }, cost: { sentinel_plate: 2, berserker_fang: 1 } },
  { id: 'vital_charm', slot: 'trinket', name: 'Vital Charm', desc: '+25 max HP.',
    stats: { hp: 25 }, cost: { berserker_hide: 3 } },
];

export function gearById(id: string): GearDef | undefined {
  return GEAR.find((g) => g.id === id);
}

export function gearForSlot(slot: SlotId): GearDef[] {
  return GEAR.filter((g) => g.slot === slot);
}

export const STAT_LABELS: { key: keyof GearStats; label: string; fmt: (v: number) => string }[] = [
  { key: 'damage', label: 'Damage', fmt: (v) => `${+v.toFixed(1)}` },
  { key: 'hp', label: 'HP', fmt: (v) => `${Math.round(v)}` },
  { key: 'defense', label: 'Defense', fmt: (v) => `${Math.round(v * 100)}%` },
  { key: 'poison', label: 'Poison', fmt: (v) => `${Math.round(v)}` },
  { key: 'paralysis', label: 'Paralysis', fmt: (v) => `${Math.round(v)}` },
  { key: 'stagger', label: 'Stagger', fmt: (v) => `${Math.round(v)}` },
  { key: 'iframes', label: 'I-frames', fmt: (v) => `+${v.toFixed(2)}s` },
];
