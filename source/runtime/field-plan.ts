import { validateCompositionFrame, type CompositionFrame } from '../composition';
import { createCombiner, type CombineMethod } from '../field';
import {
  nativeInfluenceIds,
  nativeWaveInfluenceIds,
  nativeInfluenceWaveTime,
  type NativeInfluenceId,
} from '../fields/native-influence';
import { vectorVelocityKernels, type VectorVelocityKernel } from '../fields/vector-field';
import type { ComplexProducer } from '../model/complex-field';
import {
  fieldOutputUnits,
  type ExperimentReferences,
  type FieldDocument,
  type FieldObjectDefinition,
} from '../model/field-document';
import type { FieldRef, ScalarUnit, AmplitudeUnit } from '../model/field-output';
import type { SpatialRuntimeState } from './spatial-state';
import { spatialWorldFrames } from './spatial-state';

export type FieldProgramBranch = 'painted' | 'living';
export type FieldNativeKind = 'scalar' | 'vector' | 'complex';
export type FieldInstructionOutput = Readonly<{
  nativeKind: FieldNativeKind;
  units: ScalarUnit | AmplitudeUnit;
}>;
export type FieldSelectionShape =
  | Readonly<{ kind: 'scalar'; output: 'value' | 'density' }>
  | Readonly<{ kind: 'scalar'; output: 'amplitude'; projection: 'density' | 'phase' | 'signed-amplitude' }>
  | Readonly<{ kind: 'scalar'; output: 'velocity'; projection: 'magnitude' }>
  | Readonly<{ kind: 'vector'; output: 'velocity'; meaning: 'velocity' }>
  | Readonly<{ kind: 'complex'; output: 'amplitude' }>;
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
    family: 'orbital' | 'complex-wave';
    geometry?: 'plane' | 'radial';
    orbitalTermCount?: number;
  }>;
export type ScalarReducerInstruction = InstructionBase &
  Readonly<{
    kind: 'scalar-reducer';
    method: CombineMethod;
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
export type TypedZeroInstruction = InstructionBase &
  Readonly<{
    kind: 'typed-zero';
    nativeSelection: FieldSelectionShape;
  }>;

/** Organization nodes are walked for ancestry/order but deliberately have no instruction. */
export type FieldProgramInstruction =
  | NativeScalarInstruction
  | ResidentInputInstruction
  | VectorInstruction
  | ComplexInstruction
  | ScalarReducerInstruction
  | CoherentReducerInstruction
  | IncoherentReducerInstruction
  | TypedZeroInstruction;

export type FieldProgramRoot = Readonly<{
  instruction: number;
  object: string;
  nativeSelection: FieldSelectionShape;
  nativeOutput: FieldInstructionOutput;
  samples: number;
  frame: CompositionFrame;
  /** Prefix in the root-major 16-byte component output buffer. */
  sampleOffset: number;
  sampleCount: number;
  /** Native result dependency closure; job closures add any required validation-only work. */
  validationEntries: readonly number[];
}>;
export type RequestedFieldRef = Readonly<{ ref: FieldRef; samples: number; frame: CompositionFrame }>;
export type FieldProgramRequest = Readonly<{
  nativeRoot: number;
  object: string;
  selection: FieldSelectionShape;
  /** Kept numeric and outside the root's shader/topology selection. */
  referencePhase?: number;
  outputUnits: ScalarUnit | AmplitudeUnit;
}>;
export type FieldProgramJob = Readonly<{
  /** Omitted for validation-only jobs; no dense result is allocated or written. */
  nativeRoot?: number;
  validationEntries: readonly number[];
  samples: number;
  frame: CompositionFrame;
  /** Prefix across job invocations, independent of native-root output spans. */
  invocationOffset: number;
  invocationCount: number;
}>;
export type OrderedFieldProgram = Readonly<{
  branch: FieldProgramBranch;
  instructions: readonly FieldProgramInstruction[];
  /** Unique native component outputs; different effective n/lattice roots have prefix spans. */
  roots: readonly FieldProgramRoot[];
  /** Requested scalar/complex projections map to roots; no duplicate projected-output storage. */
  requests: readonly FieldProgramRequest[];
  jobs: readonly FieldProgramJob[];
  /** Inspection summary only: exactly the union of job closures. The generator executes job closures individually. */
  validationEntries: readonly number[];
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
      kind: 'scalar-reducer';
      frame: CompositionFrame;
      gain: number;
      offset: number;
    }>
  | Readonly<{
      instruction: number;
      id: string;
      kind: 'coherent-amplitude-reducer' | 'incoherent-density-reducer';
      frame: CompositionFrame;
    }>
  | Readonly<{ instruction: number; id: string; kind: 'typed-zero' }>;

export type ResidentInputBinding = Readonly<{ job: number; id: string; wordOffset: number; samples: number }>;
export type ResidentInputDescriptor = Readonly<{
  instruction: number;
  job: number;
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
}>;

export type FieldScalarDiagnosticMember = Readonly<{
  object: string;
  instruction: number;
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
  members: readonly FieldScalarDiagnosticMember[];
}>;

/** Authored attribution membership, independent of numeric dependency/status closures. */
export function prepareFieldScalarDiagnostics(
  document: FieldDocument,
  admitted: ReadonlyMap<string, FieldObjectDefinition>,
  program: OrderedFieldProgram,
  rootIndex: number,
): FieldScalarDiagnosticMembership {
  assertAdmittedTree(document, admitted);
  validateOrderedFieldProgram(program, admitted);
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
  const enabledAt = (node: FieldObjectDefinition, ancestorEnabled: boolean): boolean | undefined => {
    const enabled = ancestorEnabled && node.enabled;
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
    const index = program.instructions.findIndex((instruction) => instruction.id === id);
    if (index < 0 || program.instructions[index].kind !== kind) {
      throw Error(`Scalar diagnostic '${id}' does not match its program instruction`);
    }
    return index;
  };
  const visit = (node: FieldObjectDefinition, groups: readonly number[]): string | undefined => {
    if (!node.enabled) {
      return;
    }
    if (node.kind === 'group') {
      if (node.aggregate && node.aggregate.kind !== 'scalar') {
        return `Source-color attribution is undefined for '${node.id}' (${node.aggregate.kind})`;
      }
      const path = node.aggregate === null ? groups : [...groups, instructionFor(node.id, 'scalar-reducer')];
      for (const child of node.children) {
        const reason = visit(child, path);
        if (reason) {
          return reason;
        }
      }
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
    members.push(
      Object.freeze({ object: node.id, instruction, groupInstructions: Object.freeze([...groups]) }),
    );
  };
  const reason = active ? visit(selected, []) : undefined;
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
  validateOrderedFieldProgram(program, admitted);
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
  const enabledAt = (node: FieldObjectDefinition, inherited: boolean): boolean | undefined => {
    const enabled = inherited && node.enabled;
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
  const members: FieldScalarDiagnosticMember[] = [];
  const instructionFor = (id: string, kind: FieldProgramInstruction['kind']): number => {
    const instruction = program.instructions.findIndex((candidate) => candidate.id === id);
    if (instruction < 0 || program.instructions[instruction].kind !== kind) {
      throw Error(`Wave phase diagnostic '${id}' does not match its program instruction`);
    }
    return instruction;
  };
  const visit = (node: FieldObjectDefinition, groups: readonly number[]): void => {
    if (!node.enabled) {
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

/** Roots with unequal n/lattice remain separate spans and share only identical native output requests. */
export function createOrderedFieldProgram(
  document: FieldDocument,
  admittedFieldDocument: ReadonlyMap<string, FieldObjectDefinition>,
  experiments: ExperimentReferences,
  active: FieldProgramBranch,
  requestedFieldRefs: readonly RequestedFieldRef[],
  /** Workspace/family/device analysis owner supplies effective n and world sampling frame. */
  validationLattice?: Readonly<{ samples: number; frame: CompositionFrame }>,
  /** Include a changed producer's closure or an organization subtree's active native descendants. */
  changedProducerIds?: readonly string[],
): OrderedFieldProgram {
  assertAdmittedTree(document, admittedFieldDocument);
  if (!Array.isArray(requestedFieldRefs)) {
    throw Error('Requested field references must be an array');
  }
  const branchId = active === 'painted' ? experiments.painted : experiments.living;
  const branch = document.root.children.find((child) => child.id === branchId);
  if (!branch) {
    throw Error(`Active '${active}' branch '${branchId}' is missing`);
  }
  const branchMembers = new Set<string>(),
    ancestors = new Map<string, readonly string[]>(),
    enabled = new Map<string, boolean>();
  const collect = (node: FieldObjectDefinition, parentEnabled: boolean, parents: readonly string[]): void => {
    branchMembers.add(node.id);
    ancestors.set(node.id, parents);
    enabled.set(node.id, parentEnabled && node.enabled);
    if (node.kind === 'group') {
      node.children.forEach((child) => collect(child, parentEnabled && node.enabled, [...parents, node.id]));
    }
  };
  collect(branch, document.root.enabled, []);
  const scalarAggregateId = active === 'living' ? experiments.scalarAggregate : null;
  const scalarAggregate =
    scalarAggregateId === null ? undefined : admittedFieldDocument.get(scalarAggregateId);
  if (
    scalarAggregateId !== null &&
    (!scalarAggregate || scalarAggregate.kind !== 'group' || scalarAggregate.aggregate?.kind !== 'scalar')
  ) {
    throw Error('Active Living branch has no designated scalar aggregate');
  }
  if (scalarAggregate) {
    fieldOutputUnits(admittedFieldDocument, { object: scalarAggregate.id, kind: 'scalar', output: 'value' });
  }

  if (validationLattice !== undefined) {
    validateLattice(validationLattice.samples, validationLattice.frame, 'Validation lattice');
  }
  const requested = requestedFieldRefs.map((item) => {
    if (!item || !item.ref) {
      throw Error('Requested field root requires a field reference');
    }
    const { ref, samples, frame } = item;
    const selection = toSelectionShape(ref);
    if (!branchMembers.has(ref.object)) {
      throw Error(`Requested output '${ref.object}' is outside active '${active}' branch`);
    }
    const units = fieldOutputUnits(admittedFieldDocument, ref);
    validateLattice(samples, frame, `Requested root '${ref.object}' lattice`);
    return {
      object: ref.object,
      selection: selection.shape,
      ...(selection.referencePhase === undefined ? {} : { referencePhase: selection.referencePhase }),
      outputUnits: units,
      samples,
      frame: { ...frame },
    };
  });
  const changed = new Set(changedProducerIds ?? []);
  for (const id of changed) {
    if (!branchMembers.has(id)) {
      throw Error(`Changed producer '${id}' is outside active '${active}' branch`);
    }
  }

  const instructions: FieldProgramInstruction[] = [],
    instructionById = new Map<string, number>();
  const push = (instruction: FieldProgramInstruction): number => {
    const prior = instructionById.get(instruction.id);
    if (prior !== undefined) {
      return prior;
    }
    const index = instructions.length;
    instructions.push(Object.freeze(instruction));
    instructionById.set(instruction.id, index);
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
  const emit = (node: FieldObjectDefinition, ancestorEnabled = true): number | undefined => {
    if (!ancestorEnabled || !node.enabled) {
      return undefined;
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
        family: node.producer.kind === 'orbital' ? 'orbital' : 'complex-wave',
        ...(node.producer.kind === 'orbital'
          ? { orbitalTermCount: node.producer.terms.length }
          : { geometry: node.producer.geometry }),
        output: nativeInfo(node).output,
      });
    }

    const aggregate = node.aggregate;
    const operands: OrderedOperand[] = [];
    for (let childIndex = 0; childIndex < node.children.length; childIndex++) {
      const child = node.children[childIndex];
      let childInstruction: number | undefined;
      if (child.enabled) {
        childInstruction = emit(child, ancestorEnabled && node.enabled);
      } else if (aggregate?.kind === 'scalar' && aggregate.method === 'subtract' && childIndex === 0) {
        childInstruction = typedZero(child);
      }
      if (aggregate && childInstruction !== undefined) {
        const selection = aggregate.childOutputs?.[child.id] ?? nativeSelectionForNode(child);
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
      createCombiner(aggregate.method);
      return push({ id: node.id, kind: 'scalar-reducer', method: aggregate.method, operands, output });
    }
    if (aggregate.kind === 'coherent-amplitude') {
      return push({ id: node.id, kind: 'coherent-amplitude-reducer', operands, output });
    }
    return push({ id: node.id, kind: 'incoherent-density-reducer', operands, output });
  };

  const emitTree = (node: FieldObjectDefinition, ancestorEnabled = true): void => {
    if (!ancestorEnabled || !node.enabled) {
      return;
    }
    if (node.kind === 'group' && node.aggregate === null) {
      node.children.forEach((child) => emitTree(child, true));
    } else {
      emit(node, true);
    }
  };
  emitTree(branch, document.root.enabled);
  const getOrEmitZero = (id: string): number => {
    const existing = instructionById.get(id);
    if (existing !== undefined) {
      return existing;
    }
    const node = admittedFieldDocument.get(id);
    if (!node) {
      throw Error(`Requested field '${id}' is not admitted`);
    }
    return typedZero(node);
  };

  const roots: FieldProgramRoot[] = [],
    requests: FieldProgramRequest[] = [],
    rootByKey = new Map<string, number>();
  let outputOffset = 0;
  for (const item of requested) {
    const instruction = getOrEmitZero(item.object),
      native = instructions[instruction];
    const selection = nativeSelection(native),
      output = native.output;
    const key = JSON.stringify([item.object, selection, output, item.samples, item.frame]);
    let rootIndex = rootByKey.get(key);
    if (rootIndex === undefined) {
      const sampleCount = item.samples ** 2;
      rootIndex = roots.length;
      rootByKey.set(key, rootIndex);
      roots.push({
        instruction,
        object: item.object,
        nativeSelection: selection,
        nativeOutput: output,
        samples: item.samples,
        frame: item.frame,
        sampleOffset: outputOffset,
        sampleCount,
        validationEntries: instructionClosure(instruction, instructions),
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

  let requiredValidation = new Set<number>();
  if (scalarAggregate && enabled.get(scalarAggregate.id)) {
    const index = instructionById.get(scalarAggregate.id);
    if (index === undefined) {
      throw Error('Active scalar aggregate has no lowered instruction');
    }
    unionInto(requiredValidation, instructionClosure(index, instructions));
  }
  const addValidationClosure = (index: number, allowCustom: boolean): void => {
    const closure = instructionClosure(index, instructions);
    if (
      !allowCustom &&
      closure.some((entry) => {
        const instruction = instructions[entry];
        return instruction.kind === 'resident-input' && instruction.inputKind === 'custom';
      })
    ) {
      return;
    }
    unionInto(requiredValidation, closure);
  };
  const addNativeDescendants = (node: FieldObjectDefinition): void => {
    if (!enabled.get(node.id)) {
      return;
    }
    if (node.kind === 'group') {
      const index = instructionById.get(node.id);
      if (index !== undefined && isReducer(instructions[index])) {
        addValidationClosure(index, false);
      }
      node.children.forEach(addNativeDescendants);
      return;
    }
    if (node.kind === 'field' && (node.producer.kind === 'painted' || node.producer.formula === 'custom')) {
      return;
    }
    const index = instructionById.get(node.id);
    if (index === undefined) {
      return;
    }
    addValidationClosure(index, false);
    for (const parentId of ancestors.get(node.id) ?? []) {
      const parentIndex = instructionById.get(parentId);
      if (parentIndex !== undefined && isReducer(instructions[parentIndex])) {
        addValidationClosure(parentIndex, false);
      }
    }
  };
  for (const id of changed) {
    if (!enabled.get(id)) {
      continue;
    }
    const index = instructionById.get(id);
    if (index === undefined) {
      const node = admittedFieldDocument.get(id);
      if (node?.kind !== 'group' || node.aggregate !== null) {
        throw Error(`Changed producer '${id}' has no active lowered instruction`);
      }
      addNativeDescendants(node);
      continue;
    }
    addValidationClosure(index, true);
    for (const parentId of ancestors.get(id) ?? []) {
      const parentIndex = instructionById.get(parentId);
      if (parentIndex !== undefined && isReducer(instructions[parentIndex])) {
        addValidationClosure(parentIndex, true);
      }
    }
  }

  if (requiredValidation.size > 0 && !validationLattice) {
    throw Error(
      'Required field validation needs an explicit analysis lattice (effective samples and world frame)',
    );
  }
  const jobs: FieldProgramJob[] = roots.map((root, nativeRoot) => ({
    nativeRoot,
    validationEntries: [...root.validationEntries],
    samples: root.samples,
    frame: { ...root.frame },
    invocationOffset: 0,
    invocationCount: root.sampleCount,
  }));
  if (requiredValidation.size > 0) {
    const lattice = validationLattice!;
    const sameLatticeJob = jobs.find(
      (job) => job.samples === lattice.samples && sameFrame(job.frame, lattice.frame),
    );
    if (sameLatticeJob) {
      const merged = [...new Set([...sameLatticeJob.validationEntries, ...requiredValidation])].toSorted(
        (a, b) => a - b,
      );
      const position = jobs.indexOf(sameLatticeJob);
      jobs[position] = { ...sameLatticeJob, validationEntries: merged };
    } else {
      jobs.push({
        validationEntries: [...requiredValidation].toSorted((a, b) => a - b),
        samples: lattice.samples,
        frame: { ...lattice.frame },
        invocationOffset: 0,
        invocationCount: lattice.samples ** 2,
      });
    }
  }
  let invocationOffset = 0;
  for (let i = 0; i < jobs.length; i++) {
    const job = jobs[i];
    jobs[i] = { ...job, invocationOffset };
    invocationOffset += job.invocationCount;
    if (!Number.isSafeInteger(invocationOffset)) {
      throw Error('Field program invocation span exceeds safe integer range');
    }
  }
  const validationEntries = [...new Set(jobs.flatMap((job) => job.validationEntries))].toSorted(
    (a, b) => a - b,
  );
  const result: OrderedFieldProgram = Object.freeze({
    branch: active,
    instructions: Object.freeze(instructions),
    roots: Object.freeze(
      roots.map((root) =>
        Object.freeze({
          ...root,
          frame: Object.freeze({ ...root.frame }),
          validationEntries: Object.freeze([...root.validationEntries]),
        }),
      ),
    ),
    requests: Object.freeze(requests.map((request) => Object.freeze(request))),
    jobs: Object.freeze(
      jobs.map((job) =>
        Object.freeze({
          ...job,
          frame: Object.freeze({ ...job.frame }),
          validationEntries: Object.freeze([...job.validationEntries]),
        }),
      ),
    ),
    validationEntries: Object.freeze(validationEntries),
  });
  validateOrderedFieldProgram(result, admittedFieldDocument);
  return result;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

const admittedScalarUnits: readonly ScalarUnit[] = [
  'legacy-value',
  'dimensionless',
  'a0^-3/2',
  'a0^-3',
  'radian',
  'world/scene-second',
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
function validSelection(value: unknown): value is FieldSelectionShape {
  if (!isRecord(value)) {
    return false;
  }
  if (value.kind === 'scalar') {
    return (
      ((value.output === 'value' || value.output === 'density') && value.projection === undefined) ||
      (value.output === 'amplitude' &&
        ['density', 'phase', 'signed-amplitude'].includes(String(value.projection))) ||
      (value.output === 'velocity' && value.projection === 'magnitude')
    );
  }
  if (value.kind === 'vector') {
    return value.output === 'velocity' && value.meaning === 'velocity';
  }
  return value.kind === 'complex' && value.output === 'amplitude';
}
function sameSelection(a: FieldSelectionShape, b: FieldSelectionShape): boolean {
  if (a.kind !== b.kind || a.output !== b.output) {
    return false;
  }
  if (a.kind === 'vector' && b.kind === 'vector') {
    return a.meaning === b.meaning;
  }
  if ('projection' in a && 'projection' in b) {
    return a.projection === b.projection;
  }
  return !('projection' in a) && !('projection' in b);
}
function sameOutput(a: FieldInstructionOutput, b: FieldInstructionOutput): boolean {
  return a.nativeKind === b.nativeKind && a.units === b.units;
}
function nativeSelection(instruction: FieldProgramInstruction): FieldSelectionShape {
  if (instruction.kind === 'typed-zero') {
    return instruction.nativeSelection;
  }
  if (
    instruction.kind === 'native-scalar' ||
    instruction.kind === 'resident-input' ||
    instruction.kind === 'scalar-reducer'
  ) {
    return { kind: 'scalar', output: 'value' };
  }
  if (instruction.kind === 'vector') {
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
    native.kind === 'vector' &&
    requested.kind === 'scalar' &&
    requested.output === 'velocity' &&
    requested.projection === 'magnitude'
  ) {
    return { nativeKind: 'scalar', units: output.units };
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
  }
  return undefined;
}
function validFrame(frame: unknown): frame is CompositionFrame {
  return (
    isRecord(frame) &&
    [frame.x, frame.y, frame.size, frame.rotation].every(
      (value) => typeof value === 'number' && Number.isFinite(value),
    ) &&
    (frame.size as number) > 0
  );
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
  if (
    selection.kind === 'scalar' &&
    selection.output === 'amplitude' &&
    selection.projection === 'signed-amplitude'
  ) {
    return { ...selection, projection: { kind: 'signed-amplitude', referencePhase: 0 }, object };
  }
  if (selection.kind === 'scalar' && selection.output === 'amplitude' && selection.projection === 'density') {
    return { ...selection, projection: { kind: 'density' }, object };
  }
  if (selection.kind === 'scalar' && selection.output === 'amplitude' && selection.projection === 'phase') {
    return { ...selection, projection: { kind: 'phase' }, object };
  }
  if (selection.kind === 'scalar' && selection.output === 'velocity') {
    return { ...selection, projection: { kind: 'magnitude' }, object };
  }
  return { ...selection, object } as FieldRef;
}

function toSelectionShape(ref: FieldRef): Readonly<{ shape: FieldSelectionShape; referencePhase?: number }> {
  if (ref.kind === 'scalar' && ref.output === 'amplitude') {
    return {
      shape: { kind: 'scalar', output: 'amplitude', projection: ref.projection.kind },
      ...(ref.projection.kind === 'signed-amplitude'
        ? { referencePhase: ref.projection.referencePhase }
        : {}),
    };
  }
  if (ref.kind === 'scalar' && ref.output === 'velocity') {
    return { shape: { kind: 'scalar', output: 'velocity', projection: 'magnitude' } };
  }
  if (ref.kind === 'scalar') {
    return { shape: { kind: 'scalar', output: ref.output } };
  }
  if (ref.kind === 'vector') {
    return { shape: { kind: 'vector', output: 'velocity', meaning: 'velocity' } };
  }
  return { shape: { kind: 'complex', output: 'amplitude' } };
}
function nativeSelectionForNode(node: FieldObjectDefinition): FieldSelectionShape | undefined {
  if (node.kind === 'field') {
    return { kind: 'scalar', output: 'value' };
  }
  if (node.kind === 'vector-field') {
    return { kind: 'vector', output: 'velocity', meaning: 'velocity' };
  }
  if (node.kind === 'complex-field') {
    return { kind: 'complex', output: 'amplitude' };
  }
  if (node.aggregate?.kind === 'scalar') {
    return { kind: 'scalar', output: 'value' };
  }
  if (node.aggregate?.kind === 'coherent-amplitude') {
    return { kind: 'complex', output: 'amplitude' };
  }
  if (node.aggregate?.kind === 'incoherent-density') {
    return { kind: 'scalar', output: 'density' };
  }
  return undefined;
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
function validateLattice(samples: number, frame: CompositionFrame, label: string): void {
  if (!Number.isSafeInteger(samples) || samples < 2 || samples > 1024) {
    throw Error(`${label} samples must be 2–1024`);
  }
  validateCompositionFrame(frame);
  if (
    ![frame.x, frame.y, frame.size, frame.rotation].every((value) => Number.isFinite(Math.fround(value))) ||
    Math.fround(frame.size) <= 0
  ) {
    throw Error(`${label} frame must be representable in Float32`);
  }
}
function assertAdmittedTree(
  document: FieldDocument,
  index: ReadonlyMap<string, FieldObjectDefinition>,
): void {
  if (
    !document ||
    document.format !== 'field-explorer' ||
    document.version !== 2 ||
    !document.root ||
    document.root.kind !== 'group' ||
    !Array.isArray(document.root.children) ||
    document.root.children.length !== 2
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
  if (index.get(document.root.id) !== document.root) {
    throw Error('Admitted field index does not match document root');
  }
  visit(document.root.children[0]);
  visit(document.root.children[1]);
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
function unionInto(target: Set<number>, values: readonly number[]): void {
  for (const value of values) {
    target.add(value);
  }
}
function isReducer(instruction: FieldProgramInstruction): boolean {
  return (
    instruction.kind === 'scalar-reducer' ||
    instruction.kind === 'coherent-amplitude-reducer' ||
    instruction.kind === 'incoherent-density-reducer'
  );
}
function sameFrame(a: CompositionFrame, b: CompositionFrame): boolean {
  return a.x === b.x && a.y === b.y && a.size === b.size && a.rotation === b.rotation;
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
      right: [...producer.slice.right] as [number, number, number],
      up: [...producer.slice.up] as [number, number, number],
      bohrPerLocalUnit: producer.slice.bohrPerLocalUnit,
    },
    orientation: producer.orientation.map(
      (axis) => [...axis] as [number, number, number],
    ) as unknown as Extract<ComplexProducer, { kind: 'orbital' }>['orientation'],
  };
}

/** Generator-boundary verification for instruction order/families/units/jobs. The admitted index is optional. */
export function validateOrderedFieldProgram(
  program: OrderedFieldProgram,
  admittedFieldDocument?: ReadonlyMap<string, FieldObjectDefinition>,
): void {
  if (
    !isRecord(program) ||
    !['painted', 'living'].includes(String(program.branch)) ||
    !Array.isArray(program.instructions) ||
    !Array.isArray(program.roots) ||
    !Array.isArray(program.requests) ||
    !Array.isArray(program.jobs) ||
    !Array.isArray(program.validationEntries)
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
      ids.has(rawInstruction.id)
    ) {
      throw Error('Instruction ids must be unique nonempty strings');
    }
    const instruction = rawInstruction as unknown as FieldProgramInstruction;
    ids.add(instruction.id);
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
        if (
          output.nativeKind !== 'scalar' ||
          (instruction.method === 'product' && !['legacy-value', 'dimensionless'].includes(output.units))
        ) {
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
      !Number.isSafeInteger(root.samples) ||
      root.samples < 2 ||
      root.samples > 1024 ||
      !validFrame(root.frame) ||
      root.sampleOffset !== sampleOffset ||
      root.sampleCount !== root.samples ** 2
    ) {
      throw Error(`Invalid native root ${i}`);
    }
    const instruction = instructions[root.instruction];
    if (
      instruction.id !== root.object ||
      !sameSelection(nativeSelection(instruction), root.nativeSelection) ||
      !sameOutput(instruction.output, root.nativeOutput)
    ) {
      throw Error(`Native root ${i} points to mismatched output`);
    }
    const key = JSON.stringify([
      root.object,
      root.nativeSelection,
      root.nativeOutput,
      root.samples,
      root.frame,
    ]);
    if (rootKeys.has(key)) {
      throw Error(`Duplicate native root '${root.object}'`);
    }
    rootKeys.add(key);
    sampleOffset += root.sampleCount;
    validateIndexList(root.validationEntries, instructions, [root.instruction]);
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
  const jobUnion = new Set<number>(),
    rootsWithJobs = new Set<number>();
  for (let i = 0; i < program.jobs.length; i++) {
    const rawJob: unknown = program.jobs[i];
    if (!isRecord(rawJob)) {
      throw Error(`Invalid field job ${i}`);
    }
    const job = rawJob as unknown as FieldProgramJob;
    if (
      !Number.isSafeInteger(job.samples) ||
      job.samples < 2 ||
      job.samples > 1024 ||
      !validFrame(job.frame) ||
      job.invocationOffset !== invocationOffset ||
      job.invocationCount !== job.samples ** 2
    ) {
      throw Error(`Invalid field job ${i}`);
    }
    const closure = validateIndexList(job.validationEntries, instructions);
    if (closure.size === 0) {
      throw Error(`Field job ${i} has no validation closure`);
    }
    closure.forEach((index) => jobUnion.add(index));
    if (job.nativeRoot !== undefined) {
      if (!Number.isInteger(job.nativeRoot) || job.nativeRoot < 0 || job.nativeRoot >= program.roots.length) {
        throw Error(`Invalid job root ${i}`);
      }
      const root = program.roots[job.nativeRoot];
      if (
        root.samples !== job.samples ||
        !sameFrame(root.frame, job.frame) ||
        root.validationEntries.some((index: number) => !closure.has(index)) ||
        !closure.has(root.instruction)
      ) {
        throw Error(`Field job ${i} omits its root closure`);
      }
      if (rootsWithJobs.has(job.nativeRoot)) {
        throw Error(`Native root ${job.nativeRoot} has duplicate jobs`);
      }
      rootsWithJobs.add(job.nativeRoot);
    }
    invocationOffset += job.invocationCount;
  }
  for (let i = 0; i < program.jobs.length; i++) {
    const job = program.jobs[i];
    if (job.nativeRoot !== undefined) {
      continue;
    }
    const closure = new Set<number>(job.validationEntries);
    const sameLattice = program.jobs.some(
      (other, j) => j !== i && other.samples === job.samples && sameFrame(other.frame, job.frame),
    );
    if (sameLattice) {
      throw Error('Validation-only job duplicates a lattice that can be merged into one job');
    }
    if ([...closure].some((index) => !program.validationEntries.includes(index))) {
      throw Error('Validation-only job is outside the program validation union');
    }
  }
  if (rootsWithJobs.size !== program.roots.length) {
    throw Error('Each native root requires exactly one output job');
  }
  const globalClosure = new Set(program.validationEntries);
  if (
    globalClosure.size !== program.validationEntries.length ||
    globalClosure.size !== jobUnion.size ||
    [...globalClosure].some((index) => !jobUnion.has(index))
  ) {
    throw Error('Program validation entries must equal the union of job closures');
  }
  if (program.roots.length === 0 && program.jobs.some((job) => job.nativeRoot !== undefined)) {
    throw Error('Validation-only program cannot reference a native root');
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
    const node = admitted.get(instruction.id);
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
      instruction.kind === 'resident-input' &&
      (node.kind !== 'field' ||
        (node.producer.kind === 'painted'
          ? 'painted'
          : node.producer.formula === 'custom'
            ? 'custom'
            : '') !== instruction.inputKind ||
        (instruction.inputKind === 'custom' &&
          node.producer.kind === 'influence' &&
          node.producer.code !== instruction.customCode))
    ) {
      throw Error(`Resident input mismatch for '${instruction.id}'`);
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
          : node.producer.geometry !== instruction.geometry))
    ) {
      throw Error(`Complex family mismatch for '${instruction.id}'`);
    }
    if (
      instruction.kind === 'scalar-reducer' ||
      instruction.kind === 'coherent-amplitude-reducer' ||
      instruction.kind === 'incoherent-density-reducer'
    ) {
      if (node.kind !== 'group' || node.aggregate === null) {
        throw Error(`Reducer is not admitted on '${instruction.id}'`);
      }
      if (
        (instruction.kind === 'scalar-reducer' &&
          (node.aggregate.kind !== 'scalar' || node.aggregate.method !== instruction.method)) ||
        (instruction.kind === 'coherent-amplitude-reducer' && node.aggregate.kind !== 'coherent-amplitude') ||
        (instruction.kind === 'incoherent-density-reducer' && node.aggregate.kind !== 'incoherent-density')
      ) {
        throw Error(`Reducer mismatch for '${instruction.id}'`);
      }
    }
    const unit = fieldOutputUnits(admitted, admittedRef(nativeSelection(instruction), instruction.id));
    if (unit !== instruction.output.units) {
      throw Error(`Admitted native units mismatch for '${instruction.id}'`);
    }
  }
}

/** Resolves shared poses and runtime input offsets without reading/copying resident sample arrays. */
export function prepareFieldProgram(
  program: OrderedFieldProgram,
  document: FieldDocument,
  state: SpatialRuntimeState,
  residentInputs: readonly ResidentInputBinding[],
): PreparedFieldProgram {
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
  document.root.children.forEach(visit);
  validateOrderedFieldProgram(program, nodes);
  const frames = spatialWorldFrames(document.root, state);
  const frameFor = (id: string): CompositionFrame => {
    const frame = frames.get(id);
    if (!frame) {
      throw Error(`Missing current spatial frame for '${id}'`);
    }
    validateCompositionFrame(frame);
    return { ...frame };
  };
  const usedInstructions = new Set(program.jobs.flatMap((job) => job.validationEntries));
  const descriptors: FieldNumericDescriptor[] = [];
  for (let instructionIndex = 0; instructionIndex < program.instructions.length; instructionIndex++) {
    if (!usedInstructions.has(instructionIndex)) {
      continue;
    }
    const instruction = program.instructions[instructionIndex],
      node = nodes.get(instruction.id);
    if (!node) {
      throw Error(`Field program instruction '${instruction.id}' is missing from the document`);
    }
    if (instruction.kind === 'typed-zero') {
      descriptors.push({ instruction: instructionIndex, id: instruction.id, kind: 'typed-zero' });
      continue;
    }
    const frame = frameFor(instruction.id);
    if (instruction.kind === 'native-scalar' && node.kind === 'field' && node.producer.kind === 'influence') {
      descriptors.push({
        instruction: instructionIndex,
        id: instruction.id,
        kind: 'native-scalar',
        frame,
        time: state.time,
        ...(nativeWaveInfluenceIds.includes(instruction.formula as (typeof nativeWaveInfluenceIds)[number])
          ? { wrappedWaveTime: nativeInfluenceWaveTime(state.time) }
          : {}),
        gain: node.gain,
        offset: node.offset,
        softness: node.producer.softness,
      });
    } else if (instruction.kind === 'resident-input' && node.kind === 'field') {
      if (node.producer.kind === 'painted' && instruction.inputKind === 'painted') {
        descriptors.push({
          instruction: instructionIndex,
          id: instruction.id,
          kind: 'painted',
          frame,
          gain: node.gain,
          offset: node.offset,
        });
      } else if (node.producer.kind === 'influence' && instruction.inputKind === 'custom') {
        descriptors.push({
          instruction: instructionIndex,
          id: instruction.id,
          kind: 'custom',
          frame,
          time: state.time,
          gain: node.gain,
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
    } else {
      throw Error(`Field instruction family changed for '${instruction.id}'`);
    }
  }

  if (!Array.isArray(residentInputs)) {
    throw Error('Resident input bindings must be an array');
  }
  const bindingByKey = new Map<string, ResidentInputBinding>();
  for (const binding of residentInputs) {
    if (
      !Number.isInteger(binding.job) ||
      binding.job < 0 ||
      binding.job >= program.jobs.length ||
      typeof binding.id !== 'string' ||
      !binding.id ||
      !Number.isSafeInteger(binding.wordOffset) ||
      binding.wordOffset < 0 ||
      !Number.isSafeInteger(binding.samples) ||
      binding.samples < 2 ||
      binding.samples > 1024
    ) {
      throw Error('Invalid resident input binding');
    }
    const key = `${binding.job}\u0000${binding.id}\u0000${binding.samples}`;
    if (bindingByKey.has(key)) {
      throw Error(`Duplicate resident input binding for '${binding.id}' job ${binding.job}`);
    }
    bindingByKey.set(key, binding);
  }
  const preparedInputs: ResidentInputDescriptor[] = [];
  const usedBindings = new Set<string>();
  for (let jobIndex = 0; jobIndex < program.jobs.length; jobIndex++) {
    const job = program.jobs[jobIndex];
    for (const instructionIndex of job.validationEntries) {
      const instruction = program.instructions[instructionIndex];
      if (instruction.kind !== 'resident-input') {
        continue;
      }
      const node = nodes.get(instruction.id);
      if (node?.kind !== 'field') {
        throw Error(`Resident input '${instruction.id}' is missing from document`);
      }
      const samples =
        instruction.inputKind === 'painted' && node.producer.kind === 'painted'
          ? node.producer.samples
          : job.samples;
      const key = `${jobIndex}\u0000${instruction.id}\u0000${samples}`,
        binding = bindingByKey.get(key);
      if (!binding) {
        throw Error(
          `Missing resident ${instruction.inputKind} binding for '${instruction.id}' at ${samples} samples in job ${jobIndex}`,
        );
      }
      usedBindings.add(key);
      preparedInputs.push({
        instruction: instructionIndex,
        job: jobIndex,
        id: instruction.id,
        kind: instruction.inputKind,
        wordOffset: binding.wordOffset,
        samples,
        dimensions: [samples, samples],
        // Custom values already include the producer transform at job-lattice positions.
        frame: instruction.inputKind === 'custom' ? { ...job.frame } : frameFor(instruction.id),
        reconstruction: 'component-bilinear',
        outside: 'unavailable',
      });
    }
  }
  if (usedBindings.size !== bindingByKey.size) {
    throw Error('Resident input bindings include entries unused by any job closure');
  }
  return Object.freeze({
    program,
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
