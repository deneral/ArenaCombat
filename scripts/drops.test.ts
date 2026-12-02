/// <reference types="bun-types" />
/**
 * Drop pipeline unit tests (run with `bun test`).
 * Pipeline: monster kill -> N drop rolls -> rarity roll (luck-shifted) ->
 * uniform item roll from that rarity's pool (monster-specific + shared).
 */
import { describe, expect, test } from 'bun:test';
import {
  ENEMIES, PARTS, RARITIES, RARITY_ORDER, SHARED_MATS,
  poolForRarity, rarityWeights, rollKillDrops, rollRarity,
  type PartId,
} from '../src/game/data';

/** Deterministic rng from a seeded LCG. */
function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

describe('rarity weights', () => {
  test('base weights are ordered common -> legendary', () => {
    const w = rarityWeights(1);
    expect(w[0]).toBe(50);
    expect(w[4]).toBe(2);
    for (let i = 1; i < w.length; i++) expect(w[i]).toBeLessThanOrEqual(w[i - 1]);
  });
  test('luck > 1 shifts weight toward higher rarities', () => {
    const base = rarityWeights(1);
    const lucky = rarityWeights(1.5);
    expect(lucky[0]).toBe(base[0]); // common unchanged
    for (let i = 1; i < base.length; i++) expect(lucky[i]).toBeGreaterThan(base[i]);
  });
  test('every rarity is reachable at any luck', () => {
    for (const luck of [1, 1.35]) {
      const seen = new Set<string>();
      const rng = lcg(7);
      for (let i = 0; i < 4000; i++) seen.add(rollRarity(rng, luck));
      expect(seen.size).toBe(RARITY_ORDER.length);
    }
  });
});

describe('rarity pools', () => {
  test('each monster has exactly one material of every rarity', () => {
    for (const e of ENEMIES) {
      expect(e.mats.length).toBe(RARITY_ORDER.length);
      for (const r of RARITY_ORDER) {
        expect(e.mats.filter((m) => PARTS[m].rarity === r).length).toBe(1);
      }
    }
  });
  test('pool = monster materials + shared materials of that rarity', () => {
    const sentinel = ENEMIES[0];
    const pool = poolForRarity(sentinel.mats, 'rare');
    expect(pool).toContain('sentinel_core'); // monster-specific rare
    expect(pool).toContain('monster_gem'); // shared rare
    expect(pool.length).toBe(2);
  });
  test('shared mats cover every rarity', () => {
    for (const r of RARITY_ORDER) {
      expect(SHARED_MATS.filter((m) => PARTS[m].rarity === r).length).toBeGreaterThanOrEqual(1);
    }
  });
});

describe('kill -> rarity roll -> item roll', () => {
  test('drops are never empty and never exceed the roll count', () => {
    for (const e of ENEMIES) {
      for (let seed = 1; seed < 40; seed++) {
        const drops = rollKillDrops(e, lcg(seed));
        expect(drops.length).toBeGreaterThan(0);
        expect(drops.length).toBeLessThanOrEqual(e.dropRolls);
        // aggregated amounts: at least one roll's min, at most all rolls at max
        let total = 0;
        for (const d of drops) {
          const [min, max] = RARITIES[PARTS[d.part].rarity].amounts;
          expect(d.amount).toBeGreaterThanOrEqual(min);
          total += d.amount;
          void max;
        }
        expect(total).toBeLessThanOrEqual(e.dropRolls * 4); // 4 = highest rarity max
        expect(total).toBeGreaterThanOrEqual(e.dropRolls); // at least 1 per roll
      }
    }
  });
  test('every drop belongs to the monster pool or the shared pool', () => {
    for (const e of ENEMIES) {
      const legal = new Set<PartId>([...e.mats, ...SHARED_MATS]);
      for (let seed = 1; seed < 200; seed++) {
        for (const d of rollKillDrops(e, lcg(seed))) expect(legal.has(d.part)).toBe(true);
      }
    }
  });
  test('deterministic with a seeded rng', () => {
    const a = rollKillDrops(ENEMIES[0], lcg(42));
    const b = rollKillDrops(ENEMIES[0], lcg(42));
    expect(a).toEqual(b);
  });
  test('legendary drops exist (rarity roll reaches the top end)', () => {
    let sawLegendary = false;
    for (let seed = 1; seed < 3000 && !sawLegendary; seed++) {
      sawLegendary = rollKillDrops(ENEMIES[2], lcg(seed)).some((d) => PARTS[d.part].rarity === 'legendary');
    }
    expect(sawLegendary).toBe(true);
  });
  test('higher luck monster yields more rare+ drops over many kills (statistical)', () => {
    const count = (def: typeof ENEMIES[number], seeds: number) => {
      let rarePlus = 0;
      for (let seed = 1; seed <= seeds; seed++) {
        for (const d of rollKillDrops(def, lcg(seed))) {
          if (['rare', 'epic', 'legendary'].includes(PARTS[d.part].rarity)) rarePlus++;
        }
      }
      return rarePlus;
    };
    const sentinel = count(ENEMIES[0], 800); // luck 1.0
    const colossus = count(ENEMIES[2], 800); // luck 1.35
    expect(colossus).toBeGreaterThan(sentinel);
  });
});
