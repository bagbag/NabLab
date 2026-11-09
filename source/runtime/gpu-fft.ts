import fftWgsl from '../fields/fft.wgsl?raw';
import { fftSizeRange, isPowerOfTwo } from '../model/grid-field';

export type FftAxis = 'x' | 'y';

/**
 * A complex 2D FFT on interleaved f32 pairs (re, im), row-major width x height (fx-uqp93, docs/field-experiments.md
 * #grid-foundation). Each call encodes in place on the buffer through an internal ping-pong buffer; the buffer needs
 * STORAGE and COPY_DST usage (the odd-pass result is copied into it) and at least width·height·8 bytes. The forward
 * transform is unscaled, the inverse scales by 1/n per transformed axis, so inverse(forward(x)) = x. Real fields pack
 * with a zero imaginary part.
 */
export type Fft = Readonly<{
  forward(encoder: GPUCommandEncoder, buffer: GPUBuffer): void;
  inverse(encoder: GPUCommandEncoder, buffer: GPUBuffer): void;
  /** One axis only, over every line: 'x' transforms rows, 'y' columns. */
  forwardAxis(encoder: GPUCommandEncoder, buffer: GPUBuffer, axis: FftAxis): void;
  inverseAxis(encoder: GPUCommandEncoder, buffer: GPUBuffer, axis: FftAxis): void;
  dispose(): void;
}>;

// GPUBufferUsage flags (the app's tsconfig has the WebGPU types, not the globals).
const bufferUsage = { copySrc: 4, copyDst: 8, uniform: 64, storage: 128 } as const;

const passBytes = 256, // minUniformBufferOffsetAlignment of the default limits
  passWords = 10;

export function createFft(
  device: GPUDevice,
  { width, height }: Readonly<{ width: number; height: number }>,
): Fft {
  for (const [axis, n] of [
    ['width', width],
    ['height', height],
  ] as const) {
    if (!isPowerOfTwo(n) || n < fftSizeRange.min || n > fftSizeRange.max) {
      throw Error(
        `FFT ${axis} must be a power of two from ${fftSizeRange.min} to ${fftSizeRange.max}, not ${n}`,
      );
    }
  }
  const bytes = width * height * 8,
    scratch = device.createBuffer({
      size: bytes,
      usage: bufferUsage.storage | bufferUsage.copySrc | bufferUsage.copyDst,
    });

  // Twiddles in f64 on the CPU, x's table then y's.
  const table = new Float32Array(width + height), // (width / 2 + height / 2) pairs
    offsets = { x: 0, y: width / 2 };
  for (const [axis, n] of [
    ['x', width],
    ['y', height],
  ] as const) {
    for (let m = 0; m < n / 2; m++) {
      table[(offsets[axis] + m) * 2] = Math.cos((2 * Math.PI * m) / n);
      table[(offsets[axis] + m) * 2 + 1] = -Math.sin((2 * Math.PI * m) / n);
    }
  }
  const twiddles = device.createBuffer({
    size: table.byteLength,
    usage: bufferUsage.storage | bufferUsage.copyDst,
  });
  device.queue.writeBuffer(twiddles, 0, table);

  // Every pass of every (axis, direction) is one aligned uniform entry, chosen by dynamic offset.
  const plans = new Map<string, { first: number; count: number }>(),
    entries: number[][] = [];
  for (const axis of ['x', 'y'] as const) {
    const n = axis === 'x' ? width : height,
      lines = axis === 'x' ? height : width;
    for (const sign of [1, -1]) {
      plans.set(`${axis}${sign}`, { first: entries.length, count: Math.log2(n) });
      for (let p = 1; p < n; p *= 2) {
        entries.push([
          n,
          axis === 'x' ? 1 : width,
          axis === 'x' ? width : 1,
          lines,
          p,
          n / (2 * p),
          offsets[axis],
          axis === 'x' ? 1 : 0,
          sign,
          sign < 0 && p * 2 === n ? 1 / n : 1,
        ]);
      }
    }
  }
  const params = device.createBuffer({
      size: entries.length * passBytes,
      usage: bufferUsage.uniform | bufferUsage.copyDst,
    }),
    packed = new ArrayBuffer(entries.length * passBytes);
  entries.forEach((entry, i) => {
    const view = new DataView(packed, i * passBytes);
    entry.forEach((value, w) =>
      w < 8 ? view.setUint32(w * 4, value, true) : view.setFloat32(w * 4, value, true),
    );
  });
  device.queue.writeBuffer(params, 0, packed);

  const layout = device.createBindGroupLayout({
    entries: [
      {
        binding: 0,
        visibility: 4,
        buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: passWords * 4 },
      },
      { binding: 1, visibility: 4, buffer: { type: 'read-only-storage' } },
      { binding: 2, visibility: 4, buffer: { type: 'read-only-storage' } },
      { binding: 3, visibility: 4, buffer: { type: 'storage' } },
    ],
  });
  const pipeline = device.createComputePipeline({
    layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
    compute: { module: device.createShaderModule({ code: fftWgsl }), entryPoint: 'main' },
  });
  // Per user buffer: [buffer -> scratch, scratch -> buffer]. Weak, so a dropped buffer drops its groups.
  const groups = new WeakMap<GPUBuffer, readonly [GPUBindGroup, GPUBindGroup]>();
  const bindings = (src: GPUBuffer, dst: GPUBuffer) =>
    device.createBindGroup({
      layout,
      entries: [
        { binding: 0, resource: { buffer: params, size: passWords * 4 } },
        { binding: 1, resource: { buffer: twiddles } },
        { binding: 2, resource: { buffer: src } },
        { binding: 3, resource: { buffer: dst } },
      ],
    });

  function run(encoder: GPUCommandEncoder, buffer: GPUBuffer, sign: 1 | -1, axes: readonly FftAxis[]): void {
    if (buffer.size < bytes) {
      throw Error(`FFT buffer holds ${buffer.size} bytes, ${width}x${height} complex needs ${bytes}`);
    }
    let pair = groups.get(buffer);
    if (!pair) {
      groups.set(buffer, (pair = [bindings(buffer, scratch), bindings(scratch, buffer)]));
    }
    let flips = 0;
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    for (const axis of axes) {
      const { first, count } = plans.get(`${axis}${sign}`)!,
        workgroups = Math.ceil((width * height) / 2 / 64),
        x = Math.min(workgroups, 65535);
      for (let i = 0; i < count; i++, flips++) {
        pass.setBindGroup(0, pair[flips % 2], [(first + i) * passBytes]);
        pass.dispatchWorkgroups(x, Math.ceil(workgroups / x));
      }
    }
    pass.end();
    if (flips % 2) {
      encoder.copyBufferToBuffer(scratch, 0, buffer, 0, bytes);
    }
  }

  return {
    forward: (encoder, buffer) => run(encoder, buffer, 1, ['x', 'y']),
    inverse: (encoder, buffer) => run(encoder, buffer, -1, ['x', 'y']),
    forwardAxis: (encoder, buffer, axis) => run(encoder, buffer, 1, [axis]),
    inverseAxis: (encoder, buffer, axis) => run(encoder, buffer, -1, [axis]),
    dispose() {
      scratch.destroy();
      twiddles.destroy();
      params.destroy();
    },
  };
}
