import { afterEach, expect, test, vi } from 'vite-plus/test';

import { createScalarGpu } from '../../runtime/scalar-gpu';
import type {
  ScalarGpu,
  ScalarGpuInstruction,
  ScalarGpuMethod,
  ScalarGpuPlan,
  ScalarGpuView,
} from '../../runtime/scalar-gpu';
import { contourCell } from '../../visuals';
import { sparseArray } from '../fixtures/sparse-array';
let device: ScalarGpu | undefined;
afterEach(() => {
  device?.dispose();
  device = undefined;
});
function setup() {
  const canvas = new OffscreenCanvas(128, 128);
  device = createScalarGpu(canvas);
  return { gpu: device, canvas };
}
const constant = (id: string, value: number, gain = 1, offset = 0): ScalarGpuInstruction => ({
  id,
  kind: 'constant',
  value,
  gain,
  offset,
});
const plan = (instructions: ScalarGpuInstruction[], result = instructions.length - 1): ScalarGpuPlan => ({
  instructions,
  result,
});
const palette = new Uint8Array(1024).fill(255);
const view = (extra: Partial<ScalarGpuView> = {}): ScalarGpuView => ({
  width: 128,
  height: 128,
  palette,
  threshold: 0,
  colorMin: -1,
  colorMax: 1,
  heatmap: false,
  contour: true,
  contourWidth: 2,
  background: [1, 1, 1, 1],
  contourColor: [0, 0, 0, 1],
  ...extra,
});
function pixels(canvas: OffscreenCanvas) {
  const gl = canvas.getContext('webgl2')!;
  const bytes = new Uint8Array(canvas.width * canvas.height * 4);
  gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
  expect(gl.getError()).toBe(gl.NO_ERROR);
  return (x: number, y: number) => bytes[((canvas.height - 1 - y) * canvas.width + x) * 4];
}

test('native Gaussian uniforms handle negative and cumulative rotations without recompilation or CPU grids', () => {
  const { gpu } = setup();
  let expectedCompile = 0;
  for (const n of [2, 16, 17, 1024]) {
    for (const angle of [-0.1, -1.3, -2.7]) {
      const c = Math.cos(angle),
        s = Math.sin(angle),
        sx = 3,
        sy = 5;
      const inverse: [number, number, number, number, number, number] = [
        c * sx,
        s * sx,
        -(c * 0.4 + s * 0.6) * sx,
        -s * sy,
        c * sy,
        (s * 0.4 - c * 0.6) * sy,
      ];
      gpu.compute(plan([{ id: 'g', kind: 'gaussian', inverse, gain: 1.2, offset: -0.1 }]), n, []);
      expectedCompile ||= gpu.stats.compileCount;
      const coords: [[number, number], [number, number]] = [
        [0, 0],
        [Math.floor(n / 2), Math.floor(n / 2)],
      ];
      const values = gpu.gather(coords);
      coords.forEach(([x, y], i) => {
        const wx = x / (n - 1),
          wy = y / (n - 1),
          a = inverse[0] * wx + inverse[1] * wy + inverse[2],
          b = inverse[3] * wx + inverse[4] * wy + inverse[5];
        expect(values[i]).toBeCloseTo(1.2 * (Math.exp(-a * a - b * b) - 0.1), 5);
      });
      expect(gpu.stats.compileCount).toBe(expectedCompile);
      expect(gpu.summary().sampleCount).toBeLessThanOrEqual(4096);
    }
  }
  expect(gpu.stats.uploadedBytes).toBe(0);
  expect(gpu.stats.nativeCpuSamples).toBe(0);
});

test('all seven ordered reducers, modifiers, empty reductions and explicit subtract zero base', () => {
  const { gpu } = setup();
  const expected: Record<ScalarGpuMethod, number> = {
    sum: 9,
    subtract: -5,
    mean: 3,
    max: 4,
    min: 2,
    product: 24,
    rss: Math.sqrt(29),
  };
  for (const method of Object.keys(expected) as ScalarGpuMethod[]) {
    const nodes = [
      constant('a', 2),
      constant('b', 3),
      constant('c', 4),
      { id: 'r', kind: 'reduce', method, operands: [0, 1, 2], gain: 0.5, offset: 2 } as ScalarGpuInstruction,
    ];
    gpu.compute(plan(nodes), 17, []);
    expect(gpu.gather([[3, 8]])[0]).toBeCloseTo(0.5 * (expected[method] + 2), 5);
    gpu.compute(plan([{ id: 'empty', kind: 'reduce', method, operands: [], gain: 2, offset: 0.25 }]), 2, []);
    expect(gpu.gather([[0, 0]])[0]).toBe(0.5);
  }
  gpu.compute(
    plan([
      constant('zero', 0),
      constant('child', 3),
      { id: 'subtract', kind: 'reduce', method: 'subtract', operands: [0, 1], gain: 1, offset: 0 },
    ]),
    2,
    [],
  );
  expect(gpu.gather([[0, 0]])[0]).toBe(-3);
  // The raw product exceeds the contribution limit; its postmodifier does not.
  gpu.compute(
    plan([
      constant('a', 500),
      constant('b', 500),
      constant('c', 500),
      { id: 'product', kind: 'reduce', method: 'product', operands: [0, 1, 2], gain: 0.001, offset: 0 },
    ]),
    2,
    [],
  );
  expect(gpu.gather([[0, 0]])[0]).toBeCloseTo(125000, 0);
});

test('painted/raw inputs upload before gain, retain ordering across multiple textures and binding edits compile', () => {
  const { gpu } = setup();
  const a = new Float32Array(17 * 17).fill(1.1e6),
    b = new Float32Array(17 * 17).fill(0.25);
  a[1] = 20;
  const make = (gain: number, input = 0) =>
    plan([
      { id: 'a', kind: 'input', input, gain, offset: 0 },
      { id: 'b', kind: 'input', input: 1, gain: 1, offset: 0 },
      { id: 'sum', kind: 'reduce', method: 'sum', operands: [0, 1], gain: 1, offset: 0 },
    ]);
  gpu.compute(make(0.5), 17, [a, b]);
  expect([
    ...gpu.gather([
      [0, 0],
      [1, 0],
    ]),
  ]).toEqual([550000.25, 10.25]);
  const count = gpu.stats.compileCount;
  gpu.compute(make(0.25), 17, [a, b]);
  expect(gpu.stats.compileCount).toBe(count);
  gpu.compute(make(0.25, 1), 17, [a, b]);
  expect(gpu.stats.compileCount).toBe(count + 1);
  expect(gpu.gather([[0, 0]])[0]).toBe(0.3125);
});

test('invalid intermediates and ingress reject transactionally without resource growth', () => {
  const { gpu } = setup();
  gpu.compute(plan([constant('valid', 0.75)]), 16, []);
  const before = gpu.summary();
  gpu.gather([[0, 0]]);
  const resources = gpu.stats;
  const invalid = plan([constant('invalid', 1.1e6), constant('otherwiseValid', 1)]);
  for (let i = 0; i < 3; i++) {
    expect(() => gpu.compute(invalid, 17, [])).toThrow(/invalid intermediate/);
    expect(gpu.gather([[0, 0]])[0]).toBe(0.75);
    expect(gpu.summary()).toEqual(before);
    expect(gpu.stats.liveTextures).toBe(resources.liveTextures);
    expect(gpu.stats.liveFramebuffers).toBe(resources.liveFramebuffers);
    expect(gpu.stats.livePrograms).toBe(resources.livePrograms);
  }
  const raw = new Float32Array(16 * 16);
  raw[16] = NaN;
  expect(() =>
    gpu.compute(plan([{ id: 'input', kind: 'input', input: 0, gain: 0, offset: 0 }]), 16, [raw]),
  ).toThrow(/finite Float32/);
  for (const bad of [
    plan([constant('same', 1), constant('same', 2)]),
    plan([{ id: 'bad', kind: 'reduce', method: 'sum', operands: [0], gain: 1, offset: 0 }]),
    plan([constant('bad', NaN)]),
  ]) {
    expect(() => gpu.compute(bad, 16, [])).toThrow();
  }
  expect(() => gpu.compute(plan([constant('a', 1)]), 1025, [])).toThrow(/Grid/);
  expect(() => gpu.gather(Array.from({ length: 257 }, () => [0, 0] as const))).toThrow(/256/);
  expect(() => gpu.gather([[0.5, 0]])).toThrow(/integer/);
  expect(gpu.summary()).toEqual(before);
  gpu.compute(plan([constant('valid', 0.5)]), 17, []);
  expect(gpu.summary().generation).toBe(before.generation + 1);
});

test('GPU extrema include an unsampled spike and histogram is committed for every field', () => {
  const { gpu } = setup(),
    raw = new Float32Array(128 * 128);
  raw[65 * 128 + 65] = 7;
  raw[12] = -3;
  gpu.compute(plan([{ id: 'paint', kind: 'input', input: 0, gain: 1, offset: 0 }]), 128, [raw]);
  const summary = gpu.summary();
  expect(summary.min).toBe(-3);
  expect(summary.max).toBe(7);
  expect(summary.sampleCount).toBe(4096);
  expect(summary.histogram.reduce((a, b) => a + b, 0)).toBe(4096);
  const readbacks = gpu.stats.readbackValues;
  summary.histogram[0] = 999;
  gpu.render(view());
  expect(gpu.stats.readbackValues).toBe(readbacks);
  expect(gpu.summary().histogram[0]).not.toBe(999);
});

test('gather batches 256 ordered lattice queries into one readback and leaves committed state unchanged', () => {
  const { gpu, canvas } = setup(),
    gl = canvas.getContext('webgl2')!;
  const n = 17,
    raw = Float32Array.from({ length: n * n }, (_, i) => Math.fround((i - 137) * 0.125));
  gpu.compute(plan([{ id: 'field', kind: 'input', input: 0, gain: 1, offset: 0 }]), n, [raw]);
  const points = Array.from({ length: 250 }, (_, i) => [i % 17, (i * 7) % 17] as const);
  points.push([0, 0], [16, 16], [0, 0], [16, 16], [16, 0], [0, 16]);
  const before = gpu.stats,
    summary = gpu.summary(),
    reads = vi.spyOn(gl, 'readPixels');
  try {
    const values = gpu.gather(points);
    expect([...values]).toEqual(points.map(([x, y]) => raw[y * n + x]));
    expect(reads).toHaveBeenCalledTimes(1);
    expect(reads.mock.calls[0].slice(0, 6)).toEqual([0, 0, 16, 16, gl.RGBA, gl.FLOAT]);
    expect(reads.mock.calls[0][6] as Float32Array).toHaveLength(16 * 16 * 4);
    expect(gpu.stats).toEqual({
      ...before,
      liveTextures: before.liveTextures + 1,
      liveFramebuffers: before.liveFramebuffers + 1,
      livePrograms: before.livePrograms + 1,
      readbackValues: before.readbackValues + 256,
    });
    expect(gpu.summary()).toEqual(summary);
    expect(gpu.gather([])).toHaveLength(0);
    expect(reads).toHaveBeenCalledTimes(1);
  } finally {
    reads.mockRestore();
  }
  const resources = gpu.stats;
  const allocations = vi.spyOn(gl, 'createTexture'),
    invalidReads = vi.spyOn(gl, 'readPixels');
  try {
    expect(() => gpu.gather([[17, 0]])).toThrow(/integer lattice points/);
    expect(allocations).not.toHaveBeenCalled();
    expect(invalidReads).not.toHaveBeenCalled();
  } finally {
    allocations.mockRestore();
    invalidReads.mockRestore();
  }
  expect(gpu.stats.liveTextures).toBe(resources.liveTextures);
  expect(gpu.stats.liveFramebuffers).toBe(resources.liveFramebuffers);
  expect(gpu.stats.livePrograms).toBe(resources.livePrograms);
  gpu.dispose();
  expect(gpu.stats.liveTextures).toBe(0);
  expect(gpu.stats.liveFramebuffers).toBe(0);
  expect(gpu.stats.livePrograms).toBe(0);
});

test('classic coarse saddle contours match straight reference segments for all ambiguity modes, equality high and raster sizes', () => {
  const { gpu, canvas } = setup();
  const source = plan([{ id: 'paint', kind: 'input', input: 0, gain: 1, offset: 0 }]);
  const cases = Array.from({ length: 16 }, (_, code) => [
    [code & 1 ? 1 : -1, code & 2 ? 1 : -1],
    [code & 8 ? 1 : -1, code & 4 ? 1 : -1],
  ]);
  cases.push(
    [
      [0, -1],
      [-1, 1],
    ],
    [
      [2, -1],
      [-1, 2],
    ],
    [
      [0, 0],
      [-1, -1],
    ],
    [
      [0, 1],
      [-1, 0],
    ],
  );
  for (const field of cases) {
    gpu.compute(source, 2, [new Float32Array(field.flat())]);
    for (const ambiguity of ['center', 'high', 'low'] as const) {
      for (const [width, height] of [
        [128, 128],
        [193, 117],
      ]) {
        gpu.render(view({ width, height, ambiguity }));
        const at = pixels(canvas),
          reference = contourCell(field, 0, 0, 0, ambiguity);
        for (const [a, b] of reference.segments) {
          for (const t of [0.25, 0.5, 0.75]) {
            const x = Math.floor((a.x + (b.x - a.x) * t) * width),
              y = Math.floor((a.y + (b.y - a.y) * t) * height);
            if (x >= 0 && y >= 0 && x < width && y < height) {
              expect(at(x, y)).toBe(0);
            }
          }
        }
        // Interior raster points must follow straight segments, not a bilinear isoline.
        for (const [x, y] of [
          [0.25, 0.25],
          [0.25, 0.75],
          [0.5, 0.5],
          [0.75, 0.25],
          [0.75, 0.75],
        ]) {
          const px = Math.floor(x * width),
            py = Math.floor(y * height),
            q = { x: (px + 0.5) / width, y: (py + 0.5) / height };
          const distance = Math.min(
            ...reference.segments.map(([a, b]) => {
              const ax = a.x * width,
                ay = a.y * height,
                dx = (b.x - a.x) * width,
                dy = (b.y - a.y) * height;
              const s = dx * dx + dy * dy;
              const t =
                s === 0
                  ? 0
                  : Math.max(0, Math.min(1, ((q.x * width - ax) * dx + (q.y * height - ay) * dy) / s));
              return Math.hypot(q.x * width - ax - t * dx, q.y * height - ay - t * dy);
            }),
          );
          if (distance < 0.8) {
            expect(at(px, py)).toBe(0);
          }
          if (distance > 1.2) {
            expect(at(px, py)).toBe(255);
          }
        }
      }
    }
  }
});

test('heatmap and bilinear threshold fill are separate from classic contour and dispose releases retained resources', () => {
  const { gpu, canvas } = setup();
  gpu.compute(plan([{ id: 'p', kind: 'input', input: 0, gain: 1, offset: 0 }]), 2, [
    new Float32Array([0, 1, 0, 1]),
  ]);
  const colors = new Uint8Array(1024);
  for (let i = 0; i < 256; i++) {
    colors[i * 4] = i;
    colors[i * 4 + 3] = 255;
  }
  gpu.render(view({ palette: colors, heatmap: true, contour: false, colorMin: 0, colorMax: 1 }));
  expect(pixels(canvas)(64, 64)).toBeGreaterThan(120);
  expect(pixels(canvas)(64, 64)).toBeLessThan(140);
  gpu.render(view({ heatmap: false, fill: true, threshold: 0.5, contour: false }));
  expect(pixels(canvas)(20, 64)).toBe(255);
  expect(pixels(canvas)(100, 64)).toBeLessThan(255);
  for (let i = 0; i < 5; i++) {
    gpu.compute(plan([constant('c', i)]), 16 + i, []);
  }
  expect(gpu.stats.livePrograms).toBe(5);
  expect(gpu.stats.liveTextures).toBe(2);
  expect(gpu.stats.liveFramebuffers).toBe(1);
  gpu.dispose();
  gpu.dispose();
  expect(gpu.stats.livePrograms).toBe(0);
  expect(gpu.stats.liveTextures).toBe(0);
  expect(gpu.stats.liveFramebuffers).toBe(0);
  expect(() => gpu.summary()).toThrow(/disposed/);
});

test('actual shader rejection and allocation failure preserve the committed field and recover cleanly', () => {
  const { gpu, canvas } = setup();
  const gl = canvas.getContext('webgl2')!;
  gpu.compute(plan([constant('retained', 0.75)]), 16, []);
  const original = gpu.summary();
  expect(gpu.gather([[2, 2]])[0]).toBe(0.75);
  const resources = gpu.stats;
  const source = gl.shaderSource.bind(gl);
  const broken = vi
    .spyOn(gl, 'shaderSource')
    .mockImplementation((shader, text) =>
      source(shader, text.includes('precision highp float') ? 'deliberately invalid GLSL' : text),
    );
  try {
    expect(() => gpu.compute(plan([constant('newTopology', 0.5)]), 17, [])).toThrow(/GPU shader/);
  } finally {
    broken.mockRestore();
  }
  expect(gl.getError()).toBe(gl.NO_ERROR);
  expect(gpu.summary()).toEqual(original);
  expect(gpu.gather([[2, 2]])[0]).toBe(0.75);
  const allocation = vi.spyOn(gl, 'createTexture').mockReturnValueOnce(null as unknown as WebGLTexture);
  try {
    expect(() => gpu.compute(plan([constant('retained', 0.5)]), 17, [])).toThrow(/allocation/);
  } finally {
    allocation.mockRestore();
  }
  expect(gpu.summary()).toEqual(original);
  expect(gpu.stats.liveTextures).toBe(resources.liveTextures);
  expect(gpu.stats.livePrograms).toBe(resources.livePrograms);
  expect(gpu.stats.liveFramebuffers).toBe(resources.liveFramebuffers);
  gpu.render(view());
  gpu.compute(plan([constant('newTopology', 0.5)]), 17, []);
  expect(gpu.gather([[0, 0]])[0]).toBe(0.5);
});

test('actual R32F framebuffer probe fails with an actionable unsupported error', () => {
  const canvas = new OffscreenCanvas(16, 16),
    gl = canvas.getContext('webgl2')!;
  const probe = vi.spyOn(gl, 'checkFramebufferStatus').mockReturnValueOnce(gl.FRAMEBUFFER_UNSUPPORTED);
  try {
    expect(() => createScalarGpu(canvas)).toThrow(/GPU unsupported: actual float framebuffer probe failed/);
  } finally {
    probe.mockRestore();
  }
  expect(gl.getError()).toBe(gl.NO_ERROR);
});

test('dark view defaults and unchanged raster dimensions preserve the drawing buffer size', () => {
  const { gpu, canvas } = setup();
  gpu.compute(plan([constant('c', 0)]), 2, []);
  const width = vi.spyOn(canvas, 'width', 'set'),
    height = vi.spyOn(canvas, 'height', 'set');
  try {
    gpu.render(view({ background: undefined, contourColor: undefined, contour: false }));
    expect(pixels(canvas)(20, 20)).toBe(10);
    gpu.render(view({ background: undefined, contourColor: undefined, contour: false }));
    expect(width).not.toHaveBeenCalled();
    expect(height).not.toHaveBeenCalled();
    gpu.render(view({ width: 193, height: 117 }));
    expect(width).toHaveBeenCalledTimes(1);
    expect(height).toHaveBeenCalledTimes(1);
  } finally {
    width.mockRestore();
    height.mockRestore();
  }
});

test('sparse plans, inverse parameters and references reject before allocation; sparse gathers reject', () => {
  const { gpu, canvas } = setup(),
    gl = canvas.getContext('webgl2')!;
  gpu.compute(plan([constant('c', 0.5)]), 16, []);
  const allocations = vi.spyOn(gl, 'createTexture');
  try {
    const sparse = sparseArray<ScalarGpuInstruction>(2);
    sparse[1] = constant('c', 1);
    expect(() => gpu.compute(plan(sparse), 16, [])).toThrow(/ids/);
    expect(() =>
      gpu.compute(
        plan([
          {
            id: 'g',
            kind: 'gaussian',
            inverse: sparseArray(6) as unknown as [number, number, number, number, number, number],
            gain: 1,
            offset: 0,
          },
        ]),
        16,
        [],
      ),
    ).toThrow(/inverse/);
    expect(() =>
      gpu.compute(
        plan([
          constant('c', 1),
          { id: 'r', kind: 'reduce', method: 'sum', operands: sparseArray(1), gain: 1, offset: 0 },
        ]),
        16,
        [],
      ),
    ).toThrow(/references/);
    expect(allocations).not.toHaveBeenCalled();
    expect(() => gpu.gather(sparseArray(1))).toThrow(/integer/);
    expect(() => gpu.gather([sparseArray(2) as unknown as [number, number]])).toThrow(/integer/);
    expect(gpu.gather([[0, 0]])[0]).toBe(0.5);
  } finally {
    allocations.mockRestore();
  }
  gpu.render(view());
  gpu.dispose();
  expect(gl.getParameter(gl.CURRENT_PROGRAM)).toBe(null);
});

for (const n of [2, 3, 17, 1024]) {
  for (const [width, height] of [
    [128, 128],
    [8, 6],
    [17, 11],
  ]) {
    test(`classic physical stroke crosses lattice cells at n=${n}, raster=${width}x${height}`, () => {
      const { gpu, canvas } = setup(),
        gl = canvas.getContext('webgl2')!;
      const input = plan([{ id: 'linear', kind: 'input', input: 0, gain: 1, offset: 0 }]);
      const raw = Float32Array.from({ length: n * n }, (_, i) => (2 * (i % n)) / (n - 1) - 1);
      gpu.compute(input, n, [raw]);
      const readbacks = gpu.stats.readbackValues;
      const draw = vi.spyOn(gl, 'drawArraysInstanced');
      try {
        for (const contourWidth of [0, 2, 5, 40]) {
          gpu.render(view({ width, height, contourWidth }));
          const at = pixels(canvas),
            y = Math.floor(height / 2);
          const actual = Array.from({ length: width }, (_, x) => x).filter((x) => at(x, y) === 0);
          const expected = Array.from({ length: width }, (_, x) => x).filter(
            (x) => contourWidth > 0 && Math.abs(x + 0.5 - width / 2) <= contourWidth / 2,
          );
          expect(actual, `n=${n}, raster=${width}x${height}, stroke=${contourWidth}`).toEqual(expected);
        }
        expect(draw).toHaveBeenCalledTimes(3);
        for (const call of draw.mock.calls) {
          expect(call).toEqual([gl.TRIANGLE_STRIP, 0, 4, 2 * (n - 1) * (n - 1)]);
        }
      } finally {
        draw.mockRestore();
      }
      expect(gpu.stats.readbackValues).toBe(readbacks);
    }, 60000);
  }

  test(`classic round caps cover neighboring cells at n=${n}`, () => {
    const { gpu, canvas } = setup();
    const index = Math.floor((n - 1) / 2),
      raw = new Float32Array(n * n).fill(-1);
    raw[index * n + index] = 0;
    gpu.compute(plan([{ id: 'point', kind: 'input', input: 0, gain: 1, offset: 0 }]), n, [raw]);
    for (const [width, height, contourWidth] of [
      [32, 24, 6],
      [7, 5, 12],
    ]) {
      gpu.render(view({ width, height, contourWidth }));
      const at = pixels(canvas),
        cx = (index / (n - 1)) * width,
        cy = (index / (n - 1)) * height;
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const distance = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
          if (Math.abs(distance - contourWidth / 2) > 1e-4) {
            expect(at(x, y), `cap n=${n}, pixel=${x},${y}`).toBe(distance < contourWidth / 2 ? 0 : 255);
          }
        }
      }
    }
  }, 60000);
}

test('horizontal and diagonal classic segments keep physical width on a non-square multi-cell view', () => {
  const { gpu, canvas } = setup(),
    n = 17,
    width = 19,
    height = 11;
  for (const diagonal of [false, true]) {
    const raw = Float32Array.from({ length: n * n }, (_, i) =>
      diagonal ? (i % n) / (n - 1) + Math.floor(i / n) / (n - 1) - 1 : (2 * Math.floor(i / n)) / (n - 1) - 1,
    );
    gpu.compute(plan([{ id: 'linear', kind: 'input', input: 0, gain: 1, offset: 0 }]), n, [raw]);
    for (const contourWidth of [2, 7, 80]) {
      gpu.render(view({ width, height, contourWidth }));
      const at = pixels(canvas);
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const px = x + 0.5,
            py = y + 0.5;
          const fraction = Math.max(
            0,
            Math.min(1, (px * width + (height - py) * height) / (width * width + height * height)),
          );
          const distance = diagonal
            ? Math.hypot(px - width * fraction, py - height + height * fraction)
            : Math.abs(py - height / 2);
          if (Math.abs(distance - contourWidth / 2) > 1e-4) {
            expect(at(x, y)).toBe(distance < contourWidth / 2 ? 0 : 255);
          }
        }
      }
    }
  }
});

test('a stroke wider than the viewport keeps its admitted width without overflowing its visible quad', () => {
  const { gpu, canvas } = setup();
  gpu.compute(plan([{ id: 'p', kind: 'input', input: 0, gain: 1, offset: 0 }]), 3, [
    new Float32Array([-1, 0, 1, -1, 0, 1, -1, 0, 1]),
  ]);
  gpu.render(view({ width: 8, height: 6, contourWidth: 3.4e38 }));
  const at = pixels(canvas);
  for (let y = 0; y < 6; y++) {
    for (let x = 0; x < 8; x++) {
      expect(at(x, y)).toBe(0);
    }
  }
});

test('cell inspection reports the actual rendered Float32 counterexample decision', () => {
  const { gpu, canvas } = setup();
  const authored = [1, -1e-8, 0, 1];
  gpu.compute(plan([{ id: 'paint', kind: 'input', input: 0, gain: 1, offset: 0 }]), 2, [
    new Float32Array(authored),
  ]);
  expect(contourCell([authored.slice(0, 2), authored.slice(2)], 0, 0, 0.5, 'center').resolution).toContain(
    'Low corners connected',
  );
  const result = gpu.inspectCell([0, 0], 0.5);
  expect(result).toEqual({ code: 5, center: 0.5, connectHigh: true });
  const image = (ambiguity: 'center' | 'high' | 'low') => {
    gpu.render(view({ width: 64, height: 64, threshold: 0.5, ambiguity }));
    const at = pixels(canvas);
    return Array.from({ length: 64 * 64 }, (_, i) => at(i % 64, Math.floor(i / 64)));
  };
  expect(image('center')).toEqual(image('high'));
  expect(image('center')).not.toEqual(image('low'));
});

function cellImage(
  gpu: ScalarGpu,
  canvas: OffscreenCanvas,
  threshold: number,
  ambiguity: 'center' | 'high' | 'low',
) {
  gpu.render(view({ width: 48, height: 40, threshold, ambiguity }));
  const at = pixels(canvas);
  return Uint8Array.from({ length: 48 * 40 }, (_, i) => at(i % 48, Math.floor(i / 48)));
}

test('cell inspection agrees with rendered case and ambiguity across all 16 cases and Float32 thresholds', () => {
  const { gpu, canvas } = setup();
  for (const threshold of [0, 0.5000000001]) {
    for (let code = 0; code < 16; code++) {
      const high = threshold === 0 ? 1 : 0.5,
        low = threshold === 0 ? -1 : 0;
      const corners = Array.from({ length: 4 }, (_, i) => (code & (1 << i) ? high : low));
      gpu.compute(plan([{ id: 'paint', kind: 'input', input: 0, gain: 1, offset: 0 }]), 2, [
        new Float32Array([corners[0], corners[1], corners[3], corners[2]]),
      ]);
      const center = gpu.inspectCell([0, 0], threshold);
      // These fixture sums are exactly representable; cancellation fixtures below use no CPU arithmetic oracle.
      expect(center.code).toBe(code);
      expect(center.center).toBe(corners.reduce<number>((a, b) => a + b, 0) / 4);
      expect(center.connectHigh).toBe(center.center >= Math.fround(threshold));
      const highDecision = gpu.inspectCell([0, 0], threshold, 'high');
      const lowDecision = gpu.inspectCell([0, 0], threshold, 'low');
      expect(highDecision).toEqual({ ...center, connectHigh: true });
      expect(lowDecision).toEqual({ ...center, connectHigh: false });
      const highPixels = cellImage(gpu, canvas, threshold, 'high'),
        lowPixels = cellImage(gpu, canvas, threshold, 'low');
      expect(cellImage(gpu, canvas, threshold, 'center')).toEqual(
        center.connectHigh ? highPixels : lowPixels,
      );
      if (code === 5 || code === 10) {
        expect(highPixels).not.toEqual(lowPixels);
      }
    }
  }
});

test('cell inspection follows actual GPU connection through cancelled sums and every corner permutation', () => {
  const { gpu, canvas } = setup();
  const fixtures = [
    { corners: [1, -1e-8, 1, 0], threshold: 0.5 },
    { corners: [1e6, -1e6, 1e-8, -1e-8], threshold: 0 },
    { corners: [1e6, -1e6, 0.03125, -0.03125], threshold: 0 },
  ];
  for (const fixture of fixtures) {
    for (let a = 0; a < 4; a++) {
      for (let b = 0; b < 4; b++) {
        for (let c = 0; c < 4; c++) {
          for (let d = 0; d < 4; d++) {
            if (new Set([a, b, c, d]).size !== 4) {
              continue;
            }
            const corners = [a, b, c, d].map((i) => fixture.corners[i]);
            const raw = new Float32Array([corners[0], corners[1], corners[3], corners[2]]);
            gpu.compute(plan([{ id: 'paint', kind: 'input', input: 0, gain: 1, offset: 0 }]), 2, [raw]);
            const decision = gpu.inspectCell([0, 0], fixture.threshold, 'center');
            expect(Number.isFinite(decision.center)).toBe(true);
            const expectedCode = [raw[0], raw[1], raw[3], raw[2]].reduce(
              (mask, value, i) => mask + (value >= Math.fround(fixture.threshold) ? 1 << i : 0),
              0,
            );
            expect(decision.code).toBe(expectedCode);
            const high = gpu.inspectCell([0, 0], fixture.threshold, 'high'),
              low = gpu.inspectCell([0, 0], fixture.threshold, 'low');
            expect(high).toEqual({ ...decision, connectHigh: true });
            expect(low).toEqual({ ...decision, connectHigh: false });
            const centerPixels = cellImage(gpu, canvas, fixture.threshold, 'center');
            const selected = cellImage(gpu, canvas, fixture.threshold, decision.connectHigh ? 'high' : 'low');
            expect(centerPixels).toEqual(selected);
            if (decision.code === 5 || decision.code === 10) {
              const opposite = cellImage(
                gpu,
                canvas,
                fixture.threshold,
                decision.connectHigh ? 'low' : 'high',
              );
              expect(centerPixels).not.toEqual(opposite);
            }
          }
        }
      }
    }
  }
}, 30000);

test('cell inspection reuses the contour program and one target, reads exactly four floats, and preserves committed state', () => {
  const { gpu, canvas } = setup(),
    gl = canvas.getContext('webgl2')!;
  expect(() => gpu.inspectCell([0, 0], 0)).toThrow(/No committed/);
  gpu.compute(plan([{ id: 'paint', kind: 'input', input: 0, gain: 1, offset: 0 }]), 3, [
    new Float32Array([-2, -1, 0, 1, 2, 3, 4, 5, 6]),
  ]);
  gpu.render(view());
  const beforeImage = cellImage(gpu, canvas, 0, 'center'),
    beforeSummary = gpu.summary(),
    before = gpu.stats;
  const contourProgram = gl.getParameter(gl.CURRENT_PROGRAM);
  const compile = vi.spyOn(gl, 'createProgram'),
    reads = vi.spyOn(gl, 'readPixels');
  try {
    expect(gpu.inspectCell([1, 1], 2.5)).toEqual({ code: 14, center: 4, connectHigh: true });
    expect(gl.getParameter(gl.CURRENT_PROGRAM)).toBe(contourProgram);
    const queryMode = gl.getUniformLocation(contourProgram, 'queryMode')!;
    expect(gl.getUniform(contourProgram, queryMode)).toBe(0);
    const retained = gpu.stats;
    expect(retained.liveTextures).toBe(before.liveTextures + 1);
    expect(retained.liveFramebuffers).toBe(before.liveFramebuffers + 1);
    for (let i = 0; i < 20; i++) {
      expect(gpu.inspectCell([1, 0], 2.5)).toEqual({ code: 4, center: 1, connectHigh: false });
      expect(gpu.inspectCell([0, 1], 2.5, 'low')).toEqual({ code: 12, center: 3, connectHigh: false });
    }
    expect(compile).not.toHaveBeenCalled();
    expect(reads).toHaveBeenCalledTimes(41);
    for (const args of reads.mock.calls) {
      expect(args.slice(0, 6)).toEqual([0, 0, 1, 1, gl.RGBA, gl.FLOAT]);
      expect(args[6]).toBeInstanceOf(Float32Array);
      expect((args[6] as Float32Array).length).toBe(4);
    }
    expect(gpu.stats).toEqual({ ...retained, readbackValues: before.readbackValues + 41 });
    expect(gpu.summary()).toEqual(beforeSummary);
    const at = pixels(canvas);
    expect(Uint8Array.from({ length: 48 * 40 }, (_, i) => at(i % 48, Math.floor(i / 48)))).toEqual(
      beforeImage,
    );
    // Even a stale mode written outside the API must not switch an ordinary render into query output.
    gl.uniform1i(queryMode, 1);
    expect(cellImage(gpu, canvas, 0, 'center')).toEqual(beforeImage);
    expect(gl.getUniform(contourProgram, queryMode)).toBe(0);
  } finally {
    compile.mockRestore();
    reads.mockRestore();
  }
  const after = gpu.stats;
  gpu.compute(plan([constant('constant', 0.75)]), 17, []);
  expect(gpu.inspectCell([15, 15], 0.5)).toEqual({ code: 15, center: 0.75, connectHigh: true });
  expect(gpu.stats.liveTextures).toBe(after.liveTextures);
  expect(gpu.stats.liveFramebuffers).toBe(after.liveFramebuffers);
  gpu.dispose();
  expect(gpu.stats.liveTextures).toBe(0);
  expect(gpu.stats.liveFramebuffers).toBe(0);
  expect(gpu.stats.livePrograms).toBe(0);
  expect(() => gpu.inspectCell([0, 0], 0)).toThrow(/disposed/);
});

test('cell inspection validates before allocation and restores render mode after allocation or readback failure', () => {
  const { gpu, canvas } = setup(),
    gl = canvas.getContext('webgl2')!;
  gpu.compute(plan([constant('c', 0.75)]), 3, []);
  const original = gpu.summary();
  const allocation = vi.spyOn(gl, 'createTexture');
  try {
    for (const cell of [[-1, 0], [0, 2], [0.5, 0], [0, 0, 0], sparseArray(2)] as [number, number][]) {
      expect(() => gpu.inspectCell(cell, 0)).toThrow(/integer cell/);
    }
    for (const threshold of [NaN, Infinity, 1e100]) {
      expect(() => gpu.inspectCell([0, 0], threshold)).toThrow(/finite Float32/);
    }
    expect(() => gpu.inspectCell([0, 0], 0, 'bad' as 'center')).toThrow(/ambiguity/);
    expect(allocation).not.toHaveBeenCalled();
    allocation.mockReturnValueOnce(null as unknown as WebGLTexture);
    expect(() => gpu.inspectCell([0, 0], 0)).toThrow(/allocation/);
  } finally {
    allocation.mockRestore();
  }
  const afterFailure = gpu.stats;
  expect(gpu.summary()).toEqual(original);
  gpu.render(view());
  const reads = vi.spyOn(gl, 'readPixels').mockImplementationOnce(() => {
    throw Error('injected query read failure');
  });
  try {
    expect(() => gpu.inspectCell([1, 1], 0)).toThrow(/injected query read failure/);
  } finally {
    reads.mockRestore();
  }
  const program = gl.getParameter(gl.CURRENT_PROGRAM);
  expect(gl.getUniform(program, gl.getUniformLocation(program, 'queryMode')!)).toBe(0);
  expect(gpu.stats.liveTextures).toBe(afterFailure.liveTextures + 1);
  expect(gpu.stats.liveFramebuffers).toBe(afterFailure.liveFramebuffers + 1);
  expect(gpu.summary()).toEqual(original);
  expect(gpu.inspectCell([1, 1], 0)).toEqual({ code: 15, center: 0.75, connectHigh: true });
  gpu.render(view());
  expect(gl.getError()).toBe(gl.NO_ERROR);
});
