import type { FieldDocument, FieldObjectDefinition } from '../model/field-document';
import type { GridDefinition } from '../model/grid-field';
import { lightGlass, rayColors, type Glass } from '../model/light';
import { traceLight, type LightPiece, type TracedLight } from '../model/light-rays';
import { spatialWorldFrames, type SpatialRuntimeState } from './spatial-state';

let latest: Readonly<{ key: string; light: TracedLight }> | undefined;

/** A Light grid's lamp, glass and mirrors traced as rays, or undefined while they are not shown. Kept until one changes. */
export function gridRays(
  document: FieldDocument,
  state: SpatialRuntimeState,
  grid: GridDefinition,
): TracedLight | undefined {
  const { rays, brightness, focus, color, spread } = grid.params,
    lampId = grid.inputs.lamp?.object;
  if (!rays || lampId === undefined) {
    return undefined;
  }
  const frames = spatialWorldFrames(document.root, state),
    pieces: LightPiece[] = [];
  let lampOn = false;
  const visit = (node: FieldObjectDefinition, glass?: Glass, bound = false): void => {
    if (!node.enabled || state.poses[node.id]?.removed) {
      return;
    }
    lampOn ||= node.id === lampId;
    const isGlass = node.id === grid.inputs.glass?.object,
      isBound = bound || isGlass || node.id === grid.inputs.mirrors?.object,
      material = isGlass ? lightGlass(grid) : glass;
    if (node.kind === 'group') {
      node.children.forEach((child) => visit(child, material, isBound));
    } else if (isBound && node.kind === 'field' && node.producer.kind === 'shape') {
      const { producer } = node;
      pieces.push({
        ...(material && { glass: material }),
        shape: producer.shape,
        aspect: producer.shape === 'circle' ? 1 : producer.aspect,
        frame: frames.get(node.id)!,
      });
    }
  };
  visit(document.root);
  if (!lampOn) {
    return undefined;
  }
  const lamp = { frame: frames.get(lampId)!, brightness, focus },
    key = JSON.stringify([pieces, lamp, color, spread]);
  if (latest?.key !== key) {
    latest = { key, light: traceLight(pieces, { ...lamp, colors: rayColors(color, spread) }) };
  }
  return latest.light;
}

/** Scene seconds without a change before the wave under the rays starts again, and until it has settled. */
const waveHold = 0.15,
  waveSettle = 4;
export type HiddenWave = Readonly<{ light: TracedLight | undefined; grid: GridDefinition; still: number }>;
/**
 * The wave under full rays is not seen, so it waits while something moves, then runs until it has settled and stops.
 * The cursor still reads it, and the slider finds it ready. `stepped` is the scene seconds it takes of `seconds`.
 */
export function hiddenWave(
  last: HiddenWave | undefined,
  light: TracedLight | undefined,
  grid: GridDefinition,
  seconds: number,
): Readonly<{ wave: HiddenWave; stepped: number }> {
  const still = last && last.light === light && last.grid === grid ? last.still + seconds : 0;
  return {
    wave: { light, grid, still },
    stepped: still > waveHold && still <= waveHold + waveSettle ? seconds : 0,
  };
}
