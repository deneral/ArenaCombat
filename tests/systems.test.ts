// @vitest-environment jsdom
/**
 * Behaviour tests with the REAL Player / Enemy / Profile (no WebGL): the player never enters the monster,
 * daggers dodge between hits without losing the chain, weapon mechanics, monster walking, windup timing,
 * upgrade flow and persistence.
 */
import * as THREE from 'three';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { CameraController } from '../src/game/camera-controller';
import { circleGap, localToWorld } from '../src/game/combat-math';
import { CONFIG } from '../src/game/config';
import { ENEMIES, GEAR, WEAPON_CLASSES, type WeaponType } from '../src/game/data';
import { Effects, Telegraphs } from '../src/game/effects';
import { Enemy } from '../src/game/enemy';
import { Player } from '../src/game/player';
import { Profile } from '../src/game/profile';
import { MAX_LEVEL, upgradeCost } from '../src/game/upgrades';

const DT = 1 / 120;
const PR = CONFIG.player.radius;

function makePlayer(weapon: WeaponType) {
  const scene = new THREE.Scene();
  const cam = new THREE.PerspectiveCamera();
  cam.position.set(0, 3, -9);
  cam.lookAt(0, 1, 0);
  cam.updateMatrixWorld(true);
  const player = new Player(scene, new Effects(scene), new CameraController(cam), {
    onAttackActive: vi.fn(), onDodgeStart: vi.fn(), onInvulnChange: vi.fn(),
  });
  player.setWeapon(weapon, null);
  player.reset(0, -4);
  return player;
}

/** A fixed wolf body for the player to bump into. */
function wolfBody(cx: number, cz: number, heading = 0) {
  const def = ENEMIES.find((e) => e.id === 'fangmaw')!;
  const circles = def.body.map((b) => {
    const o = localToWorld(heading, b.x, b.z);
    return { x: cx + o.x, z: cz + o.z, r: b.r };
  });
  return { pos: new THREE.Vector3(cx, 0, cz), radius: def.radius, query: (x: number, z: number) => circleGap(x, z, circles) };
}

function run(p: Player, secs: number, m: ReturnType<typeof wolfBody>, each?: () => void) {
  for (let t = 0; t < secs; t += DT) {
    p.update(DT, m.pos, m.radius, m.query);
    each?.();
  }
}

describe('player never enters the monster', () => {
  for (const weapon of ['sword', 'dagger', 'greatsword', 'spear', 'whip', 'bow'] as WeaponType[]) {
    test(`${weapon}: approach dash, lunges and combos keep the capsule outside the body`, () => {
      const m = wolfBody(0, 4);
      const minGap = PR + 0.099;
      for (let a = 0; a < 8; a++) {
        const p = makePlayer(weapon);
        const ang = (a / 8) * Math.PI * 2;
        const dist = 6 + (a % 3) * 1.5;
        p.teleport(m.pos.x + Math.sin(ang) * dist, m.pos.z + Math.cos(ang) * dist);
        let worst = Infinity;
        for (let hit = 0; hit < 6; hit++) {
          p.pressAttack();
          p.releaseAttack();
          run(p, 0.45, m, () => { worst = Math.min(worst, m.query(p.pos.x, p.pos.z).gap); });
        }
        expect(worst, `${weapon} from angle ${a}`).toBeGreaterThanOrEqual(minGap);
      }
    });
  }

  test('attacks stop at striking distance from the nearest surface, not from the center (ranged weapons never dash)', () => {
    const m = wolfBody(0, 4);
    const p = makePlayer('sword');
    p.teleport(0, -2); // 6m from the center, ~4.5m from the nose
    p.pressAttack();
    p.releaseAttack();
    run(p, 0.4, m);
    const gap = m.query(p.pos.x, p.pos.z).gap;
    expect(gap).toBeLessThanOrEqual(WEAPON_CLASSES.sword.steps[0].range + 0.05);
    expect(gap).toBeGreaterThanOrEqual(PR + 0.099);
    const b = makePlayer('bow');
    b.teleport(0, -9); // far away
    b.pressAttack();
    b.releaseAttack();
    run(p, 0.4, m);
    expect(b.pos.z).toBe(-9); // the bow never dashes in
    expect(b.attackPhase).not.toBe('approach');
  });
});

describe('dagger chain and dodge cancel', () => {
  // the wolf faces the player; the player starts ~1.4m from its nose, inside every weapon's reach
  const m = wolfBody(0, 4, Math.PI);
  const fresh = () => {
    const p = makePlayer('dagger');
    p.teleport(0, 1.0);
    return p;
  };

  test('a dodge cancels the recovery between hits and does NOT reset the combo', () => {
    const p = fresh();
    p.pressAttack();
    // wait into hit 1's recovery
    run(p, 0.03 + 0.06 + 0.02, m);
    expect(p.attackPhase).toBe('recovery');
    p.requestDodge('left');
    expect(p.dodgePhase).not.toBe('none'); // cancelled straight into the dodge
    expect(p.attackPhase).toBe('none');
    run(p, 0.7, m); // finish the dodge
    expect(p.dodgePhase).toBe('none');
    p.pressAttack();
    expect(p.currentHit.step).toBe(1); // the chain continued: hit 2, not hit 1 again
  });

  test('dodging in the middle of the chain adds Evasion Chain stacks that boost the following hits', () => {
    const p = fresh();
    p.pressAttack();
    run(p, 0.11, m);
    p.requestDodge('right');
    run(p, 0.7, m);
    expect(p.chainStacks).toBe(1);
    p.pressAttack();
    const base = WEAPON_CLASSES.dagger.steps[1].dmgMult;
    expect(p.currentHit.dmgMult).toBeCloseTo(base * 1.15, 5);
    expect(p.currentHit.statusMult).toBeCloseTo(base * 1.15, 5);
  });

  test('a cancelled WIND-UP does not count as a hit (same step again), and stacks are capped', () => {
    const p = fresh();
    p.pressAttack();
    run(p, 0.01, m);
    expect(p.attackPhase).toBe('windup');
    p.requestDodge('left');
    expect(p.dodgePhase).not.toBe('none');
    run(p, 0.7, m);
    p.pressAttack();
    expect(p.currentHit.step).toBe(0);
    for (let i = 0; i < 6; i++) {
      p.pressAttack();
      run(p, 0.06, m);
      p.requestDodge('left');
      run(p, 0.7, m);
    }
    expect(p.chainStacks).toBeLessThanOrEqual(3);
  });

  test('the active (damaging) frames cannot be cancelled', () => {
    const p = fresh();
    p.pressAttack();
    run(p, 0.03 + 0.02, m);
    expect(p.attackPhase).toBe('active');
    p.requestDodge('left');
    expect(p.dodgePhase).toBe('none');
  });

  test('the chain still times out if you stop, and a hit taken breaks it', () => {
    const p = fresh();
    p.pressAttack();
    run(p, 0.3, m);
    expect(p.weaponHud.kind === 'chain' && p.weaponHud.live).toBe(true);
    run(p, 1.2, m);
    p.pressAttack();
    expect(p.currentHit.step).toBe(0);
    run(p, 0.12, m);
    p.interrupt();
    run(p, 0.5, m);
    p.pressAttack();
    expect(p.currentHit.step).toBe(0);
  });

  test('sword & shield and great sword cancel only late in their recovery', () => {
    for (const [w, frac] of [['sword', 0.4], ['greatsword', 0.6]] as [WeaponType, number][]) {
      const p = makePlayer(w);
      p.teleport(0, 1.0);
      p.pressAttack();
      p.releaseAttack();
      const st = WEAPON_CLASSES[w].steps[0];
      run(p, st.windup + st.active + st.recovery * (frac - 0.15), m);
      expect(p.attackPhase).toBe('recovery');
      p.requestDodge('left');
      expect(p.dodgePhase, `${w} too early`).toBe('none');
      run(p, st.recovery * 0.3, m);
      p.requestDodge('left');
      expect(p.dodgePhase, `${w} late enough`).not.toBe('none');
    }
  });

  test('dodge-cancel strictness reads per class: daggers and bow free, great sword strictest', () => {
    const r = (c: WeaponType) => WEAPON_CLASSES[c].dodgeCancel.recovery;
    expect(r('dagger')).toBe(0);
    expect(r('bow')).toBe(0);
    expect(r('whip')).toBeGreaterThan(r('dagger'));
    expect(r('spear')).toBeGreaterThan(r('whip'));
    expect(r('sword')).toBeGreaterThan(r('spear'));
    expect(r('greatsword')).toBeGreaterThan(r('sword'));
  });
});

describe('weapon mechanics', () => {
  const m = wolfBody(0, 4, Math.PI);

  test('sword & shield Riposte: hold raises the guard, a perfect block opens the window, the next slash is empowered', () => {
    const W = WEAPON_CLASSES.sword;
    const M = W.mechanic as { kind: 'riposte'; perfect: number; riposteMult: number; holdToGuard: number };
    const p = makePlayer('sword');
    p.teleport(0, 1.0);
    // a quick tap still attacks
    p.pressAttack();
    p.releaseAttack();
    run(p, 0.06, m);
    expect(p.attackPhase).toBe('windup');
    run(p, 1, m);
    // a hold raises the guard; the perfect-block window drains
    p.pressAttack();
    run(p, M.holdToGuard + 0.02, m);
    expect(p.guarding).toBe(true);
    expect(p.guardT).toBeGreaterThan(0);
    expect(p.weaponHud.kind === 'guard' && p.weaponHud.perfect).toBeGreaterThan(0.5);
    run(p, M.perfect + 0.05, m);
    expect(p.weaponHud.kind === 'guard' && p.weaponHud.perfect).toBe(0);
    // dodging drops the shield (and releasing the button keeps it down)
    p.requestDodge('left');
    expect(p.guarding).toBe(false);
    run(p, 0.7, m);
    p.releaseAttack();
    run(p, 0.1, m);
    expect(p.guarding).toBe(false);
    // a PERFECT BLOCK opens the Riposte window; the next slash is empowered
    p.perfectBlocked();
    expect(p.weaponHud.kind === 'guard' && p.weaponHud.riposte).toBeGreaterThan(0);
    p.pressAttack();
    p.releaseAttack();
    expect(p.currentHit.label).toBe('RIPOSTE');
    expect(p.currentHit.dmgMult).toBeCloseTo(W.steps[0].dmgMult * M.riposteMult, 5);
    run(p, 2.1, m); // the window drains
    expect(p.weaponHud.kind === 'guard' && p.weaponHud.riposte).toBe(0);
  });

  test('a hit taken ends the Riposte window and the lash rhythm', () => {
    const p = makePlayer('sword');
    p.perfectBlocked();
    p.interrupt();
    expect(p.riposteT).toBe(0);
  });

  test('great sword Tempering: release right after MAX CHARGE for a bonus, hold on and it is wasted', () => {
    const W = WEAPON_CLASSES.greatsword;
    const maxT = W.charge!.levels[1].time;
    const bonus = (W.mechanic.kind === 'temper' && W.mechanic.bonus) || 1;
    const charge = (extra: number) => {
      const p = makePlayer('greatsword');
      p.teleport(0, 1.0);
      p.pressAttack();
      run(p, maxT + extra, m);
      expect(p.attackPhase).toBe('charge');
      p.releaseAttack();
      return p.currentHit;
    };
    const tempered = charge(0.1);
    expect(tempered.label).toBe('TEMPERED');
    expect(tempered.dmgMult).toBeCloseTo(W.charge!.levels[1].dmgMult * bonus, 5);
    const late = charge(0.5);
    expect(late.label).toBe('MAX CHARGE');
    expect(late.dmgMult).toBeCloseTo(W.charge!.levels[1].dmgMult, 5);
  });

  test('HUD state: the great sword shows a sweet spot only right after max charge', () => {
    const W = WEAPON_CLASSES.greatsword;
    const p = makePlayer('greatsword');
    p.teleport(0, 1.0);
    p.pressAttack();
    run(p, W.charge!.levels[0].time + 0.05, m);
    let h = p.weaponHud;
    expect(h.kind === 'temper' && h.level).toBe(0);
    expect(h.kind === 'temper' && h.sweet).toBe(-1);
    run(p, W.charge!.levels[1].time - W.charge!.levels[0].time + 0.02, m);
    h = p.weaponHud;
    expect(h.kind === 'temper' && h.sweet).toBeGreaterThan(0.5);
    run(p, 0.35, m);
    h = p.weaponHud;
    expect(h.kind === 'temper' && h.sweet).toBe(0);
  });

  test('spear Counter-Thrust: while the counter window is open the thrust leaps in with extra reach', () => {
    const W = WEAPON_CLASSES.spear;
    const M = W.mechanic as { kind: 'skewer'; lungeBonus: number; rangeBonus: number };
    const p = makePlayer('spear');
    p.teleport(0, 1.0);
    expect(p.weaponHud.kind === 'skewer' && p.weaponHud.ready).toBe(false);
    p.setCounterGlow(true); // the counter window opened (a perfect dodge)
    expect(p.weaponHud.kind === 'skewer' && p.weaponHud.ready).toBe(true);
    p.pressAttack();
    expect(p.swingSkewer).toBe(true);
    expect(p.currentHit.label).toBe('COUNTER-THRUST');
    expect(p.currentHit.range).toBeCloseTo(W.steps[0].range + M.rangeBonus, 5);
    expect(p.currentHit.dmgMult).toBeCloseTo(W.steps[0].dmgMult, 5); // the x2 lands in Game's counter logic
    run(p, 1, m);
    p.setCounterGlow(false);
    p.pressAttack();
    expect(p.swingSkewer).toBe(false); // window closed: a plain thrust again
    expect(p.currentHit.label).toBe('');
  });

  test('chain whip Snare: every third landed lash trips, misses and hits taken reset the rhythm', () => {
    const W = WEAPON_CLASSES.whip;
    const M = W.mechanic as { kind: 'snare'; every: number; root: number };
    const p = makePlayer('whip');
    p.teleport(0, 1.0);
    expect(p.weaponHud.kind === 'snare' && p.weaponHud.count).toBe(0);
    p.hitConnected();
    p.hitConnected();
    expect(p.snareCount).toBe(2); // two lashes in a row: the NEXT one snares
    p.pressAttack();
    expect(p.swingSnare).toBe(true);
    expect(p.currentHit.label).toBe('SNARING LASH');
    p.hitConnected(); // the snare lands
    expect(p.snareCount).toBe(0); // and the count restarts
    p.hitConnected();
    p.attackMissed(); // a whiff breaks the rhythm
    expect(p.snareCount).toBe(0);
    p.hitConnected();
    expect(p.snareCount).toBe(1);
    p.interrupt(); // taking a hit breaks it too
    expect(p.snareCount).toBe(0);
    expect(M.every).toBe(3);
    expect(M.root).toBeGreaterThan(0.5);
  });

  test('longbow: tap = quick shot, hold = draw with two levels; the HUD shows the draw bar', () => {
    const W = WEAPON_CLASSES.bow;
    const p = makePlayer('bow');
    p.teleport(0, -9); // far away: a ranged weapon fires from where it stands
    p.pressAttack();
    p.releaseAttack();
    run(p, 0.05, m);
    expect(p.attackPhase).toBe('windup');
    run(p, 1, m);
    expect(p.currentHit.label).toBe('');
    expect(p.currentHit.dmgMult).toBeCloseTo(W.steps[0].dmgMult, 5);
    // hold to DRAWN (the hold ramps the charge: 0.6s held ≙ half the full-draw bar)
    p.pressAttack();
    run(p, W.charge!.levels[0].time + 0.05, m);
    expect(p.attackPhase).toBe('charge');
    expect(p.weaponHud.kind === 'draw' && p.weaponHud.charge).toBeGreaterThan(0.5);
    expect(p.weaponHud.kind === 'draw' && p.weaponHud.level).toBe(0);
    p.releaseAttack();
    expect(p.currentHit.label).toBe('DRAWN');
    expect(p.currentHit.dmgMult).toBeCloseTo(W.charge!.levels[0].dmgMult, 5);
    expect(p.attackReleaseLevel).toBe(0);
    run(p, 1.2, m);
    // hold through to FULL DRAW
    p.pressAttack();
    run(p, W.charge!.levels[1].time + 0.05, m);
    expect(p.weaponHud.kind === 'draw' && p.weaponHud.level).toBe(1);
    p.releaseAttack();
    expect(p.currentHit.label).toBe('FULL DRAW');
    expect(p.attackReleaseLevel).toBe(1);
    // a draw dissolves if you dodge
    run(p, 1.2, m);
    p.pressAttack();
    run(p, 0.4, m);
    p.requestDodge('left');
    expect(p.attackPhase).not.toBe('charge');
  });
});

describe('monsters', () => {
  const makeEnemy = (id: string) => {
    const scene = new THREE.Scene();
    const audio = new Proxy({}, { get: () => () => undefined }) as never;
    const e = new Enemy(scene, new Telegraphs(scene), audio, () => 0);
    e.configure(ENEMIES.find((d) => d.id === id)!);
    e.reset(0, 0);
    return e;
  };

  test('windup progress follows the config timer exactly (what the glow, telegraph and pose all use)', () => {
    for (const [id, atk] of [['stonehide', 'maul'], ['fangmaw', 'pounce'], ['venomtail', 'stinger'], ['sawclaw', 'shear'], ['cinderdrake', 'sweep'], ['stormdrake', 'spark_spit']] as const) {
      const e = makeEnemy(id);
      const player = new THREE.Vector3(0, 0, 3);
      e.forceAttack(atk, player);
      const total = CONFIG.attacks[atk].windup * e.def.windupMult;
      let t = 0;
      while (t < total * 0.5) { e.update(DT, player); t += DT; }
      expect(e.state).toBe('windup');
      expect(e.windupProgress, id).toBeCloseTo(0.5, 1);
      while (t < total * 0.98) { e.update(DT, player); t += DT; }
      expect(e.state).toBe('windup');
      while (t < total + 0.05) { e.update(DT, player); t += DT; }
      expect(e.state).not.toBe('windup');
    }
  });

  test('monsters WALK: the gait phase advances with the distance travelled, and the legs swing', () => {
    for (const d of ENEMIES) {
      const e = makeEnemy(d.id);
      const player = new THREE.Vector3(0, 0, 11); // far away: it must walk toward the player
      let dist = 0;
      let last = e.pos.clone();
      let maxLeg = 0;
      for (let t = 0; t < 2.2; t += DT) {
        e.update(DT, player);
        dist += Math.hypot(e.pos.x - last.x, e.pos.z - last.z);
        last = e.pos.clone();
        (e as unknown as { rig: { root: THREE.Object3D } }).rig.root.traverse((o) => { maxLeg = Math.max(maxLeg, Math.abs(o.rotation.x)); });
      }
      expect(dist, d.id).toBeGreaterThan(1.5);
      const cycles = e.gaitPhase / (Math.PI * 2);
      const expected = dist / d.gait.stride;
      expect(cycles, `${d.id} gait cycles vs distance`).toBeGreaterThan(expected * 0.55);
      expect(cycles, `${d.id} gait cycles vs distance`).toBeLessThan(expected * 1.2);
      expect(maxLeg, `${d.id} legs swing`).toBeGreaterThan(0.2);
    }
  });

  test('the whip\'s Snare roots a monster: no repositioning while tangled, walking resumes after', () => {
    const makeEnemy = (id: string) => {
      const scene = new THREE.Scene();
      const audio = new Proxy({}, { get: () => () => undefined }) as never;
      const e = new Enemy(scene, new Telegraphs(scene), audio, () => 0);
      e.configure(ENEMIES.find((d) => d.id === id)!);
      e.reset(0, 0);
      return e;
    };
    const e = makeEnemy('fangmaw');
    const player = new THREE.Vector3(0, 0, 11);
    const dist = (a: THREE.Vector3, b: THREE.Vector3) => Math.hypot(a.x - b.x, a.z - b.z);
    for (let t = 0; t < 1.2; t += DT) e.update(DT, player); // walk toward the player
    const before = e.pos.clone();
    e.tangle(0.9);
    for (let t = 0; t < 0.6; t += DT) e.update(DT, player);
    expect(dist(e.pos, before)).toBeLessThan(0.05); // tangled: it cannot circle or close in
    for (let t = 0; t < 1.4; t += DT) e.update(DT, player); // the snare wears off
    expect(dist(e.pos, before)).toBeGreaterThan(0.5); // it walks again
  });

  test('monsters stand still without skating: no gait while attacking', () => {
    const e = makeEnemy('stonehide');
    const player = new THREE.Vector3(0, 0, 3);
    e.forceAttack('slam', player);
    const phase = e.gaitPhase;
    for (let t = 0; t < 1; t += DT) e.update(DT, player);
    expect(e.gaitPhase - phase).toBeLessThan(0.5);
  });

  test('circling monsters turn into their direction of travel instead of crab-sliding', () => {
    const e = makeEnemy('fangmaw');
    const player = new THREE.Vector3(0, 0, 4.4); // inside the preferred band: it circles
    let maxOff = 0;
    for (let t = 0; t < 4; t += DT) {
      e.update(DT, player);
      if (t < 1.2) continue; // let it turn to face the player after spawning
      if (e.state !== 'idle' && e.state !== 'position') continue; // attacks aim and lunge on their own
      const toPlayer = Math.atan2(player.x - e.pos.x, player.z - e.pos.z);
      let d = e.heading - toPlayer;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      maxOff = Math.max(maxOff, Math.abs(d));
    }
    expect(maxOff).toBeGreaterThan(0.2); // body angled along its path
    expect(maxOff).toBeLessThan(1.1); // but never turning its back on the player
  });
});

describe('upgrade flow + persistence', () => {
  beforeEach(() => localStorage.clear());

  test('upgrading spends exactly the listed materials, raises the level and the loadout', () => {
    const pr = new Profile();
    const g = GEAR.find((x) => x.id === 'iron_blade')!;
    expect(pr.canUpgrade(g)).toBe(false);
    pr.giveAll(50);
    const cost = upgradeCost(g, 1);
    const before = Object.fromEntries(Object.keys(cost).map((p) => [p, pr.partCount(p)]));
    expect(pr.upgrade(g.id)).toBe(true);
    expect(pr.gearLevel(g.id)).toBe(1);
    for (const [p, n] of Object.entries(cost)) expect(pr.partCount(p)).toBe(before[p] - n);
    expect(pr.loadout().damage).toBeCloseTo(10.5, 5);
  });

  test('can reach level 20 and then stops; level 20 doubles the weapon', () => {
    const pr = new Profile();
    pr.giveAll(999);
    const g = GEAR.find((x) => x.id === 'iron_blade')!;
    for (let i = 0; i < 25; i++) pr.upgrade(g.id);
    expect(pr.gearLevel(g.id)).toBe(MAX_LEVEL);
    expect(pr.nextUpgradeCost(g)).toBeNull();
    expect(pr.loadout().damage).toBeCloseTo(20, 5);
  });

  test('armor upgrades raise skill levels and unlock new skills', () => {
    const pr = new Profile();
    pr.unlockAll();
    pr.giveAll(999);
    const g = GEAR.find((x) => x.id === 'fangmaw_chest')!;
    pr.equip('chest', g.id);
    const total = () => Object.values(pr.loadout().skillPoints).reduce((a, b) => a + b, 0);
    const base = total();
    for (let i = 0; i < 20; i++) pr.upgrade(g.id);
    expect(total()).toBe(base + 5);
    const skillsNow = Object.entries(pr.loadout().skillPoints).filter(([, n]) => n > 0).length;
    expect(skillsNow).toBeGreaterThanOrEqual(Object.keys(g.skills!).length + 1); // at least one new skill
  });

  test('levels survive a reload; unowned gear cannot be upgraded; reset clears them', () => {
    const a = new Profile();
    a.unlockAll();
    a.giveAll(99);
    expect(a.upgrade('flame_blade')).toBe(true);
    const b = new Profile();
    expect(b.gearLevel('flame_blade')).toBe(1);
    const c = new Profile();
    expect(c.upgrade('magma_greatsword')).toBe(true);
    const fresh = new Profile();
    fresh.reset();
    expect(fresh.upgrade('magma_greatsword')).toBe(false);
    expect(new Profile().gearLevel('flame_blade')).toBe(0);
  });

  test('dev cheat maxes every owned piece', () => {
    const pr = new Profile();
    pr.unlockAll();
    pr.maxLevels();
    for (const g of GEAR) expect(pr.gearLevel(g.id)).toBe(MAX_LEVEL);
  });
});
