import { expect, test, vi } from 'vite-plus/test';

import { orbitalGlsl, validateOrbitalQuantumNumbers } from '../../fields/orbital-glsl';
import { orbitalReference, orbitalStates } from '../fixtures/orbital-reference';
import type { OrbitalPoint, OrbitalState } from '../fixtures/orbital-reference';

type Complex = readonly [number, number];
const identity = [1, 0, 0, 0, 1, 0, 0, 0, 1];
// Arbitrary 3D point observations, solely a test harness; never a production CPU field backend.
function harness(points: readonly OrbitalPoint[]) {
  const width = Math.min(points.length, 1024),
    height = Math.ceil(points.length / width);
  const canvas = new OffscreenCanvas(width, height),
    gl = canvas.getContext('webgl2');
  if (!gl) {
    throw Error('WebGL2 required');
  }
  if (!gl.getExtension('EXT_color_buffer_float')) {
    throw Error('Float render targets required');
  }
  const program = gl.createProgram()!,
    fbo = gl.createFramebuffer()!,
    vao = gl.createVertexArray()!;
  const textures: WebGLTexture[] = [],
    shaders: WebGLShader[] = [];
  const dispose = () => {
    gl.useProgram(null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteVertexArray(vao);
    gl.deleteFramebuffer(fbo);
    for (const texture of textures) {
      gl.deleteTexture(texture);
    }
    for (const shader of shaders) {
      gl.deleteShader(shader);
    }
    gl.deleteProgram(program);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  };
  try {
    for (const [kind, source] of [
      [
        gl.VERTEX_SHADER,
        `#version 300 es
void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(p*2.-1.,0,1);}`,
      ],
      [
        gl.FRAGMENT_SHADER,
        `#version 300 es
precision highp float;precision highp int;
uniform highp sampler2D points;
uniform ivec3 stateA;uniform ivec3 stateB;
uniform vec2 coefficientA;uniform vec2 coefficientB;
uniform float relativePhase;uniform float timeAtomic;
uniform mat3 worldToOrbital;
out vec4 result;
${orbitalGlsl}
void main(){
 vec3 p=worldToOrbital*texelFetch(points,ivec2(gl_FragCoord.xy),0).xyz;
 vec2 a=ho_multiply(coefficientA,ho_multiply(ho_phase(-ho_energy(stateA.x)*timeAtomic),ho_amplitude(p,stateA.x,stateA.y,stateA.z)));
 vec2 b=ho_multiply(ho_multiply(coefficientB,ho_phase(relativePhase)),ho_multiply(ho_phase(-ho_energy(stateB.x)*timeAtomic),ho_amplitude(p,stateB.x,stateB.y,stateB.z)));
 vec2 psi=a+b;
 result=vec4(psi,ho_density(psi),ho_density(a)+ho_density(b));
}`,
      ],
    ] as const) {
      const shader = gl.createShader(kind)!;
      shaders.push(shader);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        throw Error(gl.getShaderInfoLog(shader) ?? 'Shader compile failed');
      }
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw Error(gl.getProgramInfoLog(program) ?? 'Link failed');
    }
    gl.useProgram(program);
    gl.bindVertexArray(vao);
    const texture = () => {
      const t = gl.createTexture()!;
      textures.push(t);
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      return t;
    };
    const target = texture();
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, width, height, 0, gl.RGBA, gl.FLOAT, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target, 0);
    expect(gl.checkFramebufferStatus(gl.FRAMEBUFFER)).toBe(gl.FRAMEBUFFER_COMPLETE);
    texture();
    const data = new Float32Array(width * height * 4);
    points.forEach((p, i) => data.set(p, i * 4));
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, width, height, 0, gl.RGBA, gl.FLOAT, data);
    gl.uniform1i(gl.getUniformLocation(program, 'points'), 0);
    gl.viewport(0, 0, width, height);
    gl.disable(gl.DITHER);
    return {
      gl,
      program,
      dispose,
      sample(
        a: OrbitalState,
        b: OrbitalState = a,
        ca: Complex = [1, 0],
        cb: Complex = [0, 0],
        phase = 0,
        time = 0,
        orientation = identity,
      ) {
        gl.uniform3iv(gl.getUniformLocation(program, 'stateA'), a);
        gl.uniform3iv(gl.getUniformLocation(program, 'stateB'), b);
        gl.uniform2fv(gl.getUniformLocation(program, 'coefficientA'), ca);
        gl.uniform2fv(gl.getUniformLocation(program, 'coefficientB'), cb);
        gl.uniform1f(gl.getUniformLocation(program, 'relativePhase'), phase);
        gl.uniform1f(gl.getUniformLocation(program, 'timeAtomic'), time);
        gl.uniformMatrix3fv(gl.getUniformLocation(program, 'worldToOrbital'), false, orientation);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        const values = new Float32Array(width * height * 4);
        gl.readPixels(0, 0, width, height, gl.RGBA, gl.FLOAT, values);
        expect(gl.getError()).toBe(gl.NO_ERROR);
        expect(gl.getParameter(gl.CURRENT_PROGRAM)).toBe(program);
        return (i: number) => values.subarray(i * 4, i * 4 + 4);
      },
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
function closeComplex(actual: ArrayLike<number>, expected: Complex) {
  for (let k = 0; k < 2; k++) {
    expect(Math.abs(actual[k] - expected[k])).toBeLessThan(2e-6 + Math.abs(expected[k]) * 3e-4);
  }
}

test('bounded quantum-number admission rejects malformed states before uniform upload', () => {
  expect(orbitalStates).toHaveLength(30);
  for (const state of orbitalStates) {
    expect(() => validateOrbitalQuantumNumbers(...state)).not.toThrow();
  }
  for (const state of [
    [0, 0, 0],
    [5, 0, 0],
    [2, 2, 0],
    [2, -1, 0],
    [3, 1, 2],
    [3, 1, -2],
    [1.5, 0, 0],
    [2, 1, 0.5],
    [NaN, 0, 0],
    [Infinity, 0, 0],
  ]) {
    expect(() => validateOrbitalQuantumNumbers(...(state as [number, number, number]))).toThrow(
      /Hydrogen orbital/,
    );
  }
});

test('all 30 complex m states match an independent angular/series oracle at ordinary positions and axes', () => {
  const points: OrbitalPoint[] = [
    [0, 0, 0],
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
    [0, 0, -1],
    [0.4, -0.7, 1.2],
    [-2, 1, 0.3],
    [3, 2, -1],
    [16, 0, 0],
    [32, 0, 0],
    [0, 0, 96],
  ];
  const gpu = harness(points);
  try {
    for (const state of orbitalStates) {
      const at = gpu.sample(state);
      for (let i = 0; i < points.length; i++) {
        const expected = orbitalReference(points[i], state);
        closeComplex(at(i), expected);
        expect(at(i)[2]).toBeGreaterThanOrEqual(0);
        expect(Math.abs(at(i)[2] - (expected[0] ** 2 + expected[1] ** 2))).toBeLessThan(2e-6);
      }
    }
    for (let n = 1; n <= 4; n++) {
      expect(gpu.sample([n, 0, 0])(0)[0]).toBeCloseTo(1 / Math.sqrt(Math.PI * n ** 3), 6);
    }
    expect(gpu.sample([1, 0, 0])(1)[0]).toBeCloseTo(Math.exp(-1) / Math.sqrt(Math.PI), 6);
    expect(gpu.sample([2, 1, 0])(3)[0]).toBeCloseTo(Math.exp(-0.5) / (4 * Math.sqrt(2 * Math.PI)), 6);
  } finally {
    gpu.dispose();
  }
});

test('s/p/d/f angular and radial nodes have the expected sign changes, including real combinations of complex m', () => {
  const points: OrbitalPoint[] = [
    [1, 0, 0],
    [0, 0, 1],
    [0, 0, -1],
    [0, 1, 0],
    [1, 1, 0],
    [Math.sqrt(2), 0, 1],
    [1, 0, 0.5],
    [2, 0, 0],
    [4.5 - 1.5 * Math.sqrt(3), 0, 0],
    [4.5 + 1.5 * Math.sqrt(3), 0, 0],
    [0, 0, 6],
    [0, 0, 12],
    [Math.cos(Math.PI / 6), Math.sin(Math.PI / 6), 0],
    [0.5, Math.sqrt(3) / 2, 0],
  ];
  const gpu = harness(points),
    w = 1 / Math.sqrt(2);
  try {
    const p = gpu.sample([2, 1, 0]);
    expect(Math.abs(p(0)[0])).toBeLessThan(1e-8);
    expect(p(1)[0]).toBeGreaterThan(0);
    expect(p(2)[0]).toBeLessThan(0);
    const px = gpu.sample([2, 1, -1], [2, 1, 1], [w, 0], [-w, 0]);
    expect(px(0)[0]).toBeGreaterThan(0);
    expect(Math.abs(px(3)[0])).toBeLessThan(1e-8);
    const py = gpu.sample([2, 1, -1], [2, 1, 1], [0, w], [0, w]);
    expect(py(3)[0]).toBeGreaterThan(0);
    expect(Math.abs(py(0)[0])).toBeLessThan(1e-8);
    const d = gpu.sample([3, 2, 0]);
    expect(Math.abs(d(5)[0])).toBeLessThan(1e-8);
    expect(d(1)[0]).toBeGreaterThan(0);
    expect(d(0)[0]).toBeLessThan(0);
    const dx = gpu.sample([3, 2, 2], [3, 2, -2], [w, 0], [w, 0]);
    expect(dx(0)[0]).toBeGreaterThan(0);
    expect(dx(3)[0]).toBeLessThan(0);
    expect(Math.abs(dx(4)[0])).toBeLessThan(1e-8);
    const f = gpu.sample([4, 3, 0]);
    expect(Math.abs(f(0)[0])).toBeLessThan(1e-8);
    expect(f(1)[0]).toBeGreaterThan(0);
    expect(f(6)[0]).toBeLessThan(0);
    const fx = gpu.sample([4, 3, -3], [4, 3, 3], [w, 0], [-w, 0]);
    expect(fx(0)[0]).toBeGreaterThan(0);
    expect(Math.abs(fx(12)[0])).toBeLessThan(1e-8);
    expect(fx(13)[0]).toBeLessThan(0);
    for (const [state, index] of [
      [[2, 0, 0], 7],
      [[3, 0, 0], 8],
      [[3, 0, 0], 9],
      [[3, 1, 0], 10],
      [[4, 2, 0], 11],
    ] as const) {
      expect(Math.abs(gpu.sample(state)(index)[0])).toBeLessThan(1e-7);
    }
    const one = gpu.sample([1, 0, 0]);
    for (let i = 0; i < points.length; i++) {
      expect(one(i)[0]).toBeGreaterThan(0);
    }
  } finally {
    gpu.dispose();
  }
});

test('negative m conjugation, azimuth phase winding and uniform orientation keep a stationary density', () => {
  const phi = 0.7,
    points: OrbitalPoint[] = [
      [1, 0, 0.2],
      [Math.cos(phi), Math.sin(phi), 0.2],
      [0, 0, 1],
      [1, 0, 0],
    ];
  const gpu = harness(points);
  try {
    for (let l = 1; l <= 3; l++) {
      for (let m = 1; m <= l; m++) {
        const plus = gpu.sample([l + 1, l, m]),
          minus = gpu.sample([l + 1, l, -m]);
        for (let i = 0; i < points.length; i++) {
          closeComplex(minus(i), [(m % 2 ? -1 : 1) * plus(i)[0], (m % 2 ? 1 : -1) * plus(i)[1]]);
        }
        const a = plus(0),
          c = Math.cos(m * phi),
          s = Math.sin(m * phi);
        closeComplex(plus(1), [a[0] * c - a[1] * s, a[0] * s + a[1] * c]);
        expect(plus(1)[2]).toBeCloseTo(plus(0)[2], 7);
      }
    }
    const before = gpu.sample([2, 1, 0]),
      rotated = gpu.sample([2, 1, 0], [2, 1, 0], [1, 0], [0, 0], 0, 0, [0, 0, 1, 0, 1, 0, -1, 0, 0]);
    expect(rotated(3)[0]).toBeCloseTo(before(2)[0], 7);
    const ground = orbitalReference(points[0], [1, 0, 0])[0];
    closeComplex(gpu.sample([1, 0, 0], [1, 0, 0], [1, 0], [0, 0], 0, 1)(0), [
      ground * Math.cos(0.5),
      ground * Math.sin(0.5),
    ]);
    const atZero = gpu.sample([2, 1, 1]);
    for (const time of [0.3, 7, 40]) {
      const at = gpu.sample([2, 1, 1], [2, 1, 1], [1, 0], [0, 0], 0, time);
      for (let i = 0; i < points.length; i++) {
        expect(at(i)[2]).toBeCloseTo(atZero(i)[2], 6);
      }
    }
  } finally {
    gpu.dispose();
  }
});

test('3D volume integrals normalize all basis states; a slice is not a normalized 2D probability', () => {
  const nodes = [-0.8611363115940526, -0.3399810435848563, 0.3399810435848563, 0.8611363115940526],
    weights = [0.3478548451374538, 0.6521451548625461, 0.6521451548625461, 0.3478548451374538];
  const points: OrbitalPoint[] = [],
    measure: number[] = [];
  // Simpson r=0..96 with h=1/8; four-point Gauss-Legendre integrates angular degree <=6 exactly.
  for (let i = 0; i <= 768; i++) {
    for (let j = 0; j < 4; j++) {
      const r = i / 8,
        u = nodes[j];
      points.push([r * Math.sqrt(1 - u * u), 0, r * u]);
      measure.push(((r * r * (i === 0 || i === 768 ? 1 : i % 2 ? 4 : 2)) / 24) * weights[j] * 2 * Math.PI);
    }
  }
  const gpu = harness(points);
  try {
    for (const state of orbitalStates) {
      const at = gpu.sample(state);
      let integral = 0;
      for (let i = 0; i < points.length; i++) {
        integral += at(i)[2] * measure[i];
      }
      expect(Math.abs(integral - 1), String(state)).toBeLessThan(2e-4);
    }
    for (const phase of [0, Math.PI / 2]) {
      const at = gpu.sample([1, 0, 0], [2, 1, 0], [Math.SQRT1_2, 0], [Math.SQRT1_2, 0], phase);
      let coherent = 0,
        individual = 0;
      for (let i = 0; i < points.length; i++) {
        coherent += at(i)[2] * measure[i];
        individual += at(i)[3] * measure[i];
      }
      expect(Math.abs(coherent - 1)).toBeLessThan(2e-4);
      expect(Math.abs(individual - 1)).toBeLessThan(2e-4);
    }
    // On z=0, integral |1s|^2 dxdy = 1/2 in Bohr units, not 1.
    const planar: OrbitalPoint[] = [],
      radialWeights: number[] = [];
    for (let i = 0; i <= 256; i++) {
      const r = i / 16;
      planar.push([r, 0, 0]);
      radialWeights.push((2 * Math.PI * r * (i === 0 || i === 256 ? 1 : i % 2 ? 4 : 2)) / 48);
    }
    const slice = harness(planar);
    try {
      const at = slice.sample([1, 0, 0]);
      let sum = 0;
      for (let i = 0; i < planar.length; i++) {
        sum += at(i)[2] * radialWeights[i];
      }
      expect(sum).toBeCloseTo(0.5, 4);
    } finally {
      slice.dispose();
    }
  } finally {
    gpu.dispose();
  }
}, 30000);

test('coherent amplitudes interfere before density while density-only addition stays separate, using uniform edits only', () => {
  const points: OrbitalPoint[] = [
      [0, 0, 0],
      [0.4, 0.2, 1],
      [0.4, 0.2, -1],
      [1, 0, 0],
    ],
    gpu = harness(points);
  const compile = vi.spyOn(gpu.gl, 'compileShader'),
    create = vi.spyOn(gpu.gl, 'createProgram');
  try {
    const baseline = gpu.sample([1, 0, 0]);
    for (const phase of [0, Math.PI / 2, Math.PI]) {
      const at = gpu.sample([1, 0, 0], [1, 0, 0], [1, 0], [1, 0], phase);
      for (let i = 0; i < points.length; i++) {
        expect(at(i)[2]).toBeCloseTo((2 + 2 * Math.cos(phase)) * baseline(i)[2], 5);
        expect(at(i)[3]).toBeCloseTo(2 * baseline(i)[2], 5);
      }
    }
    expect(gpu.sample([1, 0, 0], [1, 0, 0], [1, 0], [-1, 0])(0)[2]).toBeLessThan(1e-12);
    const constructive = gpu.sample([1, 0, 0], [2, 1, 0], [Math.SQRT1_2, 0], [Math.SQRT1_2, 0]);
    const opposite = gpu.sample([1, 0, 0], [2, 1, 0], [Math.SQRT1_2, 0], [Math.SQRT1_2, 0], Math.PI);
    expect(Math.abs(constructive(1)[2] - opposite(1)[2])).toBeGreaterThan(0.001);
    expect(constructive(1)[3]).toBeCloseTo(opposite(1)[3], 6);
    const evolved = gpu.sample([1, 0, 0], [2, 1, 0], [Math.SQRT1_2, 0], [Math.SQRT1_2, 0], 0, 8);
    expect(Math.abs(evolved(1)[2] - constructive(1)[2])).toBeGreaterThan(0.001);
    expect(compile).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    for (const invalid of [
      [0, 0, 0],
      [5, 0, 0],
      [2, 2, 0],
      [2, 1, 2],
    ] as OrbitalState[]) {
      expect(Number.isFinite(gpu.sample(invalid)(0)[0])).toBe(false);
    }
  } finally {
    compile.mockRestore();
    create.mockRestore();
    gpu.dispose();
  }
});
