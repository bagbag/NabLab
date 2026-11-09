import { afterEach, expect, test } from 'vite-plus/test';

import { createFft, type FftAxis } from '../../runtime/gpu-fft';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

const contexts: WebGpuContext[] = [];
afterEach(() => contexts.splice(0).forEach((context) => context.dispose()));

const usage = 128 | 4 | 8; // STORAGE | COPY_SRC | COPY_DST

async function fixture(width: number, height: number) {
  const context = await createWebGpuContext();
  contexts.push(context);
  const device = context.device.gpu,
    fft = createFft(device, { width, height }),
    buffer = device.createBuffer({ size: width * height * 8, usage });
  const upload = (data: Float32Array) =>
    device.queue.writeBuffer(buffer, 0, data as Float32Array<ArrayBuffer>);
  const run = (step: (encoder: GPUCommandEncoder, buffer: GPUBuffer) => void) => {
    const encoder = device.createCommandEncoder();
    step(encoder, buffer);
    device.queue.submit([encoder.finish()]);
  };
  const read = async () => {
    const staging = device.createBuffer({
        size: width * height * 8,
        usage: 8 | 1,
      }),
      encoder = device.createCommandEncoder();
    encoder.copyBufferToBuffer(buffer, 0, staging, 0, width * height * 8);
    device.queue.submit([encoder.finish()]);
    await staging.mapAsync(1);
    const out = new Float32Array(staging.getMappedRange().slice(0));
    staging.destroy();
    return out;
  };
  return { device, fft, buffer, upload, run, read };
}

/** Deterministic noise in [-1, 1) (xorshift). */
function noise(count: number, seed = 1): Float32Array {
  const out = new Float32Array(count);
  let s = seed;
  for (let i = 0; i < count; i++) {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    out[i] = ((s >>> 0) / 2 ** 32) * 2 - 1;
  }
  return out;
}

/** Largest error relative to the largest magnitude of the reference. */
function relativeError(actual: Float32Array, expected: Float32Array | Float64Array): number {
  let worst = 0,
    scale = 0;
  for (let i = 0; i < expected.length; i++) {
    worst = Math.max(worst, Math.abs(actual[i] - expected[i]));
    scale = Math.max(scale, Math.abs(expected[i]));
  }
  return worst / scale;
}

/** CPU oracle: a direct DFT along one axis (f64), row-major interleaved complex. */
function dft(data: Float32Array, width: number, height: number, axes: readonly FftAxis[]): Float64Array {
  let current = Float64Array.from(data);
  for (const axis of axes) {
    const n = axis === 'x' ? width : height,
      lines = axis === 'x' ? height : width,
      next = new Float64Array(current.length);
    for (let line = 0; line < lines; line++) {
      for (let k = 0; k < n; k++) {
        let re = 0,
          im = 0;
        for (let j = 0; j < n; j++) {
          const at = (axis === 'x' ? line * width + j : j * width + line) * 2,
            angle = (-2 * Math.PI * ((j * k) % n)) / n,
            c = Math.cos(angle),
            s = Math.sin(angle);
          re += current[at] * c - current[at + 1] * s;
          im += current[at] * s + current[at + 1] * c;
        }
        const out = (axis === 'x' ? line * width + k : k * width + line) * 2;
        next[out] = re;
        next[out + 1] = im;
      }
    }
    current = next;
  }
  return current;
}

test.each([
  [64, 64],
  [512, 512],
  [2048, 512],
])('forward then inverse returns the input at %i x %i', async (width, height) => {
  const { fft, run, upload, read } = await fixture(width, height),
    input = noise(width * height * 2, width + height);
  upload(input);
  run(fft.forward);
  run(fft.inverse);
  expect(relativeError(await read(), input)).toBeLessThan(1e-5);
});

test('forward matches a CPU DFT on a random 64 x 64, whole and per axis', async () => {
  const { fft, run, upload, read } = await fixture(64, 64),
    input = noise(64 * 64 * 2, 7);
  upload(input);
  run(fft.forward);
  expect(relativeError(await read(), dft(input, 64, 64, ['x', 'y']))).toBeLessThan(1e-4);
  for (const axis of ['x', 'y'] as const) {
    upload(input);
    run((encoder, buffer) => fft.forwardAxis(encoder, buffer, axis));
    expect(relativeError(await read(), dft(input, 64, 64, [axis]))).toBeLessThan(1e-4);
    run((encoder, buffer) => fft.inverseAxis(encoder, buffer, axis));
    expect(relativeError(await read(), input)).toBeLessThan(1e-5);
  }
});

test('a non-square forward matches a CPU DFT', async () => {
  const { fft, run, upload, read } = await fixture(128, 64),
    input = noise(128 * 64 * 2, 3);
  upload(input);
  run(fft.forward);
  expect(relativeError(await read(), dft(input, 128, 64, ['x', 'y']))).toBeLessThan(1e-4);
});

test('one cosine lands in its two bins', async () => {
  const n = 64,
    { fft, run, upload, read } = await fixture(n, n),
    input = new Float32Array(n * n * 2),
    kx = 5,
    ky = 3;
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      input[(y * n + x) * 2] = Math.cos((2 * Math.PI * (kx * x + ky * y)) / n);
    }
  }
  upload(input);
  run(fft.forward);
  const out = await read(),
    hits: number[] = [];
  for (let i = 0; i < n * n; i++) {
    if (Math.hypot(out[i * 2], out[i * 2 + 1]) > 1e-2 * n * n) {
      hits.push(i);
    }
  }
  expect(hits.toSorted((a, b) => a - b)).toEqual(
    [ky * n + kx, (n - ky) * n + (n - kx)].toSorted((a, b) => a - b),
  );
  expect(out[(ky * n + kx) * 2]).toBeCloseTo((n * n) / 2, 1);
});

test('sizes outside the power-of-two range are refused', async () => {
  const context = await createWebGpuContext();
  contexts.push(context);
  for (const [width, height] of [
    [100, 64],
    [64, 32],
    [4096, 64],
  ]) {
    expect(() => createFft(context.device.gpu, { width, height })).toThrow(/power of two/);
  }
});

test('timing: forward plus inverse at 512 x 512 and 1024 x 1024', async () => {
  const lines: string[] = [];
  for (const n of [512, 1024]) {
    const { device, fft, buffer } = await fixture(n, n),
      batch = 50;
    const time = async () => {
      const encoder = device.createCommandEncoder();
      for (let i = 0; i < batch; i++) {
        fft.forward(encoder, buffer);
        fft.inverse(encoder, buffer);
      }
      const start = performance.now();
      device.queue.submit([encoder.finish()]);
      await device.queue.onSubmittedWorkDone();
      return (performance.now() - start) / batch;
    };
    await time();
    const samples = [await time(), await time(), await time()].toSorted((a, b) => a - b);
    lines.push(`${n}x${n} forward+inverse: ${samples[1].toFixed(3)} ms (median of 3 batches of ${batch})`);
  }
  console.log(
    `FFT TIMING ${navigator.userAgent.includes('Firefox') ? 'firefox' : 'chromium'}: ${lines.join('; ')}`,
  );
  expect(lines).toHaveLength(2);
});
