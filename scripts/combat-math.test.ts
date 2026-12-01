/// <reference types="bun-types" />
/**
 * Pure combat-logic unit tests (run with `bun test`).
 * Covers hitbox math, perfect-dodge resolution, dodge direction mapping,
 * and the dodge velocity profile.
 */
import { describe, expect, test } from 'bun:test';
import {
  angleDelta,
  dist2D,
  dodgeDirFromKey,
  dodgeDirFromScreen,
  dodgeSpeedAt,
  meleeInRange,
  pointInArc,
  pointInCircle,
  pointInLunge,
  pointSegDist,
  resolveAttackOverlap,
} from '../src/game/combat-math';

describe('angle helpers', () => {
  test('angleDelta wraps correctly', () => {
    expect(angleDelta(Math.PI * 1.75, -Math.PI * 0.75)).toBeCloseTo(Math.PI / 2, 5);
    expect(angleDelta(0, Math.PI * 2)).toBeCloseTo(0, 5);
    expect(angleDelta(0.3, -0.3)).toBeCloseTo(0.6, 5);
  });
});

describe('arc hitbox (Horizontal Sweep)', () => {
  const spanHalf = (175 * Math.PI) / 180 / 2;
  // enemy at origin facing +Z (heading 0)
  test('hit in front inside radius', () => {
    expect(pointInArc(0, 2.5, 0.42, 0, 0, 0, 3.3, spanHalf)).toBe(true);
  });
  test('hit at the side edge of a 175-degree arc', () => {
    expect(pointInArc(2.9, 0.3, 0.42, 0, 0, 0, 3.3, spanHalf)).toBe(true);
  });
  test('miss when behind (outside span)', () => {
    expect(pointInArc(0, -2.5, 0.42, 0, 0, 0, 3.3, spanHalf)).toBe(false);
  });
  test('miss when out of radius', () => {
    expect(pointInArc(0, 3.9, 0.42, 0, 0, 0, 3.3, spanHalf)).toBe(false);
  });
  test('respects heading rotation', () => {
    // enemy facing +X (heading = pi/2): a point near the rear (-X side) is outside the 175deg arc
    expect(pointInArc(0.3, 2.9, 0.42, 0, 0, Math.PI / 2, 3.3, spanHalf)).toBe(true);
    expect(pointInArc(-2.9, 0.3, 0.42, 0, 0, Math.PI / 2, 3.3, spanHalf)).toBe(false);
  });
});

describe('segment & lunge hitbox (Forward Strike)', () => {
  test('pointSegDist basic', () => {
    expect(pointSegDist(0, 1, 0, 0, 0, 2)).toBeCloseTo(0, 5); // on the segment
    expect(pointSegDist(0, -1, 0, 0, 0, 2)).toBeCloseTo(1, 5); // behind the start
    expect(pointSegDist(3, 0, 0, 0, 0, 2)).toBeCloseTo(3, 5); // far off to the side
  });
  test('lunge sweeps through the player', () => {
    // nose travels z=0 -> z=4, player circle at z=2, radius 1.25 + 0.42
    expect(pointInLunge(0, 2, 0.42, 0, 0, 0, 4, 1.25)).toBe(true);
  });
  test('lunge misses a player off to the side', () => {
    expect(pointInLunge(2.5, 2, 0.42, 0, 0, 0, 4, 1.25)).toBe(false);
  });
  test('lunge does not hit behind the start', () => {
    expect(pointInLunge(0, -2, 0.42, 0, 0, 0, 4, 1.25)).toBe(false);
  });
});

describe('circle hitbox (Ground Slam)', () => {
  test('overlap inside AoE', () => {
    expect(pointInCircle(3.5, 0, 0.42, 0, 0, 4.15)).toBe(true);
  });
  test('edge case counts as hit', () => {
    expect(pointInCircle(0, 4.15, 0.42, 0, 0, 4.15)).toBe(true);
  });
  test('miss outside AoE', () => {
    expect(pointInCircle(4.8, 0, 0.42, 0, 0, 4.15)).toBe(false);
  });
});

describe('player melee range', () => {
  test('in range includes enemy radius', () => {
    expect(meleeInRange(0, 0, 0, 2.9, 2.45, 0.62)).toBe(true);
    expect(meleeInRange(0, 0, 0, 3.2, 2.45, 0.62)).toBe(false);
  });
});

describe('perfect dodge resolution (pure core)', () => {
  test('overlap + i-frames = perfect', () => {
    expect(resolveAttackOverlap(true, true, false)).toBe('perfect');
  });
  test('overlap without i-frames = hit', () => {
    expect(resolveAttackOverlap(true, false, false)).toBe('hit');
  });
  test('no overlap = miss regardless of i-frames', () => {
    expect(resolveAttackOverlap(false, true, false)).toBe('miss');
    expect(resolveAttackOverlap(false, false, false)).toBe('miss');
  });
  test('already-resolved attack cannot perfect or hit again', () => {
    expect(resolveAttackOverlap(true, true, true)).toBe('miss');
    expect(resolveAttackOverlap(true, false, true)).toBe('miss');
  });
});

describe('dodge direction mapping (camera-relative WASD)', () => {
  test('camera facing +Z (toward enemy at +Z)', () => {
    expect(dodgeDirFromKey('forward', 0, 1)).toEqual({ x: 0, z: 1 });
    expect(dodgeDirFromKey('back', 0, 1)).toEqual({ x: 0, z: -1 });
    // looking down +Z, the camera's right hand points to -X
    expect(dodgeDirFromKey('left', 0, 1)).toEqual({ x: 1, z: 0 });
    expect(dodgeDirFromKey('right', 0, 1)).toEqual({ x: -1, z: 0 });
  });
  test('camera facing -Z (default three.js view): right is +X', () => {
    expect(dodgeDirFromKey('right', 0, -1)).toEqual({ x: 1, z: 0 });
    expect(dodgeDirFromKey('left', 0, -1)).toEqual({ x: -1, z: 0 });
  });
  test('camera facing +X (east): right hand points to +Z', () => {
    expect(dodgeDirFromKey('forward', 1, 0)).toEqual({ x: 1, z: 0 });
    expect(dodgeDirFromKey('right', 1, 0)).toEqual({ x: 0, z: 1 });
    expect(dodgeDirFromKey('left', 1, 0)).toEqual({ x: 0, z: -1 });
  });
});

describe('swipe -> dodge direction (screen space)', () => {
  test('swipe up = forward, down = back, right/left = camera right/left', () => {
    // camera facing +Z: right is -X
    expect(dodgeDirFromScreen(0, -50, 0, 1)).toEqual({ x: 0, z: 1 });
    expect(dodgeDirFromScreen(0, 50, 0, 1)).toEqual({ x: 0, z: -1 });
    expect(dodgeDirFromScreen(50, 0, 0, 1)).toEqual({ x: -1, z: 0 });
    expect(dodgeDirFromScreen(-50, 0, 0, 1)).toEqual({ x: 1, z: 0 });
  });
  test('swipe is consistent with the matching WASD key at any camera heading', () => {
    for (const [fx, fz] of [[0, 1], [1, 0], [0, -1], [-0.6, 0.8]]) {
      const k = dodgeDirFromKey('right', fx, fz);
      const w = dodgeDirFromScreen(10, 0, fx, fz);
      expect(w.x).toBeCloseTo(k.x, 6);
      expect(w.z).toBeCloseTo(k.z, 6);
    }
  });
});

describe('dodge velocity profile', () => {
  const cfg = { startup: 0.07, active: 0.2, recovery: 0.16, distance: 4.4 };
  test('displacement integrates to roughly the configured distance', () => {
    let x = 0;
    const dt = 1 / 240;
    const step = (phase: 'startup' | 'active' | 'recovery', t: number) => {
      // integrate each phase at dt
      let local = 0;
      while (local < t) {
        x += dodgeSpeedAt(phase, local, cfg) * dt;
        local += dt;
      }
    };
    step('startup', cfg.startup);
    step('active', cfg.active);
    step('recovery', cfg.recovery);
    expect(Math.abs(x - cfg.distance)).toBeLessThan(cfg.distance * 0.12); // within 12%
  });
  test('active phase is the fastest, recovery decays to zero', () => {
    const peak = dodgeSpeedAt('active', 0, cfg);
    expect(peak).toBeGreaterThan(dodgeSpeedAt('startup', 0, cfg));
    expect(dodgeSpeedAt('recovery', cfg.recovery, cfg)).toBeCloseTo(0, 5);
  });
});

describe('dist2D sanity', () => {
  test('euclidean distance', () => {
    expect(dist2D(0, 0, 3, 4)).toBeCloseTo(5, 5);
  });
});
