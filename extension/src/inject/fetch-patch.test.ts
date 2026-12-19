import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CONFIG } from '../shared/config';
import type { XPlayConfig } from '../shared/types';
import { installFetchPatch } from './fetch-patch';

describe('installFetchPatch', () => {
  let nativeFetchMock: ReturnType<typeof vi.fn>;
  let config: XPlayConfig;
  let detectedModes: Array<'xhome' | 'xcloud'>;

  beforeEach(() => {
    config = { ...DEFAULT_CONFIG };
    detectedModes = [];
    nativeFetchMock = vi.fn();

    const store = new Map<string, string>();
    const fakeWindow = {
      fetch: nativeFetchMock,
      location: { host: 'play.xbox.com', origin: 'https://play.xbox.com' },
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
      },
    };
    (globalThis as Record<string, unknown>).window = fakeWindow;

    installFetchPatch(
      () => config,
      (mode) => detectedModes.push(mode),
    );
  });

  afterEach(() => {
    delete (globalThis as Record<string, unknown>).window;
    vi.restoreAllMocks();
  });

  it('blocks telemetry domains without calling native fetch', async () => {
    const res = await window.fetch('https://browser.events.data.microsoft.com/OneCollector/1.0/');
    expect(res.status).toBe(200);
    expect(nativeFetchMock).not.toHaveBeenCalled();
    expect(await res.json()).toEqual({ acc: 1, webResult: {} });
  });

  it('rewrites osName to tizen and sets x-ms-device-info for Remote Play hq_1080p', async () => {
    nativeFetchMock.mockResolvedValue(new Response('{}', { status: 200 }));
    config.remotePlayQuality = 'hq_1080p';

    await window.fetch('https://xhome.gssv-play-prod.xboxlive.com/v5/sessions/home/play', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ settings: { osName: 'macOS' } }),
    });

    expect(detectedModes).toEqual(['xhome']);
    expect(nativeFetchMock).toHaveBeenCalledTimes(1);
    const passedReq = nativeFetchMock.mock.calls[0][0] as Request;
    const body = await passedReq.json();
    expect(body.settings.osName).toBe('tizen');
    const devInfo = JSON.parse(passedReq.headers.get('x-ms-device-info') ?? '{}');
    expect(devInfo.dev.os.name).toBe('tizen');
  });

  it('preserves native osName for Cloud Gaming when cloudQuality is native_max', async () => {
    nativeFetchMock.mockResolvedValue(new Response('{}', { status: 200 }));
    config.cloudQuality = 'native_max';

    await window.fetch('https://weu.core.gssv-play-prod.xboxlive.com/v5/sessions/cloud/play', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ settings: { osName: 'windows' } }),
    });

    expect(detectedModes).toEqual(['xcloud']);
    expect(nativeFetchMock).toHaveBeenCalledTimes(1);
    const passedUrl = nativeFetchMock.mock.calls[0][0];
    expect(passedUrl).toBe('https://weu.core.gssv-play-prod.xboxlive.com/v5/sessions/cloud/play');
    const passedInit = nativeFetchMock.mock.calls[0][1] as RequestInit;
    expect(JSON.parse(String(passedInit.body)).settings.osName).toBe('windows');
  });

  it('patches configuration overrides and injects console direct host candidate into ICE response', async () => {
    const configPayload = {
      serverDetails: { ipV4Address: '192.168.1.40', ipV4Port: 5050 },
      clientStreamingConfigOverrides: JSON.stringify({
        inputConfiguration: { useUnreliableInput: false },
        videoConfiguration: { preferMainH264Profile: false },
        nqiConfiguration: { consecutiveBadIntervalsForTrigger: 5 },
      }),
    };
    const icePayload = {
      exchangeResponse: JSON.stringify([
        { candidate: 'a=candidate:1 1 UDP 100 52.1.2.3 3478 typ relay raddr 1.1.1.1 rport 5000' },
        { candidate: 'a=end-of-candidates' },
      ]),
    };

    const origIceRes = new Response(JSON.stringify(icePayload), {
      status: 200,
      headers: {
        'content-encoding': 'gzip',
        'content-length': '999',
        'content-type': 'application/json',
      },
    });
    Object.defineProperty(origIceRes, 'url', {
      value: 'https://xhome.gssv-play-prod.xboxlive.com/v5/sessions/home/id1/ice',
    });

    nativeFetchMock
      .mockResolvedValueOnce(new Response(JSON.stringify(configPayload), { status: 200 }))
      .mockResolvedValueOnce(origIceRes);

    const cfgRes = await window.fetch('https://xhome.gssv-play-prod.xboxlive.com/v5/sessions/home/id1/configuration');
    const cfgJson = await cfgRes.json();
    const overrides = JSON.parse(cfgJson.clientStreamingConfigOverrides);
    expect(overrides.inputConfiguration.useUnreliableInput).toBe(true);
    expect(overrides.inputConfiguration.pollGamepadsIntervalMs).toBe(4);
    expect(overrides.inputConfiguration.offloadGamepadInputToWorker).toBe(false);
    expect(overrides.videoConfiguration.preferMainH264Profile).toBe(true);
    expect(overrides.nqiConfiguration.consecutiveBadIntervalsForTrigger).toBe(50);
    expect(overrides.nqiConfiguration.pingMsBadThreshold).toBe(250);

    const iceRes = await window.fetch('https://xhome.gssv-play-prod.xboxlive.com/v5/sessions/home/id1/ice');
    expect(iceRes.headers.get('content-encoding')).toBeNull();
    expect(iceRes.headers.get('content-length')).toBeNull();
    expect(iceRes.url).toBe('https://xhome.gssv-play-prod.xboxlive.com/v5/sessions/home/id1/ice');
    const iceJson = await iceRes.json();
    const candidates = JSON.parse(iceJson.exchangeResponse) as Array<{ candidate: string; sdpMLineIndex: unknown }>;
    expect(candidates[0].candidate).toContain('192.168.1.40 5050 typ host');
    expect(candidates[0].sdpMLineIndex).toBe(0);
    expect(candidates[1].candidate).toContain('192.168.1.40 9002 typ host');
    expect(candidates[2].candidate).toContain('typ relay');
  });
});
