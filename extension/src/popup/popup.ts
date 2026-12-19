import { CONFIG_CHROME_STORAGE_KEY, DEFAULT_CONFIG, sanitizeConfig } from '../shared/config';
import type { CompanionStatus, ServerRegionInfo, StreamStatsSnapshot, XPlayConfig } from '../shared/types';

function $(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element #${id}`);
  return el;
}

let config: XPlayConfig = { ...DEFAULT_CONFIG };

function saveConfig(): void {
  chrome.storage.local.set({ [CONFIG_CHROME_STORAGE_KEY]: config }).catch(() => {});
}

function bindInputs(): void {
  const checkboxes: Array<keyof XPlayConfig> = [
    'enabled',
    'preferIpv6',
    'preferDirectIce',
    'lowLatencyAudio',
    'preventBlurPause',
    'showHud',
  ];

  for (const key of checkboxes) {
    const input = $(`cfg-${key}`) as HTMLInputElement;
    input.checked = Boolean(config[key]);
    input.addEventListener('change', () => {
      (config as unknown as Record<string, unknown>)[key] = input.checked;
      saveConfig();
    });
  }

  const selects: Array<keyof XPlayConfig> = [
    'remotePlayQuality',
    'cloudQuality',
    'codecProfile',
    'latencyMode',
    'videoSharpening',
    'preferredCloudRegion',
  ];

  for (const key of selects) {
    const select = $(`cfg-${key}`) as HTMLSelectElement;
    select.value = String(config[key]);
    select.addEventListener('change', () => {
      (config as unknown as Record<string, unknown>)[key] = select.value;
      saveConfig();
    });
  }

  const numbers: Array<keyof XPlayConfig> = ['startBitrateMbps', 'maxBitrateMbps'];
  for (const key of numbers) {
    const input = $(`cfg-${key}`) as HTMLInputElement;
    input.value = String(config[key]);
    input.addEventListener('change', () => {
      const n = Number(input.value);
      (config as unknown as Record<string, unknown>)[key] = Number.isFinite(n) ? n : 0;
      config = sanitizeConfig(config);
      input.value = String(config[key]);
      saveConfig();
    });
  }
}

function populateRegions(regions: ServerRegionInfo[] | undefined): void {
  if (!Array.isArray(regions) || regions.length === 0) return;
  const select = $('cfg-preferredCloudRegion') as HTMLSelectElement;
  const current = config.preferredCloudRegion;

  select.innerHTML = '<option value="auto">Automatique</option>';
  for (const r of regions) {
    const opt = document.createElement('option');
    opt.value = r.name;
    opt.textContent = r.isDefault ? `${r.name} (défaut)` : r.name;
    select.appendChild(opt);
  }
  select.value = current;
}

function renderLiveState(stats: StreamStatsSnapshot | null, companion: CompanionStatus | null): void {
  const summary = $('session-summary');
  if (stats?.active) {
    const mode = stats.mode === 'xhome' ? 'Remote Play' : stats.mode === 'xcloud' ? 'xCloud' : 'Stream';
    summary.textContent = `${mode} · ${stats.width}x${stats.height}@${Math.round(stats.fps)} · RTT ${stats.rttMs.toFixed(0)}ms · ${stats.bitrateMbps.toFixed(1)} Mbps`;
  } else {
    summary.textContent = 'play.xbox.com · Prêt';
  }

  const macStatus = $('mac-status');
  const macWifi = $('mac-wifi');
  const btnTurbo = $('btn-turbo') as HTMLButtonElement;

  if (!companion || !companion.reachable) {
    macStatus.textContent = 'Companion macOS hors ligne (port 47891)';
    macWifi.textContent = 'Lancez XPlayZero.app ou xplay-zero turbo pour couper awdl0.';
    btnTurbo.disabled = true;
    btnTurbo.textContent = 'Companion requis';
    return;
  }

  btnTurbo.disabled = false;
  btnTurbo.textContent = companion.turboActive ? 'Couper Turbo Mac' : 'Activer Turbo Mac';

  const awdlLabel = companion.awdlUp ? 'AWDL actif' : `AWDL coupé (${companion.awdlBlocksCount} blocages)`;
  const permLabel = companion.awdlPermissionsConfigured ? '' : ' · Permissions sudoers requises';
  macStatus.textContent = `Turbo ${companion.turboActive ? 'ACTIF' : 'en veille'} · ${awdlLabel}${permLabel}`;

  const signal =
    companion.wifiRssi !== null && companion.wifiSnr !== null
      ? ` · RSSI ${companion.wifiRssi} dBm · SNR ${companion.wifiSnr} dB`
      : '';
  macWifi.textContent = `${companion.interfaceType} ${companion.wifiBand}${signal}`;
}

function refreshState(): void {
  chrome.runtime.sendMessage({ type: 'popup:getState' }, (res) => {
    if (chrome.runtime.lastError) {
      renderLiveState(null, null);
      return;
    }
    renderLiveState(res?.stats ?? null, res?.companion ?? null);
  });
}

chrome.storage.local.get([CONFIG_CHROME_STORAGE_KEY, 'xplayZeroRegions'], (res) => {
  config = sanitizeConfig((res?.[CONFIG_CHROME_STORAGE_KEY] as Partial<XPlayConfig>) ?? DEFAULT_CONFIG);
  populateRegions(res?.xplayZeroRegions as ServerRegionInfo[] | undefined);
  bindInputs();
  refreshState();
});

$('btn-turbo').addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'popup:toggleTurbo' }, (res) => {
    if (!chrome.runtime.lastError) {
      renderLiveState(null, res?.companion ?? null);
      refreshState();
    }
  });
});

$('btn-open-xbox').addEventListener('click', () => {
  chrome.tabs.create({ url: 'https://play.xbox.com/fr-fr' }).catch(() => {});
});

setInterval(refreshState, 2000);
