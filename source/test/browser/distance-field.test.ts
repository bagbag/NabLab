import { expect, test } from 'vite-plus/test';

import { distanceFieldGlsl } from '../../fields/distance-field-glsl';
import { nativeInfluenceLibrary } from '../../fields/native-influence-glsl';

type Point = readonly [number, number];
type Settings = {
  primitiveA: number;
  primitiveB: number;
  operation: number;
  radius: number;
  halfExtents: Point;
  endpoints: readonly [number, number, number, number];
  centers: readonly [Point, Point];
  blend: number;
  warp: number;
  frequency: number;
  time: number;
  height: number;
  azimuth: number;
  elevation: number;
  ambient: number;
  planeSamples: readonly [number, number, number, number];
  spans: Point;
};
const defaults: Settings = {
  primitiveA: 0,
  primitiveB: 1,
  operation: 1,
  radius: 0.43,
  halfExtents: [0.43, 0.3225],
  endpoints: [-0.3, -0.2, 0.3, 0.2],
  centers: [
    [-0.17, 0],
    [0.17, 0],
  ],
  blend: 0.18,
  warp: 0,
  frequency: 2.2,
  time: 0,
  height: 0.65,
  azimuth: 315,
  elevation: 42,
  ambient: 0.25,
  planeSamples: [-0.4, 0.4, -0.2, 0.2],
  spans: [0.4, 0.2],
};
// Mathematical oracle is test-only; production exports GLSL, never a CPU grid.
const circle = (p: Point, radius: number) => Math.hypot(...p) - radius;
const box = (p: Point, half: Point) => {
  const x = Math.abs(p[0]) - half[0],
    y = Math.abs(p[1]) - half[1];
  return Math.hypot(Math.max(x, 0), Math.max(y, 0)) + Math.min(Math.max(x, y), 0);
};
const capsule = (p: Point, ends: Settings['endpoints'], radius: number) => {
  const dx = ends[2] - ends[0],
    dy = ends[3] - ends[1],
    squared = dx * dx + dy * dy;
  const t =
    squared === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - ends[0]) * dx + (p[1] - ends[1]) * dy) / squared));
  return Math.hypot(p[0] - ends[0] - t * dx, p[1] - ends[1] - t * dy) - radius;
};
const smoothMin = (a: number, b: number, width: number) => {
  if (!width) {
    return Math.min(a, b);
  }
  const h = Math.max(width - Math.abs(a - b), 0) / width;
  return Math.min(a, b) - (width * h ** 3) / 6;
};
function reference(p: Point, settings: Settings): number {
  const primitive = (kind: number, center: Point) => {
    const q: Point = [p[0] - center[0], p[1] - center[1]];
    return kind === 0
      ? circle(q, settings.radius)
      : kind === 1
        ? box(q, settings.halfExtents)
        : capsule(q, settings.endpoints, settings.radius);
  };
  const a = primitive(settings.primitiveA, settings.centers[0]),
    b = primitive(settings.primitiveB, settings.centers[1]);
  return settings.operation === 0
    ? a
    : settings.operation === 1
      ? smoothMin(a, b, settings.blend)
      : settings.operation === 2
        ? -smoothMin(-a, -b, settings.blend)
        : -smoothMin(-a, b, settings.blend);
}
const normalized = (x: number, y: number, z: number) => {
  const length = Math.hypot(x, y, z);
  return [x / length, y / length, z / length];
};

// Test-only GPU readback/render harness. Every primitive/operator/normal is the
// actual exported library; the wrapper only composes it and supplies uniforms.
function harness(points: readonly Point[]) {
  const canvas = new OffscreenCanvas(128, 128),
    gl = canvas.getContext('webgl2');
  if (!gl || !gl.getExtension('EXT_color_buffer_float')) {
    throw Error('WebGL2 float render targets required');
  }
  const program = gl.createProgram()!,
    shaders: WebGLShader[] = [],
    textures: WebGLTexture[] = [];
  const framebuffer = gl.createFramebuffer()!,
    vao = gl.createVertexArray()!;
  const dispose = () => {
    gl.deleteFramebuffer(framebuffer);
    gl.deleteVertexArray(vao);
    textures.forEach((texture) => gl.deleteTexture(texture));
    shaders.forEach((shader) => gl.deleteShader(shader));
    gl.deleteProgram(program);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  };
  try {
    const compile = (kind: number, code: string) => {
      const shader = gl.createShader(kind)!;
      shaders.push(shader);
      gl.shaderSource(shader, code);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        throw Error(gl.getShaderInfoLog(shader) ?? 'Shader compilation failed');
      }
      gl.attachShader(program, shader);
    };
    compile(
      gl.VERTEX_SHADER,
      `#version 300 es
      void main(){vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));gl_Position=vec4(p*2.0-1.0,0,1);}`,
    );
    compile(
      gl.FRAGMENT_SHADER,
      `#version 300 es
      precision highp float; precision highp int;
      uniform highp sampler2D queries;
      uniform ivec2 primitives; uniform int operation, queryKind; uniform bool display;
      uniform float radius, blend, warp, frequency, time, heightStrength, azimuth, elevation, ambient;
      uniform vec2 halfExtents, centerA, centerB, spans; uniform vec4 endpoints, planeSamples;
      out vec4 result;
      ${distanceFieldGlsl}
      ${nativeInfluenceLibrary(['noise'])}
      vec2 warped(vec2 p){
        vec2 displacement=4.0*(vec2(ni_noise(p*frequency+vec2(17.3,4.1),time,.12),ni_noise(p*frequency+vec2(-8.7,29.2),time,.12))-.5);
        return df_warpPoint(p,displacement,warp);
      }
      float primitive(vec2 p,int kind){
        if(kind==0)return df_circle(p,radius);
        if(kind==1)return df_box(p,halfExtents);
        return df_capsule(p,endpoints.xy,endpoints.zw,radius);
      }
      float field(vec2 p){
        vec2 q=warped(p);float a=primitive(q-centerA,primitives.x),b=primitive(q-centerB,primitives.y);
        if(operation==0)return a;
        if(operation==1)return df_smoothUnion(a,b,blend);
        if(operation==2)return df_smoothIntersection(a,b,blend);
        return df_smoothSubtraction(a,b,blend);
      }
      vec3 normalAt(vec2 p){
        const float h=.003;
        vec4 neighbors=vec4(field(p-vec2(h,0)),field(p+vec2(h,0)),field(p-vec2(0,h)),field(p+vec2(0,h)));
        return df_heightNormal(df_heightGradient(neighbors,vec2(2.0*h)),heightStrength);
      }
      void main(){
        vec2 p=display?vec2(gl_FragCoord.x/128.0*2.0-1.0,1.0-gl_FragCoord.y/128.0*2.0):texelFetch(queries,ivec2(int(gl_FragCoord.x),0),0).xy;
        vec3 light=df_compassLight(azimuth,elevation);
        if(display){
          float value=field(p),shade=df_hillshade(normalAt(p),light,ambient);
          vec3 color=value<0.0?mix(vec3(.16,.39,.68),vec3(.76),clamp(1.0+value/.6,0.0,1.0)):mix(vec3(.76),vec3(.87,.47,.2),clamp(value/.6,0.0,1.0));
          float zero=1.0-smoothstep(0.0,max(fwidth(value),.001),abs(value));
          result=vec4(mix(color*shade,vec3(1),zero),1);return;
        }
        if(queryKind==0)result=vec4(field(p),0,0,1);
        else if(queryKind==1)result=vec4(normalAt(p),1);
        else if(queryKind==2)result=vec4(light,1);
        else if(queryKind==3)result=vec4(df_hillshade(normalAt(p),light,ambient),field(p),0,1);
        else if(queryKind==4)result=vec4(warped(p),0,1);
        else result=vec4(df_heightNormal(df_heightGradient(planeSamples,spans),heightStrength),1);
      }`,
    );
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw Error(gl.getProgramInfoLog(program) ?? 'Shader link failed');
    }
    gl.useProgram(program);
    gl.bindVertexArray(vao);
    gl.disable(gl.DITHER);
    const texture = () => {
      const value = gl.createTexture()!;
      textures.push(value);
      gl.bindTexture(gl.TEXTURE_2D, value);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      return value;
    };
    const target = texture();
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, points.length, 1, 0, gl.RGBA, gl.FLOAT, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      throw Error('Float framebuffer incomplete');
    }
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
    const uniform = (name: string) => gl.getUniformLocation(program, name);
    const apply = (settings: Settings) => {
      gl.uniform2i(uniform('primitives'), settings.primitiveA, settings.primitiveB);
      gl.uniform1i(uniform('operation'), settings.operation);
      for (const key of [
        'radius',
        'blend',
        'warp',
        'frequency',
        'time',
        'azimuth',
        'elevation',
        'ambient',
      ] as const) {
        gl.uniform1f(uniform(key), settings[key]);
      }
      gl.uniform1f(uniform('heightStrength'), settings.height);
      gl.uniform2fv(uniform('halfExtents'), settings.halfExtents);
      gl.uniform4fv(uniform('endpoints'), settings.endpoints);
      gl.uniform2fv(uniform('centerA'), settings.centers[0]);
      gl.uniform2fv(uniform('centerB'), settings.centers[1]);
      gl.uniform4fv(uniform('planeSamples'), settings.planeSamples);
      gl.uniform2fv(uniform('spans'), settings.spans);
    };
    return {
      program,
      compileCount: shaders.length,
      sample(patch: Partial<Settings> = {}, queryKind = 0) {
        apply({ ...defaults, ...patch });
        gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
        gl.viewport(0, 0, points.length, 1);
        gl.uniform1i(uniform('display'), 0);
        gl.uniform1i(uniform('queryKind'), queryKind);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        const values = new Float32Array(points.length * 4);
        gl.readPixels(0, 0, points.length, 1, gl.RGBA, gl.FLOAT, values);
        expect(gl.getError()).toBe(gl.NO_ERROR);
        expect(gl.getParameter(gl.CURRENT_PROGRAM)).toBe(program);
        return values;
      },
      render(patch: Partial<Settings> = {}) {
        apply({ ...defaults, ...patch });
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, 128, 128);
        gl.uniform1i(uniform('display'), 1);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        const pixels = new Uint8Array(128 * 128 * 4);
        gl.readPixels(0, 0, 128, 128, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        expect(gl.getError()).toBe(gl.NO_ERROR);
        return pixels;
      },
      dispose,
    };
  } catch (error) {
    dispose();
    throw error;
  }
}

test('GPU circle, box and capsule retain signed Euclidean primitive geometry', () => {
  const points: Point[] = [
    [0, 0],
    [0.43, 0],
    [0, 0.43],
    [1, 0],
    [-1, -1],
    [0.43, 0.3225],
    [0.53, 0.4225],
  ];
  const gpu = harness(points);
  try {
    for (const primitiveA of [0, 1, 2]) {
      const settings: Settings = {
        ...defaults,
        primitiveA,
        operation: 0,
        centers: [
          [0, 0],
          [0, 0],
        ],
      };
      const result = gpu.sample(settings);
      points.forEach((point, i) => expect(result[i * 4]).toBeCloseTo(reference(point, settings), 5));
      expect(result[0]).toBeLessThan(0);
    }
    expect(
      gpu.sample({
        operation: 0,
        centers: [
          [0, 0],
          [0, 0],
        ],
      })[4],
    ).toBeCloseTo(0, 7);
    const degenerate = gpu.sample({
      operation: 0,
      primitiveA: 2,
      endpoints: [0, 0, 0, 0],
      centers: [
        [0, 0],
        [0, 0],
      ],
    });
    points.forEach((point, i) => expect(degenerate[i * 4]).toBeCloseTo(circle(point, defaults.radius), 6));
    expect(gpu.compileCount).toBe(2);
  } finally {
    gpu.dispose();
  }
});

test('GPU hard/smooth Boolean operations match implicit membership without claiming distance', () => {
  const points: Point[] = Array.from({ length: 17 * 17 }, (_, i) => [
    (i % 17) / 8 - 1,
    Math.floor(i / 17) / 8 - 1,
  ]);
  points.push([0, Math.sqrt(0.75)]);
  const gpu = harness(points);
  try {
    for (const operation of [1, 2, 3]) {
      for (const blend of [0, 0.18, 0.5]) {
        const settings = { ...defaults, operation, blend },
          result = gpu.sample(settings);
        points.forEach((point, i) => expect(result[i * 4]).toBeCloseTo(reference(point, settings), 5));
      }
    }
    // Two overlapping disks: the hard field is -0.5, while Euclidean distance
    // to the exposed union boundary is sqrt(0.75). Zero/sign are the contract.
    const origin = (8 * 17 + 8) * 4;
    const overlap = gpu.sample({
      primitiveA: 0,
      primitiveB: 0,
      radius: 1,
      centers: [
        [-0.5, 0],
        [0.5, 0],
      ],
      blend: 0,
    });
    expect(overlap[origin]).toBe(-0.5);
    expect(Math.abs(overlap[origin]) - Math.sqrt(0.75)).not.toBeCloseTo(0, 2);
    expect(overlap[(points.length - 1) * 4]).toBeCloseTo(0, 6);
    const blendedBoundary = gpu.sample({
      primitiveA: 0,
      primitiveB: 0,
      radius: 1,
      centers: [
        [-0.5, 0],
        [0.5, 0],
      ],
      blend: 0.3,
    });
    expect(blendedBoundary[(points.length - 1) * 4]).toBeCloseTo(-0.05, 6);
    const hard = gpu.sample({ blend: 0 }),
      smooth = gpu.sample({ blend: 0.3 });
    for (let i = 0; i < points.length; i++) {
      expect(hard[i * 4] - smooth[i * 4]).toBeLessThanOrEqual(0.3 / 6 + 1e-6);
    }
    expect(gpu.compileCount).toBe(2);
  } finally {
    gpu.dispose();
  }
});

test('GPU warp reuses native noise and final-field derivatives include the coordinate pullback', () => {
  const p: Point = [0.22, -0.17],
    h = 0.003;
  const points: Point[] = [p, [p[0] - h, p[1]], [p[0] + h, p[1]], [p[0], p[1] - h], [p[0], p[1] + h]];
  const gpu = harness(points);
  try {
    const identity = gpu.sample({ warp: 0 }, 4);
    points.forEach((point, i) => {
      expect(identity[i * 4]).toBeCloseTo(point[0], 7);
      expect(identity[i * 4 + 1]).toBeCloseTo(point[1], 7);
    });
    const settings = { warp: 0.3, time: 1.25 },
      warped = gpu.sample(settings, 4);
    expect(warped).toEqual(gpu.sample(settings, 4));
    expect(warped).not.toEqual(identity);
    expect(warped).not.toEqual(gpu.sample({ ...settings, time: 2.25 }, 4));
    expect(warped).not.toEqual(gpu.sample({ ...settings, frequency: 3.7 }, 4));
    const values = gpu.sample(settings),
      normals = gpu.sample(settings, 1);
    const expected = normalized(
      (-defaults.height * (values[8] - values[4])) / (2 * h),
      (-defaults.height * (values[16] - values[12])) / (2 * h),
      1,
    );
    expected.forEach((value, i) => expect(normals[i]).toBeCloseTo(value, 4));
    expect(normals).not.toEqual(gpu.sample({ warp: 0 }, 1));
    expect(gpu.compileCount).toBe(2);
  } finally {
    gpu.dispose();
  }
});

test('GPU hillshade uses y-down compass light, actual derivative spans and independent height/light controls', () => {
  const gpu = harness([[0.1, 0.2]]);
  try {
    const plane = gpu.sample({}, 5),
      expected = normalized(-1.3, -1.3, 1);
    expected.forEach((value, i) => expect(plane[i]).toBeCloseTo(value, 6));
    const oneSided = gpu.sample({ planeSamples: [0, 0.4, 0, 0.2], spans: [0.2, 0.1] }, 5);
    expect(oneSided).toEqual(plane);
    const flat = gpu.sample({ height: 0 }, 1);
    expect(flat[0]).toBeCloseTo(0, 7);
    expect(flat[1]).toBeCloseTo(0, 7);
    expect(flat[2]).toBe(1);
    const north = gpu.sample({ azimuth: 0, elevation: 0 }, 2);
    expect(north[0]).toBeCloseTo(0, 6);
    expect(north[1]).toBeCloseTo(-1, 6);
    expect(north[2]).toBeCloseTo(0, 6);
    const overhead = gpu.sample({ height: 0, elevation: 90 }, 3),
      horizon = gpu.sample({ height: 0, elevation: 0 }, 3);
    expect(overhead[0]).toBeCloseTo(1, 6);
    expect(horizon[0]).toBeCloseTo(0.25, 6);
    expect(overhead[1]).toBe(horizon[1]);
    const lit = gpu.sample({ azimuth: 45, height: 1.2 }, 3),
      movedLight = gpu.sample({ azimuth: 225, height: 1.2 }, 3);
    expect(lit[1]).toBe(movedLight[1]);
    expect(lit[0]).not.toBeCloseTo(movedLight[0], 3);
  } finally {
    gpu.dispose();
  }
});

test('actual GPU renders distinct signed compositions, warp and useful independent hillshade', () => {
  const gpu = harness([[0, 0]]);
  try {
    const initial = gpu.render(),
      difference = (a: Uint8Array, b: Uint8Array) =>
        a.reduce((count, value, i) => count + Number(value !== b[i]), 0);
    expect(new Set(initial).size).toBeGreaterThan(32);
    for (const operation of [2, 3]) {
      expect(difference(initial, gpu.render({ operation }))).toBeGreaterThan(1000);
    }
    for (const primitiveA of [1, 2]) {
      expect(difference(initial, gpu.render({ primitiveA }))).toBeGreaterThan(1000);
    }
    expect(difference(initial, gpu.render({ warp: 0.3, time: 1 }))).toBeGreaterThan(1000);
    expect(difference(initial, gpu.render({ azimuth: 135 }))).toBeGreaterThan(1000);
    expect(difference(gpu.render({ height: 0, azimuth: 45 }), gpu.render({ height: 0, azimuth: 225 }))).toBe(
      0,
    );
    expect(gpu.compileCount).toBe(2);
  } finally {
    gpu.dispose();
  }
});
