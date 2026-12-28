import {
  composeCompositionFrames,
  compositionTransformPoint,
  compositionTransformVector,
  inverseCompositionFrame,
  validateCompositionFrame,
  type CompositionFrame,
} from '../composition';
import { shapeCombineMethods, type CombineMethod } from '../field';
import arithmeticWgsl from '../fields/field-program.wgsl?raw';
import {
  nativeInfluenceIds,
  nativeInfluenceWaveTime,
  nativeWrappedClockInfluenceIds,
  type NativeInfluenceId,
} from '../fields/native-influence';
import { nativeInfluenceWgsl } from '../fields/native-influence-wgsl';
import { blendProfiles, hasExactRings, type ExactRingShape } from '../fields/shape-field';
import shapeFieldWgsl from '../fields/shape-field.wgsl?raw';
import { validateVectorVelocity, vectorVelocityKernels } from '../fields/vector-field';
import vectorWgsl from '../fields/vector-field.wgsl?raw';
import { complexComputeWgsl } from './complex-compute';
import { emitterClocks, packComplexProducer, wrapAtomicTime, wrapWaveTime } from './complex-plan';
import { FIELD_GPU_SAMPLE_ABI, fieldGpuKindCode, fieldProgramSampleWgsl } from './field-gpu-layout';
import {
  addsInKind,
  addsTwins,
  directFold,
  mirrorImageCapacity,
  mirrorImageWords,
  mirrorUse,
  mirrorWgsl,
  partialFold,
  twinLines,
  type MirrorLeaf,
} from './field-mirror-wgsl';
import {
  type FieldScalarDiagnosticMembership,
  type FieldWavePhaseDiagnosticMembership,
  type FieldNumericDescriptor,
  type FieldProgramInstruction,
  type FieldSelectionShape,
  type OrderedOperand,
  type PreparedFieldProgram,
  type PreparedHeatSource,
} from './field-plan';
import { gridEdgeCode } from './grid-webgpu';

export const FIELD_WGSL_ABI = Object.freeze({
  ...FIELD_GPU_SAMPLE_ABI,
  paramsBinding: 0,
  residentInputsBinding: 1,
  outputsBinding: 2,
  gridOutputsBinding: 3,
  workgroupSize: 64,
});

export type FieldWgslPreparation = Readonly<{
  code: string;
  topologyKey: string;
  /**
   * Each bound entry's library by object: `fp_bound(world)` evaluates it at a world position (a grid's medium pass).
   * The caller declares read-only `fieldParams` (these `params`) and `fieldInputs` as `FpWords`.
   */
  bound: ReadonlyMap<string, string>;
  /** Captured input libraries use the same parameter and resident storage as live entries. */
  heatBound: ReadonlyMap<string, Readonly<{ held?: string; conductivity?: string }>>;
  params: Uint32Array<ArrayBuffer>;
  /** Where in `params` each frame's six floats from the world to its own coordinates start. */
  places: readonly number[];
  sampleCount: number;
  invocationCount: number;
  outputBufferByteLength: number;
  inputBufferByteLength: number;
  /** The published grid values `grid-sample` reads span this much of `gridOutputs`; 4 when it reads none. */
  gridOutputBufferByteLength: number;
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
    places: [] as number[],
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
  if (inverse) {
    words.places.push(base);
  }
  for (const value of [x.x, y.x, p.x - offset, x.y, y.y, p.y - offset]) {
    words.float(value);
  }
  return base;
}

type Reach = Readonly<{ x0: number; y0: number; x1: number; y1: number; over: number }>;
/**
 * A box round a combination of plain shapes: a point `d` outside it reads at most `over - d`. Undefined for anything
 * else, whose value may be high anywhere.
 */
function wallReach(
  instructions: readonly FieldProgramInstruction[],
  descriptors: ReadonlyMap<number, FieldNumericDescriptor>,
  at: number,
): Reach | undefined {
  const instruction = instructions[at],
    descriptor = descriptors.get(at);
  if (instruction.kind === 'shape' && descriptor?.kind === 'shape') {
    // Every shape fills a box `aspect` by 1 either way from its middle, turned with it.
    const { frame, aspect } = descriptor,
      [c, s] = [Math.abs(Math.cos(frame.rotation)), Math.abs(Math.sin(frame.rotation))],
      [reachX, reachY] = [frame.size * (c * aspect + s), frame.size * (s * aspect + c)];
    return descriptor.gain === 1 && !descriptor.warp
      ? {
          x0: frame.x - reachX,
          y0: frame.y - reachY,
          x1: frame.x + reachX,
          y1: frame.y + reachY,
          over: descriptor.offset,
        }
      : undefined;
  }
  if (
    instruction.kind !== 'scalar-reducer' ||
    descriptor?.kind !== 'scalar-reducer' ||
    descriptor.gain !== 1 ||
    !(shapeCombineMethods as readonly CombineMethod[]).includes(instruction.method)
  ) {
    return undefined;
  }
  const parts = instruction.operands.map((operand) =>
    wallReach(instructions, descriptors, operand.instruction),
  );
  if (!parts.length || !parts.every((part) => part !== undefined)) {
    return undefined;
  }
  if (instruction.method === 'intersection') {
    // It is as deep as its shallowest part at most, so the box of any part holds: the smallest one.
    const least = parts.reduce((a, b) =>
      (b.x1 - b.x0) * (b.y1 - b.y0) < (a.x1 - a.x0) * (a.y1 - a.y0) ? b : a,
    );
    return {
      ...least,
      over: least.over + descriptor.offset + 0.5 * (descriptor.blendWidth ?? 0) * (parts.length - 1),
    };
  }
  return {
    x0: Math.min(...parts.map(({ x0 }) => x0)),
    y0: Math.min(...parts.map(({ y0 }) => y0)),
    x1: Math.max(...parts.map(({ x1 }) => x1)),
    y1: Math.max(...parts.map(({ y1 }) => y1)),
    // A blend adds less than half its width at each step (`sf_smax`).
    over:
      Math.max(...parts.map(({ over }) => over)) +
      descriptor.offset +
      0.5 * (descriptor.blendWidth ?? 0) * (parts.length - 1),
  };
}

function packInstruction(
  words: Words,
  instruction: FieldProgramInstruction,
  descriptor: FieldNumericDescriptor,
  warpBases: Map<string, number> | undefined,
): number {
  const warpRefs =
    instruction.kind === 'shape' && descriptor.kind === 'shape'
      ? instruction.warpGroups?.map((id, i) => {
          const warp = descriptor.warp?.groups[i];
          if (!warp) {
            throw Error('Missing Shape warp parameters');
          }
          const prior = warpBases!.get(id);
          if (prior !== undefined) {
            return prior;
          }
          const first = words.float(warp.strength);
          words.float(1 / warp.scale);
          words.float(warp.speed);
          warpBases!.set(id, first);
          return first;
        })
      : undefined;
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
    case 'shape':
      if (descriptor.kind !== 'shape') {
        throw Error('Shape payload kind mismatch');
      }
      for (const value of [descriptor.gain, descriptor.offset, descriptor.aspect, descriptor.frame.size]) {
        words.float(value);
      }
      affine(words, descriptor.frame, true, true);
      if (warpRefs?.length && descriptor.warp) {
        words.float(descriptor.warp.time);
        warpRefs.forEach(words.uint);
      }
      break;
    case 'shape-influence':
      if (descriptor.kind !== 'shape-influence') {
        throw Error('Shape influence payload kind mismatch');
      }
      if (!Number.isFinite(descriptor.softness) || descriptor.softness <= 0) {
        throw Error('Shape influence softness is invalid');
      }
      words.float(descriptor.softness);
      break;
    case 'resident-input':
      if (descriptor.kind !== 'painted') {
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
        atomicTime = wrapAtomicTime(descriptor.modelTime);
        packed = packComplexProducer(descriptor.producer, descriptor.frame, atomicTime);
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
        sceneTime = wrapWaveTime(descriptor.sceneTime, descriptor.angularFrequency);
      } else if (instruction.family === 'emitter' && descriptor.kind === 'complex-emitter') {
        packed = packComplexProducer(descriptor.producer, descriptor.frame);
        const clocks = emitterClocks(descriptor.producer, descriptor.sceneTime);
        atomicTime = clocks.carrier;
        sceneTime = clocks.sinceStart;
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
      if (descriptor.kind === 'complex-emitter') {
        // fp_emitter's distance table: word offset, first node, nodes and spacing; no nodes means none.
        const table = descriptor.table;
        words.uint(table?.wordOffset ?? 0);
        words.uint(table?.first ?? 0);
        words.uint(table?.count ?? 0);
        words.float(table?.h ?? 1);
        // The recorded path of a moving emitter: word offset and poses in `gridOutputs`; no poses means still.
        words.uint(descriptor.history?.wordOffset ?? 0);
        words.uint(descriptor.history?.samples.length ? descriptor.history.samples.length / 3 : 0);
      }
      break;
    }
    case 'scalar-reducer':
      if (
        descriptor.kind !== 'scalar-reducer' ||
        (instruction.profile !== undefined) !== (descriptor.blendWidth !== undefined) ||
        (instruction.method === 'saturate') !== (descriptor.level !== undefined)
      ) {
        throw Error('Scalar reducer payload kind mismatch');
      }
      words.float(descriptor.gain);
      words.float(descriptor.offset);
      // The method's one parameter word: a blend width or the saturation level.
      if (descriptor.blendWidth !== undefined) {
        words.float(descriptor.blendWidth);
      } else if (descriptor.level !== undefined) {
        words.float(descriptor.level);
      }
      break;
    case 'grid-sample': {
      const [nx, ny] = descriptor.kind === 'grid-sample' ? descriptor.nodes : [0, 0];
      if (descriptor.kind !== 'grid-sample' || descriptor.toCell.length !== 6 || nx < 2 || ny < 2) {
        throw Error('Grid sample payload kind mismatch');
      }
      words.uint(descriptor.wordOffset);
      words.uint(nx);
      words.uint(ny);
      words.uint(gridEdgeCode(descriptor.edges));
      for (const value of descriptor.toCell) {
        words.float(value);
      }
      words.float(descriptor.maskLevel);
      words.uint(descriptor.components);
      // A vector output is published in the grid's own frame and turned into the world's; others stay as published.
      const forward =
        instruction.selection?.kind === 'vector'
          ? compositionTransformVector(descriptor.frame, 1, 0)
          : { x: 1, y: 0 };
      words.float(forward.x);
      words.float(forward.y);
      // The second plane's word, and what it holds: 0 none, 1 B-spline coefficients, 2 strands.
      words.uint(descriptor.coefficientWord ?? 0);
      words.uint(descriptor.coefficientWord === undefined ? 0 : descriptor.strands ? 2 : 1);
      // The row's wet-depth plane and threshold, when its mask source is one of its own outputs.
      words.uint(descriptor.wet?.word ?? 0);
      words.uint(descriptor.wet ? 1 : 0);
      words.float(descriptor.wet?.threshold ?? 0);
      // Water art needs the raw Surface even when this row reads Depth; the earthquake skins need the grid's first word.
      words.uint(descriptor.wet?.surfaceWord ?? descriptor.quake?.word ?? 0);
      break;
    }
    case 'vector-reading':
      if (descriptor.kind !== 'vector-reading') {
        throw Error('Vector reading payload kind mismatch');
      }
      words.float(instruction.h);
      break;
    case 'coherent-amplitude-reducer':
    case 'incoherent-density-reducer':
    case 'velocity-sum-reducer':
    case 'typed-zero':
      if (descriptor.kind !== instruction.kind) {
        throw Error('Field payload kind mismatch');
      }
      break;
  }
  return base;
}

function operandExpression(
  operand: OrderedOperand,
  phaseWord: number,
  value = `v${operand.instruction}`,
): string {
  return fieldSelectionWgslValue(operand.selection, `fp_f(${phaseWord}u)`, value);
}

/** Numeric projection shared by ordered reductions and Source colours. */
export function fieldSelectionWgslValue(
  selection: FieldSelectionShape,
  phase: string,
  value: string,
): string {
  if (selection.kind === 'scalar' && selection.output === 'amplitude') {
    if (selection.projection === 'density' || selection.projection === 'density-influence') {
      return `fp_density(${value})`;
    }
    if (selection.projection === 'phase') {
      return `fp_phase(${value})`;
    }
    return `fp_signed(${value},${phase})`;
  }
  if (selection.kind === 'scalar' && selection.output === 'velocity') {
    if (selection.projection !== 'magnitude') {
      throw Error("A group takes a Flow's speed, not its divergence or curl");
    }
    return `fp_magnitude(${value})`;
  }
  return value;
}

function reduction(
  instruction: Extract<FieldProgramInstruction, { operands: readonly OrderedOperand[] }>,
  index: number,
  phases: readonly number[],
  base: number,
  /** The operand's partial over its mirror images (field-mirror-wgsl.ts), where it has twins. */
  partial?: (operand: number) => Readonly<{ lines: readonly string[]; name: string }> | undefined,
): string[] {
  const twins: string[] = [];
  const operands = instruction.operands.map((operand, i) => {
    const mirrored = partial?.(i);
    twins.push(...(mirrored?.lines ?? []));
    return operandExpression(operand, phases[i], mirrored?.name);
  });
  const lines = [...twins, ...operands.map((value, i) => `let o${index}_${i}=${value};`)],
    names = operands.map((_, i) => `o${index}_${i}`);
  const name = `v${index}`;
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
  const profile = instruction.profile;
  // The shared smooth kernel, folded left in child order as createCombiner does; the width is parameter word base+2.
  const join = (kernel: 'sf_smin' | 'sf_smax', a: string, b: string, negateB = false) =>
    `FpValue(vec2<f32>(${kernel}(${a}.components.x,${negateB ? '-' : ''}${b}.components.x,fp_f(${base + 2}u),${blendProfiles.indexOf(profile!)}u),0.0),${a}.valid&${b}.valid,max(${a}.margin,${b}.margin))`;
  if ((shapeCombineMethods as readonly CombineMethod[]).includes(method)) {
    // Empty: the parent dropped it, so only a view of the group itself reads this.
    lines.push(`var ${name}=${names.length ? names[0] : 'fp_unavailable()'};`);
    if (method === 'cut' && names.length > 1) {
      lines.push(`var rest${index}=${names[1]};`);
      for (const operand of names.slice(2)) {
        lines.push(`rest${index}=${join('sf_smax', `rest${index}`, operand)};`);
      }
      lines.push(`${name}=${join('sf_smin', name, `rest${index}`, true)};`);
    } else if (method !== 'cut') {
      for (const operand of names.slice(1)) {
        lines.push(`${name}=${join(method === 'union' ? 'sf_smax' : 'sf_smin', name, operand)};`);
      }
    }
  } else if (method === 'subtract' && names.length) {
    lines.push(`var rest${index}=fp_scalar(0.0);`);
    for (const operand of names.slice(1)) {
      lines.push(`rest${index}=fp_add(rest${index},${operand});`);
    }
    lines.push(
      `var ${name}=fp_add(${names[0]},FpValue(-rest${index}.components,rest${index}.valid,rest${index}.margin));`,
    );
  } else {
    const initial = !names.length
      ? 'fp_scalar(0.0)'
      : method === 'product'
        ? 'fp_scalar(1.0)'
        : method === 'min' || method === 'max' || method === 'strongest'
          ? names[0]
          : 'fp_scalar(0.0)';
    lines.push(`var ${name}=${initial};`);
    // A blended Max/Min folds the later children into the first; the kernel is not idempotent on a pair of equals.
    for (const operand of profile !== undefined && (method === 'max' || method === 'min')
      ? names.slice(1)
      : names) {
      switch (method) {
        case 'sum':
        case 'saturate':
          lines.push(`${name}=fp_add(${name},${operand});`);
          break;
        case 'mean':
          lines.push(`${name}=fp_add(${name},fp_modify(${operand},1.0/${names.length}.0,0.0));`);
          break;
        case 'product':
          lines.push(`${name}=fp_product(${name},${operand});`);
          break;
        case 'rss':
          lines.push(
            `${name}=fp_magnitude(FpValue(vec2<f32>(${name}.components.x,${operand}.components.x),${name}.valid&${operand}.valid,max(${name}.margin,${operand}.margin)));`,
          );
          break;
        case 'strongest':
          // The larger magnitude keeps its sign; a tie keeps the earlier child.
          lines.push(
            `${name}=FpValue(vec2<f32>(select(${name}.components.x,${operand}.components.x,abs(${operand}.components.x)>abs(${name}.components.x)),0.0),${name}.valid&${operand}.valid,max(${name}.margin,${operand}.margin));`,
          );
          break;
        case 'min':
        case 'max':
          lines.push(
            profile === undefined
              ? `${name}=FpValue(vec2<f32>(${method}(${name}.components.x,${operand}.components.x),0.0),${name}.valid&${operand}.valid,max(${name}.margin,${operand}.margin));`
              : `${name}=${join(method === 'max' ? 'sf_smax' : 'sf_smin', name, operand)};`,
          );
          break;
      }
    }
    if (method === 'saturate') {
      // The clamp keeps tanh finite where a backend computes it through exp.
      const k = `fp_f(${base + 2}u)`;
      lines.push(
        `${name}=FpValue(vec2<f32>(${k}*tanh(clamp(${name}.components.x/${k},-15.0,15.0)),0.0),${name}.valid,${name}.margin);`,
      );
    }
  }
  lines.push(`${name}=fp_modify(${name},fp_f(${base}u),fp_f(${base + 1}u));`);
  return lines;
}

/**
 * WGSL for a native leaf's phase turn per world unit and the part of its raw value that swings around its local
 * mean, at local position `p`; undefined for formulas that do not oscillate. Wave numbers are those of
 * native-influence.wgsl; the frame helpers are in `artCode`.
 */
export function nativeWaveSwing(
  formula: NativeInfluenceId | undefined,
  base: number,
  p: string,
): Readonly<{ turn: string; swing: string }> | undefined {
  const frame = base + 5;
  switch (formula) {
    case 'wave':
    case 'reverseWave':
    case 'verticalWave':
    case 'radialWave':
      return {
        turn:
          formula === 'radialWave'
            ? `6.0*fp_radial_turn(${p},${frame}u)`
            : `6.0*length(fp_frame_row(${formula === 'verticalWave' ? frame + 3 : frame}u))`,
        swing: `0.5*ni_sin(ni_${formula}_phase(${p},fp_f(${base + 4}u)))`,
      };
    case 'ripple':
      return {
        turn: `8.0*fp_radial_turn(${p},${frame}u)`,
        swing: `0.5*exp(-dot(${p},${p})/2.0)*ni_cos(8.0*length(${p}))`,
      };
  }
  return undefined;
}

/** Where the image table sits and which leaves are read on their own (an entry's value) rather than via a reducer. */
type MirrorEmission = Readonly<{
  table: number;
  images: number;
  forced: ReadonlySet<number>;
  unsigned?: boolean;
}>;

// The two centred channels use different slices of the same coherent noise.
const shapeWarpWgsl = `fn sf_warp(at:vec2f, base:u32, time:f32)->vec2f {
  let strength=fp_f(base);
  if(strength==0.0) { return at; }
  let p=at*fp_f(base+1u);
  let t=time*fp_f(base+2u);
  let noise=vec2f(ni_coherent(p,t,1u),ni_coherent(p+vec2f(37.0,-23.0),t,1u));
  return at+strength*(2.0*noise-vec2f(1.0));
}`;
const shapeWarpLibrary = (used: boolean) => (used ? `${shapeWarpWgsl}\n` : '');

/** A leaf's lines at point expression `at`, declaring `name` (its value) and, for framed leaves, `p` (its local position). */
function leafLines(
  leaf: MirrorLeaf,
  i: number,
  b: number,
  at: string,
  name: string,
  p: string,
  inputBases: ReadonlyMap<number, number>,
  fadeWaves: boolean,
  tableReads: boolean,
): string[] {
  switch (leaf.kind) {
    case 'native-scalar': {
      const clock = nativeWrappedClockInfluenceIds.some((id) => id === leaf.formula) ? b + 4 : b + 3;
      // The leaf is gain*(raw+offset), so removing gain times the faded swing leaves its local mean; a
      // resolved swing subtracts exactly zero.
      const wave = fadeWaves ? nativeWaveSwing(leaf.formula, b, `${p}.components`) : undefined,
        fade = wave
          ? ` ${name}.components.x-=(1.0-art_resolved(${wave.turn}))*fp_f(${b}u)*${wave.swing};`
          : '';
      return [
        `let ${p}=fp_affine(${at},${b + 5}u);`,
        `var ${name}=${p};`,
        `if(${p}.valid!=0u) { ${name}=fp_modify(fp_scalar(ni_${leaf.formula}(${p}.components,fp_f(${clock}u),fp_f(${b + 2}u))),fp_f(${b}u),fp_f(${b + 1}u));${fade} }`,
      ];
    }
    case 'shape': {
      const local = `${p}.components`,
        half = `vec2<f32>(fp_f(${b + 2}u),1.0)`,
        distance =
          leaf.shape === 'circle'
            ? `sf_circle(${local})`
            : leaf.shape === 'box'
              ? `sf_box(${local},${half})`
              : `sf_${leaf.shape}(${local},${half})`;
      // Local distance times the frame size: exact under move, rotate and uniform scale.
      return [
        `let ${p}=fp_affine(${at},${b + 4}u);`,
        `var ${name}=${p};`,
        `if(${p}.valid!=0u) { ${name}=fp_modify(fp_scalar(fp_f(${b + 3}u)*${distance}),fp_f(${b}u),fp_f(${b + 1}u)); }`,
      ];
    }
    case 'resident-input': {
      const input = inputBases.get(i);
      if (input === undefined) {
        throw Error('Required resident input binding is missing');
      }
      return [`let ${name}=fp_modify(fp_painted(${at},${input}u),fp_f(${b}u),fp_f(${b + 1}u));`];
    }
    case 'vector':
      return [
        `let ${p}=fp_affine(${at},${b + 4}u);`,
        `var ${name}=${p};`,
        `if(${p}.valid!=0u) { ${name}=fp_complexProduct(fp_pair(vec2<f32>(fp_f(${b + 10}u),fp_f(${b + 11}u))),fp_pair(fv_velocity(${p}.components,fp_u(${b}u),fp_f(${b + 2}u),fp_f(${b + 3}u),fp_u(${b + 1}u)))); }`,
      ];
    case 'complex':
      return [
        leaf.family === 'emitter' && tableReads
          ? `let ${name}=fp_emitter(${at},${b}u);`
          : `let ${name}=fp_complex(${at},${b}u,${leaf.family === 'orbital' ? leaf.orbitalTermCount : 1}u);`,
      ];
  }
}

/**
 * A grid output at the in-scope `world`, declared as `name`. A vector output turns with the view; the mask `wall`
 * (the margin's variable) blanks a wall, and without one a dry point reads as no value.
 */
function gridReadLines(
  instruction: Extract<FieldProgramInstruction, { kind: 'grid-sample' }>,
  name: string,
  b: number,
  wall: string | undefined,
  heat?: string,
): string[] {
  const turn =
    instruction.selection?.kind === 'vector'
      ? ` ${name}.components=fp_complexProduct(fp_pair(vec2<f32>(fp_f(${b + 12}u),fp_f(${b + 13}u))),fp_pair(${name}.components)).components;`
      : '';
  const value = heat ? `${heat}(world,${b}u)` : `fp_grid(world,${b}u)`;
  return [
    wall
      ? `var ${name}=${value};${turn} if(${wall}.valid!=0u) { ${name}=fp_masked(${name},${wall}.components.x-fp_f(${b + 10}u)); }`
      : `var ${name}=fp_dry(${value},world,${b}u);${turn}`,
  ];
}

/**
 * `fadeWaves`: each oscillating leaf keeps only the swing one art sample resolves (art_resolved, field-art.wgsl).
 * `tableReads`: emitters read their distance table from `gridOutputs` where they have one.
 * `mirror`: leaves also act through their images. A leaf read on its own is the sum of its twins; a leaf a reducer
 * joins with twins appears only in that reducer's operand partial, unless it is `forced`.
 * `nearWalls`: only the last needed value is read, so a wall that masks a grid is evaluated only near it (`fp_near`).
 */
function emitInstructions(
  instructions: readonly FieldProgramInstruction[],
  needed: ReadonlySet<number>,
  bases: readonly number[],
  phases: readonly (readonly number[])[],
  inputBases: ReadonlyMap<number, number>,
  fadeWaves = false,
  tableReads = true,
  mirror?: MirrorEmission,
  heat?: ReadonlyMap<number, string>,
  nearWalls = false,
): string[] {
  const walls = nearWalls && !mirror ? wallsAlone(instructions, needed) : undefined;
  /** The mask of grid `at`: its own evaluation, or the wall's value where that is evaluated anyway. */
  const maskOf = (at: number, wall: number) => (mirror || walls?.has(wall) ? `w${at}` : `v${wall}`);
  const lines: string[] = [];
  const use = mirror && mirrorUse(instructions, needed);
  let worldWarps: Map<string, string> | undefined;
  const leafAt = (leaf: MirrorLeaf, i: number, at: string, name: string, p: string) => {
    const base = bases[i];
    if (leaf.kind !== 'shape' || !leaf.warpGroups?.length) {
      return leafLines(leaf, i, base, at, name, p, inputBases, fadeWaves, tableReads);
    }
    const sample = (point: string) =>
      leafLines(leaf, i, base, point, name, p, inputBases, fadeWaves, tableReads);
    const warped = leaf.warpGroups.reduce(
      (point, _, index) => `sf_warp(${point},fp_u(${base + 11 + index}u),fp_f(${base + 10}u))`,
      at,
    );
    if (at !== 'world') {
      return sample(warped);
    }
    // All leaves below the same chain use the same pullback at this sample.
    const key = JSON.stringify(leaf.warpGroups);
    const warps = (worldWarps ??= new Map<string, string>());
    const prior = warps.get(key);
    if (prior) {
      return sample(prior);
    }
    const point = `wp${i}`;
    warps.set(key, point);
    return [`let ${point}=${warped};`, ...sample(point)];
  };
  const velocityAt = (at: number, point: string, suffix: string): string[] => {
    const instruction = instructions[at],
      value = `r${at}_${suffix}`;
    if (instruction.kind === 'vector') {
      return mirror
        ? twinLines(
            instruction,
            mirror,
            value,
            (a, b) => directFold(instruction, a, b),
            (image, result, position) => leafAt(instruction, at, image, result, position),
          )
        : leafAt(instruction, at, point, value, `rp${at}_${suffix}`);
    }
    if (instruction.kind === 'typed-zero' && instruction.nativeSelection.kind === 'vector') {
      return [`let ${value}=fp_pair(vec2<f32>(0.0));`];
    }
    if (instruction.kind !== 'velocity-sum-reducer') {
      throw Error(`Vector reading '${instruction.id}' has an unsupported input`);
    }
    const emitted: string[] = [`var ${value}=fp_pair(vec2<f32>(0.0));`];
    instruction.operands.forEach((operand, operandIndex) => {
      const nested = velocityAt(operand.instruction, point, `${suffix}_${operandIndex}`),
        nestedValue = `r${operand.instruction}_${suffix}_${operandIndex}`;
      emitted.push(...nested, `${value}=fp_add(${value},${nestedValue});`);
    });
    return emitted;
  };
  instructions.forEach((instruction, i) => {
    if (!needed.has(i) || walls?.has(i)) {
      return;
    }
    const b = bases[i],
      name = `v${i}`;
    switch (instruction.kind) {
      case 'typed-zero':
        // A disabled shape has no outline, so a view of it reads no valid samples rather than depth 0 everywhere.
        lines.push(
          `let ${name}=${instruction.output.units === 'world' ? 'fp_unavailable()' : 'fp_pair(vec2<f32>(0.0))'};`,
        );
        break;
      case 'native-scalar':
      case 'shape':
      case 'resident-input':
      case 'vector':
      case 'complex':
        if (!mirror || use!.alone.has(i)) {
          lines.push(...leafAt(instruction, i, 'world', name, `p${i}`));
        } else if (!use!.twinned.has(i) || mirror.forced.has(i)) {
          lines.push(
            ...twinLines(
              instruction,
              mirror,
              name,
              (a, c) => directFold(instruction, a, c),
              (at, value, position) => leafAt(instruction, i, at, value, position),
            ),
          );
          if (instruction.kind === 'native-scalar') {
            // The display slot's position is the leaf's own, not a twin's.
            lines.push(`let p${i}=fp_affine(world,${b + 5}u);`);
          }
        }
        break;
      case 'grid-sample': {
        // The mask applies after reconstruction: margin = input − level, positive inside a wall.
        const mask = instruction.operands[0];
        // Under symmetry the mask is the walls the simulation saw: the mask input with unsigned twins, as `fp_bound`.
        const alone = mask && walls?.has(mask.instruction);
        const wall =
          mask && (mirror || alone)
            ? [
                `var w${i}=fp_unavailable();`,
                alone ? `if(fp_near(world,${b}u)) {` : '{',
                ...emitInstructions(
                  instructions,
                  instructionClosure(instructions, [mask.instruction]),
                  bases,
                  phases,
                  inputBases,
                  fadeWaves,
                  tableReads,
                  mirror && { ...mirror, forced: new Set([mask.instruction]), unsigned: true },
                ),
                `w${i}=v${mask.instruction}; }`,
              ]
            : [];
        lines.push(
          ...wall,
          ...gridReadLines(instruction, name, b, mask && maskOf(i, mask.instruction), heat?.get(i)),
        );
        break;
      }
      case 'vector-reading': {
        // The vector at ±h along each axis, mirrored like its own view. Divergence is vx,x + vy,y; curl is
        // counterclockwise as drawn (world y is down): vx,y - vy,x.
        const operand = instructions[instruction.operands[0].instruction],
          at = instruction.operands[0].instruction,
          h = `fp_f(${b}u)`,
          offsets = [
            `vec2<f32>(${h},0.0)`,
            `vec2<f32>(-${h},0.0)`,
            `vec2<f32>(0.0,${h})`,
            `vec2<f32>(0.0,-${h})`,
          ];
        if (
          operand.kind !== 'vector' &&
          operand.kind !== 'grid-sample' &&
          operand.kind !== 'velocity-sum-reducer'
        ) {
          lines.push(`let ${name}=fp_scalar(0.0);`);
          break;
        }
        offsets.forEach((offset, k) => {
          lines.push(`var s${i}_${k}=fp_unavailable();`, `{ let world=world+${offset};`);
          lines.push(
            ...(operand.kind === 'velocity-sum-reducer'
              ? [...velocityAt(at, 'world', `${k}`), `var m${i}=r${at}_${k};`]
              : operand.kind === 'grid-sample'
                ? // The grid is read where it is, with the margin of the centre's mask (a wall blanks its neighbours).
                  gridReadLines(
                    operand,
                    `m${i}`,
                    bases[at],
                    operand.operands[0] && maskOf(at, operand.operands[0].instruction),
                  )
                : mirror
                  ? twinLines(
                      operand,
                      mirror,
                      `m${i}`,
                      (a, c) => directFold(operand, a, c),
                      (point, value, position) => leafAt(operand, at, point, value, position),
                    )
                  : leafAt(operand, at, 'world', `m${i}`, `mp${i}`)),
            `s${i}_${k}=m${i}; }`,
          );
        });
        const [px, nx, py, ny] = [0, 1, 2, 3].map((k) => `s${i}_${k}.components`);
        const derivative =
          instruction.selection.projection === 'divergence'
            ? `((${px}.x-${nx}.x)+(${py}.y-${ny}.y))`
            : `((${py}.x-${ny}.x)-(${px}.y-${nx}.y))`;
        lines.push(
          `var ${name}=fp_unavailable();`,
          `if((s${i}_0.valid&s${i}_1.valid&s${i}_2.valid&s${i}_3.valid)!=0u) { ${name}=fp_masked(fp_scalar(${derivative}/(2.0*${h})),max(max(s${i}_0.margin,s${i}_1.margin),max(s${i}_2.margin,s${i}_3.margin))); }`,
        );
        break;
      }
      case 'shape-influence': {
        if (instruction.emptyShape) {
          lines.push(`let ${name}=fp_unavailable();`);
          break;
        }
        const operand = instruction.operands[0];
        lines.push(
          `let o${i}_0=${operandExpression(operand, phases[i][0], `v${operand.instruction}`)};`,
          `var ${name}=fp_unavailable();`,
          `if(o${i}_0.valid!=0u) { ${name}=fp_masked(fp_scalar(ni_logistic(-o${i}_0.components.x,fp_f(${b}u))),o${i}_0.margin); }`,
        );
        break;
      }
      case 'scalar-reducer':
      case 'coherent-amplitude-reducer':
      case 'incoherent-density-reducer':
      case 'velocity-sum-reducer':
        lines.push(
          ...reduction(
            instruction,
            i,
            phases[i],
            b,
            mirror &&
              ((operand) => {
                const index = instruction.operands[operand].instruction,
                  twinned = instructions[index] as MirrorLeaf;
                if (!use!.twinned.has(index)) {
                  return undefined;
                }
                // A summed leaf read on its own is already the sum of its twins.
                if (
                  mirror.forced.has(index) &&
                  addsTwins(instruction, instruction.operands[operand]) &&
                  twinned.kind !== 'shape'
                ) {
                  return { lines: [], name: `v${index}` };
                }
                const partial = `t${i}_${operand}`;
                return {
                  lines: twinLines(
                    twinned,
                    mirror,
                    partial,
                    (a, c) =>
                      addsInKind(instruction, instruction.operands[operand])
                        ? directFold(twinned, a, c)
                        : partialFold(instruction, b, a, c),
                    (at, value, position) => leafAt(twinned, index, at, value, position),
                  ),
                  name: partial,
                };
              }),
          ),
        );
        break;
    }
  });
  return lines;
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

/** The needed instructions that only the masks of grids read. */
function wallsAlone(
  instructions: readonly FieldProgramInstruction[],
  needed: ReadonlySet<number>,
): ReadonlySet<number> {
  const read = new Set<number>();
  const include = (index: number): void => {
    const instruction = instructions[index];
    if (read.has(index)) {
      return;
    }
    read.add(index);
    if ('operands' in instruction && instruction.kind !== 'grid-sample') {
      instruction.operands.forEach((operand) => include(operand.instruction));
    }
  };
  include(Math.max(...needed));
  return new Set([...needed].filter((index) => !read.has(index)));
}

/**
 * A WGSL module without the top-level functions its entry points never reach. Every field module concatenates whole
 * libraries of which 9-42% is reachable; Chromium drops the rest but Firefox compiles it (fx-gn1cu, 57-127 ms per
 * edit). Declarations other than functions (structs, bindings, constants) stay, so bind-group layouts are unchanged.
 * Comments go too. Callers are found as `name(` inside function bodies, which only over-keeps.
 */
export function pruneWgsl(code: string, entries: readonly string[]): string {
  const source = code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  const declarations: { text: string; name?: string }[] = [];
  let depth = 0,
    start = 0;
  const split = (end: number): void => {
    const text = source.slice(start, end);
    start = end;
    if (text.trim() !== '' && text.trim() !== ';') {
      declarations.push({
        text,
        name: /(?:^|\s)fn\s+(\w+)\s*\(/.exec(text.slice(0, text.indexOf('{') >>> 0))?.[1],
      });
    }
  };
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (ch === '{') {
      depth++;
    } else if (ch === '}' && --depth === 0) {
      split(i + 1);
    } else if (ch === ';' && depth === 0) {
      split(i + 1);
    }
  }
  const bodies = new Map(
    declarations.flatMap((d) => (d.name ? [[d.name, d.text.slice(d.text.indexOf('{'))]] : [])),
  );
  const reached = new Set<string>();
  const reach = (name: string): void => {
    const body = bodies.get(name);
    if (body === undefined || reached.has(name)) {
      return;
    }
    reached.add(name);
    for (const call of body.matchAll(/\b(\w+)\s*\(/g)) {
      reach(call[1]);
    }
  };
  entries.forEach(reach);
  return declarations
    .filter((d) => !d.name || reached.has(d.name))
    .map((d) => d.text.trim())
    .join('\n');
}

const bufferWgsl = /* wgsl */ `
struct FpWords { data: array<u32>, }

fn fp_u(offset:u32)->u32 { return fieldParams.data[offset]; }
fn fp_f(offset:u32)->f32 { return bitcast<f32>(fp_u(offset)); }
fn fp_affine(p:vec2<f32>,base:u32)->FpValue {
  return fp_pair(vec2<f32>(fp_f(base),fp_f(base+3u))*p.x+vec2<f32>(fp_f(base+1u),fp_f(base+4u))*p.y+vec2<f32>(fp_f(base+2u),fp_f(base+5u)));
}
fn fp_read(address:u32)->FpValue {
  return fp_scalar(bitcast<f32>(fieldInputs.data[address]));
}
fn fp_painted(world:vec2<f32>,base:u32)->FpValue {
  let local=fp_affine(world,base+2u);
  if(local.valid==0u) { return local; }
  if(any(local.components<vec2<f32>(-1e-5))||any(local.components>vec2<f32>(1.00001))) { return fp_unavailable(); }
  let n=fp_u(base+1u); let p=clamp(local.components,vec2<f32>(0.0),vec2<f32>(1.0))*f32(n-1u);
  let cell=min(vec2<u32>(floor(p)),vec2<u32>(n-2u)); let t=p-vec2<f32>(cell);
  let address=fp_u(base)+cell.y*n+cell.x;
  let a=fp_add(fp_modify(fp_read(address),1.0-t.x,0.0),fp_modify(fp_read(address+1u),t.x,0.0));
  let b=fp_add(fp_modify(fp_read(address+n),1.0-t.x,0.0),fp_modify(fp_read(address+n+1u),t.x,0.0));
  return fp_add(fp_modify(a,1.0-t.y,0.0),fp_modify(b,t.y,0.0));
}
fn fp_termAt(b:u32)->ComplexTerm {
  return ComplexTerm(fp_u(b),bitcast<i32>(fp_u(b+1u)),bitcast<i32>(fp_u(b+2u)),bitcast<i32>(fp_u(b+3u)),
    vec2<f32>(fp_f(b+4u),fp_f(b+5u)),fp_f(b+6u),fp_f(b+7u),
    vec4<f32>(fp_f(b+8u),fp_f(b+9u),fp_f(b+10u),fp_f(b+11u)),
    vec4<f32>(fp_f(b+12u),fp_f(b+13u),fp_f(b+14u),fp_f(b+15u)),
    vec4<f32>(fp_f(b+16u),fp_f(b+17u),fp_f(b+18u),fp_f(b+19u)));
}
// The number of terms is an argument known when the code is written, so that the loop unrolls.
fn fp_complex(world:vec2<f32>,base:u32,terms:u32)->FpValue {
  var value=fp_pair(vec2<f32>(0.0));
  for(var i=0u;i<terms;i++) {
    value=fp_add(value,fp_complexTerm(fp_termAt(fp_u(base)+i*20u),world,fp_f(base+2u),fp_f(base+3u)));
  }
  return value;
}
// The viewing pass's Look asks grid pictures for Catmull-Rom of the published nodes instead of the B-spline
// (fx-84vzq); only the art fragment sets it, so every other reader takes the B-spline.
var<private> fp_faceted=false;
${mirrorWgsl}`;

// Declared only where a program samples a grid, so readers without the `gridOutputs` binding still compile.
const gridSampleWgsl = /* wgsl */ `
// One or two interleaved components per node, according to the plane being read.
fn fp_grid_at(base:u32,first:u32,p:vec2<i32>,components:u32)->vec2<f32> {
  let n=vec2<i32>(i32(fp_u(base+1u)),i32(fp_u(base+2u)));
  var q=p;
  if(any(p<vec2<i32>(0))||any(p>=n)) {
    // Reflect mirrors about the face half a cell past the end nodes, as the solver's edges do (grid-common.wgsl).
    if(fp_u(base+3u)==0u) { q=select(select(p,2*n-1-p,p>=n),-1-p,p<vec2<i32>(0)); }
    else { q=(p%n+n)%n; }
  }
  let a=first+components*u32(q.y*n.x+q.x);
  return vec2<f32>(bitcast<f32>(gridOutputs.data[a]),select(0.0,bitcast<f32>(gridOutputs.data[a+1u]),components==2u));
}
// Catmull-Rom weights of the taps at -1, 0, 1 and 2 cells, for a position t past the second.
fn fp_cubic(t:f32)->vec4<f32> {
  return vec4<f32>(t*(-0.5+t*(1.0-0.5*t)),1.0+t*t*(-2.5+1.5*t),t*(0.5+t*(2.0-1.5*t)),t*t*(-0.5+0.5*t));
}
// Cubic B-spline weights of the taps at -1, 0, 1 and 2 cells, for a position t past the second.
fn fp_bspline(t:f32)->vec4<f32> {
  let u=1.0-t;
  return vec4<f32>(u*u*u/6.0,(3.0*t*t*t-6.0*t*t+4.0)/6.0,(-3.0*t*t*t+3.0*t*t+3.0*t+1.0)/6.0,t*t*t/6.0);
}
// The recorded pose k of a moving emitter: (age, x, y) at word a of gridOutputs, newest first.
fn fp_history(a:u32,k:u32)->vec3<f32> {
  let j=a+3u*k;
  return vec3<f32>(bitcast<f32>(gridOutputs.data[j]),bitcast<f32>(gridOutputs.data[j+1u]),bitcast<f32>(gridOutputs.data[j+2u]));
}
// A moving emitter at a world point on its n recorded poses (emitterRetarded and emitterDopplerField in model/emitter.ts):
// binary search for the pair around the retarded age, then that segment's exact root. Older than the oldest pose it is held still.
fn fp_emitterMoving(e:Emitter,world:vec2<f32>,a:u32,n:u32,carrierTime:f32,t:f32,detail:f32)->vec2<f32> {
  let oldest=fp_history(a,n-1u); let far=length(world-oldest.yz);
  if(EM_C0*oldest.x<far) { return emitter_field(e,far,t,carrierTime,detail); }
  var lo=0u; var hi=n-1u;
  loop {
    if(hi-lo<=1u) { break; }
    let mid=(lo+hi)/2u; let pose=fp_history(a,mid);
    if(EM_C0*pose.x<length(world-pose.yz)) { lo=mid; } else { hi=mid; }
  }
  let b=fp_history(a,lo); let o=fp_history(a,hi); let span=o.x-b.x; let w=(o.yz-b.yz)/span; let d=world-b.yz;
  let c2=EM_C0*EM_C0; let quad=c2-dot(w,w); let half=c2*b.x+dot(d,w); let low=c2*b.x*b.x-dot(d,d);
  let along=clamp(-low/max(1e-12,half+sqrt(max(0.0,half*half-quad*low))),0.0,span);
  let v=select(-w,vec2<f32>(0.0),dot(w,w)>=c2);
  return emitter_doppler(e,world-(b.yz+w*along),v,b.x+along,t,carrierTime,detail);
}
// An emitter: on a recorded path (history words), the per-pixel solve; else the steady formula past its hand-over, else
// its distance table by component Catmull-Rom where all four taps lie in it, else the exact view at the point: within
// EM_TABLE_NEAR spacings of the emitter, beyond the front (zero at once) or outside the views. After the 20-word record
// come the table words (offset, first node, nodes, spacing) and the history words (offset, poses; 0 poses: still).
fn fp_emitter(world:vec2<f32>,base:u32)->FpValue {
  let term=fp_termAt(fp_u(base)); let e=cx_emitter(term);
  let l=fp_u(base)+20u;
  if(fp_u(l+5u)>0u) { return fp_pair(fp_emitterMoving(e,world,fp_u(l+4u),fp_u(l+5u),fp_f(base+2u),fp_f(base+3u),f32(term.l))); }
  let p=term.origin.xy+term.dx.xy*world.x+term.dy.xy*world.y; let r=length(p);
  let carrierTime=fp_f(base+2u); let t=fp_f(base+3u); let radius=emitter_radius(e,r);
  if(e.waveform==0u && t-radius/EM_C0>e.window) { return fp_pair(emitter_steady(e,radius,carrierTime)); }
  let h=fp_f(l+3u); let cell=r/h; let i=i32(floor(cell))-1-i32(fp_u(l+1u));
  if(r>EM_TABLE_NEAR*h && i>=0 && i+4<=i32(fp_u(l+2u))) {
    let w=fp_cubic(cell-floor(cell)); let a=fp_u(l)+2u*u32(i);
    var value=vec2<f32>(0.0);
    for(var k=0u;k<4u;k++) {
      value+=w[k]*vec2<f32>(bitcast<f32>(gridOutputs.data[a+2u*k]),bitcast<f32>(gridOutputs.data[a+2u*k+1u]));
    }
    return fp_pair(value);
  }
  return fp_pair(emitter_field(e,r,t,carrierTime,f32(term.l)));
}
// The grid read at a world point from the plane at word first: B-spline weights for a coefficient plane, else Catmull-Rom.
// Near the walls that mask the grid (\`wallReach\`). Farther out the mask changes no pixel.
fn fp_near(world:vec2<f32>,base:u32)->bool {
  return all(world>=vec2<f32>(fp_f(base+20u),fp_f(base+21u))) && all(world<=vec2<f32>(fp_f(base+22u),fp_f(base+23u)));
}
fn fp_grid_plane(world:vec2<f32>,base:u32,first:u32,spline:bool,components:u32)->FpValue {
  return fp_grid_plane_at_cell(fp_affine(world,base+4u).components,base,first,spline,components);
}
// The extent reaches half a cell past the end nodes.
fn fp_grid_contains(cell:vec2<f32>,base:u32)->bool {
  let n=vec2<f32>(f32(fp_u(base+1u)),f32(fp_u(base+2u)));
  return all(cell>=vec2<f32>(-0.5)) && all(cell<=n-vec2<f32>(0.5));
}
fn fp_grid_plane_at_cell(cell:vec2<f32>,base:u32,first:u32,spline:bool,components:u32)->FpValue {
  if(!fp_grid_contains(cell,base)) { return fp_unavailable(); }
  let corner=floor(cell); let i=vec2<i32>(corner);
  let wx=select(fp_cubic(cell.x-corner.x),fp_bspline(cell.x-corner.x),spline);
  let wy=select(fp_cubic(cell.y-corner.y),fp_bspline(cell.y-corner.y),spline);
  var value=vec2<f32>(0.0);
  let nx=fp_u(base+1u);
  if(components==1u && all(i>=vec2<i32>(1)) && all(i+2<vec2<i32>(i32(nx),i32(fp_u(base+2u))))) {
    // All sixteen taps lie inside the plane, as for nearly every pixel: read them without the folding, which costs more
    // than the reads.
    let corner0=first+u32(i.y-1)*nx+u32(i.x-1);
    for(var y=0u;y<4u;y++) {
      let a=corner0+y*nx;
      value.x+=wy[y]*dot(wx,bitcast<vec4<f32>>(vec4<u32>(
        gridOutputs.data[a],gridOutputs.data[a+1u],gridOutputs.data[a+2u],gridOutputs.data[a+3u])));
    }
  } else {
    for(var y=0;y<4;y++) {
      var row=vec2<f32>(0.0);
      for(var x=0;x<4;x++) { row+=wx[x]*fp_grid_at(base,first,i+vec2<i32>(x-1,y-1),components); }
      value+=wy[y]*row;
    }
  }
  // Past the runaway bound |x| >= 2^64 (grid-common.wgsl) a grid has no value: it halts once the status read lands.
  if(any((bitcast<vec2<u32>>(value)&vec2<u32>(0x7f800000u))>=vec2<u32>(191u<<23u))) { return fp_unavailable(); }
  return fp_pair(value);
}
// A strand from a node to one of its 8 neighbours, or a dot. A node's word is the neighbour (1 to 8 in reading order
// round it, 9 none) + 16 * the half width in 32nds of a cell + the brightness below 1; 0 is nothing (grid-growth.wgsl
// writes it). Ends sit off the nodes at random, so the lattice does not show.
fn fp_strand_point(node:vec2<i32>)->vec2<f32> {
  var h=vec2<u32>(node+vec2<i32>(4096))*vec2<u32>(1664525u,1013904223u);
  h=(h^(h.yx>>vec2<u32>(16u)))*vec2<u32>(2654435761u,3266489917u); h=(h^(h.yx>>vec2<u32>(13u)))*vec2<u32>(668265263u,374761393u);
  return vec2<f32>(node)+0.8*(vec2<f32>(h>>vec2<u32>(16u))/65535.0-0.5);
}
fn fp_strands(world:vec2<f32>,base:u32)->FpValue {
  var value=fp_grid_plane(world,base,fp_u(base),false,1u);
  if(value.valid==0u) { return value; }
  let cell=fp_affine(world,base+4u).components; let nearest=vec2<i32>(floor(cell+0.5));
  let n=vec2<i32>(i32(fp_u(base+1u)),i32(fp_u(base+2u)));
  var light=0.0;
  for(var k=0;k<9;k++) {
    let node=nearest+vec2<i32>(k%3-1,k/3-1);
    if(any(node<vec2<i32>(0))||any(node>=n)) { continue; }
    let word=bitcast<f32>(gridOutputs.data[fp_u(base+14u)+u32(node.y*n.x+node.x)]);
    if(word<1.0) { continue; }
    let code=u32(word)&15u; let halfWidth=f32(u32(word)>>4u)/32.0;
    let a=fp_strand_point(node); var reach=vec2<f32>(0.0);
    if(code<9u) { let j=i32(code)-select(1,0,code>4u); reach=fp_strand_point(node+vec2<i32>(j%3-1,j/3-1))-a; }
    let off=cell-a; let near=off-reach*clamp(dot(off,reach)/max(dot(reach,reach),1e-6),0.0,1.0);
    let d=length(near)/halfWidth;
    light=max(light,fract(word)*exp(-d*d*d));
  }
  value.components.x+=(1.0-value.components.x)*light;
  return value;
}
fn fp_grid(world:vec2<f32>,base:u32)->FpValue {
  if(fp_u(base+15u)==2u) { return fp_strands(world,base); }
  // The row's coefficient plane (words 14 and 15) takes the B-spline weights, unless the view's Look asks for
  // Catmull-Rom of the nodes (fp_faceted).
  let spline=fp_u(base+15u)!=0u && !fp_faceted;
  return fp_grid_plane(world,base,select(fp_u(base),fp_u(base+14u),spline),spline,fp_u(base+11u));
}
// A row's own wet-depth plane (words 16 to 18: its word, 1, the threshold) turns dry points into a positive margin,
// after reconstruction so overshoot near the shore never smears it.
fn fp_dry(v:FpValue,world:vec2<f32>,base:u32)->FpValue {
  if(fp_u(base+17u)==0u) { return v; }
  let depth=fp_grid_plane(world,base,fp_u(base+16u),false,1u);
  if(depth.valid==0u) { return v; }
  return fp_masked(v,fp_f(base+18u)-depth.components.x);
}
`;
const samplesGrids = (instructions: readonly FieldProgramInstruction[], needed: ReadonlySet<number>) =>
  instructions.some(
    (instruction, index) =>
      needed.has(index) &&
      (instruction.kind === 'grid-sample' ||
        (instruction.kind === 'complex' && instruction.family === 'emitter')),
  );

function prepareFieldEmission(prepared: PreparedFieldProgram, words = parameterWords()) {
  const { program } = prepared;
  const count = program.roots.reduce((sum, root) => sum + root.sampleCount, 0);
  const invocationCount = program.jobs.reduce((sum, job) => sum + job.invocationCount, 0);
  if (words.length === 0) {
    words.uint(invocationCount);
  }
  const jobClosures = program.jobs.map((job) =>
    instructionClosure(program.instructions, [...job.closure, program.roots[job.nativeRoot].instruction]),
  );
  const allNeeded = new Set([
    ...jobClosures.flatMap((closure) => [...closure]),
    ...program.bound.flatMap((entry) => entry.closure),
  ]);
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
  let warpBases: Map<string, number> | undefined;
  const bases = program.instructions.map((instruction, i) => {
    if (!allNeeded.has(i)) {
      return 0;
    }
    const descriptor = descriptors.get(i);
    if (!descriptor) {
      throw Error('Missing field numeric descriptor');
    }
    if (instruction.kind === 'shape' && instruction.warpGroups?.length) {
      warpBases ??= new Map<string, number>();
    }
    const base = packInstruction(words, instruction, descriptor, warpBases);
    if (instruction.kind === 'grid-sample') {
      // Read by `fp_near`, at base + 20.
      const wall =
        instruction.operands.length &&
        wallReach(program.instructions, descriptors, instruction.operands[0].instruction);
      const margin = wall && descriptor.kind === 'grid-sample' ? wall.over - descriptor.maskLevel + 0.03 : 0;
      for (const value of wall
        ? [wall.x0 - margin, wall.y0 - margin, wall.x1 + margin, wall.y1 + margin]
        : [-1e30, -1e30, 1e30, 1e30]) {
        words.float(value);
      }
    }
    return base;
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
  const inputBases = new Map<number, number>();
  for (const input of prepared.residentInputs) {
    const instruction = program.instructions[input.instruction];
    if (
      !instruction ||
      instruction.kind !== 'resident-input' ||
      instruction.id !== input.id ||
      input.dimensions[0] !== input.samples ||
      input.dimensions[1] !== input.samples ||
      !Number.isInteger(input.samples) ||
      input.samples < 2 ||
      input.samples > 1025 ||
      input.reconstruction !== 'component-bilinear' ||
      input.outside !== 'unavailable' ||
      !allNeeded.has(input.instruction)
    ) {
      throw Error('Invalid resident field input metadata');
    }
    const key = input.instruction;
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
  let gridBytes = 4;
  for (const descriptor of descriptors.values()) {
    if (descriptor.kind === 'grid-sample') {
      gridBytes = Math.max(
        gridBytes,
        (Math.max(
          descriptor.wordOffset,
          descriptor.coefficientWord ?? 0,
          descriptor.wet?.word ?? 0,
          descriptor.wet?.surfaceWord ?? 0,
        ) +
          descriptor.components * descriptor.nodes[0] * descriptor.nodes[1]) *
          4,
        (descriptor.quake?.end ?? 0) * 4,
      );
    } else if (descriptor.kind === 'complex-emitter' && descriptor.table) {
      gridBytes = Math.max(gridBytes, (descriptor.table.wordOffset + 2 * descriptor.table.count) * 4);
    }
    if (descriptor.kind === 'complex-emitter' && descriptor.history) {
      gridBytes = Math.max(
        gridBytes,
        (descriptor.history.wordOffset + descriptor.history.samples.length) * 4,
      );
    }
  }
  const jobBases = program.jobs.map((job) => {
    const root = program.roots[job.nativeRoot];
    const base = words.length;
    const { nx, ny, i0, j0, h } = job.lattice;
    words.uint(nx);
    words.uint(job.invocationOffset);
    words.uint(job.invocationCount);
    words.uint(root.sampleOffset);
    words.uint(ny);
    words.uint(i0 >>> 0);
    words.uint(j0 >>> 0);
    words.float(h);
    return base;
  });
  // The image table goes last, at a fixed capacity, so no base above depends on the number of images.
  let mirror: number | undefined;
  if (prepared.images?.length) {
    mirror = words.length;
    words.uint(prepared.images.length);
    for (let k = 0; k < mirrorImageCapacity; k++) {
      const image = prepared.images[k];
      for (const value of image
        ? [...image.matrix, image.sign]
        : Array.from({ length: mirrorImageWords }, () => 0)) {
        words.float(value);
      }
    }
  }
  return {
    program,
    words,
    mirror,
    images: prepared.images?.length ?? 0,
    count,
    invocationCount,
    jobClosures,
    bases,
    phases,
    inputBases,
    inputBytes,
    gridBytes,
    allNeeded,
    jobBases,
    usesWarp: warpBases !== undefined,
  };
}

type FieldEmission = ReturnType<typeof prepareFieldEmission>;
const boundLibrary = (
  name: string,
  source: FieldEmission,
  entry: FieldEmission['program']['bound'][number],
) => {
  const { program, bases, phases, inputBases, mirror, images } = source;
  const lines = emitInstructions(
    program.instructions,
    instructionClosure(program.instructions, [entry.instruction]),
    bases,
    phases,
    inputBases,
    false,
    false,
    mirror === undefined
      ? undefined
      : { table: mirror, images, forced: new Set([entry.instruction]), unsigned: true },
  );
  return `fn ${name}(world:vec2<f32>)->FpValue {
${lines.join('\n')}
return v${entry.instruction};
}`;
};
const mediumLibrary = (fn: string, usesWarp: boolean) =>
  `${nativeInfluenceWgsl}\n${shapeFieldWgsl}\n${vectorWgsl}\n${complexComputeWgsl}\n${arithmeticWgsl}\n${bufferWgsl}\n${shapeWarpLibrary(usesWarp)}${fn}`;

function prepareHeatReads(prepared: PreparedFieldProgram, current: FieldEmission) {
  const libraries = new Map<string, Readonly<{ held?: string; conductivity?: string }>>();
  const readers = new Map<number, string>();
  const functions: string[] = [];
  const retained = new Map<PreparedFieldProgram, FieldEmission>();
  let inputBytes = current.inputBytes,
    usesWarp = false;
  const sourceOf = (source: PreparedHeatSource) => {
    if (typeof source === 'string') {
      return { emission: current, entry: current.program.bound.find((entry) => entry.object === source)! };
    }
    let emission = retained.get(source);
    if (!emission) {
      emission = prepareFieldEmission(source, current.words);
      retained.set(source, emission);
      inputBytes = Math.max(inputBytes, emission.inputBytes);
    }
    return { emission, entry: source.program.bound[0] };
  };
  for (const [grid, basis] of prepared.heat ?? []) {
    const held = basis.held && sourceOf(basis.held.source);
    const conductivity = basis.conductivity && sourceOf(basis.conductivity);
    libraries.set(grid, {
      ...(held
        ? { held: mediumLibrary(boundLibrary('fp_bound', held.emission, held.entry), held.emission.usesWarp) }
        : {}),
      ...(conductivity
        ? {
            conductivity: mediumLibrary(
              boundLibrary('fp_bound', conductivity.emission, conductivity.entry),
              conductivity.emission.usesWarp,
            ),
          }
        : {}),
    });
    if (!held || !basis.held) {
      continue;
    }
    const instruction = prepared.program.instructions.findIndex(
      (item) => item.id === grid && item.kind === 'grid-sample' && item.selection.output === 'value',
    );
    if (instruction < 0 || !current.allNeeded.has(instruction)) {
      continue;
    }
    usesWarp ||= held.emission.usesWarp;
    const name = `fp_heat${instruction}`;
    const source = `${name}_source`;
    const parent = affine(current.words, basis.currentParent, true);
    const remap = affine(
      current.words,
      composeCompositionFrames(basis.appliedParent, inverseCompositionFrame(basis.currentParent)),
      false,
    );
    const bounds = current.words.length;
    basis.footprint.forEach(current.words.float);
    const level = current.words.float(basis.held.level);
    const scale = current.words.float(basis.held.scale);
    functions.push(
      boundLibrary(source, held.emission, held.entry),
      `fn ${name}(world:vec2<f32>,base:u32)->FpValue {
  let cell=fp_affine(world,base+4u);
  if (cell.valid==0u || !fp_grid_contains(cell.components,base)) { return fp_unavailable(); }
  let p=fp_affine(world,${parent}u);
  let low=vec2f(fp_f(${bounds}u),fp_f(${bounds + 1}u));
  let high=vec2f(fp_f(${bounds + 2}u),fp_f(${bounds + 3}u));
  if (p.valid!=0u && all(p.components>=low) && all(p.components<=high)) {
    let at=fp_affine(world,${remap}u);
    if (at.valid!=0u) {
      let bound=${source}(at.components);
      if (bound.valid!=0u && bound.components.x>fp_f(${level}u)) {
        return fp_pair(vec2f(fp_f(${scale}u)*bound.components.x,0.0));
      }
    }
  }
  return fp_grid(world,base);
}`,
    );
    readers.set(instruction, name);
  }
  const residentInputs = [
    ...prepared.residentInputs,
    ...[...retained.keys()].flatMap((source) => source.residentInputs),
  ];
  return { libraries, readers, functions: functions.join('\n'), inputBytes, residentInputs, usesWarp };
}

/** One analytical program; only native roots write buffers. Input samples are already GPU resident. */
export function prepareFieldWgsl(prepared: PreparedFieldProgram): FieldWgslPreparation {
  const emission = prepareFieldEmission(prepared);
  const heat = prepareHeatReads(prepared, emission);
  const {
    program,
    words,
    count,
    invocationCount,
    jobClosures,
    bases,
    phases,
    inputBases,
    gridBytes,
    allNeeded,
    jobBases,
    mirror,
    images,
  } = emission;
  const functions: string[] = [],
    branches: string[] = [];
  // One evaluator per root instruction, shared by every root that reads it.
  const evaluators = new Set<number>();
  program.jobs.forEach((job, jobIndex) => {
    const root = program.roots[job.nativeRoot];
    const base = jobBases[jobIndex];
    if (!evaluators.has(root.instruction)) {
      evaluators.add(root.instruction);
      const lines = emitInstructions(
        program.instructions,
        jobClosures[jobIndex],
        bases,
        phases,
        inputBases,
        false,
        true,
        mirror === undefined ? undefined : { table: mirror, images, forced: new Set([root.instruction]) },
        heat.readers,
      );
      lines.push(`return v${root.instruction};`);
      functions.push(`fn fp_root${root.instruction}(world:vec2<f32>)->FpValue {\n${lines.join('\n')}\n}`);
    }
    const kind = fieldGpuKindCode(root.nativeOutput.nativeKind);
    branches.push(`if(index>=fp_u(${base + 1}u)&&index-fp_u(${base + 1}u)<fp_u(${base + 2}u)) {
      let sample=index-fp_u(${base + 1}u); let n=fp_u(${base}u);
      let node=vec2<i32>(bitcast<i32>(fp_u(${base + 5}u))+i32(sample%n),bitcast<i32>(fp_u(${base + 6}u))+i32(sample/n));
      let world=fp_pair(vec2<f32>(node)*fp_f(${base + 7}u));
      var value=world;
      if(world.valid!=0u) { value=fp_root${root.instruction}(world.components); }
      // A masked node (a grid's walls) is no value to the lattice's readers: contours, Auto and probes.
      fieldOutputs[fp_u(${base + 3}u)+sample]=FieldProgramSample(value.components,select(0u,value.valid,value.margin<=0.0)*${FIELD_GPU_SAMPLE_ABI.nativeValid}u,${kind}u);
      return;
    }`);
  });
  const evaluation = functions.join('\n');
  const code = `${nativeInfluenceWgsl}\n${shapeFieldWgsl}\n${vectorWgsl}\n${complexComputeWgsl}\n${fieldProgramSampleWgsl}\n${arithmeticWgsl}\n${bufferWgsl}\n${samplesGrids(program.instructions, allNeeded) ? gridSampleWgsl : ''}\n@group(0) @binding(0) var<storage,read> fieldParams: FpWords;
@group(0) @binding(1) var<storage,read> fieldInputs: FpWords;
@group(0) @binding(2) var<storage,read_write> fieldOutputs: array<FieldProgramSample>;
@group(0) @binding(3) var<storage,read> gridOutputs: FpWords;\n${shapeWarpLibrary(emission.usesWarp || heat.usesWarp)}${heat.functions}\n${evaluation}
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
  const bound = new Map(
    program.bound.map((entry) => [
      entry.object,
      mediumLibrary(boundLibrary('fp_bound', emission, entry), emission.usesWarp),
    ]),
  );
  return {
    code,
    topologyKey: code,
    bound,
    heatBound: heat.libraries,
    params: words.finish(),
    places: words.places,
    sampleCount: count,
    invocationCount,
    outputBufferByteLength: count * FIELD_GPU_SAMPLE_ABI.sampleStrideBytes,
    inputBufferByteLength: heat.inputBytes,
    gridOutputBufferByteLength: gridBytes,
    workgroupCount: Math.ceil(invocationCount / FIELD_WGSL_ABI.workgroupSize),
    dispatchWorkgroups: fieldDispatchWorkgroups(invocationCount),
    roots: program.roots,
    requests: program.requests,
    residentInputs: heat.residentInputs,
  };
}

export type FieldDisplayLeaf = Readonly<{
  instruction: number;
  object: string;
  kind: FieldProgramInstruction['kind'];
  nativeFormula?: NativeInfluenceId;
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
        selection: FieldSelectionShape;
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
  /**
   * Library only, fp_display and value-only fp_art: caller declares read-only fieldParams/fieldInputs as FpWords at
   * its own bindings, and gridOutputs too where `gridOutputBufferByteLength` exceeds 4.
   */
  code: string;
  /**
   * Appended after `code` in art pipelines only, which define `art_resolved` (field-art.wgsl): the wave frame
   * helpers, `fp_art_filtered(world)` (fp_art with every oscillating leaf faded to what one art sample resolves,
   * docs/architecture.md#moire) and `fp_artFilters`, false when no leaf oscillates and fp_art_filtered is fp_art.
   */
  artCode: string;
  /**
   * Art pipelines only: this root's value as `fp_art_r<rootIndex>(world)`, its faded twin `…_filtered` and the
   * `…_filters` flag, for a view whose second quantity this root is (docs/layered-view.md, Renderer). It reads the
   * same parameter words as every root of the program, after another root's `code` and `artCode`.
   */
  ownArt: string;
  /** `fp_art_r<rootIndex>`, the name `ownArt` defines. */
  ownArtName: string;
  topologyKey: string;
  functionName: 'fp_display';
  resultType: 'FpDisplayResult';
  /** Each access returns a fresh copy of the exact compute parameter snapshot. */
  params: Uint32Array<ArrayBuffer>;
  inputBufferByteLength: number;
  gridOutputBufferByteLength: number;
  /** The root reads a grid whose own depth masks dry land (`fp_dry`), so its mask is not a solid wall. */
  masksDryLand?: true;
  /** The renderer's raw water planes use this native grid parameter row. */
  waterGridBase?: number;
  /** Parameter row of the direct Ising output, for its nearest-site skin. */
  isingGridBase?: number;
  /** Parameter row of a direct output of an earthquake scene's grid, for its skin. */
  quakeGridBase?: number;
  /** Parameter row of a splashing-water grid's output, for the Water drawing's depth and foam. */
  splashGridBase?: number;
  /** Parameter row of a two-liquids grid's output and what holds it, for the Water drawing. */
  liquids?: Readonly<{ base: number; kind: 'jar' | 'lamp' }>;
  /** Native geometry of an exact Lines candidate in the shared field parameter buffer. */
  exactRingShape?: Readonly<{ shape: ExactRingShape; base: number }>;
  /** Word of the mirror image table in `params` (field-mirror-wgsl.ts); absent without symmetry. */
  mirror?: number;
  rootIndex: number;
  jobIndex: number;
  root: PreparedFieldProgram['program']['roots'][number];
  /** Result.leaves slots, not diagnostic attribution membership or ancestor weights. */
  leaves: readonly FieldDisplayLeaf[];
  residentInputs: PreparedFieldProgram['residentInputs'];
  scalarDiagnostics?: FieldDisplayScalarDiagnostics;
  wavePhaseDiagnostics?: FieldDisplayWavePhaseDiagnostics;
  contributions: FieldDisplayContributions;
}>;

/** The root's split into per-source terms at one point (docs/architecture.md#contributions). */
export type FieldDisplayContributions = Readonly<{
  /**
   * Defines `fp_contributions(world)` (root value plus one term per object, in order) and
   * `fp_contributionCount`; appended after `code` in query pipelines only, so no pixel shader compiles it.
   * Empty when `objects` is.
   */
  code: string;
  /** True: the terms plus what groups add as constants make the value. False: own values under a max/min/product/rss root. */
  additive: boolean;
  /** The root's method when it is a scalar group. */
  method: CombineMethod | null;
  /** Empty: this root has no split. */
  objects: readonly string[];
}>;

const linearMethods: readonly CombineMethod[] = ['sum', 'mean', 'subtract'];

/**
 * Linear roots descend through sum, mean and subtract groups, each term weighted by every ancestor's gain and
 * coefficient; any other operand is one term. Other scalar-group roots descend through every group and report
 * each operand's own value. Gains come from the parameter words, so value edits need no new code.
 */
function prepareContributions(
  instructions: readonly FieldProgramInstruction[],
  rootInstruction: number,
  bases: readonly number[],
  evaluation: readonly string[],
): FieldDisplayContributions {
  const root = instructions[rootInstruction],
    objects: string[] = [],
    terms: string[] = [];
  let method: CombineMethod | null = null,
    additive = true;
  if (root.kind === 'native-scalar' || root.kind === 'shape' || root.kind === 'resident-input') {
    objects.push(root.id);
    terms.push(`v${rootInstruction}`);
  } else if (root.kind === 'shape-influence') {
    objects.push(root.sourceObject);
    terms.push(`v${rootInstruction}`);
  } else if (root.kind === 'scalar-reducer') {
    method = root.method;
    additive = linearMethods.includes(root.method);
    const walk = (index: number, weights: readonly string[]): void => {
      const group = instructions[index] as Extract<FieldProgramInstruction, { kind: 'scalar-reducer' }>;
      group.operands.forEach((operand, i) => {
        const child = instructions[operand.instruction];
        if (child.kind === 'typed-zero') {
          return;
        }
        const coefficient =
          group.method === 'mean'
            ? `1.0/${group.operands.length}.0`
            : group.method === 'subtract' && i > 0
              ? '-1.0'
              : '1.0';
        const inner = additive ? [`${coefficient}*fp_f(${bases[index]}u)`, ...weights] : weights;
        if (child.kind === 'scalar-reducer' && (!additive || linearMethods.includes(child.method))) {
          walk(operand.instruction, inner);
          return;
        }
        objects.push(child.kind === 'shape-influence' ? child.sourceObject : child.id);
        terms.push(inner.reduce((term, weight) => `fp_modify(${term},${weight},0.0)`, `o${index}_${i}`));
      });
    };
    walk(rootInstruction, []);
  }
  if (!objects.length) {
    return Object.freeze({ code: '', additive, method, objects: Object.freeze([]) });
  }
  const code = `const fp_contributionCount=${objects.length}u;
struct FpContributions { value:FpValue, terms:array<FpValue,${objects.length}>, }
fn fp_contributions(world:vec2<f32>)->FpContributions {
  var result:FpContributions;
${evaluation.join('\n')}
${terms.map((term, slot) => `result.terms[${slot}u]=${term};`).join('\n')}
  result.value=v${rootInstruction};
  return result;
}`;
  return Object.freeze({ code, additive, method, objects: Object.freeze(objects) });
}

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
  const heat = prepareHeatReads(prepared, emission);
  const { program, bases, phases, inputBases, gridBytes, mirror, images } = emission;
  const words = emission.words.finish();
  const root = program.roots[rootIndex];
  const jobIndex = program.jobs.findIndex((job) => job.nativeRoot === rootIndex);
  const needed = instructionClosure(program.instructions, [root.instruction]);
  const leaves = Object.freeze(
    program.instructions.flatMap((instruction, index): FieldDisplayLeaf[] =>
      needed.has(index) &&
      (!('operands' in instruction) || instruction.kind === 'shape-influence') &&
      instruction.kind !== 'typed-zero'
        ? [
            Object.freeze({
              instruction: index,
              object: instruction.kind === 'shape-influence' ? instruction.sourceObject : instruction.id,
              kind: instruction.kind,
              parameterWordOffset: bases[index],
              ...(instruction.kind === 'native-scalar' ? { nativeFormula: instruction.formula } : {}),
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
                selection: member.selection,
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
  const mirrored = (forced: Iterable<number>): MirrorEmission | undefined =>
    mirror === undefined ? undefined : { table: mirror, images, forced: new Set(forced) };
  const evaluation = emitInstructions(
    program.instructions,
    needed,
    bases,
    phases,
    inputBases,
    false,
    true,
    mirrored([root.instruction]),
    heat.readers,
  );
  // The slots read every leaf on its own, which a mirrored art evaluation need not compute.
  const slotted =
    mirror === undefined
      ? evaluation
      : emitInstructions(
          program.instructions,
          needed,
          bases,
          phases,
          inputBases,
          false,
          true,
          mirrored([root.instruction, ...leaves.map((leaf) => leaf.instruction)]),
          heat.readers,
        );
  const art = emitInstructions(
    program.instructions,
    needed,
    bases,
    phases,
    inputBases,
    false,
    true,
    mirrored([root.instruction]),
    heat.readers,
    true,
  ).join('\n');
  const oscillates = program.instructions.some(
    (instruction, index) =>
      needed.has(index) &&
      instruction.kind === 'native-scalar' &&
      nativeWaveSwing(instruction.formula, 0, 'p') !== undefined,
  );
  // A leaf's local p is affine in world (fp_affine at base+5), so its turn per world unit is exact at any zoom.
  const artCode = `fn fp_frame_row(base:u32)->vec2<f32> { return vec2<f32>(fp_f(base),fp_f(base+1u)); }
fn fp_radial_turn(p:vec2<f32>,base:u32)->f32 {
  let r=length(p);
  if(r==0.0) { return max(length(fp_frame_row(base)),length(fp_frame_row(base+3u))); }
  return length(p.x/r*fp_frame_row(base)+p.y/r*fp_frame_row(base+3u));
}
const fp_artFilters=${oscillates};
fn fp_art_filtered(world:vec2<f32>)->FpValue {
${oscillates ? emitInstructions(program.instructions, needed, bases, phases, inputBases, true, true, mirrored([root.instruction]), heat.readers).join('\n') : ''}
  return ${oscillates ? `v${root.instruction}` : 'fp_art(world)'};
}`;
  const ownArtName = `fp_art_r${rootIndex}`;
  const ownArt = `const ${ownArtName}_filters=${oscillates};
fn ${ownArtName}(world:vec2<f32>)->FpValue {
${art}
  return v${root.instruction};
}
fn ${ownArtName}_filtered(world:vec2<f32>)->FpValue {
${oscillates ? emitInstructions(program.instructions, needed, bases, phases, inputBases, true, true, mirrored([root.instruction]), heat.readers).join('\n') : ''}
  return ${oscillates ? `v${root.instruction}` : `${ownArtName}(world)`};
}`;
  const lines = [...slotted];
  leaves.forEach((leaf, slot) => {
    const position = leaf.kind === 'native-scalar' ? `p${leaf.instruction}.components` : 'vec2<f32>(0.0)',
      positionValid = leaf.kind === 'native-scalar' ? `p${leaf.instruction}.valid` : '0u';
    lines.push(`result.leaves[${slot}u]=FpDisplayLeaf(v${leaf.instruction},${position},${positionValid});`);
  });
  lines.push(`result.value=v${root.instruction};`, 'return result;');
  // Gradient particles swirl around vortex leaves as in the prototype: tangent to the circle about the center,
  // gain times the Gaussian envelope times 1.4. The local frame maps world to the leaf's unit circle, so inverting
  // it gives the world offset; 0.015 is the prototype's 0.03 smoothing in the halved scene world.
  const swirl = program.instructions.flatMap((instruction, index) => {
    if (!needed.has(index) || instruction.kind !== 'native-scalar' || instruction.formula !== 'vortex') {
      return [];
    }
    const b = bases[index],
      a = (k: number) => `fp_f(${b + 5 + k}u)`;
    // A vortex's twin swirls as s·M·swirl at the pulled-back point.
    const one = (point: string, into: string) => [
      `{ let l=fp_affine(${point},${b + 5}u); let det=${a(0)}*${a(4)}-${a(1)}*${a(3)};`,
      `  if(l.valid!=0u && det!=0.0) {`,
      `    let p=l.components; let d=vec2<f32>(${a(4)}*p.x-${a(1)}*p.y,${a(0)}*p.y-${a(3)}*p.x)/det;`,
      `    ${into}+=vec2<f32>(-d.y,d.x)/(length(d)+0.015)*fp_f(${b}u)*exp(-dot(p,p))*1.4; } }`,
    ];
    if (mirror === undefined) {
      return one('world', 'swirl');
    }
    const k = `k${index}`;
    return [
      `for(var ${k}=0u;${k}<fp_u(${mirror}u);${k}++) { var twin=vec2<f32>(0.0);`,
      ...one(`fp_image_at(world,${mirror}u,${k})`, 'twin'),
      `  swirl+=fp_image_turn(twin,${mirror}u,${k}); }`,
    ];
  });
  const code = `${nativeInfluenceWgsl}\n${shapeFieldWgsl}\n${vectorWgsl}\n${complexComputeWgsl}\n${arithmeticWgsl}\n${bufferWgsl}
${samplesGrids(program.instructions, new Set(program.instructions.keys())) ? gridSampleWgsl : ''}
${shapeWarpLibrary(emission.usesWarp || heat.usesWarp)}${heat.functions}
struct FpDisplayLeaf { value:FpValue, nativePosition:vec2<f32>, nativePositionValid:u32, }
struct FpDisplayResult { value:FpValue, leaves:array<FpDisplayLeaf,${Math.max(1, leaves.length)}>, }
fn fp_display(world:vec2<f32>)->FpDisplayResult {
  var result:FpDisplayResult;
${lines.join('\n')}
}
fn fp_art(world:vec2<f32>)->FpValue {
${art}
  return v${root.instruction};
}
fn fp_swirl(world:vec2<f32>)->vec2<f32> {
  var swirl=vec2<f32>(0.0);
${swirl.join('\n')}
  return swirl;
}`;
  const descriptor = prepared.descriptors.find((entry) => entry.instruction === root.instruction);
  const instruction = program.instructions[root.instruction];
  return Object.freeze({
    code,
    artCode,
    ownArt,
    ownArtName,
    topologyKey: code,
    ...(prepared.descriptors.some(
      (entry) => needed.has(entry.instruction) && entry.kind === 'grid-sample' && entry.wet,
    ) && { masksDryLand: true as const }),
    ...(descriptor?.kind === 'grid-sample' && descriptor.wet
      ? { waterGridBase: bases[root.instruction] }
      : {}),
    ...(descriptor?.kind === 'grid-sample' && descriptor.ising
      ? { isingGridBase: bases[root.instruction] }
      : {}),
    ...(descriptor?.kind === 'grid-sample' && descriptor.quake
      ? { quakeGridBase: bases[root.instruction] }
      : {}),
    ...(descriptor?.kind === 'grid-sample' && descriptor.splash
      ? { splashGridBase: bases[root.instruction] }
      : {}),
    ...(descriptor?.kind === 'grid-sample' && descriptor.liquids
      ? { liquids: { base: bases[root.instruction], kind: descriptor.liquids } }
      : {}),
    ...(instruction.kind === 'shape' &&
    hasExactRings(instruction.shape) &&
    descriptor?.kind === 'shape' &&
    descriptor.exactDepth
      ? { exactRingShape: { shape: instruction.shape, base: bases[root.instruction] } }
      : {}),
    functionName: 'fp_display' as const,
    resultType: 'FpDisplayResult' as const,
    get params() {
      return words.slice();
    },
    inputBufferByteLength: heat.inputBytes,
    gridOutputBufferByteLength: gridBytes,
    ...(mirror === undefined ? {} : { mirror }),
    rootIndex,
    jobIndex,
    ...(scalarDiagnostics ? { scalarDiagnostics } : {}),
    ...(wavePhaseDiagnostics ? { wavePhaseDiagnostics } : {}),
    contributions: prepareContributions(program.instructions, root.instruction, bases, evaluation),
    root: Object.freeze({
      ...root,
      lattice: Object.freeze({ ...root.lattice }),
      nativeSelection: Object.freeze({ ...root.nativeSelection }),
      nativeOutput: Object.freeze({ ...root.nativeOutput }),
      closure: Object.freeze([...root.closure]),
    }),
    leaves,
    residentInputs: Object.freeze(
      prepared.residentInputs
        .filter((input) => needed.has(input.instruction))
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
