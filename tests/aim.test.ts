import { describe, expect, it } from 'vitest';
import { deviceLook } from '../src/game/aim';

describe('gyro aim', () => {
  it('upright phone looks level; alpha turns left; beta tilts up', () => {
    expect(deviceLook(0, 90, 0).pitch).toBeCloseTo(0);
    expect(deviceLook(10, 90, 0).yaw - deviceLook(0, 90, 0).yaw).toBeCloseTo(Math.PI / 18);
    expect(deviceLook(0, 100, 0).pitch).toBeCloseTo(Math.PI / 18);
  });
  it('works in landscape', () => {
    expect(deviceLook(90, 0, -90).pitch).toBeCloseTo(0);
  });
});
