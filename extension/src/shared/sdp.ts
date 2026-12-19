import type { CodecProfile } from './types';

function splitSdpLines(sdp: string): { lines: string[]; eol: string } {
  const eol = sdp.includes('\r\n') ? '\r\n' : '\n';
  return { lines: sdp.split(/\r?\n/), eol };
}

function findVideoSectionRange(lines: string[]): { start: number; end: number } | null {
  const start = lines.findIndex((line) => line.startsWith('m=video '));
  if (start === -1) return null;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (lines[i].startsWith('m=')) {
      end = i;
      break;
    }
  }
  return { start, end };
}

function extractH264PayloadTypes(videoLines: string[]): Map<string, string> {
  const h264Pts = new Set<string>();
  const profiles = new Map<string, string>();

  for (const line of videoLines) {
    const rtpmapMatch = /^a=rtpmap:(\d+)\s+H264\//i.exec(line);
    if (rtpmapMatch) {
      h264Pts.add(rtpmapMatch[1]);
    }
  }

  for (const line of videoLines) {
    const fmtpMatch = /^a=fmtp:(\d+)\s+(.*)$/.exec(line);
    if (!fmtpMatch) continue;
    const pt = fmtpMatch[1];
    if (!h264Pts.has(pt)) continue;
    const profileMatch = /profile-level-id=([0-9a-fA-F]{6})/i.exec(fmtpMatch[2]);
    if (profileMatch) {
      profiles.set(pt, profileMatch[1].toLowerCase());
    }
  }

  return profiles;
}

export function reorderH264Profiles(sdp: string, profile: CodecProfile): string {
  if (!sdp || profile === 'default') return sdp;

  const { lines, eol } = splitSdpLines(sdp);
  const range = findVideoSectionRange(lines);
  if (!range) return sdp;

  const videoLines = lines.slice(range.start, range.end);
  const profiles = extractH264PayloadTypes(videoLines);
  if (profiles.size === 0) return sdp;

  const mParts = lines[range.start].trim().split(/\s+/);
  if (mParts.length <= 3) return sdp;

  const header = mParts.slice(0, 3);
  const payloadTypes = mParts.slice(3);

  const highPts: string[] = [];
  const mainPts: string[] = [];
  const otherH264Pts: string[] = [];
  const nonH264Pts: string[] = [];

  for (const pt of payloadTypes) {
    const profileId = profiles.get(pt);
    if (!profileId) {
      nonH264Pts.push(pt);
    } else if (profileId.startsWith('64')) {
      highPts.push(pt);
    } else if (profileId.startsWith('4d')) {
      mainPts.push(pt);
    } else {
      otherH264Pts.push(pt);
    }
  }

  let ordered: string[];
  if (profile === 'high') {
    ordered = [...highPts, ...mainPts, ...otherH264Pts, ...nonH264Pts];
  } else {
    ordered = [...mainPts, ...highPts, ...otherH264Pts, ...nonH264Pts];
  }

  lines[range.start] = [...header, ...ordered].join(' ');
  return lines.join(eol);
}

export interface BitratePatchOptions {
  maxKbps?: number;
  startKbps?: number;
  minKbps?: number;
}

function upsertFmtpParams(fmtpBody: string, params: Array<[string, number]>): string {
  let parts = fmtpBody
    .split(';')
    .map((p) => p.trim())
    .filter((p) => p.length > 0);

  for (const [key, value] of params) {
    parts = parts.filter((p) => !p.toLowerCase().startsWith(`${key.toLowerCase()}=`));
    parts.push(`${key}=${value}`);
  }

  return parts.join(';');
}

export function patchSdpVideoBitrate(sdp: string, opts: BitratePatchOptions): string {
  if (!sdp) return sdp;

  const maxKbps = opts.maxKbps && opts.maxKbps > 0 ? Math.round(opts.maxKbps) : 0;
  const startKbps = opts.startKbps && opts.startKbps > 0 ? Math.round(opts.startKbps) : 0;
  const minKbps = opts.minKbps && opts.minKbps > 0 ? Math.round(opts.minKbps) : 0;

  if (!maxKbps && !startKbps && !minKbps) return sdp;

  const { lines, eol } = splitSdpLines(sdp);
  const range = findVideoSectionRange(lines);
  if (!range) return sdp;

  if (maxKbps > 0) {
    const bLine = `b=AS:${maxKbps}`;
    let existingBIndex = -1;
    let cLineIndex = -1;

    for (let i = range.start + 1; i < range.end; i++) {
      if (lines[i].startsWith('b=AS:')) {
        existingBIndex = i;
        break;
      }
      if (lines[i].startsWith('c=')) {
        cLineIndex = i;
      }
    }

    if (existingBIndex !== -1) {
      lines[existingBIndex] = bLine;
    } else {
      const insertAt = cLineIndex !== -1 ? cLineIndex + 1 : range.start + 1;
      lines.splice(insertAt, 0, bLine);
      range.end += 1;
    }
  }

  const xGoogleParams: Array<[string, number]> = [];
  if (startKbps > 0) xGoogleParams.push(['x-google-start-bitrate', startKbps]);
  if (minKbps > 0) xGoogleParams.push(['x-google-min-bitrate', minKbps]);
  if (maxKbps > 0) xGoogleParams.push(['x-google-max-bitrate', maxKbps]);

  if (xGoogleParams.length > 0) {
    const videoLines = lines.slice(range.start, range.end);
    const h264Pts = new Set<string>();
    for (const line of videoLines) {
      const match = /^a=rtpmap:(\d+)\s+H264\//i.exec(line);
      if (match) h264Pts.add(match[1]);
    }

    for (let i = range.start + 1; i < range.end; i++) {
      const fmtpMatch = /^a=fmtp:(\d+)\s+(.*)$/.exec(lines[i]);
      if (!fmtpMatch) continue;
      const pt = fmtpMatch[1];
      if (!h264Pts.has(pt)) continue;
      const updated = upsertFmtpParams(fmtpMatch[2], xGoogleParams);
      lines[i] = `a=fmtp:${pt} ${updated}`;
    }
  }

  return lines.join(eol);
}
