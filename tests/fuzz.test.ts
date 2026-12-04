// @vitest-environment jsdom
import { expect, test, vi, beforeAll } from 'vitest';

vi.mock('three', async (orig) => {
  const actual: any = await orig();
  class FakeRenderer { domElement = document.createElement('canvas'); shadowMap: any = {}; setPixelRatio() {} setSize() {} render() {} dispose() {} }
  return { ...actual, WebGLRenderer: FakeRenderer };
});
vi.mock('../src/game/audio', () => ({
  AudioEngine: class { constructor() { return new Proxy(this, { get: (t: any, k) => (k in t ? t[k] : () => {}) }); } },
}));

let clock = 1000;
beforeAll(() => {
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  (globalThis as any).requestAnimationFrame = () => 0;
});

function rng(seed: number) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
const key = (k: string) => window.dispatchEvent(new KeyboardEvent('keydown', { key: k }));
const mouse = (t: 'mousedown' | 'mouseup') => window.dispatchEvent(new MouseEvent(t, { button: 0 }));

/** Random-input fuzz: many seeds, every monster and weapon class, with poison/paralysis/stagger weapons mixed in. */
test('fuzz: random inputs across seeds never throw or produce NaN', async () => {
  const { Game } = await import('../src/game/game');
  const { GEAR } = await import('../src/game/data');
  const weapons = ['iron_blade', 'hunter_daggers', 'ironbound_greatsword', 'venom_fang', 'storm_sabre', 'golem_crusher', 'viper_fangs', 'flame_blade'];
  const monsters = ['fangmaw', 'rockhide', 'venomtail'];
  const realRandom = Math.random;
  const failures: string[] = [];
  for (let seed = 1; seed <= 60; seed++) {
    const r = rng(seed);
    Math.random = r;
    localStorage.clear();
    const mount = document.createElement('div'); document.body.appendChild(mount);
    const g: any = new Game(mount);
    for (const x of GEAR) g.profile.owned.add(x.id);
    g.profile.equip('weapon', weapons[seed % weapons.length]);
    g.startFight(monsters[seed % 3]);
    try {
      for (let f = 0; f < 60 * 45; f++) {
        const roll = r();
        if (roll < 0.04) mouse('mousedown');
        if (roll > 0.93) mouse('mouseup');
        if (roll > 0.5 && roll < 0.515) key(['w', 'a', 's', 'd'][(r() * 4) | 0]);
        if (roll > 0.999) key(r() < 0.5 ? 'r' : 'Escape');
        if (g.roundState === 'hub') g.startFight(monsters[(seed + f) % 3]);
        clock += 1000 / 60; g.frame();
        for (const v of [g.player.pos.x, g.player.pos.z, g.enemy.pos.x, g.enemy.pos.z, g.player.hp, g.enemy.hp]) if (!Number.isFinite(v)) throw new Error('non-finite state');
        if (g.roundState === 'fighting' && g.player.hp <= 0) g.player.hp = 1; // keep fighting
      }
    } catch (e: any) {
      failures.push(`seed ${seed} (${monsters[seed % 3]}/${weapons[seed % weapons.length]}): ${e.message}\n${String(e.stack).split('\n').slice(1, 5).join('\n')}`);
    }
    g.dispose();
  }
  Math.random = realRandom;
  expect(failures.join('\n---\n')).toBe('');
}, 180000);
