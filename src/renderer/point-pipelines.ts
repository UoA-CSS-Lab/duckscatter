import { createError } from '../errors.js';
import {
  gpuErrorMessage,
  shaderCompilationError,
  WebGPUInitializationError,
} from './gpu-errors.js';
import {
  brushSelectionShader,
  compositeShader,
  countSelectionShader,
  filterComputeShader,
  scatterVertexShader,
  updateIndirectShader,
} from './shaders.js';

/** 警告だけなら続行し、エラーにはシェーダー名と該当行を残す。 */
async function compile(device: GPUDevice, label: string, code: string): Promise<GPUShaderModule> {
  try {
    const module = device.createShaderModule({ label, code });
    const info = await module.getCompilationInfo();
    const error = shaderCompilationError(label, code, info.messages);
    if (error) throw new WebGPUInitializationError(error);
    return module;
  } catch (error) {
    if (error instanceof WebGPUInitializationError) throw error;
    throw new WebGPUInitializationError(
      createError(
        'GPU_SHADER_FAILED',
        `Shader creation failed [${label}]: ${gpuErrorMessage(error)}`,
        {
          cause: error instanceof Error ? error : undefined,
          context: { shader: label },
        }
      )
    );
  }
}

/** パイプラインの検証・コンパイル失敗を、元のメッセージ付きで伝える。 */
async function createPipeline<T>(label: string, create: () => Promise<T>): Promise<T> {
  try {
    return await create();
  } catch (error) {
    throw new WebGPUInitializationError(
      createError(
        'GPU_PIPELINE_FAILED',
        `Pipeline creation failed [${label}]: ${gpuErrorMessage(error)}`,
        {
          cause: error instanceof Error ? error : undefined,
          context: { pipeline: label },
        }
      )
    );
  }
}

/** すべてのパスが同じデバイスと出力形式で作成できてから、一組として描画側に渡す。 */
export async function createPointPipelines(device: GPUDevice, format: GPUTextureFormat) {
  const [filter, indirect, render, composite, brush, count] = await Promise.all([
    compile(device, 'point-visibility-filter', filterComputeShader),
    compile(device, 'point-indirect-arguments', updateIndirectShader),
    compile(device, 'point-render', scatterVertexShader),
    compile(device, 'receded-composite', compositeShader),
    compile(device, 'brush-selection', brushSelectionShader),
    compile(device, 'selection-count', countSelectionShader),
  ]);

  // 各パイプラインの診断名は、対応するシェーダー名に揃える。
  const compute = (module: GPUShaderModule) =>
    createPipeline(module.label, () =>
      device.createComputePipelineAsync({
        label: module.label,
        layout: 'auto',
        compute: { module, entryPoint: 'main' },
      })
    );

  const [
    filterPipeline,
    updateIndirectPipeline,
    renderPipeline,
    compositePipeline,
    brushSelectionPipeline,
    countSelectionPipeline,
  ] = await Promise.all([
    compute(filter),
    compute(indirect),
    createPipeline(render.label, () =>
      device.createRenderPipelineAsync({
        label: render.label,
        layout: 'auto',
        vertex: {
          module: render,
          entryPoint: 'vertexMain',
          buffers: [
            {
              arrayStride: 8,
              stepMode: 'vertex',
              attributes: [{ format: 'float32x2', offset: 0, shaderLocation: 0 }],
            },
          ],
        },
        fragment: {
          module: render,
          entryPoint: 'fragmentMain',
          targets: [
            {
              format,
              blend: {
                color: {
                  srcFactor: 'src-alpha',
                  dstFactor: 'one-minus-src-alpha',
                  operation: 'add',
                },
                alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
              },
            },
          ],
        },
        primitive: { topology: 'triangle-list' },
      })
    ),
    // 受動層は合成時点で既にアルファ乗算済みなので、通常点と異なり色の係数も 1 にする。
    createPipeline(composite.label, () =>
      device.createRenderPipelineAsync({
        label: composite.label,
        layout: 'auto',
        vertex: { module: composite, entryPoint: 'vertexMain' },
        fragment: {
          module: composite,
          entryPoint: 'fragmentMain',
          targets: [
            {
              format,
              blend: {
                color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
                alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
              },
            },
          ],
        },
        primitive: { topology: 'triangle-list' },
      })
    ),
    compute(brush),
    compute(count),
  ]);

  const compositeSampler = device.createSampler({
    magFilter: 'nearest',
    minFilter: 'nearest',
    addressModeU: 'clamp-to-edge',
    addressModeV: 'clamp-to-edge',
  });
  return {
    format,
    filterPipeline,
    updateIndirectPipeline,
    renderPipeline,
    compositePipeline,
    compositeSampler,
    brushSelectionPipeline,
    countSelectionPipeline,
  };
}

export type PointPipelines = Awaited<ReturnType<typeof createPointPipelines>>;
