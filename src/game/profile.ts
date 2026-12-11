/**
 * Player profile: monster parts, owned gear, equipped gear, victories.
 * Persisted to localStorage (guarded — private mode / SSR safe).
 */
import { MAX_LEVEL, armorDefenseAt, skillsAt, upgradeCost, weaponStatsAt } from './upgrades';
import { RANK_DROPS, STORY_END, stepOf } from './story';
import { GEAR, NEUTRAL_MODS, PARTS, PART_ORDER, RARITIES, SKILLS, SKILL_ORDER, SLOTS, dropPool, enemyById, gearById, type AilmentType, type ElementType, type GearDef, type PartId, type Rarity, type SkillId, type SkillMods, type SlotId, type WeaponType } from './data';

const KEY = 'arena-combat-profile-v2';
const STARTER_WEAPON = 'iron_blade';

interface SaveData {
  parts: Partial<Record<PartId, number>>;
  owned: string[];
  equipped: Partial<Record<SlotId, string>>;
  wins: Record<string, number>;
  levels?: Record<string, number>;
  progress?: number;
}

export interface Drop { part: PartId; amount: number; rarity: Rarity }

export interface Loadout {
  /** Weapon class. */
  wtype: WeaponType;
  /** Weapon raw damage. */
  damage: number;
  /** Weapon element (mutually exclusive with status). */
  element: { type: ElementType; value: number } | null;
  /** Weapon ailment buildup per hit (mutually exclusive with element). */
  status: { type: AilmentType; value: number } | null;
  /** Raw skill points summed over all gear (can exceed the cap). */
  skillPoints: Record<SkillId, number>;
  /** Skill level actually applied (capped at each skill's max). */
  skillLevels: Record<SkillId, number>;
  /** Aggregated skill effects. */
  mods: SkillMods;
}

export class Profile {
  parts: Partial<Record<PartId, number>> = {};
  owned = new Set<string>([STARTER_WEAPON]);
  equipped: Partial<Record<SlotId, string>> = { weapon: STARTER_WEAPON };
  wins: Record<string, number> = {};
  /** Upgrade level (0-20) per owned piece of gear. */
  levels: Record<string, number> = {};

  constructor() {
    this.load();
  }

  // ---------- persistence
  /** Story hunts cleared. */
  progress = 0;

  private load(): void {
    try {
      const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(KEY) : null;
      if (!raw) return;
      const d = JSON.parse(raw) as SaveData;
      for (const id of Object.keys(d.parts ?? {})) if (id in PARTS) this.parts[id as PartId] = Math.max(0, Math.floor(d.parts[id as PartId] ?? 0));
      for (const id of d.owned ?? []) if (gearById(id)) this.owned.add(id);
      for (const s of SLOTS) {
        const id = d.equipped?.[s.id];
        const g = id ? gearById(id) : undefined;
        if (g && g.slot === s.id && this.owned.has(g.id)) this.equipped[s.id] = g.id;
        else if (!id) delete this.equipped[s.id];
      }
      this.wins = d.wins ?? {};
      this.progress = Math.max(0, Math.min(STORY_END, Math.floor(d.progress ?? 0)));
      for (const [id, lv] of Object.entries(d.levels ?? {})) {
        if (gearById(id) && this.owned.has(id)) this.levels[id] = Math.max(0, Math.min(MAX_LEVEL, Math.floor(Number(lv) || 0)));
      }
    } catch {
      /* ignore corrupt save */
    }
  }

  private save(): void {
    try {
      const d: SaveData = { parts: this.parts, owned: [...this.owned], equipped: this.equipped, wins: this.wins, levels: this.levels, progress: this.progress };
      localStorage.setItem(KEY, JSON.stringify(d));
    } catch {
      /* ignore */
    }
  }

  // ---------- dev cheats
  unlockAll(): void {
    for (const g of GEAR) this.owned.add(g.id);
    this.progress = STORY_END;
    this.save();
  }

  giveAll(n: number): void {
    for (const id of PART_ORDER) this.parts[id] = this.partCount(id) + n;
    this.save();
  }

  reset(): void {
    this.parts = {};
    this.owned = new Set<string>([STARTER_WEAPON]);
    this.equipped = { weapon: STARTER_WEAPON };
    this.wins = {};
    this.levels = {};
    this.progress = 0;
    this.save();
  }

  /** A story win opens the next hunt. Returns true if it did. */
  advance(id: string, rank: number): boolean {
    if (stepOf(id, rank) !== this.progress) return false;
    this.progress++;
    this.save();
    return true;
  }

  /** Dev: every owned piece to the maximum level. */
  maxLevels(): void {
    for (const id of this.owned) this.levels[id] = MAX_LEVEL;
    this.save();
  }

  // ---------- parts
  partCount(id: PartId): number {
    return this.parts[id] ?? 0;
  }

  addParts(drops: Drop[]): void {
    for (const d of drops) this.parts[d.part] = this.partCount(d.part) + d.amount;
    this.save();
  }

  /**
   * Kill reward: for each roll -> roll a RARITY (weighted) -> roll an ITEM from that rarity's pool
   * (monster-specific materials weigh 3, shared materials weigh 1). Duplicate results are merged.
   */
  rollDrops(defId: string, rnd: () => number = Math.random, rank?: number): Drop[] {
    const merged = new Map<PartId, Drop>();
    const def = enemyById(defId);
    for (let i = 0; i < def.rolls; i++) {
      // 1) rarity roll
      const weights = rank ? RANK_DROPS[rank - 1] : RARITIES.map((x) => x.weight);
      const total = weights.reduce((t, w) => t + w, 0);
      let r = rnd() * total;
      let rarity = RARITIES[0];
      for (const [k, x] of RARITIES.entries()) {
        r -= weights[k];
        if (weights[k] > 0 && r <= 0) { rarity = x; break; }
      }
      // 2) item roll inside that rarity
      const pool = dropPool(def.id, rarity.id);
      if (!pool.length) continue;
      const pw = pool.reduce((t, p) => t + p.weight, 0);
      let q = rnd() * pw;
      let pick = pool[pool.length - 1].part;
      for (const p of pool) {
        q -= p.weight;
        if (q <= 0) { pick = p.part; break; }
      }
      const amount = rarity.amount[0] + Math.floor(rnd() * (rarity.amount[1] - rarity.amount[0] + 1));
      const prev = merged.get(pick);
      if (prev) prev.amount += amount;
      else merged.set(pick, { part: pick, amount, rarity: rarity.id });
    }
    return [...merged.values()].sort((a, b) => RARITIES.findIndex((x) => x.id === b.rarity) - RARITIES.findIndex((x) => x.id === a.rarity));
  }

  registerWin(enemyId: string): void {
    this.wins[enemyId] = (this.wins[enemyId] ?? 0) + 1;
    this.save();
  }

  // ---------- forge
  canForge(g: GearDef): boolean {
    if (this.owned.has(g.id)) return false;
    return (Object.keys(g.cost) as PartId[]).every((p) => this.partCount(p) >= (g.cost[p] ?? 0));
  }

  forge(id: string): boolean {
    const g = gearById(id);
    if (!g || !this.canForge(g)) return false;
    for (const p of Object.keys(g.cost) as PartId[]) this.parts[p] = this.partCount(p) - (g.cost[p] ?? 0);
    this.owned.add(g.id);
    this.equipped[g.slot] = g.id; // auto-equip the new piece
    this.save();
    return true;
  }

  // ---------- upgrades
  gearLevel(id: string): number {
    return Math.max(1, this.levels[id] ?? 1);
  }

  /** Materials for the next level (null at max level or when not owned). */
  nextUpgradeCost(g: GearDef): Record<PartId, number> | null {
    if (!this.owned.has(g.id) || this.gearLevel(g.id) >= MAX_LEVEL) return null;
    return upgradeCost(g, this.gearLevel(g.id) + 1);
  }

  canUpgrade(g: GearDef): boolean {
    const c = this.nextUpgradeCost(g);
    return !!c && (Object.keys(c) as PartId[]).every((p) => this.partCount(p) >= (c[p] ?? 0));
  }

  upgrade(id: string): boolean {
    const g = gearById(id);
    if (!g || !this.canUpgrade(g)) return false;
    const c = this.nextUpgradeCost(g)!;
    for (const p of Object.keys(c) as PartId[]) this.parts[p] = this.partCount(p) - (c[p] ?? 0);
    this.levels[id] = this.gearLevel(id) + 1;
    this.save();
    return true;
  }

  // ---------- equipment
  equip(slot: SlotId, id: string | null): void {
    if (id === null) {
      if (slot === 'weapon') return; // always keep a weapon
      delete this.equipped[slot];
    } else {
      const g = gearById(id);
      if (!g || g.slot !== slot || !this.owned.has(id)) return;
      this.equipped[slot] = id;
    }
    this.save();
  }

  ownedFor(slot: SlotId): GearDef[] {
    return GEAR.filter((g) => g.slot === slot && this.owned.has(g.id));
  }

  /** Weapon + skills of everything equipped. */
  loadout(): Loadout {
    let damage = 10;
    let wtype: WeaponType = 'sword';
    let element: Loadout['element'] = null;
    let status: Loadout['status'] = null;
    const skillPoints = {} as Record<SkillId, number>;
    const skillLevels = {} as Record<SkillId, number>;
    for (const id of SKILL_ORDER) skillPoints[id] = 0;

    let armorDef = 0;
    for (const s of SLOTS) {
      const g = this.equipped[s.id] ? gearById(this.equipped[s.id]!) : undefined;
      if (!g) continue;
      if (s.id === 'weapon') {
        const w = weaponStatsAt(g, this.gearLevel(g.id));
        damage = w.damage;
        wtype = g.wtype ?? 'sword';
        element = w.element ? { ...w.element } : null;
        status = w.status ? { ...w.status } : null;
      } else {
        if (s.id !== 'trinket') armorDef += armorDefenseAt(this.gearLevel(g.id));
        const sk = skillsAt(g, this.gearLevel(g.id));
        for (const id of SKILL_ORDER) skillPoints[id] += sk[id] ?? 0;
      }
    }

    const mods: SkillMods = { ...NEUTRAL_MODS };
    for (const id of SKILL_ORDER) {
      const lvl = Math.min(SKILLS[id].max, skillPoints[id]);
      skillLevels[id] = lvl;
      if (lvl <= 0) continue;
      const m = SKILLS[id].mods(lvl);
      for (const k of Object.keys(m) as (keyof SkillMods)[]) mods[k] += m[k] ?? 0;
    }
    mods.defense += armorDef;
    return { wtype, damage, element, status, skillPoints, skillLevels, mods };
  }
}
