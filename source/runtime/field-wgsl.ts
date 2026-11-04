import {
  compositionTransformPoint,
  compositionTransformVector,
  inverseCompositionFrame,
  validateCompositionFrame,
  type CompositionFrame,
} from '../composition';
import arithmeticWgsl from '../fields/field-program.wgsl?raw';
import {
  nativeInfluenceIds,
  nativeInfluenceWaveTime,
  nativeWrappedClockInfluenceIds,
  type NativeInfluenceId,
} from '../fields/native-influence';
import { nativeInfluenceWgsl } from '../fields/native-influence-wgsl';
import { validateVectorVelocity, vectorVelocityKernels } from '../fields/vector-field';
import vectorWgsl from '../fields/vector-field.wgsl?raw';
import { complexComputeWgsl } from './complex-compute';
import { packComplexProducer } from './complex-plan';
import { FIELD_GPU_SAMPLE_ABI, fieldGpuKindCode, fieldProgramSampleWgsl } from './field-gpu-layout';
import {
  validateOrderedFieldProgram,
  type FieldScalarDiagnosticMembership,
  type FieldWavePhaseDiagnosticMembership,
  type FieldNumericDescriptor,
  type FieldProgramInstruction,
  type OrderedOperand,
  type PreparedFieldProgram,
} from './field-plan';

export const FIELD_WGSL_ABI = Object.freeze({
  ...FIELD_GPU_SAMPLE_ABI,
  paramsBinding: 0,
  residentInputsBinding: 1,
  outputsBinding: 2,
  numericStatusBinding: 3,
  workgroupSize: 64,
});

export type FieldWgslPreparation = Readonly<{
  code: string;
  topologyKey: string;
  params: Uint32Array<ArrayBuffer>;
  sampleCount: number;
  invocationCount: number;
  outputBufferByteLength: number;
  inputBufferByteLength: number;
  numericStatusByteLength: 4;
  /** Logical groups; the 2D rectangle may contain padding groups. */
  workgroupCount: number;
  /** x varies fastest; dispatch with z=1. Hosts may repack with their actual dimension limit. */
  dispatchWorkgroups: readonly [x: number, y: number];
  roots: PreparedFieldProgram['program']['roots'];
  requests: PreparedFieldProgram['program']['requests'];
  residentInputs: PreparedFieldProgram['residentInputs'];
}>;

/** Splits logical groups across two dimensions without imposing a field/root budget. */
export function fieldDispatchWorkgroups(
  invocationCount: number,
  maxWorkgroupsPerDimension = 65535,
): readonly [x: number, y: number] {
  if (!Number.isSafeInteger(invocationCount) || invocationCount < 0 || invocationCount > 0xffffffff) {
    throw Error('Field invocation count must fit uint32');
  }
  if (
    !Number.isSafeInteger(maxWorkgroupsPerDimension) ||
    maxWorkgroupsPerDimension < 1 ||
    maxWorkgroupsPerDimension > 0xffffffff
  ) {
    throw Error('Field dispatch dimension limit must be a positive uint32');
  }
  const groups = Math.ceil(invocationCount / FIELD_WGSL_ABI.workgroupSize);
  const y = Math.max(1, Math.ceil(groups / maxWorkgroupsPerDimension));
  if (y > maxWorkgroupsPerDimension) {
    throw Error('Field dispatch exceeds the supplied two-dimensional workgroup limit');
  }
  return Object.freeze([Math.ceil(groups / y), y] as const);
}

function parameterWords() {
  const words: number[] = [],
    scratch = new ArrayBuffer(4),
    f = new Float32Array(scratch),
    u = new Uint32Array(scratch);
  const uint = (value: number): number => {
    if (!Number.isSafeInteger(value) || value < 0 || value > 0xffffffff) {
      throw Error('Field integer parameter must fit uint32');
    }
    const index = words.length;
    words.push(value);
    return index;
  };
  const float = (value: number): number => {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw Error('Field parameter must be finite Float32');
    }
    f[0] = value;
    if (!Number.isFinite(f[0]) || (value !== 0 && f[0] === 0)) {
      throw Error('Field parameter is outside nonzero finite Float32 range');
    }
    return uint(u[0]);
  };
  return {
    get length() {
      return words.length;
    },
    uint,
    float,
    append: (bytes: ArrayBuffer): number => {
      const first = words.length;
      for (const word of new Uint32Array(bytes)) {
        uint(word);
      }
      return first;
    },
    finish: (): Uint32Array<ArrayBuffer> => Uint32Array.from(words),
  };
}
type Words = ReturnType<typeof parameterWords>;

function affine(words: Words, frame: CompositionFrame, inverse: boolean, centered = false): number {
  validateCompositionFrame(frame);
  const f = inverse ? inverseCompositionFrame(frame) : frame;
  const p = compositionTransformPoint(f, 0, 0),
    x = compositionTransformVector(f, 1, 0),
    y = compositionTransformVector(f, 0, 1);
  const base = words.length,
    offset = centered ? 0.5 : 0;
  for (const value of [x.x, y.x, p.x - offset, x.y, y.y, p.y - offset]) {
    words.float(value);
  }
  return base;
}

function packInstruction(
  words: Words,
  instruction: FieldProgramInstruction,
  descriptor: FieldNumericDescriptor,
): number {
  const base = words.length;
  if (descriptor.id !== instruction.id) {
    throw Error('Field numeric descriptor identity mismatch');
  }
  switch (instruction.kind) {
    case 'native-scalar': {
      if (descriptor.kind !== 'native-scalar' || !nativeInfluenceIds.includes(instruction.formula)) {
        throw Error('Unsupported native scalar payload');
      }
      if (descriptor.softness <= 0 || descriptor.time < 0) {
        throw Error('Native softness/time is invalid');
      }
      for (const value of [
        descriptor.gain,
        descriptor.offset,
        descriptor.softness,
        descriptor.time,
        descriptor.wrappedWaveTime ?? nativeInfluenceWaveTime(descriptor.time),
      ]) {
        words.float(value);
      }
      affine(words, descriptor.frame, true, true);
      break;
    }
    case 'resident-input':
      if (descriptor.kind !== instruction.inputKind) {
        throw Error('Resident input payload kind mismatch');
      }
      validateCompositionFrame(descriptor.frame);
      words.float(descriptor.gain);
      words.float(descriptor.offset);
      break;
    case 'vector': {
      if (descriptor.kind !== 'vector') {
        throw Error('Vector payload kind mismatch');
      }
      validateVectorVelocity({
        kind: 'velocity',
        kernel: instruction.kernel,
        strength: descriptor.strength,
        scale: descriptor.scale,
        seed: descriptor.seed,
      });
      words.uint(vectorVelocityKernels.indexOf(instruction.kernel));
      words.uint(descriptor.seed);
      words.float(descriptor.strength);
      words.float(descriptor.scale);
      affine(words, descriptor.frame, true);
      const forward = compositionTransformVector(descriptor.frame, 1, 0);
      words.float(forward.x);
      words.float(forward.y);
      break;
    }
    case 'complex': {
      let packed,
        atomicTime = 0,
        sceneTime = 0;
      if (instruction.family === 'orbital' && descriptor.kind === 'complex-orbital') {
        if (
          descriptor.producer.kind !== 'orbital' ||
          descriptor.producer.terms.length !== instruction.orbitalTermCount
        ) {
          throw Error('Orbital term payload does not match the plan');
        }
        packed = packComplexProducer(descriptor.producer, descriptor.frame);
        atomicTime = descriptor.modelTime;
      } else if (
        instruction.family === 'complex-wave' &&
        descriptor.kind === 'complex-wave' &&
        instruction.geometry
      ) {
        packed = packComplexProducer(
          {
            kind: 'complex-wave',
            geometry: instruction.geometry,
            coefficient: descriptor.coefficient,
            wavenumber: descriptor.wavenumber,
            angularFrequency: descriptor.angularFrequency,
          },
          descriptor.frame,
        );
        sceneTime = descriptor.sceneTime;
      } else {
        throw Error('Complex payload kind mismatch');
      }
      if (atomicTime < 0 || sceneTime < 0) {
        throw Error('Complex clocks must be nonnegative');
      }
      words.uint(base + 4);
      words.uint(packed.count);
      words.float(atomicTime);
      words.float(sceneTime);
      words.append(packed.records);
      break;
    }
    case 'scalar-reducer':
      if (descriptor.kind !== 'scalar-reducer') {
        throw Error('Scalar reducer payload kind mismatch');
      }
      words.float(descriptor.gain);
      words.float(descriptor.offset);
      break;
    case 'coherent-amplitude-reducer':
    case 'incoherent-density-reducer':
    case 'typed-zero':
      if (descriptor.kind !== instruction.kind) {
        throw Error('Field payload kind mismatch');
      }
      break;
  }
  return base;
}

function operandExpression(operand: OrderedOperand, phaseWord: number): string {
  const value = `v${operand.instruction}`,
    selection = operand.selection;
  if (selection.kind === 'scalar' && selection.output === 'amplitude') {
    if (selection.projection === 'density') {
      return `fp_density(${value})`;
    }
    if (selection.projection === 'phase') {
      return `fp_phase(${value})`;
    }
    return `fp_signed(${value},fp_f(${phaseWord}u))`;
  }
  if (selection.kind === 'scalar' && selection.output === 'velocity') {
    return `fp_magnitude(${value})`;
  }
  return value;
}

function reduction(
  instruction: Extract<FieldProgramInstruction, { operands: readonly OrderedOperand[] }>,
  index: number,
  phases: readonly number[],
  base: number,
): string[] {
  const operands = instruction.operands.map((operand, i) => operandExpression(operand, phases[i]));
  const lines = operands.map((value, i) => `let o${index}_${i}=${value};`),
    names = operands.map((_, i) => `o${index}_${i}`);
  const name = `v${index}`,
    legacy = instruction.output.units === 'legacy-value';
  if (instruction.kind !== 'scalar-reducer') {
    lines.push(`var ${name}=fp_pair(vec2<f32>(0.0));`);
    for (const operand of names) {
      lines.push(
        `${name}=fp_add(${name},${instruction.kind === 'incoherent-density-reducer' ? `fp_density(${operand})` : operand});`,
      );
    }
    return lines;
  }
  const method = instruction.method;
  if (method === 'subtract' && names.length) {
    lines.push(`var rest${index}=fp_scalar(0.0,false);`);
    for (const operand of names.slice(1)) {
      lines.push(`rest${index}=fp_add(rest${index},${operand});`);
    }
    lines.push(
      `var ${name}=fp_add(${names[0]},FpValue(-rest${index}.components,rest${index}.valid,rest${index}.rejected));`,
    );
  } else {
    const initial = !names.length
      ? 'fp_scalar(0.0,false)'
      : method === 'product'
        ? 'fp_scalar(1.0,false)'
        : method === 'min' || method === 'max'
          ? names[0]
          : 'fp_scalar(0.0,false)';
    lines.push(`var ${name}=${initial};`);
    for (const operand of names) {
      switch (method) {
        case 'sum':
          lines.push(`${name}=fp_add(${name},${operand});`);
          break;
        case 'mean':
          lines.push(`${name}=fp_add(${name},fp_modify(${operand},1.0/${names.length}.0,0.0,false));`);
          break;
        case 'product':
          lines.push(`${name}=fp_product(${name},${operand});`);
          break;
        case 'rss':
          lines.push(
            `${name}=fp_magnitude(FpValue(vec2<f32>(${name}.components.x,${operand}.components.x),${name}.valid&${operand}.valid,${name}.rejected|${operand}.rejected));`,
          );
          break;
        case 'min':
        case 'max':
          lines.push(
            `${name}=FpValue(vec2<f32>(${method}(${name}.components.x,${operand}.components.x),0.0),${name}.valid&${operand}.valid,${name}.rejected|${operand}.rejected);`,
          );
          break;
      }
    }
  }
  lines.push(`${name}=fp_modify(${name},fp_f(${base}u),fp_f(${base + 1}u),${legacy});`);
  return lines;
}

function emitInstructions(
  instructions: readonly FieldProgramInstruction[],
  needed: ReadonlySet<number>,
  bases: readonly number[],
  phases: readonly (readonly number[])[],
  inputBases: ReadonlyMap<string, number>,
  jobIndex: number,
  sampling: 'sample-index' | 'world',
): string[] {
  const lines: string[] = [];
  instructions.forEach((instruction, i) => {
    if (!needed.has(i)) {
      return;
    }
    const b = bases[i],
      name = `v${i}`,
      legacy = instruction.output.units === 'legacy-value';
    switch (instruction.kind) {
      case 'typed-zero':
        lines.push(`let ${name}=fp_pair(vec2<f32>(0.0));`);
        break;
      case 'native-scalar': {
        const clock = nativeWrappedClockInfluenceIds.some((id) => id === instruction.formula) ? b + 4 : b + 3;
        lines.push(
          `let p${i}=fp_affine(world,${b + 5}u);`,
          `var ${name}=p${i};`,
          `if(p${i}.valid!=0u) { ${name}=fp_modify(fp_scalar(ni_${instruction.formula}(p${i}.components,fp_f(${clock}u),fp_f(${b + 2}u)),false),fp_f(${b}u),fp_f(${b + 1}u),${legacy}); }`,
        );
        break;
      }
      case 'resident-input': {
        const input = inputBases.get(`${jobIndex}/${i}`);
        if (input === undefined) {
          throw Error('Required resident input binding is missing');
        }
        const raw =
          instruction.inputKind === 'painted' || sampling === 'world'
            ? `fp_painted(world,${input}u)`
            : `fp_read(fp_u(${input}u)+sampleIndex)`;
        lines.push(`let ${name}=fp_modify(${raw},fp_f(${b}u),fp_f(${b + 1}u),${legacy});`);
        break;
      }
      case 'vector':
        lines.push(
          `let p${i}=fp_affine(world,${b + 4}u);`,
          `var ${name}=p${i};`,
          `if(p${i}.valid!=0u) { ${name}=fp_complexProduct(fp_pair(vec2<f32>(fp_f(${b + 10}u),fp_f(${b + 11}u))),fp_pair(fv_velocity(p${i}.components,fp_u(${b}u),fp_f(${b + 2}u),fp_f(${b + 3}u),fp_u(${b + 1}u)))); }`,
        );
        break;
      case 'complex':
        lines.push(`let ${name}=fp_complex(world,${b}u);`);
        break;
      case 'scalar-reducer':
      case 'coherent-amplitude-reducer':
      case 'incoherent-density-reducer':
        lines.push(...reduction(instruction, i, phases[i], b));
        break;
    }
  });
  return lines;
}

/** The values a job produces: the native root, and what no other needed instruction reads. */
function rootInstructions(
  instructions: readonly FieldProgramInstruction[],
  needed: ReadonlySet<number>,
  nativeRoot?: number,
): number[] {
  const read = new Set<number>();
  needed.forEach((index) => {
    const instruction = instructions[index];
    if ('operands' in instruction) {
      instruction.operands.forEach((operand) => read.add(operand.instruction));
    }
  });
  return [...needed].filter((index) => index === nativeRoot || !read.has(index));
}

function instructionClosure(
  instructions: readonly FieldProgramInstruction[],
  entries: readonly number[],
): Set<number> {
  const needed = new Set<number>();
  const include = (index: number): void => {
    if (needed.has(index)) {
      return;
    }
    needed.add(index);
    const instruction = instructions[index];
    if ('operands' in instruction) {
      instruction.operands.forEach((operand) => include(operand.instruction));
    }
  };
  entries.forEach(include);
  return needed;
}

const bufferWgsl = /* wgsl */ `
struct FpWords { data: array<u32>, }

fn fp_u(offset:u32)->u32 { return fieldParams.data[offset]; }
fn fp_f(offset:u32)->f32 { return bitcast<f32>(fp_u(offset)); }
fn fp_affine(p:vec2<f32>,base:u32)->FpValue {
  return fp_pair(vec2<f32>(fp_f(base),fp_f(base+3u))*p.x+vec2<f32>(fp_f(base+1u),fp_f(base+4u))*p.y+vec2<f32>(fp_f(base+2u),fp_f(base+5u)));
}
fn fp_read(address:u32)->FpValue {
  let bits=fieldInputs.data[address];
  if((bits&0x7f800000u)==0x7f800000u) { return fp_unavailable(1u); }
  return fp_scalar(bitcast<f32>(bits),false);
}
fn fp_painted(world:vec2<f32>,base:u32)->FpValue {
  let local=fp_affine(world,base+2u);
  if(local.valid==0u) { return local; }
  if(any(local.components<vec2<f32>(0.0))||any(local.components>vec2<f32>(1.0))) { return fp_unavailable(0u); }
  let n=fp_u(base+1u); let p=local.components*f32(n-1u);
  let cell=min(vec2<u32>(floor(p)),vec2<u32>(n-2u)); let t=p-vec2<f32>(cell);
  let address=fp_u(base)+cell.y*n+cell.x;
  let a=fp_add(fp_modify(fp_read(address),1.0-t.x,0.0,false),fp_modify(fp_read(address+1u),t.x,0.0,false));
  let b=fp_add(fp_modify(fp_read(address+n),1.0-t.x,0.0,false),fp_modify(fp_read(address+n+1u),t.x,0.0,false));
  return fp_add(fp_modify(a,1.0-t.y,0.0,false),fp_modify(b,t.y,0.0,false));
}
fn fp_termAt(b:u32)->ComplexTerm {
  return ComplexTerm(fp_u(b),bitcast<i32>(fp_u(b+1u)),bitcast<i32>(fp_u(b+2u)),bitcast<i32>(fp_u(b+3u)),
    vec2<f32>(fp_f(b+4u),fp_f(b+5u)),fp_f(b+6u),fp_f(b+7u),
    vec4<f32>(fp_f(b+8u),fp_f(b+9u),fp_f(b+10u),fp_f(b+11u)),
    vec4<f32>(fp_f(b+12u),fp_f(b+13u),fp_f(b+14u),fp_f(b+15u)),
    vec4<f32>(fp_f(b+16u),fp_f(b+17u),fp_f(b+18u),fp_f(b+19u)));
}
fn fp_complex(world:vec2<f32>,base:u32)->FpValue {
  var value=fp_pair(vec2<f32>(0.0));
  for(var i=0u;i<fp_u(base+1u);i++) {
    value=fp_add(value,fp_complexTerm(fp_termAt(fp_u(base)+i*20u),world,fp_f(base+2u),fp_f(base+3u)));
  }
  return value;
}
`;

function prepareFieldEmission(prepared: PreparedFieldProgram) {
  const { program } = prepared;
  validateOrderedFieldProgram(program);
  const words = parameterWords(),
    count = program.roots.reduce((sum, root) => sum + root.sampleCount, 0);
  const invocationCount = program.jobs.reduce((sum, job) => sum + job.invocationCount, 0);
  words.uint(invocationCount);
  const jobClosures = program.jobs.map((job) =>
    instructionClosure(program.instructions, [
      ...job.validationEntries,
      ...(job.nativeRoot === undefined ? [] : [program.roots[job.nativeRoot].instruction]),
    ]),
  );
  const allNeeded = new Set(jobClosures.flatMap((closure) => [...closure]));
  const descriptors = new Map<number, FieldNumericDescriptor>();
  for (const descriptor of prepared.descriptors) {
    if (
      !Number.isInteger(descriptor.instruction) ||
      descriptor.instruction < 0 ||
      descriptor.instruction >= program.instructions.length ||
      descriptors.has(descriptor.instruction) ||
      descriptor.id !== program.instructions[descriptor.instruction].id
    ) {
      throw Error('Duplicate/invalid numeric descriptor index');
    }
    descriptors.set(descriptor.instruction, descriptor);
  }
  const bases = program.instructions.map((instruction, i) => {
    if (!allNeeded.has(i)) {
      return 0;
    }
    const descriptor = descriptors.get(i);
    if (!descriptor) {
      throw Error('Missing field numeric descriptor');
    }
    return packInstruction(words, instruction, descriptor);
  });
  const phases = program.instructions.map((instruction, i) =>
    allNeeded.has(i) && 'operands' in instruction
      ? instruction.operands.map((operand) => {
          const signed =
            operand.selection.kind === 'scalar' &&
            operand.selection.output === 'amplitude' &&
            operand.selection.projection === 'signed-amplitude';
          return words.float(signed ? operand.referencePhase! : 0);
        })
      : [],
  );
  let inputBytes = 4;
  const inputBases = new Map<string, number>();
  for (const input of prepared.residentInputs) {
    const instruction = program.instructions[input.instruction],
      job = program.jobs[input.job];
    if (
      !instruction ||
      instruction.kind !== 'resident-input' ||
      instruction.id !== input.id ||
      !job ||
      input.kind !== instruction.inputKind ||
      input.dimensions[0] !== input.samples ||
      input.dimensions[1] !== input.samples ||
      !Number.isInteger(input.samples) ||
      input.samples < 2 ||
      input.samples > 1024 ||
      input.reconstruction !== 'component-bilinear' ||
      input.outside !== 'unavailable' ||
      (input.kind === 'custom' && input.samples !== job.samples) ||
      !jobClosures[input.job].has(input.instruction)
    ) {
      throw Error('Invalid resident field input metadata');
    }
    const key = `${input.job}/${input.instruction}`;
    if (inputBases.has(key)) {
      throw Error('Duplicate resident input binding');
    }
    const base = words.length;
    words.uint(input.wordOffset);
    words.uint(input.samples);
    affine(words, input.frame, true);
    const end = input.wordOffset + input.samples ** 2;
    if (!Number.isSafeInteger(end) || end > 0xffffffff) {
      throw Error('Resident input span exceeds uint32 addressing');
    }
    inputBytes = Math.max(inputBytes, end * 4);
    inputBases.set(key, base);
  }
  const jobBases = program.jobs.map((job) => {
    const root = job.nativeRoot === undefined ? undefined : program.roots[job.nativeRoot];
    const base = words.length;
    words.uint(job.samples);
    words.uint(job.invocationOffset);
    words.uint(job.invocationCount);
    words.uint(root?.sampleOffset ?? 0);
    affine(words, job.frame, false);
    return base;
  });
  return {
    program,
    words: words.finish(),
    count,
    invocationCount,
    jobClosures,
    bases,
    phases,
    inputBases,
    inputBytes,
    jobBases,
  };
}

/** One analytical program; only native roots write buffers. Input samples are already GPU resident. */
export function prepareFieldWgsl(prepared: PreparedFieldProgram): FieldWgslPreparation {
  const {
    program,
    words,
    count,
    invocationCount,
    jobClosures,
    bases,
    phases,
    inputBases,
    inputBytes,
    jobBases,
  } = prepareFieldEmission(prepared);
  const functions: string[] = [],
    branches: string[] = [];
  program.jobs.forEach((job, jobIndex) => {
    const root = job.nativeRoot === undefined ? undefined : program.roots[job.nativeRoot];
    const base = jobBases[jobIndex];
    const needed = jobClosures[jobIndex];
    const lines = emitInstructions(
      program.instructions,
      needed,
      bases,
      phases,
      inputBases,
      jobIndex,
      'sample-index',
    );
    const roots = rootInstructions(program.instructions, needed, root?.instruction);
    roots.forEach((index) => lines.push(`let c${index}=fp_checked(v${index});`));
    const rejected =
      [
        ...[...needed].map((index) => `v${index}.rejected`),
        ...roots.map((index) => `c${index}.rejected`),
      ].join('|') || '0u';
    lines.push(`if((${rejected})!=0u) { atomicOr(&fieldNumericStatus,1u); }`);
    if (root) {
      lines.push(`return c${root.instruction};`);
    }
    functions.push(
      `fn fp_job${jobIndex}(world:vec2<f32>,sampleIndex:u32)${root ? '->FpValue' : ''} {\n${lines.join('\n')}\n}`,
    );
    const kind = root ? fieldGpuKindCode(root.nativeOutput.nativeKind) : 0;
    branches.push(`if(index>=fp_u(${base + 1}u)&&index-fp_u(${base + 1}u)<fp_u(${base + 2}u)) {
      let sample=index-fp_u(${base + 1}u); let n=fp_u(${base}u);
      let q=vec2<f32>(f32(sample%n),f32(sample/n))/f32(n-1u);
      let world=fp_affine(q,${base + 4}u);
      if(world.rejected!=0u) { atomicOr(&fieldNumericStatus,1u); }
      ${
        root
          ? `var value=world;
      if(world.valid!=0u) { value=fp_job${jobIndex}(world.components,sample); }
      fieldOutputs[fp_u(${base + 3}u)+sample]=FieldProgramSample(value.components,(value.valid*${FIELD_GPU_SAMPLE_ABI.nativeValid}u)|(value.rejected*${FIELD_GPU_SAMPLE_ABI.numericReject}u),${kind}u);`
          : `if(world.valid!=0u) { fp_job${jobIndex}(world.components,sample); }`
      }
      return;
    }`);
  });
  const code = `${nativeInfluenceWgsl}\n${vectorWgsl}\n${complexComputeWgsl}\n${fieldProgramSampleWgsl}\n${arithmeticWgsl}\n${bufferWgsl}\n@group(0) @binding(0) var<storage,read> fieldParams: FpWords;
@group(0) @binding(1) var<storage,read> fieldInputs: FpWords;
@group(0) @binding(2) var<storage,read_write> fieldOutputs: array<FieldProgramSample>;
@group(0) @binding(3) var<storage,read_write> fieldNumericStatus: atomic<u32>;\n${functions.join('\n')}
@compute @workgroup_size(${FIELD_WGSL_ABI.workgroupSize},1,1) fn main(@builtin(global_invocation_id) invocation:vec3<u32>,@builtin(num_workgroups) workgroups:vec3<u32>) {
  let count=fp_u(0u);
  let requiredGroups=(count/${FIELD_WGSL_ABI.workgroupSize}u)+select(0u,1u,count%${FIELD_WGSL_ABI.workgroupSize}u!=0u);
  let groupIndex=(invocation.y*workgroups.x)+(invocation.x/${FIELD_WGSL_ABI.workgroupSize}u);
  // Reject padding groups before multiplying: padded rows can exceed the u32 sample range.
  if(groupIndex>=requiredGroups) { return; }
  let index=(groupIndex*${FIELD_WGSL_ABI.workgroupSize}u)+(invocation.x%${FIELD_WGSL_ABI.workgroupSize}u);
  if(index>=count) { return; }
  ${branches.join('\n')}
}`;
  return {
    code,
    topologyKey: code,
    params: words,
    sampleCount: count,
    invocationCount,
    outputBufferByteLength: count * FIELD_GPU_SAMPLE_ABI.sampleStrideBytes,
    inputBufferByteLength: inputBytes,
    numericStatusByteLength: 4,
    workgroupCount: Math.ceil(invocationCount / FIELD_WGSL_ABI.workgroupSize),
    dispatchWorkgroups: fieldDispatchWorkgroups(invocationCount),
    roots: program.roots,
    requests: program.requests,
    residentInputs: prepared.residentInputs,
  };
}

export type FieldDisplayLeaf = Readonly<{
  instruction: number;
  object: string;
  kind: FieldProgramInstruction['kind'];
  nativeFormula?: NativeInfluenceId;
  inputKind?: 'painted' | 'custom';
  /** Base of this instruction's existing numeric descriptor in params. */
  parameterWordOffset: number;
}>;

export type FieldDisplayScalarDiagnostics =
  | Readonly<{ eligible: false; reason: string }>
  | Readonly<{
      eligible: true;
      members: readonly Readonly<{
        object: string;
        leafIndex: number;
        /** Word addresses in the existing shared parameter buffer, ordered root to leaf. */
        groupGainWords: readonly number[];
      }>[];
    }>;

export type FieldDisplayWavePhaseDiagnostics = Readonly<{
  eligible: true;
  members: readonly Readonly<{
    object: string;
    leafIndex: number;
    /** Word addresses of signed scalar-ancestor gains, ordered root to leaf. */
    groupGainWords: readonly number[];
  }>[];
}>;

export type FieldDisplayWgslPreparation = Readonly<{
  /** Library only, fp_display and value-only fp_art: caller declares read-only fieldParams/fieldInputs as FpWords at its own bindings. */
  code: string;
  topologyKey: string;
  functionName: 'fp_display';
  resultType: 'FpDisplayResult';
  /** Each access returns a fresh copy of the exact compute parameter snapshot. */
  params: Uint32Array<ArrayBuffer>;
  inputBufferByteLength: number;
  rootIndex: number;
  jobIndex: number;
  root: PreparedFieldProgram['program']['roots'][number];
  /** Result.leaves slots, not diagnostic attribution membership or ancestor weights. */
  leaves: readonly FieldDisplayLeaf[];
  residentInputs: PreparedFieldProgram['residentInputs'];
  scalarDiagnostics?: FieldDisplayScalarDiagnostics;
  wavePhaseDiagnostics?: FieldDisplayWavePhaseDiagnostics;
}>;

/** World-position scalar evaluation. No output buffers, status atomics, entry point or GPU ownership. */
export function prepareFieldDisplayWgsl(
  prepared: PreparedFieldProgram,
  rootIndex: number,
  membership?: FieldScalarDiagnosticMembership,
  wavePhaseMembership?: FieldWavePhaseDiagnosticMembership,
): FieldDisplayWgslPreparation {
  if (!Number.isInteger(rootIndex) || rootIndex < 0 || rootIndex >= prepared.program.roots.length) {
    throw Error('Invalid display root index');
  }
  const emission = prepareFieldEmission(prepared);
  const { program, words, bases, phases, inputBases, inputBytes } = emission;
  const root = program.roots[rootIndex];
  const jobIndex = program.jobs.findIndex((job) => job.nativeRoot === rootIndex);
  const needed = instructionClosure(program.instructions, [root.instruction]);
  const leaves = Object.freeze(
    program.instructions.flatMap((instruction, index): FieldDisplayLeaf[] =>
      needed.has(index) && !('operands' in instruction) && instruction.kind !== 'typed-zero'
        ? [
            Object.freeze({
              instruction: index,
              object: instruction.id,
              kind: instruction.kind,
              parameterWordOffset: bases[index],
              ...(instruction.kind === 'native-scalar' ? { nativeFormula: instruction.formula } : {}),
              ...(instruction.kind === 'resident-input' ? { inputKind: instruction.inputKind } : {}),
            }),
          ]
        : [],
    ),
  );
  let scalarDiagnostics: FieldDisplayScalarDiagnostics | undefined;
  if (membership) {
    if (membership.program !== program || membership.rootIndex !== rootIndex) {
      throw Error('Scalar diagnostic membership belongs to another program/root');
    }
    scalarDiagnostics = !membership.eligible
      ? Object.freeze({ eligible: false, reason: membership.reason })
      : Object.freeze({
          eligible: true,
          members: Object.freeze(
            membership.members.map((member) => {
              const leafIndex = leaves.findIndex(
                (leaf) => leaf.instruction === member.instruction && leaf.object === member.object,
              );
              if (leafIndex < 0) {
                throw Error(`Diagnostic member '${member.object}' is outside display dependencies`);
              }
              const groupGainWords = member.groupInstructions.map((instruction) => {
                if (!needed.has(instruction) || program.instructions[instruction].kind !== 'scalar-reducer') {
                  throw Error(`Diagnostic group for '${member.object}' is outside display dependencies`);
                }
                return bases[instruction];
              });
              return Object.freeze({
                object: member.object,
                leafIndex,
                groupGainWords: Object.freeze(groupGainWords),
              });
            }),
          ),
        });
  }
  let wavePhaseDiagnostics: FieldDisplayWavePhaseDiagnostics | undefined;
  if (wavePhaseMembership) {
    if (wavePhaseMembership.program !== program || wavePhaseMembership.rootIndex !== rootIndex) {
      throw Error('Wave phase diagnostic membership belongs to another program/root');
    }
    wavePhaseDiagnostics = Object.freeze({
      eligible: true,
      members: Object.freeze(
        wavePhaseMembership.members.map((member) => {
          const leafIndex = leaves.findIndex(
            (leaf) => leaf.instruction === member.instruction && leaf.object === member.object,
          );
          if (leafIndex < 0) {
            throw Error(`Wave phase member '${member.object}' is outside display dependencies`);
          }
          const groupGainWords = member.groupInstructions.map((instruction) => {
            if (!needed.has(instruction) || program.instructions[instruction].kind !== 'scalar-reducer') {
              throw Error(`Wave phase group for '${member.object}' is outside display dependencies`);
            }
            return bases[instruction];
          });
          return Object.freeze({
            object: member.object,
            leafIndex,
            groupGainWords: Object.freeze(groupGainWords),
          });
        }),
      ),
    });
  }
  const evaluation = emitInstructions(
    program.instructions,
    needed,
    bases,
    phases,
    inputBases,
    jobIndex,
    'world',
  );
  const lines = [...evaluation];
  const rejected = [...[...needed].map((index) => `v${index}.rejected`), 'rootChecked.rejected'].join('|');
  leaves.forEach((leaf, slot) => {
    const position = leaf.kind === 'native-scalar' ? `p${leaf.instruction}.components` : 'vec2<f32>(0.0)',
      positionValid = leaf.kind === 'native-scalar' ? `p${leaf.instruction}.valid` : '0u';
    lines.push(`result.leaves[${slot}u]=FpDisplayLeaf(v${leaf.instruction},${position},${positionValid});`);
  });
  lines.push(
    `let rootChecked=fp_checked(v${root.instruction});`,
    `result.value=rootChecked;`,
    `if((${rejected})!=0u) { result.value=fp_unavailable(1u); }`,
    'return result;',
  );
  const code = `${nativeInfluenceWgsl}\n${vectorWgsl}\n${complexComputeWgsl}\n${arithmeticWgsl}\n${bufferWgsl}
struct FpDisplayLeaf { value:FpValue, nativePosition:vec2<f32>, nativePositionValid:u32, }
struct FpDisplayResult { value:FpValue, leaves:array<FpDisplayLeaf,${Math.max(1, leaves.length)}>, }
fn fp_display(world:vec2<f32>)->FpDisplayResult {
  var result:FpDisplayResult;
${lines.join('\n')}
}
fn fp_art(world:vec2<f32>)->FpValue {
${evaluation.join('\n')}
  let rootChecked=fp_checked(v${root.instruction});
  // Keeps the rejected OR: a partial sum over a rejected leaf must not show as valid.
  if((${rejected})!=0u) { return fp_unavailable(1u); }
  return rootChecked;
}`;
  return Object.freeze({
    code,
    topologyKey: code,
    functionName: 'fp_display' as const,
    resultType: 'FpDisplayResult' as const,
    get params() {
      return words.slice();
    },
    inputBufferByteLength: inputBytes,
    rootIndex,
    jobIndex,
    ...(scalarDiagnostics ? { scalarDiagnostics } : {}),
    ...(wavePhaseDiagnostics ? { wavePhaseDiagnostics } : {}),
    root: Object.freeze({
      ...root,
      frame: Object.freeze({ ...root.frame }),
      nativeSelection: Object.freeze({ ...root.nativeSelection }),
      nativeOutput: Object.freeze({ ...root.nativeOutput }),
      validationEntries: Object.freeze([...root.validationEntries]),
    }),
    leaves,
    residentInputs: Object.freeze(
      prepared.residentInputs
        .filter((input) => input.job === jobIndex && needed.has(input.instruction))
        .map((input) =>
          Object.freeze({
            ...input,
            frame: Object.freeze({ ...input.frame }),
            dimensions: Object.freeze([...input.dimensions] as [number, number]),
          }),
        ),
    ),
  });
}
