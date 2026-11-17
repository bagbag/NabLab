import {
  scalarObjectDefaults,
  type ScalarDocument,
  type ScalarGroupDefinition,
} from '../../model/scalar-document';

export function createGaussianDocument(): ScalarDocument {
  const group: ScalarGroupDefinition = {
    ...scalarObjectDefaults('moving'),
    kind: 'group',
    name: 'Moving group',
    initialVelocity: { x: 0.065, y: -0.035 },
    motion: { mode: 'drift' },
    memberMotion: { mode: 'still' },
    aggregate: { kind: 'scalar', method: 'sum', gain: 1, offset: 0 },
    children: [
      {
        ...scalarObjectDefaults('blob'),
        kind: 'field',
        name: 'Gaussian',
        frame: { x: 0.5, y: 0.5, size: 0.18, rotation: 0 },
        gain: 1,
        offset: 0,
        producer: { kind: 'influence', formula: 'blob', code: '', softness: 0.12 },
      },
    ],
  };
  return {
    format: 'nablab',
    version: 1,
    samples: 64,
    selectedField: { object: 'root', output: 'value', kind: 'scalar' },
    root: {
      ...scalarObjectDefaults('root'),
      kind: 'group',
      name: 'Field',
      motion: { mode: 'still' },
      memberMotion: { mode: 'still' },
      aggregate: { kind: 'scalar', method: 'sum', gain: 1, offset: 0 },
      children: [group],
    },
  };
}

export function createPaintedSaddleDocument(): ScalarDocument {
  const base = createGaussianDocument();
  return {
    ...base,
    samples: 2,
    root: {
      ...base.root,
      children: [
        {
          ...scalarObjectDefaults('painted'),
          kind: 'field',
          name: 'Painted saddle',
          motion: { mode: 'still' },
          gain: 1,
          offset: 0,
          producer: { kind: 'painted', samples: 2, values: [1, 0, 0, 1] },
        },
      ],
    },
  };
}
