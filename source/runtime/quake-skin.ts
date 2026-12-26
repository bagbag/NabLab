import type { CompositionFrame } from '../composition';
import type { FieldGroupDefinition, GridFieldObject } from '../model/field-document';
import { quakeGroundPoint } from '../model/quake-ground';
import { elasticSlice } from './grid-solvers/elastic';

/** `view.quake` of fields/field-art-quake.wgsl; `painted` lays the two wave colours over the ground. */
export function quakeSkinWords(
  grid: GridFieldObject,
  root: FieldGroupDefinition,
  frames: ReadonlyMap<string, CompositionFrame>,
  painted: boolean,
): readonly number[] {
  const { params, inputs, extent, size } = grid.grid;
  const frame = frames.get(grid.id)!;
  const ground = (id: string) => quakeGroundPoint(grid, frame, frames.get(id)!);
  const site = (appearance: string) => {
    const thing = root.children.find((node) => node.enabled && node.appearance === appearance);
    return thing ? ground(thing.id).x : -1;
  };
  const origin = inputs.quake && frames.has(inputs.quake.object) ? ground(inputs.quake.object) : undefined;
  const slice = elasticSlice(grid.grid);
  return [
    params.ground,
    params.exaggeration,
    params.softDepth,
    painted ? 1 : 0,
    site('quake-house'),
    site('quake-tower'),
    site('quake-seismograph'),
    (params.faultDip * Math.PI) / 180,
    origin?.x ?? params.sourceX * extent.width,
    origin?.y ?? params.sourceY * extent.height,
    params.sourceStrength,
    Math.round(params.repeat / slice),
    params.pSpeed,
    params.sSpeed,
    slice,
    size,
    params.shake && !globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 1 : 0,
  ];
}
