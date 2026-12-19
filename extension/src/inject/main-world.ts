import { readLocalConfig, sanitizeConfig, writeLocalConfig } from '../shared/config';
import type { XPlayConfig } from '../shared/types';
import { installAudioPatch } from './audio-patch';
import { installFetchPatch } from './fetch-patch';
import { installKeepAlivePatch } from './keep-alive';
import { VideoCasController } from './video-cas';
import { installWebRtcPatch } from './webrtc-patch';

let currentConfig: XPlayConfig = readLocalConfig();
let currentMode: 'xhome' | 'xcloud' | 'unknown' = 'unknown';
let streamActive = false;

const getConfig = () => currentConfig;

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
  },
  onStats: (stats) => {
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
    rtc.updateLatencyMode();
    cas.refresh();
  }
});
