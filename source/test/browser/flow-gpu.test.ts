import { afterEach, expect, test, vi } from 'vite-plus/test';

import { vectorVelocityKernels, type VectorVelocityDefinition } from '../../fields/vector-field';
import {
  createFlowGpu,
  type FlowGpu,
  type FlowGpuDefinition,
  type FlowGpuView,
} from '../../runtime/flow-gpu';
import { referenceVelocity, referenceRk4 } from '../fixtures/flow-reference';
import { sparseArray } from '../fixtures/sparse-array';

type Point = { x: number; y: number };
const devices: FlowGpu[] = [];
const contexts: WebGL2RenderingContext[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  devices.splice(0).forEach((device) => device.dispose());
  // Tests own these surfaces; the production owner must preserve borrowed contexts.
  contexts.splice(0).forEach((context) => context.getExtension('WEBGL_lose_context')?.loseContext());
});
const velocity: VectorVelocityDefinition = {
  kind: 'velocity',
  kernel: 'vortex',
  strength: 0.8,
  scale: 1,
  seed: 2187,
};
const scene = (patch: Partial<FlowGpuDefinition> = {}): FlowGpuDefinition => ({
  velocity,
  samples: 33,
  tracerCount: 128,
  seed: 2187,
  lifetime: 30,
  boundary: 'respawn',
  ...patch,
});
function setup() {
  const canvas = new OffscreenCanvas(320, 200);
  const gl = canvas.getContext('webgl2', { antialias: false, preserveDrawingBuffer: true })!;
  contexts.push(gl);
  const gpu = createFlowGpu(gl);
  devices.push(gpu);
  return { canvas, gl, gpu };
}
const world = (point: Point): Point => ({ x: point.x / 2 + 0.5, y: 0.5 - point.y / 2 });
const chart = (point: Point): Point => ({ x: (point.x - 0.5) * 2, y: (0.5 - point.y) * 2 });
const view = (extra: Partial<FlowGpuView> = {}): FlowGpuView => ({
  width: 320,
  height: 200,
  background: [0, 0, 0, 1],
  arrowColor: [1, 1, 1, 1],
  tracerColor: [1, 1, 1, 1],
  ...extra,
});
function litPixels(gl: WebGL2RenderingContext): number {
  const bytes = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
  expect(gl.getError()).toBe(gl.NO_ERROR);
  let count = 0;
  for (let i = 0; i < bytes.length; i += 4) {
    if (bytes[i] || bytes[i + 1] || bytes[i + 2]) {
      count++;
    }
  }
  return count;
}

test('GPU native vector lattice agrees with accepted uniform/vortex/dipole/curl references across ordinary controls without recompiling', () => {
  const { gpu, gl } = setup();
  const uploads = vi.spyOn(gl, 'texImage2D');
  gpu.reset(scene());
  const points = [
    [0, 0],
    [16, 16],
    [32, 32],
    [12, 19],
    [21, 7],
    [8, 16],
    [24, 16],
    [16, 24],
  ] as const;
  for (const kernel of vectorVelocityKernels) {
    for (const scale of [0.25, 1, 2.5]) {
      for (const strength of [0, 3]) {
        const definition = { ...velocity, kernel, scale, strength, seed: 0xffffffff };
        const commit = gpu.setVelocity(definition),
          values = gpu.gatherVelocity(points);
        points.forEach(([x, y], index) => {
          const p = chart({ x: x / 32, y: y / 32 }),
            expected = referenceVelocity(p.x, p.y, definition);
          expect(Math.abs(values[index * 2] - expected.x / 2)).toBeLessThan(0.0003);
          expect(Math.abs(values[index * 2 + 1] + expected.y / 2)).toBeLessThan(0.0003);
        });
        expect(commit.stats.compileCount).toBe(4);
        expect(commit.tick).toBe(0);
      }
    }
  }
  expect(gpu.stats.nativeCpuSamples).toBe(0);
  expect(uploads.mock.calls.every((args) => args.at(-1) === null)).toBe(true);
  expect(gpu.gatherVelocity([[16, 16]])).toHaveLength(2);
});

test('GPU RK4 follows the prototype equations with x-right/y-down coordinates and does not depend on observation resolution', () => {
  const { gpu } = setup();
  for (const kernel of vectorVelocityKernels) {
    const definition = { ...velocity, kernel, strength: 0.8, scale: 0.7 };
    gpu.reset(scene({ velocity: definition }));
    const ids = Array.from({ length: 128 }, (_, index) => index),
      before = gpu.gatherTracers(ids);
    const commit = gpu.advance(6),
      after = gpu.gatherTracers(ids);
    let compared = 0;
    ids.forEach((index) => {
      if (before[index * 4 + 2] > 29.8) {
        return;
      }
      let p = chart({ x: before[index * 4], y: before[index * 4 + 1] }),
        staysInside = true;
      for (let step = 0; step < 48; step++) {
        p = referenceRk4(p, 1 / 480, definition);
        const q = world(p);
        if (q.x < 0.001 || q.x > 0.999 || q.y < 0.001 || q.y > 0.999) {
          staysInside = false;
        }
      }
      if (!staysInside) {
        return;
      }
      const expected = world(p);
      expect(Math.abs(after[index * 4] - expected.x)).toBeLessThan(0.00003);
      expect(Math.abs(after[index * 4 + 1] - expected.y)).toBeLessThan(0.00003);
      compared++;
    });
    expect(compared).toBeGreaterThan(20);
    expect(commit.time).toBe(6 / 60);
    expect(commit.tick).toBe(6);
    gpu.reset(scene({ velocity: definition, samples: 65 }));
    gpu.advance(6);
    expect(gpu.gatherTracers(ids)).toEqual(after);
  }
});

test('seeded reset, grouped ticks and field edits preserve deterministic evolving state and clock ownership', () => {
  const { gpu } = setup(),
    definition = scene();
  const ids = [0, 1, 2, 30, 90, 127];
  gpu.reset(definition);
  const initial = gpu.gatherTracers(ids);
  gpu.advance(6);
  const evolved = gpu.gatherTracers(ids);
  gpu.reset(definition);
  expect(gpu.gatherTracers(ids)).toEqual(initial);
  gpu.advance(2);
  gpu.advance(2);
  gpu.advance(2);
  expect(gpu.gatherTracers(ids)).toEqual(evolved);
  const before = gpu.status();
  const edited = gpu.setVelocity({ ...velocity, strength: 0, seed: 0 });
  expect(edited.tick).toBe(before.tick);
  expect(edited.time).toBe(before.time);
  expect(edited.velocityGeneration).toBe(before.velocityGeneration + 1);
  expect(gpu.gatherTracers(ids)).toEqual(evolved);
  gpu.reset({ ...definition, seed: 2188 });
  expect(gpu.gatherTracers(ids)).not.toEqual(initial);
  gpu.reset(definition);
  expect(gpu.gatherTracers(ids)).toEqual(initial);
});

test('uniform crossings apply wrap/stop/respawn flags and lifetime replacement without false connecting segments', () => {
  const { gpu } = setup();
  const ids = Array.from({ length: 256 }, (_, index) => index);
  for (const boundary of ['wrap', 'stop', 'respawn'] as const) {
    gpu.reset(
      scene({
        velocity: { ...velocity, kernel: 'uniform', strength: 3 },
        boundary,
        tracerCount: 256,
        substeps: 1,
      }),
    );
    let before = gpu.gatherTracers(ids),
      crossings = 0;
    for (let tick = 0; tick < 6; tick++) {
      gpu.advance();
      const after = gpu.gatherTracers(ids);
      ids.forEach((index) => {
        const offset = index * 4,
          x = before[offset],
          age = before[offset + 2];
        expect(Number.isFinite(after[offset])).toBe(true);
        expect(Number.isFinite(after[offset + 1])).toBe(true);
        expect(after[offset]).toBeGreaterThanOrEqual(0);
        expect(after[offset]).toBeLessThanOrEqual(1);
        if (age + 1 / 60 >= 30 || before[offset + 3] === 1 || x + 3 / 2 / 60 <= 1) {
          return;
        }
        crossings++;
        if (boundary === 'wrap') {
          expect(after[offset]).toBeCloseTo(x + 3 / 2 / 60 - 1, 6);
          expect(after[offset + 3]).toBe(2);
        } else if (boundary === 'stop') {
          expect(after[offset]).toBe(1);
          expect(after[offset + 3]).toBe(1);
        } else {
          expect(after[offset + 2]).toBe(0);
          expect(after[offset + 3]).toBe(2);
        }
      });
      before = after;
    }
    expect(crossings).toBeGreaterThan(0);
  }
  gpu.reset(
    scene({
      velocity: { ...velocity, kernel: 'uniform', strength: 3 },
      boundary: 'wrap',
      tracerCount: 256,
      substeps: 8,
    }),
  );
  const fineBefore = gpu.gatherTracers(ids);
  gpu.advance();
  const fineAfter = gpu.gatherTracers(ids);
  let fineCrossings = 0;
  for (let index = 0; index < 256; index++) {
    const offset = index * 4;
    if (fineBefore[offset] + 3 / 2 / 60 > 1 && fineBefore[offset + 2] < 29.9) {
      expect(fineAfter[offset + 3]).toBe(2);
      fineCrossings++;
    }
  }
  expect(fineCrossings).toBeGreaterThan(0);
  gpu.reset(scene({ velocity: { ...velocity, strength: 0 }, tracerCount: 256, lifetime: 1, substeps: 1 }));
  let prior = gpu.gatherTracers(ids),
    replacements = 0;
  for (let tick = 0; tick < 6; tick++) {
    gpu.advance();
    const next = gpu.gatherTracers(ids);
    for (let index = 0; index < 256; index++) {
      const offset = index * 4;
      if (prior[offset + 2] + 1 / 60 >= 1) {
        expect(next[offset + 2]).toBe(0);
        replacements++;
      } else {
        expect(next[offset]).toBe(prior[offset]);
        expect(next[offset + 1]).toBe(prior[offset + 1]);
      }
    }
    prior = next;
  }
  expect(replacements).toBeGreaterThan(0);
});

test('failed edits, resets and mid-candidate integration preserve committed textures, poses and time and recover', () => {
  const { gl, gpu } = setup();
  gpu.reset(scene());
  const before = gpu.status(),
    samples = gpu.gatherTracers([0, 1, 2]);
  expect(() => gpu.setVelocity({ ...velocity, scale: 0 })).toThrow(/scale/);
  expect(() => gpu.reset(scene({ tracerCount: 20000 }))).toThrow(/count/);
  const allocation = vi.spyOn(gl, 'createTexture').mockReturnValueOnce(null as unknown as WebGLTexture);
  try {
    expect(() => gpu.reset(scene())).toThrow(/allocation/);
  } finally {
    allocation.mockRestore();
  }
  expect(gpu.status().generation).toBe(before.generation);
  expect(gpu.gatherTracers([0, 1, 2])).toEqual(samples);
  const draw = gl.drawArrays.bind(gl);
  let calls = 0;
  const submission = vi.spyOn(gl, 'drawArrays').mockImplementation((...args) => {
    calls++;
    if (calls === 2) {
      throw Error('Injected candidate submission failure');
    }
    draw(...args);
  });
  try {
    expect(() => gpu.advance(2)).toThrow(/candidate submission/);
  } finally {
    submission.mockRestore();
  }
  expect(gpu.status().tick).toBe(0);
  expect(gpu.status().generation).toBe(before.generation);
  expect(gpu.gatherTracers([0, 1, 2])).toEqual(samples);
  const succeeded = gpu.advance(2);
  expect(succeeded.tick).toBe(2);
  const expected = gpu.gatherTracers([0, 1, 2]);
  gpu.reset(scene());
  gpu.advance(2);
  expect(gpu.gatherTracers([0, 1, 2])).toEqual(expected);
  expect(gl.getError()).toBe(gl.NO_ERROR);
});

test('GPU arrows and tracer sprites produce pixels, resize preserves poses, and paused idle performs no GPU work', async () => {
  const { gpu, canvas, gl } = setup();
  gpu.reset(scene());
  const positions = gpu.gatherTracers([0, 1, 127]);
  gpu.render(view({ tracers: false }));
  expect(litPixels(gl)).toBeGreaterThan(100);
  gpu.render(view({ arrows: false }));
  expect(litPixels(gl)).toBeGreaterThan(100);
  gpu.setVelocity({ ...velocity, strength: 0 });
  gpu.render(view({ tracers: false }));
  expect(litPixels(gl)).toBe(0);
  const draws = vi.spyOn(gl, 'drawArrays'),
    instances = vi.spyOn(gl, 'drawArraysInstanced'),
    clears = vi.spyOn(gl, 'clear');
  const paused = gpu.status();
  for (let frame = 0; frame < 8; frame++) {
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  }
  expect(gpu.status()).toEqual(paused);
  expect(draws).not.toHaveBeenCalled();
  expect(instances).not.toHaveBeenCalled();
  expect(clears).not.toHaveBeenCalled();
  canvas.width = 640;
  canvas.height = 400;
  gpu.render(view({ width: 640, height: 400, arrowLength: 48, tracerRadius: 4 }));
  expect(gpu.gatherTracers([0, 1, 127])).toEqual(positions);
  expect(gpu.status().tick).toBe(0);
});

test('borrowed contexts retain raster state, textures, samplers, buffers and vertex arrays across use and disposal', () => {
  const { gpu, gl } = setup();
  const texture = gl.createTexture(),
    sampler = gl.createSampler(),
    vao = gl.createVertexArray(),
    pack = gl.createBuffer(),
    unpack = gl.createBuffer();
  const framebuffer = gl.createFramebuffer(),
    program = gl.createProgram()!;
  for (const [type, code] of [
    [gl.VERTEX_SHADER, '#version 300 es\nvoid main(){gl_Position=vec4(0.0,0.0,0.0,1.0);}'],
    [
      gl.FRAGMENT_SHADER,
      '#version 300 es\nprecision highp float;out vec4 color;void main(){color=vec4(1.0);}',
    ],
  ] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, code);
    gl.compileShader(shader);
    expect(gl.getShaderParameter(shader, gl.COMPILE_STATUS)).toBe(true);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  expect(gl.getProgramParameter(program, gl.LINK_STATUS)).toBe(true);
  gl.useProgram(program);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.bindSampler(0, sampler);
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pack);
  gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, unpack);
  gl.bindVertexArray(vao);
  gl.drawBuffers([gl.NONE]);
  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
  gl.viewport(3, 7, 111, 89);
  gl.clearColor(0.1, 0.2, 0.3, 1);
  gl.enable(gl.BLEND);
  gl.enable(gl.SCISSOR_TEST);
  gl.colorMask(false, true, false, true);
  const assertState = () => {
    expect(gl.getParameter(gl.TEXTURE_BINDING_2D)).toBe(texture);
    expect(gl.getParameter(gl.SAMPLER_BINDING)).toBe(sampler);
    expect(gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING)).toBe(pack);
    expect(gl.getParameter(gl.PIXEL_UNPACK_BUFFER_BINDING)).toBe(unpack);
    expect(gl.getParameter(gl.CURRENT_PROGRAM)).toBe(program);
    expect(gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING)).toBe(framebuffer);
    expect(gl.getParameter(gl.READ_FRAMEBUFFER_BINDING)).toBe(framebuffer);
    expect(gl.getParameter(gl.VERTEX_ARRAY_BINDING)).toBe(vao);
    expect([...gl.getParameter(gl.VIEWPORT)]).toEqual([3, 7, 111, 89]);
    expect(gl.isEnabled(gl.BLEND)).toBe(true);
    expect(gl.isEnabled(gl.SCISSOR_TEST)).toBe(true);
    expect(gl.getParameter(gl.COLOR_WRITEMASK)).toEqual([false, true, false, true]);
  };
  gpu.reset(scene());
  assertState();
  gpu.advance();
  assertState();
  gpu.gatherTracers([0]);
  assertState();
  gpu.render(view());
  assertState();
  gpu.dispose();
  assertState();
  expect(gl.isProgram(program)).toBe(true);
  expect(gl.isFramebuffer(framebuffer)).toBe(true);
  expect(gl.isTexture(texture)).toBe(true);
  expect(gl.isSampler(sampler)).toBe(true);
  expect(gl.isVertexArray(vao)).toBe(true);
  expect(gl.isContextLost()).toBe(false);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  expect(gl.getParameter(gl.DRAW_BUFFER0)).toBe(gl.NONE);
  gl.useProgram(null);
  gl.deleteProgram(program);
  gl.deleteFramebuffer(framebuffer);
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
  gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null);
  gl.deleteBuffer(pack);
  gl.deleteBuffer(unpack);
  gl.deleteSampler(sampler);
  gl.deleteTexture(texture);
  gl.deleteVertexArray(vao);
  expect(gl.getError()).toBe(gl.NO_ERROR);
});

test('gathers, resource bounds and unsupported initialization are explicit; disposal releases only owned GPU resources', () => {
  const { gpu, gl } = setup();
  gpu.reset(scene());
  gpu.advance();
  const resources = gpu.stats;
  expect(resources.liveTextures).toBe(4);
  expect(resources.liveFramebuffers).toBe(4);
  expect(resources.livePrograms).toBe(4);
  expect(resources.liveVertexArrays).toBe(1);
  for (let i = 0; i < 10; i++) {
    gpu.setVelocity({ ...velocity, strength: i / 10 });
    gpu.advance();
  }
  expect(gpu.stats.liveTextures).toBe(4);
  expect(gpu.stats.liveFramebuffers).toBe(4);
  expect(gpu.stats.compileCount).toBe(4);
  gpu.reset(scene({ samples: 512, tracerCount: 16384 }));
  gpu.advance(6);
  gpu.render(view());
  expect([...gpu.gatherTracers([0, 8191, 16383])].every(Number.isFinite)).toBe(true);
  const reads = gpu.stats.readbackValues;
  for (const points of [
    [[0.5, 0]],
    [[512, 0]],
    [[0, -1]],
    sparseArray(1),
    Array.from({ length: 257 }, () => [0, 0]),
  ]) {
    expect(() => gpu.gatherVelocity(points as [number, number][])).toThrow(/256 integer/);
  }
  for (const indices of [
    [-1],
    [16384],
    [0.5],
    [NaN],
    sparseArray<number>(1),
    Array.from({ length: 257 }, () => 0),
  ]) {
    expect(() => gpu.gatherTracers(indices)).toThrow(/256 in-range/);
  }
  expect(gpu.stats.readbackValues).toBe(reads);
  expect(gpu.gatherVelocity([])).toHaveLength(0);
  expect(gpu.gatherTracers([])).toHaveLength(0);
  for (const ticks of [0, 7, 0.5]) {
    expect(() => gpu.advance(ticks)).toThrow(/1–6/);
  }
  expect(() => gpu.render(view({ width: 0 }))).toThrow(/render/);
  gpu.dispose();
  gpu.dispose();
  expect(gpu.stats.liveTextures).toBe(0);
  expect(gpu.stats.liveFramebuffers).toBe(0);
  expect(gpu.stats.livePrograms).toBe(0);
  expect(gpu.stats.liveVertexArrays).toBe(0);
  expect(() => gpu.advance()).toThrow(/disposed/);
  expect(gl.isContextLost()).toBe(false);
  const extension = vi.spyOn(gl, 'getExtension').mockReturnValue(null);
  try {
    expect(() => createFlowGpu(gl)).toThrow(/EXT_color_buffer_float/);
  } finally {
    extension.mockRestore();
  }
  const lostDevice = createFlowGpu(gl);
  devices.push(lostDevice);
  lostDevice.reset(scene());
  const lost = vi.spyOn(gl, 'isContextLost').mockReturnValue(true);
  try {
    expect(() => lostDevice.advance()).toThrow(/context lost/);
  } finally {
    lost.mockRestore();
  }
  expect(() => lostDevice.reset(scene())).toThrow(/context lost/);
});

test('an actual shader compilation failure cleans partially constructed GPU resources', () => {
  const canvas = new OffscreenCanvas(32, 32),
    gl = canvas.getContext('webgl2')!;
  contexts.push(gl);
  const source = gl.shaderSource.bind(gl),
    deletedPrograms = vi.spyOn(gl, 'deleteProgram'),
    deletedArrays = vi.spyOn(gl, 'deleteVertexArray');
  const broken = vi
    .spyOn(gl, 'shaderSource')
    .mockImplementation((shader, code) =>
      source(shader, code.includes('fv_velocity') ? 'deliberately invalid GLSL' : code),
    );
  try {
    expect(() => createFlowGpu(gl)).toThrow(/Flow shader/);
  } finally {
    broken.mockRestore();
  }
  expect(deletedPrograms).toHaveBeenCalledTimes(1);
  expect(deletedArrays).toHaveBeenCalledTimes(1);
  expect(gl.getError()).toBe(gl.NO_ERROR);
  const ownedCanvas = new OffscreenCanvas(16, 16),
    ownedDevice = createFlowGpu(ownedCanvas);
  devices.push(ownedDevice);
  const ownedContext = ownedCanvas.getContext('webgl2')!;
  contexts.push(ownedContext);
  const release = ownedContext.getExtension('WEBGL_lose_context');
  ownedDevice.reset(scene({ samples: 2, tracerCount: 1 }));
  ownedDevice.dispose();
  if (release) {
    expect(ownedContext.isContextLost()).toBe(true);
  }
});
