import {
  CONFIG_CHROME_STORAGE_KEY,
  DEFAULT_CONFIG,
  REGIONS_LOCAL_STORAGE_KEY,
  sanitizeConfig,
  writeLocalConfig,
} from '../shared/config';
import type { XPlayConfig } from '../shared/types';

function pushConfigToMain(config: XPlayConfig): void {
  writeLocalConfig(config);
  window.postMessage(
    { source: 'xplay-zero-bridge', type: 'config:update', config },
    '*',
  );
}

chrome.storage.local.get([CONFIG_CHROME_STORAGE_KEY], (res) => {
  const cfg = sanitizeConfig((res?.[CONFIG_CHROME_STORAGE_KEY] as Partial<XPlayConfig>) ?? DEFAULT_CONFIG);
  pushConfigToMain(cfg);
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'local' || !changes[CONFIG_CHROME_STORAGE_KEY]) return;
  const cfg = sanitizeConfig(changes[CONFIG_CHROME_STORAGE_KEY].newValue as Partial<XPlayConfig>);
  pushConfigToMain(cfg);
});

window.addEventListener('message', (event) => {
  if (event.source !== window || !event.data || typeof event.data !== 'object') return;
  const msg = event.data as Record<string, unknown>;
  if (msg.source !== 'xplay-zero-main') return;

  if (msg.type === 'session:start') {
    chrome.runtime.sendMessage({ type: 'session:start', mode: msg.mode }).catch(() => {});
    try {
      const regionsRaw = window.localStorage.getItem(REGIONS_LOCAL_STORAGE_KEY);
      if (regionsRaw) {
        chrome.storage.local.set({ xplayZeroRegions: JSON.parse(regionsRaw) }).catch(() => {});
      }
    } catch {
      // ignore
    }
  } else if (msg.type === 'session:stop') {
    chrome.runtime.sendMessage({ type: 'session:stop' }).catch(() => {});
  } else if (msg.type === 'stats:update') {
    chrome.runtime.sendMessage({ type: 'stats:update', stats: msg.stats }).catch(() => {});
  } else if (msg.type === 'config:hud' && typeof msg.visible === 'boolean') {
    chrome.storage.local.get([CONFIG_CHROME_STORAGE_KEY], (res) => {
      const cfg = sanitizeConfig(res?.[CONFIG_CHROME_STORAGE_KEY] as Partial<XPlayConfig>);
      cfg.showHud = msg.visible as boolean;
      chrome.storage.local.set({ [CONFIG_CHROME_STORAGE_KEY]: cfg }).catch(() => {});
    });
  }
});

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === 'companion:status') {
    window.postMessage(
      { source: 'xplay-zero-bridge', type: 'companion:status', status: message.status },
      '*',
    );
  }
});
