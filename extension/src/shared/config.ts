import type { XPlayConfig } from './types';

export const CONFIG_LOCAL_STORAGE_KEY = '__xplay_zero_cfg_v1__';
export const CONFIG_CHROME_STORAGE_KEY = 'xplayZeroConfig';
export const REGIONS_LOCAL_STORAGE_KEY = '__xplay_zero_regions_v1__';
export const COMPANION_BASE_URL = 'http://127.0.0.1:47891';

export const DEFAULT_CONFIG: XPlayConfig = {
  enabled: true,
  remotePlayQuality: 'hq_1080p',
  cloudQuality: 'native_max',
  codecProfile: 'high',
  latencyMode: 'adaptive',
  startBitrateMbps: 25,
  maxBitrateMbps: 0,
  preferIpv6: true,
  preferDirectIce: true,
  forceUnreliableInput: true,
  lowLatencyAudio: true,
  blockTelemetry: true,
  preventBlurPause: true,
  preventIdleDisconnect: true,
  videoSharpening: 'off',
  sharpness: 0.6,
  showHud: true,
  preferredCloudRegion: 'auto',
  companionEnabled: true,
};

export function sanitizeConfig(raw: Partial<XPlayConfig> | null | undefined): XPlayConfig {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_CONFIG };
  }

  const clamp = (val: unknown, min: number, max: number, fallback: number): number => {
    if (typeof val !== 'number' || Number.isNaN(val)) return fallback;
    return Math.min(max, Math.max(min, val));
  };

  return {
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : DEFAULT_CONFIG.enabled,
    remotePlayQuality:
      raw.remotePlayQuality === 'hq_1080p' ||
      raw.remotePlayQuality === 'native_max' ||
      raw.remotePlayQuality === 'standard_1080p'
        ? raw.remotePlayQuality
        : DEFAULT_CONFIG.remotePlayQuality,
    cloudQuality:
      raw.cloudQuality === 'hq_1080p' ||
      raw.cloudQuality === 'native_max' ||
      raw.cloudQuality === 'standard_1080p'
        ? raw.cloudQuality
        : DEFAULT_CONFIG.cloudQuality,
    codecProfile:
      raw.codecProfile === 'high' || raw.codecProfile === 'main' || raw.codecProfile === 'default'
        ? raw.codecProfile
        : DEFAULT_CONFIG.codecProfile,
    latencyMode:
      raw.latencyMode === 'adaptive' || raw.latencyMode === 'ultra' || raw.latencyMode === 'stable'
        ? raw.latencyMode
        : DEFAULT_CONFIG.latencyMode,
    startBitrateMbps: clamp(raw.startBitrateMbps, 0, 100, DEFAULT_CONFIG.startBitrateMbps),
    maxBitrateMbps: clamp(raw.maxBitrateMbps, 0, 150, DEFAULT_CONFIG.maxBitrateMbps),
    preferIpv6: typeof raw.preferIpv6 === 'boolean' ? raw.preferIpv6 : DEFAULT_CONFIG.preferIpv6,
    preferDirectIce:
      typeof raw.preferDirectIce === 'boolean' ? raw.preferDirectIce : DEFAULT_CONFIG.preferDirectIce,
    forceUnreliableInput:
      typeof raw.forceUnreliableInput === 'boolean'
        ? raw.forceUnreliableInput
        : DEFAULT_CONFIG.forceUnreliableInput,
    lowLatencyAudio:
      typeof raw.lowLatencyAudio === 'boolean' ? raw.lowLatencyAudio : DEFAULT_CONFIG.lowLatencyAudio,
    blockTelemetry:
      typeof raw.blockTelemetry === 'boolean' ? raw.blockTelemetry : DEFAULT_CONFIG.blockTelemetry,
    preventBlurPause:
      typeof raw.preventBlurPause === 'boolean'
        ? raw.preventBlurPause
        : DEFAULT_CONFIG.preventBlurPause,
    preventIdleDisconnect:
      typeof raw.preventIdleDisconnect === 'boolean'
        ? raw.preventIdleDisconnect
        : DEFAULT_CONFIG.preventIdleDisconnect,
    videoSharpening:
      raw.videoSharpening === 'cas_webgpu' || raw.videoSharpening === 'off'
        ? raw.videoSharpening
        : DEFAULT_CONFIG.videoSharpening,
    sharpness: clamp(raw.sharpness, 0, 1, DEFAULT_CONFIG.sharpness),
    showHud: typeof raw.showHud === 'boolean' ? raw.showHud : DEFAULT_CONFIG.showHud,
    preferredCloudRegion:
      typeof raw.preferredCloudRegion === 'string' && raw.preferredCloudRegion.length > 0
        ? raw.preferredCloudRegion
        : DEFAULT_CONFIG.preferredCloudRegion,
    companionEnabled:
      typeof raw.companionEnabled === 'boolean'
        ? raw.companionEnabled
        : DEFAULT_CONFIG.companionEnabled,
  };
}

export function readLocalConfig(): XPlayConfig {
  try {
    const raw = window.localStorage.getItem(CONFIG_LOCAL_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_CONFIG };
    return sanitizeConfig(JSON.parse(raw) as Partial<XPlayConfig>);
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

export function writeLocalConfig(config: XPlayConfig): void {
  try {
    window.localStorage.setItem(CONFIG_LOCAL_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage quota or restricted context errors
  }
}
