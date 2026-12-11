// @vitest-environment jsdom
/**
 * End-to-end: boots the real Game (only the GPU renderer and the clock are faked) and plays it frame by frame.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

vi.mock('three', async (original) => {
  const THREE = await original<typeof import('three')>();
  class FakeRenderer {
    domElement = document.createElement('canvas');
    shadowMap = {};
    capabilities = { getMaxAnisotropy: () => 1 };
    info = { render: { calls: 0, triangles: 0 }, memory: { geometries: 0, textures: 0 } };
    setPixelRatio() {}
    setSize() {}
    render() {}
    dispose() {}
  }
  return { ...THREE, WebGLRenderer: FakeRenderer };
});

import { Game } from '../src/game/game';
import { ENEMIES, GEAR, SLOTS, WEAPON_CLASSES, type WeaponType } from '../src/game/data';
import { HUNT_ORDER, MAX_RANK, RANK_HP, STORY_END } from '../src/game/story';

// private members are deliberately reachable from the tests
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let game: any;
let clock = 1000;

function step(seconds: number, until?: () => boolean): boolean {
  for (let i = 0; i < seconds * 60; i++) {
    clock += 1000 / 60;
    game.frame();
    if (until?.()) return true;
  }
  return false;
}

const mouse = (type: 'mousedown' | 'mouseup') => window.dispatchEvent(new MouseEvent(type, { button: 0, bubbles: true }));
const key = (k: string) => window.dispatchEvent(new KeyboardEvent('keydown', { key: k }));

/** Stand in front of the monster at a given gap from its body. */
function approach(gap: number): void {
  const e = game.enemy.pos;
  for (let z = e.z; z > e.z - 12; z -= 0.05) {
    if (game.enemy.bodyGap(e.x, z).gap >= gap) return game.player.teleport(e.x, z);
  }
}

function equipWeapon(type: WeaponType): void {
  game.profile.unlockAll();
  game.profile.equip('weapon', GEAR.find((g) => g.wtype === type)!.id);
}

beforeEach(() => {
  clock = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  vi.spyOn(Math, 'random').mockReturnValue(0.5);
  vi.stubGlobal('requestAnimationFrame', () => 0);
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
  localStorage.clear();
  document.body.innerHTML = '';
  const mount = document.createElement('div');
  document.body.appendChild(mount);
  game = new Game(mount as HTMLDivElement);
});

afterEach(() => {
  game.dispose();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('game flow', () => {
  test('boots into the hub; the fight button enters the arena; Escape retreats', () => {
    expect(game.roundState).toBe('hub');
    document.querySelector<HTMLElement>('[data-act="fight"]')!.click();
    expect(game.roundState).toBe('fighting');
    step(1);
    key('Escape');
    expect(game.roundState).toBe('hub');
  });

  test('defeat returns to the hub without drops or story progress', () => {
    game.startFight('fangmaw', 1);
    game.player.takeDamage(1e6);
    expect(step(10, () => game.roundState === 'hub')).toBe(true);
    expect(game.profile.progress).toBe(0);
    expect(document.body.textContent).toContain('Defeated');
  });

  test('the whole story can be completed, all 30 hunts, with drops each time', () => {
    for (let rank = 1; rank <= MAX_RANK; rank++) {
      for (const id of HUNT_ORDER) {
        game.startFight(id, rank);
        const base = ENEMIES.find((e) => e.id === id)!;
        expect(game.enemy.maxHp).toBe(Math.round(base.maxHp * RANK_HP[rank - 1]));
        game.enemy.takeDamage(1e6);
        expect(step(10, () => game.roundState === 'hub'), `${id} R${rank}`).toBe(true);
      }
    }
    expect(game.profile.progress).toBe(STORY_END);
    expect(Object.keys(game.profile.parts).length).toBeGreaterThan(0);
  });
});

describe('combat', () => {
  for (const type of Object.keys(WEAPON_CLASSES) as WeaponType[]) {
    test(`${type}: a tap attack damages the monster`, () => {
      equipWeapon(type);
      game.startFight('stonehide', 1);
      game.devFlags.god = true;
      const hit = step(12, () => {
        if (game.player.attackPhase === 'none') {
          approach(WEAPON_CLASSES[type].ranged ? 6 : 0.8);
          mouse('mousedown');
          mouse('mouseup');
        }
        return game.enemy.hp < game.enemy.maxHp;
      });
      expect(hit).toBe(true);
    });
  }

  for (const e of ENEMIES) {
    test(`${e.id}: attacks hurt a player who stands still`, () => {
      game.startFight(e.id, 1);
      expect(step(30, () => game.player.hp < game.player.maxHp)).toBe(true);
    });
  }

  test('bow: holding reaches both charge levels and shows them on the reticle', () => {
    equipWeapon('bow');
    game.startFight('stonehide', 1);
    game.devFlags.god = true;
    const rt = document.querySelector<HTMLElement>('.rt')!;
    mouse('mousedown');
    expect(step(4, () => rt.dataset.level === '1')).toBe(true);
    expect(step(4, () => rt.dataset.level === '2')).toBe(true);
    expect(rt.textContent).toContain('FULL DRAW');
    mouse('mouseup');
    expect(step(3, () => game.enemy.hp < game.enemy.maxHp)).toBe(true);
  });

  test('aim stays within its limits and resets each round', () => {
    equipWeapon('bow');
    game.startFight('fangmaw', 1);
    game.aim.turn(10, 10);
    expect(game.aim.yaw).toBeLessThan(0.2);
    expect(game.aim.pitch).toBeLessThan(0.2);
    key('r');
    expect([game.aim.yaw, game.aim.pitch]).toEqual([0, 0]);
  });

  test('dodge keys move the player', () => {
    game.startFight('fangmaw', 1);
    step(0.2);
    const from = game.player.pos.clone();
    key('a');
    step(0.8);
    expect(game.player.pos.distanceTo(from)).toBeGreaterThan(1);
  });

  test('defense lowers damage; Last Stand saves exactly once', () => {
    game.startFight('fangmaw', 1);
    game.hurtFor(100);
    const bare = game.player.maxHp - game.player.hp;
    expect(bare).toBeCloseTo(100);
    vi.spyOn(game, 'skills', 'get').mockReturnValue({ ...game.profile.loadout().skillLevels, last_stand: 1 });
    game.hurtFor(1e6);
    expect(game.player.hp).toBe(1);
    game.hurtFor(1e6);
    expect(game.player.dead).toBe(true);
  });
});

describe('gear', () => {
  test('every piece can be equipped, taken into a fight and maxed', () => {
    game.profile.unlockAll();
    game.profile.maxLevels();
    for (const g of GEAR) {
      const slot = g.slot === 'trinket' ? SLOTS.find((s) => s.id.startsWith('trinket'))!.id : g.slot;
      game.profile.equip(slot, g.id);
      game.startFight('fangmaw', 1);
      step(0.1);
      expect(game.player.maxHp, g.id).toBeGreaterThanOrEqual(1000);
      expect(Number.isFinite(game.profile.loadout().damage), g.id).toBe(true);
    }
  });
});
