import type { XPlayConfig } from '../shared/types';

export function installAudioPatch(getConfig: () => XPlayConfig): void {
  const NativeAudioContext = window.AudioContext;
  if (typeof NativeAudioContext !== 'function') return;

  const WrappedAudioContext = function (
    this: AudioContext,
    options?: AudioContextOptions,
  ): AudioContext {
    const cfg = getConfig();
    if (cfg.enabled && cfg.lowLatencyAudio) {
      try {
        return new NativeAudioContext({ ...(options ?? {}), latencyHint: 0 });
      } catch {
        return new NativeAudioContext(options);
      }
    }
    return new NativeAudioContext(options);
  } as unknown as typeof AudioContext;

  WrappedAudioContext.prototype = NativeAudioContext.prototype;
  Object.setPrototypeOf(WrappedAudioContext, NativeAudioContext);
  window.AudioContext = WrappedAudioContext;
}
