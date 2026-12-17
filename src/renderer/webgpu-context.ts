import { createError } from '../errors.js';
import type { ScatterPlotError } from '../types.js';

/**
 * WebGPUコンテキストを管理するクラス
 */
export class WebGPUContext {
  /** 設定済みの描画面だけを有効とし、デバイス喪失時は対で無効化する。 */
  private surface: { device: GPUDevice; context: GPUCanvasContext } | null = null;
  private disposed = false;
  private readonly reportedErrors = new Set<string>();

  constructor(private readonly onError?: (error: ScatterPlotError) => void) {}

  /** バッファ操作には、現在の描画面に結び付いたデバイスだけを使う。 */
  get device(): GPUDevice | null {
    return this.surface?.device ?? null;
  }

  /** 描画方式にかかわらず、表示先のテクスチャはそのフレームのパス開始時に取得する。 */
  beginCanvasPass(
    encoder: GPUCommandEncoder,
    clearValue: GPUColor,
    timestampWrites?: GPURenderPassTimestampWrites
  ): GPURenderPassEncoder {
    if (!this.surface) throw new Error('WebGPU canvas not initialized');
    return encoder.beginRenderPass({
      timestampWrites,
      colorAttachments: [
        {
          view: this.surface.context.getCurrentTexture().createView(),
          clearValue,
          loadOp: 'clear',
          storeOp: 'store',
        },
      ],
    });
  }

  /** 毎フレーム繰り返す同じ GPU エラーで、利用側の通知が埋まらないようにする。 */
  reportError(error: ScatterPlotError): void {
    if (this.disposed) return;
    const key = `${error.code}:${error.message}`;
    if (this.reportedErrors.has(key)) return;
    // メッセージが変化し続けても、診断用のキャッシュは一定件数に抑える。
    if (this.reportedErrors.size >= 32) {
      const oldest = this.reportedErrors.values().next().value;
      if (oldest !== undefined) this.reportedErrors.delete(oldest);
    }
    this.reportedErrors.add(key);
    if (this.onError) this.onError(error);
    else {
      // eslint-disable-next-line no-console
      console.warn('[duckscatter]', `${error.code}: ${error.message}`);
    }
  }

  /** エラーを画面へ渡しても、ブラウザ自身のコンソール出力は抑制しない。 */
  private readonly onUncapturedError = (event: GPUUncapturedErrorEvent): void => {
    this.reportError(
      createError(
        'GPU_UNCAPTURED_ERROR',
        `${event.error.constructor.name}: ${event.error.message}`,
        {
          context: { errorType: event.error.constructor.name },
        }
      )
    );
  };

  /**
   * WebGPUを初期化する
   * @param canvas 描画対象のHTMLCanvasElement
   */
  async initialize(canvas: HTMLCanvasElement) {
    if (this.surface) this.destroy();
    this.disposed = false;
    this.reportedErrors.clear();
    if (!navigator.gpu) {
      throw new Error(
        'WebGPU is not supported in this browser. ' +
          'Please use Chrome 113+, Edge 113+, or Safari 18+ with WebGPU enabled.'
      );
    }

    let adapter: GPUAdapter | null = null;

    try {
      adapter = await navigator.gpu.requestAdapter({
        powerPreference: 'high-performance',
      });
    } catch {
      // empty
    }

    if (!adapter) {
      try {
        adapter = await navigator.gpu.requestAdapter();
      } catch {
        // empty
      }
    }

    if (!adapter) {
      try {
        adapter = await navigator.gpu.requestAdapter({
          powerPreference: 'low-power',
        });
      } catch {
        // empty
      }
    }

    if (!adapter) {
      throw new Error(
        'Failed to get GPU adapter. Possible reasons:\n' +
          '1. WebGPU is disabled in browser flags\n' +
          '2. Your GPU is blocklisted\n' +
          '3. GPU drivers need updating\n' +
          '4. Running in a virtual machine without GPU access\n\n' +
          'For Chrome/Edge: Visit chrome://gpu to check WebGPU status\n' +
          'For Safari: Ensure macOS Sonoma 14.4+ with Safari 18+'
      );
    }

    let device: GPUDevice;
    try {
      // GPU 側の経過時間を測れる環境では、自動 LOD に使う任意機能を有効にする。
      device = await adapter.requestDevice({
        requiredFeatures: adapter.features.has('timestamp-query') ? ['timestamp-query'] : [],
      });
    } catch (e) {
      throw new Error(`Failed to get GPU device: ${e}`, { cause: e });
    }

    if (this.disposed) {
      device.destroy();
      return null;
    }

    const format = navigator.gpu.getPreferredCanvasFormat();
    device.addEventListener('uncapturederror', this.onUncapturedError);
    try {
      const context = canvas.getContext('webgpu');
      if (!context) throw new Error('Failed to get WebGPU context from canvas');
      context.configure({ device, format, alphaMode: 'premultiplied' });
      this.surface = { device, context };
    } catch (error) {
      device.removeEventListener('uncapturederror', this.onUncapturedError);
      device.destroy();
      throw error;
    }

    void device.lost.then((info) => {
      // destroy() や新しいデバイスへの切り替えで生じた、古いデバイスの通知は捨てる。
      if (this.device !== device) return;
      this.releaseSurface();
      this.reportError(
        createError('GPU_DEVICE_LOST', `GPU device lost (${info.reason}): ${info.message}`, {
          context: { reason: info.reason },
        })
      );
    });

    return { device, format };
  }

  /** デバイスを切り替えた後に、直前のフレームのテクスチャを再取得しないようにする。 */
  private releaseSurface(): void {
    if (!this.surface) return;
    const { device, context } = this.surface;
    this.surface = null;
    device.removeEventListener('uncapturederror', this.onUncapturedError);
    context.unconfigure();
  }

  /**
   * WebGPUリソースを破棄する
   */
  destroy(): void {
    this.disposed = true;
    const device = this.device;
    this.releaseSurface();
    device?.destroy();
    this.reportedErrors.clear();
  }
}
