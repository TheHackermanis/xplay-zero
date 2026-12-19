import type { CompanionStatus, StreamStatsSnapshot } from '../shared/types';

export class StreamHud {
  private root: HTMLDivElement | null = null;
  private visible = true;
  private lastStats: StreamStatsSnapshot | null = null;
  private lastCompanion: CompanionStatus | null = null;

  constructor(onToggle?: (visible: boolean) => void) {
    window.addEventListener('keydown', (e) => {
      if (e.ctrlKey && e.shiftKey && e.code === 'KeyX') {
        e.preventDefault();
        this.visible = !this.visible;
        this.render();
        onToggle?.(this.visible);
      }
    });
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    this.render();
  }

  update(stats: StreamStatsSnapshot | null, companion: CompanionStatus | null): void {
    this.lastStats = stats;
    this.lastCompanion = companion;
    this.render();
  }

  private ensureRoot(): HTMLDivElement | null {
    if (this.root) return this.root;
    if (!document.body) return null;

    const el = document.createElement('div');
    el.id = 'xplay-zero-hud';
    el.style.cssText = [
      'position:fixed',
      'top:8px',
      'right:12px',
      'z-index:2147483647',
      'pointer-events:none',
      'font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace',
      'font-size:11px',
      'line-height:1.35',
      'letter-spacing:0.01em',
      'font-variant-numeric:tabular-nums',
      'color:#e6edf3',
      'background:rgba(10,12,16,0.72)',
      'padding:4px 9px',
      'white-space:nowrap',
      'user-select:none',
    ].join(';');
    document.body.appendChild(el);
    this.root = el;
    return el;
  }

  private render(): void {
    const stats = this.lastStats;
    if (!this.visible || !stats || !stats.active) {
      if (this.root) {
        this.root.style.display = 'none';
      }
      return;
    }

    const el = this.ensureRoot();
    if (!el) return;
    el.style.display = 'block';

    const modeLabel = stats.mode === 'xhome' ? 'xHome' : stats.mode === 'xcloud' ? 'xCloud' : 'Xbox';
    const ipProto = stats.isIpv6 ? 'IPv6' : 'IPv4';
    const macState = this.lastCompanion?.reachable
      ? `${this.lastCompanion.awdlUp ? 'AWDL ON' : 'AWDL OFF'} · ${this.lastCompanion.wifiBand || this.lastCompanion.interfaceType}`
      : 'Mac offline';

    const decoderShort = stats.decoder
      ? stats.decoder.replace(/VideoToolbox/i, 'VT').slice(0, 14)
      : 'HW';

    const parts = [
      modeLabel,
      `${stats.icePath} ${ipProto}`,
      `RTT ${stats.rttMs.toFixed(0)}ms`,
      `Jitter ${stats.jitterMs.toFixed(1)}ms`,
      `Loss ${stats.packetLossPct.toFixed(2)}%`,
      `Buf ${stats.targetBufferMs}/${stats.actualBufferMs.toFixed(0)}ms`,
      `${decoderShort} ${stats.decodeTimeMs.toFixed(1)}ms`,
      `${stats.width}x${stats.height}@${Math.round(stats.fps)}`,
      `${stats.bitrateMbps.toFixed(1)} Mbps`,
      macState,
    ];

    if (stats.casRenderMs !== null) {
      parts.push(`CAS ${stats.casRenderMs.toFixed(1)}ms`);
    }

    el.textContent = parts.join('  ·  ');
  }
}
