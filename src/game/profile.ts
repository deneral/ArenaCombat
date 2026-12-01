/**
 * Player profile: monster parts, owned gear, equipped gear, victories.
 * Persisted to localStorage (guarded — private mode / SSR safe).
 */
import { ATTACK_UP_PER_POINT, GEAR, PARTS, SKILLS, SKILL_ORDER, SLOTS, ZERO_STATS, enemyById, gearById, type DropDef, type ElementType, type GearDef, type GearStats, type PartId, type SkillId, type SlotId } from './data';

const KEY = 'arena-combat-profile-v1';
const STARTER_WEAPON = 'iron_blade';

interface SaveData {
  parts: Partial<Record<PartId, number>>;
  owned: string[];
  equipped: Partial<Record<SlotId, string>>;
  wins: Record<string, number>;
}

export interface Drop { part: PartId; amount: number }

export interface Loadout extends GearStats {
  element: { type: ElementType; value: number } | null;
  /** Raw skill points summed over all gear (can exceed the cap). */
  skillPoints: Record<SkillId, number>;
  /** Skill level actually applied (capped at the skill's max). */
  skillLevels: Record<SkillId, number>;
  /** Physical damage multiplier from skills (Attack Up). */
  attackMult: number;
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
    const out: Drop[] = [];
    const roll = (d: DropDef) => {
      if (Math.random() > d.chance) return;
      out.push({ part: d.part, amount: d.min + Math.floor(Math.random() * (d.max - d.min + 1)) });
    };
    enemyById(defId).drops.forEach(roll);
    return out;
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

  /** Summed stats, weapon element and skills of everything equipped. */
  loadout(): Loadout {
    const t: GearStats = { ...ZERO_STATS };
    let element: Loadout['element'] = null;
    const skillPoints: Record<SkillId, number> = { attack_up: 0 };
    for (const s of SLOTS) {
      const g = this.equipped[s.id] ? gearById(this.equipped[s.id]!) : undefined;
      if (!g) continue;
      for (const k of Object.keys(g.stats) as (keyof GearStats)[]) t[k] += g.stats[k] ?? 0;
      if (g.element && s.id === 'weapon') element = { ...g.element };
      for (const id of SKILL_ORDER) skillPoints[id] += g.skills?.[id] ?? 0;
    }
    t.defense = Math.min(0.6, t.defense);
    const skillLevels: Record<SkillId, number> = { attack_up: Math.min(SKILLS.attack_up.max, skillPoints.attack_up) };
    return { ...t, element, skillPoints, skillLevels, attackMult: 1 + skillLevels.attack_up * ATTACK_UP_PER_POINT };
  }
}
