import {
  validateVectorVelocity,
  vectorVelocityGlsl,
  vectorVelocityKernels,
  type VectorVelocityDefinition,
} from '../fields/vector-field';
import type { FlowSampledDefinition } from '../model/flow-field';

export type { FlowBoundary } from '../model/flow-field';
export type FlowGpuDefinition = FlowSampledDefinition;
export type FlowGpuView = Readonly<{
  width: number;
  height: number;
  arrows?: boolean;
  tracers?: boolean;
  arrowColumns?: number;
  arrowRows?: number;
  arrowLength?: number;
  tracerRadius?: number;
  background?: readonly [number, number, number, number];
  arrowColor?: readonly [number, number, number, number];
  tracerColor?: readonly [number, number, number, number];
}>;
export type FlowGpuStats = Readonly<{
  compileCount: number;
  velocityComputeCount: number;
  integrationPasses: number;
  renderCount: number;
  readbackValues: number;
  liveTextures: number;
  liveFramebuffers: number;
  livePrograms: number;
  liveVertexArrays: number;
  nativeCpuSamples: 0;
}>;
export type FlowGpuCommit = Readonly<{
  generation: number;
  velocityGeneration: number;
  tick: number;
  time: number;
  stats: FlowGpuStats;
}>;
export interface FlowGpu {
  reset(definition: FlowGpuDefinition): FlowGpuCommit;
  /** Stateless field edit; retains tracer state/time and changes only numeric uniforms. */
  setVelocity(definition: VectorVelocityDefinition): FlowGpuCommit;
  advance(ticks?: number): FlowGpuCommit;
  render(view: FlowGpuView): void;
  /** Interleaved vx,vy at <=256 integer lattice points. */
  gatherVelocity(points: readonly (readonly [number, number])[]): Float32Array;
  /** Interleaved x,y,age,flags at <=256 tracer indices. Flags: stopped=1, break during latest fixed tick=2. */
  gatherTracers(indices: readonly number[]): Float32Array;
  status(): FlowGpuCommit;
  readonly stats: FlowGpuStats;
  readonly capabilities: Readonly<{ maxGrid: number; maxTracers: number; floatTargets: true }>;
  dispose(): void;
}
const header = '#version 300 es\nprecision highp float; precision highp int; precision highp sampler2D;\n';
const triangle = `#version 300 es
void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(p*2.-1.,0,1);}`;
const fieldFragment =
  header +
  vectorVelocityGlsl +
  `
uniform int grid; out vec4 value;
void main(){vec2 p=(gl_FragCoord.xy-.5)/float(grid-1);value=vec4(fv_velocity(p),0,1);}`;
const stateFragment =
  header +
  vectorVelocityGlsl +
  `
uniform sampler2D previousState;
uniform int action; uniform int count; uniform int side; uniform int boundary;
uniform uint spawnSeed; uniform uint serial; uniform float lifetime; uniform float dt; uniform bool firstSubstep;
out vec4 value;
float randomValue(inout uint h) {
  h+=0x6d2b79f5u; uint t=h;
  t=(t^(t>>15u))*(t|1u); t^=t+(t^(t>>7u))*(t|61u);
  return float(t^(t>>14u))/4294967296.0;
}
vec4 spawn(uint id, bool stagger) {
  // Counter-keyed streams avoid coupling one tracer's replacement to another's boundary.
  uint h=fv_hash(spawnSeed ^ (id*0x9e3779b9u) ^ (serial*0x85ebca6bu));
  float x=randomValue(h), y=randomValue(h), age=randomValue(h);
  return vec4(x,y,stagger?age*lifetime:0.0,2.0);
}
bool outside(vec2 p){return any(lessThan(p,vec2(0)))||any(greaterThan(p,vec2(1)))||any(isnan(p))||any(isinf(p));}
void main() {
  ivec2 pixel=ivec2(gl_FragCoord.xy); uint id=uint(pixel.y*side+pixel.x);
  if(id>=uint(count)){value=vec4(0);return;}
  if(action==0){value=spawn(id,true);return;}
  vec4 old=texelFetch(previousState,pixel,0); float age=old.z+dt;
  if(age>=lifetime||outside(old.xy)){value=spawn(id,false);return;}
  float carriedBreak=firstSubstep?0.0:float(int(old.w)&2);
  if((int(old.w)&1)!=0){value=vec4(old.xy,age,1.0+carriedBreak);return;}
  vec2 p=fv_rk4(old.xy,dt); float flags=carriedBreak;
  if(any(isnan(p))||any(isinf(p))){value=spawn(id,false);return;}
  if(outside(p)) {
    if(boundary==0){value=spawn(id,false);return;}
    if(boundary==1){p=fract(p);flags=2.0;}
    else {p=clamp(p,0.0,1.0);flags=1.0+carriedBreak;}
  }
  value=vec4(p,age,flags);
}`;
const arrowVertex =
  header +
  `
uniform sampler2D velocity; uniform int grid; uniform ivec2 arrows;
uniform vec2 raster; uniform float glyphLength;
void main(){
  ivec2 cell=ivec2(gl_InstanceID%arrows.x,gl_InstanceID/arrows.x);
  vec2 world=(vec2(cell)+.5)/vec2(arrows);
  vec2 samplePoint=world*float(grid-1);
  ivec2 base=min(ivec2(floor(samplePoint)),ivec2(grid-2)); vec2 f=samplePoint-vec2(base);
  vec2 top=mix(texelFetch(velocity,base,0).xy,texelFetch(velocity,base+ivec2(1,0),0).xy,f.x);
  vec2 bottom=mix(texelFetch(velocity,base+ivec2(0,1),0).xy,texelFetch(velocity,base+ivec2(1,1),0).xy,f.x);
  vec2 v=mix(top,bottom,f.y)*raster;
  float speed=length(v); vec2 direction=speed>1e-8?v/speed:vec2(1,0);
  float lengthPixels=min(glyphLength,speed*.12);
  vec2 tail=world*raster-direction*lengthPixels*.5, tip=world*raster+direction*lengthPixels*.5;
  vec2 wing=vec2(-direction.y,direction.x)*min(4.0,lengthPixels*.25);
  vec2 back=tip-direction*min(6.0,lengthPixels*.4), p;
  int vertex=gl_VertexID;
  if(vertex==0)p=tail;else if(vertex==1||vertex==2||vertex==4)p=tip;
  else if(vertex==3)p=back+wing;else p=back-wing;
  if(speed<1e-8)p=vec2(-1000.0);
  gl_Position=vec4(p.x/raster.x*2.0-1.0,1.0-p.y/raster.y*2.0,0,1);
}`;
const solidFragment = header + 'uniform vec4 color; out vec4 value; void main(){value=color;}';
const tracerVertex =
  header +
  `
uniform sampler2D state; uniform int side; uniform vec2 raster; uniform float radius;
out vec2 local;
void main(){
  vec2 corners[6]=vec2[6](vec2(-1,-1),vec2(1,-1),vec2(-1,1),vec2(-1,1),vec2(1,-1),vec2(1,1));
  local=corners[gl_VertexID];
  vec2 world=texelFetch(state,ivec2(gl_InstanceID%side,gl_InstanceID/side),0).xy;
  vec2 p=world*raster+local*radius;
  gl_Position=vec4(p.x/raster.x*2.0-1.0,1.0-p.y/raster.y*2.0,0,1);
}`;
const tracerFragment =
  header +
  'in vec2 local; uniform vec4 color; out vec4 value; void main(){if(dot(local,local)>1.0)discard;value=color;}';

type Target = { texture: WebGLTexture; framebuffer: WebGLFramebuffer; size: number };
type Config = FlowGpuDefinition & { substeps: number };
/** Resource owner for one worker/session. No scheduler or CPU field backend.
 * Accept a borrowed WebGL2 context for composition, or an OffscreenCanvas for sole ownership.
 * Public GPU calls restore borrowed bindings/raster state. Owned surfaces release
 * their context on disposal when WEBGL_lose_context is available.
 */
export function createFlowGpu(surface: OffscreenCanvas | WebGL2RenderingContext): FlowGpu {
  const ownsContext = 'getContext' in surface;
  const context =
    'getContext' in surface ? surface.getContext('webgl2', { antialias: false, alpha: false }) : surface;
  if (!context) {
    throw Error('Flow GPU requires WebGL2; enable hardware acceleration or update your browser');
  }
  const gl: WebGL2RenderingContext = context;
  const releaseContext = () => {
    if (ownsContext) {
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  };
  if (!gl.getExtension('EXT_color_buffer_float')) {
    releaseContext();
    throw Error('Flow GPU requires EXT_color_buffer_float; update your browser/GPU driver');
  }
  const capabilities = {
    maxGrid: Math.min(512, gl.getParameter(gl.MAX_TEXTURE_SIZE)),
    maxTracers: Math.min(16384, gl.getParameter(gl.MAX_TEXTURE_SIZE) ** 2),
    floatTargets: true as const,
  };
  const counters = {
    compileCount: 0,
    velocityComputeCount: 0,
    integrationPasses: 0,
    renderCount: 0,
    readbackValues: 0,
    liveTextures: 0,
    liveFramebuffers: 0,
    livePrograms: 0,
    liveVertexArrays: 0,
    nativeCpuSamples: 0 as const,
  };
  const textures = new Set<WebGLTexture>(),
    framebuffers = new Set<WebGLFramebuffer>(),
    programs = new Set<WebGLProgram>();
  // WebWorker's WebGL declaration omits canvas; both runtime canvas types are EventTargets.
  const eventSurface =
    'getContext' in surface ? surface : (gl as WebGL2RenderingContext & { canvas: EventTarget }).canvas;
  let contextLost = false;
  const onContextLost = () => {
    contextLost = true;
  };
  eventSurface.addEventListener('webglcontextlost', onContextLost);
  let disposed = false,
    config: Config | undefined,
    field: Target | undefined,
    state: Target | undefined;
  let scratch: Target[] = [],
    generation = 0,
    velocityGeneration = 0,
    tick = 0;
  let vao: WebGLVertexArrayObject | null = null;
  const alive = () => {
    if (disposed) {
      throw Error('Flow GPU is disposed');
    }
    if (gl.isContextLost()) {
      contextLost = true;
    }
    if (contextLost) {
      throw Error(
        'Flow GPU context lost; pause and explicitly reset the recipe on a fresh surface. Evolved tracers are not recovered.',
      );
    }
  };
  const ready = (): Config => {
    alive();
    if (!config || !state || !field) {
      throw Error('Reset a flow definition before using this device');
    }
    return config;
  };
  const check = (label: string) => {
    const error = gl.getError();
    if (error !== gl.NO_ERROR) {
      alive();
      throw Error(`${label}: WebGL error ${error}`);
    }
  };
  // This owner can coexist with another device on the same context. Texture units 0/1
  // and pack buffers matter for uploads/readbacks, even when the other owner is paused.
  function guarded<T>(run: () => T): T {
    const active = gl.getParameter(gl.ACTIVE_TEXTURE),
      bindings: (WebGLTexture | null)[] = [],
      samplers: (WebGLSampler | null)[] = [];
    for (let unit = 0; unit < 2; unit++) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      bindings.push(gl.getParameter(gl.TEXTURE_BINDING_2D));
      samplers.push(gl.getParameter(gl.SAMPLER_BINDING));
    }
    const old = {
      program: gl.getParameter(gl.CURRENT_PROGRAM),
      vao: gl.getParameter(gl.VERTEX_ARRAY_BINDING),
      read: gl.getParameter(gl.READ_FRAMEBUFFER_BINDING),
      draw: gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING),
      viewport: gl.getParameter(gl.VIEWPORT) as Int32Array,
      clear: gl.getParameter(gl.COLOR_CLEAR_VALUE) as Float32Array,
      colorMask: gl.getParameter(gl.COLOR_WRITEMASK) as boolean[],
      lineWidth: gl.getParameter(gl.LINE_WIDTH) as number,
      pack: gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING),
      unpack: gl.getParameter(gl.PIXEL_UNPACK_BUFFER_BINDING),
    };
    const toggles = [
      gl.BLEND,
      gl.DEPTH_TEST,
      gl.STENCIL_TEST,
      gl.SCISSOR_TEST,
      gl.CULL_FACE,
      gl.RASTERIZER_DISCARD,
      gl.DITHER,
    ];
    const enabled = toggles.map((flag) => gl.isEnabled(flag));
    try {
      toggles.forEach((flag) => gl.disable(flag));
      gl.colorMask(true, true, true, true);
      gl.lineWidth(1);
      gl.bindSampler(0, null);
      gl.bindSampler(1, null);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null);
      gl.bindVertexArray(vao);
      return run();
    } finally {
      gl.useProgram(old.program);
      gl.bindVertexArray(old.vao);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, old.read);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, old.draw);
      gl.viewport(old.viewport[0], old.viewport[1], old.viewport[2], old.viewport[3]);
      gl.clearColor(old.clear[0], old.clear[1], old.clear[2], old.clear[3]);
      gl.colorMask(old.colorMask[0], old.colorMask[1], old.colorMask[2], old.colorMask[3]);
      gl.lineWidth(old.lineWidth);
      toggles.forEach((flag, index) => (enabled[index] ? gl.enable(flag) : gl.disable(flag)));
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, old.pack);
      gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, old.unpack);
      bindings.forEach((binding, unit) => {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, binding);
        gl.bindSampler(unit, samplers[unit]);
      });
      gl.activeTexture(active);
    }
  }
  function drop(target: Target): void {
    if (textures.delete(target.texture)) {
      gl.deleteTexture(target.texture);
      counters.liveTextures--;
    }
    if (framebuffers.delete(target.framebuffer)) {
      gl.deleteFramebuffer(target.framebuffer);
      counters.liveFramebuffers--;
    }
  }
  function target(size: number): Target {
    const texture = gl.createTexture();
    if (!texture) {
      throw Error('Flow texture allocation failed');
    }
    textures.add(texture);
    counters.liveTextures++;
    const framebuffer = gl.createFramebuffer();
    if (!framebuffer) {
      textures.delete(texture);
      gl.deleteTexture(texture);
      counters.liveTextures--;
      throw Error('Flow framebuffer allocation failed');
    }
    framebuffers.add(framebuffer);
    counters.liveFramebuffers++;
    const result = { texture, framebuffer, size };
    try {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, size, size, 0, gl.RGBA, gl.FLOAT, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
        throw Error('Flow GPU float framebuffer is unsupported');
      }
      check('Flow allocation');
      return result;
    } catch (error) {
      drop(result);
      throw error;
    }
  }
  function program(vertex: string, fragment: string): WebGLProgram {
    const program = gl.createProgram();
    if (!program) {
      throw Error('Flow program allocation failed');
    }
    const shaders: WebGLShader[] = [];
    try {
      for (const [kind, source] of [
        [gl.VERTEX_SHADER, vertex],
        [gl.FRAGMENT_SHADER, fragment],
      ] as const) {
        const shader = gl.createShader(kind);
        if (!shader) {
          throw Error('Flow shader allocation failed');
        }
        shaders.push(shader);
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
          throw Error(`Flow shader: ${gl.getShaderInfoLog(shader)}`);
        }
        gl.attachShader(program, shader);
      }
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        throw Error(`Flow link: ${gl.getProgramInfoLog(program)}`);
      }
      programs.add(program);
      counters.livePrograms++;
      counters.compileCount++;
      return program;
    } finally {
      for (const shader of shaders) {
        if (gl.getAttachedShaders(program)?.includes(shader)) {
          gl.detachShader(program, shader);
        }
        gl.deleteShader(shader);
      }
      if (!programs.has(program)) {
        gl.deleteProgram(program);
      }
    }
  }
  function cleanup(): void {
    // Do not leave a deleted own program/VAO bound; never destroy the borrowed context.
    if (programs.has(gl.getParameter(gl.CURRENT_PROGRAM))) {
      gl.useProgram(null);
    }
    if (vao && gl.getParameter(gl.VERTEX_ARRAY_BINDING) === vao) {
      gl.bindVertexArray(null);
    }
    for (const texture of textures) {
      gl.deleteTexture(texture);
    }
    textures.clear();
    counters.liveTextures = 0;
    for (const framebuffer of framebuffers) {
      gl.deleteFramebuffer(framebuffer);
    }
    framebuffers.clear();
    counters.liveFramebuffers = 0;
    for (const program of programs) {
      gl.deleteProgram(program);
    }
    programs.clear();
    counters.livePrograms = 0;
    if (vao) {
      gl.deleteVertexArray(vao);
    }
    vao = null;
    counters.liveVertexArrays = 0;
  }
  function bind(program: WebGLProgram, name: string, texture: WebGLTexture): void {
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform1i(gl.getUniformLocation(program, name), 0);
  }
  function uniforms(program: WebGLProgram, definition: VectorVelocityDefinition): void {
    gl.useProgram(program);
    gl.uniform1i(
      gl.getUniformLocation(program, 'fv_kernel'),
      vectorVelocityKernels.indexOf(definition.kernel),
    );
    gl.uniform1f(gl.getUniformLocation(program, 'fv_strength'), definition.strength);
    gl.uniform1f(gl.getUniformLocation(program, 'fv_scale'), definition.scale);
    gl.uniform1ui(gl.getUniformLocation(program, 'fv_seed'), definition.seed);
  }
  function draw(program: WebGLProgram, output: Target): void {
    gl.useProgram(program);
    gl.bindFramebuffer(gl.FRAMEBUFFER, output.framebuffer);
    gl.viewport(0, 0, output.size, output.size);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    check('Flow compute');
  }
  function read(output: Target, x: number, y: number): Float32Array {
    const values = new Float32Array(4);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, output.framebuffer);
    gl.readBuffer(gl.COLOR_ATTACHMENT0);
    gl.readPixels(x, y, 1, 1, gl.RGBA, gl.FLOAT, values);
    check('Flow readback');
    counters.readbackValues += 4;
    return values;
  }
  let fieldProgram: WebGLProgram,
    stateProgram: WebGLProgram,
    arrowProgram: WebGLProgram,
    tracerProgram: WebGLProgram;
  try {
    guarded(() => {
      vao = gl.createVertexArray();
      if (!vao) {
        throw Error('Flow vertex array allocation failed');
      }
      counters.liveVertexArrays++;
      gl.bindVertexArray(vao);
      fieldProgram = program(triangle, fieldFragment);
      stateProgram = program(triangle, stateFragment);
      arrowProgram = program(arrowVertex, solidFragment);
      tracerProgram = program(tracerVertex, tracerFragment);
      const probe = target(1);
      try {
        gl.clearColor(0.25, 0.5, 0, 1);
        gl.clear(gl.COLOR_BUFFER_BIT);
        const values = read(probe, 0, 0);
        if (values[0] !== 0.25 || values[1] !== 0.5) {
          throw Error('Flow GPU float read/write probe failed');
        }
      } finally {
        drop(probe);
      }
    });
  } catch (error) {
    cleanup();
    eventSurface.removeEventListener('webglcontextlost', onContextLost);
    releaseContext();
    throw error;
  }
  function validate(definition: FlowGpuDefinition): Config {
    if (!definition) {
      throw Error('Flow definition is required');
    }
    validateVectorVelocity(definition.velocity);
    if (
      !Number.isInteger(definition.samples) ||
      definition.samples < 2 ||
      definition.samples > capabilities.maxGrid
    ) {
      throw Error(`Flow samples must be 2–${capabilities.maxGrid}`);
    }
    if (
      !Number.isInteger(definition.tracerCount) ||
      definition.tracerCount < 1 ||
      definition.tracerCount > capabilities.maxTracers
    ) {
      throw Error(`Flow tracer count must be 1–${capabilities.maxTracers}`);
    }
    if (!Number.isInteger(definition.seed) || definition.seed < 0 || definition.seed > 0xffffffff) {
      throw Error('Tracer seed must be an unsigned 32-bit integer');
    }
    if (!Number.isFinite(definition.lifetime) || definition.lifetime < 1 || definition.lifetime > 30) {
      throw Error('Flow lifetime must be 1–30 seconds');
    }
    if (!['respawn', 'wrap', 'stop'].includes(definition.boundary)) {
      throw Error('Unknown flow tracer boundary');
    }
    const substeps = definition.substeps ?? 8;
    if (!Number.isInteger(substeps) || substeps < 1 || substeps > 16) {
      throw Error('Flow RK4 substeps must be 1–16 per fixed tick');
    }
    return { ...definition, velocity: { ...definition.velocity }, substeps };
  }
  const status = (): FlowGpuCommit => ({
    generation,
    velocityGeneration,
    tick,
    time: tick / 60,
    stats: { ...counters },
  });
  function computeField(definition: VectorVelocityDefinition, samples: number): Target {
    const output = target(samples);
    try {
      uniforms(fieldProgram, definition);
      gl.uniform1i(gl.getUniformLocation(fieldProgram, 'grid'), samples);
      draw(fieldProgram, output);
      return output;
    } catch (error) {
      drop(output);
      throw error;
    }
  }
  return {
    get capabilities() {
      return { ...capabilities };
    },
    get stats() {
      return { ...counters };
    },
    status() {
      alive();
      return status();
    },
    reset(definition) {
      alive();
      const next = validate(definition);
      return guarded(() => {
        const nextField = computeField(next.velocity, next.samples);
        let nextState: Target | undefined;
        try {
          nextState = target(Math.ceil(Math.sqrt(next.tracerCount)));
          uniforms(stateProgram, next.velocity);
          gl.uniform1i(gl.getUniformLocation(stateProgram, 'action'), 0);
          gl.uniform1i(gl.getUniformLocation(stateProgram, 'count'), next.tracerCount);
          gl.uniform1i(gl.getUniformLocation(stateProgram, 'side'), nextState.size);
          gl.uniform1ui(gl.getUniformLocation(stateProgram, 'spawnSeed'), next.seed);
          gl.uniform1ui(gl.getUniformLocation(stateProgram, 'serial'), 0);
          gl.uniform1f(gl.getUniformLocation(stateProgram, 'lifetime'), next.lifetime);
          // A complete non-output texture is required even when the reset shader branch does not sample it.
          bind(stateProgram, 'previousState', nextField.texture);
          draw(stateProgram, nextState);
          if (field) {
            drop(field);
          }
          if (state) {
            drop(state);
          }
          scratch.forEach(drop);
          scratch = [];
          field = nextField;
          state = nextState;
          config = next;
          tick = 0;
          generation++;
          velocityGeneration++;
          counters.velocityComputeCount++;
          return status();
        } catch (error) {
          drop(nextField);
          if (nextState) {
            drop(nextState);
          }
          throw error;
        }
      });
    },
    setVelocity(definition) {
      const current = ready();
      validateVectorVelocity(definition);
      return guarded(() => {
        const next = computeField(definition, current.samples);
        drop(field!);
        field = next;
        config = { ...current, velocity: { ...definition } };
        generation++;
        velocityGeneration++;
        counters.velocityComputeCount++;
        return status();
      });
    },
    advance(ticks = 1) {
      const current = ready();
      if (!Number.isInteger(ticks) || ticks < 1 || ticks > 6) {
        throw Error('Flow advance requires 1–6 fixed ticks');
      }
      return guarded(() => {
        while (scratch.length < 2) {
          scratch.push(target(state!.size));
        }
        let input = state!;
        uniforms(stateProgram, current.velocity);
        gl.uniform1i(gl.getUniformLocation(stateProgram, 'action'), 1);
        gl.uniform1i(gl.getUniformLocation(stateProgram, 'count'), current.tracerCount);
        gl.uniform1i(gl.getUniformLocation(stateProgram, 'side'), input.size);
        gl.uniform1i(
          gl.getUniformLocation(stateProgram, 'boundary'),
          ['respawn', 'wrap', 'stop'].indexOf(current.boundary),
        );
        gl.uniform1ui(gl.getUniformLocation(stateProgram, 'spawnSeed'), current.seed);
        gl.uniform1f(gl.getUniformLocation(stateProgram, 'lifetime'), current.lifetime);
        gl.uniform1f(gl.getUniformLocation(stateProgram, 'dt'), 1 / (60 * current.substeps));
        for (let step = 0; step < ticks * current.substeps; step++) {
          const output = scratch[step % 2];
          bind(stateProgram, 'previousState', input.texture);
          gl.uniform1ui(gl.getUniformLocation(stateProgram, 'serial'), tick * current.substeps + step + 1);
          gl.uniform1i(
            gl.getUniformLocation(stateProgram, 'firstSubstep'),
            step % current.substeps === 0 ? 1 : 0,
          );
          draw(stateProgram, output);
          counters.integrationPasses++;
          input = output;
        }
        const previous = state!;
        state = input;
        scratch = [previous, ...scratch.filter((output) => output !== input)];
        tick += ticks;
        generation++;
        return status();
      });
    },
    gatherVelocity(points) {
      const current = ready();
      if (
        !Array.isArray(points) ||
        points.length > 256 ||
        !Array.from(points).every(
          (p) =>
            Array.isArray(p) &&
            p.length === 2 &&
            Array.from(p).every((v) => Number.isInteger(v) && v >= 0 && v < current.samples),
        )
      ) {
        throw Error('Velocity gather requires at most 256 integer lattice points');
      }
      return guarded(() => {
        const result = new Float32Array(points.length * 2);
        points.forEach(([x, y], index) => result.set(read(field!, x, y).subarray(0, 2), index * 2));
        return result;
      });
    },
    gatherTracers(indices) {
      const current = ready();
      if (
        !Array.isArray(indices) ||
        indices.length > 256 ||
        !Array.from(indices).every((v) => Number.isInteger(v) && v >= 0 && v < current.tracerCount)
      ) {
        throw Error('Tracer gather requires at most 256 in-range integer indices');
      }
      return guarded(() => {
        const result = new Float32Array(indices.length * 4);
        indices.forEach((index, offset) =>
          result.set(read(state!, index % state!.size, Math.floor(index / state!.size)), offset * 4),
        );
        return result;
      });
    },
    render(view) {
      const current = ready();
      const columns = view.arrowColumns ?? 18,
        rows = view.arrowRows ?? 12,
        length = view.arrowLength ?? 24,
        radius = view.tracerRadius ?? 2;
      const background = view.background ?? [0.043, 0.09, 0.125, 1],
        arrowColor = view.arrowColor ?? [0.27, 0.64, 0.65, 1],
        tracerColor = view.tracerColor ?? [0.66, 1, 0.84, 1];
      const colorValid = (color: readonly number[]) =>
        Array.isArray(color) &&
        color.length === 4 &&
        Array.from(color).every((v) => Number.isFinite(v) && v >= 0 && v <= 1);
      if (
        !Number.isInteger(view.width) ||
        !Number.isInteger(view.height) ||
        view.width < 1 ||
        view.height < 1 ||
        view.width !== gl.drawingBufferWidth ||
        view.height !== gl.drawingBufferHeight ||
        !Number.isInteger(columns) ||
        !Number.isInteger(rows) ||
        columns < 1 ||
        rows < 1 ||
        columns > 64 ||
        rows > 64 ||
        !Number.isFinite(length) ||
        length < 0 ||
        length > 256 ||
        !Number.isFinite(radius) ||
        radius < 0.5 ||
        radius > 32 ||
        ![background, arrowColor, tracerColor].every(colorValid)
      ) {
        throw Error('Invalid flow render size, glyph or color settings');
      }
      guarded(() => {
        // The caller owns surface dimensions; resizing never resets tracer state.
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        const defaultDrawBuffer = gl.getParameter(gl.DRAW_BUFFER0) as number;
        try {
          gl.drawBuffers([gl.BACK]);
          gl.viewport(0, 0, view.width, view.height);
          gl.clearColor(...background);
          gl.clear(gl.COLOR_BUFFER_BIT);
          if (view.arrows !== false) {
            gl.useProgram(arrowProgram);
            bind(arrowProgram, 'velocity', field!.texture);
            gl.uniform1i(gl.getUniformLocation(arrowProgram, 'grid'), current.samples);
            gl.uniform2i(gl.getUniformLocation(arrowProgram, 'arrows'), columns, rows);
            gl.uniform2f(gl.getUniformLocation(arrowProgram, 'raster'), view.width, view.height);
            gl.uniform1f(gl.getUniformLocation(arrowProgram, 'glyphLength'), length);
            gl.uniform4fv(gl.getUniformLocation(arrowProgram, 'color'), arrowColor);
            gl.drawArraysInstanced(gl.LINES, 0, 6, columns * rows);
            check('Flow arrow render');
          }
          if (view.tracers !== false) {
            gl.useProgram(tracerProgram);
            bind(tracerProgram, 'state', state!.texture);
            gl.uniform1i(gl.getUniformLocation(tracerProgram, 'side'), state!.size);
            gl.uniform2f(gl.getUniformLocation(tracerProgram, 'raster'), view.width, view.height);
            gl.uniform1f(gl.getUniformLocation(tracerProgram, 'radius'), radius);
            gl.uniform4fv(gl.getUniformLocation(tracerProgram, 'color'), tracerColor);
            gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, current.tracerCount);
            check('Flow tracer render');
          }
          counters.renderCount++;
        } finally {
          gl.drawBuffers([defaultDrawBuffer]);
        }
      });
    },
    dispose() {
      if (!disposed) {
        eventSurface.removeEventListener('webglcontextlost', onContextLost);
        cleanup();
        field = undefined;
        state = undefined;
        config = undefined;
        scratch = [];
        disposed = true;
        releaseContext();
      }
    },
  };
}
