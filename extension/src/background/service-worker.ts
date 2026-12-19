import { COMPANION_BASE_URL, CONFIG_CHROME_STORAGE_KEY, DEFAULT_CONFIG, sanitizeConfig } from '../shared/config';
import type { CompanionStatus, StreamStatsSnapshot, XPlayConfig } from '../shared/types';

const activeSessionTabs = new Set<number>();
let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
let lastStats: StreamStatsSnapshot | null = null;
let lastCompanion: CompanionStatus = {
  reachable: false,
  turboActive: false,
  sessionActive: false,
  awdlUp: true,
  awdlSuppressionActive: false,
  awdlPermissionsConfigured: false,
  awdlBlocksCount: 0,
  interfaceType: 'Unknown',
  wifiBand: '',
  wifiRssi: null,
  wifiSnr: null,
  wifiTxRateMbps: null,
  uptimeSeconds: 0,
};

async function getConfig(): Promise<XPlayConfig> {
  const res = await chrome.storage.local.get([CONFIG_CHROME_STORAGE_KEY]);
  return sanitizeConfig((res?.[CONFIG_CHROME_STORAGE_KEY] as Partial<XPlayConfig>) ?? DEFAULT_CONFIG);
}

async function postCompanion(path: string, body?: object): Promise<CompanionStatus | null> {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 1500);
    const res = await fetch(`${COMPANION_BASE_URL}${path}`, {
      method: body ? 'POST' : 'GET',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    clearTimeout(timeout);
    if (!res.ok) return null;
    const json = (await res.json()) as Partial<CompanionStatus>;
    lastCompanion = { ...lastCompanion, ...json, reachable: true };
    broadcastStatusToTabs();
    return lastCompanion;
  } catch {
    lastCompanion = { ...lastCompanion, reachable: false };
    broadcastStatusToTabs();
    return null;
  }
}

function broadcastStatusToTabs(): void {
  for (const tabId of activeSessionTabs) {
    chrome.tabs.sendMessage(tabId, { type: 'companion:status', status: lastCompanion }).catch(() => {});
  }
}

function ensureHeartbeat(): void {
  if (heartbeatTimer !== null) return;
  heartbeatTimer = setInterval(async () => {
    if (activeSessionTabs.size === 0) {
      if (heartbeatTimer !== null) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = null;
      }
      return;
    }
    const cfg = await getConfig();
    if (cfg.companionEnabled) {
      await postCompanion('/v1/session/heartbeat', {
        tabs: activeSessionTabs.size,
        stats: lastStats,
      });
    }
  }, 2000);
}

async function handleSessionStart(tabId: number | undefined, mode: unknown): Promise<void> {
  if (typeof tabId === 'number') {
    activeSessionTabs.add(tabId);
  }
  const cfg = await getConfig();
  if (cfg.enabled && cfg.companionEnabled) {
    await postCompanion('/v1/session/start', { mode: String(mode ?? 'unknown') });
  }
  ensureHeartbeat();
}

async function handleSessionStop(tabId: number | undefined): Promise<void> {
  if (typeof tabId === 'number') {
    activeSessionTabs.delete(tabId);
  }
  if (activeSessionTabs.size === 0) {
    lastStats = null;
    if (heartbeatTimer !== null) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    const cfg = await getConfig();
    if (cfg.companionEnabled) {
      await postCompanion('/v1/session/stop', {});
    }
  }
}

chrome.tabs.onRemoved.addListener((tabId) => {
  if (activeSessionTabs.has(tabId)) {
    void handleSessionStop(tabId);
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const tabId = sender.tab?.id;

  if (message?.type === 'session:start') {
    void handleSessionStart(tabId, message.mode);
    return false;
  }

  if (message?.type === 'session:stop') {
    void handleSessionStop(tabId);
    return false;
  }

  if (message?.type === 'stats:update') {
    lastStats = message.stats as StreamStatsSnapshot;
    return false;
  }

  if (message?.type === 'popup:getState') {
    void (async () => {
      await postCompanion('/v1/status');
      sendResponse({ stats: lastStats, companion: lastCompanion });
    })();
    return true;
  }

  if (message?.type === 'popup:toggleTurbo') {
    void (async () => {
      const updated = await postCompanion('/v1/turbo/toggle', {});
      sendResponse({ companion: updated ?? lastCompanion });
    })();
    return true;
  }

  return false;
});
