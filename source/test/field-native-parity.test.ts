import { expect, test } from 'vite-plus/test';

import { identityCompositionFrame } from '../composition';
import {
  nativeInfluenceIds,
  nativeWaveInfluenceIds,
  nativeInfluenceWaveTime,
} from '../fields/native-influence';
import {
  validateFieldDocument,
  type ExperimentReferences,
  type FieldDocument,
  type FieldGroupDefinition,
  type ScalarFieldObject,
} from '../model/field-document';
import { scalarObjectDefaults } from '../model/scalar-document';
import { createOrderedFieldProgram, prepareFieldProgram } from '../runtime/field-plan';
import { createSpatialState } from '../runtime/spatial-state';

const refs: ExperimentReferences = { painted: '$painted', living: '$living', scalarAggregate: '$scalar' };
const frame = { ...identityCompositionFrame };
const base = (id: string) => ({ ...scalarObjectDefaults(id), motion: { mode: 'still' as const } });

function nativeDocument(): FieldDocument {
  const fields: ScalarFieldObject[] = nativeInfluenceIds.map((formula, index) => ({
    ...base(`native-${formula}`),
    kind: 'field',
    frame: { ...frame, size: 0.25 },
    gain: 0.7 + index * 0.025,
    offset: (index - 8) * 0.013,
    producer: { kind: 'influence', formula, code: '', softness: 0.12 + (index % 3) * 0.07 },
  }));
  const painted: ScalarFieldObject = {
    ...base('$painted'),
    kind: 'field',
    gain: 1,
    offset: 0,
    producer: { kind: 'painted', samples: 2, values: [0, 0, 0, 0] },
  };
  const scalar: FieldGroupDefinition = {
    ...base('$scalar'),
    kind: 'group',
    children: fields,
    memberMotion: { mode: 'still' },
    aggregate: { kind: 'scalar', method: 'sum', units: 'dimensionless', gain: 1, offset: 0 },
  };
  const living: FieldGroupDefinition = {
    ...base('$living'),
    kind: 'group',
    children: [scalar],
    memberMotion: { mode: 'still' },
    aggregate: null,
  };
  const root: FieldGroupDefinition = {
    ...base('$document'),
    kind: 'group',
    children: [painted, living],
    memberMotion: { mode: 'still' },
    aggregate: null,
  };
  return { format: 'field-explorer', version: 2, root };
}

test('active field preparation packs all native formulas and wraps only wave phases', () => {
  const document = nativeDocument();
  const admitted = validateFieldDocument(document, refs);
  const program = createOrderedFieldProgram(
    document,
    admitted,
    refs,
    'living',
    nativeInfluenceIds.map((formula) => ({
      ref: { object: `native-${formula}`, kind: 'scalar', output: 'value' },
      samples: 17,
      frame,
    })),
    { samples: 17, frame },
  );
  const state = { ...createSpatialState(document.root), time: 3600.37 };
  const prepared = prepareFieldProgram(program, document, state, []);
  const descriptors = prepared.descriptors.filter((descriptor) => descriptor.kind === 'native-scalar');

  expect(program.instructions.filter((instruction) => instruction.kind === 'native-scalar')).toHaveLength(
    nativeInfluenceIds.length,
  );
  expect(descriptors).toHaveLength(nativeInfluenceIds.length);
  for (const id of nativeInfluenceIds) {
    const descriptor = descriptors.find((item) => item.id === `native-${id}`);
    expect(descriptor).toMatchObject({ kind: 'native-scalar', time: state.time });
    if (nativeWaveInfluenceIds.includes(id as (typeof nativeWaveInfluenceIds)[number])) {
      expect(descriptor).toMatchObject({ wrappedWaveTime: nativeInfluenceWaveTime(state.time) });
    } else {
      expect(descriptor).not.toHaveProperty('wrappedWaveTime');
    }
  }
});

test('native formula preparation remains valid through realistic scene-hour clocks', () => {
  const document = nativeDocument();
  const admitted = validateFieldDocument(document, refs);
  const request = [
    { ref: { object: 'native-noise', kind: 'scalar', output: 'value' } as const, samples: 3, frame },
  ];
  const program = createOrderedFieldProgram(document, admitted, refs, 'living', request, {
    samples: 3,
    frame,
  });
  for (const time of [0, 0.37, 1000.37, 3600.37, 28800.37]) {
    const prepared = prepareFieldProgram(
      program,
      document,
      { ...createSpatialState(document.root), time },
      [],
    );
    expect(prepared.descriptors.find((descriptor) => descriptor.id === 'native-noise')).toMatchObject({
      kind: 'native-scalar',
      time,
    });
  }
});
