import type { Look } from '../looks';
import type { FieldGroupDefinition, FieldObjectDefinition, GridFieldObject } from './field-document';
import { scalarObjectDefaults } from './scalar-document';

/** Everything a heat scene is made of. Its temperatures are in °C. */
export type HeatScene = Readonly<{
  grid: GridFieldObject;
  media: FieldGroupDefinition[];
  look: Look;
  camera: Readonly<{ x: number; y: number; zoom: number }>;
  /** The coldest and hottest colour. */
  bounds: Readonly<{ min: number; max: number }>;
  /** Ribbons and arrows follow the air instead of the heat. */
  wind?: boolean;
}>;

/** The middle of every heat scene's grid. */
export const centre = 0.5;
/** Edges far thinner than a node, or a held body would hold its rim a little off its temperature. */
export const softness = 1 / (64 * 256);

export const object = (id: string, name: string, x: number, y: number, size: number) => ({
  ...scalarObjectDefaults(id),
  name,
  frame: { x, y, size, rotation: 0 },
  motion: { mode: 'still' as const },
});
export const disc = (
  id: string,
  name: string,
  x: number,
  y: number,
  size: number,
): FieldObjectDefinition => ({
  ...object(id, name, x, y, size),
  kind: 'field',
  producer: { kind: 'shape', shape: 'circle', softness },
  gain: 1,
  offset: 0,
});
/** From one corner to the other, in world units from the middle of the grid. */
export type Box = readonly [left: number, top: number, right: number, bottom: number];
export const box = (id: string, name: string, [left, top, right, bottom]: Box): FieldObjectDefinition => ({
  ...object(id, name, centre + (left + right) / 2, centre + (top + bottom) / 2, (bottom - top) / 2),
  kind: 'field',
  producer: { kind: 'shape', shape: 'box', aspect: (right - left) / (bottom - top), softness },
  gain: 1,
  offset: 0,
});
export const combine = (
  id: string,
  name: string,
  children: readonly FieldObjectDefinition[],
  aggregate: NonNullable<FieldGroupDefinition['aggregate']>,
): FieldGroupDefinition => ({
  ...object(id, name, centre, centre, 1),
  kind: 'group',
  aggregate,
  memberMotion: { mode: 'still' },
  children,
});
export const sum = (
  id: string,
  name: string,
  children: readonly FieldObjectDefinition[],
  { gain = 1, offset = 0 } = {},
) => combine(id, name, children, { kind: 'scalar', method: 'sum', units: 'dimensionless', gain, offset });
/** Adds up shapes that each count as `gain` inside and 0 outside. */
export const cover = (id: string, name: string, shapes: readonly FieldObjectDefinition[], gain = 1) =>
  combine(id, name, shapes, {
    kind: 'scalar',
    method: 'sum',
    units: 'dimensionless',
    gain,
    offset: 0,
    childOutputs: Object.fromEntries(
      shapes.map((shape) => [shape.id, { output: 'value', derive: [{ op: 'shape-influence' }] }]),
    ),
  });
/** The same value over the whole grid. */
export const everywhere = (id: string, name: string, value = 1) =>
  sum(id, name, [
    {
      ...object(`${id}-everywhere`, name, centre, centre, 4),
      kind: 'field',
      producer: { kind: 'painted', samples: 2, values: [value, value, value, value] },
      gain: 1,
      offset: 0,
    },
  ]);
/** The thermal camera, its colours fixed to these temperatures. */
export const thermalLook = (fixedBounds: HeatScene['bounds']): Look => ({
  layers: [{ kind: 'field', draw: 'palette' }],
  scales: [{ quantity: { from: 'view' }, palette: 'thermal-camera', colorRange: 'fixed', fixedBounds }],
  frame: { objects: 'skins', readout: true },
});
