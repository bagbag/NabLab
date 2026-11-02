/** Execution-worker lowering, not an authored document or a CPU field API. */
import type { CombineMethod } from '../field';
export type ScalarGpuMethod = CombineMethod;
/** Every enabled instruction contributes gain*(raw+offset); its result must be finite and |value|<=1e6. */
type Modifier = { readonly id:string; readonly gain:number; readonly offset:number };
export type ScalarGpuInstruction = Modifier & (
  // [a,b,tx,c,d,ty]: local=(a*x+b*y+tx,c*x+d*y+ty). Raw Gaussian exp(-dot(local,local)).
  | {readonly kind:'gaussian'; readonly inverse:readonly [number,number,number,number,number,number]}
  | {readonly kind:'input'; readonly input:number}
  | {readonly kind:'constant'; readonly value:number}
  | {readonly kind:'reduce'; readonly method:ScalarGpuMethod; readonly operands:readonly number[]});
export type ScalarGpuPlan = {readonly instructions:readonly ScalarGpuInstruction[]; readonly result:number};
export type ScalarGpuColor = readonly [number,number,number,number];
export type ScalarGpuView = {width:number; height:number; palette:Uint8Array; threshold:number; colorMin:number; colorMax:number; heatmap?:boolean; fill?:boolean; contour?:boolean; ambiguity?:'center'|'high'|'low'; contourWidth?:number; background?:ScalarGpuColor; contourColor?:ScalarGpuColor};
export type ScalarGpuCellInspection = {code:number; center:number; connectHigh:boolean};
export type ScalarGpuSummary = {generation:number; n:number; min:number; max:number; histogram:Uint32Array; sampleCount:number; histogramBasis:'uniform-lattice-subsample'};
export type ScalarGpuStats = {compileCount:number; computeCount:number; renderCount:number; uploadedBytes:number; readbackValues:number; liveTextures:number; liveFramebuffers:number; livePrograms:number; nativeCpuSamples:0};
export type ScalarGpuCapabilities = {webgl2:true; r32f:true; maxGrid:number; maxInstructions:number; maxInputs:number};
export interface ScalarGpu {
  compute(plan:ScalarGpuPlan,n:number,inputs:readonly Float32Array[]):ScalarGpuSummary;
  render(view:ScalarGpuView):void;
  gather(points:readonly (readonly [number,number])[]):Float32Array;
  inspectCell(cell:readonly [number,number],threshold:number,ambiguity?:'center'|'high'|'low'):ScalarGpuCellInspection;
  summary():ScalarGpuSummary;
  dispose():void;
  readonly stats:Readonly<ScalarGpuStats>;
  readonly capabilities:Readonly<ScalarGpuCapabilities>;
}
const vertex = `#version 300 es
void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(p*2.-1.,0,1);}`;
const header = `#version 300 es
precision highp float;precision highp int;
`;
const methods:readonly string[]=['sum','subtract','mean','max','min','product','rss'];
const reduction = header+`uniform sampler2D sourceTex;out vec4 color;
void main(){ivec2 base=ivec2(gl_FragCoord.xy)*2,sz=textureSize(sourceTex,0);vec4 r=vec4(1e30,-1e30,0,0);for(int y=0;y<2;y++)for(int x=0;x<2;x++){ivec2 p=base+ivec2(x,y);if(all(lessThan(p,sz))){vec4 v=texelFetch(sourceTex,p,0);r.x=min(r.x,v.x);r.y=max(r.y,v.y);r.z=max(r.z,v.z);}}color=r;}`;
const sampleFragment = header+`uniform sampler2D sourceTex;uniform int grid;uniform int side;out vec4 color;
void main(){ivec2 p=ivec2(round((gl_FragCoord.xy-.5)/float(max(1,side-1))*float(grid-1)));color=vec4(texelFetch(sourceTex,p,0).r,0,0,1);}`;
const gatherFragment = header+`uniform sampler2D sourceTex;uniform ivec4 points[128];uniform int count;out vec4 color;
void main(){int index=int(gl_FragCoord.y-.5)*16+int(gl_FragCoord.x-.5);if(index>=count){color=vec4(0);return;}ivec4 pair=points[index/2];ivec2 point=(index%2)==0?pair.xy:pair.zw;color=vec4(texelFetch(sourceTex,point,0).r,0,0,1);}`;
const displayFragment = header + `
uniform sampler2D fieldTex;
uniform sampler2D paletteTex;
uniform int grid;
uniform vec2 raster;
uniform vec3 range;
uniform ivec2 modes;
uniform vec4 background;
out vec4 color;
void main() {
  vec2 world = vec2(gl_FragCoord.x / raster.x, 1. - gl_FragCoord.y / raster.y);
  vec2 g = world * float(grid - 1);
  ivec2 cell = min(ivec2(floor(g)), ivec2(grid - 2));
  vec2 f = g - vec2(cell);
  float a = texelFetch(fieldTex, cell, 0).r;
  float b = texelFetch(fieldTex, cell + ivec2(1, 0), 0).r;
  float c = texelFetch(fieldTex, cell + ivec2(1, 1), 0).r;
  float d = texelFetch(fieldTex, cell + ivec2(0, 1), 0).r;
  float value = mix(mix(a, b, f.x), mix(d, c, f.x), f.y);
  float u = clamp((value - range.y) / (range.z - range.y), 0., 1.);
  color = modes.x == 1 ? texelFetch(paletteTex, ivec2(int(round(u * 255.)), 0), 0) : background;
  if (modes.y == 1 && value >= range.x) color = mix(color, vec4(.15, .35, .8, 1), .45);
}
`;
const contourVertex = header + `
uniform sampler2D fieldTex;
uniform int grid;
uniform vec2 raster;
uniform float threshold;
uniform int ambiguity;
uniform float lineWidth;
uniform int queryMode;
uniform ivec2 queryCell;
flat out vec3 cellDecision;
flat out vec2 segmentStart;
flat out vec2 segmentEnd;
void main() {
  int cellIndex = gl_InstanceID / 2;
  int segmentIndex = gl_InstanceID % 2;
  ivec2 cell = queryMode == 1 ? queryCell : ivec2(cellIndex % (grid - 1), cellIndex / (grid - 1));
  float v[4];
  v[0] = texelFetch(fieldTex, cell, 0).r;
  v[1] = texelFetch(fieldTex, cell + ivec2(1, 0), 0).r;
  v[2] = texelFetch(fieldTex, cell + ivec2(1, 1), 0).r;
  v[3] = texelFetch(fieldTex, cell + ivec2(0, 1), 0).r;
  int code = 0;
  for (int i = 0; i < 4; i++) if (v[i] >= threshold) code |= 1 << i;
  float centerValue = (v[0] + v[1] + v[2] + v[3]) * .25;
  bool connectHigh = ambiguity == 1 || (ambiguity == 0 && centerValue >= threshold);
  cellDecision = vec3(float(code), centerValue, connectHigh ? 1. : 0.);
  segmentStart = vec2(0);
  segmentEnd = vec2(0);
  if (queryMode == 1) {
    vec2 corner = vec2(gl_VertexID & 1, (gl_VertexID >> 1) & 1);
    gl_Position = vec4(corner * 2. - 1., 0, 1);
    return;
  }
  vec2 corners[4];
  corners[0] = vec2(0);
  corners[1] = vec2(1, 0);
  corners[2] = vec2(1);
  corners[3] = vec2(0, 1);
  vec2 edges[4];
  int ids[4];
  int count = 0;
  for (int i = 0; i < 4; i++) {
    int j = (i + 1) % 4;
    if (((code >> i) & 1) != ((code >> j) & 1)) {
      edges[i] = mix(corners[i], corners[j], (threshold - v[i]) / (v[j] - v[i]));
      ids[count++] = i;
    }
  }
  if (count == 0 || (count == 2 && segmentIndex == 1)) {
    gl_Position = vec4(2, 2, 0, 1);
    return;
  }
  int first;
  int second;
  if (count == 2) {
    first = ids[0];
    second = ids[1];
  } else {
    // Rendering and observation consume the same decision in this linked program.
    if (connectHigh == ((code & 1) != 0)) {
      first = segmentIndex * 2;
      second = first + 1;
    } else {
      first = segmentIndex;
      second = 3 - segmentIndex;
    }
  }
  // Center before scaling: preserve a shared midpoint exactly on odd rasters too.
  vec2 center = vec2(float(grid - 1) * .5);
  vec2 scale = raster / float(grid - 1);
  segmentStart = (vec2(cell) + edges[first] - center) * scale + raster * .5;
  segmentEnd = (vec2(cell) + edges[second] - center) * scale + raster * .5;
  // The visible bounding quad includes round caps, even for zero-length segments.
  // Pad one pixel so the triangle edge rule cannot exclude a closed stroke boundary.
  float padding = lineWidth * .5 + 1.;
  vec2 low = clamp(min(segmentStart, segmentEnd) - padding, vec2(0), raster);
  vec2 high = clamp(max(segmentStart, segmentEnd) + padding, vec2(0), raster);
  vec2 corner = vec2(gl_VertexID & 1, (gl_VertexID >> 1) & 1);
  vec2 pixel = mix(low, high, corner);
  gl_Position = vec4(pixel.x / raster.x * 2. - 1., 1. - pixel.y / raster.y * 2., 0, 1);
}
`;
const contourFragment = header + `
uniform vec2 raster;
uniform float lineWidth;
uniform vec4 contourColor;
uniform int queryMode;
flat in vec3 cellDecision;
flat in vec2 segmentStart;
flat in vec2 segmentEnd;
out vec4 color;
void main() {
  if (queryMode == 1) {
    color = vec4(cellDecision, 1.);
    return;
  }
  vec2 pixel = vec2(gl_FragCoord.x, raster.y - gl_FragCoord.y);
  vec2 delta = segmentEnd - segmentStart;
  float squaredLength = dot(delta, delta);
  float fraction = squaredLength == 0. ? 0. : clamp(dot(pixel - segmentStart, delta) / squaredLength, 0., 1.);
  float distance = length(pixel - segmentStart - delta * fraction);
  if (distance > lineWidth * .5) discard;
  color = contourColor;
}
`;

type Target={texture:WebGLTexture; fbo:WebGLFramebuffer; size:number};
export function createScalarGpu(canvas:OffscreenCanvas):ScalarGpu {
  const gl=canvas.getContext('webgl2',{antialias:false,alpha:false,preserveDrawingBuffer:true});
  if(!gl)throw Error('GPU unsupported: WebGL2 is required; enable hardware acceleration or use a supported browser.');
  if(!gl.getExtension('EXT_color_buffer_float'))throw Error('GPU unsupported: EXT_color_buffer_float is required; update your browser/GPU driver.');
  const counters:ScalarGpuStats={compileCount:0,computeCount:0,renderCount:0,uploadedBytes:0,readbackValues:0,liveTextures:0,liveFramebuffers:0,livePrograms:0,nativeCpuSamples:0};
  const textures=new Set<WebGLTexture>(),fbos=new Set<WebGLFramebuffer>(),programs=new Set<WebGLProgram>();
  const capabilities:ScalarGpuCapabilities={webgl2:true,r32f:true,maxGrid:Math.min(1024,gl.getParameter(gl.MAX_TEXTURE_SIZE)),maxInstructions:Math.min(64,Math.floor((gl.getParameter(gl.MAX_FRAGMENT_UNIFORM_VECTORS)-16)/3)),maxInputs:Math.min(8,gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS))};
  let disposed=false,committed:Target|undefined,computeProgram:WebGLProgram|undefined,key='',last:ScalarGpuSummary|undefined;
  let queryTarget:Target|undefined,gatherProgram:WebGLProgram|undefined;
  function alive() {
    if (disposed) throw Error('GPU device disposed');
    if (gl!.isContextLost()) throw Error('GPU context lost: pause execution and reset the recipe; evolved state is not recovered.');
  }
  function check(label:string) {
    const error = gl!.getError();
    if (error !== gl!.NO_ERROR) throw Error(`${label}: WebGL error ${error}`);
  }
  function dropTexture(t:WebGLTexture) {
    if (textures.delete(t)) {
      gl!.deleteTexture(t);
      counters.liveTextures--;
    }
  }
  function dropTarget(t:Target) {
    dropTexture(t.texture);
    if (fbos.delete(t.fbo)) {
      gl!.deleteFramebuffer(t.fbo);
      counters.liveFramebuffers--;
    }
  }
  function dropProgram(p:WebGLProgram) {
    if (programs.delete(p)) {
      gl!.deleteProgram(p);
      counters.livePrograms--;
    }
  }
  function texture(size:number, rgba:boolean, data:Float32Array|null=null):WebGLTexture {
    const t = gl!.createTexture();
    if (!t) throw Error('GPU texture allocation failed');
    textures.add(t);
    counters.liveTextures++;
    try {
      gl!.activeTexture(gl!.TEXTURE0);
      gl!.bindTexture(gl!.TEXTURE_2D,t);
      gl!.texParameteri(gl!.TEXTURE_2D,gl!.TEXTURE_MIN_FILTER,gl!.NEAREST);
      gl!.texParameteri(gl!.TEXTURE_2D,gl!.TEXTURE_MAG_FILTER,gl!.NEAREST);
      gl!.texParameteri(gl!.TEXTURE_2D,gl!.TEXTURE_WRAP_S,gl!.CLAMP_TO_EDGE);
      gl!.texParameteri(gl!.TEXTURE_2D,gl!.TEXTURE_WRAP_T,gl!.CLAMP_TO_EDGE);
      gl!.texImage2D(gl!.TEXTURE_2D,0,rgba?gl!.RGBA32F:gl!.R32F,size,size,0,rgba?gl!.RGBA:gl!.RED,gl!.FLOAT,data);
      check('Texture allocation');
      return t;
    } catch (e) {
      dropTexture(t);
      throw e;
    }
  }
  function target(size:number, rgba:boolean):Target {
    const t = texture(size,rgba);
    const fbo = gl!.createFramebuffer();
    if (!fbo) {
      dropTexture(t);
      throw Error('GPU framebuffer allocation failed');
    }
    fbos.add(fbo);
    counters.liveFramebuffers++;
    try {
      gl!.bindFramebuffer(gl!.FRAMEBUFFER,fbo);
      gl!.framebufferTexture2D(gl!.FRAMEBUFFER,gl!.COLOR_ATTACHMENT0,gl!.TEXTURE_2D,t,0);
      if (gl!.checkFramebufferStatus(gl!.FRAMEBUFFER) !== gl!.FRAMEBUFFER_COMPLETE) {
        throw Error('GPU unsupported: actual float framebuffer probe failed; update GPU driver/browser.');
      }
      return {texture:t,fbo,size};
    } catch (e) {
      dropTarget({texture:t,fbo,size});
      throw e;
    }
  }
  function program(source:string, vertexSource=vertex):WebGLProgram {
    const p = gl!.createProgram();
    if (!p) throw Error('GPU program allocation failed');
    const shaders:WebGLShader[] = [];
    try {
      for (const [kind,code] of [[gl!.VERTEX_SHADER,vertexSource],[gl!.FRAGMENT_SHADER,source]] as const) {
        const shader = gl!.createShader(kind);
        if (!shader) throw Error('GPU shader allocation failed');
        shaders.push(shader);
        gl!.shaderSource(shader,code);
        gl!.compileShader(shader);
        if (!gl!.getShaderParameter(shader,gl!.COMPILE_STATUS)) throw Error(`GPU shader: ${gl!.getShaderInfoLog(shader)}`);
        gl!.attachShader(p,shader);
      }
      gl!.linkProgram(p);
      if (!gl!.getProgramParameter(p,gl!.LINK_STATUS)) throw Error(`GPU link: ${gl!.getProgramInfoLog(p)}`);
      programs.add(p);
      counters.livePrograms++;
      return p;
    } finally {
      for (const shader of shaders) {
        if (gl!.getAttachedShaders(p)?.includes(shader)) gl!.detachShader(p,shader);
        gl!.deleteShader(shader);
      }
      if (!programs.has(p)) gl!.deleteProgram(p);
    }
  }
  function bind(p:WebGLProgram, name:string, t:WebGLTexture, unit=0) {
    gl!.activeTexture(gl!.TEXTURE0+unit);
    gl!.bindTexture(gl!.TEXTURE_2D,t);
    gl!.uniform1i(gl!.getUniformLocation(p,name),unit);
  }
  function draw(p:WebGLProgram, t:Target, width=t.size, height=t.size) {
    gl!.useProgram(p);
    gl!.bindFramebuffer(gl!.FRAMEBUFFER,t.fbo);
    gl!.viewport(0,0,width,height);
    gl!.drawArrays(gl!.TRIANGLES,0,3);
    check('GPU draw');
  }
  function read(t:Target, x=0, y=0, width=1, height=1) {
    const data = new Float32Array(width*height*4);
    gl!.bindFramebuffer(gl!.FRAMEBUFFER,t.fbo);
    gl!.readBuffer(gl!.COLOR_ATTACHMENT0);
    gl!.readPixels(x,y,width,height,gl!.RGBA,gl!.FLOAT,data);
    check('RGBA/FLOAT readback');
    counters.readbackValues += width*height;
    return data;
  }
  function cleanup() {
    gl!.useProgram(null);
    for (const t of [...textures]) dropTexture(t);
    for (const f of fbos) {
      gl!.deleteFramebuffer(f);
      counters.liveFramebuffers--;
    }
    fbos.clear();
    for (const p of [...programs]) dropProgram(p);
  }
  let reduceProgram:WebGLProgram, sampleProgram:WebGLProgram;
  let displayProgram:WebGLProgram, contourProgram:WebGLProgram, palette:WebGLTexture;
  try {
    const probe = target(1,false);
    try {
      gl.clearColor(.25,0,0,1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      if (read(probe)[0] !== .25) throw Error('GPU unsupported: R32F read/write probe failed.');
    } finally {
      dropTarget(probe);
    }
    reduceProgram = program(reduction);
    sampleProgram = program(sampleFragment);
    displayProgram = program(displayFragment);
    contourProgram = program(contourFragment,contourVertex);
    palette = texture(1,true);
  } catch (e) {
    cleanup();
    throw e;
  }
  function validate(plan:ScalarGpuPlan, n:number, inputs:readonly Float32Array[]) {
    if (!Number.isInteger(n) || n < 2 || n > capabilities.maxGrid) throw Error(`Grid must be 2–${capabilities.maxGrid}`);
    if (!plan || !Array.isArray(plan.instructions) || !plan.instructions.length || plan.instructions.length > capabilities.maxInstructions) {
      throw Error(`Plan requires 1–${capabilities.maxInstructions} instructions`);
    }
    const ids = new Set<string>();
    let edges = 0;
    const finite = (v:unknown) => typeof v === 'number' && Number.isFinite(v) && Number.isFinite(Math.fround(v));
    Array.from(plan.instructions).forEach((v,i) => {
      if (!v || typeof v.id !== 'string' || !v.id || ids.has(v.id)) throw Error('Plan ids must be unique nonempty strings');
      ids.add(v.id);
      if (!finite(v.gain) || !finite(v.offset)) throw Error('Modifier parameters must be finite Float32');
      switch (v.kind) {
        case 'gaussian':
          if (!Array.isArray(v.inverse) || v.inverse.length !== 6 || !Array.from(v.inverse).every(finite)) {
            throw Error('Gaussian inverse must contain six finite Float32 parameters');
          }
          break;
        case 'constant':
          if (!finite(v.value)) throw Error('Constant must be finite Float32');
          break;
        case 'input':
          if (!Number.isInteger(v.input) || v.input < 0 || v.input >= capabilities.maxInputs
              || !inputs[v.input] || !(inputs[v.input] instanceof Float32Array) || inputs[v.input].length !== n*n) {
            throw Error('Input binding requires an n*n Float32Array within the device input cap');
          }
          break;
        case 'reduce':
          if (!methods.includes(v.method) || !Array.isArray(v.operands)
              || !Array.from(v.operands).every(j => typeof j === 'number' && Number.isInteger(j) && j >= 0 && j < i)
              || (edges += v.operands.length) > 1024) {
            throw Error('Reduction requires known method, ordered earlier references, and at most 1024 total operands');
          }
          break;
        default: throw Error('Unknown GPU instruction');
      }
    });
    if (!Number.isInteger(plan.result) || plan.result < 0 || plan.result >= plan.instructions.length) throw Error('Invalid result reference');
    const bindings = [...new Set(plan.instructions.flatMap(v => v.kind === 'input' ? [v.input] : []))];
    for (const i of bindings) {
      for (const value of inputs[i]) if (!Number.isFinite(value)) throw Error('Raw input must contain finite Float32 samples');
    }
    return bindings;
  }
  function shader(plan:ScalarGpuPlan, bindings:number[]) {
    const lines:string[] = [];
    plan.instructions.forEach((instruction, i) => {
      const a = `p[${i*3}]`, b = `p[${i*3+1}]`, c = `p[${i*3+2}]`;
      let raw = '0.';
      switch (instruction.kind) {
        case 'gaussian':
          lines.push(`vec2 q${i}=vec2(dot(${b}.xyz,vec3(world,1)),dot(vec3(${b}.w,${c}.xy),vec3(world,1)));`);
          raw = `exp(-dot(q${i},q${i}))`;
          break;
        case 'constant':
          raw = `${a}.z`;
          break;
        case 'input':
          raw = `texelFetch(input${instruction.input},ivec2(gl_FragCoord.xy),0).r`;
          break;
        case 'reduce': {
          const names = instruction.operands.map(j => `v${j}`);
          if (!names.length) break;
          const method = instruction.method;
          raw = `r${i}`;
          const initial = method === 'product' ? '1.' : method === 'min' || method === 'max' ? names[0] : '0.';
          lines.push(`float ${raw}=${initial};`);
          if (method === 'subtract') {
            lines.push(`float rest${i}=0.;`);
            for (const name of names.slice(1)) lines.push(`rest${i}+=${name};`);
            lines.push(`${raw}=${names[0]}-rest${i};`);
          } else {
            for (const name of names) {
              switch (method) {
                case 'sum': lines.push(`${raw}+=${name};`); break;
                case 'mean': lines.push(`${raw}+=${name}/${names.length}.;`); break;
                case 'product': lines.push(`${raw}*=${name};`); break;
                case 'rss': lines.push(`${raw}=length(vec2(${raw},${name}));`); break;
                case 'min': case 'max': lines.push(`${raw}=${method}(${raw},${name});`); break;
              }
            }
          }
          break;
        }
      }
      lines.push(`float v${i}=${a}.x*((${raw})+${a}.y);`);
      lines.push(`invalid=invalid||isnan(v${i})||isinf(v${i})||abs(v${i})>1e6;`);
    });
    return header + `
uniform vec4 p[${plan.instructions.length*3}];
uniform int grid;
${bindings.map(i => `uniform sampler2D input${i};`).join('\n')}
layout(location=0) out float field;
layout(location=1) out vec4 status;
void main() {
  vec2 world=(gl_FragCoord.xy-.5)/float(grid-1);
  bool invalid=false;
  ${lines.join('\n  ')}
  field=v${plan.result};
  status=vec4(invalid?0.:field,invalid?0.:field,invalid?1.:0.,0);
}`;
  }
  function copySummary(){if(!last)throw Error('No committed GPU field');return {...last,histogram:last.histogram.slice()};}
  return {
    get stats(){return {...counters};},get capabilities(){return {...capabilities};},
    compute(plan,n,inputs) {
      alive();
      const bindings = validate(plan,n,inputs);
      const nextKey = JSON.stringify([
        plan.result,
        plan.instructions.map(v => [v.id, v.kind, v.kind === 'input' ? v.input : v.kind === 'reduce' ? [v.method,v.operands] : null]),
      ]);
      let candidateProgram = computeProgram;
      let staged:Target|undefined;
      const temporary:Target[] = [];
      const uploaded:WebGLTexture[] = [];
      try {
        if (nextKey !== key) {
          candidateProgram = program(shader(plan,bindings));
          counters.compileCount++;
        }
        staged = target(n,false);
        const status = target(n,true);
        temporary.push(status);
        gl.bindFramebuffer(gl.FRAMEBUFFER,staged.fbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT1,gl.TEXTURE_2D,status.texture,0);
        gl.drawBuffers([gl.COLOR_ATTACHMENT0,gl.COLOR_ATTACHMENT1]);
        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
          throw Error('GPU staged MRT framebuffer incomplete');
        }
        gl.useProgram(candidateProgram!);
        const parameters = new Float32Array(plan.instructions.length*12);
        plan.instructions.forEach((v,i) => {
          parameters[i*12] = v.gain;
          parameters[i*12+1] = v.offset;
          if (v.kind === 'constant') parameters[i*12+2] = v.value;
          if (v.kind === 'gaussian') parameters.set(v.inverse,i*12+4);
        });
        gl.uniform4fv(gl.getUniformLocation(candidateProgram!,'p[0]'),parameters);
        gl.uniform1i(gl.getUniformLocation(candidateProgram!,'grid'),n);
        for (const i of bindings) {
          uploaded.push(texture(n,false,inputs[i]));
          counters.uploadedBytes += inputs[i].byteLength;
        }
        gl.useProgram(candidateProgram!);
        bindings.forEach((i,unit) => bind(candidateProgram!,`input${i}`,uploaded[unit],unit));
        draw(candidateProgram!,staged);

        gl.bindFramebuffer(gl.FRAMEBUFFER,staged.fbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT1,gl.TEXTURE_2D,null,0);
        gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
        let reduced = status;
        while (reduced.size > 1) {
          const next = target(Math.ceil(reduced.size/2),true);
          temporary.push(next);
          gl.useProgram(reduceProgram);
          bind(reduceProgram,'sourceTex',reduced.texture);
          draw(reduceProgram,next);
          reduced = next;
        }
        const extrema = read(reduced);
        if (extrema[2] !== 0) {
          throw Error('GPU candidate rejected: invalid intermediate contribution (finite limit 1e6)');
        }

        const side = Math.min(n,64), samples = target(side,true);
        temporary.push(samples);
        gl.useProgram(sampleProgram);
        bind(sampleProgram,'sourceTex',staged.texture);
        gl.uniform1i(gl.getUniformLocation(sampleProgram,'grid'),n);
        gl.uniform1i(gl.getUniformLocation(sampleProgram,'side'),side);
        draw(sampleProgram,samples);
        const values = read(samples,0,0,side,side), histogram = new Uint32Array(64);
        for (let i=0;i<side*side;i++) {
          const span = extrema[1]-extrema[0];
          const bin = span === 0 ? 0 : Math.max(0,Math.min(63,Math.floor((values[i*4]-extrema[0])/span*64)));
          histogram[bin]++;
        }

        // Publish only after both validation and the candidate summary succeeded.
        const previous = committed;
        committed = staged;
        staged = undefined;
        if (candidateProgram !== computeProgram) {
          if (computeProgram) dropProgram(computeProgram);
          computeProgram = candidateProgram;
        }
        key = nextKey;
        last = {
          generation:(last?.generation??0)+1,n,min:extrema[0],max:extrema[1],histogram,
          sampleCount:side*side,histogramBasis:'uniform-lattice-subsample',
        };
        counters.computeCount++;
        if (previous) dropTarget(previous);
        return copySummary();
      } finally {
        if (staged) dropTarget(staged);
        for (const t of temporary) dropTarget(t);
        for (const t of uploaded) dropTexture(t);
        if (candidateProgram && candidateProgram !== computeProgram) dropProgram(candidateProgram);
        gl.bindFramebuffer(gl.FRAMEBUFFER,null);
      }
    },
    summary(){alive();return copySummary();},
    gather(points){
      alive();
      if(!committed)throw Error('No committed GPU field');
      if(!Array.isArray(points)||points.length>256||!Array.from(points).every(p=>Array.isArray(p)&&p.length===2&&Array.from(p).every(v=>Number.isInteger(v)&&v>=0&&v<committed!.size)))throw Error('Gather requires at most 256 integer lattice points');
      if(points.length===0)return new Float32Array(0);
      let newTarget:Target|undefined,newProgram:WebGLProgram|undefined;
      try{
        if(!queryTarget)newTarget=target(16,true);
        if(!gatherProgram)newProgram=program(gatherFragment);
        queryTarget??=newTarget;
        gatherProgram??=newProgram;
        const coordinates=new Int32Array(512);
        points.forEach(([x,y],i)=>{coordinates[i*2]=x;coordinates[i*2+1]=y;});
        gl.useProgram(gatherProgram!);
        bind(gatherProgram!,'sourceTex',committed!.texture);
        gl.uniform4iv(gl.getUniformLocation(gatherProgram!,'points[0]'),coordinates);
        gl.uniform1i(gl.getUniformLocation(gatherProgram!,'count'),points.length);
        const rows=Math.ceil(points.length/16);
        draw(gatherProgram!,queryTarget!,16,rows);
        const packed=read(queryTarget!,0,0,16,rows),values=new Float32Array(points.length);
        for(let i=0;i<points.length;i++)values[i]=packed[i*4];
        return values;
      }catch(e){
        if(newTarget&&queryTarget!==newTarget)dropTarget(newTarget);
        if(newProgram&&gatherProgram!==newProgram)dropProgram(newProgram);
        throw e;
      }finally{gl.bindFramebuffer(gl.FRAMEBUFFER,null);}
    },
    inspectCell(cell,threshold,ambiguity='center') {
      alive();
      if (!committed) throw Error('No committed GPU field');
      if (!Array.isArray(cell) || cell.length !== 2
          || !Array.from(cell).every(v => Number.isInteger(v) && v >= 0 && v < committed!.size-1)
          || !Number.isFinite(threshold) || !Number.isFinite(Math.fround(threshold))
          || !['center','high','low'].includes(ambiguity)) {
        throw Error('Cell inspection requires an in-range integer cell, finite Float32 threshold and known ambiguity');
      }
      try {
        queryTarget ??= target(16,true);
        gl.useProgram(contourProgram);
        bind(contourProgram,'fieldTex',committed.texture);
        gl.uniform1i(gl.getUniformLocation(contourProgram,'grid'),committed.size);
        gl.uniform1f(gl.getUniformLocation(contourProgram,'threshold'),threshold);
        gl.uniform1i(gl.getUniformLocation(contourProgram,'ambiguity'),['center','high','low'].indexOf(ambiguity));
        gl.uniform2i(gl.getUniformLocation(contourProgram,'queryCell'),cell[0],cell[1]);
        gl.uniform1i(gl.getUniformLocation(contourProgram,'queryMode'),1);
        gl.bindFramebuffer(gl.FRAMEBUFFER,queryTarget.fbo);
        gl.viewport(0,0,1,1);
        gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
        check('GPU cell inspection');
        const values = read(queryTarget);
        return {code:values[0],center:values[1],connectHigh:values[2] === 1};
      } finally {
        gl.useProgram(contourProgram);
        gl.uniform1i(gl.getUniformLocation(contourProgram,'queryMode'),0);
        gl.bindFramebuffer(gl.FRAMEBUFFER,null);
      }
    },
    render(view) {
      alive();
      const background = view.background??[.04,.055,.08,1];
      const contourColor = view.contourColor??[.88,.93,1,1];
      const validColor = (c:readonly number[]) => Array.isArray(c) && c.length === 4 && Array.from(c).every(v => Number.isFinite(v) && v >= 0 && v <= 1);
      if (!committed) throw Error('No committed GPU field');
      if (!validColor(background) || !validColor(contourColor)
          || !Number.isInteger(view.width) || !Number.isInteger(view.height)
          || view.width < 1 || view.height < 1
          || view.width > gl.getParameter(gl.MAX_RENDERBUFFER_SIZE)
          || view.height > gl.getParameter(gl.MAX_RENDERBUFFER_SIZE)
          || !(view.palette instanceof Uint8Array) || view.palette.length !== 1024
          || ![view.threshold,view.colorMin,view.colorMax,view.contourWidth??1.5].every(v => Number.isFinite(v) && Number.isFinite(Math.fround(v)))
          || view.colorMax <= view.colorMin || (view.contourWidth??1.5) < 0
          || !['center','high','low'].includes(view.ambiguity??'center')) {
        throw Error('Invalid GPU view raster, palette, range or contour settings');
      }
      if (canvas.width !== view.width) canvas.width = view.width;
      if (canvas.height !== view.height) canvas.height = view.height;
      gl.bindFramebuffer(gl.FRAMEBUFFER,null);
      gl.viewport(0,0,view.width,view.height);
      gl.useProgram(displayProgram);
      bind(displayProgram,'fieldTex',committed.texture);
      bind(displayProgram,'paletteTex',palette,1);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,256,1,0,gl.RGBA,gl.UNSIGNED_BYTE,view.palette);
      gl.uniform1i(gl.getUniformLocation(displayProgram,'grid'),committed.size);
      gl.uniform2f(gl.getUniformLocation(displayProgram,'raster'),view.width,view.height);
      gl.uniform3f(gl.getUniformLocation(displayProgram,'range'),view.threshold,view.colorMin,view.colorMax);
      gl.uniform2i(gl.getUniformLocation(displayProgram,'modes'),view.heatmap===false?0:1,view.fill?1:0);
      gl.uniform4fv(gl.getUniformLocation(displayProgram,'background'),background);
      gl.drawArrays(gl.TRIANGLES,0,3);
      if (view.contour && (view.contourWidth??1.5) > 0) {
        gl.useProgram(contourProgram);
        gl.uniform1i(gl.getUniformLocation(contourProgram,'queryMode'),0);
        bind(contourProgram,'fieldTex',committed.texture);
        gl.uniform1i(gl.getUniformLocation(contourProgram,'grid'),committed.size);
        gl.uniform2f(gl.getUniformLocation(contourProgram,'raster'),view.width,view.height);
        gl.uniform1f(gl.getUniformLocation(contourProgram,'threshold'),view.threshold);
        gl.uniform1i(gl.getUniformLocation(contourProgram,'ambiguity'),['center','high','low'].indexOf(view.ambiguity??'center'));
        gl.uniform1f(gl.getUniformLocation(contourProgram,'lineWidth'),view.contourWidth??1.5);
        gl.uniform4fv(gl.getUniformLocation(contourProgram,'contourColor'),contourColor);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP,0,4,2*(committed.size-1)*(committed.size-1));
      }
      check('GPU render');
      counters.renderCount++;
    },
    dispose(){if(disposed)return;cleanup();queryTarget=undefined;committed=undefined;computeProgram=undefined;last=undefined;disposed=true;gl.bindFramebuffer(gl.FRAMEBUFFER,null);},
  };
}
