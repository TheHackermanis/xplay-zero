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

  const preferredPrefix = profile === 'high' ? '4d' : '42e';
  const preferredPts: string[] = [];
  const remainingPts: string[] = [];

  for (const pt of payloadTypes) {
    const profileId = profiles.get(pt);
    if (profileId && profileId.startsWith(preferredPrefix)) {
      preferredPts.push(pt);
    } else {
      remainingPts.push(pt);
    }
  }

  if (preferredPts.length === 0) return sdp;

  lines[range.start] = [...header, ...preferredPts, ...remainingPts].join(' ');
  return lines.join(eol);
}

export interface BitratePatchOptions {
  maxKbps?: number;
}

export function patchSdpVideoBitrate(sdp: string, opts: BitratePatchOptions): string {
  if (!sdp) return sdp;

  const maxKbps = opts.maxKbps && opts.maxKbps > 0 ? Math.round(opts.maxKbps) : 0;
  if (!maxKbps) return sdp;

  const { lines, eol } = splitSdpLines(sdp);
  const range = findVideoSectionRange(lines);
  if (!range) return sdp;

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
  }

  return lines.join(eol);
}
