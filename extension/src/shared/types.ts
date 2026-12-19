export type StreamQualityProfile = 'hq_1080p' | 'native_max' | 'standard_1080p';
export type CodecProfile = 'high' | 'main' | 'default';
export type LatencyMode = 'adaptive' | 'ultra' | 'stable';
export type VideoSharpeningMode = 'off' | 'cas_webgpu';

export interface XPlayConfig {
  enabled: boolean;
  remotePlayQuality: StreamQualityProfile;
  cloudQuality: StreamQualityProfile;
  codecProfile: CodecProfile;
  latencyMode: LatencyMode;
  startBitrateMbps: number;
  maxBitrateMbps: number;
  preferIpv6: boolean;
  preferDirectIce: boolean;
  forceUnreliableInput: boolean;
  lowLatencyAudio: boolean;
  blockTelemetry: boolean;
  preventBlurPause: boolean;
  preventIdleDisconnect: boolean;
  videoSharpening: VideoSharpeningMode;
  sharpness: number;
  showHud: boolean;
  preferredCloudRegion: string;
  companionEnabled: boolean;
}

export interface StreamStatsSnapshot {
  active: boolean;
  mode: 'xhome' | 'xcloud' | 'unknown';
  icePath: string;
  isIpv6: boolean;
  remoteIp: string;
  rttMs: number;
  jitterMs: number;
  packetLossPct: number;
  targetBufferMs: number;
  actualBufferMs: number;
  decoder: string;
  decodeTimeMs: number;
  width: number;
  height: number;
  fps: number;
  bitrateMbps: number;
  codec: string;
  framesDropped: number;
  casRenderMs: number | null;
}

export interface CompanionStatus {
  reachable: boolean;
  turboActive: boolean;
  sessionActive: boolean;
  awdlUp: boolean;
  awdlSuppressionActive: boolean;
  awdlPermissionsConfigured: boolean;
  awdlBlocksCount: number;
  interfaceType: string;
  wifiBand: string;
  wifiRssi: number | null;
  wifiSnr: number | null;
  wifiTxRateMbps: number | null;
  uptimeSeconds: number;
}

export interface ServerRegionInfo {
  name: string;
  baseUri: string;
  isDefault: boolean;
}
