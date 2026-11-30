import { identityCompositionFrame, validateCompositionFrame, type CompositionFrame } from '../composition';
import { createCombiner, influenceSizeGain, shapeCombineMethods, type CombineMethod } from '../field';
import {
  nativeInfluenceIds,
  nativeWaveInfluenceIds,
  nativeInfluenceWaveTime,
  type NativeInfluenceId,
} from '../fields/native-influence';
import { shapeKinds, shapeOffsetIsExact, type BlendProfile, type ShapeKind } from '../fields/shape-field';
import { vectorVelocityKernels, type VectorVelocityKernel } from '../fields/vector-field';
import { copyEmitterProducer, type ComplexProducer, type EmitterProducer } from '../model/complex-field';
import { emitterTable, emitterTiming, type EmitterTable } from '../model/emitter';
import {
  fieldOutputUnits,
  fieldDocumentVersion,
  nativeSelection as nodeNativeSelection,
  validateScalarReduction,
  type FieldDocument,
  type FieldObjectDefinition,
  type GridFieldObject,
  type ShapeWarp,
} from '../model/field-document';
import {
  outputName,
  vectorReadingUnits,
  velocityReadings,
  type AmplitudeUnit,
  type FieldRef,
  type FieldSelection,
  type ScalarUnit,
  type VelocityReading,
} from '../model/field-output';
import {
  gridCellTransform,
  gridLattice,
  gridMediumRoles,
  gridOutputPlane,
  gridSolverRows,
  type GridEdges,
} from '../model/grid-field';
import type { Lattice } from '../model/lattice';
import type { VectorProjection } from '../model/quantity';
import { defaultShapeSoftness } from '../model/scalar-document';
import { mirrorImages, type MirrorImage } from '../model/symmetry';
import { emitterClocks } from './complex-plan';
import { emitterWindow, type EmitterHistory } from './emitter-history';
import type { SpatialRuntimeState } from './spatial-state';
import { drawnSpatialState, spatialStrength, spatialWorldFrames } from './spatial-state';

export type FieldNativeKind = 'scalar' | 'vector' | 'complex';
export type FieldInstructionOutput = Readonly<{
  nativeKind: FieldNativeKind;
  units: ScalarUnit | AmplitudeUnit;
}>;
export type FieldSelectionShape =
  | Readonly<{ kind: 'scalar'; output: 'value' | 'density' }>
  | Readonly<{ kind: 'scalar'; output: 'value'; projection: 'shape-influence' }>
  | Readonly<{ kind: 'scalar'; output: 'named'; name: string }>
  | Readonly<{ kind: 'vector'; output: 'named'; name: string }>
  | Readonly<{ kind: 'scalar'; output: 'named'; name: string; projection: VectorProjection }>
  | Readonly<{
      kind: 'scalar';
      output: 'amplitude';
      projection: 'density' | 'density-influence' | 'phase' | 'signed-amplitude';
    }>
  | Readonly<{ kind: 'scalar'; output: 'velocity'; projection: VectorProjection }>
  | Readonly<{ kind: 'vector'; output: 'velocity'; meaning: 'velocity' }>
  | Readonly<{ kind: 'complex'; output: 'amplitude' }>;
type VectorDerivativeSelection =
  | Readonly<{ kind: 'scalar'; output: 'named'; name: string; projection: 'divergence' | 'curl' }>
  | Readonly<{ kind: 'scalar'; output: 'velocity'; projection: 'divergence' | 'curl' }>;
const vectorDerivativeReadings = ['divergence', 'curl'] as const;
export type OrderedOperand = Readonly<{
  instruction: number;
  selection: FieldSelectionShape;
  /** Only signed-amplitude uses this numeric projection parameter. */
  referencePhase?: number;
  selectedOutput: FieldInstructionOutput;
}>;
type InstructionBase = Readonly<{ id: string; output: FieldInstructionOutput }>;

export type NativeScalarInstruction = InstructionBase &
  Readonly<{
    kind: 'native-scalar';
    formula: NativeInfluenceId;
  }>;
/** A shape leaf's signed depth; the shape is code, aspect and placement are parameter words. */
export type ShapeInstruction = InstructionBase &
  Readonly<{ kind: 'shape'; shape: ShapeKind; warpGroups?: readonly string[] }>;
/** A separate ordered scalar read of one shape leaf or completed world-group silhouette. */
export type ShapeInfluenceInstruction = InstructionBase &
  Readonly<{
    kind: 'shape-influence';
    sourceObject: string;
    emptyShape: boolean;
    operands: readonly [OrderedOperand];
  }>;
export type ResidentInputInstruction = InstructionBase &
  Readonly<{
    kind: 'resident-input';
    inputKind: 'painted' | 'custom';
    sampleLayout: 'authored-field' | 'common-lattice';
    outside: 'unavailable';
    /** Custom shader source is topology; painted data and scalar values are never embedded. */
    customCode?: string;
  }>;
export type VectorInstruction = InstructionBase & Readonly<{ kind: 'vector'; kernel: VectorVelocityKernel }>;
export type ComplexInstruction = InstructionBase &
  Readonly<{
    kind: 'complex';
    family: 'orbital' | 'complex-wave' | 'emitter';
    geometry?: 'plane' | 'radial';
    orbitalTermCount?: number;
  }>;
export type ScalarReducerInstruction = InstructionBase &
  Readonly<{
    kind: 'scalar-reducer';
    method: CombineMethod;
    /** The blend profile of a shape method or a blended Max/Min, which is code; its width is a parameter word. */
    profile?: BlendProfile;
    operands: readonly OrderedOperand[];
  }>;
export type CoherentReducerInstruction = InstructionBase &
  Readonly<{
    kind: 'coherent-amplitude-reducer';
    operands: readonly OrderedOperand[];
  }>;
export type IncoherentReducerInstruction = InstructionBase &
  Readonly<{
    kind: 'incoherent-density-reducer';
    operands: readonly OrderedOperand[];
  }>;
export type VelocitySumReducerInstruction = InstructionBase &
  Readonly<{
    kind: 'velocity-sum-reducer';
    operands: readonly OrderedOperand[];
  }>;
/** Reads a grid's published value from `gridOutputs`, reconstructed by component: B-spline of the coefficient plane for spline rows (unless the Look asks for Catmull-Rom), else Catmull-Rom of the nodes. */
export type GridSampleInstruction = InstructionBase &
  Readonly<{
    kind: 'grid-sample';
    /** The grid output it reads; a program holds one instruction per object and output (`instructionKey`). */
    selection: FieldSelectionShape;
    /** The bound input of the solver's mask role, evaluated per pixel; empty when unbound or disabled. */
    operands: readonly OrderedOperand[];
  }>;
/**
 * A Flow's divergence or curl by central differences of its velocity at ±`h` world units along each axis (half the
 * root lattice's spacing, a parameter word). The one operand is the Flow: a vector leaf, or its typed zero.
 */
export type VectorReadingInstruction = InstructionBase &
  Readonly<{
    kind: 'vector-reading';
    selection: VectorDerivativeSelection;
    h: number;
    operands: readonly OrderedOperand[];
  }>;
export type TypedZeroInstruction = InstructionBase &
  Readonly<{
    kind: 'typed-zero';
    nativeSelection: FieldSelectionShape;
  }>;

/** Organization nodes are walked for ancestry/order but deliberately have no instruction. */
export type FieldProgramInstruction =
  | NativeScalarInstruction
  | ShapeInstruction
  | ShapeInfluenceInstruction
  | ResidentInputInstruction
  | VectorInstruction
  | ComplexInstruction
  | ScalarReducerInstruction
  | CoherentReducerInstruction
  | IncoherentReducerInstruction
  | VelocitySumReducerInstruction
  | GridSampleInstruction
  | VectorReadingInstruction
  | TypedZeroInstruction;

export type FieldProgramRoot = Readonly<{
  instruction: number;
  object: string;
  nativeSelection: FieldSelectionShape;
  nativeOutput: FieldInstructionOutput;
  lattice: Lattice;
  /** Prefix in the root-major 16-byte component output buffer. */
  sampleOffset: number;
  sampleCount: number;
  /** Native result dependency closure. */
  closure: readonly number[];
}>;
export type RequestedFieldRef = Readonly<{ ref: FieldRef; lattice: Lattice }>;
export type FieldProgramRequest = Readonly<{
  nativeRoot: number;
  object: string;
  selection: FieldSelectionShape;
  /** Kept numeric and outside the root's shader/topology selection. */
  referencePhase?: number;
  outputUnits: ScalarUnit | AmplitudeUnit;
}>;
export type FieldProgramJob = Readonly<{
  nativeRoot: number;
  closure: readonly number[];
  lattice: Lattice;
  /** Prefix across job invocations, independent of native-root output spans. */
  invocationOffset: number;
  invocationCount: number;
}>;
/**
 * An object a running grid's medium role binds, evaluated at the grid's nodes by its medium pass; never a root, so it
 * adds no lattice job, published output or Auto frame. One entry per object, however many roles bind it.
 */
export type FieldProgramBoundEntry = Readonly<{
  object: string;
  instruction: number;
  closure: readonly number[];
}>;
export type OrderedFieldProgram = Readonly<{
  instructions: readonly FieldProgramInstruction[];
  /** Unique native component outputs; different effective n/lattice roots have prefix spans. */
  roots: readonly FieldProgramRoot[];
  /** Requested scalar/complex projections map to roots; no duplicate projected-output storage. */
  requests: readonly FieldProgramRequest[];
  jobs: readonly FieldProgramJob[];
  /** Every enabled grid's bound medium inputs in the scene. */
  bound: readonly FieldProgramBoundEntry[];
  /**
   * Exactly the union of job and bound closures: which instructions are packed and which custom sources run. The
   * generator executes each closure individually.
   */
  closure: readonly number[];
  /** Objects a merge removed (running state) that the program leaves out, with their subtrees, like disabled ones;
   * see `mergeDropped`. None when omitted. */
  removed?: readonly string[];
}>;

export type FieldNumericDescriptor =
  | Readonly<{
      instruction: number;
      id: string;
      kind: 'native-scalar';
      frame: CompositionFrame;
      time: number;
      wrappedWaveTime?: number;
      gain: number;
      offset: number;
      softness: number;
    }>
  | Readonly<{
      instruction: number;
      id: string;
      kind: 'shape';
      frame: CompositionFrame;
      gain: number;
      offset: number;
      /** Width over height; 1 for a circle, which has none. */
      aspect: number;
      warp?: Readonly<{ time: number; groups: readonly ShapeWarp[] }>;
      /** An uncombined exact signed-depth primitive in the accepted frame. */
      exactDepth?: true;
    }>
  | Readonly<{ instruction: number; id: string; kind: 'shape-influence'; softness: number }>
  | Readonly<{
      instruction: number;
      id: string;
      kind: 'painted';
      frame: CompositionFrame;
      gain: number;
      offset: number;
    }>
  | Readonly<{
      instruction: number;
      id: string;
      kind: 'custom';
      frame: CompositionFrame;
      time: number;
      gain: number;
      offset: number;
      softness: number;
    }>
  | Readonly<{
      instruction: number;
      id: string;
      kind: 'vector';
      frame: CompositionFrame;
      strength: number;
      scale: number;
      seed: number;
    }>
  | Readonly<{ instruction: number; id: string; kind: 'vector-reading' }>
  | Readonly<{
      instruction: number;
      id: string;
      kind: 'complex-orbital';
      frame: CompositionFrame;
      producer: Extract<ComplexProducer, { kind: 'orbital' }>;
      modelTime: number;
    }>
  | Readonly<{
      instruction: number;
      id: string;
      kind: 'complex-wave';
      frame: CompositionFrame;
      coefficient: readonly [number, number];
      wavenumber: number;
      angularFrequency: number;
      sceneTime: number;
    }>
  | Readonly<{
      instruction: number;
      id: string;
      kind: 'complex-emitter';
      frame: CompositionFrame;
      producer: EmitterProducer;
      sceneTime: number;
      /** The exact view's distance table, two words per node in `gridOutputs`; absent where no view point needs it. */
      table?: EmitterTablePlacement;
      /**
       * A moving emitter's recorded path: (age, x, y) per pose, newest first, at a word of `gridOutputs`. Absent where it
       * has stayed still. `fast`: some stretch moves at or above the wave speed.
       */
      history?: Readonly<{ wordOffset: number; samples: Float32Array; fast: boolean }>;
    }>
  | Readonly<{
      instruction: number;
      id: string;
      kind: 'scalar-reducer';
      frame: CompositionFrame;
      gain: number;
      offset: number;
      /** The blend width of a shape method or a blended Max/Min. */
      blendWidth?: number;
      /** The bound of `saturate`. */
      level?: number;
    }>
  | Readonly<{
      instruction: number;
      id: string;
      kind: 'coherent-amplitude-reducer' | 'incoherent-density-reducer';
      frame: CompositionFrame;
    }>
  | Readonly<{ instruction: number; id: string; kind: 'velocity-sum-reducer'; frame: CompositionFrame }>
  | Readonly<{
      instruction: number;
      id: string;
      kind: 'grid-sample';
      frame: CompositionFrame;
      /** Word offset of the output it reads in `gridOutputs` (`gridOutputPlane`). */
      wordOffset: number;
      /** 2 for a complex output, its components interleaved. */
      components: 1 | 2;
      nodes: readonly [number, number];
      edges: GridEdges;
      ising?: true;
      /** World position to cell coordinates, as `gridCellTransform` gives it. */
      toCell: readonly number[];
      /** The mask role's level, which its margin is measured from; 0 without a mask operand. */
      maskLevel: number;
      /** Word offset of the plane's B-spline coefficients (`GridSolverRow.spline`); absent for rows that publish none. */
      coefficientWord?: number;
      /** The row's own wet-depth plane (`GridSolverRow.wet`): where it falls below `threshold` the point is dry, a masked no value. */
      wet?: Readonly<{ word: number; surfaceWord: number; threshold: number }>;
    }>
  | Readonly<{ instruction: number; id: string; kind: 'typed-zero' }>;

export type ResidentInputBinding = Readonly<{ id: string; wordOffset: number; samples: number }>;
export type ResidentInputDescriptor = Readonly<{
  instruction: number;
  id: string;
  kind: 'painted' | 'custom';
  wordOffset: number;
  samples: number;
  dimensions: readonly [number, number];
  frame: CompositionFrame;
  reconstruction: 'component-bilinear';
  outside: 'unavailable';
}>;
export type PreparedFieldProgram = Readonly<{
  program: OrderedFieldProgram;
  descriptors: readonly FieldNumericDescriptor[];
  residentInputs: readonly ResidentInputDescriptor[];
  /** The mirror images of the document's symmetry, written as parameter words; none (empty or absent) without symmetry or in Painted. */
  images?: readonly MirrorImage[];
  heat?: ReadonlyMap<string, PreparedHeatBasis>;
}>;

/** A separate snapshot is used when the thermal sample differs from the live bound object. */
export type PreparedHeatSource = string | PreparedFieldProgram;
export type PreparedHeatBasis = Readonly<{
  held?: Readonly<{ source: PreparedHeatSource; level: number; scale: number }>;
  conductivity?: PreparedHeatSource;
  currentParent: CompositionFrame;
  appliedParent: CompositionFrame;
  footprint: readonly [number, number, number, number];
}>;

/** The accepted bound closure alone, with local instruction indexes and the prepared numerical payloads. */
export function captureFieldBound(
  prepared: PreparedFieldProgram,
  object: string,
): PreparedFieldProgram | undefined {
  const entry = prepared.program.bound.find((candidate) => candidate.object === object);
  if (!entry) {
    return undefined;
  }
  const indexes = new Map(entry.closure.map((index, local) => [index, local]));
  const instructions = entry.closure.map((index) => {
    const instruction = prepared.program.instructions[index];
    if (!('operands' in instruction)) {
      return instruction;
    }
    const operands = instruction.operands.map((operand) => ({
      ...operand,
      instruction: indexes.get(operand.instruction)!,
    }));
    return instruction.kind === 'shape-influence'
      ? { ...instruction, operands: [operands[0]] as const }
      : { ...instruction, operands };
  });
  const closure = instructions.map((_, index) => index);
  return {
    program: {
      instructions,
      roots: [],
      jobs: [],
      requests: [],
      bound: [{ object, instruction: indexes.get(entry.instruction)!, closure }],
      closure,
    },
    descriptors: prepared.descriptors.flatMap((descriptor) => {
      const index = indexes.get(descriptor.instruction);
      return index === undefined ? [] : [{ ...descriptor, instruction: index }];
    }),
    residentInputs: prepared.residentInputs.flatMap((input) => {
      const index = indexes.get(input.instruction);
      return index === undefined ? [] : [{ ...input, instruction: index }];
    }),
    ...(prepared.images ? { images: prepared.images } : {}),
  };
}

export type FieldScalarDiagnosticMember = Readonly<{
  object: string;
  instruction: number;
  selection: FieldSelectionShape;
  /** Scalar aggregate instructions, from selected root toward the leaf; no numeric gains copied. */
  groupInstructions: readonly number[];
}>;
export type FieldScalarDiagnosticMembership = Readonly<{
  program: OrderedFieldProgram;
  rootIndex: number;
}> &
  (
    | Readonly<{ eligible: true; members: readonly FieldScalarDiagnosticMember[] }>
    | Readonly<{ eligible: false; reason: string }>
  );

export type FieldWavePhaseDiagnosticMembership = Readonly<{
  program: OrderedFieldProgram;
  rootIndex: number;
  members: readonly Pick<FieldScalarDiagnosticMember, 'object' | 'instruction' | 'groupInstructions'>[];
}>;

/** Authored attribution membership, independent of numeric dependency/status closures. */
export function prepareFieldScalarDiagnostics(
  document: FieldDocument,
  admitted: ReadonlyMap<string, FieldObjectDefinition>,
  program: OrderedFieldProgram,
  rootIndex: number,
): FieldScalarDiagnosticMembership {
  assertAdmittedTree(document, admitted);
  if (!Number.isInteger(rootIndex) || rootIndex < 0 || rootIndex >= program.roots.length) {
    throw Error('Invalid scalar diagnostic root');
  }
  const root = program.roots[rootIndex];
  const unsupported = (reason: string): FieldScalarDiagnosticMembership =>
    Object.freeze({
      program,
      rootIndex,
      eligible: false,
      reason,
    });
  if (root.nativeOutput.nativeKind !== 'scalar') {
    return unsupported(
      `Source-color attribution requires a scalar influence output; '${root.object}' has ${root.nativeOutput.nativeKind} output`,
    );
  }
  const selected = admitted.get(root.object)!;
  const present = (node: FieldObjectDefinition): boolean =>
    node.enabled && !program.removed?.includes(node.id);
  const enabledAt = (node: FieldObjectDefinition, ancestorEnabled: boolean): boolean | undefined => {
    const enabled = ancestorEnabled && present(node);
    if (node === selected) {
      return enabled;
    }
    if (node.kind === 'group') {
      for (const child of node.children) {
        const found = enabledAt(child, enabled);
        if (found !== undefined) {
          return found;
        }
      }
    }
    return undefined;
  };
  const active = enabledAt(document.root, true);
  if (active === undefined) {
    throw Error('Scalar diagnostic root is outside the admitted document');
  }
  const members: FieldScalarDiagnosticMember[] = [];
  const instructionFor = (id: string, kind: FieldProgramInstruction['kind']): number => {
    const index = program.instructions.findIndex(
      (instruction) =>
        instruction.kind === kind &&
        (instruction.kind === 'shape-influence' ? instruction.sourceObject : instruction.id) === id,
    );
    if (index < 0 || program.instructions[index].kind !== kind) {
      throw Error(`Scalar diagnostic '${id}' does not match its program instruction`);
    }
    return index;
  };
  const visit = (
    node: FieldObjectDefinition,
    groups: readonly number[],
    selectedOutput?: FieldSelectionShape,
  ): string | undefined => {
    if (!present(node)) {
      return;
    }
    if (
      selectedOutput?.kind === 'scalar' &&
      selectedOutput.output === 'value' &&
      'projection' in selectedOutput &&
      selectedOutput.projection === 'shape-influence'
    ) {
      const instruction = instructionFor(node.id, 'shape-influence');
      members.push(
        Object.freeze({
          object: node.id,
          instruction,
          selection: selectedOutput,
          groupInstructions: Object.freeze([...groups]),
        }),
      );
      return;
    }
    if (node.kind === 'group') {
      if (node.aggregate && node.aggregate.kind !== 'scalar') {
        return `Source-color attribution is undefined for '${node.id}' (${node.aggregate.kind})`;
      }
      const path = node.aggregate === null ? groups : [...groups, instructionFor(node.id, 'scalar-reducer')];
      const reducer =
        node.aggregate === null
          ? undefined
          : (program.instructions[path[path.length - 1]!] as Extract<
              FieldProgramInstruction,
              { kind: 'scalar-reducer' }
            >);
      for (const child of node.children) {
        const read = reducer?.operands.find((operand) => {
          const instruction = program.instructions[operand.instruction];
          return (
            instruction.id === child.id ||
            (instruction.kind === 'shape-influence' && instruction.sourceObject === child.id)
          );
        })?.selection;
        const reason = visit(child, path, read);
        if (reason) {
          return reason;
        }
      }
      return;
    }
    if (node.kind === 'complex-field' && node.producer.kind === 'orbital') {
      const selection = selectedOutput;
      if (
        !selection ||
        selection.kind !== 'scalar' ||
        selection.output !== 'amplitude' ||
        selection.projection !== 'density-influence'
      ) {
        return `Source-color attribution requires the selected density-as-influence read for '${node.id}'`;
      }
      const instruction = instructionFor(node.id, 'complex');
      members.push(
        Object.freeze({
          object: node.id,
          instruction,
          selection,
          groupInstructions: Object.freeze([...groups]),
        }),
      );
      return;
    }
    if (node.kind !== 'field' || node.producer.kind !== 'influence') {
      const family = node.kind === 'field' ? node.producer.kind : node.kind;
      return `Source-color attribution is undefined for '${node.id}' (${family})`;
    }
    const instruction = instructionFor(
      node.id,
      node.producer.formula === 'custom' ? 'resident-input' : 'native-scalar',
    );
    const selection =
      selectedOutput ?? toSelectionShape({ ...nodeNativeSelection(node), object: node.id } as FieldRef).shape;
    members.push(
      Object.freeze({
        object: node.id,
        instruction,
        selection,
        groupInstructions: Object.freeze([...groups]),
      }),
    );
  };
  const rootRead =
    root.nativeSelection.kind === 'scalar' &&
    root.nativeSelection.output === 'value' &&
    'projection' in root.nativeSelection &&
    root.nativeSelection.projection === 'shape-influence'
      ? root.nativeSelection
      : undefined;
  const reason = active ? visit(selected, [], rootRead) : undefined;
  return reason
    ? unsupported(reason)
    : Object.freeze({
        program,
        rootIndex,
        eligible: true,
        members: Object.freeze(members),
      });
}

/** Enabled native wave leaves that belong to this selected scalar root. */
export function prepareFieldWavePhaseDiagnostics(
  document: FieldDocument,
  admitted: ReadonlyMap<string, FieldObjectDefinition>,
  program: OrderedFieldProgram,
  rootIndex: number,
): FieldWavePhaseDiagnosticMembership {
  assertAdmittedTree(document, admitted);
  if (!Number.isInteger(rootIndex) || rootIndex < 0 || rootIndex >= program.roots.length) {
    throw Error('Invalid wave phase diagnostic root');
  }
  const root = program.roots[rootIndex];
  if (root.nativeOutput.nativeKind !== 'scalar') {
    throw Error(
      `Wave phase diagnostics require a scalar root; '${root.object}' is ${root.nativeOutput.nativeKind}`,
    );
  }
  const selected = admitted.get(root.object);
  if (!selected) {
    throw Error('Wave phase diagnostic root is outside the admitted document');
  }
  const present = (node: FieldObjectDefinition): boolean =>
    node.enabled && !program.removed?.includes(node.id);
  const enabledAt = (node: FieldObjectDefinition, inherited: boolean): boolean | undefined => {
    const enabled = inherited && present(node);
    if (node === selected) {
      return enabled;
    }
    if (node.kind === 'group') {
      for (const child of node.children) {
        const found = enabledAt(child, enabled);
        if (found !== undefined) {
          return found;
        }
      }
    }
    return undefined;
  };
  const selectedEnabled = enabledAt(document.root, true);
  if (selectedEnabled === undefined) {
    throw Error('Wave phase diagnostic root is outside the admitted document');
  }
  const members: Pick<FieldScalarDiagnosticMember, 'object' | 'instruction' | 'groupInstructions'>[] = [];
  const instructionFor = (id: string, kind: FieldProgramInstruction['kind']): number => {
    const instruction = program.instructions.findIndex((candidate) => candidate.id === id);
    if (instruction < 0 || program.instructions[instruction].kind !== kind) {
      throw Error(`Wave phase diagnostic '${id}' does not match its program instruction`);
    }
    return instruction;
  };
  const visit = (node: FieldObjectDefinition, groups: readonly number[]): void => {
    if (!present(node)) {
      return;
    }
    if (node.kind === 'group') {
      if (node.aggregate && node.aggregate.kind !== 'scalar') {
        return;
      }
      const path = node.aggregate ? [...groups, instructionFor(node.id, 'scalar-reducer')] : groups;
      node.children.forEach((child) => visit(child, path));
      return;
    }
    const producer = node.kind === 'field' ? node.producer : undefined;
    if (
      producer?.kind === 'influence' &&
      nativeWaveInfluenceIds.some((formula) => formula === producer.formula)
    ) {
      members.push({
        object: node.id,
        instruction: instructionFor(node.id, 'native-scalar'),
        groupInstructions: [...groups],
      });
    }
  };
  if (selectedEnabled) {
    visit(selected, []);
  }
  return Object.freeze({
    program,
    rootIndex,
    members: Object.freeze(
      members.map((member) =>
        Object.freeze({ ...member, groupInstructions: Object.freeze([...member.groupInstructions]) }),
      ),
    ),
  });
}

/** Reducers whose result is unchanged by an operand of exactly zero. */
const zeroIdentityMethods: readonly CombineMethod[] = ['sum', 'saturate', 'subtract', 'rss', 'strongest'];

/**
 * Which of `removed` (a merge's running state, `removedObjects`) the program leaves out, with their subtree, like a
 * disabled object. A source under a reducer where zero is the identity stays: it packs zero strength
 * (`spatialStrength`), so a merge changes parameter words and never the shader. Under mean, product, min, max or a
 * shape method a zero operand would change the answer, so it stays out and the program recompiles.
 */
function mergeDropped(document: FieldDocument, removed: ReadonlySet<string>): ReadonlySet<string> {
  const dropped = new Set<string>();
  const visit = (node: FieldObjectDefinition, parent: FieldObjectDefinition | undefined): void => {
    if (removed.has(node.id)) {
      const zeroed =
        node.kind === 'field' &&
        parent?.kind === 'group' &&
        parent.aggregate?.kind === 'scalar' &&
        zeroIdentityMethods.includes(parent.aggregate.method);
      if (!zeroed) {
        dropped.add(node.id);
      }
    }
    if (node.kind === 'group') {
      node.children.forEach((child) => visit(child, node));
    }
  };
  visit(document.root, undefined);
  return dropped;
}

/** Roots with unequal n/lattice remain separate spans and share only identical native output requests. */
export function createOrderedFieldProgram(
  document: FieldDocument,
  admittedFieldDocument: ReadonlyMap<string, FieldObjectDefinition>,
  requestedFieldRefs: readonly RequestedFieldRef[],
  removedByMerge: ReadonlySet<string> = new Set(),
  frozenMedium?: ReadonlySet<string>,
): OrderedFieldProgram {
  assertAdmittedTree(document, admittedFieldDocument);
  const removed = mergeDropped(document, removedByMerge);
  if (!Array.isArray(requestedFieldRefs)) {
    throw Error('Requested field references must be an array');
  }
  const ancestors = new Map<string, readonly string[]>(),
    enabled = new Map<string, boolean>();
  const present = (node: FieldObjectDefinition): boolean => node.enabled && !removed.has(node.id);
  const collect = (node: FieldObjectDefinition, parentEnabled: boolean, parents: readonly string[]): void => {
    ancestors.set(node.id, parents);
    enabled.set(node.id, parentEnabled && present(node));
    if (node.kind === 'group') {
      node.children.forEach((child) => collect(child, parentEnabled && present(node), [...parents, node.id]));
    }
  };
  collect(document.root, true, []);

  const requested = requestedFieldRefs.map((item) => {
    if (!item || !item.ref) {
      throw Error('Requested field root requires a field reference');
    }
    const { ref, lattice } = item;
    const selection = toSelectionShape(ref);
    const units = fieldOutputUnits(admittedFieldDocument, ref);
    validateLattice(lattice, `Requested root '${ref.object}' lattice`);
    return {
      object: ref.object,
      selection: selection.shape,
      ...(selection.referencePhase === undefined ? {} : { referencePhase: selection.referencePhase }),
      outputUnits: units,
      lattice: { ...lattice },
    };
  });
  const instructions: FieldProgramInstruction[] = [],
    instructionById = new Map<string, number>();
  const push = (instruction: FieldProgramInstruction): number => {
    const prior = instructionById.get(instructionKey(instruction));
    if (prior !== undefined) {
      return prior;
    }
    const index = instructions.length;
    instructions.push(Object.freeze(instruction));
    instructionById.set(instructionKey(instruction), index);
    return index;
  };
  const nativeInfo = (
    node: FieldObjectDefinition,
  ): Readonly<{ selection: FieldSelectionShape; output: FieldInstructionOutput }> => {
    const selection = nativeSelectionForNode(node);
    if (!selection) {
      throw Error(`Organization group '${node.id}' has no native output`);
    }
    const units = fieldOutputUnits(admittedFieldDocument, nativeRef(selection, node.id));
    return { selection, output: { nativeKind: selectionKind(selection), units } };
  };
  const typedZero = (node: FieldObjectDefinition): number => {
    const existing = instructionById.get(node.id);
    if (existing !== undefined) {
      return existing;
    }
    const info = nativeInfo(node);
    return push({ id: node.id, kind: 'typed-zero', nativeSelection: info.selection, output: info.output });
  };
  const shapeInfluence = (node: FieldObjectDefinition, source: number): number => {
    const sourceSelection = nativeSelection(instructions[source]),
      key = `\u0000shape-influence:${node.id}`,
      output = { nativeKind: 'scalar' as const, units: 'dimensionless' as const };
    return push({
      id: key,
      kind: 'shape-influence',
      sourceObject: node.id,
      emptyShape: containsNoShape(instructions[source]),
      operands: [
        {
          instruction: source,
          selection: sourceSelection,
          selectedOutput: instructions[source].output,
        },
      ],
      output,
    });
  };
  const sampling = new Set<string>();
  /**
   * A grid role's bound input, undefined when unbound or disabled. Every role obeys the rules of Medium and initial
   * inputs (field-experiments.md#grid-foundation): the document validates the binding, and this
   * refuses an enabled grid's output in its closure (its own would be a same-time cycle, another's a frame old).
   */
  const emitInput = (node: GridFieldObject, role: string): number | undefined => {
    const input = node.grid.inputs[role];
    if (!input) {
      return undefined;
    }
    const target = admittedFieldDocument.get(input.object)!;
    if (sampling.has(node.id)) {
      throw Error(`Grid '${node.id}' ${role} input depends on the grid's own output`);
    }
    sampling.add(node.id);
    const at = enabled.get(target.id) ? emit(target) : undefined;
    sampling.delete(node.id);
    const closure = at === undefined ? [] : instructionClosure(at, instructions);
    if (closure.some((i) => instructions[i].id === node.id)) {
      throw Error(`Grid '${node.id}' ${role} input depends on the grid's own output`);
    }
    if (closure.some((i) => instructions[i].kind === 'grid-sample')) {
      throw Error(`Grid '${node.id}' ${role} input depends on a grid's output`);
    }
    return at;
  };
  /** Bound medium entries by object id. */
  const bound = new Map<string, number>();
  /** A grid's output read where `selection` asks: one instruction per object and output. */
  const emitGrid = (node: GridFieldObject, selection: FieldSelectionShape): number => {
    // A projected request (the phase or density of the lock-in amplitude) reads the native output it projects.
    const published = gridSolverRows[node.grid.solver].outputs.find(
      (item) => outputName(item.selection) === outputName(selection),
    );
    if (!published) {
      throw Error(`Grid '${node.id}' publishes no ${outputName(selection)} output`);
    }
    const native = toSelectionShape({ ...published.selection, object: node.id } as FieldRef).shape;
    const existing = instructionById.get(gridInstructionKey(node.id, outputName(selection)));
    if (existing !== undefined) {
      return existing;
    }
    const role = gridSolverRows[node.grid.solver].mask,
      mask = role === undefined ? undefined : emitInput(node, role);
    const operands: OrderedOperand[] = [];
    if (mask !== undefined) {
      operands.push({
        instruction: mask,
        selection: { kind: 'scalar', output: 'value' },
        selectedOutput: instructions[mask].output,
      });
    }
    return push({
      id: node.id,
      kind: 'grid-sample',
      selection: native,
      operands,
      output: {
        nativeKind: native.kind,
        units: fieldOutputUnits(admittedFieldDocument, nativeRef(native, node.id)),
      },
    });
  };
  const emit = (
    node: FieldObjectDefinition,
    ancestorEnabled = true,
    selected?: FieldSelectionShape,
  ): number | undefined => {
    if (!ancestorEnabled || !present(node)) {
      return undefined;
    }
    if (
      selected?.kind === 'scalar' &&
      selected.output === 'value' &&
      'projection' in selected &&
      selected.projection === 'shape-influence'
    ) {
      const raw = emit(node, ancestorEnabled, nativeSelectionForNode(node));
      return raw === undefined ? undefined : shapeInfluence(node, raw);
    }
    if (node.kind === 'field') {
      const output = nativeInfo(node).output;
      if (node.producer.kind === 'painted') {
        return push({
          id: node.id,
          kind: 'resident-input',
          inputKind: 'painted',
          sampleLayout: 'authored-field',
          outside: 'unavailable',
          output,
        });
      }
      if (node.producer.kind === 'shape') {
        const warpGroups = ancestors.get(node.id)?.filter((id) => {
          const ancestor = admittedFieldDocument.get(id);
          return (
            ancestor?.kind === 'group' && ancestor.aggregate?.kind === 'scalar' && ancestor.aggregate.warp
          );
        });
        return push({
          id: node.id,
          kind: 'shape',
          shape: node.producer.shape,
          ...(warpGroups?.length ? { warpGroups } : {}),
          output,
        });
      }
      if (node.producer.formula === 'custom') {
        return push({
          id: node.id,
          kind: 'resident-input',
          inputKind: 'custom',
          sampleLayout: 'common-lattice',
          outside: 'unavailable',
          customCode: node.producer.code,
          output,
        });
      }
      if (!(nativeInfluenceIds as readonly string[]).includes(node.producer.formula)) {
        throw Error(`Unsupported native influence '${node.producer.formula}'`);
      }
      return push({
        id: node.id,
        kind: 'native-scalar',
        formula: node.producer.formula as NativeInfluenceId,
        output,
      });
    }
    if (node.kind === 'vector-field') {
      return push({
        id: node.id,
        kind: 'vector',
        kernel: node.producer.kernel,
        output: nativeInfo(node).output,
      });
    }
    if (node.kind === 'complex-field') {
      return push({
        id: node.id,
        kind: 'complex',
        family: node.producer.kind,
        ...(node.producer.kind === 'orbital'
          ? { orbitalTermCount: node.producer.terms.length }
          : node.producer.kind === 'complex-wave'
            ? { geometry: node.producer.geometry }
            : {}),
        output: nativeInfo(node).output,
      });
    }
    if (node.kind === 'grid') {
      return emitGrid(node, selected ?? nativeSelectionForNode(node)!);
    }

    const aggregate = node.aggregate;
    const operands: OrderedOperand[] = [];
    let firstDropped = false;
    for (let childIndex = 0; childIndex < node.children.length; childIndex++) {
      const child = node.children[childIndex];
      let childInstruction: number | undefined;
      if (present(child)) {
        const chosen = aggregate?.childOutputs?.[child.id];
        childInstruction = emit(
          child,
          ancestorEnabled && present(node),
          chosen && toSelectionShape({ ...chosen, object: child.id } as FieldRef).shape,
        );
      } else if (aggregate?.kind === 'scalar' && aggregate.method === 'subtract' && childIndex === 0) {
        childInstruction = typedZero(child);
      }
      // A group with no shape drops out as a disabled child does; an invalid operand would blank its parent, since
      // validity ANDs through every reducer. Its own reducer stays, so a view of it reads no valid samples.
      if (childInstruction !== undefined && containsNoShape(instructions[childInstruction])) {
        childInstruction = undefined;
      }
      if (childIndex === 0 && childInstruction === undefined) {
        firstDropped = true;
      }
      if (aggregate && childInstruction !== undefined) {
        const selection = aggregate.childOutputs?.[child.id] ?? nativeSelectionOf(child);
        if (!selection) {
          throw Error(`Organization group '${child.id}' cannot be an arithmetic operand`);
        }
        const shape = toSelectionShape({ ...selection, object: child.id } as FieldRef);
        const selectedUnits = fieldOutputUnits(admittedFieldDocument, {
          ...selection,
          object: child.id,
        } as FieldRef);
        operands.push({
          instruction: childInstruction,
          selection: shape.shape,
          ...(shape.referencePhase === undefined ? {} : { referencePhase: shape.referencePhase }),
          selectedOutput: { nativeKind: shapeSelectionKind(shape.shape), units: selectedUnits },
        });
      }
    }
    if (!aggregate) {
      return undefined;
    }
    const output = nativeInfo(node).output;
    if (aggregate.kind === 'scalar') {
      createCombiner(aggregate.method, { blend: aggregate.blend, level: aggregate.level });
      return push({
        id: node.id,
        kind: 'scalar-reducer',
        method: aggregate.method,
        ...(aggregate.blend ? { profile: aggregate.blend.profile } : {}),
        // Cut without its first child has nothing to cut from.
        operands: aggregate.method === 'cut' && firstDropped ? [] : operands,
        output,
      });
    }
    if (aggregate.kind === 'coherent-amplitude') {
      return push({ id: node.id, kind: 'coherent-amplitude-reducer', operands, output });
    }
    if (aggregate.kind === 'velocity-sum') {
      return push({ id: node.id, kind: 'velocity-sum-reducer', operands, output });
    }
    return push({ id: node.id, kind: 'incoherent-density-reducer', operands, output });
  };

  const emitTree = (node: FieldObjectDefinition, ancestorEnabled = true): void => {
    if (!ancestorEnabled || !present(node)) {
      return;
    }
    if (node.kind === 'group' && node.aggregate === null) {
      node.children.forEach((child) => emitTree(child, true));
    } else if (node.kind !== 'grid') {
      // A grid steps in its session adapter; only a request or an operand reads it.
      emit(node, true);
    }
  };
  emitTree(document.root);
  // While a grid runs, its medium pass evaluates each bound role at its world-space nodes.
  for (const node of admittedFieldDocument.values()) {
    if (node.kind === 'grid' && enabled.get(node.id) && !frozenMedium?.has(node.id)) {
      for (const role of gridMediumRoles(node.grid.solver)) {
        const at = emitInput(node, role.key);
        if (at !== undefined) {
          bound.set(instructions[at].id, at);
        }
      }
    }
  }
  const getOrEmitZero = (id: string, selection: FieldSelectionShape): number => {
    const node = admittedFieldDocument.get(id);
    if (!node) {
      throw Error(`Requested field '${id}' is not admitted`);
    }
    if (node.kind === 'grid' && enabled.get(id)) {
      // An enabled grid is never a typed zero; a request reads the output it names.
      return emitGrid(node, selection);
    }
    const raw = instructionById.get(id) ?? typedZero(node);
    return selection.kind === 'scalar' &&
      selection.output === 'value' &&
      'projection' in selection &&
      selection.projection === 'shape-influence'
      ? shapeInfluence(node, raw)
      : raw;
  };

  const roots: FieldProgramRoot[] = [],
    requests: FieldProgramRequest[] = [],
    rootByKey = new Map<string, number>();
  let outputOffset = 0;
  for (const item of requested) {
    let instruction = getOrEmitZero(item.object, item.selection);
    if (
      item.selection.kind === 'scalar' &&
      (item.selection.output === 'velocity' ||
        (item.selection.output === 'named' && 'projection' in item.selection)) &&
      'projection' in item.selection &&
      item.selection.projection !== 'magnitude' &&
      item.selection.projection !== 'direction'
    ) {
      // Half the lattice spacing, so art, lattice and probes of one view difference at one step.
      const h = item.lattice.h / 2;
      instruction = push({
        id: item.object,
        kind: 'vector-reading',
        selection: item.selection as VectorDerivativeSelection,
        h,
        operands: [
          {
            instruction,
            selection:
              item.selection.output === 'velocity'
                ? { kind: 'vector', output: 'velocity', meaning: 'velocity' }
                : { kind: 'vector', output: 'named', name: item.selection.name },
            selectedOutput: instructions[instruction].output,
          },
        ],
        output: {
          nativeKind: 'scalar',
          units: vectorReadingUnits(instructions[instruction].output.units, item.selection.projection),
        },
      });
    }
    const native = instructions[instruction];
    const selection = nativeSelection(native),
      output = native.output;
    const key = JSON.stringify([item.object, selection, output, item.lattice]);
    let rootIndex = rootByKey.get(key);
    if (rootIndex === undefined) {
      const sampleCount = item.lattice.nx * item.lattice.ny;
      rootIndex = roots.length;
      rootByKey.set(key, rootIndex);
      roots.push({
        instruction,
        object: item.object,
        nativeSelection: selection,
        nativeOutput: output,
        lattice: item.lattice,
        sampleOffset: outputOffset,
        sampleCount,
        closure: instructionClosure(instruction, instructions),
      });
      outputOffset += sampleCount;
    }
    requests.push({
      nativeRoot: rootIndex,
      object: item.object,
      selection: item.selection,
      ...(item.referencePhase === undefined ? {} : { referencePhase: item.referencePhase }),
      outputUnits: item.outputUnits,
    });
  }

  const jobs: FieldProgramJob[] = roots.map((root, nativeRoot) => ({
    nativeRoot,
    closure: [...root.closure],
    lattice: { ...root.lattice },
    invocationOffset: 0,
    invocationCount: root.sampleCount,
  }));
  let invocationOffset = 0;
  for (let i = 0; i < jobs.length; i++) {
    const job = jobs[i];
    jobs[i] = { ...job, invocationOffset };
    invocationOffset += job.invocationCount;
    if (!Number.isSafeInteger(invocationOffset)) {
      throw Error('Field program invocation span exceeds safe integer range');
    }
  }
  const boundEntries = [...bound].map(([object, instruction]) =>
    Object.freeze({
      object,
      instruction,
      closure: Object.freeze(instructionClosure(instruction, instructions)),
    }),
  );
  const closure = [...new Set([...jobs, ...boundEntries].flatMap((entry) => entry.closure))].toSorted(
    (a, b) => a - b,
  );
  const result: OrderedFieldProgram = Object.freeze({
    removed: Object.freeze([...removed]),
    instructions: Object.freeze(instructions),
    roots: Object.freeze(
      roots.map((root) =>
        Object.freeze({
          ...root,
          lattice: Object.freeze({ ...root.lattice }),
          closure: Object.freeze([...root.closure]),
        }),
      ),
    ),
    requests: Object.freeze(requests.map((request) => Object.freeze(request))),
    jobs: Object.freeze(
      jobs.map((job) =>
        Object.freeze({
          ...job,
          lattice: Object.freeze({ ...job.lattice }),
          closure: Object.freeze([...job.closure]),
        }),
      ),
    ),
    bound: Object.freeze(boundEntries),
    closure: Object.freeze(closure),
  });
  validateOrderedFieldProgram(result, admittedFieldDocument);
  return result;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

const admittedScalarUnits: readonly ScalarUnit[] = [
  'dimensionless',
  'a0^-3/2',
  'a0^-3',
  'radian',
  'world/scene-second',
  '1/scene-second',
  'world',
];
const admittedAmplitudeUnits: readonly AmplitudeUnit[] = ['dimensionless', 'a0^-3/2'];
function validInstructionOutput(value: unknown): value is FieldInstructionOutput {
  if (!isRecord(value) || !['scalar', 'vector', 'complex'].includes(String(value.nativeKind))) {
    return false;
  }
  return value.nativeKind === 'complex'
    ? admittedAmplitudeUnits.includes(value.units as AmplitudeUnit)
    : admittedScalarUnits.includes(value.units as ScalarUnit);
}
function validNamed(value: Record<string, unknown>): boolean {
  return (
    value.output === 'named' &&
    typeof value.name === 'string' &&
    value.name !== '' &&
    (value.projection === undefined ||
      (value.kind === 'scalar' &&
        (velocityReadings.some((reading) => reading === value.projection) ||
          value.projection === 'direction')))
  );
}
function validSelection(value: unknown): value is FieldSelectionShape {
  if (!isRecord(value)) {
    return false;
  }
  if (value.kind === 'scalar') {
    return (
      ((value.output === 'value' || value.output === 'density') && value.projection === undefined) ||
      (value.output === 'value' && value.projection === 'shape-influence') ||
      validNamed(value) ||
      (value.output === 'amplitude' &&
        ['density', 'density-influence', 'phase', 'signed-amplitude'].includes(String(value.projection))) ||
      (value.output === 'velocity' &&
        (velocityReadings.some((reading) => reading === value.projection) ||
          value.projection === 'direction'))
    );
  }
  if (value.kind === 'vector') {
    return (value.output === 'velocity' && value.meaning === 'velocity') || validNamed(value);
  }
  return value.kind === 'complex' && value.output === 'amplitude';
}
function sameSelection(a: FieldSelectionShape, b: FieldSelectionShape): boolean {
  if (a.kind !== b.kind || a.output !== b.output) {
    return false;
  }
  if (a.output === 'named' || b.output === 'named') {
    return outputName(a) === outputName(b);
  }
  if (a.kind === 'vector' && b.kind === 'vector') {
    return a.meaning === b.meaning;
  }
  return ('projection' in a ? a.projection : undefined) === ('projection' in b ? b.projection : undefined);
}
/** A shape group without operands: empty, or a Cut without its first child. */
export function containsNoShape(instruction: FieldProgramInstruction): boolean {
  return (
    (instruction.kind === 'scalar-reducer' &&
      (shapeCombineMethods as readonly CombineMethod[]).includes(instruction.method) &&
      !instruction.operands.length) ||
    (instruction.kind === 'shape-influence' && instruction.emptyShape)
  );
}
function sameOutput(a: FieldInstructionOutput, b: FieldInstructionOutput): boolean {
  return a.nativeKind === b.nativeKind && a.units === b.units;
}
function nativeSelection(instruction: FieldProgramInstruction): FieldSelectionShape {
  if (instruction.kind === 'typed-zero') {
    return instruction.nativeSelection;
  }
  if (instruction.kind === 'grid-sample' || instruction.kind === 'vector-reading') {
    return instruction.selection;
  }
  if (instruction.kind === 'shape-influence') {
    return { kind: 'scalar', output: 'value', projection: 'shape-influence' };
  }
  if (
    instruction.kind === 'native-scalar' ||
    instruction.kind === 'shape' ||
    instruction.kind === 'resident-input' ||
    instruction.kind === 'scalar-reducer'
  ) {
    return { kind: 'scalar', output: 'value' };
  }
  if (instruction.kind === 'vector') {
    return { kind: 'vector', output: 'velocity', meaning: 'velocity' };
  }
  if (instruction.kind === 'velocity-sum-reducer') {
    return { kind: 'vector', output: 'velocity', meaning: 'velocity' };
  }
  if (instruction.kind === 'complex' || instruction.kind === 'coherent-amplitude-reducer') {
    return { kind: 'complex', output: 'amplitude' };
  }
  return { kind: 'scalar', output: 'density' };
}
function projectedOutput(
  native: FieldSelectionShape,
  output: FieldInstructionOutput,
  requested: FieldSelectionShape,
): FieldInstructionOutput | undefined {
  if (sameSelection(native, requested)) {
    return output;
  }
  if (
    native.kind === 'scalar' &&
    native.output === 'value' &&
    requested.kind === 'scalar' &&
    requested.output === 'value' &&
    'projection' in requested &&
    requested.projection === 'shape-influence' &&
    output.units === 'world'
  ) {
    return { nativeKind: 'scalar', units: 'dimensionless' };
  }
  if (
    native.kind === 'vector' &&
    requested.kind === 'scalar' &&
    ((native.output === 'velocity' &&
      requested.output === 'velocity' &&
      (requested.projection === 'magnitude' || requested.projection === 'direction')) ||
      (native.output === 'named' &&
        requested.output === 'named' &&
        outputName(native) === outputName(requested) &&
        'projection' in requested &&
        (requested.projection === 'magnitude' || requested.projection === 'direction')))
  ) {
    return {
      nativeKind: 'scalar',
      units:
        requested.projection === 'magnitude'
          ? output.units
          : vectorReadingUnits(output.units, requested.projection),
    };
  }
  if (native.kind === 'complex' && requested.kind === 'scalar' && requested.output === 'amplitude') {
    if (requested.projection === 'phase') {
      return { nativeKind: 'scalar', units: 'radian' };
    }
    if (requested.projection === 'signed-amplitude') {
      return { nativeKind: 'scalar', units: output.units };
    }
    if (requested.projection === 'density') {
      return { nativeKind: 'scalar', units: output.units === 'a0^-3/2' ? 'a0^-3' : 'dimensionless' };
    }
    if (requested.projection === 'density-influence' && output.units === 'a0^-3/2') {
      return { nativeKind: 'scalar', units: 'dimensionless' };
    }
  }
  return undefined;
}
function validateOperands(
  instruction: FieldProgramInstruction & { operands: readonly OrderedOperand[] },
  at: number,
  instructions: readonly FieldProgramInstruction[],
  requiredKind: FieldNativeKind,
  requiredUnits: ScalarUnit | AmplitudeUnit,
): void {
  for (const operand of instruction.operands) {
    if (
      !Number.isInteger(operand.instruction) ||
      operand.instruction < 0 ||
      operand.instruction >= at ||
      !validSelection(operand.selection) ||
      !validInstructionOutput(operand.selectedOutput)
    ) {
      throw Error(`Invalid ordered operand in '${instruction.id}'`);
    }
    const source = instructions[operand.instruction];
    const selected = projectedOutput(nativeSelection(source), source.output, operand.selection);
    if (
      !selected ||
      !sameOutput(selected, operand.selectedOutput) ||
      selected.nativeKind !== requiredKind ||
      selected.units !== requiredUnits
    ) {
      throw Error(`Incompatible ordered operand in '${instruction.id}'`);
    }
    if (
      operand.selection.kind === 'scalar' &&
      operand.selection.output === 'amplitude' &&
      operand.selection.projection === 'signed-amplitude'
    ) {
      if (typeof operand.referencePhase !== 'number' || !Number.isFinite(operand.referencePhase)) {
        throw Error(`Signed-amplitude operand in '${instruction.id}' requires finite reference phase`);
      }
    } else if (operand.referencePhase !== undefined) {
      throw Error(`Unexpected reference phase in '${instruction.id}'`);
    }
  }
}
function validateIndexList(
  entries: readonly number[],
  instructions: readonly FieldProgramInstruction[],
  required: readonly number[] = [],
): Set<number> {
  if (!Array.isArray(entries)) {
    throw Error('Instruction closure must be an array');
  }
  const closure = new Set<number>();
  let prior = -1;
  for (const index of entries) {
    if (!Number.isInteger(index) || index <= prior || index < 0 || index >= instructions.length) {
      throw Error('Closure indices must be unique, in-range, and ordered');
    }
    closure.add(index);
    prior = index;
  }
  for (const index of required) {
    if (!closure.has(index)) {
      throw Error('Closure omits its required native output');
    }
  }
  for (const index of closure) {
    const instruction = instructions[index];
    if ('operands' in instruction) {
      for (const operand of instruction.operands) {
        if (!closure.has(operand.instruction)) {
          throw Error(`Closure omits dependency of '${instruction.id}'`);
        }
      }
    }
  }
  return closure;
}
function admittedRef(selection: FieldSelectionShape, object: string): FieldRef {
  if (selection.output === 'named') {
    return { ...selection, object };
  }
  if (selection.output === 'velocity') {
    return selection.kind === 'scalar'
      ? { object, output: 'velocity', derive: [{ op: selection.projection }] }
      : { object, output: 'velocity', meaning: 'velocity' };
  }
  if (selection.output === 'amplitude') {
    if (selection.kind === 'complex') {
      return { object, output: 'amplitude' };
    }
    return {
      object,
      output: 'amplitude',
      derive: [
        selection.projection === 'signed-amplitude'
          ? { op: 'signed-amplitude', referencePhase: 0 }
          : { op: selection.projection },
      ],
    };
  }
  if (selection.output === 'value' && 'projection' in selection) {
    return { object, output: 'value', derive: [{ op: 'shape-influence' }] };
  }
  return { object, output: selection.output };
}

export function toSelectionShape(
  ref: FieldRef,
): Readonly<{ shape: FieldSelectionShape; referencePhase?: number }> {
  if (ref.output === 'amplitude' && ref.derive) {
    return {
      shape: { kind: 'scalar', output: 'amplitude', projection: ref.derive[0].op },
      ...(ref.derive[0].op === 'signed-amplitude' ? { referencePhase: ref.derive[0].referencePhase } : {}),
    };
  }
  if (ref.output === 'value' && ref.derive?.[0].op === 'shape-influence') {
    return { shape: { kind: 'scalar', output: 'value', projection: 'shape-influence' } };
  }
  if (ref.output === 'velocity' && ref.derive) {
    return { shape: { kind: 'scalar', output: 'velocity', projection: ref.derive[0].op } };
  }
  if (ref.output === 'named') {
    if (ref.kind === 'vector' && ref.derive) {
      return { shape: { kind: 'scalar', output: 'named', name: ref.name, projection: ref.derive[0].op } };
    }
    return {
      shape:
        ref.kind === 'scalar'
          ? { kind: 'scalar', output: 'named', name: ref.name }
          : { kind: 'vector', output: 'named', name: ref.name },
    };
  }
  if (ref.output === 'velocity') {
    return { shape: { kind: 'vector', output: 'velocity', meaning: 'velocity' } };
  }
  if (ref.output === 'amplitude') {
    return { shape: { kind: 'complex', output: 'amplitude' } };
  }
  return { shape: { kind: 'scalar', output: ref.output } };
}
function nativeSelectionOf(node: FieldObjectDefinition): FieldSelection | undefined {
  return node.kind === 'group' && node.aggregate === null ? undefined : nodeNativeSelection(node);
}
function nativeSelectionForNode(node: FieldObjectDefinition): FieldSelectionShape | undefined {
  const selection = nativeSelectionOf(node);
  return selection && toSelectionShape({ ...selection, object: node.id } as FieldRef).shape;
}
function selectionKind(selection: FieldSelectionShape): FieldNativeKind {
  return selection.kind === 'vector' ? 'vector' : selection.kind === 'complex' ? 'complex' : 'scalar';
}
function shapeSelectionKind(selection: FieldSelectionShape): FieldNativeKind {
  return selectionKind(selection);
}
function nativeRef(selection: FieldSelectionShape, object: string): FieldRef {
  return admittedRef(selection, object);
}
function validateLattice(lattice: Lattice, label: string): void {
  if (!validLattice(lattice)) {
    throw Error(`${label} must be a Float32 grid of at least 2 nodes per axis`);
  }
}
function validLattice(lattice: unknown): lattice is Lattice {
  if (!isRecord(lattice)) {
    return false;
  }
  const { i0, j0, nx, ny, h } = lattice as Lattice;
  return (
    [i0, j0, nx, ny].every(Number.isSafeInteger) &&
    nx >= 2 &&
    ny >= 2 &&
    Number.isFinite(h) &&
    Math.fround(h) > 0 &&
    [i0 * h, j0 * h, (i0 + nx) * h, (j0 + ny) * h].every((value) => Number.isFinite(Math.fround(value)))
  );
}
function assertAdmittedTree(
  document: FieldDocument,
  index: ReadonlyMap<string, FieldObjectDefinition>,
): void {
  if (
    !document ||
    document.format !== 'nablab' ||
    document.version !== fieldDocumentVersion ||
    !document.root ||
    document.root.kind !== 'group' ||
    !Array.isArray(document.root.children)
  ) {
    throw Error('Unsupported admitted field document');
  }
  const visit = (node: FieldObjectDefinition): void => {
    if (index.get(node.id) !== node) {
      throw Error(`Field '${node.id}' does not match its admitted definition`);
    }
    if (node.kind === 'group') {
      node.children.forEach(visit);
    }
  };
  visit(document.root);
}
function instructionClosure(index: number, instructions: readonly FieldProgramInstruction[]): number[] {
  const seen = new Set<number>();
  const visit = (at: number): void => {
    if (seen.has(at)) {
      return;
    }
    seen.add(at);
    const instruction = instructions[at];
    if ('operands' in instruction) {
      for (const operand of instruction.operands) {
        visit(operand.instruction);
      }
    }
  };
  visit(index);
  return [...seen].toSorted((a, b) => a - b);
}
function sameLattice(a: Lattice, b: Lattice): boolean {
  return a.i0 === b.i0 && a.j0 === b.j0 && a.nx === b.nx && a.ny === b.ny && a.h === b.h;
}
function copyOrbitalProducer(
  producer: Extract<ComplexProducer, { kind: 'orbital' }>,
): Extract<ComplexProducer, { kind: 'orbital' }> {
  return {
    kind: 'orbital',
    modelTimeRate: producer.modelTimeRate,
    terms: producer.terms.map((term) => ({
      n: term.n,
      l: term.l,
      m: term.m,
      coefficient: [term.coefficient[0], term.coefficient[1]] as const,
    })),
    slice: {
      originBohr: [...producer.slice.originBohr] as [number, number, number],
      bohrPerLocalUnit: producer.slice.bohrPerLocalUnit,
    },
    orientation: producer.orientation.map(
      (axis) => [...axis] as [number, number, number],
    ) as unknown as Extract<ComplexProducer, { kind: 'orbital' }>['orientation'],
  };
}

/** An instruction's identity: its object, plus the output it reads for a grid, which publishes several. */
function instructionKey(instruction: FieldProgramInstruction): string {
  return instruction.kind === 'grid-sample'
    ? gridInstructionKey(instruction.id, instruction.selection && outputName(instruction.selection))
    : instruction.kind === 'vector-reading'
      ? readingInstructionKey(
          instruction.id,
          outputName(instruction.selection),
          instruction.selection.projection,
          instruction.h,
        )
      : instruction.id;
}
function readingInstructionKey(id: string, output: string, reading: VelocityReading, h: number): string {
  return `${id}|${output}|${reading}|${h}`;
}

function gridInstructionKey(id: string, output: string | undefined): string {
  return `${id}|${output}`;
}

/** Generator-boundary verification for instruction order/families/units/jobs. The admitted index is optional. */
export function validateOrderedFieldProgram(
  program: OrderedFieldProgram,
  admittedFieldDocument?: ReadonlyMap<string, FieldObjectDefinition>,
): void {
  if (
    !isRecord(program) ||
    !Array.isArray(program.instructions) ||
    !Array.isArray(program.roots) ||
    !Array.isArray(program.requests) ||
    !Array.isArray(program.jobs) ||
    !Array.isArray(program.closure)
  ) {
    throw Error('Malformed ordered field program');
  }
  const instructions = program.instructions,
    ids = new Set<string>();
  for (let index = 0; index < instructions.length; index++) {
    const rawInstruction: unknown = instructions[index];
    if (
      !isRecord(rawInstruction) ||
      typeof rawInstruction.id !== 'string' ||
      !rawInstruction.id ||
      ids.has(instructionKey(rawInstruction as unknown as FieldProgramInstruction))
    ) {
      throw Error('Instruction ids must be unique nonempty strings');
    }
    const instruction = rawInstruction as unknown as FieldProgramInstruction;
    ids.add(instructionKey(instruction));
    if (!validInstructionOutput(instruction.output)) {
      throw Error(`Invalid native output kind/units on '${instruction.id}'`);
    }
    const output = instruction.output;
    switch (instruction.kind) {
      case 'native-scalar':
        if (
          !(nativeInfluenceIds as readonly string[]).includes(instruction.formula) ||
          output.nativeKind !== 'scalar'
        ) {
          throw Error(`Unsupported native scalar '${instruction.id}'`);
        }
        break;
      case 'shape':
        if (
          !shapeKinds.includes(instruction.shape) ||
          output.nativeKind !== 'scalar' ||
          output.units !== 'world' ||
          (instruction.warpGroups !== undefined &&
            (!Array.isArray(instruction.warpGroups) ||
              !instruction.warpGroups.every((id) => typeof id === 'string' && id.length > 0)))
        ) {
          throw Error(`Invalid shape instruction '${instruction.id}'`);
        }
        break;
      case 'resident-input':
        if (
          !['painted', 'custom'].includes(String(instruction.inputKind)) ||
          instruction.outside !== 'unavailable' ||
          (instruction.inputKind === 'painted' && instruction.sampleLayout !== 'authored-field') ||
          (instruction.inputKind === 'custom' &&
            (instruction.sampleLayout !== 'common-lattice' ||
              typeof instruction.customCode !== 'string' ||
              !instruction.customCode.length ||
              instruction.customCode.length > 256 * 1024)) ||
          output.nativeKind !== 'scalar'
        ) {
          throw Error(`Invalid resident input '${instruction.id}'`);
        }
        break;
      case 'vector':
        if (
          !vectorVelocityKernels.includes(instruction.kernel) ||
          output.nativeKind !== 'vector' ||
          output.units !== 'world/scene-second'
        ) {
          throw Error(`Invalid vector instruction '${instruction.id}'`);
        }
        break;
      case 'velocity-sum-reducer':
        if (output.nativeKind !== 'vector' || output.units !== 'world/scene-second') {
          throw Error(`Invalid Flow reducer '${instruction.id}'`);
        }
        validateOperands(instruction, index, instructions, 'vector', 'world/scene-second');
        if (
          instruction.operands.some(
            ({ selection }) =>
              selection.kind !== 'vector' ||
              selection.output !== 'velocity' ||
              selection.meaning !== 'velocity',
          )
        ) {
          throw Error(`Invalid Flow operand '${instruction.id}'`);
        }
        break;
      case 'complex':
        if (output.nativeKind !== 'complex') {
          throw Error(`Invalid complex instruction '${instruction.id}'`);
        }
        if (instruction.family === 'orbital') {
          if (
            !Number.isInteger(instruction.orbitalTermCount) ||
            instruction.orbitalTermCount! < 1 ||
            instruction.orbitalTermCount! > 30 ||
            instruction.geometry !== undefined ||
            output.units !== 'a0^-3/2'
          ) {
            throw Error(`Invalid orbital instruction '${instruction.id}'`);
          }
        } else if (instruction.family === 'emitter') {
          if (
            instruction.geometry !== undefined ||
            instruction.orbitalTermCount !== undefined ||
            output.units !== 'dimensionless'
          ) {
            throw Error(`Invalid emitter instruction '${instruction.id}'`);
          }
        } else if (instruction.family === 'complex-wave') {
          if (
            !['plane', 'radial'].includes(String(instruction.geometry)) ||
            instruction.orbitalTermCount !== undefined ||
            output.units !== 'dimensionless'
          ) {
            throw Error(`Invalid wave instruction '${instruction.id}'`);
          }
        } else {
          throw Error(`Unknown complex family '${instruction.id}'`);
        }
        break;
      case 'scalar-reducer':
        try {
          createCombiner(instruction.method);
        } catch {
          throw Error(`Invalid scalar reducer '${instruction.id}'`);
        }
        if (output.nativeKind !== 'scalar') {
          throw Error(`Invalid scalar reducer output '${instruction.id}'`);
        }
        try {
          validateScalarReduction({
            method: instruction.method,
            units: output.units as ScalarUnit,
            ...(instruction.profile === undefined
              ? {}
              : { blend: { width: 0, profile: instruction.profile } }),
            // The level is a parameter word; any positive one stands in for the code-only check.
            ...(instruction.method === 'saturate' ? { level: 1 } : {}),
          });
        } catch {
          throw Error(`Invalid scalar reducer output '${instruction.id}'`);
        }
        validateOperands(
          instruction as FieldProgramInstruction & { operands: readonly OrderedOperand[] },
          index,
          instructions,
          'scalar',
          output.units,
        );
        break;
      case 'coherent-amplitude-reducer':
        if (
          output.nativeKind !== 'complex' ||
          !admittedAmplitudeUnits.includes(output.units as AmplitudeUnit)
        ) {
          throw Error(`Invalid coherent reducer '${instruction.id}'`);
        }
        validateOperands(
          instruction as FieldProgramInstruction & { operands: readonly OrderedOperand[] },
          index,
          instructions,
          'complex',
          output.units,
        );
        break;
      case 'incoherent-density-reducer':
        if (output.nativeKind !== 'scalar' || !['dimensionless', 'a0^-3'].includes(output.units)) {
          throw Error(`Invalid incoherent reducer '${instruction.id}'`);
        }
        validateOperands(
          instruction as FieldProgramInstruction & { operands: readonly OrderedOperand[] },
          index,
          instructions,
          'complex',
          output.units === 'a0^-3' ? 'a0^-3/2' : 'dimensionless',
        );
        break;
      case 'grid-sample':
        if (
          !validSelection(instruction.selection) ||
          instruction.selection.kind !== output.nativeKind ||
          'projection' in instruction.selection ||
          !Array.isArray(instruction.operands) ||
          instruction.operands.length > 1
        ) {
          throw Error(`Invalid grid sample '${instruction.id}'`);
        }
        for (const operand of instruction.operands) {
          validateOperands(instruction, index, instructions, 'scalar', operand.selectedOutput.units);
        }
        break;
      case 'vector-reading': {
        const source = instructions[instruction.operands?.[0]?.instruction];
        if (
          !validSelection(instruction.selection) ||
          !vectorDerivativeReadings.includes(instruction.selection.projection) ||
          output.nativeKind !== 'scalar' ||
          output.units !==
            vectorReadingUnits(source?.output.units ?? 'dimensionless', instruction.selection.projection) ||
          !(instruction.h > 0 && Number.isFinite(instruction.h)) ||
          instruction.operands.length !== 1 ||
          (source?.kind !== 'vector' &&
            source?.kind !== 'velocity-sum-reducer' &&
            source?.kind !== 'typed-zero' &&
            !(source?.kind === 'grid-sample' && source.selection.kind === 'vector'))
        ) {
          throw Error(`Invalid vector reading '${instruction.id}'`);
        }
        validateOperands(instruction, index, instructions, 'vector', source!.output.units);
        break;
      }
      case 'shape-influence': {
        const source = instructions[instruction.operands?.[0]?.instruction];
        if (
          typeof instruction.sourceObject !== 'string' ||
          !instruction.sourceObject ||
          typeof instruction.emptyShape !== 'boolean' ||
          output.nativeKind !== 'scalar' ||
          output.units !== 'dimensionless' ||
          instruction.operands.length !== 1 ||
          source?.output.units !== 'world' ||
          source.id !== instruction.sourceObject ||
          (source.kind !== 'shape' && source.kind !== 'scalar-reducer' && source.kind !== 'typed-zero')
        ) {
          throw Error(`Invalid shape influence '${instruction.id}'`);
        }
        if (instruction.emptyShape !== containsNoShape(source)) {
          throw Error(`Shape influence availability mismatch '${instruction.id}'`);
        }
        validateOperands(instruction, index, instructions, 'scalar', 'world');
        break;
      }
      case 'typed-zero':
        if (
          !validSelection(instruction.nativeSelection) ||
          instruction.nativeSelection.kind !== instruction.output.nativeKind ||
          !projectedOutput(instruction.nativeSelection, instruction.output, instruction.nativeSelection)
        ) {
          throw Error(`Invalid typed zero '${instruction.id}'`);
        }
        break;
      default:
        throw Error('Unknown instruction family');
    }
  }

  let sampleOffset = 0;
  const rootKeys = new Set<string>(),
    requestedRoots = new Set<number>();
  for (let i = 0; i < program.roots.length; i++) {
    const rawRoot: unknown = program.roots[i];
    if (!isRecord(rawRoot)) {
      throw Error(`Invalid native root ${i}`);
    }
    const root = rawRoot as unknown as FieldProgramRoot;
    if (
      !Number.isInteger(root.instruction) ||
      root.instruction < 0 ||
      root.instruction >= instructions.length ||
      typeof root.object !== 'string' ||
      !root.object ||
      !validSelection(root.nativeSelection) ||
      !validInstructionOutput(root.nativeOutput) ||
      !validLattice(root.lattice) ||
      root.sampleOffset !== sampleOffset ||
      root.sampleCount !== root.lattice.nx * root.lattice.ny
    ) {
      throw Error(`Invalid native root ${i}`);
    }
    const instruction = instructions[root.instruction];
    if (
      (instruction.kind === 'shape-influence' ? instruction.sourceObject : instruction.id) !== root.object ||
      !sameSelection(nativeSelection(instruction), root.nativeSelection) ||
      !sameOutput(instruction.output, root.nativeOutput)
    ) {
      throw Error(`Native root ${i} points to mismatched output`);
    }
    const key = JSON.stringify([root.object, root.nativeSelection, root.nativeOutput, root.lattice]);
    if (rootKeys.has(key)) {
      throw Error(`Duplicate native root '${root.object}'`);
    }
    rootKeys.add(key);
    sampleOffset += root.sampleCount;
    validateIndexList(root.closure, instructions, [root.instruction]);
  }
  for (const rawRequest of program.requests as readonly unknown[]) {
    if (!isRecord(rawRequest)) {
      throw Error('Invalid requested root mapping');
    }
    const request = rawRequest as unknown as FieldProgramRequest;
    if (
      !Number.isInteger(request.nativeRoot) ||
      request.nativeRoot < 0 ||
      request.nativeRoot >= program.roots.length ||
      typeof request.object !== 'string' ||
      !validSelection(request.selection) ||
      (!admittedScalarUnits.includes(request.outputUnits as ScalarUnit) &&
        !admittedAmplitudeUnits.includes(request.outputUnits as AmplitudeUnit))
    ) {
      throw Error('Invalid requested root mapping');
    }
    const root = program.roots[request.nativeRoot];
    if (request.object !== root.object) {
      throw Error('Requested output maps to a different object');
    }
    if (
      request.selection.kind === 'scalar' &&
      request.selection.output === 'amplitude' &&
      request.selection.projection === 'signed-amplitude'
    ) {
      if (typeof request.referencePhase !== 'number' || !Number.isFinite(request.referencePhase)) {
        throw Error('Signed-amplitude request requires a finite reference phase');
      }
    } else if (request.referencePhase !== undefined) {
      throw Error('Unexpected reference phase');
    }
    const selected = projectedOutput(root.nativeSelection, root.nativeOutput, request.selection);
    if (!selected || selected.units !== request.outputUnits) {
      throw Error('Requested selection does not match native root kind/units');
    }
    requestedRoots.add(request.nativeRoot);
  }
  if (requestedRoots.size !== program.roots.length) {
    throw Error('Every native root must be used by at least one request');
  }

  let invocationOffset = 0;
  const closureUnion = new Set<number>(),
    rootsWithJobs = new Set<number>();
  for (let i = 0; i < program.jobs.length; i++) {
    const rawJob: unknown = program.jobs[i];
    if (!isRecord(rawJob)) {
      throw Error(`Invalid field job ${i}`);
    }
    const job = rawJob as unknown as FieldProgramJob;
    if (
      !validLattice(job.lattice) ||
      job.invocationOffset !== invocationOffset ||
      job.invocationCount !== job.lattice.nx * job.lattice.ny
    ) {
      throw Error(`Invalid field job ${i}`);
    }
    const closure = validateIndexList(job.closure, instructions);
    if (closure.size === 0) {
      throw Error(`Field job ${i} has no closure`);
    }
    closure.forEach((index) => closureUnion.add(index));
    if (!Number.isInteger(job.nativeRoot) || job.nativeRoot < 0 || job.nativeRoot >= program.roots.length) {
      throw Error(`Invalid job root ${i}`);
    }
    const root = program.roots[job.nativeRoot];
    if (
      !sameLattice(root.lattice, job.lattice) ||
      root.closure.some((index: number) => !closure.has(index)) ||
      !closure.has(root.instruction)
    ) {
      throw Error(`Field job ${i} omits its root closure`);
    }
    if (rootsWithJobs.has(job.nativeRoot)) {
      throw Error(`Native root ${job.nativeRoot} has duplicate jobs`);
    }
    rootsWithJobs.add(job.nativeRoot);
    invocationOffset += job.invocationCount;
  }
  if (rootsWithJobs.size !== program.roots.length) {
    throw Error('Each native root requires exactly one output job');
  }
  if (!Array.isArray(program.bound)) {
    throw Error('Malformed ordered field program');
  }
  const boundObjects = new Set<string>();
  for (const rawEntry of program.bound as readonly unknown[]) {
    if (!isRecord(rawEntry)) {
      throw Error('Invalid bound program entry');
    }
    const entry = rawEntry as unknown as FieldProgramBoundEntry;
    if (
      typeof entry.object !== 'string' ||
      !Number.isInteger(entry.instruction) ||
      entry.instruction < 0 ||
      entry.instruction >= instructions.length ||
      instructions[entry.instruction].id !== entry.object ||
      boundObjects.has(entry.object)
    ) {
      throw Error('Invalid bound program entry');
    }
    boundObjects.add(entry.object);
    const closure = validateIndexList(entry.closure, instructions, [entry.instruction]);
    if ([...closure].some((index) => instructions[index].kind === 'grid-sample')) {
      throw Error(`Bound entry '${entry.object}' depends on a grid's output`);
    }
    closure.forEach((index) => closureUnion.add(index));
  }
  const globalClosure = new Set(program.closure);
  if (
    globalClosure.size !== program.closure.length ||
    globalClosure.size !== closureUnion.size ||
    [...globalClosure].some((index) => !closureUnion.has(index))
  ) {
    throw Error('Program closure must equal the union of job and bound closures');
  }

  if (admittedFieldDocument) {
    validateAdmission(program, admittedFieldDocument);
  }
}

function validateAdmission(
  program: OrderedFieldProgram,
  admitted: ReadonlyMap<string, FieldObjectDefinition>,
): void {
  for (const instruction of program.instructions) {
    const authoredId = instruction.kind === 'shape-influence' ? instruction.sourceObject : instruction.id,
      node = admitted.get(authoredId);
    if (!node) {
      throw Error(`Instruction '${instruction.id}' is absent from admitted field document`);
    }
    if (
      instruction.kind === 'native-scalar' &&
      (node.kind !== 'field' ||
        node.producer.kind !== 'influence' ||
        node.producer.formula !== instruction.formula)
    ) {
      throw Error(`Native formula mismatch for '${instruction.id}'`);
    }
    if (
      instruction.kind === 'shape' &&
      (node.kind !== 'field' || node.producer.kind !== 'shape' || node.producer.shape !== instruction.shape)
    ) {
      throw Error(`Shape mismatch for '${instruction.id}'`);
    }
    if (
      instruction.kind === 'shape-influence' &&
      !(
        (node.kind === 'field' && node.producer.kind === 'shape') ||
        (node.kind === 'group' && node.aggregate?.kind === 'scalar' && node.aggregate.units === 'world')
      )
    ) {
      throw Error(`Shape influence source mismatch for '${instruction.sourceObject}'`);
    }
    if (
      instruction.kind === 'resident-input' &&
      (node.kind !== 'field' ||
        (node.producer.kind === 'painted'
          ? 'painted'
          : node.producer.kind === 'influence' && node.producer.formula === 'custom'
            ? 'custom'
            : '') !== instruction.inputKind ||
        (instruction.inputKind === 'custom' &&
          node.producer.kind === 'influence' &&
          node.producer.code !== instruction.customCode))
    ) {
      throw Error(`Resident input mismatch for '${instruction.id}'`);
    }
    if (instruction.kind === 'grid-sample' && node.kind !== 'grid') {
      throw Error(`Grid sample on '${instruction.id}', which is not a grid`);
    }
    if (
      instruction.kind === 'vector-reading' &&
      node.kind !== 'vector-field' &&
      node.kind !== 'grid' &&
      !(node.kind === 'group' && node.aggregate?.kind === 'velocity-sum')
    ) {
      throw Error(`Vector reading on '${instruction.id}', which is neither a vector field nor a grid`);
    }
    if (
      instruction.kind === 'vector' &&
      (node.kind !== 'vector-field' || node.producer.kernel !== instruction.kernel)
    ) {
      throw Error(`Vector family mismatch for '${instruction.id}'`);
    }
    if (
      instruction.kind === 'complex' &&
      (node.kind !== 'complex-field' ||
        node.producer.kind !== instruction.family ||
        (node.producer.kind === 'orbital'
          ? node.producer.terms.length !== instruction.orbitalTermCount
          : node.producer.kind === 'complex-wave' && node.producer.geometry !== instruction.geometry))
    ) {
      throw Error(`Complex family mismatch for '${instruction.id}'`);
    }
    if (
      instruction.kind === 'scalar-reducer' ||
      instruction.kind === 'coherent-amplitude-reducer' ||
      instruction.kind === 'incoherent-density-reducer' ||
      instruction.kind === 'velocity-sum-reducer'
    ) {
      if (node.kind !== 'group' || node.aggregate === null) {
        throw Error(`Reducer is not admitted on '${instruction.id}'`);
      }
      if (
        (instruction.kind === 'scalar-reducer' &&
          (node.aggregate.kind !== 'scalar' ||
            node.aggregate.method !== instruction.method ||
            node.aggregate.blend?.profile !== instruction.profile)) ||
        (instruction.kind === 'coherent-amplitude-reducer' && node.aggregate.kind !== 'coherent-amplitude') ||
        (instruction.kind === 'incoherent-density-reducer' && node.aggregate.kind !== 'incoherent-density') ||
        (instruction.kind === 'velocity-sum-reducer' && node.aggregate.kind !== 'velocity-sum')
      ) {
        throw Error(`Reducer mismatch for '${instruction.id}'`);
      }
    }
    const unit = fieldOutputUnits(admitted, admittedRef(nativeSelection(instruction), authoredId));
    if (unit !== instruction.output.units) {
      throw Error(`Admitted native units mismatch for '${instruction.id}'`);
    }
  }
}

/** The box around the extent's corners under every image about the scene centre. */
function mirroredExtent(extent: EmitterTableSpace['extent'], images: readonly MirrorImage[]) {
  if (images.length < 2) {
    return extent;
  }
  const corners = [extent.left, extent.right].flatMap((x) =>
    [extent.top, extent.bottom].map((y) => [x - 0.5, y - 0.5] as const),
  );
  const xs = images.flatMap(({ matrix: m }) => corners.map(([x, y]) => 0.5 + m[0] * x + m[1] * y)),
    ys = images.flatMap(({ matrix: m }) => corners.map(([x, y]) => 0.5 + m[2] * x + m[3] * y));
  return {
    left: Math.min(...xs),
    right: Math.max(...xs),
    top: Math.min(...ys),
    bottom: Math.max(...ys),
  };
}
export type EmitterTablePlacement = EmitterTable & Readonly<{ wordOffset: number }>;
/**
 * Where emitter tables and recorded paths may go: the world rectangle the views span, and the first free word of
 * `gridOutputs`.
 */
export type EmitterTableSpace = Readonly<{
  extent: Readonly<{ left: number; top: number; right: number; bottom: number }>;
  firstWord: number;
}>;
type Mutable<T> = { -readonly [K in keyof T]: T[K] };

/**
 * Resolves shared poses and runtime input offsets without reading/copying resident sample arrays. `gridOutputs` holds
 * each grid's word offset in the session's published grid values.
 */
export function prepareFieldProgram(
  program: OrderedFieldProgram,
  document: FieldDocument,
  state: SpatialRuntimeState,
  residentInputs: readonly ResidentInputBinding[],
  gridOutputs: ReadonlyMap<string, number> = new Map(),
  emitterTables?: EmitterTableSpace,
  emitterHistory: EmitterHistory = new Map(),
): PreparedFieldProgram {
  let emitterWords = 0;
  const images = document.symmetry ? mirrorImages(document.symmetry) : [];
  // Mirror twins read an emitter at pulled-back points, which can lie beyond the view: its windows and tables cover those.
  const reach = emitterTables && mirroredExtent(emitterTables.extent, images);
  if (!Number.isFinite(state.time) || state.time < 0) {
    throw Error('Spatial state time must be finite and nonnegative');
  }
  const nodes = new Map<string, FieldObjectDefinition>();
  const visit = (node: FieldObjectDefinition): void => {
    nodes.set(node.id, node);
    if (node.kind === 'group') {
      node.children.forEach(visit);
    }
  };
  if (!document.root || !Array.isArray(document.root.children)) {
    throw Error('Field document root is required');
  }
  visit(document.root);
  const frames = spatialWorldFrames(document.root, drawnSpatialState(state));
  const frameFor = (id: string): CompositionFrame => {
    const frame = frames.get(id);
    if (!frame) {
      throw Error(`Missing current spatial frame for '${id}'`);
    }
    validateCompositionFrame(frame);
    return { ...frame };
  };
  const usedInstructions = new Set(program.closure);
  const descriptors: FieldNumericDescriptor[] = [];
  for (let instructionIndex = 0; instructionIndex < program.instructions.length; instructionIndex++) {
    if (!usedInstructions.has(instructionIndex)) {
      continue;
    }
    const instruction = program.instructions[instructionIndex],
      authoredId = instruction.kind === 'shape-influence' ? instruction.sourceObject : instruction.id,
      node = nodes.get(authoredId);
    if (!node) {
      throw Error(`Field program instruction '${instruction.id}' is missing from the document`);
    }
    if (instruction.kind === 'typed-zero') {
      descriptors.push({ instruction: instructionIndex, id: instruction.id, kind: 'typed-zero' });
      continue;
    }
    if (instruction.kind === 'shape-influence') {
      const softness =
        node.kind === 'field' && node.producer.kind === 'shape'
          ? (node.producer.softness ?? defaultShapeSoftness)
          : node.kind === 'group' && node.aggregate?.kind === 'scalar'
            ? (node.aggregate.softness ?? defaultShapeSoftness)
            : undefined;
      if (softness === undefined || !Number.isFinite(softness) || softness <= 0) {
        throw Error(`Invalid shape softness for '${authoredId}'`);
      }
      descriptors.push({
        instruction: instructionIndex,
        id: instruction.id,
        kind: 'shape-influence',
        softness,
      });
      continue;
    }
    const frame = frameFor(instruction.id);
    if (instruction.kind === 'vector-reading') {
      descriptors.push({ instruction: instructionIndex, id: instruction.id, kind: 'vector-reading' });
    } else if (instruction.kind === 'grid-sample' && node.kind === 'grid') {
      const wordOffset = gridOutputs.get(node.id),
        lattice = gridLattice(node.grid, node.frame);
      if (wordOffset === undefined) {
        throw Error(`Grid '${node.id}' has no published value`);
      }
      const { mask: role, wet } = gridSolverRows[node.grid.solver],
        plane = gridOutputPlane(node.grid, lattice.nx * lattice.ny, outputName(instruction.selection));
      descriptors.push({
        instruction: instructionIndex,
        id: instruction.id,
        kind: 'grid-sample',
        frame,
        wordOffset: wordOffset + plane.word,
        components: plane.components,
        nodes: [lattice.nx, lattice.ny],
        edges: node.grid.edges,
        ...(node.grid.solver === 'ising' && { ising: true as const }),
        toCell: gridCellTransform(node, frame),
        maskLevel: instruction.operands.length ? node.grid.inputs[role!]!.mapping.level : 0,
        ...(plane.coefficientWord === undefined
          ? {}
          : { coefficientWord: wordOffset + plane.coefficientWord }),
        ...(wet
          ? {
              wet: {
                word: wordOffset + gridOutputPlane(node.grid, lattice.nx * lattice.ny, wet.output).word,
                surfaceWord: wordOffset + gridOutputPlane(node.grid, lattice.nx * lattice.ny, 'value').word,
                threshold: wet.threshold,
              },
            }
          : {}),
      });
    } else if (
      instruction.kind === 'native-scalar' &&
      node.kind === 'field' &&
      node.producer.kind === 'influence'
    ) {
      descriptors.push({
        instruction: instructionIndex,
        id: instruction.id,
        kind: 'native-scalar',
        frame,
        time: state.time,
        ...(nativeWaveInfluenceIds.includes(instruction.formula as (typeof nativeWaveInfluenceIds)[number])
          ? { wrappedWaveTime: nativeInfluenceWaveTime(state.time) }
          : {}),
        // The leaf draws gain·(raw + offset); the well's size factor scales its raw value, not its offset.
        gain: spatialStrength(state, node.id, node.gain) * influenceSizeGain(instruction.formula, frame.size),
        offset: node.offset / influenceSizeGain(instruction.formula, frame.size),
        softness: node.producer.softness,
      });
    } else if (instruction.kind === 'shape' && node.kind === 'field' && node.producer.kind === 'shape') {
      const groups = instruction.warpGroups?.map((id) => {
        const group = nodes.get(id);
        const warp = group?.kind === 'group' && group.aggregate?.kind === 'scalar' && group.aggregate.warp;
        if (!warp) {
          throw Error(`Shape warp for '${id}' is missing`);
        }
        return warp;
      });
      const gain = spatialStrength(state, node.id, node.gain);
      const aspect = node.producer.shape === 'circle' ? 1 : node.producer.aspect;
      const exactDepth =
        gain === 1 &&
        !state.poses[node.id]?.absorbedStrength &&
        !images.length &&
        !groups?.some((warp) => Math.fround(warp.strength) > 0) &&
        shapeOffsetIsExact(instruction.shape, aspect, frame.size, node.offset);
      descriptors.push({
        instruction: instructionIndex,
        id: instruction.id,
        kind: 'shape',
        frame,
        gain,
        offset: node.offset,
        aspect,
        ...(groups?.length ? { warp: { time: state.time, groups } } : {}),
        ...(exactDepth ? { exactDepth: true } : {}),
      });
    } else if (instruction.kind === 'resident-input' && node.kind === 'field') {
      if (node.producer.kind === 'painted' && instruction.inputKind === 'painted') {
        descriptors.push({
          instruction: instructionIndex,
          id: instruction.id,
          kind: 'painted',
          frame,
          gain: spatialStrength(state, node.id, node.gain),
          offset: node.offset,
        });
      } else if (node.producer.kind === 'influence' && instruction.inputKind === 'custom') {
        descriptors.push({
          instruction: instructionIndex,
          id: instruction.id,
          kind: 'custom',
          frame,
          time: state.time,
          gain: spatialStrength(state, node.id, node.gain),
          offset: node.offset,
          softness: node.producer.softness,
        });
      } else {
        throw Error(`Resident input family changed for '${instruction.id}'`);
      }
    } else if (instruction.kind === 'vector' && node.kind === 'vector-field') {
      descriptors.push({
        instruction: instructionIndex,
        id: instruction.id,
        kind: 'vector',
        frame,
        strength: node.producer.strength,
        scale: node.producer.scale,
        seed: node.producer.seed,
      });
    } else if (
      instruction.kind === 'complex' &&
      node.kind === 'complex-field' &&
      node.producer.kind === 'orbital'
    ) {
      const producer = copyOrbitalProducer(node.producer),
        modelTime = state.time * producer.modelTimeRate;
      if (!Number.isFinite(modelTime)) {
        throw Error(`Orbital model time overflow for '${instruction.id}'`);
      }
      descriptors.push({
        instruction: instructionIndex,
        id: instruction.id,
        kind: 'complex-orbital',
        frame,
        producer,
        modelTime,
      });
    } else if (
      instruction.kind === 'complex' &&
      node.kind === 'complex-field' &&
      node.producer.kind === 'complex-wave'
    ) {
      descriptors.push({
        instruction: instructionIndex,
        id: instruction.id,
        kind: 'complex-wave',
        frame,
        coefficient: [...node.producer.coefficient],
        wavenumber: node.producer.wavenumber,
        angularFrequency: node.producer.angularFrequency,
        sceneTime: state.time,
      });
    } else if (
      instruction.kind === 'complex' &&
      node.kind === 'complex-field' &&
      node.producer.kind === 'emitter'
    ) {
      const producer = copyEmitterProducer(node.producer);
      const descriptor: Mutable<Extract<FieldNumericDescriptor, { kind: 'complex-emitter' }>> = {
        instruction: instructionIndex,
        id: instruction.id,
        kind: 'complex-emitter',
        frame,
        producer,
        sceneTime: state.time,
      };
      const window =
        emitterTables &&
        emitterWindow(
          emitterHistory.get(instruction.id) ?? [],
          state.time,
          frame,
          reach!,
          emitterTiming(producer),
        );
      // A moving emitter is solved per point on its path; a still one reads its distance table about the current pose.
      const table =
        emitterTables &&
        !window &&
        emitterTable(producer, frame, emitterClocks(producer, state.time).sinceStart, reach!);
      if (table) {
        descriptor.table = { ...table, wordOffset: emitterTables!.firstWord + emitterWords };
        emitterWords += 2 * table.count;
      }
      if (window) {
        descriptor.history = {
          wordOffset: emitterTables!.firstWord + emitterWords,
          samples: Float32Array.from(window.samples.flatMap(({ age, x, y }) => [age, x, y])),
          fast: window.fast,
        };
        emitterWords += descriptor.history.samples.length;
      }
      descriptors.push(descriptor);
    } else if (
      instruction.kind === 'scalar-reducer' &&
      node.kind === 'group' &&
      node.aggregate?.kind === 'scalar'
    ) {
      descriptors.push({
        instruction: instructionIndex,
        id: instruction.id,
        kind: 'scalar-reducer',
        frame,
        gain: node.aggregate.gain,
        offset: node.aggregate.offset,
        ...(node.aggregate.blend ? { blendWidth: node.aggregate.blend.width } : {}),
        ...(node.aggregate.level === undefined ? {} : { level: node.aggregate.level }),
      });
    } else if (
      instruction.kind === 'coherent-amplitude-reducer' &&
      node.kind === 'group' &&
      node.aggregate?.kind === 'coherent-amplitude'
    ) {
      descriptors.push({
        instruction: instructionIndex,
        id: instruction.id,
        kind: 'coherent-amplitude-reducer',
        frame,
      });
    } else if (
      instruction.kind === 'incoherent-density-reducer' &&
      node.kind === 'group' &&
      node.aggregate?.kind === 'incoherent-density'
    ) {
      descriptors.push({
        instruction: instructionIndex,
        id: instruction.id,
        kind: 'incoherent-density-reducer',
        frame,
      });
    } else if (
      instruction.kind === 'velocity-sum-reducer' &&
      node.kind === 'group' &&
      node.aggregate?.kind === 'velocity-sum'
    ) {
      descriptors.push({
        instruction: instructionIndex,
        id: instruction.id,
        kind: 'velocity-sum-reducer',
        frame,
      });
    } else {
      throw Error(`Field instruction family changed for '${instruction.id}'`);
    }
  }

  if (!Array.isArray(residentInputs)) {
    throw Error('Resident input bindings must be an array');
  }
  const bindingById = new Map<string, ResidentInputBinding>();
  for (const binding of residentInputs) {
    if (
      typeof binding.id !== 'string' ||
      !binding.id ||
      !Number.isSafeInteger(binding.wordOffset) ||
      binding.wordOffset < 0 ||
      !Number.isSafeInteger(binding.samples) ||
      binding.samples < 2 ||
      binding.samples > 1025
    ) {
      throw Error('Invalid resident input binding');
    }
    if (bindingById.has(binding.id)) {
      throw Error(`Duplicate resident input binding for '${binding.id}'`);
    }
    bindingById.set(binding.id, binding);
  }
  const preparedInputs: ResidentInputDescriptor[] = [];
  const usedBindings = new Set<string>();
  for (const instructionIndex of program.closure) {
    const instruction = program.instructions[instructionIndex];
    if (instruction.kind !== 'resident-input') {
      continue;
    }
    const node = nodes.get(instruction.id);
    if (node?.kind !== 'field') {
      throw Error(`Resident input '${instruction.id}' is missing from document`);
    }
    const painted = instruction.inputKind === 'painted' && node.producer.kind === 'painted',
      binding = bindingById.get(instruction.id);
    if (!binding || (painted && binding.samples !== node.producer.samples)) {
      throw Error(`Missing resident ${instruction.inputKind} binding for '${instruction.id}'`);
    }
    usedBindings.add(instruction.id);
    preparedInputs.push({
      instruction: instructionIndex,
      id: instruction.id,
      kind: instruction.inputKind,
      wordOffset: binding.wordOffset,
      samples: binding.samples,
      dimensions: [binding.samples, binding.samples],
      // Custom values are sampled at the scene square's nodes, already including the producer transform.
      frame: instruction.inputKind === 'custom' ? { ...identityCompositionFrame } : frameFor(instruction.id),
      reconstruction: 'component-bilinear',
      outside: 'unavailable',
    });
  }
  if (usedBindings.size !== bindingById.size) {
    throw Error('Resident input bindings include entries unused by any job closure');
  }
  return Object.freeze({
    program,
    images: Object.freeze(images),
    descriptors: Object.freeze(descriptors.map((value) => Object.freeze(value))),
    residentInputs: Object.freeze(
      preparedInputs.map((value) =>
        Object.freeze({
          ...value,
          dimensions: Object.freeze([...value.dimensions]) as readonly [number, number],
          frame: Object.freeze({ ...value.frame }),
        }),
      ),
    ),
  });
}
