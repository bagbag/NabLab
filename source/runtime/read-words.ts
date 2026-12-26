import type { WebGpuContext } from './webgpu-context';

/** Copies runs of 32-bit words, `count` each, out of `source` as it stands now; they come one after the other. */
export async function readWords(
  context: WebGpuContext,
  source: GPUBuffer,
  runs: readonly Readonly<{ word: number; count: number }>[],
): Promise<Float32Array> {
  const { gpu } = context.device,
    size = 4 * runs.reduce((sum, { count }) => sum + count, 0),
    staging = gpu.createBuffer({ size, usage: 0x08 | 0x01 }),
    encoder = gpu.createCommandEncoder();
  try {
    let at = 0;
    for (const { word, count } of runs) {
      encoder.copyBufferToBuffer(source, 4 * word, staging, at, 4 * count);
      at += 4 * count;
    }
    context.submit(encoder);
    await staging.mapAsync(0x01);
    return new Float32Array(staging.getMappedRange()).slice();
  } finally {
    staging.destroy();
  }
}
