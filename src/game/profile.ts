/**
 * Player profile: monster materials, owned gear, equipped gear, victories.
 * Persisted to localStorage (guarded — private mode / SSR safe).
 * Drops use the rarity pipeline in data.ts: kill -> rarity roll -> item roll.
 */
import {
  GEAR, NEUTRAL_MODS, PARTS, SKILLS, SKILL_ORDER, SLOTS, enemyById, gearById, rollKillDrops,
  type AilmentType, type Drop, type ElementType, type GearDef, type MovesetId, type PartId, type SkillId, type SkillMods, type SlotId,
} from './data';

const KEY = 'arena-combat-profile-v2';
const STARTER_WEAPON = 'iron_blade';

interface SaveData {
  parts: Partial<Record<PartId, number>>;
  owned: string[];
  equipped: Partial<Record<SlotId, string>>;
  wins: Record<string, number>;
}

export type { Drop };

export interface Loadout {
  /** Weapon moveset (drives attack timing / combos / charge). */
  moveset: MovesetId;
  /** Weapon raw damage per hit. */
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

  constructor() {
    this.load();
  }

  // ---------- persistence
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
    } catch {
      /* ignore corrupt save */
    }
  }

  private save(): void {
    try {
      const d: SaveData = { parts: this.parts, owned: [...this.owned], equipped: this.equipped, wins: this.wins };
      localStorage.setItem(KEY, JSON.stringify(d));
    } catch {
      /* ignore */
    }
  }

  // ---------- parts
  partCount(id: PartId): number {
    return this.parts[id] ?? 0;
  }

  addParts(drops: Drop[]): void {
    for (const d of drops) this.parts[d.part] = this.partCount(d.part) + d.amount;
    this.save();
  }

  rollDrops(defId: string): Drop[] {
    // KILL -> N rarity rolls -> item rolls from each rarity pool (data.ts)
    return rollKillDrops(enemyById(defId), Math.random);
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
    let moveset: MovesetId = 'sword';
    let damage = 10;
    let element: Loadout['element'] = null;
    let status: Loadout['status'] = null;
    const skillPoints = {} as Record<SkillId, number>;
    const skillLevels = {} as Record<SkillId, number>;
    for (const id of SKILL_ORDER) skillPoints[id] = 0;

    for (const s of SLOTS) {
      const g = this.equipped[s.id] ? gearById(this.equipped[s.id]!) : undefined;
      if (!g) continue;
      if (s.id === 'weapon') {
        moveset = g.moveset ?? 'sword';
        damage = g.damage ?? damage;
        element = g.element ? { ...g.element } : null;
        status = g.status ? { ...g.status } : null;
      } else {
        for (const id of SKILL_ORDER) skillPoints[id] += g.skills?.[id] ?? 0;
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
    mods.defense = Math.min(0.6, mods.defense);
    return { moveset, damage, element, status, skillPoints, skillLevels, mods };
  }
}
