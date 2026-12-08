// @vitest-environment jsdom
/**
 * UI smoke tests: every hub tab renders, sheets open, equipment changes, the HUD updates and the dev
 * panel builds every tab without throwing. No WebGL needed.
 */
import * as THREE from 'three';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { Hub } from '../src/game/hub';
import { Hud } from '../src/game/hud';
import { DebugOverlay, type DevHost } from '../src/game/debug';
import { Profile } from '../src/game/profile';
import { THEME_CSS, PALETTE } from '../src/game/theme';
import { ANIM_CLIPS } from '../src/game/player-anim';
import { GEAR, PART_ORDER } from '../src/game/data';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

beforeEach(() => {
  document.head.innerHTML = '';
  document.body.innerHTML = '';
  localStorage.clear();
});

const click = (el: Element | null) => {
  expect(el).not.toBeNull();
  (el as HTMLElement).click();
};

describe('theme', () => {
  test('every palette token becomes a CSS variable', () => {
    for (const k of Object.keys(PALETTE)) {
      const name = '--ac-' + k.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase());
      expect(THEME_CSS).toContain(name + ':');
    }
    expect(THEME_CSS).toContain('--ac-tx0:');
    expect(THEME_CSS).toContain('--ac-touch:44px');
  });
});

describe('hub', () => {
  test('all tabs render and the fight button starts a fight', () => {
    const mount = document.createElement('div');
    document.body.appendChild(mount);
    const onFight = vi.fn();
    const hub = new Hub(mount, new Profile(), onFight);
    hub.show();
    for (const tab of ['fight', 'forge', 'equip', 'inventory']) {
      click(mount.querySelector(`[data-tab="${tab}"]`));
      expect(mount.querySelector('[data-body]')!.innerHTML.length).toBeGreaterThan(50);
    }
    click(mount.querySelector('[data-tab="fight"]'));
    click(mount.querySelector('[data-act="fight"]'));
    expect(onFight).toHaveBeenCalledWith('fangmaw');
  });

  test('slot picker equips gear and skill sheet opens', () => {
    const profile = new Profile();
    profile.unlockAll();
    const mount = document.createElement('div');
    document.body.appendChild(mount);
    const hub = new Hub(mount, profile, () => undefined);
    hub.show();
    click(mount.querySelector('[data-tab="equip"]'));
    click(mount.querySelector('[data-act="pick"][data-id="chest"]'));
    expect(mount.querySelector('[data-sheet]')!.classList.contains('on')).toBe(true);
    click(mount.querySelector('[data-act="equip"][data-id="fangmaw_chest"]'));
    expect(profile.equipped.chest).toBe('fangmaw_chest');
    expect(mount.querySelector('[data-sheet]')!.classList.contains('on')).toBe(false);
    click(mount.querySelector('[data-act="skill"]'));
    expect(mount.querySelector('[data-sheet]')!.classList.contains('on')).toBe(true);
    click(mount.querySelector('.hub-x'));
    expect(mount.querySelector('[data-sheet]')!.classList.contains('on')).toBe(false);
  });

  test('parts tab hides empty materials until toggled', () => {
    const mount = document.createElement('div');
    document.body.appendChild(mount);
    const hub = new Hub(mount, new Profile(), () => undefined);
    hub.show();
    click(mount.querySelector('[data-tab="inventory"]'));
    expect(mount.querySelectorAll('.hub-part').length).toBe(0);
    click(mount.querySelector('[data-act="parts"]'));
    expect(mount.querySelectorAll('.hub-part').length).toBeGreaterThan(10);
  });

  test('forge lists every weapon grouped by class', () => {
    const mount = document.createElement('div');
    document.body.appendChild(mount);
    const hub = new Hub(mount, new Profile(), () => undefined);
    hub.show();
    click(mount.querySelector('[data-tab="forge"]'));
    expect(mount.querySelectorAll('.hub-row').length).toBe(GEAR.filter((g) => g.slot === 'weapon').length);
  });
});

describe('hud', () => {
  test('updates bars, warning, charge and menu callback', () => {
    const mount = document.createElement('div');
    document.body.appendChild(mount);
    const onMenu = vi.fn();
    const hud = new Hud(mount, { onMenu });
    hud.setEnemy('Fangmaw');
    hud.setBars(50, 100, 25, 100);
    expect(mount.querySelector('[data-php]')!.textContent).toBe('50');
    hud.setWarning('Pounce');
    expect(mount.querySelector('[data-warn]')!.classList.contains('on')).toBe(true);
    hud.setCharge(0.5, 0);
    expect(mount.querySelector('[data-charge]')!.classList.contains('on')).toBe(true);
    hud.setAilments(3, 0);
    expect(mount.querySelector('.hud-chip.poison')).not.toBeNull();
    click(mount.querySelector('[data-act="menu"]'));
    expect(onMenu).toHaveBeenCalled();
    hud.showHints();
    hud.update(8);
    expect(mount.querySelector('[data-hints]')!.classList.contains('on')).toBe(false);
  });
});

describe('dev panel', () => {
  const makeHost = () => {
    const flags: Record<string, boolean> = { god: false, freeze: false, onehit: false, counter: false, hitboxes: true };
    const preview = vi.fn();
    const evaluate = vi.fn(() => ({ oy: 0, leanF: 0, leanR: 0, tumble: 0, axisX: 0, axisZ: 1, sx: 1, sy: 1, sz: 1, glow: 0, glowHex: 0xffffff }));
    const act = vi.fn();
    const host = {
      player: () => ({ setPreview: preview, anim: { evaluate }, weaponClass: { id: 'sword' } }) as never,
      inFight: () => true,
      flag: (f: string) => flags[f],
      setFlag: (f: string, on: boolean) => { flags[f] = on; },
      weaponOverride: () => null,
      setWeaponOverride: vi.fn(),
      devTimeScale: () => 1,
      setDevTimeScale: vi.fn(),
      act,
    } as unknown as DevHost;
    return { host, preview, act, flags };
  };

  test('every tab builds; cheats call the host', () => {
    const mount = document.createElement('div');
    document.body.appendChild(mount);
    const { host, act, flags } = makeHost();
    const dbg = new DebugOverlay(mount, new THREE.Scene(), host);
    click(mount.querySelector('[data-fab]'));
    expect(dbg.visible).toBe(true);
    for (const t of ['cheats', 'anim', 'tune', 'info']) {
      click(mount.querySelector(`[data-t="${t}"]`));
      expect(mount.querySelector('[data-content]')!.children.length).toBeGreaterThan(0);
    }
    click(mount.querySelector('[data-t="cheats"]'));
    const god = [...mount.querySelectorAll('.dev-toggle')].find((b) => b.textContent!.includes('God mode'));
    click(god!);
    expect(flags.god).toBe(true);
    const kill = [...mount.querySelectorAll('.dev-btn')].find((b) => b.textContent === 'Kill');
    click(kill!);
    expect(act).toHaveBeenCalledWith('killEnemy', undefined);
    // one force-attack button per enemy attack
    const forced = [...mount.querySelectorAll('.dev-btn')].filter((b) => act.mock.calls.length >= 0 && b.textContent === 'Pounce');
    click(forced[0]);
    expect(act).toHaveBeenCalledWith('attack', 'pounce');
  });

  test('clip viewer previews every clip and releases on close', () => {
    const mount = document.createElement('div');
    document.body.appendChild(mount);
    const { host, preview } = makeHost();
    const dbg = new DebugOverlay(mount, new THREE.Scene(), host);
    dbg.setVisible(true);
    click(mount.querySelector('[data-t="anim"]'));
    const sel = mount.querySelector('.dev-select') as HTMLSelectElement;
    for (const c of ANIM_CLIPS) {
      sel.value = c.id;
      sel.dispatchEvent(new Event('change'));
      dbg.tick(0.05);
      expect(preview).toHaveBeenLastCalledWith(expect.objectContaining({ sy: 1 }));
    }
    dbg.setVisible(false);
    expect(preview).toHaveBeenLastCalledWith(null);
  });
});


describe('icon assets', () => {
  test('every icon the hub references exists as a PNG', () => {
    const profile = new Profile();
    profile.unlockAll();
    const mount = document.createElement('div');
    document.body.appendChild(mount);
    const hub = new Hub(mount, profile, () => undefined);
    hub.show({ victory: true, enemyName: 'Fangmaw', drops: [{ part: 'wolf_pelt', amount: 1 }] } as never);
    const names = new Set<string>();
    const scan = () => {
      for (const m of mount.innerHTML.matchAll(/img\/icons\/([a-z0-9_-]+)\.png/g)) names.add(m[1]);
    };
    for (const tab of ['fight', 'forge', 'equip', 'inventory']) {
      click(mount.querySelector(`[data-tab="${tab}"]`));
      if (tab === 'inventory') click(mount.querySelector('[data-act="parts"]'));
      if (tab === 'forge') {
        for (const slot of ['weapon', 'helm', 'shoulders', 'chest', 'legs', 'boots', 'arms', 'trinket']) {
          click(mount.querySelector(`[data-act="slot"][data-id="${slot}"]`));
          scan();
        }
      }
      scan();
    }
    expect(names.size).toBeGreaterThan(30);
    for (const n of names) expect(existsSync(join(__dirname, '..', 'public', 'img', 'icons', `${n}.png`)), n).toBe(true);
    // every material has its own icon
    for (const p of PART_ORDER) expect(existsSync(join(__dirname, '..', 'public', 'img', 'icons', `part-${p}.png`)), p).toBe(true);
  });

  test('attribution for the icon license is shown', () => {
    const mount = document.createElement('div');
    document.body.appendChild(mount);
    new Hub(mount, new Profile(), () => undefined).show();
    expect(mount.textContent).toContain('game-icons.net');
    expect(mount.textContent).toContain('CC BY 3.0');
  });
});
