import type { XPlayConfig } from '../shared/types';

export function installAudioPatch(getConfig: () => XPlayConfig): void {
  const NativeAudioContext = window.AudioContext;
  if (typeof NativeAudioContext !== 'function') return;

  const WrappedAudioContext = function (
    this: AudioContext,
    options?: AudioContextOptions,
  ): AudioContext {
    const cfg = getConfig();
    const patchedOptions: AudioContextOptions | undefined =
      cfg.enabled && cfg.lowLatencyAudio
        ? { ...(options ?? {}), latencyHint: 0 }
        : options;
    return new NativeAudioContext(patchedOptions);
  } as unknown as typeof AudioContext;

  WrappedAudioContext.prototype = NativeAudioContext.prototype;
  Object.setPrototypeOf(WrappedAudioContext, NativeAudioContext);
  window.AudioContext = WrappedAudioContext;
}
