import { REGIONS_LOCAL_STORAGE_KEY } from '../shared/config';
import { extractConsoleAddresses, optimizeIceCandidates, type ConsoleAddressMap } from '../shared/ice';
import type { ServerRegionInfo, StreamQualityProfile, XPlayConfig } from '../shared/types';

const TELEMETRY_DOMAINS = [
  'browser.events.data.microsoft.com',
  'arc.msn.com',
  'dc.services.visualstudio.com',
  'o427368.ingest.sentry.io',
  'mscom.demdex.net',
];

function osNameForQuality(quality: StreamQualityProfile): string | null {
  switch (quality) {
    case 'hq_1080p':
      return 'tizen';
    case 'standard_1080p':
      return 'windows';
    case 'native_max':
    default:
      return null;
  }
}

function buildDeviceInfoHeader(osName: string, host: string) {
  return JSON.stringify({
    appInfo: {
      env: {
        clientAppId: host || 'play.xbox.com',
        clientAppType: 'browser',
        clientAppVersion: '26.1.97',
        clientSdkVersion: '10.3.7',
        httpEnvironment: 'prod',
        sdkInstallId: '',
      },
    },
    dev: {
      os: { name: osName, ver: '22631.2715', platform: 'desktop' },
      hw: { make: 'Microsoft', model: 'unknown', sdktype: 'web' },
      browser: { browserName: 'chrome', browserVersion: '140.0.0.0' },
      displayInfo: {
        dimensions: { widthInPixels: 3840, heightInPixels: 2160 },
        pixelDensity: { dpiX: 1, dpiY: 1 },
      },
    },
  });
}

function rebuildJsonResponse(original: Response, bodyObj: unknown): Response {
  const headers = new Headers(original.headers);
  headers.delete('content-length');
  headers.delete('content-encoding');
  headers.set('content-type', 'application/json; charset=utf-8');
  const res = new Response(JSON.stringify(bodyObj), {
    status: original.status,
    statusText: original.statusText,
    headers,
  });
  if (original.url) {
    try {
      Object.defineProperty(res, 'url', { value: original.url });
    } catch {
      // Ignore if non-configurable
    }
  }
  return res;
}

export function installFetchPatch(
  getConfig: () => XPlayConfig,
  onModeDetected: (mode: 'xhome' | 'xcloud') => void,
): void {
  const nativeFetch = window.fetch.bind(window);
  let consoleAddrs: ConsoleAddressMap = {};

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const cfg = getConfig();
    if (!cfg.enabled) {
      return nativeFetch(input, init);
    }

    const url = input instanceof Request ? input.url : String(input);
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();

    try {
      const parsed = new URL(url, window.location.origin);
      if (cfg.blockTelemetry && TELEMETRY_DOMAINS.some((d) => parsed.hostname.endsWith(d))) {
        return new Response('{"acc":1,"webResult":{}}', {
          status: 200,
          statusText: 'OK',
          headers: { 'content-type': 'application/json' },
        });
      }
    } catch {
      // Ignore malformed URLs
    }

    const path = url.split('?')[0];

    // 1. Login response: capture Azure regions and optionally force preferredCloudRegion
    if (method === 'POST' && /\/v2\/login\/user$/.test(path)) {
      const response = await nativeFetch(input, init);
      if (!response.ok) return response;

      try {
        const json = await response.clone().json();
        const regions = json?.offeringSettings?.regions as ServerRegionInfo[] | undefined;
        if (Array.isArray(regions) && regions.length > 0) {
          try {
            window.localStorage.setItem(
              REGIONS_LOCAL_STORAGE_KEY,
              JSON.stringify(regions.map((r) => ({ name: r.name, baseUri: r.baseUri, isDefault: !!r.isDefault }))),
            );
          } catch {
            // ignore
          }

          if (cfg.preferredCloudRegion && cfg.preferredCloudRegion !== 'auto') {
            const match = regions.find(
              (r) => r.name.toLowerCase() === cfg.preferredCloudRegion.toLowerCase(),
            );
            if (match) {
              json.offeringSettings.regions = [{ ...match, isDefault: true }];
              return rebuildJsonResponse(response, json);
            }
          }
        }
      } catch {
        // Fallback to native response
      }
      return response;
    }

    const sessionMatch = /\/sessions\/(home|cloud)(?:\/([^/]+)\/(configuration|ice)|\/play)$/.exec(path);
    if (!sessionMatch) {
      return nativeFetch(input, init);
    }

    const kind = sessionMatch[1] as 'home' | 'cloud';
    const action = sessionMatch[3] ?? 'play';
    onModeDetected(kind === 'home' ? 'xhome' : 'xcloud');

    // 2. Session /play: patch device profile if requested
    if (method === 'POST' && action === 'play') {
      try {
        const req = new Request(input, init);
        const body = await req.clone().json();
        const quality = kind === 'home' ? cfg.remotePlayQuality : cfg.cloudQuality;
        const osName = osNameForQuality(quality);

        if (osName && body?.settings) {
          const headers = new Headers(req.headers);
          headers.set('x-ms-device-info', buildDeviceInfoHeader(osName, window.location.host));
          body.settings.osName = osName;
          return nativeFetch(new Request(req, { body: JSON.stringify(body), headers }));
        }
      } catch {
        // Fallback to native request
      }
      return nativeFetch(input, init);
    }

    const response = await nativeFetch(input, init);
    if (!response.ok) return response;

    // 3. Session /configuration: capture console addresses and tune streaming overrides
    if (method === 'GET' && action === 'configuration') {
      try {
        const text = await response.clone().text();
        if (!text) return response;
        const body = JSON.parse(text);

        if (kind === 'home' && body?.serverDetails) {
          consoleAddrs = extractConsoleAddresses(body.serverDetails);
        }

        if (typeof body?.clientStreamingConfigOverrides === 'string') {
          const overrides = JSON.parse(body.clientStreamingConfigOverrides);
          overrides.inputConfiguration = overrides.inputConfiguration || {};
          if (cfg.forceUnreliableInput) {
            overrides.inputConfiguration.useUnreliableInput = true;
          }
          overrides.inputConfiguration.offloadGamepadInputToWorker = false;
          overrides.inputConfiguration.pollGamepadsIntervalMs = 4;
          overrides.videoConfiguration = overrides.videoConfiguration || {};
          if (cfg.codecProfile === 'high' || cfg.codecProfile === 'main') {
            overrides.videoConfiguration.preferMainH264Profile = true;
          }
          overrides.nqiConfiguration = overrides.nqiConfiguration || {};
          overrides.nqiConfiguration.consecutiveBadIntervalsForTrigger = 50;
          overrides.nqiConfiguration.pingMsBadThreshold = 250;

          body.clientStreamingConfigOverrides = JSON.stringify(overrides);
          return rebuildJsonResponse(response, body);
        }
      } catch {
        // Fallback to native response
      }
      return response;
    }

    // 4. Session /ice: prioritize direct / IPv6 / console local candidates
    if (method === 'GET' && action === 'ice') {
      const shouldRewriteIce = kind === 'home' ? (cfg.preferDirectIce || cfg.preferIpv6) : cfg.preferIpv6;
      if (!shouldRewriteIce) {
        return response;
      }
      try {
        const text = await response.clone().text();
        if (!text) return response;
        const body = JSON.parse(text);
        if (!body?.exchangeResponse) return response;

        const candidates = JSON.parse(body.exchangeResponse);
        const optimized = optimizeIceCandidates(candidates, {
          preferIpv6: cfg.preferIpv6,
          preferDirect: cfg.preferDirectIce,
          consoleAddrs: kind === 'home' ? consoleAddrs : undefined,
        });
        body.exchangeResponse = JSON.stringify(optimized);
        return rebuildJsonResponse(response, body);
      } catch {
        // Fallback to native response
      }
      return response;
    }

    return response;
  };
}
