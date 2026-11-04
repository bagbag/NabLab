import { paletteDefaultBounds } from '../../looks';
// Builds legacy version-1 scalar documents and recipes; production only decodes them (see field-recipe-migration).
import {
  maxRecipeBytes,
  scalarObjectDefaults,
  validateScalarDocument,
  validateScalarWorkspace,
  type ScalarDocument,
  type ScalarGroupDefinition,
  type ScalarObjectDefinition,
  type ScalarRecipe,
  type ScalarWorkspace,
} from '../../model/scalar-document';

export function defaultScalarWorkspace(): ScalarWorkspace {
  return {
    palette: 'viridis',
    shading: 'heatmap',
    threshold: { level: 0.5, min: 0, max: 1, automatic: true, averagingSeconds: 1 },
    contour: true,
    ambiguity: 'center',
    speed: 1,
    playing: true,
    grid: false,
    values: false,
    fixedColorBounds: paletteDefaultBounds('viridis'),
  };
}

export function encodeScalarRecipe(
  document: ScalarDocument,
  workspace: ScalarWorkspace = defaultScalarWorkspace(),
): string {
  validateScalarDocument(document);
  validateScalarWorkspace(workspace);
  const checkMotionIdentity = (node: ScalarObjectDefinition): void => {
    if (node.motionKey !== undefined && node.motionKey !== node.id) {
      throw Error('Motion identity overrides require a version 2 recipe');
    }
    if (node.kind === 'group') {
      node.children.forEach(checkMotionIdentity);
    }
  };
  checkMotionIdentity(document.root);
  const { format, version, ...scene } = document;
  const text = JSON.stringify({ format, version, scene, workspace } satisfies ScalarRecipe);
  if (new TextEncoder().encode(text).byteLength > maxRecipeBytes) {
    throw new Error('Recipe exceeds 64 MiB');
  }
  return text;
}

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
    format: 'field-explorer',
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
