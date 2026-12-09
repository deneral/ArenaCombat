import * as THREE from 'three';
import { describe, expect, test } from 'vitest';
import { buildRig } from '../src/game/creatures';
import { ENEMIES } from '../src/game/data';
import { circleGap } from '../src/game/combat-math';

describe('monster collision bodies', () => {
  for (const e of ENEMIES) {
    test(`${e.id}: body circles cover the visible model footprint`, () => {
      const rig = buildRig(e.model, e.color, e.glow);
      rig.root.updateMatrixWorld(true);
      // only geometry that reaches the ground can be bumped into (the scorpion's tail arches 4m overhead)
      const box = new THREE.Box3();
      rig.root.traverse((o) => {
        if (!(o as THREE.Mesh).isMesh) return;
        const b = new THREE.Box3().setFromObject(o);
        if (b.min.y < 1.5) box.union(b);
      });
      const circles = e.body.map((b) => ({ x: b.x, z: b.z, r: b.r }));
      // extreme points of the footprint (nose, tail, both sides): the body must reach within 0.5m of each
      const probes: [number, number][] = [[0, box.max.z], [0, box.min.z], [box.max.x, 0.2], [box.min.x, 0.2]];
      for (const [x, z] of probes) {
        expect(circleGap(x, z, circles).gap, `${e.id} probe ${x.toFixed(2)},${z.toFixed(2)}`).toBeLessThan(0.5);
      }
      // and it is not wildly bigger than the model
      for (const c of circles) {
        expect(c.x + c.r).toBeLessThan(box.max.x + 0.3);
        expect(c.x - c.r).toBeGreaterThan(box.min.x - 0.3);
        expect(c.z + c.r).toBeLessThan(box.max.z + 0.3);
        expect(c.z - c.r).toBeGreaterThan(box.min.z - 0.3);
      }
      rig.dispose();
    });

    test(`${e.id}: walk cycle numbers are sane`, () => {
      expect(e.gait.stride).toBeGreaterThan(0.5);
      expect(e.gait.fullSpeed).toBeGreaterThan(0.5);
      expect(e.gait.fullSpeed).toBeLessThanOrEqual(e.ai.moveSpeed + 1);
    });
  }
});
