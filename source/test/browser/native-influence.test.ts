import { expect, test } from 'vite-plus/test';

import { sourceFormulas } from '../../field';
import {
  nativeInfluenceExpression,
  nativeInfluenceIds,
  nativeInfluenceLibrary,
  nativeInfluenceWaveTime,
  nativeWaveInfluenceIds,
  nativeWrappedClockInfluenceIds,
} from '../../fields/native-influence-glsl';
import type { NativeInfluenceId } from '../../fields/native-influence-glsl';

type Point = readonly [number, number];
const oracle = new Map(sourceFormulas.map((formula) => [formula.id, formula]));
const tolerance = 1e-4;
const waveIds = new Set<NativeInfluenceId>(nativeWaveInfluenceIds);
const wrappedClockIds = new Set<NativeInfluenceId>(nativeWrappedClockInfluenceIds);

// Test-only readback harness; no device/session imports or production CPU backend.
function harness(
  points: readonly Point[],
  rgba: boolean,
  ids: readonly NativeInfluenceId[] = nativeInfluenceIds,
  expressions = ids.map((id) =>
    nativeInfluenceExpression(id, 'local', wrappedClockIds.has(id) ? 'waveTime' : 'time', 'softness'),
  ),
) {
  const canvas = new OffscreenCanvas(points.length, ids.length);
  const gl = canvas.getContext('webgl2');
  if (!gl) {
    throw new Error('WebGL2 required');
  }
  if (!gl.getExtension('EXT_color_buffer_float')) {
    throw new Error('Float render targets required');
  }
  const shaders: WebGLShader[] = [];
  const textures: WebGLTexture[] = [];
  const program = gl.createProgram()!;
  const framebuffer = gl.createFramebuffer()!;
  const vao = gl.createVertexArray()!;
  const dispose = () => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.useProgram(null);
    gl.deleteVertexArray(vao);
    gl.deleteFramebuffer(framebuffer);
    textures.forEach((texture) => gl.deleteTexture(texture));
    shaders.forEach((shader) => gl.deleteShader(shader));
    gl.deleteProgram(program);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  };
  try {
    const compile = (kind: number, text: string) => {
      const shader = gl.createShader(kind)!;
      shaders.push(shader);
      gl.shaderSource(shader, text);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        throw new Error(gl.getShaderInfoLog(shader) ?? 'Shader compilation failed');
      }
      gl.attachShader(program, shader);
    };
    compile(
      gl.VERTEX_SHADER,
      `#version 300 es
      void main() { vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2)); gl_Position=vec4(p*2.0-1.0,0,1); }`,
    );
    compile(
      gl.FRAGMENT_SHADER,
      `#version 300 es
      precision highp float;
      precision highp int;
      uniform highp sampler2D queries;
      uniform float time;
      uniform float waveTime;
      uniform float softness;
      out vec4 result;
      ${nativeInfluenceLibrary(ids)}
      void main() {
        vec2 local=texelFetch(queries,ivec2(int(gl_FragCoord.x),0),0).xy;
        float value=0.0;
        ${expressions.map((expression, i) => `${i ? 'else ' : ''}if (int(gl_FragCoord.y)==${i}) value=${expression};`).join('\n')}
        result=vec4(value,0,0,1);
      }`,
    );
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(program) ?? 'Shader link failed');
    }
    gl.useProgram(program);
    gl.bindVertexArray(vao);
    const texture = () => {
      const value = gl.createTexture()!;
      textures.push(value);
      gl.bindTexture(gl.TEXTURE_2D, value);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      return value;
    };
    const target = texture();
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      rgba ? gl.RGBA32F : gl.R32F,
      points.length,
      ids.length,
      0,
      rgba ? gl.RGBA : gl.RED,
      gl.FLOAT,
      null,
    );
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target, 0);
    expect(gl.checkFramebufferStatus(gl.FRAMEBUFFER)).toBe(gl.FRAMEBUFFER_COMPLETE);
    texture();
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RG32F,
      points.length,
      1,
      0,
      gl.RG,
      gl.FLOAT,
      new Float32Array(points.flat()),
    );
    gl.uniform1i(gl.getUniformLocation(program, 'queries'), 0);
    gl.viewport(0, 0, points.length, ids.length);
    gl.disable(gl.DITHER);
    const timeLocation = gl.getUniformLocation(program, 'time');
    const waveTimeLocation = gl.getUniformLocation(program, 'waveTime');
    const softnessLocation = gl.getUniformLocation(program, 'softness');
    return {
      program,
      environment: {
        userAgent: navigator.userAgent,
        version: gl.getParameter(gl.VERSION),
        renderer: gl.getParameter(gl.RENDERER),
      },
      sample(time: number, softness = 0.12) {
        gl.uniform1f(timeLocation, time);
        gl.uniform1f(waveTimeLocation, nativeInfluenceWaveTime(time));
        gl.uniform1f(softnessLocation, softness);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        const channels = rgba ? 4 : 1;
        const data = new Float32Array(points.length * ids.length * channels);
        gl.readPixels(0, 0, points.length, ids.length, rgba ? gl.RGBA : gl.RED, gl.FLOAT, data);
        expect(gl.getError()).toBe(gl.NO_ERROR);
        expect(gl.getParameter(gl.CURRENT_PROGRAM)).toBe(program);
        return (id: NativeInfluenceId, point: number) =>
          data[(ids.indexOf(id) * points.length + point) * channels];
      },
      dispose,
    };
  } catch (error) {
    dispose();
    throw error;
  }
}

test('native registry exactly covers the authoritative scalar registry', () => {
  expect(new Set(nativeInfluenceIds)).toEqual(new Set(sourceFormulas.map((formula) => formula.id)));
  expect(nativeInfluenceIds.length).toBe(21);
  expect(waveIds).toEqual(
    new Set(sourceFormulas.filter((formula) => formula.supportsPhase).map((formula) => formula.id)),
  );
});

test('one wrapped wave clock leaves scene time authoritative', () => {
  for (const time of [0, 0.37, 1000, 3600.37, 10800.37, 28800.37, 86400.37]) {
    const prepared = nativeInfluenceWaveTime(time);
    expect(prepared).toBe(time % (2 * Math.PI));
    expect(prepared).toBeGreaterThanOrEqual(0);
    expect(prepared).toBeLessThan(2 * Math.PI);
    for (const id of nativeWaveInfluenceIds) {
      expect(nativeInfluenceExpression(id, 'local', 'waveTime', 'softness')).toBe(
        `ni_${id}(local, waveTime, softness)`,
      );
    }
  }
});

test('selective library deduplicates helpers and rejects unknown IDs and injected expressions', () => {
  expect(nativeInfluenceLibrary([])).toBe('');
  const blob = nativeInfluenceLibrary(['blob']);
  expect(blob).toContain('float ni_blob(');
  expect(blob).not.toContain('ni_logistic');
  expect(blob).not.toContain('ni_gradient');
  expect(blob).not.toContain('ni_sincos');
  expect(blob).not.toContain('ni_ellipse');
  const combined = nativeInfluenceLibrary([
    'noise',
    'fractal',
    'noise',
    'cone',
    'heart',
    'bat',
    'star',
    'flower',
  ]);
  expect(combined.match(/float ni_coherent\(/g)).toHaveLength(1);
  expect(combined.match(/float ni_logistic\(/g)).toHaveLength(1);
  expect(combined.match(/float ni_noise\(/g)).toHaveLength(1);
  expect(combined.match(/vec2 ni_sincos\(/g)).toHaveLength(1);
  expect(nativeInfluenceLibrary(['fractal', 'noise'])).toBe(nativeInfluenceLibrary(['noise', 'fractal']));
  for (const id of ['custom', '__proto__', 'constructor']) {
    expect(() => nativeInfluenceLibrary([id as NativeInfluenceId])).toThrow(/Unknown native/);
    expect(() => nativeInfluenceExpression(id as NativeInfluenceId, 'p', 't', 's')).toThrow(/Unknown native/);
  }
  for (const bad of ['p.x', 'p);discard;', '', '1p']) {
    expect(() => nativeInfluenceExpression('blob', bad, 't', 's')).toThrow(/identifier/);
    expect(() => nativeInfluenceExpression('blob', 'p', bad, 's')).toThrow(/identifier/);
    expect(() => nativeInfluenceExpression('blob', 'p', 't', bad)).toThrow(/identifier/);
  }
  expect(nativeInfluenceExpression('blob', 'local', 'time', 'softness')).toBe(
    'ni_blob(local, time, softness)',
  );
});

function queryGrid(): Point[] {
  const points: Point[] = [];
  for (let y = 0; y <= 32; y++) {
    for (let x = 0; x <= 32; x++) {
      points.push([-2 + x / 8, -2 + y / 8]);
    }
  }
  points.push([0, 0], [1, 0], [0, -1], [0.5, 0], [Math.PI / 12, 0], [0, Math.PI / 12]);
  // Heart's exact implicit zero set, both lobes, cusp and top/bottom.
  for (const x of [-1, -0.8, -0.25, -0.001, 0, 0.001, 0.25, 0.8, 1]) {
    const cusp = Math.cbrt(Math.abs(x)) ** 2;
    const root = Math.sqrt(cusp * cusp - 4 * (x * x - 1));
    for (const up of [(cusp + root) / 2, (cusp - root) / 2]) {
      for (const delta of [-0.001, 0, 0.001]) {
        points.push([x, -up + delta]);
      }
    }
  }
  // Vertices and edge interiors catch polygon winding and near-horizontal edges.
  const bat: Point[] = [
    [0, -0.3],
    [0.16, -0.65],
    [0.24, -0.22],
    [0.45, -0.22],
    [0.75, -0.45],
    [1.1, -0.5],
    [1.5, -0.3],
    [1.2, 0],
    [1.03, -0.05],
    [0.96, 0.18],
    [0.75, 0.03],
    [0.62, 0.34],
    [0.4, 0.16],
    [0.2, 0.45],
    [0, 0.72],
    [-0.2, 0.45],
    [-0.4, 0.16],
    [-0.62, 0.34],
    [-0.75, 0.03],
    [-0.96, 0.18],
    [-1.03, -0.05],
    [-1.2, 0],
    [-1.5, -0.3],
    [-1.1, -0.5],
    [-0.75, -0.45],
    [-0.45, -0.22],
    [-0.24, -0.22],
    [-0.16, -0.65],
  ];
  for (let i = 0; i < bat.length; i++) {
    const a = bat[i],
      b = bat[(i + 1) % bat.length];
    for (const fraction of [0, 0.5]) {
      for (const delta of [-0.001, 0, 0.001]) {
        points.push([a[0] + fraction * (b[0] - a[0]), a[1] + fraction * (b[1] - a[1]) + delta]);
      }
    }
  }
  for (let i = 0; i < 120; i++) {
    const angle = (i * Math.PI) / 60;
    const sector = Math.floor(i / 12),
      local = ((i % 12) * Math.PI) / 60;
    const from = sector % 2 === 0 ? 1.2 : 0.5,
      to = sector % 2 === 0 ? 0.5 : 1.2;
    const star =
      (from * to * Math.sin(Math.PI / 5)) / (to * Math.sin(Math.PI / 5 - local) + from * Math.sin(local));
    for (const radius of [1, star]) {
      for (const delta of [-0.001, 0, 0.001]) {
        const r = radius + delta;
        points.push([r * Math.cos(angle - Math.PI / 2), r * Math.sin(angle - Math.PI / 2)]);
      }
    }
    for (const delta of [-0.001, 0, 0.001]) {
      const r = 0.95 + 0.25 * Math.cos(6 * angle) + delta;
      points.push([r * Math.cos(angle), r * Math.sin(angle)]);
    }
  }
  // Non-binary fractions exercise unsigned negative lattice hashes and fade.
  for (let i = 0; i < 64; i++) {
    points.push([((i * 37) % 127) / 31.75 - 2, ((i * 71) % 127) / 31.75 - 2]);
  }
  for (const x of [-1, 0, 1]) {
    for (const delta of [-1e-5, 0, 1e-5]) {
      points.push([x + delta, 0.371]);
    }
  }
  return points;
}

for (const rgba of [false, true]) {
  const format = rgba ? 'RGBA32F' : 'R32F';
  test(`${format}: all kernels match CPU grid/outlines with one program across time and softness uniforms`, () => {
    const points = queryGrid(),
      gpu = harness(points, rgba);
    const maxima = Object.fromEntries(
      nativeInfluenceIds.map((id) => [id, { error: 0, x: 0, y: 0, time: 0, softness: 0 }]),
    ) as Record<NativeInfluenceId, { error: number; x: number; y: number; time: number; softness: number }>;
    let count = 0;
    try {
      for (const time of [0, 0.37, 1000]) {
        for (const softness of [0.01, 0.03, 0.12, 0.5, 0.6]) {
          const at = gpu.sample(time, softness);
          for (const id of nativeInfluenceIds) {
            const cpu = oracle.get(id)!.evaluate;
            for (let i = 0; i < points.length; i++) {
              const [x, y] = points[i],
                actual = at(id, i),
                expected = cpu(x, y, time, softness);
              if (
                !Number.isFinite(expected) ||
                !Number.isFinite(actual) ||
                actual < oracle.get(id)!.outputBounds.min - 1e-7 ||
                actual > oracle.get(id)!.outputBounds.max + 1e-7
              ) {
                throw new Error(`${id}: invalid scalar ${actual}, oracle ${expected} at ${x},${y}`);
              }
              const error = Math.abs(actual - expected);
              if (error > maxima[id].error) {
                maxima[id] = { error, x, y, time, softness };
              }
              count++;
            }
          }
        }
      }
      console.log(
        'NATIVE_INFLUENCE_PARITY',
        JSON.stringify({ format, points: points.length, count, maxima }),
      );
      for (const id of nativeInfluenceIds) {
        expect(maxima[id].error, `${id}: ${JSON.stringify(maxima[id])}`).toBeLessThanOrEqual(tolerance);
      }
    } finally {
      gpu.dispose();
    }
  }, 60000);

  test(`${format}: wider practical local domains preserve all ordinary native influences`, () => {
    const points: Point[] = [];
    for (const extent of [3.3, 32]) {
      for (let y = 0; y <= 32; y++) {
        for (let x = 0; x <= 32; x++) {
          points.push([extent * (x / 16 - 1), extent * (y / 16 - 1)]);
        }
      }
    }
    const gpu = harness(points, rgba);
    const maxima = Object.fromEntries(
      nativeInfluenceIds.map((id) => [id, { algorithm: 0, quantization: 0, total: 0 }]),
    ) as Record<NativeInfluenceId, { algorithm: number; quantization: number; total: number }>;
    try {
      for (const time of [0, 0.37, 1000]) {
        for (const softness of [0.01, 0.12, 0.6]) {
          const at = gpu.sample(time, softness);
          for (const id of nativeInfluenceIds) {
            for (let i = 0; i < points.length; i++) {
              const [x, y] = points[i],
                cpu = oracle.get(id)!.evaluate;
              const original = cpu(x, y, time, softness);
              const inputTime = wrappedClockIds.has(id) ? nativeInfluenceWaveTime(time) : time;
              const rounded = cpu(
                Math.fround(x),
                Math.fround(y),
                Math.fround(inputTime),
                Math.fround(softness),
              );
              const actual = at(id, i);
              if (
                !Number.isFinite(actual) ||
                actual < oracle.get(id)!.outputBounds.min - 1e-7 ||
                actual > oracle.get(id)!.outputBounds.max + 1e-7
              ) {
                throw new Error(`${id}: invalid wider-domain scalar ${actual}`);
              }
              const m = maxima[id];
              m.algorithm = Math.max(m.algorithm, Math.abs(actual - rounded));
              m.quantization = Math.max(m.quantization, Math.abs(rounded - original));
              m.total = Math.max(m.total, Math.abs(actual - original));
            }
          }
        }
      }
      console.log(
        'NATIVE_WIDER',
        JSON.stringify({
          format,
          points: points.length,
          count: points.length * nativeInfluenceIds.length * 9,
          maxima,
        }),
      );
      // These are regression ceilings over these practical samples, not an API promise.
      for (const id of nativeInfluenceIds) {
        expect(maxima[id].total, id).toBeLessThan(1e-4);
      }
    } finally {
      gpu.dispose();
    }
  }, 60000);

  test(`${format}: wrapped clock uniform stays accurate and continuous through hours and clock wraps`, () => {
    const points: Point[] = [
      [0, 0],
      [3.3, -3.3],
      [32, 32],
      [-32, -32],
      [0.371, -0.7325],
    ];
    const gpu = harness(points, rgba, nativeWrappedClockInfluenceIds);
    let maxError = 0,
      count = 0;
    try {
      const check = (time: number) => {
        const at = gpu.sample(time);
        for (const id of nativeWrappedClockInfluenceIds) {
          for (let i = 0; i < points.length; i++) {
            const [x, y] = points[i],
              expected = oracle.get(id)!.evaluate(x, y, time);
            const actual = at(id, i);
            expect(Number.isFinite(actual), `${id},${time}`).toBe(true);
            expect(actual).toBeGreaterThanOrEqual(oracle.get(id)!.outputBounds.min - 1e-7);
            expect(actual).toBeLessThanOrEqual(oracle.get(id)!.outputBounds.max + 1e-7);
            maxError = Math.max(maxError, Math.abs(actual - expected));
            count++;
          }
        }
        return at;
      };
      for (const time of [0, 0.37, 1000, 3600.37, 10800.37, 28800.37, 86400.37]) {
        check(time);
      }
      const wrap = Math.floor(28800 / (2 * Math.PI)) * (2 * Math.PI);
      for (const delta of [1e-3, 1e-5]) {
        const before = check(wrap - delta),
          after = check(wrap + delta);
        for (const id of nativeWrappedClockInfluenceIds) {
          for (let i = 0; i < points.length; i++) {
            // Half-amplitude sine is 0.5-Lipschitz; allow ordinary Float32 error.
            expect(Math.abs(after(id, i) - before(id, i))).toBeLessThan(delta + 5e-5);
          }
        }
      }
      check(wrap);
      const start = check(28800.37);
      let previous = start;
      for (let frame = 1; frame <= 10; frame++) {
        const current = check(28800.37 + frame / 60);
        for (const id of nativeWrappedClockInfluenceIds) {
          for (let i = 0; i < points.length; i++) {
            // Half-amplitude sine slope 0.5 per radian; vortex arms 0.65 at the core.
            expect(Math.abs(current(id, i) - previous(id, i))).toBeLessThan(
              (id === 'vortex' ? 0.65 : 0.5) / 60 + 5e-5,
            );
          }
        }
        previous = current;
      }
      expect(Math.abs(previous('wave', 0) - start('wave', 0))).toBeGreaterThan(1e-4);
      console.log('NATIVE_WRAPPED_WAVES', JSON.stringify({ format, count, maxError }));
      expect(maxError).toBeLessThan(tolerance);
    } finally {
      gpu.dispose();
    }
  });

  test(`${format}: noise keeps scene time when wave uniforms wrap`, () => {
    const points: Point[] = [
      [0.371, -0.7325],
      [1.25, -1.375],
    ];
    const gpu = harness(points, rgba, ['noise', 'fractal', 'wave']);
    try {
      const time = 13.37,
        at = gpu.sample(time);
      for (const id of ['noise', 'fractal'] as const) {
        for (let i = 0; i < points.length; i++) {
          const [x, y] = points[i],
            cpu = oracle.get(id)!.evaluate;
          expect(Math.abs(at(id, i) - cpu(x, y, time))).toBeLessThan(1e-5);
          expect(Math.abs(at(id, i) - cpu(x, y, nativeInfluenceWaveTime(time)))).toBeGreaterThan(0.001);
        }
      }
    } finally {
      gpu.dispose();
    }
  });

  test(`${format}: known landmarks, wave phase and ripple envelope retain scalar meaning`, () => {
    const points: Point[] = [
      [0, 0],
      [1, 0],
      [0, 1],
      [0.5, 0],
      [Math.PI / 12, 0],
      [0, Math.PI / 12],
      [Math.PI / 4, 0],
      [0, -1],
    ];
    const gpu = harness(points, rgba);
    try {
      const at = gpu.sample(0);
      for (const [id, index, value] of [
        ['blob', 0, 1],
        ['blob', 1, Math.exp(-1)],
        ['ellipse', 1, Math.exp(-4)],
        ['ellipse', 2, Math.exp(-1)],
        ['ring', 1, 1],
        ['ring', 0, Math.exp(-8)],
        ['square', 1, Math.exp(-1)],
        ['diamond', 1, Math.exp(-1)],
        ['ripple', 0, 1],
        ['ripple', 6, Math.exp(-((Math.PI / 4) ** 2) / 2)],
        ['cone', 3, 0.5],
        ['heart', 7, 0.5],
        ['noise', 0, 0.5],
        ['fractal', 0, 0.5],
        ['wave', 4, 1],
        ['reverseWave', 4, 0],
        ['verticalWave', 5, 1],
        ['radialWave', 4, 1],
      ] as const) {
        expect(at(id, index), `${id} landmark`).toBeCloseTo(value, 5);
      }
      const changed = gpu.sample(Math.PI / 2, 0.5);
      expect(changed('wave', 0)).toBeCloseTo(0, 6);
      expect(changed('radialWave', 0)).toBeCloseTo(0, 6);
      expect(changed('reverseWave', 0)).toBeCloseTo(0, 6);
      expect(changed('verticalWave', 0)).toBeCloseTo(0, 6);
      expect(changed('ripple', 6)).toBe(at('ripple', 6));
      expect(changed('cone', 0)).toBeCloseTo(1 / (1 + Math.exp(-1)), 6);
    } finally {
      gpu.dispose();
    }
  });

  test(`${format}: noise remains continuous across ordinary signed cell/time boundaries`, () => {
    const points: Point[] = [[0, 0]];
    for (const boundary of [-1, 0, 1]) {
      for (const delta of [-1e-4, 0, 1e-4]) {
        points.push([boundary + delta, 0.371]);
      }
    }
    const gpu = harness(points, rgba, ['noise', 'fractal']);
    const times = [0, 0.37, 4.9999, 5, 5.0001, 1000];
    let maxError = 0;
    try {
      for (const time of times) {
        const at = gpu.sample(time);
        for (const id of ['noise', 'fractal'] as const) {
          for (let i = 0; i < points.length; i++) {
            const [x, y] = points[i];
            const error = Math.abs(at(id, i) - oracle.get(id)!.evaluate(x, y, time));
            maxError = Math.max(maxError, error);
            expect(error, `${id}: ${x},${y},${time}`).toBeLessThanOrEqual(tolerance);
          }
          for (let i = 1; i < points.length; i += 3) {
            expect(Math.abs(at(id, i) - at(id, i + 2))).toBeLessThan(0.001);
          }
        }
      }
      const before = gpu.sample(4.9999),
        after = gpu.sample(5.0001);
      for (const id of ['noise', 'fractal'] as const) {
        for (let i = 0; i < points.length; i++) {
          expect(Math.abs(before(id, i) - after(id, i))).toBeLessThan(0.001);
        }
      }
      expect(Math.abs(gpu.sample(0)('noise', 2) - gpu.sample(0.37)('noise', 2))).toBeGreaterThan(0.0001);
      console.log(
        'NATIVE_NOISE_BOUNDARIES',
        JSON.stringify({ format, count: points.length * times.length * 2, maxError }),
      );
    } finally {
      gpu.dispose();
    }
  });
}

test('measure built-in trig precision independently of influence math', () => {
  const points: Point[] = [
    [-0.774494019000545, -0.08140260158489225],
    [0.62, 0.339],
    [-0.5883730375447654, 0.8098260113693223],
    [-0.00001, 0.371],
  ];
  const ids = ['star', 'flower', 'wave', 'ripple'] as const;
  const gpu = harness(points, false, ids, [
    'atan(local.y,local.x)',
    'cos(6.0*atan(local.y,local.x))',
    'sin(6.0*local.x-time)',
    'cos(8.0*length(local))',
  ]);
  try {
    console.log('NATIVE_WEBGL_ENVIRONMENT', JSON.stringify(gpu.environment));
    const at = gpu.sample(1000);
    const diagnostics = points.map(([x, y], i) => {
      const fx = Math.fround(x),
        fy = Math.fround(y);
      const expected = [
        Math.atan2(fy, fx),
        Math.cos(6 * Math.atan2(fy, fx)),
        Math.sin(Math.fround(6 * fx - 1000)),
        Math.cos(8 * Math.hypot(fx, fy)),
      ];
      return { x, y, errors: ids.map((id, j) => at(id, i) - expected[j]) };
    });
    for (const id of ids) {
      for (let i = 0; i < points.length; i++) {
        expect(Number.isFinite(at(id, i))).toBe(true);
      }
    }
    console.log('NATIVE_BUILTIN_TRIG', JSON.stringify(diagnostics));
  } finally {
    gpu.dispose();
  }
});
