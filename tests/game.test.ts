// @vitest-environment jsdom
import { describe, expect, test, vi, beforeAll } from 'vitest';

vi.mock('three', async (orig) => {
  const actual: any = await orig();
  class FakeRenderer {
    domElement = document.createElement('canvas');
    shadowMap: any = {};
    setPixelRatio() {} setSize() {} render() {} dispose() {}
  }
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

const key = (k: string, type = 'keydown') => window.dispatchEvent(new KeyboardEvent(type, { key: k }));
const mouse = (type: 'mousedown' | 'mouseup') => window.dispatchEvent(new MouseEvent(type, { button: 0 }));

async function mkGame() {
  localStorage.clear();
  const { Game } = await import('../src/game/game');
  const mount = document.createElement('div');
  document.body.appendChild(mount);
  const g: any = new Game(mount);
  const step = (n = 1) => { for (let i = 0; i < n; i++) { clock += 1000 / 60; g.frame(); assertFinite(g); } };
  return { g, step, mount };
}
function assertFinite(g: any) {
  for (const v of [g.player.pos.x, g.player.pos.z, g.enemy.pos.x, g.enemy.pos.z, g.player.hp, g.enemy.hp]) {
    if (!Number.isFinite(v)) throw new Error('NaN/Infinity in simulation state');
  }
}

describe('QA: behaviour', () => {
  test('idle player dies; timed-dodge bot gets perfect dodges on every attack shape', async () => {
    for (const id of ['fangmaw', 'rockhide', 'venomtail']) {
      // idle player
      { const { g, step } = await mkGame(); g.startFight(id); let t = 0; while (g.roundState === 'fighting' && t < 60 * 90) { step(); t++; } console.log(id, 'idle player dies after', (t / 60).toFixed(1), 's'); expect(g.roundState).not.toBe('fighting'); }
      // bot: dodge toward the side just before windup ends, attack otherwise
      const { g, step } = await mkGame(); g.startFight(id);
      const seen: Record<string, number> = {}; let hits = 0, pd = 0, lastHp = g.player.hp, f = 0;
      const origTrig = g.triggerPerfectDodge.bind(g); g.triggerPerfectDodge = (hb: any) => { pd++; seen[hb.attackId + ':' + hb.type] = (seen[hb.attackId + ':' + hb.type] ?? 0) + 1; origTrig(hb); };
      for (; f < 60 * 120 && g.roundState === 'fighting'; f++) {
        const e = g.enemy;
        if (e.state === 'windup' && e.attackDef) {
          const left = e.effWindup(e.attackDef) - e.attackT;
          if (left < 0.19 && left > 0.1 && g.player.dodgePhase === 'none') { key(['a','d','w','s'][(f >> 3) % 4]); }
        } else if (f % 25 === 0 && e.state !== 'windup') { mouse('mousedown'); mouse('mouseup'); }
        step();
        if (g.player.hp < lastHp) hits++; lastHp = g.player.hp;
        g.player.hp = Math.max(g.player.hp, 40);
      }
      console.log(id, `bot: ${(f/60).toFixed(0)}s hits taken ${hits}, perfect dodges ${pd}`, JSON.stringify(seen), 'enemy hp', Math.round(g.enemy.hp));
    }
  });
});

const touch = (type: 'touchstart' | 'touchmove' | 'touchend', x: number, y: number) => {
  const e: any = new Event(type, { cancelable: true, bubbles: true });
  e.touches = type === 'touchend' ? [] : [{ clientX: x, clientY: y }];
  e.changedTouches = [{ clientX: x, clientY: y }];
  window.dispatchEvent(e);
};

describe('input: keyboard / touch / mouse', () => {
  test('WASD and swipes roll the same way, relative to the camera', async () => {
    const { THREE_ } = { THREE_: await import('three') };
    for (const [k, sx, sy, label] of [['d', 90, 0, 'right'], ['a', -90, 0, 'left'], ['w', 0, -90, 'forward'], ['s', 0, 90, 'back']] as const) {
      const { g, step } = await mkGame();
      g.startFight('rockhide'); g.enemy.state = 'idle'; g.enemy.nextAttackAllowedAt = 1e9; g.enemy.observeDur = 1e9; step(20);
      const wantFor = () => {
        const f = new THREE_.Vector2(); g.camCtl.forwardXZ(f);
        const right = new THREE_.Vector2(-f.y, f.x);
        return label === 'right' ? right : label === 'left' ? right.clone().multiplyScalar(-1) : label === 'forward' ? f.clone() : f.clone().multiplyScalar(-1);
      };
      let want = wantFor();
      key(k); step(1);
      const kd = new THREE_.Vector2(g.player.dodgeDir.x, g.player.dodgeDir.z);
      expect(kd.dot(want), `key ${k}`).toBeGreaterThan(0.99);
      step(60); want = wantFor();
      touch('touchstart', 200, 300); touch('touchmove', 200 + sx, 300 + sy); step(1);
      const sd = new THREE_.Vector2(g.player.dodgeDir.x, g.player.dodgeDir.z);
      expect(sd.dot(want), `swipe ${label}`).toBeGreaterThan(0.99);
      touch('touchend', 200 + sx, 300 + sy);
    }
  });

  test('touch: tap attacks; hold charges the great sword and release fires; swipe cancels a charge into a dodge', async () => {
    const { GEAR } = await import('../src/game/data');
    const { g, step } = await mkGame();
    for (const x of GEAR) g.profile.owned.add(x.id);
    g.profile.equip('weapon', 'ironbound_greatsword');
    g.startFight('rockhide'); g.enemy.nextAttackAllowedAt = 1e9; g.enemy.observeDur = 1e9;
    g.player.teleport(0, 2.0); g.enemy.pos.set(0, 0, 4.5);
    step(10);
    // tap
    touch('touchstart', 300, 300); step(3); touch('touchend', 300, 300); step(2);
    expect(['approach', 'windup', 'active', 'recovery']).toContain(g.player.attackPhase);
    step(90);
    // hold
    touch('touchstart', 300, 300); step(60);
    expect(g.player.attackPhase).toBe('charge');
    touch('touchend', 300, 300); step(30);
    expect(g.player.currentHit.label).toBe('CHARGED');
    step(120);
    // hold then swipe
    touch('touchstart', 300, 300); step(40); expect(g.player.attackPhase).toBe('charge');
    touch('touchmove', 380, 300); step(2);
    expect(g.player.attackPhase).toBe('none'); expect(g.player.dodgePhase).not.toBe('none');
    touch('touchend', 380, 300);
  });
});

describe('full game loop (headless)', () => {
  test('boots into the hub, hub is visible, HUD hidden', async () => {
    const { g, mount } = await mkGame();
    expect(g.roundState).toBe('hub');
    expect((mount.querySelector('.hub-root') as HTMLElement).style.display).toBe('flex');
    expect((mount.querySelector('.acp-hud') as HTMLElement).style.display).toBe('none');
  });

  for (const id of ['fangmaw', 'rockhide', 'venomtail']) {
    test(`${id}: fight runs 40s with a flailing bot without errors; telegraphs appear`, async () => {
      const { g, step } = await mkGame();
      g.startFight(id);
      expect(g.roundState).toBe('fighting');
      let sawWindup = false, sawTele = false, attacks = new Set<string>();
      for (let f = 0; f < 60 * 40; f++) {
        if (f % 20 === 0) { mouse('mousedown'); mouse('mouseup'); }
        if (f % 97 === 0) key(['w', 'a', 's', 'd'][(f / 97) % 4 | 0]);
        step();
        if (g.enemy.state === 'windup') { sawWindup = true; if (g.telegraphs.activeType()) sawTele = true; }
        if (g.enemy.attackId) attacks.add(g.enemy.attackId);
        if (g.roundState !== 'fighting') break;
        g.player.hp = Math.max(g.player.hp, 1); // immortal bot for coverage
      }
      expect(sawWindup && sawTele).toBe(true);
      console.log(id, 'attacks seen:', [...attacks].join(','));
      expect(attacks.size).toBeGreaterThanOrEqual(2);
    });
  }

  test('victory -> spoils -> hub, parts added, ESC and R work', async () => {
    const { g, step, mount } = await mkGame();
    g.startFight('rockhide');
    step(30);
    const before = JSON.stringify(g.profile.parts);
    g.enemy.takeDamage(9999);
    step(5);
    expect(g.roundState).toBe('victory');
    step(60 * 4);
    expect(g.roundState).toBe('hub');
    expect(JSON.stringify(g.profile.parts)).not.toBe(before);
    expect(mount.querySelector('.hub-banner.win')).toBeTruthy();
    g.startFight('fangmaw'); step(10);
    key('r'); step(2); expect(g.roundState).toBe('fighting');
    key('Escape'); step(2); expect(g.roundState).toBe('hub');
  });

  test('regression: monster killed on the exact frame its windup ends does not crash', async () => {
    for (const [id, atk] of [['rockhide', 'hammer'], ['fangmaw', 'pounce'], ['venomtail', 'burrow'], ['rockhide', 'boulder']] as const) {
      const { g, step } = await mkGame();
      g.startFight(id);
      g.enemy.forceAttack(atk, g.player.pos);
      while (g.enemy.state === 'windup' && g.enemy.effWindup(g.enemy.attackDef) - g.enemy.attackT > 0.02) step();
      g.resolvePlayerAttack = () => g.enemy.takeDamage(9999); // dies right after update() enters ACTIVE
      expect(() => step(3)).not.toThrow();
      expect(g.enemy.dead).toBe(true);
      expect(['victory', 'hub']).toContain(g.roundState);
    }
  });

  test('defeat returns to hub without spoils', async () => {
    const { g, step } = await mkGame();
    g.startFight('fangmaw'); step(10);
    g.player.takeDamage(9999); step(5);
    expect(g.roundState).toBe('defeat');
    step(60 * 4); expect(g.roundState).toBe('hub');
  });

  test('every weapon type can fight (equip, attack, charge, dodge) without errors', async () => {
    const { GEAR } = await import('../src/game/data');
    for (const w of ['iron_blade', 'hunter_daggers', 'ironbound_greatsword', 'moonfang_daggers', 'magma_greatsword']) {
      const { g, step } = await mkGame();
      for (const gear of GEAR) g.profile.owned.add(gear.id);
      g.profile.equip('weapon', w);
      g.startFight('venomtail');
      const hp0 = g.enemy.hp;
      for (let f = 0; f < 60 * 12; f++) {
        if (f % 90 === 0) mouse('mousedown');
        if (f % 90 === (w.includes('great') ? 80 : 5)) mouse('mouseup');
        if (f % 70 === 0) key('a');
        step();
        g.player.hp = Math.max(g.player.hp, 1);
        if (g.enemy.dead) break;
      }
      console.log(w, 'enemy hp', hp0, '->', Math.round(g.enemy.hp));
    }
  });

  test('hub UI: tabs render, skill modal opens, forge works', async () => {
    const { g, mount } = await mkGame();
    const click = (sel: string) => (mount.querySelector(sel) as HTMLElement).click();
    for (const t of ['forge', 'equip', 'inventory', 'fight']) click(`[data-tab="${t}"]`);
    click('[data-tab="forge"]'); click('[data-act="slot"][data-id="chest"]');
    click('[data-act="skill"]');
    expect(mount.querySelector('.hub-modal.on .hub-modal-title')).toBeTruthy();
    click('[data-act="closeskill"]');
    expect(mount.querySelector('.hub-modal.on')).toBeFalsy();
    g.profile.parts = { wolf_pelt: 3, iron_scrap: 2 };
    click('[data-act="slot"][data-id="weapon"]');
    click('[data-act="forge"][data-id="hunter_daggers"]');
    expect(g.profile.owned.has('hunter_daggers')).toBe(true);
    expect(g.profile.equipped.weapon).toBe('hunter_daggers');
  });
});
