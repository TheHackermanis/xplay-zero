import type { LatencyMode } from './types';

export interface JitterTelemetry {
  packetLossPct: number;
  jitterMs: number;
}

export class AdaptiveJitterController {
  private mode: LatencyMode;
  private currentTargetMs: number;
  private cleanSeconds = 0;

  constructor(mode: LatencyMode) {
    this.mode = mode;
    this.currentTargetMs = this.initialTarget(mode);
  }

  private initialTarget(mode: LatencyMode): number {
    if (mode === 'stable') return 20;
    return 0;
  }

  setMode(mode: LatencyMode): number {
    this.mode = mode;
    this.cleanSeconds = 0;
    this.currentTargetMs = this.initialTarget(mode);
    return this.currentTargetMs;
  }

  getTargetMs(): number {
    return this.currentTargetMs;
  }

  update(sample: JitterTelemetry): number {
    if (this.mode === 'ultra') {
      this.currentTargetMs = 0;
      return 0;
    }

    if (this.mode === 'stable') {
      this.currentTargetMs = 20;
      return 20;
    }

    const loss = Math.max(0, sample.packetLossPct);
    const jitter = Math.max(0, sample.jitterMs);

    if (loss >= 2.0 || jitter >= 25) {
      this.cleanSeconds = 0;
      this.currentTargetMs = 22;
      return this.currentTargetMs;
    }

    if (loss >= 0.5 || jitter >= 12) {
      this.cleanSeconds = 0;
      if (this.currentTargetMs < 10) {
        this.currentTargetMs = 10;
      }
      return this.currentTargetMs;
    }

    this.cleanSeconds += 1;
    if (this.cleanSeconds >= 5 && this.currentTargetMs > 0) {
      this.cleanSeconds = 0;
      this.currentTargetMs = this.currentTargetMs >= 20 ? 10 : 0;
    }

    return this.currentTargetMs;
  }
}
