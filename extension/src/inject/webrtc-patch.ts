import { AdaptiveJitterController } from '../shared/adaptive-jitter';
import { patchSdpVideoBitrate, reorderH264Profiles } from '../shared/sdp';
import type { StreamStatsSnapshot, XPlayConfig } from '../shared/types';

export interface WebRtcCallbacks {
  getConfig: () => XPlayConfig;
  getMode: () => 'xhome' | 'xcloud' | 'unknown';
  getCasRenderMs: () => number | null;
  onSessionState: (active: boolean) => void;
  onStats: (stats: StreamStatsSnapshot) => void;
}

function applyReceiverTargets(pc: RTCPeerConnection, targetMs: number): void {
  const targetSec = targetMs / 1000;
  for (const receiver of pc.getReceivers()) {
    const r = receiver as RTCRtpReceiver & {
      jitterBufferTarget?: number | null;
      playoutDelayHint?: number | null;
    };
    try {
      if ('jitterBufferTarget' in r) {
        r.jitterBufferTarget = targetMs;
      }
      if ('playoutDelayHint' in r) {
        r.playoutDelayHint = targetSec;
      }
    } catch {
      // Ignore unsupported receiver properties
    }
  }
}

function patchLocalDescription(
  desc: RTCLocalSessionDescriptionInit,
  cfg: XPlayConfig,
): RTCLocalSessionDescriptionInit {
  if (!desc.sdp || !cfg.enabled) return desc;

  let sdp = reorderH264Profiles(desc.sdp, cfg.codecProfile);
  sdp = patchSdpVideoBitrate(sdp, {
    maxKbps: cfg.maxBitrateMbps > 0 ? cfg.maxBitrateMbps * 1000 : 0,
  });

  return { type: desc.type, sdp };
}

export function installWebRtcPatch(callbacks: WebRtcCallbacks): {
  updateLatencyMode: () => void;
} {
  const NativePeerConnection = window.RTCPeerConnection;
  if (typeof NativePeerConnection !== 'function') {
    return { updateLatencyMode: () => {} };
  }

  let activePc: RTCPeerConnection | null = null;
  let statsTimer: number | null = null;
  let clampTimer: number | null = null;
  const jitterCtrl = new AdaptiveJitterController(callbacks.getConfig().latencyMode);

  const stopMonitoring = () => {
    if (statsTimer !== null) {
      window.clearInterval(statsTimer);
      statsTimer = null;
    }
    if (clampTimer !== null) {
      window.clearInterval(clampTimer);
      clampTimer = null;
    }
    if (activePc) {
      activePc = null;
      callbacks.onSessionState(false);
    }
  };

  const startMonitoring = (pc: RTCPeerConnection) => {
    if (activePc === pc) return;
    stopMonitoring();
    activePc = pc;
    jitterCtrl.setMode(callbacks.getConfig().latencyMode);
    applyReceiverTargets(pc, jitterCtrl.getTargetMs());
    console.info(`[XPlay Zero] Session monitoring started (jitterTarget=${jitterCtrl.getTargetMs()}ms)`);
    callbacks.onSessionState(true);

    clampTimer = window.setInterval(() => {
      if (activePc === pc && callbacks.getConfig().enabled) {
        applyReceiverTargets(pc, jitterCtrl.getTargetMs());
      }
    }, 250);

    let prevBytes = 0;
    let prevTs = 0;
    let prevPacketsRecv = 0;
    let prevPacketsLost = 0;
    let prevDecodeTime = 0;
    let prevFramesDecoded = 0;
    let prevJitterDelay = 0;
    let prevJitterEmitted = 0;

    statsTimer = window.setInterval(async () => {
      if (activePc !== pc) return;
      if (pc.connectionState === 'closed' || pc.connectionState === 'failed') {
        stopMonitoring();
        return;
      }

      try {
        const report = await pc.getStats();
        let inboundVideo: Record<string, unknown> | null = null;
        let selectedPair: Record<string, unknown> | null = null;
        const candidates = new Map<string, Record<string, unknown>>();
        const codecs = new Map<string, Record<string, unknown>>();

        report.forEach((stat) => {
          const s = stat as unknown as Record<string, unknown>;
          if (s.type === 'inbound-rtp' && s.kind === 'video') {
            inboundVideo = s;
          } else if (s.type === 'candidate-pair' && (s.nominated || s.state === 'succeeded')) {
            if (!selectedPair || s.nominated) {
              selectedPair = s;
            }
          } else if (s.type === 'local-candidate' || s.type === 'remote-candidate') {
            candidates.set(String(s.id), s);
          } else if (s.type === 'codec') {
            codecs.set(String(s.id), s);
          }
        });

        if (!inboundVideo) return;
        const v = inboundVideo as Record<string, unknown>;
        const nowTs = Number(v.timestamp ?? performance.now());
        const bytes = Number(v.bytesReceived ?? 0);
        const packetsRecv = Number(v.packetsReceived ?? 0);
        const packetsLost = Number(v.packetsLost ?? 0);
        const decodeTime = Number(v.totalDecodeTime ?? 0);
        const framesDecoded = Number(v.framesDecoded ?? 0);
        const jitterDelay = Number(v.jitterBufferDelay ?? 0);
        const jitterEmitted = Number(v.jitterBufferEmittedCount ?? 0);

        let bitrateMbps = 0;
        let packetLossPct = 0;
        if (prevTs > 0 && nowTs > prevTs) {
          const dtSec = (nowTs - prevTs) / 1000;
          bitrateMbps = ((bytes - prevBytes) * 8) / dtSec / 1_000_000;
          const dRecv = Math.max(0, packetsRecv - prevPacketsRecv);
          const dLost = Math.max(0, packetsLost - prevPacketsLost);
          const total = dRecv + dLost;
          if (total > 0) {
            packetLossPct = (dLost / total) * 100;
          }
        }

        const dDecode = Math.max(0, decodeTime - prevDecodeTime);
        const dFrames = Math.max(0, framesDecoded - prevFramesDecoded);
        const decodeTimeMs = dFrames > 0 ? (dDecode / dFrames) * 1000 : 0;

        const dJDelay = Math.max(0, jitterDelay - prevJitterDelay);
        const dJEmitted = Math.max(0, jitterEmitted - prevJitterEmitted);
        const actualBufferMs = dJEmitted > 0 ? (dJDelay / dJEmitted) * 1000 : 0;

        prevTs = nowTs;
        prevBytes = bytes;
        prevPacketsRecv = packetsRecv;
        prevPacketsLost = packetsLost;
        prevDecodeTime = decodeTime;
        prevFramesDecoded = framesDecoded;
        prevJitterDelay = jitterDelay;
        prevJitterEmitted = jitterEmitted;

        const jitterMs = Number(v.jitter ?? 0) * 1000;
        const nextTargetMs = jitterCtrl.update({ packetLossPct, jitterMs });
        if (callbacks.getConfig().enabled) {
          applyReceiverTargets(pc, nextTargetMs);
        }

        let rttMs = 0;
        let icePath = 'DIRECT';
        let isIpv6 = false;
        let remoteIp = '';

        if (selectedPair) {
          const sp = selectedPair as Record<string, unknown>;
          rttMs = Number(sp.currentRoundTripTime ?? 0) * 1000;
          const remoteCand = candidates.get(String(sp.remoteCandidateId));
          const localCand = candidates.get(String(sp.localCandidateId));
          const remoteType = String(remoteCand?.candidateType ?? '');
          const localType = String(localCand?.candidateType ?? '');
          if (remoteType === 'relay' || localType === 'relay') {
            icePath = 'TURN RELAY';
          }
          remoteIp = String(remoteCand?.address ?? remoteCand?.ip ?? '');
          isIpv6 = remoteIp.includes(':');
        }

        const codecObj = codecs.get(String(v.codecId));
        const codec = String(codecObj?.mimeType ?? 'video/H264').replace('video/', '');

        callbacks.onStats({
          active: true,
          mode: callbacks.getMode(),
          icePath,
          isIpv6,
          remoteIp,
          rttMs,
          jitterMs,
          packetLossPct,
          targetBufferMs: nextTargetMs,
          actualBufferMs,
          decoder: String(v.decoderImplementation ?? 'HW'),
          decodeTimeMs,
          width: Number(v.frameWidth ?? 0),
          height: Number(v.frameHeight ?? 0),
          fps: Number(v.framesPerSecond ?? 0),
          bitrateMbps: Math.max(0, bitrateMbps),
          codec,
          framesDropped: Number(v.framesDropped ?? 0),
          casRenderMs: callbacks.getCasRenderMs(),
        });
      } catch {
        // Ignore transient getStats error
      }
    }, 1000);
  };

  const nativeSetLocalDescription = NativePeerConnection.prototype.setLocalDescription as (
    this: RTCPeerConnection,
    description?: RTCLocalSessionDescriptionInit,
  ) => Promise<void>;
  NativePeerConnection.prototype.setLocalDescription = async function (
    this: RTCPeerConnection,
    description?: RTCLocalSessionDescriptionInit,
  ) {
    const cfg = callbacks.getConfig();
    if (arguments.length === 0 || !cfg.enabled || !description?.sdp) {
      return nativeSetLocalDescription.apply(this, arguments as unknown as [RTCLocalSessionDescriptionInit?]);
    }
    const patched = patchLocalDescription(description, cfg);
    console.info(`[XPlay Zero] Patched local SDP (profile=${cfg.codecProfile}, maxMbps=${cfg.maxBitrateMbps})`);
    try {
      const res = await nativeSetLocalDescription.call(this, patched);
      if (patched.sdp?.includes('m=video')) {
        startMonitoring(this);
      }
      return res;
    } catch (err) {
      console.warn('[XPlay Zero] Patched SDP rejected, falling back to native SDP:', err);
      return nativeSetLocalDescription.call(this, { type: description.type, sdp: description.sdp });
    }
  };

  const nativeCreateDataChannel = NativePeerConnection.prototype.createDataChannel;
  NativePeerConnection.prototype.createDataChannel = function (
    label: string,
    dataChannelDict?: RTCDataChannelInit,
  ) {
    const dc = nativeCreateDataChannel.call(this, label, dataChannelDict);
    if (label === 'message') {
      dc.addEventListener('message', (event) => {
        const cfg = callbacks.getConfig();
        if (!cfg.enabled || !cfg.preventIdleDisconnect || typeof event.data !== 'string') return;
        if (event.data.includes('WarningForBeingIdle')) {
          try {
            dc.send(
              JSON.stringify({
                content: '{}',
                id: crypto.randomUUID(),
                target: '/streaming/session/keepalive',
                type: 'Message',
              }),
            );
          } catch {
            // ignore
          }
        }
      });
    }
    return dc;
  };

  const WrappedPeerConnection = function (
    this: RTCPeerConnection,
    configuration?: RTCConfiguration,
  ): RTCPeerConnection {
    const pc = new NativePeerConnection(configuration);

    pc.addEventListener('track', (ev) => {
      if (ev.track.kind === 'video') {
        startMonitoring(pc);
      }
    });

    pc.addEventListener('connectionstatechange', () => {
      if (pc.connectionState === 'connected') {
        console.info('[XPlay Zero] RTCPeerConnection connected');
        startMonitoring(pc);
      } else if (
        pc.connectionState === 'closed' ||
        pc.connectionState === 'failed'
      ) {
        stopMonitoring();
      }
    });

    return pc;
  } as unknown as typeof RTCPeerConnection;

  WrappedPeerConnection.prototype = NativePeerConnection.prototype;
  Object.setPrototypeOf(WrappedPeerConnection, NativePeerConnection);
  window.RTCPeerConnection = WrappedPeerConnection;

  return {
    updateLatencyMode: () => {
      const target = jitterCtrl.setMode(callbacks.getConfig().latencyMode);
      if (activePc) {
        applyReceiverTargets(activePc, target);
      }
    },
  };
}
