// @vitest-environment jsdom
import { beforeEach, describe, expect, test } from 'vitest';
import { Profile } from '../src/game/profile';
import { HUNT_ORDER, STORY_END, topRank } from '../src/game/story';

describe('story ladder', () => {
  beforeEach(() => localStorage.clear());

  test('hunts unlock in order, ranks after the whole roster, and persist', () => {
    const p = new Profile();
    expect(topRank(p.progress, 'venomtail')).toBe(0);
    expect(p.advance('venomtail', 1)).toBe(false);
    for (const id of HUNT_ORDER) expect(p.advance(id, 1)).toBe(true);
    expect(topRank(p.progress, 'fangmaw')).toBe(2);
    expect(new Profile().progress).toBe(6);
    expect(STORY_END).toBe(30);
  });

  test('rare materials need higher ranks', () => {
    const p = new Profile();
    const seen = (rank: number) => new Set(Array.from({ length: 400 }, (_, i) => p.rollDrops('fangmaw', () => (i % 97) / 97, rank)).flat().map((d) => d.rarity));
    expect([...seen(1)].sort()).toEqual(['common', 'uncommon']);
    expect(seen(4).has('legendary')).toBe(false);
    expect(seen(5).has('legendary')).toBe(true);
  });
});
