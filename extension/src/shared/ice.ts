export interface IceCandidateEntry {
  candidate: string;
  messageType?: string;
  sdpMLineIndex?: string | number;
  sdpMid?: string;
}

export type ConsoleAddressMap = Record<string, number[]>;

const CANDIDATE_REGEX =
  /^a=candidate:(\S+)\s+(\d+)\s+UDP\s+(\d+)\s+(\S+)\s+(\d+)\s+(.*)$/i;

export function extractConsoleAddresses(
  serverDetails: Record<string, unknown> | null | undefined,
): ConsoleAddressMap {
  const result: ConsoleAddressMap = {};
  if (!serverDetails || typeof serverDetails !== 'object') return result;

  const pairs: Array<[string, string]> = [
    ['ipAddress', 'port'],
    ['ipV4Address', 'ipV4Port'],
    ['ipV6Address', 'ipV6Port'],
  ];

  for (const [ipKey, portKey] of pairs) {
    const rawIp = serverDetails[ipKey];
    if (typeof rawIp !== 'string' || rawIp.trim().length === 0) continue;
    const ip = rawIp.replace(/^\[|\]$/g, '').trim();
    const rawPort = serverDetails[portKey];
    const ports = new Set<number>(result[ip] ?? []);
    if (typeof rawPort === 'number' && rawPort > 0) {
      ports.add(rawPort);
    } else if (typeof rawPort === 'string' && /^\d+$/.test(rawPort)) {
      ports.add(Number(rawPort));
    }
    ports.add(9002);
    result[ip] = Array.from(ports);
  }

  return result;
}

interface ParsedCandidate {
  component: string;
  ip: string;
  port: string;
  rest: string;
  isIpv6: boolean;
  isRelay: boolean;
  isHost: boolean;
}

function isPrivateLanIpv4(ip: string): boolean {
  if (ip.startsWith('192.168.') || ip.startsWith('10.')) return true;
  const m = /^172\.(\d+)\./.exec(ip);
  if (m) {
    const second = Number(m[1]);
    return second >= 16 && second <= 31;
  }
  return false;
}

export function optimizeIceCandidates(
  candidates: IceCandidateEntry[],
  opts: {
    preferIpv6: boolean;
    preferDirect: boolean;
    consoleAddrs?: ConsoleAddressMap;
  },
): IceCandidateEntry[] {
  if (!Array.isArray(candidates)) return candidates;

  const parsed: ParsedCandidate[] = [];
  const passthrough: IceCandidateEntry[] = [];

  for (const entry of candidates) {
    if (!entry || typeof entry.candidate !== 'string') continue;
    if (entry.candidate.trim() === 'a=end-of-candidates') continue;

    const match = CANDIDATE_REGEX.exec(entry.candidate.trim());
    if (!match) {
      passthrough.push(entry);
      continue;
    }

    const [, , component, , ip, port, rest] = match;
    const typeMatch = /\btyp\s+(\S+)/i.exec(rest);
    const candType = typeMatch ? typeMatch[1].toLowerCase() : 'host';

    parsed.push({
      component,
      ip,
      port,
      rest,
      isIpv6: ip.includes(':'),
      isRelay: candType === 'relay',
      isHost: candType === 'host',
    });
  }

  if (opts.consoleAddrs) {
    for (const [ip, ports] of Object.entries(opts.consoleAddrs)) {
      for (const port of ports) {
        const exists = parsed.some((c) => c.ip === ip && Number(c.port) === port);
        if (!exists) {
          parsed.push({
            component: '1',
            ip,
            port: String(port),
            rest: 'typ host',
            isIpv6: ip.includes(':'),
            isRelay: false,
            isHost: true,
          });
        }
      }
    }
  }

  const scoreOf = (c: ParsedCandidate): number => {
    let score = 0;
    if (opts.preferDirect) {
      if (!c.isRelay) score += 100;
      if (c.isHost) score += 20;
      if (isPrivateLanIpv4(c.ip)) score += 200;
    }
    if (opts.preferIpv6 && c.isIpv6) {
      score += 10;
    }
    return score;
  };

  parsed.sort((a, b) => scoreOf(b) - scoreOf(a));

  const out: IceCandidateEntry[] = [];
  let foundation = 1;

  const newCandidate = (candidate: string, sdpMLineIndex: string | number = 0, sdpMid = '0', messageType = 'iceCandidate'): IceCandidateEntry => ({
    candidate,
    messageType,
    sdpMLineIndex: typeof sdpMLineIndex === 'number' ? sdpMLineIndex : Number(sdpMLineIndex) || 0,
    sdpMid,
  });

  for (const c of parsed) {
    const priority = c.isRelay ? Math.max(1, 1000 - foundation) : Math.max(1000, 2130706431 - foundation * 10);
    out.push(
      newCandidate(`a=candidate:${foundation} ${c.component} UDP ${priority} ${c.ip} ${c.port} ${c.rest}`),
    );
    foundation += 1;
  }

  for (const item of passthrough) {
    out.push(item);
  }

  out.push(newCandidate('a=end-of-candidates'));

  return out;
}
