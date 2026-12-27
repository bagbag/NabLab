import { compositionTransformPoint, inverseCompositionFrame } from '../composition';
import { emitterTiming } from '../model/emitter';
import type { FieldDocument, FieldObjectDefinition } from '../model/field-document';
import { gridCellTransform, gridLattice, gridOutputPlane } from '../model/grid-field';
import { microphonePlaced } from '../model/microphone-object';
import { aside, lately, passingTone, pitches, tone, toneMicrophones, type Tone } from '../model/tone-sound';
import { emitterClocks } from './complex-plan';
import { emitterWindow, type EmitterHistory } from './emitter-history';
import { createPushGauge } from './push-gauge';
import { drawnSpatialState, spatialWorldFrames, type SpatialRuntimeState } from './spatial-state';
import type { WebGpuContext } from './webgpu-context';

/** Scene seconds between two looks at the air: these scenes run at two and three times that. */
const lookSeconds = 0.18;

/** How strong the waves are at that place as the scenes start, in units of the field; of a plate more, as its tone never changes. */
const usual = { air: 0.6, passing: 0.35, plate: 6 } as const;

type Listened = Readonly<{
  document: FieldDocument;
  state: SpatialRuntimeState;
  emitterHistory: EmitterHistory;
  restarts: number;
}>;

/** Hears the waves of a scene at its microphone, or the place that says "Microphone": all of them together, as they add up there. */
export function createToneEar(context: WebGpuContext) {
  const air = createPushGauge(context, 6, lookSeconds);
  // Waves stay in the air for a while after their speaker is switched off.
  let speaker = 1;
  return async (
    { document, state, emitterHistory, restarts }: Listened,
    /** What the grids have published, and where each one's begins. */
    outputs: GPUBuffer | undefined,
    offsets: () => ReadonlyMap<string, number>,
    exact: boolean,
  ): Promise<Tone | undefined> => {
    const anchor = document.callouts?.find(({ id }) => id === 'microphone')?.anchor,
      place = microphonePlaced(document.root) ?? (anchor?.kind === 'world' ? anchor.point : undefined);
    if (!place) {
      return undefined;
    }
    const { x, y } = place,
      drawn = drawnSpatialState(state),
      frames = spatialWorldFrames(document.root, drawn),
      shown: FieldObjectDefinition[] = [],
      collect = (node: FieldObjectDefinition) => {
        if (node.enabled && !drawn.poses[node.id]?.removed) {
          shown.push(node);
          if (node.kind === 'group') {
            node.children.forEach(collect);
          }
        }
      };
    collect(document.root);
    const sources = shown.flatMap((node) =>
        node.kind === 'complex-field' && node.producer.kind === 'emitter'
          ? [{ id: node.id, source: node.producer }]
          : [],
      ),
      grid = shown.find((node) => node.kind === 'grid');
    if (grid?.kind === 'grid') {
      // Of the grids only the waves have a tone; the others are heard in their own ways.
      if (!outputs || grid.grid.solver !== 'wave') {
        return undefined;
      }
      const [a, b, c, d, e, f] = gridCellTransform(grid, frames.get(grid.id)!),
        { nx, ny } = gridLattice(grid.grid, grid.frame),
        cell = (at: number, count: number) => Math.max(0, Math.min(count - 1, Math.round(at))),
        word =
          offsets().get(grid.id)! +
          gridOutputPlane(grid.grid, nx * ny, 'density').word +
          cell(d * x + e * y + f, ny) * nx +
          cell(a * x + b * y + c, nx),
        heard = await air.read(`${restarts}:${grid.id}`, state.time, outputs, [word], 1, exact),
        turns = (speaker = sources[0]?.source.frequency ?? speaker);
      return tone(
        grid.id,
        pitches.air * turns,
        Math.sqrt(lately(heard, 1 / turns, grid.grid.params.averaging)) / usual.air,
        aside(
          place,
          sources.map(({ id, source }) => ({
            ...frames.get(id)!,
            strength: Math.hypot(...source.amplitude),
          })),
          toneMicrophones[grid.id === 'grid-sound-open-air-grid' ? 'openAir' : 'twoSpeakers'],
        ),
      );
    }
    if (sources.length) {
      const [{ id, source }] = sources,
        now = frames.get(id)!,
        extent = { left: x, right: x, top: y, bottom: y },
        { samples } = emitterWindow(
          emitterHistory.get(id) ?? [],
          state.time,
          now,
          extent,
          emitterTiming(source),
        ) ?? { samples: [{ age: 0, x: now.x, y: now.y }] },
        { turns, strength, side } = passingTone(
          source,
          samples,
          [x, y],
          emitterClocks(source, state.time).sinceStart,
        );
      return tone(id, pitches.passing * turns, strength / usual.passing, side);
    }
    let turns = 0,
      re = 0,
      im = 0;
    for (const node of shown) {
      if (node.kind === 'complex-field' && node.producer.kind === 'complex-wave') {
        const { coefficient, wavenumber, angularFrequency } = node.producer,
          turn =
            wavenumber * compositionTransformPoint(inverseCompositionFrame(frames.get(node.id)!), x, y).x;
        re += coefficient[0] * Math.cos(turn) - coefficient[1] * Math.sin(turn);
        im += coefficient[0] * Math.sin(turn) + coefficient[1] * Math.cos(turn);
        turns = Math.abs(angularFrequency) / (2 * Math.PI);
      }
    }
    return turns
      ? tone('plate', pitches.plate * turns, Math.hypot(re, im) / usual.plate)
      : tone('plate', pitches.plate, 0);
  };
}
