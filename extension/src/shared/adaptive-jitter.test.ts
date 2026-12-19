import { describe, expect, it } from 'vitest';
import { AdaptiveJitterController } from './adaptive-jitter';

describe('AdaptiveJitterController', () => {
  it('stays at 0ms in ultra mode regardless of loss', () => {
    const ctrl = new AdaptiveJitterController('ultra');
    expect(ctrl.update({ packetLossPct: 5, jitterMs: 40 })).toBe(0);
  });

  it('scales up on burst loss/jitter and steps down after clean seconds', () => {
    const ctrl = new AdaptiveJitterController('adaptive');
    expect(ctrl.getTargetMs()).toBe(0);

    expect(ctrl.update({ packetLossPct: 2.5, jitterMs: 8 })).toBe(22);

    for (let i = 0; i < 4; i++) {
      expect(ctrl.update({ packetLossPct: 0, jitterMs: 3 })).toBe(22);
    }
    expect(ctrl.update({ packetLossPct: 0, jitterMs: 3 })).toBe(10);

    for (let i = 0; i < 4; i++) {
      expect(ctrl.update({ packetLossPct: 0, jitterMs: 3 })).toBe(10);
    }
    expect(ctrl.update({ packetLossPct: 0, jitterMs: 3 })).toBe(0);
  });
});
