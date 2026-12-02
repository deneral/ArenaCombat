/**
 * Static game data: rarities, monster materials, enemies, weapons, gear, forge recipes.
 * Everything is plain data — the hub UI and combat both read from here.
 *
 * DROP PIPELINE (pure functions, unit-testable):
 *   monster kill -> N drop rolls -> each roll: rarity roll (luck-shifted weights)
 *   -> uniform item roll from that rarity's pool (monster-specific + shared pool).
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

// ---------------------------------------------------------------- rarities

export type RarityId = 'common' | 'uncommon' | 'rare' | 'epic' | 'legendary';

export interface RarityDef {
  id: RarityId;
  name: string;
  color: string;
  /** Base weight of the rarity roll (luck shifts these — see rarityWeights). */
  weight: number;
  /** [min, max] amount dropped per roll of this rarity. */
  amounts: [number, number];
}

export const RARITIES: Record<RarityId, RarityDef> = {
  common: { id: 'common', name: 'Common', color: '#b8bcc4', weight: 50, amounts: [2, 4] },
  uncommon: { id: 'uncommon', name: 'Uncommon', color: '#6be04a', weight: 27, amounts: [1, 3] },
  rare: { id: 'rare', name: 'Rare', color: '#4cb4ff', weight: 14, amounts: [1, 2] },
  epic: { id: 'epic', name: 'Epic', color: '#c07aff', weight: 7, amounts: [1, 1] },
  legendary: { id: 'legendary', name: 'Legendary', color: '#ffb43c', weight: 2, amounts: [1, 1] },
};
export const RARITY_ORDER: RarityId[] = ['common', 'uncommon', 'rare', 'epic', 'legendary'];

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

// ---------------------------------------------------------------- materials (rarity-tagged)
// Every monster drops its OWN materials at every rarity, plus anything from the
// SHARED pool. A kill rolls a rarity per drop slot, then an item of that rarity.

export type PartId =
  // shared (every monster can drop these)
  | 'beast_bone' | 'beast_blood' | 'monster_gem' | 'beast_talisman' | 'ancient_core'
  // sentinel (armored construct)
  | 'sentinel_plate' | 'sentinel_gear' | 'sentinel_core' | 'sentinel_prism' | 'sentinel_crown'
  // berserker (beast)
  | 'berserker_hide' | 'berserker_fang' | 'venom_gland' | 'berserker_heart' | 'alpha_fang'
  // colossus (stone golem)
  | 'colossus_bone' | 'colossus_stoneplate' | 'colossus_shard' | 'mountain_heart' | 'titan_crown';

export interface PartDef { id: PartId; name: string; desc: string; color: string; rarity: RarityId }

export const PARTS: Record<PartId, PartDef> = {
  // shared
  beast_bone: { id: 'beast_bone', name: 'Bone Fragment', desc: 'Broke off in the fight. Found on any beast.', color: '#d8cfb8', rarity: 'common' },
  beast_blood: { id: 'beast_blood', name: 'Beast Blood', desc: 'Still warm. Every arena monster bleeds.', color: '#c0392b', rarity: 'uncommon' },
  monster_gem: { id: 'monster_gem', name: 'Monster Gem', desc: 'Cut from living flesh. Hums faintly.', color: '#7fd0ff', rarity: 'rare' },
  beast_talisman: { id: 'beast_talisman', name: 'Beast Talisman', desc: 'A trophy of the hunt, worn by the beast itself.', color: '#c07aff', rarity: 'epic' },
  ancient_core: { id: 'ancient_core', name: 'Ancient Core', desc: 'Older than the arena. The forge sings when it is near.', color: '#ffb43c', rarity: 'legendary' },
  // sentinel
  sentinel_plate: { id: 'sentinel_plate', name: 'Sentinel Plate', desc: 'Dull alloy plating, pitted by a hundred duels.', color: '#9aa4b8', rarity: 'common' },
  sentinel_gear: { id: 'sentinel_gear', name: 'Sentinel Gear', desc: 'Precision-machined. Never rusts, never sleeps.', color: '#8fd14f', rarity: 'uncommon' },
  sentinel_core: { id: 'sentinel_core', name: 'Sentinel Core', desc: 'Hums with static charge.', color: '#ffe14a', rarity: 'rare' },
  sentinel_prism: { id: 'sentinel_prism', name: 'Sentinel Prism', desc: 'Splits light into colors that have no name.', color: '#c07aff', rarity: 'epic' },
  sentinel_crown: { id: 'sentinel_crown', name: 'Sentinel Crown', desc: 'The honor plating of the arena guard, taken from its brow.', color: '#ffb43c', rarity: 'legendary' },
  // berserker
  berserker_hide: { id: 'berserker_hide', name: 'Berserker Hide', desc: 'Tough, scarred leather.', color: '#c9694a', rarity: 'common' },
  berserker_fang: { id: 'berserker_fang', name: 'Berserker Fang', desc: 'Razor sharp, still warm.', color: '#ff7a5c', rarity: 'uncommon' },
  venom_gland: { id: 'venom_gland', name: 'Venom Gland', desc: 'Drips green toxin.', color: '#6be04a', rarity: 'rare' },
  berserker_heart: { id: 'berserker_heart', name: 'Berserker Heart', desc: 'Beats for a full minute after the beast falls.', color: '#c07aff', rarity: 'epic' },
  alpha_fang: { id: 'alpha_fang', name: 'Alpha Fang', desc: 'The fang that marked the pack leader. It never dulled.', color: '#ffb43c', rarity: 'legendary' },
  // colossus
  colossus_bone: { id: 'colossus_bone', name: 'Colossus Bone', desc: 'Dense, heavy marrow-bone.', color: '#d8cfb8', rarity: 'common' },
  colossus_stoneplate: { id: 'colossus_stoneplate', name: 'Colossus Stoneplate', desc: 'A slab of living stone shed in battle.', color: '#8fd14f', rarity: 'uncommon' },
  colossus_shard: { id: 'colossus_shard', name: 'Colossus Shard', desc: 'Crystal from the creature\u2019s heart.', color: '#7fd0ff', rarity: 'rare' },
  mountain_heart: { id: 'mountain_heart', name: 'Mountain Heart', desc: 'Slow magma pulse. Warm to the touch, forever.', color: '#c07aff', rarity: 'epic' },
  titan_crown: { id: 'titan_crown', name: 'Titan Crown', desc: 'The crest-stone of the first colossus. Mountain-deep memory.', color: '#ffb43c', rarity: 'legendary' },
};

export const PART_ORDER: PartId[] = [
  'beast_bone', 'beast_blood', 'monster_gem', 'beast_talisman', 'ancient_core',
  'sentinel_plate', 'sentinel_gear', 'sentinel_core', 'sentinel_prism', 'sentinel_crown',
  'berserker_hide', 'berserker_fang', 'venom_gland', 'berserker_heart', 'alpha_fang',
  'colossus_bone', 'colossus_stoneplate', 'colossus_shard', 'mountain_heart', 'titan_crown',
];

/** Materials any monster can drop, on top of its own pool. */
export const SHARED_MATS: PartId[] = ['beast_bone', 'beast_blood', 'monster_gem', 'beast_talisman', 'ancient_core'];

// ---------------------------------------------------------------- drop pipeline (pure)

/** Effective rarity weights: luck > 1 shifts rolls toward higher rarities. */
export function rarityWeights(luck: number): number[] {
  return RARITY_ORDER.map((r, i) => RARITIES[r].weight * Math.pow(luck, i));
}

/** Roll a rarity. rng in [0,1). */
export function rollRarity(rng: () => number, luck = 1): RarityId {
  const w = rarityWeights(luck);
  const total = w.reduce((s, x) => s + x, 0);
  let r = rng() * total;
  for (let i = 0; i < w.length; i++) {
    r -= w[i];
    if (r <= 0) return RARITY_ORDER[i];
  }
  return RARITY_ORDER[RARITY_ORDER.length - 1];
}

/** All materials of one rarity available from a monster (its own + shared). */
export function poolForRarity(mats: PartId[], rarity: RarityId): PartId[] {
  const own = mats.filter((m) => PARTS[m].rarity === rarity);
  const shared = SHARED_MATS.filter((m) => PARTS[m].rarity === rarity);
  return [...own, ...shared];
}

export interface Drop { part: PartId; amount: number }

/**
 * KILL -> DROPS. `def.dropRolls` rolls; each rolls a rarity (luck-shifted), then a
 * material of that rarity from the monster's pool + the shared pool. The last roll
 * is guaranteed to be a monster-specific material (fellback to shared if the pool
 * somehow has none at the rolled rarity). Duplicate results are aggregated.
 */
export function rollKillDrops(def: { mats: PartId[]; dropRolls: number; luck: number }, rng: () => number): Drop[] {
  const out = new Map<PartId, number>();
  const rolls = Math.max(1, def.dropRolls);
  for (let i = 0; i < rolls; i++) {
    const rarity = rollRarity(rng, def.luck);
    let pool = poolForRarity(def.mats, rarity);
    if (i === rolls - 1) {
      // guaranteed monster-specific carve
      pool = def.mats.filter((m) => PARTS[m].rarity === rarity);
      if (pool.length === 0) pool = poolForRarity(def.mats, rarity);
    }
    if (pool.length === 0) continue;
    const part = pool[Math.floor(rng() * pool.length)];
    const [min, max] = RARITIES[PARTS[part].rarity].amounts;
    const amount = min + Math.floor(rng() * (max - min + 1));
    out.set(part, (out.get(part) ?? 0) + amount);
  }
  return [...out.entries()].map(([part, amount]) => ({ part, amount }));
}

// ---------------------------------------------------------------- enemies

export interface EnemyDef {
  id: string;
  name: string;
  desc: string;
  /** One-line "how to fight it" hint shown in the hub. */
  hint: string;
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
  /** Monster-specific materials (one per rarity). */
  mats: PartId[];
  /** Drop slots rolled per kill. */
  dropRolls: number;
  /** Rarity luck (>1 = better rolls). */
  luck: number;
  /** AI cadence: pauses, preferred spacing, strafe intensity. */
  ai: {
    observeMin: number;
    observeMax: number;
    minPause: number;
    preferredMin: number;
    preferredMax: number;
    strafe: number; // 0..1
  };
}

export const ENEMIES: EnemyDef[] = [
  {
    id: 'sentinel', name: 'The Sentinel', desc: 'Balanced. Patient. A fair first opponent.',
    hint: 'Halberd sweeps, thrusts and an overhead leap. Punish the long recovery.',
    color: 0x566279, glow: 0xff2418, visualScale: 1.05, maxHp: 120, speedMult: 1, damageMult: 1, windupMult: 1, rangeMult: 1,
    thresholds: { poison: 80, paralysis: 110, stagger: 100 },
    elemMult: { fire: 1, water: 0.8, thunder: 1.5 },
    mats: ['sentinel_plate', 'sentinel_gear', 'sentinel_core', 'sentinel_prism', 'sentinel_crown'],
    dropRolls: 2, luck: 1,
    ai: { observeMin: 0.55, observeMax: 1.25, minPause: 1.15, preferredMin: 4.0, preferredMax: 5.6, strafe: 0.55 },
  },
  {
    id: 'berserker', name: 'The Berserker', desc: 'Fast and aggressive. Short windups, lighter hits.',
    hint: 'Claws, pounces and a rearing maul. Its glow is short — read it fast.',
    color: 0x7a3a26, glow: 0xff6a20, visualScale: 0.95, maxHp: 100, speedMult: 1.3, damageMult: 0.9, windupMult: 0.78, rangeMult: 1,
    thresholds: { poison: 60, paralysis: 130, stagger: 70 },
    elemMult: { fire: 0.6, water: 1.5, thunder: 1 },
    mats: ['berserker_hide', 'berserker_fang', 'venom_gland', 'berserker_heart', 'alpha_fang'],
    dropRolls: 2, luck: 1.15,
    ai: { observeMin: 0.3, observeMax: 0.7, minPause: 0.55, preferredMin: 2.6, preferredMax: 4.4, strafe: 0.75 },
  },
  {
    id: 'colossus', name: 'The Colossus', desc: 'Slow and huge. Wide slams, brutal damage.',
    hint: 'Massive fists and a targeted leap-slam. Every hit is slow but huge — never trade.',
    color: 0x5e6656, glow: 0xb040ff, visualScale: 1.22, maxHp: 210, speedMult: 0.72, damageMult: 1.4, windupMult: 1.18, rangeMult: 1.2,
    thresholds: { poison: 150, paralysis: 210, stagger: 170 },
    elemMult: { fire: 1.5, water: 1, thunder: 0.7 },
    mats: ['colossus_bone', 'colossus_stoneplate', 'colossus_shard', 'mountain_heart', 'titan_crown'],
    dropRolls: 3, luck: 1.35,
    ai: { observeMin: 0.8, observeMax: 1.6, minPause: 1.5, preferredMin: 3.6, preferredMax: 5.2, strafe: 0.3 },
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

/** Player weapon movesets — drive attack timing, combos and charge. */
export type MovesetId = 'sword' | 'daggers' | 'greatsword';

export const MOVESETS: Record<MovesetId, { name: string; short: string; color: string; desc: string }> = {
  sword: { name: 'Sword', short: 'SWORD', color: '#e8e8ee', desc: 'Balanced single hits.' },
  daggers: { name: 'Daggers', short: 'DAGGERS', color: '#7ff3e8', desc: 'Very fast 3-hit combos.' },
  greatsword: { name: 'Great Sword', short: 'GREATSWORD', color: '#ffb43c', desc: 'Slow, heavy — hold to charge a big hit.' },
};

export interface GearDef {
  id: string;
  slot: SlotId;
  name: string;
  desc: string;
  /** WEAPONS ONLY: moveset that drives attack timing / combos / charge. */
  moveset?: MovesetId;
  /** WEAPONS ONLY: plain raw damage per hit. */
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
  // ---- weapons: damage per hit + (element OR status), moveset drives the feel
  { id: 'iron_blade', slot: 'weapon', name: 'Iron Blade', desc: 'Standard issue. Honest steel, no frills.',
    moveset: 'sword', damage: 10, cost: {} },
  { id: 'twin_shivs', slot: 'weapon', name: 'Twin Shivs', desc: 'Rusted spikes. Chains three fast cuts.',
    moveset: 'daggers', damage: 4.5, cost: { berserker_hide: 2, beast_bone: 3 } },
  { id: 'bone_cleaver', slot: 'weapon', name: 'Bone Cleaver', desc: 'A door of a blade. Hold to charge the swing.',
    moveset: 'greatsword', damage: 10.5, cost: { colossus_bone: 3, beast_bone: 4 } },
  { id: 'venom_fangs', slot: 'weapon', name: 'Venom Fangs', desc: 'Bathed in beast venom, quick as a bite.',
    moveset: 'daggers', damage: 4.5, status: { type: 'poison', value: 16 }, cost: { berserker_fang: 3, venom_gland: 1 } },
  { id: 'thunder_edges', slot: 'weapon', name: 'Thunder Edges', desc: 'Twin arcs that crackle on contact.',
    moveset: 'daggers', damage: 4.5, element: { type: 'thunder', value: 7 }, cost: { sentinel_gear: 2, sentinel_core: 1 } },
  { id: 'storm_sabre', slot: 'weapon', name: 'Storm Sabre', desc: 'Charged with a Sentinel Core.',
    moveset: 'sword', damage: 9, status: { type: 'paralysis', value: 28 }, cost: { sentinel_core: 2, sentinel_plate: 3 } },
  { id: 'tide_saber', slot: 'weapon', name: 'Tide Saber', desc: 'Cold and fluid.',
    moveset: 'sword', damage: 10, element: { type: 'water', value: 15 }, cost: { colossus_shard: 2, sentinel_plate: 2 } },
  { id: 'flame_greatblade', slot: 'weapon', name: 'Flame Greatblade', desc: 'Forged in beast fire. Charges like a furnace.',
    moveset: 'greatsword', damage: 10.5, element: { type: 'fire', value: 18 }, cost: { berserker_fang: 2, berserker_heart: 1 } },
  { id: 'colossus_maul', slot: 'weapon', name: 'Colossus Maul', desc: 'Crushing weight. Breaks posture.',
    moveset: 'greatsword', damage: 11, status: { type: 'stagger', value: 42 }, cost: { colossus_shard: 2, mountain_heart: 1 } },
  // ---- armor (skills only)
  ...armor,
  // ---- trinkets (skills only)
  { id: 'power_charm', slot: 'trinket', name: 'Power Charm', desc: 'Raw power.',
    skills: { attack_up: 2 }, cost: { sentinel_plate: 3, sentinel_gear: 1 } },
  { id: 'elemental_charm', slot: 'trinket', name: 'Elemental Charm', desc: 'Sharpens elemental weapons.',
    skills: { element_up: 2, attack_up: 1 }, cost: { monster_gem: 1, sentinel_gear: 1, colossus_shard: 1 } },
  { id: 'venom_charm', slot: 'trinket', name: 'Venom Charm', desc: 'For poison builds.',
    skills: { poison_up: 2, toxin_dmg: 1 }, cost: { venom_gland: 1, beast_blood: 2 } },
  { id: 'static_charm', slot: 'trinket', name: 'Static Charm', desc: 'For paralysis builds.',
    skills: { paralysis_up: 2 }, cost: { sentinel_core: 2 } },
  { id: 'titan_charm', slot: 'trinket', name: 'Titan Charm', desc: 'For stagger builds.',
    skills: { stagger_up: 2, counter_boost: 1 }, cost: { colossus_shard: 2, mountain_heart: 1 } },
  { id: 'phantom_charm', slot: 'trinket', name: 'Phantom Charm', desc: 'Dodge masters.',
    skills: { evade_extender: 2, counter_boost: 1 }, cost: { berserker_fang: 2, monster_gem: 2 } },
  { id: 'vital_charm', slot: 'trinket', name: 'Vital Charm', desc: 'Tough as nails.',
    skills: { health_boost: 2, defense_up: 1 }, cost: { berserker_hide: 3, beast_blood: 1 } },
];

export function gearById(id: string): GearDef | undefined {
  return GEAR.find((g) => g.id === id);
}

export function gearForSlot(slot: SlotId): GearDef[] {
  return GEAR.filter((g) => g.slot === slot);
}
