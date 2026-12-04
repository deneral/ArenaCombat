import * as THREE from 'three';
import { Enemy } from '../src/game/enemy';
import { Player } from '../src/game/player';
import { Profile } from '../src/game/profile';
import { ENEMIES, GEAR, PARTS } from '../src/game/data';
import { CONFIG } from '../src/game/config';
(globalThis as any).localStorage = { getItem: () => null, setItem: () => {}, clear: () => {} };
const noop = new Proxy({}, { get: () => () => {} }) as any;
let now = 0;
import { expect, test } from 'vitest';
const ok = (c: boolean, m: string) => { expect(c, m).toBe(true); };

test('gameplay rules: aim lock, chains, burrow, weapons, charge, auto-approach, drops, gear rules', () => {
// ---- aim lock for every monster & attack
for (const def of ENEMIES) {
  for (const a of def.attacks) {
    const e = new Enemy(new THREE.Scene(), noop, noop, () => now);
    e.configure(def); e.reset(0, 5);
    const p = new THREE.Vector3(3, 0, 0);
    e.forceAttack(a.id, p);
    const locked = e.lockedTarget.clone(); const aim = e.aimDir.clone();
    for (let i = 0; i < 12; i++) { p.set(-4 + i * 0.7, 0, -3); now += 0.02; e.update(0.02, p); } // player moves away
    ok(e.lockedTarget.distanceTo(locked) < 1e-6 && e.aimDir.distanceTo(aim) < 1e-6, `${def.id}/${a.id}: aim locked at windup start`);
    // run to active, check hitbox
    let guard = 0; while (e.state === 'windup' && guard++ < 400) { now += 0.02; e.update(0.02, p); }
    const hb = e.getHitbox();
    ok(!!hb, `${def.id}/${a.id}: hitbox exists when active (${hb?.type})`);
    if (hb && hb.type === 'circle' && e.attackDef?.center === 'target') ok(Math.hypot(hb.cx! - locked.x, hb.cz! - locked.z) < 1e-6, `${def.id}/${a.id}: circle on locked player spot`);
  }
}
// ---- chain
{
  const e = new Enemy(new THREE.Scene(), noop, noop, () => now); e.configure(ENEMIES[0]); e.reset(0, 3);
  const p = new THREE.Vector3(0, 0, 0.8);
  const seen = new Set<string>(); 
  for (let k = 0; k < 40; k++) { e.reset(0,3); e.forceAttack('rend', p); for (let i = 0; i < 300; i++) { now += 0.02; e.update(0.02, p); if (e.attackId) seen.add(e.attackId);} }
  ok(seen.has('rend_b'), 'rend chains into rend_b');
}
// ---- burrow: untargetable then erupts at target
{
  const e = new Enemy(new THREE.Scene(), noop, noop, () => now); e.configure(ENEMIES[2]); e.reset(0, 6);
  const p = new THREE.Vector3(2, 0, -2); e.forceAttack('burrow', p);
  let hid = false; while (e.state === 'windup') { now += 0.02; e.update(0.02, p); if (e.burrowed) hid = true; }
  ok(hid, 'burrow: hidden during windup'); ok(!e.burrowed && Math.hypot(e.pos.x - 2, e.pos.z + 2) < 0.01, 'burrow: erupts at locked spot');
}
// ---- AI picks attacks by distance
{
  const e = new Enemy(new THREE.Scene(), noop, noop, () => now); e.configure(ENEMIES[1]); e.reset(0, 5);
  const seen = new Set<string>(); 
  for (let k = 0; k < 60; k++) { e.reset(0, 8); e.update(0.016, new THREE.Vector3(0,0,0)); now += 5; for (let i=0;i<400;i++){ now+=0.02; e.update(0.02,new THREE.Vector3(0,0,0)); if(e.attackId) seen.add(e.attackId);} }
  ok(seen.has('boulder') || seen.has('hammer') || seen.has('slam'), 'golem AI attacks: ' + [...seen].join(','));
}
// ---- player weapons
const cam: any = { forwardXZ: (v: THREE.Vector2) => v.set(0, 1) };
const mkP = (w: any) => { const p = new Player(new THREE.Scene(), noop, cam, { onAttackActive: () => hits.push(p.currentHit.step), onDodgeStart() {}, onInvulnChange() {} }); p.setWeapon(w); p.reset(0, -5.5); return p; };
let hits: number[] = [];
const run = (p: Player, t: number, ep: THREE.Vector3) => { for (let i = 0; i < t / 0.01; i++) p.update(0.01, ep, 0.62); };
{
  const ep = new THREE.Vector3(0, 0, 5.5);
  const p = mkP('sword'); const d0 = p.pos.z; p.pressAttack(); run(p, 0.5, ep);
  ok(p.pos.z > d0 + 2 && hits.length === 1, `auto-approach: moved ${(p.pos.z - d0).toFixed(1)}m toward enemy and hit (sword)`);
  const dist = Math.hypot(p.pos.z - ep.z); ok(dist < 2.45 + 0.62 + 0.8, `ended in reach (dist ${dist.toFixed(2)})`);
}
{
  hits = []; const ep = new THREE.Vector3(0, 0, -4.0); const p = mkP('dagger');
  for (let i = 0; i < 6; i++) { p.pressAttack(); run(p, 0.2, ep); }
  run(p, 0.6, ep);
  ok(hits.length >= 4 && hits.slice(0, 4).join() === '0,1,2,3', `dagger combo steps: ${hits.join(',')}`);
  hits = []; run(p, 0.8, ep); p.pressAttack(); run(p, 0.3, ep); ok(hits[0] === 0, 'dagger combo resets after the window');
}
{
  hits = []; const ep = new THREE.Vector3(0, 0, -3.5); const p = mkP('greatsword');
  p.pressAttack(); run(p, 0.1, ep); p.releaseAttack(); run(p, 1.2, ep);
  ok(hits.length === 1 && p.currentHit.label === '' && Math.abs(p.currentHit.dmgMult - 1.9) < 1e-9, 'greatsword tap = normal heavy swing x1.9');
  hits = []; p.pressAttack(); run(p, 0.7, ep); ok(p.attackPhase === 'charge', 'greatsword hold -> charging'); p.releaseAttack(); run(p, 0.3, ep);
  ok(p.currentHit.label === 'CHARGED' && p.currentHit.dmgMult > 2.5, `charged hit: ${p.currentHit.label} x${p.currentHit.dmgMult}`);
  run(p, 1.5, ep); hits = []; p.pressAttack(); run(p, 1.5, ep); p.releaseAttack(); run(p, 0.3, ep);
  ok(p.currentHit.label === 'MAX CHARGE' && p.currentHit.dmgMult === 4, `max charge: x${p.currentHit.dmgMult}`);
  run(p, 1.5, ep); p.pressAttack(); run(p, 0.5, ep); p.requestDodge('left'); run(p, 0.02, ep);
  ok(p.attackPhase === 'none' && p.dodgePhase !== 'none', 'dodge cancels a charge');
}
// ---- drops
{
  const pr = new Profile(); const tally: Record<string, number> = {}; let legendaries = 0, shared = 0, total = 0; const N = 20000;
  for (let k = 0; k < N; k++) for (const d of pr.rollDrops('fangmaw')) { tally[d.rarity] = (tally[d.rarity] ?? 0) + 1; total++; if (d.rarity === 'legendary') legendaries++; }
  console.log('rarity counts per', N, 'kills:', tally);
  ok((tally.common ?? 0) > (tally.uncommon ?? 0) && (tally.uncommon ?? 0) > (tally.rare ?? 0) && (tally.rare ?? 0) > (tally.epic ?? 0) && (tally.epic ?? 0) > (tally.legendary ?? 1e9) - 0, 'rarity ordering holds');
  const ids = new Set<string>(); for (let k = 0; k < 5000; k++) for (const d of pr.rollDrops('rockhide')) ids.add(d.part);
  ok(ids.has('granite_plate') && ids.has('iron_scrap') && !ids.has('wolf_pelt') && !ids.has('venom_sac'), 'drops are monster-specific + shared only');
}
// ---- every weapon recipe uses real parts; every gear has valid skills
ok(GEAR.every(g => Object.keys(g.cost).every(k => k in PARTS)), 'all recipes reference real materials');
ok(GEAR.filter(g => g.slot !== 'weapon').every(g => { const n = Object.keys(g.skills ?? {}).length; return n >= 1 && n <= 3; }), 'armor/trinkets have 1-3 skills');
ok(GEAR.filter(g => g.slot === 'weapon').every(g => !g.skills && !(g.element && g.status) && g.wtype), 'weapons: raw + (element XOR status), no skills');
console.log('weapons by class:', ['sword','dagger','greatsword'].map(c => c + '=' + GEAR.filter(g => g.wtype === c).length).join(' '));

});
