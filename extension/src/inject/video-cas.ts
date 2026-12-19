import type { XPlayConfig } from '../shared/types';

const CAS_WGSL = /* wgsl */ `
struct Params {
  sharpness: f32,
};

struct VertexOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
};

@group(0) @binding(0) var samp: sampler;
@group(0) @binding(1) var tex: texture_external;
@group(0) @binding(2) var<uniform> params: Params;

@vertex
fn vsMain(@builtin(vertex_index) vid: u32) -> VertexOut {
  var positions = array<vec2<f32>, 3>(
    vec2<f32>(-1.0, -1.0),
    vec2<f32>(3.0, -1.0),
    vec2<f32>(-1.0, 3.0)
  );
  let p = positions[vid];
  var out: VertexOut;
  out.pos = vec4<f32>(p, 0.0, 1.0);
  out.uv = vec2<f32>((p.x + 1.0) * 0.5, 1.0 - (p.y + 1.0) * 0.5);
  return out;
}

@fragment
fn fsMain(in: VertexOut) -> @location(0) vec4<f32> {
  let dims = vec2<f32>(textureDimensions(tex));
  let px = 1.0 / dims;

  let c = textureSampleBaseClampToEdge(tex, samp, in.uv).rgb;
  let n = textureSampleBaseClampToEdge(tex, samp, in.uv + vec2<f32>(0.0, -px.y)).rgb;
  let s = textureSampleBaseClampToEdge(tex, samp, in.uv + vec2<f32>(0.0, px.y)).rgb;
  let w = textureSampleBaseClampToEdge(tex, samp, in.uv + vec2<f32>(-px.x, 0.0)).rgb;
  let e = textureSampleBaseClampToEdge(tex, samp, in.uv + vec2<f32>(px.x, 0.0)).rgb;

  let minRgb = min(c, min(min(n, s), min(w, e)));
  let maxRgb = max(c, max(max(n, s), max(w, e)));
  let rcpMax = 1.0 / max(maxRgb, vec3<f32>(0.0001));
  var amp = clamp(min(minRgb, 1.0 - maxRgb) * rcpMax, vec3<f32>(0.0), vec3<f32>(1.0));
  amp = 1.0 / max(sqrt(amp), vec3<f32>(0.0001));

  let peak = -1.0 / mix(8.0, 5.0, clamp(params.sharpness, 0.0, 1.0));
  let weight = -1.0 / (amp * (1.0 / -peak));
  let rcpWeight = 1.0 / (4.0 * weight + 1.0);
  let outRgb = clamp(((n + s + w + e) * weight + c) * rcpWeight, vec3<f32>(0.0), vec3<f32>(1.0));

  return vec4<f32>(mix(c, outRgb, clamp(params.sharpness, 0.0, 1.0)), 1.0);
}
`;

export class VideoCasController {
  private video: HTMLVideoElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private callbackId: number | null = null;
  private lastRenderMs: number | null = null;
  private destroyed = false;

  constructor(private readonly getConfig: () => XPlayConfig) {
    this.hookSrcObject();
  }

  getRenderMs(): number | null {
    return this.lastRenderMs;
  }

  refresh(): void {
    const cfg = this.getConfig();
    if (!cfg.enabled || cfg.videoSharpening !== 'cas_webgpu' || !this.video) {
      this.teardownCanvas();
      return;
    }
    this.startWebGpuLoop(this.video);
  }

  private hookSrcObject(): void {
    const desc = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'srcObject');
    if (!desc?.set) return;

    const self = this;
    Object.defineProperty(HTMLMediaElement.prototype, 'srcObject', {
      ...desc,
      set(this: HTMLMediaElement, value: MediaProvider | null) {
        desc.set!.call(this, value);
        const hasVideo =
          value !== null &&
          typeof (value as MediaStream).getVideoTracks === 'function' &&
          (value as MediaStream).getVideoTracks().length > 0;

        if (hasVideo && this instanceof HTMLVideoElement) {
          self.attachVideo(this);
        } else if (this === self.video) {
          self.video = null;
          self.teardownCanvas();
        }
      },
    });
  }

  private attachVideo(video: HTMLVideoElement): void {
    this.video = video;
    video.addEventListener(
      'loadedmetadata',
      () => {
        if (this.getConfig().enabled && this.getConfig().videoSharpening === 'cas_webgpu') {
          this.startWebGpuLoop(video);
        }
      },
      { once: true },
    );
    if (video.videoWidth > 0 && this.getConfig().enabled && this.getConfig().videoSharpening === 'cas_webgpu') {
      this.startWebGpuLoop(video);
    }
  }

  private teardownCanvas(): void {
    if (this.callbackId !== null && this.video && 'cancelVideoFrameCallback' in this.video) {
      this.video.cancelVideoFrameCallback(this.callbackId);
      this.callbackId = null;
    }
    if (this.canvas) {
      this.canvas.remove();
      this.canvas = null;
    }
    this.lastRenderMs = null;
  }

  private async startWebGpuLoop(video: HTMLVideoElement): Promise<void> {
    if (this.canvas || this.destroyed) return;
    const nav = navigator as Navigator & { gpu?: any };
    if (!nav.gpu) return;

    try {
      const adapter = await nav.gpu.requestAdapter({ powerPreference: 'high-performance' });
      if (!adapter) return;
      const device = await adapter.requestDevice();

      const parent = video.parentElement;
      if (!parent) return;

      const canvas = document.createElement('canvas');
      canvas.style.cssText =
        'position:absolute;inset:0;width:100%;height:100%;object-fit:contain;pointer-events:none;z-index:2;';
      parent.appendChild(canvas);
      this.canvas = canvas;

      const context = canvas.getContext('webgpu') as any;
      if (!context) {
        this.teardownCanvas();
        return;
      }

      const format = nav.gpu.getPreferredCanvasFormat();
      context.configure({ device, format, alphaMode: 'opaque' });

      const module = device.createShaderModule({ code: CAS_WGSL });
      const pipeline = device.createRenderPipeline({
        layout: 'auto',
        vertex: { module, entryPoint: 'vsMain' },
        fragment: { module, entryPoint: 'fsMain', targets: [{ format }] },
        primitive: { topology: 'triangle-list' },
      });

      const sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
      const gpuUsage = (globalThis as unknown as { GPUBufferUsage?: { UNIFORM: number; COPY_DST: number } }).GPUBufferUsage ?? {
        UNIFORM: 0x0040,
        COPY_DST: 0x0008,
      };
      const uniformBuf = device.createBuffer({
        size: 16,
        usage: gpuUsage.UNIFORM | gpuUsage.COPY_DST,
      });

      const renderFrame = () => {
        if (!this.canvas || this.video !== video) return;
        const cfg = this.getConfig();
        if (!cfg.enabled || cfg.videoSharpening !== 'cas_webgpu') {
          this.teardownCanvas();
          return;
        }

        if (video.videoWidth > 0 && video.videoHeight > 0) {
          if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;
          }

          const t0 = performance.now();
          try {
            device.queue.writeBuffer(uniformBuf, 0, new Float32Array([cfg.sharpness, 0, 0, 0]));
            const externalTex = device.importExternalTexture({ source: video });
            const bindGroup = device.createBindGroup({
              layout: pipeline.getBindGroupLayout(0),
              entries: [
                { binding: 0, resource: sampler },
                { binding: 1, resource: externalTex },
                { binding: 2, resource: { buffer: uniformBuf } },
              ],
            });

            const encoder = device.createCommandEncoder();
            const pass = encoder.beginRenderPass({
              colorAttachments: [
                {
                  view: context.getCurrentTexture().createView(),
                  loadOp: 'clear',
                  storeOp: 'store',
                },
              ],
            });
            pass.setPipeline(pipeline);
            pass.setBindGroup(0, bindGroup);
            pass.draw(3);
            pass.end();
            device.queue.submit([encoder.finish()]);
            this.lastRenderMs = performance.now() - t0;
          } catch {
            // Skip frame on transient texture import error
          }
        }

        if ('requestVideoFrameCallback' in video) {
          this.callbackId = video.requestVideoFrameCallback(renderFrame);
        }
      };

      if ('requestVideoFrameCallback' in video) {
        this.callbackId = video.requestVideoFrameCallback(renderFrame);
      }
    } catch {
      this.teardownCanvas();
    }
  }
}
