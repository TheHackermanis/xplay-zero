import { describe, expect, it } from 'vitest';
import { extractConsoleAddresses, optimizeIceCandidates } from './ice';

describe('ice utilities', () => {
  it('extracts console addresses and appends UDP port 9002', () => {
    const addrs = extractConsoleAddresses({
      ipV4Address: '192.168.1.40',
      ipV4Port: 5050,
      ipV6Address: '[2a01:e0a:123::45]',
      ipV6Port: 9002,
    });
    expect(addrs['192.168.1.40']).toEqual([5050, 9002]);
    expect(addrs['2a01:e0a:123::45']).toEqual([9002]);
  });

  it('ranks direct IPv6 host/srflx candidates ahead of IPv4 and TURN relays', () => {
    const input = [
      { candidate: 'a=candidate:1 1 UDP 100 52.1.2.3 3478 typ relay raddr 1.1.1.1 rport 5000' },
      { candidate: 'a=candidate:2 1 UDP 200 192.168.1.40 9002 typ host' },
      { candidate: 'a=candidate:3 1 UDP 150 2a01:e0a:1::2 9002 typ host' },
      { candidate: 'a=end-of-candidates' },
    ];

    const out = optimizeIceCandidates(input, {
      preferIpv6: true,
      preferDirect: true,
      consoleAddrs: { '192.168.1.40': [9002, 5050] },
    });

    expect(out[0].candidate).toContain('192.168.1.40 9002 typ host');
    expect(typeof out[0].sdpMLineIndex).toBe('number');
    expect(out[0].sdpMLineIndex).toBe(0);
    expect(out[1].candidate).toContain('192.168.1.40 5050 typ host');
    expect(out[2].candidate).toContain('2a01:e0a:1::2 9002 typ host');
    expect(out[out.length - 2].candidate).toContain('typ relay');
    expect(out[out.length - 1].candidate).toBe('a=end-of-candidates');
  });

  it('ranks private LAN IPv4 ahead of public IPv4 host candidates', () => {
    const input = [
      { candidate: 'a=candidate:1 1 UDP 200 82.231.175.192 9002 typ host' },
      { candidate: 'a=candidate:2 1 UDP 100 192.168.1.40 9002 typ host' },
      { candidate: 'a=end-of-candidates' },
    ];
    const out = optimizeIceCandidates(input, { preferIpv6: false, preferDirect: true });
    expect(out[0].candidate).toContain('192.168.1.40 9002 typ host');
    expect(out[1].candidate).toContain('82.231.175.192 9002 typ host');
  });
});
