import type { FieldGroupDefinition, FieldObjectDefinition } from './field-document';
import { scalarObjectDefaults, type ShapeProducer } from './scalar-document';
import type { ObjectAppearance } from './scene-presentation';

type Extra = Readonly<{ appearance?: ObjectAppearance; enabled?: boolean }>;
type Frame = Readonly<{ x: number; y: number; size: number; rotation?: number }>;

/** A still shape of a gas scene, solid inside. */
export const gasShape = (
  id: string,
  name: string,
  { rotation = 0, ...frame }: Frame,
  producer: ShapeProducer,
  extra: Extra = {},
): FieldObjectDefinition => ({
  ...scalarObjectDefaults(id),
  name,
  frame: { ...frame, rotation },
  motion: { mode: 'still' },
  kind: 'field',
  gain: 1,
  offset: 0,
  producer,
  ...extra,
});

/** Several shapes as one solid. */
export const gasUnion = (
  id: string,
  name: string,
  frame: Readonly<{ x: number; y: number }>,
  children: readonly FieldObjectDefinition[],
  extra: Extra = {},
): FieldGroupDefinition => ({
  ...scalarObjectDefaults(id),
  name,
  frame: { ...frame, size: 1, rotation: 0 },
  motion: { mode: 'still' },
  kind: 'group',
  aggregate: {
    kind: 'scalar',
    method: 'union',
    units: 'world',
    gain: 1,
    offset: 0,
    blend: { width: 0, profile: 'circular' },
  },
  memberMotion: { mode: 'still' },
  children,
  ...extra,
});
