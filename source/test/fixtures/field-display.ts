import { identityCompositionFrame as frame } from '../../composition';
import type { CombineMethod } from '../../field';
import type { NativeInfluenceId } from '../../fields/native-influence';
import type {
  FieldNumericDescriptor,
  FieldProgramInstruction,
  PreparedFieldProgram,
} from '../../runtime/field-plan';

export function displayFixture(
  formulas: readonly NativeInfluenceId[] = ['blob'],
  method: CombineMethod = 'sum',
  residents: readonly ('painted' | 'custom')[] = [],
): PreparedFieldProgram {
  const output = { nativeKind: 'scalar', units: 'dimensionless' } as const;
  const instructions: FieldProgramInstruction[] = formulas.map((formula, i) => ({
    id: `native-${i}`,
    kind: 'native-scalar',
    formula,
    output,
  }));
  const descriptors: FieldNumericDescriptor[] = formulas.map((_, i) => ({
    instruction: i,
    id: `native-${i}`,
    kind: 'native-scalar',
    frame: { ...frame, x: 0.4 + i * 0.005, size: 0.8, rotation: 0.2 },
    gain: i % 2 ? -0.2 : 0.3,
    offset: -0.1,
    softness: 0.12,
    time: 3600.37,
  }));
  const residentInputs: PreparedFieldProgram['residentInputs'][number][] = [];
  for (const kind of residents) {
    const instruction = instructions.length,
      id = `${kind}-${instruction}`;
    instructions.push({
      id,
      kind: 'resident-input',
      inputKind: kind,
      output,
      sampleLayout: kind === 'painted' ? 'authored-field' : 'common-lattice',
      outside: 'unavailable',
      ...(kind === 'custom' ? { customCode: 'return x - y;' } : {}),
    });
    descriptors.push(
      kind === 'custom'
        ? { instruction, id, kind, frame, gain: -0.4, offset: 0.1, time: 3600.37, softness: 0.12 }
        : { instruction, id, kind, frame, gain: 0.6, offset: -0.2 },
    );
    const samples = kind === 'painted' ? 2 : 3;
    residentInputs.push({
      instruction,
      job: 0,
      id,
      kind,
      wordOffset: 5 + residentInputs.length * 9,
      samples,
      dimensions: [samples, samples],
      frame: { ...frame },
      reconstruction: 'component-bilinear',
      outside: 'unavailable',
    });
  }
  const index = instructions.length;
  instructions.push({
    id: 'selected',
    kind: 'scalar-reducer',
    method,
    output,
    operands: instructions.map((_, instruction) => ({
      instruction,
      selection: { kind: 'scalar', output: 'value' },
      selectedOutput: output,
    })),
  });
  descriptors.push({
    instruction: index,
    id: 'selected',
    kind: 'scalar-reducer',
    frame,
    gain: 0.7,
    offset: 0.05,
  });
  const validationEntries = instructions.map((_, i) => i);
  const root = {
    instruction: index,
    object: 'selected',
    nativeSelection: { kind: 'scalar', output: 'value' } as const,
    nativeOutput: output,
    samples: 3,
    frame: { ...frame },
    sampleOffset: 0,
    sampleCount: 9,
    validationEntries,
  };
  return {
    program: {
      branch: 'living',
      instructions,
      roots: [root],
      requests: [
        { nativeRoot: 0, object: root.object, selection: root.nativeSelection, outputUnits: output.units },
      ],
      jobs: [
        {
          nativeRoot: 0,
          samples: 3,
          frame: root.frame,
          invocationOffset: 0,
          invocationCount: 9,
          validationEntries,
        },
      ],
      validationEntries,
    },
    descriptors,
    residentInputs,
  };
}
