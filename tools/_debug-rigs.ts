/**
 * Geometry sanity sweep (dev tool, run with: npx vite-node tools/_debug-rigs.ts).
 * Walks every species rig through every state + attack pose and checks that no mesh sinks
 * under the floor, nothing goes NaN and nothing grows absurdly large.
 */
import * as THREE from 'three';
import { ENEMIES } from '../src/game/data';
import { buildRig, type RigPose } from '../src/game/creatures';
import { CONFIG, type AttackConfig } from '../src/game/config';

const attacks = CONFIG.attacks as Record<string, AttackConfig>;

for (const e of ENEMIES) {
  const rig = buildRig(e);
  const frames: RigPose[] = [];
  const push = (state: string, attackId: string | null, w = 1, a = 1, r = 1) =>
    frames.push({ t: 0.4, dt: 1 / 30, state, attackId, windupP: w, activeP: a, recoverP: r, moving: 1, gait: 2.2, burrowP: 0, glow: 0, glowColor: 0xff2418 });
  push('idle', null);
  push('position', null);
  for (const atk of Object.keys(attacks)) {
    if (atk === 'burrow') continue; // sinks underground by design (burrowed flag hides the model)
    push('windup', atk);
    push('active', atk);
    push('recovery', atk);
  }
  push('staggered', null);
  push('paralyzed', null);

  let minY = Infinity, maxY = -Infinity, maxX = 0, worst = '', bad = 0;
  for (const p of frames) {
    for (let k = 0; k < 6; k++) rig.update({ ...p, t: p.t + k * 0.01 });
    rig.root.updateMatrixWorld(true);
    rig.root.traverse((o) => {
      if (!(o as THREE.Mesh).isMesh) return;
      const pos = o.getWorldPosition(new THREE.Vector3());
      if (!Number.isFinite(pos.x + pos.y + pos.z)) { bad++; worst = `${p.state}/${p.attackId}: NaN at ${o.name}`; return; }
      const scale = o.getWorldScale(new THREE.Vector3());
      if (scale.x > 6 || !Number.isFinite(scale.x)) { bad++; worst = `${p.state}/${p.attackId}: bad scale ${scale.x}`; }
      if (pos.y < minY) { minY = pos.y; worst = `${p.state}/${p.attackId}: y=${pos.y.toFixed(2)}`; }
      if (pos.y > maxY) maxY = pos.y;
      maxX = Math.max(maxX, Math.abs(pos.x));
    });
  }
  const status = bad === 0 && minY > -0.12 ? 'OK  ' : 'FAIL';
  console.log(`${status} ${e.id.padEnd(12)} minY=${minY.toFixed(2)} maxY=${maxY.toFixed(2)} halfWidth=${maxX.toFixed(2)} ${bad ? '→ ' + worst : ''}`);
  rig.dispose();
}
console.log('done');
