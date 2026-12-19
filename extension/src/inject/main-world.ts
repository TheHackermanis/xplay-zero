import { readLocalConfig, sanitizeConfig, writeLocalConfig } from '../shared/config';
import type { CompanionStatus, StreamStatsSnapshot, XPlayConfig } from '../shared/types';
import { installAudioPatch } from './audio-patch';
import { installFetchPatch } from './fetch-patch';
import { StreamHud } from './hud';
import { installKeepAlivePatch } from './keep-alive';
import { VideoCasController } from './video-cas';
import { installWebRtcPatch } from './webrtc-patch';

let currentConfig: XPlayConfig = readLocalConfig();
let currentMode: 'xhome' | 'xcloud' | 'unknown' = 'unknown';
let streamActive = false;
let latestCompanion: CompanionStatus | null = null;
let latestStats: StreamStatsSnapshot | null = null;

const getConfig = () => currentConfig;

const hud = new StreamHud((visible) => {
  currentConfig = { ...currentConfig, showHud: visible };
  writeLocalConfig(currentConfig);
  window.postMessage({ source: 'xplay-zero-main', type: 'config:hud', visible }, '*');
});
hud.setVisible(currentConfig.showHud);

const cas = new VideoCasController(getConfig);

installFetchPatch(getConfig, (mode) => {
  currentMode = mode;
});

installAudioPatch(getConfig);

installKeepAlivePatch(getConfig, () => streamActive);

const rtc = installWebRtcPatch({
  getConfig,
  getMode: () => currentMode,
  getCasRenderMs: () => cas.getRenderMs(),
  onSessionState: (active) => {
    streamActive = active;
    window.postMessage(
      {
        source: 'xplay-zero-main',
        type: active ? 'session:start' : 'session:stop',
        mode: currentMode,
      },
      '*',
    );
    if (!active) {
      latestStats = null;
      hud.update(null, latestCompanion);
    }
  },
  onStats: (stats) => {
    latestStats = stats;
    hud.update(stats, latestCompanion);
    window.postMessage({ source: 'xplay-zero-main', type: 'stats:update', stats }, '*');
  },
});

window.addEventListener('message', (event) => {
  if (event.source !== window || !event.data || typeof event.data !== 'object') return;
  const msg = event.data as Record<string, unknown>;
  if (msg.source !== 'xplay-zero-bridge') return;

  if (msg.type === 'config:update' && msg.config) {
    currentConfig = sanitizeConfig(msg.config as Partial<XPlayConfig>);
    writeLocalConfig(currentConfig);
    hud.setVisible(currentConfig.showHud);
    rtc.updateLatencyMode();
    cas.refresh();
    hud.update(latestStats, latestCompanion);
  } else if (msg.type === 'companion:status') {
    latestCompanion = (msg.status as CompanionStatus) ?? null;
    hud.update(latestStats, latestCompanion);
  }
});
