import { describe, expect, it } from 'vitest';
import { patchSdpVideoBitrate, reorderH264Profiles } from './sdp';

const SAMPLE_SDP = [
  'v=0',
  'o=- 123 2 IN IP4 127.0.0.1',
  's=-',
  't=0 0',
  'm=video 9 UDP/TLS/RTP/SAVPF 96 97 98 100',
  'c=IN IP4 0.0.0.0',
  'a=rtpmap:96 H264/90000',
  'a=fmtp:96 level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f',
  'a=rtpmap:97 rtx/90000',
  'a=fmtp:97 apt=96',
  'a=rtpmap:98 H264/90000',
  'a=fmtp:98 level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=4d001f',
  'a=rtpmap:100 H264/90000',
  'a=fmtp:100 level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=64001f',
  'm=audio 9 UDP/TLS/RTP/SAVPF 111',
  'a=rtpmap:111 opus/48000/2',
].join('\r\n');

describe('sdp utilities', () => {
  it('prioritizes H264 High profile (64xxxx) then Main (4dxxxx) without dropping payload types', () => {
    const out = reorderH264Profiles(SAMPLE_SDP, 'high');
    const mLine = out.split('\r\n').find((l) => l.startsWith('m=video '));
    expect(mLine).toBe('m=video 9 UDP/TLS/RTP/SAVPF 100 98 96 97');
  });

  it('prioritizes H264 Main profile (4dxxxx) when profile is main', () => {
    const out = reorderH264Profiles(SAMPLE_SDP, 'main');
    const mLine = out.split('\r\n').find((l) => l.startsWith('m=video '));
    expect(mLine).toBe('m=video 9 UDP/TLS/RTP/SAVPF 98 100 96 97');
  });

  it('injects x-google-start-bitrate and optional b=AS without duplicating fmtp keys', () => {
    const once = patchSdpVideoBitrate(SAMPLE_SDP, { startKbps: 25000, maxKbps: 50000 });
    expect(once).toContain('b=AS:50000\r\n');
    expect(once).toContain('x-google-start-bitrate=25000;x-google-max-bitrate=50000');

    const twice = patchSdpVideoBitrate(once, { startKbps: 30000, maxKbps: 60000 });
    expect(twice).toContain('b=AS:60000\r\n');
    expect(twice).not.toContain('b=AS:50000');
    expect(twice).toContain('x-google-start-bitrate=30000;x-google-max-bitrate=60000');
    expect(twice).not.toContain('25000');
  });

  it('does not insert b=AS when maxKbps is 0 (unlimited)', () => {
    const out = patchSdpVideoBitrate(SAMPLE_SDP, { startKbps: 25000, maxKbps: 0 });
    expect(out).not.toContain('b=AS:');
    expect(out).toContain('x-google-start-bitrate=25000');
  });
});
