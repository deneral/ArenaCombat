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
  | 'evade_extender' | 'health_boost' | 'defense_up' | 'counter_boost'
  | 'critical_eye' | 'critical_boost' | 'opportunist' | 'peak_performance' | 'resentment' | 'executioner' | 'adrenaline' | 'combo_rush' | 'life_steal' | 'quick_charge' | 'charge_master' | 'deadeye_up' | 'ballistics' | 'reach' | 'guard_up' | 'perfect_guard' | 'chain_master' | 'snare_master' | 'patient_counter' | 'evade_distance' | 'last_stand';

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
  defense: number; // flat defense: damage taken = raw * 1000 / (1000 + defense)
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
    id: 'attack_up', name: 'Attack Up', max: 5, desc: 'Increases the raw (physical) damage of every hit. Does not affect element damage.',
    effect: (l) => `+${pct(l * 0.04)} physical damage`,
    mods: (l) => ({ attackMult: l * 0.04 }),
  },
  element_up: {
    id: 'element_up', name: 'Elemental Attack', max: 5, desc: 'Increases the element damage of Fire, Water and Thunder weapons. Useless on weapons without an element.',
    effect: (l) => `+${pct(l * 0.06)} element damage`,
    mods: (l) => ({ elementMult: l * 0.06 }),
  },
  poison_up: {
    id: 'poison_up', name: 'Poison Attack', max: 5, desc: 'Increases poison buildup per hit. Only works with poison weapons. Poison deals damage over time once it triggers.',
    effect: (l) => `+${pct(l * 0.1)} poison buildup`,
    mods: (l) => ({ poisonBuild: l * 0.1 }),
  },
  paralysis_up: {
    id: 'paralysis_up', name: 'Paralysis Attack', max: 5, desc: 'Increases paralysis buildup per hit. Only works with paralysis weapons. A paralyzed monster cannot act.',
    effect: (l) => `+${pct(l * 0.1)} paralysis buildup`,
    mods: (l) => ({ paralysisBuild: l * 0.1 }),
  },
  stagger_up: {
    id: 'stagger_up', name: 'Stagger Attack', max: 5, desc: 'Increases stagger buildup per hit. Only works with stagger weapons. A staggered monster is interrupted and takes +50% damage.',
    effect: (l) => `+${pct(l * 0.1)} stagger buildup`,
    mods: (l) => ({ staggerBuild: l * 0.1 }),
  },
  toxin_dmg: {
    id: 'toxin_dmg', name: 'Toxic Blow', max: 5, desc: 'Poison ticks deal more damage. Needs a poison weapon to apply poison.',
    effect: (l) => `+${pct(l * 0.15)} poison damage`,
    mods: (l) => ({ poisonDmg: l * 0.15 }),
  },
  evade_extender: {
    id: 'evade_extender', name: 'Evade Extender', max: 5, desc: 'Your dodge stays invulnerable for longer, widening the perfect-dodge window.',
    effect: (l) => `+${(l * 0.012).toFixed(3)}s dodge i-frames`,
    mods: (l) => ({ iframes: l * 0.012 }),
  },
  health_boost: {
    id: 'health_boost', name: 'Health Boost', max: 5, desc: 'Raises your maximum HP.',
    effect: (l) => `+${l * 80} max HP`,
    mods: (l) => ({ hp: l * 80 }),
  },
  defense_up: {
    id: 'defense_up', name: 'Defense Up', max: 5, desc: 'Adds defense, which reduces all damage taken.',
    effect: (l) => `+${l * 60} defense`,
    mods: (l) => ({ defense: l * 60 }),
  },
  counter_boost: {
    id: 'counter_boost', name: 'Counter Boost', max: 5, desc: 'The counterattack after a perfect dodge hits harder.',
    effect: (l) => `+${pct(l * 0.1)} counter damage`,
    mods: (l) => ({ counterDmg: l * 0.1 }),
  },
  critical_eye: {
    id: 'critical_eye', name: 'Critical Eye', max: 5, desc: 'Chance to land a critical hit (150% damage).',
    effect: (l) => `+${l*8}% crit chance`,
    mods: () => ({}), // applied in skillfx.ts
  },
  critical_boost: {
    id: 'critical_boost', name: 'Critical Boost', max: 3, desc: 'Critical hits hit harder. Needs a crit chance.',
    effect: (l) => `+${l*15}% crit damage`,
    mods: () => ({}), // applied in skillfx.ts
  },
  opportunist: {
    id: 'opportunist', name: 'Opportunist', max: 3, desc: 'More damage to a staggered or paralyzed monster.',
    effect: (l) => `+${l*12}% damage`,
    mods: () => ({}), // applied in skillfx.ts
  },
  peak_performance: {
    id: 'peak_performance', name: 'Peak Performance', max: 3, desc: 'More damage while at full HP.',
    effect: (l) => `+${l*8}% damage`,
    mods: () => ({}), // applied in skillfx.ts
  },
  resentment: {
    id: 'resentment', name: 'Resentment', max: 5, desc: 'More damage below 40% HP.',
    effect: (l) => `+${l*6}% damage`,
    mods: () => ({}), // applied in skillfx.ts
  },
  executioner: {
    id: 'executioner', name: 'Executioner', max: 3, desc: 'More damage to a monster below 30% HP.',
    effect: (l) => `+${l*8}% damage`,
    mods: () => ({}), // applied in skillfx.ts
  },
  adrenaline: {
    id: 'adrenaline', name: 'Adrenaline', max: 3, desc: 'More damage for 6s after a perfect dodge or block.',
    effect: (l) => `+${l*10}% damage`,
    mods: () => ({}), // applied in skillfx.ts
  },
  combo_rush: {
    id: 'combo_rush', name: 'Combo Rush', max: 3, desc: 'Each quick successive hit adds damage (max 5).',
    effect: (l) => `+${l*2}% per stack`,
    mods: () => ({}), // applied in skillfx.ts
  },
  life_steal: {
    id: 'life_steal', name: 'Life Steal', max: 3, desc: 'Heal a share of the damage you deal.',
    effect: (l) => `${l*2}% healed`,
    mods: () => ({}), // applied in skillfx.ts
  },
  quick_charge: {
    id: 'quick_charge', name: 'Quick Charge', max: 3, desc: 'Charge faster.',
    effect: (l) => `+${l*12}% charge speed`,
    mods: () => ({}), // applied in skillfx.ts
  },
  charge_master: {
    id: 'charge_master', name: 'Charge Master', max: 3, desc: 'Charged attacks hit harder.',
    effect: (l) => `+${l*10}% damage`,
    mods: () => ({}), // applied in skillfx.ts
  },
  deadeye_up: {
    id: 'deadeye_up', name: 'Hawk Eye', max: 3, desc: 'Bigger long-range bonus.',
    effect: (l) => `+${l*10}% longshot`,
    mods: () => ({}), // applied in skillfx.ts
  },
  ballistics: {
    id: 'ballistics', name: 'Ballistics', max: 1, desc: 'Arrows fly faster.',
    effect: () => `+40% arrow speed`,
    mods: () => ({}), // applied in skillfx.ts
  },
  reach: {
    id: 'reach', name: 'Long Reach', max: 3, desc: 'Melee attacks reach further.',
    effect: (l) => `+${l*6}% range`,
    mods: () => ({}), // applied in skillfx.ts
  },
  guard_up: {
    id: 'guard_up', name: 'Guard Up', max: 3, desc: 'Blocking lets less damage through.',
    effect: (l) => `-${l*25}% chip damage`,
    mods: () => ({}), // applied in skillfx.ts
  },
  perfect_guard: {
    id: 'perfect_guard', name: 'Perfect Guard', max: 1, desc: 'Longer perfect-block window.',
    effect: () => `+0.12s window`,
    mods: () => ({}), // applied in skillfx.ts
  },
  chain_master: {
    id: 'chain_master', name: 'Chain Master', max: 1, desc: 'Two extra Evasion Chain stacks.',
    effect: () => `+2 max stacks`,
    mods: () => ({}), // applied in skillfx.ts
  },
  snare_master: {
    id: 'snare_master', name: 'Snare Master', max: 1, desc: 'Snares hold longer.',
    effect: () => `+60% snare time`,
    mods: () => ({}), // applied in skillfx.ts
  },
  patient_counter: {
    id: 'patient_counter', name: 'Patient Counter', max: 1, desc: 'Longer counterattack window.',
    effect: () => `+60% window`,
    mods: () => ({}), // applied in skillfx.ts
  },
  evade_distance: {
    id: 'evade_distance', name: 'Evade Distance', max: 3, desc: 'Dodge further.',
    effect: (l) => `+${l*10}% distance`,
    mods: () => ({}), // applied in skillfx.ts
  },
  last_stand: {
    id: 'last_stand', name: 'Last Stand', max: 1, desc: 'Survive one lethal hit per fight.',
    effect: () => `Survive at 1 HP`,
    mods: () => ({}), // applied in skillfx.ts
  },
};
export const SKILL_ORDER: SkillId[] = [
  'attack_up', 'element_up', 'poison_up', 'paralysis_up', 'stagger_up', 'toxin_dmg',
  'evade_extender', 'health_boost', 'defense_up', 'counter_boost',
  'critical_eye', 'critical_boost', 'opportunist', 'peak_performance', 'resentment', 'executioner', 'adrenaline', 'combo_rush', 'life_steal', 'quick_charge', 'charge_master', 'deadeye_up', 'ballistics', 'reach', 'guard_up', 'perfect_guard', 'chain_master', 'snare_master', 'patient_counter', 'evade_distance', 'last_stand',
];

// ---------------------------------------------------------------- rarity + materials

export type Rarity = 'common' | 'uncommon' | 'rare' | 'epic' | 'legendary';

export const RARITIES: { id: Rarity; name: string; color: string; weight: number; amount: [number, number] }[] = [
  { id: 'common', name: 'Common', color: '#b8bcc6', weight: 50, amount: [1, 3] },
  { id: 'uncommon', name: 'Uncommon', color: '#6be04a', weight: 28, amount: [1, 2] },
  { id: 'rare', name: 'Rare', color: '#4cb4ff', weight: 14, amount: [1, 1] },
  { id: 'epic', name: 'Epic', color: '#b86bff', weight: 6, amount: [1, 1] },
  { id: 'legendary', name: 'Legendary', color: '#ffb02e', weight: 2, amount: [1, 1] },
];
export const RARITY_ORDER: Rarity[] = RARITIES.map((r) => r.id);
export function rarityDef(r: Rarity) {
  return RARITIES.find((x) => x.id === r)!;
}

/** 'shared' materials can drop from every monster. */
export type MaterialSource =
  | 'fangmaw' | 'stonehide' | 'venomtail' | 'sawclaw' | 'cinderdrake' | 'stormdrake' | 'shared';

export interface PartDef {
  id: string;
  name: string;
  desc: string;
  rarity: Rarity;
  source: MaterialSource;
  color: string; // = rarity color
}

const RAW: [string, string, string, Rarity, MaterialSource][] = [
  // Fangmaw (dire wolf)
  ['wolf_pelt', 'Wolf Pelt', 'Thick, coarse fur.', 'common', 'fangmaw'],
  ['sharp_fang', 'Sharp Fang', 'Still wet.', 'uncommon', 'fangmaw'],
  ['alpha_claw', 'Alpha Claw', 'Curved like a sickle.', 'rare', 'fangmaw'],
  ['packlord_mane', 'Packlord Mane', 'Bristles with static.', 'epic', 'fangmaw'],
  ['moonfang_crystal', 'Moonfang Crystal', 'A fang that glows under moonlight.', 'legendary', 'fangmaw'],
  // Stonehide (granite bear)
  ['rubble_chunk', 'Rubble Chunk', 'Crumbling stone shaken out of its plates.', 'common', 'stonehide'],
  ['granite_plate', 'Granite Plate', 'A slab grown from its own hide.', 'uncommon', 'stonehide'],
  ['core_shard', 'Core Shard', 'Hums with stored energy.', 'rare', 'stonehide'],
  ['magma_heart', 'Magma Heart', 'Warm to the touch, forever.', 'epic', 'stonehide'],
  ['ancient_runestone', 'Ancient Runestone', 'Carved by something older than the arena.', 'legendary', 'stonehide'],
  // Venomtail Scorpion
  ['chitin_scrap', 'Chitin Scrap', 'Glossy, brittle shell.', 'common', 'venomtail'],
  ['venom_sac', 'Venom Sac', 'Do not puncture.', 'uncommon', 'venomtail'],
  ['stinger_tip', 'Stinger Tip', 'Hollow and needle-sharp.', 'rare', 'venomtail'],
  ['obsidian_carapace', 'Obsidian Carapace', 'Black glass-like armor.', 'epic', 'venomtail'],
  ['deathstalker_stinger', 'Deathstalker Stinger', 'One drop is enough.', 'legendary', 'venomtail'],
  // Sawclaw (razor mantis)
  ['serrated_chitin', 'Serrated Chitin', 'Saw-edged shell plates.', 'common', 'sawclaw'],
  ['razor_limb', 'Razor Limb', 'A scythe that never dulls.', 'uncommon', 'sawclaw'],
  ['wing_case', 'Wing Case', 'Bends light into green fire.', 'rare', 'sawclaw'],
  ['storm_antenna', 'Storm Antenna', 'Hums before the thunder does.', 'epic', 'sawclaw'],
  ['tempest_scythe', 'Tempest Scythe', 'One clean cut, edge to edge.', 'legendary', 'sawclaw'],
  // Cinderdrake (ember drake)
  ['ash_scale', 'Ash Scale', 'Grey flake of ember-hide.', 'common', 'cinderdrake'],
  ['ember_fang', 'Ember Fang', 'Still warm hours later.', 'uncommon', 'cinderdrake'],
  ['flame_gland', 'Flame Gland', 'Where the fire is kept.', 'rare', 'cinderdrake'],
  ['molten_crown', 'Molten Crown', 'A head crest run to slag.', 'epic', 'cinderdrake'],
  ['eternal_ember', 'Eternal Ember', 'It has never gone out.', 'legendary', 'cinderdrake'],
  // Stormdrake (thunder drake)
  ['storm_scale', 'Storm Scale', 'Holds a charge for days.', 'common', 'stormdrake'],
  ['arc_fang', 'Arc Fang', 'Teeth like spark gaps.', 'uncommon', 'stormdrake'],
  ['fulgur_spine', 'Fulgur Spine', 'Lightning turned to glass.', 'rare', 'stormdrake'],
  ['thunder_gland', 'Thunder Gland', 'Still crackling.', 'epic', 'stormdrake'],
  ['tempest_crown', 'Tempest Crown', 'The storm, tamed and crowned.', 'legendary', 'stormdrake'],
  // Shared (any monster)
  ['iron_scrap', 'Iron Scrap', 'Salvage from the arena floor.', 'common', 'shared'],
  ['beast_sinew', 'Beast Sinew', 'Strong, elastic cord.', 'uncommon', 'shared'],
  ['arcane_dust', 'Arcane Dust', 'Glitters faintly.', 'rare', 'shared'],
  ['wyrm_scale', 'Wyrm Scale', 'From something far bigger than any of them.', 'epic', 'shared'],
  ['elder_essence', 'Elder Essence', 'Concentrated age.', 'legendary', 'shared'],
];

export type PartId = string;
export const PARTS: Record<PartId, PartDef> = {};
export const PART_ORDER: PartId[] = [];
for (const [id, name, desc, rarity, source] of RAW) {
  PARTS[id] = { id, name, desc, rarity, source, color: rarityDef(rarity).color };
  PART_ORDER.push(id);
}

/** Materials a monster can drop at a rarity: its own (weight 3 each) + shared (weight 1 each). */
export function dropPool(monsterId: string, rarity: Rarity): { part: PartId; weight: number }[] {
  const out: { part: PartId; weight: number }[] = [];
  for (const id of PART_ORDER) {
    const p = PARTS[id];
    if (p.rarity !== rarity) continue;
    if (p.source === monsterId) out.push({ part: id, weight: 3 });
    else if (p.source === 'shared') out.push({ part: id, weight: 1 });
  }
  return out;
}

// ---------------------------------------------------------------- families

/**
 * The three monster families. A FAMILY is one rig (bone structure), one animation set and one combat
 * rhythm; a SPECIES is stats, weaknesses, drops, colors and a shape overlay on those same bones.
 * Exactly two species per family — see tests/bestiary.test.ts.
 */
export type MonsterFamily = 'beast' | 'insect' | 'drake';

export interface FamilyDef {
  id: MonsterFamily;
  name: string;
  tagline: string;
  desc: string;
  /** Shared skeleton: the same bones every species of the family moves. */
  bones: string[];
  /** Shared animation clips: driven by the enemy state machine, same for both species. */
  anims: string[];
  icon: string;
}

export const FAMILIES: Record<MonsterFamily, FamilyDef> = {
  beast: {
    id: 'beast', name: 'Beasts', tagline: 'Committed lunges, readable tells',
    desc: 'Low quadrupeds that gallop and circle. Every attack is a committed dash at where you stood when the red glow fired — dodge sideways, punish the recovery.',
    bones: ['spine (chest + rear)', 'four two-jointed legs', 'neck', 'head + jaw', 'tail'],
    anims: ['gallop', 'circle-strafe', 'lunge bite', 'pouncing leap', 'claw rend', 'rear-up slam', 'charge rush', 'collapse'],
    icon: 'family-beast',
  },
  insect: {
    id: 'insect', name: 'Insects', tagline: 'Chitin reach, alien rhythms',
    desc: 'Wide segmented arthropods on splayed legs. They keep a longer preferred range than beasts, strike with jointed forelimbs or a curling tail, and reposition constantly.',
    bones: ['segmented body (head + thorax + abdomen)', 'eight two-jointed legs', 'fore-limb pair', 'rear tail chain', 'mandible jaw'],
    anims: ['skitter', 'circle-strafe', 'fore-limb strike', 'leaping pounce', 'tail lunge', 'burrow ambush', 'whirling spin', 'sag'],
    icon: 'family-insect',
  },
  drake: {
    id: 'drake', name: 'Drakes', tagline: 'Winged duelists, elemental spit',
    desc: 'Bipedal wyverns on digitigrade legs, all neck, tail and wing. They rear up to spit a glob at where you were, sweep with the tail, and leap to close distance.',
    bones: ['pelvis', 'two digitigrade legs', 'spine + chest', 'three-part neck', 'horned head + jaw', 'wing pair (arm + fingers + membrane)', 'tail chain'],
    anims: ['stalk', 'circle-strafe', 'leaping bite', 'tail sweep', 'rearing spit', 'wing flare', 'sag', 'collapse'],
    icon: 'family-drake',
  },
};
export const FAMILY_ORDER: MonsterFamily[] = ['beast', 'insect', 'drake'];

// ---------------------------------------------------------------- enemies

export interface AiProfile {
  moveSpeed: number; // m/s when repositioning
  strafeSpeed: number;
  preferredMin: number; // keeps this distance band while waiting for an opening
  preferredMax: number;
  observeMin: number; // pause after an attack (s)
  observeMax: number;
  pause: number; // minimum gap between attacks (s)
  strafeBias: number; // 0..1 how much it circles the player
  /** backs away when the player is closer than this (0 = never) */
  retreatRange: number;
}

export interface EnemyDef {
  id: string;
  name: string;
  title: string;
  desc: string;
  /** One of the three families: which rig (bone structure + animation set) this species moves. */
  family: MonsterFamily;
  color: number; // main body tint
  glow: number; // telegraph / crack glow tint
  radius: number; // body radius (hit + collision)
  maxHp: number;
  speedMult: number;
  damageMult: number;
  windupMult: number;
  rangeMult: number;
  /** Buildup needed to trigger each ailment. */
  thresholds: Ailments;
  /** Elemental damage multiplier (>1 weak, <1 resistant). */
  elemMult: Record<ElementType, number>;
  /** Attack ids from CONFIG.attacks with selection weights. */
  attacks: { id: string; weight: number }[];
  ai: AiProfile;
  /** Number of rarity rolls on kill. */
  rolls: number;
  /**
   * Collision body: circles in the monster's local frame (x right, z forward, metres). The visible model is not a
   * circle (a wolf's head sticks out, a drake's tail sweeps wide), so melee reach, the player's dash-in and push-out
   * all use the nearest SURFACE of these circles instead of one radius around the center.
   */
  body: { x: number; z: number; r: number }[];
  /** Walk cycle: metres travelled per full gait cycle, and the speed (m/s) at which the legs reach full swing. */
  gait: { stride: number; fullSpeed: number };
}

export const ENEMIES: EnemyDef[] = [
  // ================= BEASTS — quadruped rig: gallop, circle, lunge
  {
    id: 'fangmaw', name: 'Fangmaw', title: 'Dire Wolf', family: 'beast',
    desc: 'Fast pack hunter. Circles you, then pounces or shreds with two-hit claw combos. Fragile.',
    color: 0x4a423b, glow: 0xff3a18, radius: 0.8,
    maxHp: 1000, speedMult: 1, damageMult: 1, windupMult: 1, rangeMult: 1,
    thresholds: { poison: 70, paralysis: 110, stagger: 65 },
    elemMult: { fire: 1.5, water: 1, thunder: 0.7 },
    attacks: [{ id: 'snap', weight: 1 }, { id: 'pounce', weight: 1.4 }, { id: 'rend', weight: 1.1 }],
    ai: { moveSpeed: 4.8, strafeSpeed: 4.4, preferredMin: 3.2, preferredMax: 5.6, observeMin: 0.25, observeMax: 0.7, pause: 0.55, strafeBias: 0.95, retreatRange: 0 },
    rolls: 3,
    body: [{ x: 0, z: 1.15, r: 0.4 }, { x: 0, z: 0.45, r: 0.55 }, { x: 0, z: -0.3, r: 0.5 }],
    gait: { stride: 1.9, fullSpeed: 3.2 },
  },
  {
    id: 'stonehide', name: 'Stonehide', title: 'Granite Bear', family: 'beast',
    desc: 'A bear grown plates of granite. Slow and enormous: mauls, rears up to slam, and charges like a rockslide. Break its posture or drown it.',
    color: 0x5d554c, glow: 0xff6a20, radius: 1.05,
    maxHp: 2400, speedMult: 1, damageMult: 1, windupMult: 1, rangeMult: 1,
    thresholds: { poison: 150, paralysis: 160, stagger: 230 },
    elemMult: { fire: 0.6, water: 1.5, thunder: 1 },
    attacks: [{ id: 'maul', weight: 1.2 }, { id: 'slam', weight: 1 }, { id: 'charge', weight: 1.3 }],
    ai: { moveSpeed: 2.2, strafeSpeed: 0.9, preferredMin: 2.6, preferredMax: 5.5, observeMin: 0.5, observeMax: 1.1, pause: 1.0, strafeBias: 0.25, retreatRange: 0 },
    rolls: 4,
    body: [{ x: 0, z: 1.35, r: 0.6 }, { x: 0, z: 0.45, r: 0.75 }, { x: 0, z: -0.35, r: 0.72 }, { x: 0, z: -0.95, r: 0.5 }],
    gait: { stride: 3.0, fullSpeed: 1.4 },
  },
  // ================= INSECTS — arthropod rig: skitter, fore-limb strikes, tail
  {
    id: 'venomtail', name: 'Venomtail', title: 'Giant Scorpion', family: 'insect',
    desc: 'Keeps its distance and strikes with a long tail lunge. Burrows, then erupts where you were standing.',
    color: 0x2c3a2a, glow: 0xb6ff3a, radius: 0.85,
    maxHp: 1500, speedMult: 1, damageMult: 1, windupMult: 1, rangeMult: 1,
    thresholds: { poison: 220, paralysis: 85, stagger: 110 },
    elemMult: { fire: 1, water: 0.7, thunder: 1.5 },
    attacks: [{ id: 'pinch', weight: 1 }, { id: 'stinger', weight: 1.5 }, { id: 'burrow', weight: 1.1 }],
    ai: { moveSpeed: 3.2, strafeSpeed: 2.8, preferredMin: 4.0, preferredMax: 6.8, observeMin: 0.4, observeMax: 0.9, pause: 0.8, strafeBias: 0.7, retreatRange: 2.4 },
    rolls: 3,
    body: [{ x: 0, z: 0, r: 0.85 }, { x: 0, z: 1.3, r: 0.6 }, { x: -0.7, z: 2.1, r: 0.45 }, { x: 0.7, z: 2.1, r: 0.45 }, { x: 0, z: -1.1, r: 0.65 }],
    gait: { stride: 1.6, fullSpeed: 2.2 },
  },
  {
    id: 'sawclaw', name: 'Sawclaw', title: 'Razor Mantis', family: 'insect',
    desc: 'Bladed forelimbs and glassy wing cases. The fastest thing in the arena: it leaps, shears twice, and whirls its scythes if you hug its legs.',
    color: 0x52803d, glow: 0xd83a3a, radius: 0.7,
    maxHp: 1200, speedMult: 1, damageMult: 1, windupMult: 1, rangeMult: 1,
    thresholds: { poison: 130, paralysis: 80, stagger: 150 },
    elemMult: { fire: 1, water: 0.65, thunder: 1.55 },
    attacks: [{ id: 'shear', weight: 1.2 }, { id: 'pounce', weight: 1 }, { id: 'whirl', weight: 0.9 }],
    ai: { moveSpeed: 5.0, strafeSpeed: 4.5, preferredMin: 3.0, preferredMax: 5.8, observeMin: 0.2, observeMax: 0.6, pause: 0.5, strafeBias: 0.85, retreatRange: 0 },
    rolls: 3,
    body: [{ x: 0, z: 2.0, r: 0.55 }, { x: 0, z: 0.3, r: 0.88 }, { x: 0, z: -1.45, r: 0.45 }],
    gait: { stride: 1.5, fullSpeed: 3.4 },
  },
  // ================= DRAKES — bipedal wyvern rig: stalk, sweep, rearing spit
  {
    id: 'cinderdrake', name: 'Cinderdrake', title: 'Ember Drake', family: 'drake',
    desc: 'Young wyvern with a furnace for a chest. Swoops in, sweeps with its tail, and spits burning globs where you were standing.',
    color: 0x8a3a24, glow: 0xff7a3c, radius: 0.95,
    maxHp: 1900, speedMult: 1, damageMult: 1, windupMult: 1, rangeMult: 1,
    thresholds: { poison: 60, paralysis: 130, stagger: 200 },
    elemMult: { fire: 0.55, water: 1.6, thunder: 1 },
    attacks: [{ id: 'pounce', weight: 1.1 }, { id: 'sweep', weight: 1 }, { id: 'ember_spit', weight: 1.2 }],
    ai: { moveSpeed: 3.4, strafeSpeed: 3.0, preferredMin: 3.4, preferredMax: 6.2, observeMin: 0.4, observeMax: 0.9, pause: 0.8, strafeBias: 0.75, retreatRange: 0 },
    rolls: 3,
    body: [{ x: 0, z: 0.35, r: 0.7 }, { x: 0, z: -0.55, r: 0.62 }, { x: 0, z: -1.45, r: 0.42 }, { x: 0, z: -2.55, r: 0.35 }],
    gait: { stride: 2.4, fullSpeed: 2.0 },
  },
  {
    id: 'stormdrake', name: 'Stormdrake', title: 'Thunder Drake', family: 'drake',
    desc: 'Wiry wyvern, all sparks and spines. Faster and flimsier than its ember cousin; its arc bolts land where you were a blink ago.',
    color: 0x32405c, glow: 0xffe14a, radius: 0.9,
    maxHp: 1700, speedMult: 1, damageMult: 1, windupMult: 1, rangeMult: 1,
    thresholds: { poison: 150, paralysis: 120, stagger: 90 },
    elemMult: { fire: 1.55, water: 1, thunder: 0.65 },
    attacks: [{ id: 'pounce', weight: 1.2 }, { id: 'sweep', weight: 1 }, { id: 'spark_spit', weight: 1.2 }],
    ai: { moveSpeed: 4.4, strafeSpeed: 3.8, preferredMin: 3.4, preferredMax: 6.4, observeMin: 0.3, observeMax: 0.8, pause: 0.65, strafeBias: 0.85, retreatRange: 0 },
    rolls: 3,
    body: [{ x: 0, z: 0.35, r: 0.64 }, { x: 0, z: -0.55, r: 0.56 }, { x: 0, z: -1.45, r: 0.38 }, { x: 0, z: -2.55, r: 0.32 }],
    gait: { stride: 2.2, fullSpeed: 2.4 },
  },
];

export function enemyById(id: string): EnemyDef {
  return ENEMIES.find((e) => e.id === id) ?? ENEMIES[0];
}

// ---------------------------------------------------------------- weapon classes

export type WeaponType = 'sword' | 'dagger' | 'greatsword' | 'spear' | 'whip' | 'bow';

export interface WeaponStep {
  windup: number;
  active: number;
  recovery: number;
  dmgMult: number; // multiplies weapon raw + element damage
  statusMult: number; // multiplies status buildup
  range: number;
  lunge: number; // forward step during the active frames (m)
}

export interface ChargeLevel {
  time: number; // seconds held
  dmgMult: number;
  statusMult: number;
  rangeBonus: number;
  label: string;
}

/** Weapon-specific combat mechanic (state lives in Player, HUD widget in Hud). */
export type WeaponMechanic =
  /** Sword & Shield "Riposte": hold to guard; a block right after raising the shield is a PERFECT BLOCK that
   *  deflects the hit and opens a Riposte window empowering the next slash. */
  | { kind: 'riposte'; name: string; holdToGuard: number; perfect: number; chip: number; riposteWindow: number; riposteMult: number; staggerGain: number; desc: string }
  /** Daggers "Evasion Chain": dodging mid-chain keeps it alive and powers up the following hits. */
  | { kind: 'chain'; name: string; maxStacks: number; perStack: number; grace: number; desc: string }
  /** Great sword "Tempering": release right after reaching max charge for a bonus. */
  | { kind: 'temper'; name: string; window: number; bonus: number; desc: string }
  /** Spear "Counter-Thrust": during the counter window the next thrust leaps in and doubles the counter damage. */
  | { kind: 'skewer'; name: string; mult: number; lungeBonus: number; rangeBonus: number; desc: string }
  /** Chain whip "Snare": every third consecutive lash that lands trips the monster (stagger buildup + tangled feet). */
  | { kind: 'snare'; name: string; every: number; buildup: number; root: number; desc: string }
  /** Longbow "Deadeye": drawn shots that strike from far away are Longshots (+damage and buildup). */
  | { kind: 'deadeye'; name: string; minDist: number; bonus: number; closeDist: number; closePenalty: number; desc: string };

export interface WeaponClass {
  id: WeaponType;
  name: string;
  desc: string;
  steps: WeaponStep[]; // 1 = single attack, >1 = combo chain
  comboWindow: number; // seconds after recovery in which the next step continues the combo
  charge?: { holdToCharge: number; levels: ChargeLevel[]; release: WeaponStep };
  mechanic: WeaponMechanic;
  /** RANGED classes (bow) never dash in: the shot flies from where you stand. */
  ranged?: boolean;
  /**
   * When a dodge may cancel this weapon's attack: `windup` = also during the wind-up,
   * `recovery` = fraction of the recovery that must pass first (0 = right away, 1 = never). Never during `active`.
   */
  dodgeCancel: { windup: boolean; recovery: number };
}

/** Classes that hold the attack button for something (charge, guard or draw). */
export function holdsButton(W: WeaponClass): number | null {
  if (W.charge) return W.charge.holdToCharge;
  if (W.mechanic.kind === 'riposte') return W.mechanic.holdToGuard;
  return null;
}

/**
 * BALANCE: every class is tuned so its main rotation deals the same damage per second (in units of weapon damage):
 * the sword slash loop, the full dagger chain, the charged great sword swing, the spear thrust loop, the whip crack
 * loop and the drawn longbow shot. See rotationDps() and the balance tests.
 * Status buildup uses the same multipliers as damage, so ailment buildup per second is equal too.
 */
export const TARGET_DPS_MULT = 2.3;

export const WEAPON_CLASSES: Record<WeaponType, WeaponClass> = {
  sword: {
    id: 'sword', name: 'Sword & Shield', desc: 'Balanced duelist with a buckler. Tap to slash, hold to raise the shield.',
    steps: [{ windup: 0.08, active: 0.11, recovery: 0.31, dmgMult: 1.15, statusMult: 1.15, range: 2.45, lunge: 0.55 }],
    comboWindow: 0,
    mechanic: {
      kind: 'riposte', name: 'Riposte', holdToGuard: 0.12, perfect: 0.3, chip: 0.25, riposteWindow: 2, riposteMult: 1.5, staggerGain: 8,
      desc: 'Hold to guard: incoming hits are blocked for 25% chip damage. Raise the shield right as a blow lands (within 0.3s) for a PERFECT BLOCK — no damage, the monster stumbles, and your next slash is a Riposte: +50% damage and buildup. Dodging drops the guard.',
    },
    dodgeCancel: { windup: false, recovery: 0.4 },
  },
  dagger: {
    id: 'dagger', name: 'Daggers', desc: 'Lightning 4-hit chain. Dodge between hits without losing it.',
    steps: [
      { windup: 0.03, active: 0.06, recovery: 0.11, dmgMult: 0.5, statusMult: 0.5, range: 1.9, lunge: 0.3 },
      { windup: 0.03, active: 0.06, recovery: 0.11, dmgMult: 0.5, statusMult: 0.5, range: 1.9, lunge: 0.3 },
      { windup: 0.03, active: 0.06, recovery: 0.13, dmgMult: 0.55, statusMult: 0.55, range: 1.95, lunge: 0.35 },
      { windup: 0.05, active: 0.08, recovery: 0.26, dmgMult: 0.77, statusMult: 0.77, range: 2.1, lunge: 0.5 },
    ],
    comboWindow: 0.45,
    mechanic: {
      kind: 'chain', name: 'Evasion Chain', maxStacks: 3, perStack: 0.15, grace: 0.3,
      desc: 'Dodging mid-chain never resets it. Every dodge adds a stack: +15% damage and buildup on each following hit (max 3), until the chain ends. A dodge can cancel any dagger move except the strike itself.',
    },
    dodgeCancel: { windup: true, recovery: 0 },
  },
  greatsword: {
    id: 'greatsword', name: 'Great Sword', desc: 'Slow and heavy. Tap to swing, hold to charge. Release the moment you hit max charge.',
    steps: [{ windup: 0.42, active: 0.14, recovery: 0.62, dmgMult: 2.7, statusMult: 2.7, range: 3.0, lunge: 0.8 }],
    comboWindow: 0,
    charge: {
      holdToCharge: 0.22,
      levels: [
        { time: 0.55, dmgMult: 3.45, statusMult: 3.45, rangeBonus: 0.3, label: 'CHARGED' },
        { time: 1.15, dmgMult: 4.85, statusMult: 4.85, rangeBonus: 0.6, label: 'MAX CHARGE' },
      ],
      release: { windup: 0.1, active: 0.16, recovery: 0.7, dmgMult: 2.2, statusMult: 2.2, range: 3.0, lunge: 1.0 },
    },
    mechanic: {
      kind: 'temper', name: 'Tempering', window: 0.3, bonus: 1.25,
      desc: 'Charge for two levels. Release within 0.3s of reaching MAX CHARGE for a Tempered strike: +25% damage and buildup. Hold longer and the heat is wasted. Only a late dodge (after 60% of the recovery) cancels a swing.',
    },
    dodgeCancel: { windup: false, recovery: 0.6 },
  },
  spear: {
    id: 'spear', name: 'Spear', desc: 'Long polearm. Pokes from outside claw range. Perfect dodges set up the Counter-Thrust.',
    steps: [{ windup: 0.1, active: 0.1, recovery: 0.28, dmgMult: 1.1, statusMult: 1.1, range: 3.2, lunge: 0.55 }],
    comboWindow: 0,
    mechanic: {
      kind: 'skewer', name: 'Counter-Thrust', mult: 2, lungeBonus: 1.7, rangeBonus: 0.5,
      desc: 'After a perfect dodge, your next thrust becomes a Counter-Thrust: you leap in and skewer the monster for double damage and buildup (instead of the usual counter bonus). Watch the cyan ring, then strike.',
    },
    dodgeCancel: { windup: false, recovery: 0.35 },
  },
  whip: {
    id: 'whip', name: 'Chain Whip', desc: 'Five-metre lash. Cracks from safe distance; every third hit trips the monster.',
    steps: [{ windup: 0.14, active: 0.12, recovery: 0.34, dmgMult: 1.38, statusMult: 1.38, range: 4.4, lunge: 0 }],
    comboWindow: 0,
    mechanic: {
      kind: 'snare', name: 'Snare', every: 3, buildup: 45, root: 0.9,
      desc: 'Every third lash in a row that lands is a Snaring Lash: heavy stagger buildup and the monster\'s legs tangle — it cannot circle or reposition for 0.9s. Missing or taking a hit resets the count.',
    },
    dodgeCancel: { windup: false, recovery: 0.3 },
  },
  bow: {
    id: 'bow', name: 'Longbow', desc: 'Ranged. Tap for a quick shot, hold to draw. No ammo — the cost is standing still.',
    steps: [{ windup: 0.09, active: 0.06, recovery: 0.25, dmgMult: 0.92, statusMult: 0.92, range: 30, lunge: 0 }],
    comboWindow: 0,
    ranged: true,
    charge: {
      holdToCharge: 0.18,
      levels: [
        { time: 0.55, dmgMult: 2.55, statusMult: 2.55, rangeBonus: 0, label: 'DRAWN' },
        { time: 1.15, dmgMult: 4.2, statusMult: 4.2, rangeBonus: 0, label: 'FULL DRAW' },
      ],
      release: { windup: 0.08, active: 0.06, recovery: 0.4, dmgMult: 2.55, statusMult: 2.55, range: 30, lunge: 0 },
    },
    mechanic: {
      kind: 'deadeye', name: 'Deadeye', minDist: 7, bonus: 0.2, closeDist: 2.2, closePenalty: 0.3,
      desc: 'The aim locks on the monster; tilt your phone to adjust it — lead a moving target. Drawn shots that strike from 7m or more are LONGSHOTS: +20% damage and buildup. Arrows that must be shoved home (under 2.2m) lose 30%. No ammo; a draw dissolves if you dodge.',
    },
    dodgeCancel: { windup: false, recovery: 0 },
  },
};

/** Sustained damage per second (in weapon-damage units) of each class's main rotations, all hits landing. */
export function rotationDps(type: WeaponType): { name: string; dps: number; primary: boolean }[] {
  const W = WEAPON_CLASSES[type];
  const cyc = (st: WeaponStep) => st.windup + st.active + st.recovery;
  const loop = (st: WeaponStep, name: string) => [{ name, dps: st.dmgMult / cyc(st), primary: true }];
  if (type === 'dagger') {
    const total = W.steps.reduce((t, st) => t + st.dmgMult, 0);
    const time = W.steps.reduce((t, st) => t + cyc(st), 0);
    return [{ name: 'full chain', dps: total / time, primary: true }];
  }
  if (W.charge) {
    const ch = W.charge;
    const rel = cyc(ch.release);
    const primary = type === 'bow' ? 0 : 1; // bow's bread and butter is the first draw level; the great sword's the second
    return [
      { name: 'tap attack', dps: W.steps[0].dmgMult / cyc(W.steps[0]), primary: false },
      ...ch.levels.map((l, i) => ({ name: l.label.toLowerCase(), dps: l.dmgMult / (l.time + rel), primary: i === primary })),
    ];
  }
  if (type === 'sword') return loop(W.steps[0], 'slash loop');
  if (type === 'spear') return loop(W.steps[0], 'thrust loop');
  return loop(W.steps[0], 'crack loop');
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
  /** WEAPONS ONLY: weapon class (sword / dagger / greatsword). */
  wtype?: WeaponType;
  /** WEAPONS ONLY: plain raw damage (per full-strength hit; the class scales it per swing). */
  damage?: number;
  /** WEAPONS ONLY: elemental damage per hit (scaled by enemy weakness)... */
  element?: { type: ElementType; value: number };
  /** ...OR an ailment buildup value per hit. A weapon never has both. */
  status?: { type: AilmentType; value: number };
  /** ARMOR / TRINKETS ONLY: 1-3 skills (points add up across all gear). */
  skills?: SkillPoints;
  cost: Record<PartId, number>; // empty = starter (free, owned from the start)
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
  uncommon: PartId;
  rare: PartId; // only the chest needs it
  desc: string;
  skills: Record<string, SkillPoints>; // per slot, 1-3 skills each
}

const armorSets: ArmorSet[] = [
  {
    key: 'fangmaw', name: 'Fangmaw', common: 'wolf_pelt', uncommon: 'sharp_fang', rare: 'alpha_claw',
    desc: 'Agile striker: damage, element, dodge and counters.',
    skills: {
      helm: { attack_up: 1, evade_extender: 1 },
      shoulders: { attack_up: 1, element_up: 1 },
      chest: { attack_up: 2, counter_boost: 1, evade_extender: 1 },
      legs: { evade_extender: 1, element_up: 1 },
      boots: { evade_extender: 2 },
      arms: { attack_up: 1, counter_boost: 1 },
    },
  },
  {
    key: 'stonehide', name: 'Stonehide', common: 'rubble_chunk', uncommon: 'granite_plate', rare: 'core_shard',
    desc: 'Bulwark: stagger, health and defense.',
    skills: {
      helm: { stagger_up: 1, health_boost: 1 },
      shoulders: { defense_up: 1, health_boost: 1 },
      chest: { stagger_up: 2, health_boost: 2, defense_up: 1 },
      legs: { stagger_up: 1, defense_up: 1 },
      boots: { health_boost: 1 },
      arms: { stagger_up: 1, counter_boost: 1 },
    },
  },
  {
    key: 'venomtail', name: 'Venomtail', common: 'chitin_scrap', uncommon: 'venom_sac', rare: 'stinger_tip',
    desc: 'Status specialist: poison, paralysis and toxins.',
    skills: {
      helm: { poison_up: 1, paralysis_up: 1 },
      shoulders: { poison_up: 1, toxin_dmg: 1 },
      chest: { poison_up: 2, toxin_dmg: 1, paralysis_up: 1 },
      legs: { paralysis_up: 1, evade_extender: 1 },
      boots: { evade_extender: 1 },
      arms: { toxin_dmg: 1, attack_up: 1 },
    },
  },
  {
    key: 'sawclaw', name: 'Sawclaw', common: 'serrated_chitin', uncommon: 'razor_limb', rare: 'wing_case',
    desc: 'Duelist: counters, paralysis and evasion.',
    skills: {
      helm: { counter_boost: 1, paralysis_up: 1 },
      shoulders: { attack_up: 1, counter_boost: 1 },
      chest: { counter_boost: 2, paralysis_up: 1, evade_extender: 1 },
      legs: { evade_extender: 1, paralysis_up: 1 },
      boots: { evade_extender: 2 },
      arms: { attack_up: 1, evade_extender: 1 },
    },
  },
  {
    key: 'cinderdrake', name: 'Cinderdrake', common: 'ash_scale', uncommon: 'ember_fang', rare: 'flame_gland',
    desc: 'Pyromancer: element and attack, tempered by health.',
    skills: {
      helm: { element_up: 1, attack_up: 1 },
      shoulders: { element_up: 1, health_boost: 1 },
      chest: { element_up: 2, attack_up: 2, health_boost: 1 },
      legs: { element_up: 1, defense_up: 1 },
      boots: { health_boost: 1, defense_up: 1 },
      arms: { attack_up: 1, element_up: 1 },
    },
  },
  {
    key: 'stormdrake', name: 'Stormdrake', common: 'storm_scale', uncommon: 'arc_fang', rare: 'fulgur_spine',
    desc: 'Tempest: evasion and elemental strikes.',
    skills: {
      helm: { evade_extender: 1, element_up: 1 },
      shoulders: { evade_extender: 1, attack_up: 1 },
      chest: { evade_extender: 2, element_up: 2, counter_boost: 1 },
      legs: { element_up: 1, evade_extender: 1 },
      boots: { evade_extender: 1, defense_up: 1 },
      arms: { attack_up: 1, element_up: 1 },
    },
  },
];

const armor: GearDef[] = [];
for (const s of armorSlots) {
  for (const set of armorSets) {
    const cost: Record<PartId, number> = {
      [set.common]: s.slot === 'chest' ? 4 : s.slot === 'boots' ? 2 : Math.round(2 * s.w) + 1,
      [set.uncommon]: s.slot === 'chest' ? 2 : s.slot === 'boots' ? 1 : Math.max(1, Math.round(1.2 * s.w)),
    };
    if (s.slot === 'chest') cost[set.rare] = 1;
    armor.push({
      id: `${set.key}_${s.slot}`,
      slot: s.slot,
      name: `${set.name} ${s.label}`,
      desc: set.desc,
      skills: set.skills[s.slot],
      cost,
    });
  }
}

const W = (
  id: string, name: string, desc: string, wtype: WeaponType, damage: number,
  fx: { element?: GearDef['element']; status?: GearDef['status'] }, cost: Record<PartId, number>
): GearDef => ({ id, slot: 'weapon', name, desc, wtype, damage, ...fx, cost });

export const SKILL_POOLS: Record<MaterialSource, SkillId[]> = {
  fangmaw: ['critical_eye', 'adrenaline', 'combo_rush', 'evade_extender', 'counter_boost', 'chain_master', 'attack_up', 'life_steal', 'critical_boost', 'evade_distance'],
  stonehide: ['defense_up', 'health_boost', 'guard_up', 'perfect_guard', 'charge_master', 'quick_charge', 'stagger_up', 'opportunist', 'last_stand', 'resentment'],
  venomtail: ['poison_up', 'toxin_dmg', 'life_steal', 'critical_eye', 'reach', 'snare_master', 'paralysis_up', 'combo_rush', 'opportunist', 'evade_extender'],
  sawclaw: ['critical_boost', 'critical_eye', 'reach', 'patient_counter', 'counter_boost', 'adrenaline', 'paralysis_up', 'chain_master', 'executioner', 'snare_master'],
  cinderdrake: ['element_up', 'charge_master', 'resentment', 'quick_charge', 'attack_up', 'executioner', 'health_boost', 'last_stand', 'peak_performance', 'defense_up'],
  stormdrake: ['deadeye_up', 'ballistics', 'peak_performance', 'element_up', 'quick_charge', 'evade_distance', 'evade_extender', 'critical_eye', 'reach', 'patient_counter'],
  shared: ['attack_up', 'health_boost', 'defense_up', 'evade_extender', 'counter_boost', 'critical_eye', 'peak_performance', 'guard_up', 'evade_distance', 'executioner'],
};

const RAW_GEAR: GearDef[] = [
  // ======== NO GEAR RARITY (see tests/balance.test.ts): plain / element weapons 10 dmg (+14 element); status weapons
  // 9 dmg + poison 30 / paralysis 28 / stagger 40. Armor and trinkets: 2 skill points. Every piece costs the same.
  // ======== SWORDS & SHIELDS (balanced duelist; hold to guard, parry into Riposte)
  W('iron_blade', 'Iron Blade', 'Standard issue blade and buckler.', 'sword', 100, {}, {}),
  W('venom_fang', 'Venom Fang', 'Bathed in scorpion venom.', 'sword', 90, { status: { type: 'poison', value: 30 } }, { venom_sac: 3, chitin_scrap: 2, stinger_tip: 1 }),
  W('storm_sabre', 'Storm Sabre', 'A core shard crackles inside the hilt.', 'sword', 90, { status: { type: 'paralysis', value: 28 } }, { core_shard: 1, granite_plate: 2, arcane_dust: 1 }),
  W('flame_blade', 'Flame Blade', 'Quenched in wolf blood, burns anyway.', 'sword', 100, { element: { type: 'fire', value: 140 } }, { sharp_fang: 2, wolf_pelt: 2, alpha_claw: 1 }),
  W('tide_saber', 'Tide Saber', 'Cold and fluid.', 'sword', 100, { element: { type: 'water', value: 140 } }, { arcane_dust: 2, beast_sinew: 2, iron_scrap: 2 }),
  W('thunder_edge', 'Thunder Edge', 'Crackles on contact.', 'sword', 100, { element: { type: 'thunder', value: 140 } }, { core_shard: 2, granite_plate: 2, beast_sinew: 1 }),
  W('deathstalker_blade', 'Deathstalker Blade', 'A deathstalker sting for an edge.', 'sword', 90, { status: { type: 'poison', value: 30 } }, { deathstalker_stinger: 1, obsidian_carapace: 2, venom_sac: 4 }),
  W('tempest_blade', 'Tempest Blade', 'A Stormdrake fang set in brass.', 'sword', 100, { element: { type: 'thunder', value: 140 } }, { fulgur_spine: 1, arc_fang: 2, storm_scale: 3 }),

  // ======== DAGGERS (fast 4-hit combo, short reach)
  W('hunter_daggers', "Hunter's Daggers", 'Light twin blades. Fast and plain.', 'dagger', 100, {}, { wolf_pelt: 3, iron_scrap: 2 }),
  W('viper_fangs', 'Viper Fangs', 'Every cut leaves venom behind.', 'dagger', 90, { status: { type: 'poison', value: 30 } }, { venom_sac: 2, sharp_fang: 2, stinger_tip: 1 }),
  W('ember_claws', 'Ember Claws', 'Glowing alpha claws, lashed to the grip.', 'dagger', 100, { element: { type: 'fire', value: 140 } }, { alpha_claw: 2, sharp_fang: 3, wolf_pelt: 2 }),
  W('moonfang_daggers', 'Moonfang Daggers', 'Lightning dances along the edge.', 'dagger', 100, { element: { type: 'thunder', value: 140 } }, { moonfang_crystal: 1, packlord_mane: 2, alpha_claw: 3 }),
  W('sawclaw_fangs', 'Sawclaw Fangs', 'Mantis scythes ground to twin daggers.', 'dagger', 90, { status: { type: 'paralysis', value: 28 } }, { razor_limb: 2, serrated_chitin: 3, wing_case: 1 }),

  // ======== GREAT SWORDS (slow, tap = swing, hold = charge)
  W('ironbound_greatsword', 'Ironbound Greatsword', 'Slab of iron on a long grip.', 'greatsword', 100, {}, { rubble_chunk: 4, iron_scrap: 3, granite_plate: 1 }),
  W('granite_crusher', 'Granite Crusher', 'Crushing weight. Breaks posture.', 'greatsword', 90, { status: { type: 'stagger', value: 40 } }, { granite_plate: 4, core_shard: 2, rubble_chunk: 4 }),
  W('cinderbreaker', 'Cinderbreaker', 'Forged around a drake crest.', 'greatsword', 100, { element: { type: 'fire', value: 140 } }, { molten_crown: 1, flame_gland: 2, ash_scale: 4 }),
  W('magma_greatsword', 'Magma Greatsword', 'Still molten at the core.', 'greatsword', 100, { element: { type: 'fire', value: 140 } }, { magma_heart: 1, core_shard: 2, granite_plate: 3 }),
  W('tidebreaker', 'Tidebreaker', 'Heavy as a wave.', 'greatsword', 100, { element: { type: 'water', value: 140 } }, { arcane_dust: 3, wyrm_scale: 1, granite_plate: 3 }),

  // ======== SPEARS (long reach, one precise poke; perfect dodges become Counter-Thrusts)
  W('sentinel_pike', 'Sentinel Pike', 'Honest wall pike. Poke from safety.', 'spear', 100, {}, { iron_scrap: 3, beast_sinew: 2 }),
  W('venom_barb', 'Venom Barb', 'A scorpion stinger lashed to a haft.', 'spear', 90, { status: { type: 'poison', value: 30 } }, { stinger_tip: 2, venom_sac: 3, chitin_scrap: 2 }),
  W('storm_lance', 'Storm Lance', 'A core shard crackles down its shaft.', 'spear', 90, { status: { type: 'paralysis', value: 28 } }, { core_shard: 2, granite_plate: 2, rubble_chunk: 3 }),
  W('ember_pike', 'Ember Pike', 'Its leaf-shaped head never cools.', 'spear', 100, { element: { type: 'fire', value: 140 } }, { sharp_fang: 2, wolf_pelt: 2, alpha_claw: 1 }),
  W('tide_pike', 'Tide Pike', 'Water runs along the fuller.', 'spear', 100, { element: { type: 'water', value: 140 } }, { arcane_dust: 2, beast_sinew: 2, iron_scrap: 2 }),
  W('stormcutter', 'Stormcutter', 'Cuts the air with every thrust.', 'spear', 100, { element: { type: 'thunder', value: 140 } }, { arc_fang: 2, storm_scale: 3, serrated_chitin: 2 }),

  // ======== CHAIN WHIPS (4.4m lash; every third hit snares the monster's legs)
  W('coil_snapper', 'Coil Snapper', 'Plain braided lash with a steel barb.', 'whip', 100, {}, { beast_sinew: 3, iron_scrap: 2 }),
  W('fanglash', 'Fanglash', 'Wolf fangs sewn along the lash.', 'whip', 100, { element: { type: 'fire', value: 140 } }, { sharp_fang: 3, wolf_pelt: 3, alpha_claw: 1 }),
  W('scorpion_cord', 'Scorpion Cord', 'Drips venom from the sac in the grip.', 'whip', 90, { status: { type: 'poison', value: 30 } }, { venom_sac: 3, chitin_scrap: 3, stinger_tip: 1 }),
  W('stonebreaker', 'Stonebreaker', 'A granite fist on a chain. Trips anything.', 'whip', 90, { status: { type: 'stagger', value: 40 } }, { granite_plate: 4, rubble_chunk: 3, core_shard: 2 }),
  W('thunderlash', 'Thunderlash', 'Storm lash. The crack echoes for miles.', 'whip', 100, { element: { type: 'thunder', value: 140 } }, { moonfang_crystal: 1, packlord_mane: 2, alpha_claw: 3 }),
  W('tide_lash', 'Tide Lash', 'Wet, heavy, endless.', 'whip', 100, { element: { type: 'water', value: 140 } }, { wyrm_scale: 1, arcane_dust: 2, beast_sinew: 3 }),

  // ======== LONGBOWS (ranged; tap = quick shot, hold = draw, Deadeye rewards distance)
  W('hunters_bow', "Hunter's Bow", 'Honest yew. Snap shots all day.', 'bow', 100, {}, { wolf_pelt: 3, beast_sinew: 2, iron_scrap: 1 }),
  W('ember_bow', 'Ember Bow', 'Limbs of charred heartwood.', 'bow', 100, { element: { type: 'fire', value: 140 } }, { sharp_fang: 2, wolf_pelt: 2, arcane_dust: 2 }),
  W('storm_bow', 'Storm Bow', 'A core shard powers every shot.', 'bow', 100, { element: { type: 'thunder', value: 140 } }, { magma_heart: 1, core_shard: 3, granite_plate: 3 }),
  W('stingbow', 'Stingbow', 'Paralysis venom on every arrowhead.', 'bow', 90, { status: { type: 'paralysis', value: 28 } }, { venom_sac: 4, chitin_scrap: 3, stinger_tip: 2 }),
  W('mist_bow', 'Mist Bow', 'Arrows leave a fading fog.', 'bow', 100, { element: { type: 'water', value: 140 } }, { wing_case: 2, arcane_dust: 2, beast_sinew: 2 }),

  // ======== ARMOR (skills only)
  ...armor,

  // ======== TRINKETS (skills only)
  { id: 'power_charm', slot: 'trinket', name: 'Power Charm', desc: 'Raw power.', skills: { attack_up: 2 }, cost: { iron_scrap: 3, sharp_fang: 1 } },
  { id: 'elemental_charm', slot: 'trinket', name: 'Elemental Charm', desc: 'Sharpens elemental weapons.', skills: { element_up: 2, attack_up: 1 }, cost: { arcane_dust: 1, alpha_claw: 1 } },
  { id: 'venom_charm', slot: 'trinket', name: 'Venom Charm', desc: 'For poison builds.', skills: { poison_up: 2, toxin_dmg: 1 }, cost: { venom_sac: 2, chitin_scrap: 2 } },
  { id: 'static_charm', slot: 'trinket', name: 'Static Charm', desc: 'For paralysis builds.', skills: { paralysis_up: 2 }, cost: { core_shard: 1, granite_plate: 1 } },
  { id: 'titan_charm', slot: 'trinket', name: 'Titan Charm', desc: 'For stagger builds.', skills: { stagger_up: 2, counter_boost: 1 }, cost: { rubble_chunk: 3, granite_plate: 2 } },
  { id: 'phantom_charm', slot: 'trinket', name: 'Phantom Charm', desc: 'Dodge masters.', skills: { evade_extender: 2, counter_boost: 1 }, cost: { sharp_fang: 2, beast_sinew: 2 } },
  { id: 'vital_charm', slot: 'trinket', name: 'Vital Charm', desc: 'Tough as nails.', skills: { health_boost: 2, defense_up: 1 }, cost: { wolf_pelt: 3, beast_sinew: 1 } },
  { id: 'wyrm_charm', slot: 'trinket', name: 'Wyrm Charm', desc: 'All-rounder.', skills: { attack_up: 2, element_up: 2, defense_up: 1 }, cost: { wyrm_scale: 2, arcane_dust: 2 } },
  { id: 'elder_charm', slot: 'trinket', name: 'Elder Charm', desc: 'Masters of the arena wear this.', skills: { attack_up: 3, counter_boost: 2, evade_extender: 2 }, cost: { elder_essence: 1, packlord_mane: 1, obsidian_carapace: 1 } },
];

/** Same strength: two skill points, kept on the piece's two leading skills. */
function evenSkills(skills: SkillPoints): SkillPoints {
  const [a, b] = Object.keys(skills) as SkillId[];
  return b ? { [a]: 1, [b]: 1 } : { [a]: 2 };
}

/** Same price: 4 common + 2 uncommon from the monster the piece belongs to. */
function sourceOf(cost: Record<PartId, number>): MaterialSource {
  return PARTS[Object.keys(evenCost(cost))[0]].source;
}

function armorSkills(g: GearDef): SkillPoints {
  const i = armorSlots.findIndex((s) => s.slot === g.slot);
  const pool = SKILL_POOLS[sourceOf(g.cost)];
  return { [pool[(i * 2) % 10]]: 1, [pool[(i * 2 + 1) % 10]]: 1 };
}

function evenCost(cost: Record<PartId, number>): Record<PartId, number> {
  if (!Object.keys(cost).length) return cost; // starter
  const count: Partial<Record<MaterialSource, number>> = {};
  for (const [p, n] of Object.entries(cost)) count[PARTS[p].source] = (count[PARTS[p].source] ?? 0) + n;
  const entries = Object.entries(count) as [MaterialSource, number][];
  // most used source wins; ties go to a monster over the shared pool
  const [source] = entries.sort((x, y) => y[1] - x[1] || Number(x[0] === 'shared') - Number(y[0] === 'shared'))[0];
  const of = (r: Rarity) => PART_ORDER.find((id) => PARTS[id].source === source && PARTS[id].rarity === r)!;
  return { [of('common')]: 4, [of('uncommon')]: 2 };
}

export const GEAR: GearDef[] = RAW_GEAR.map((g) => ({
  ...g,
  ...(g.skills ? { skills: g.slot === 'trinket' ? evenSkills(g.skills) : armorSkills(g) } : {}),
  cost: evenCost(g.cost),
}));

export function gearById(id: string): GearDef | undefined {
  return GEAR.find((g) => g.id === id);
}

export function gearForSlot(slot: SlotId): GearDef[] {
  return GEAR.filter((g) => g.slot === slot);
}
