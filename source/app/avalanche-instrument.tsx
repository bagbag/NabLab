import { useSignal } from '@preact/signals';
import { useEffect } from 'preact/hooks';

import type { FieldObjectDefinition, GridFieldObject } from '../model/field-document';
import { gridLattice, gridSolverRows } from '../model/grid-field';
import { onSlope, snowBarriers, snowSetupOf, snowView, type SnowParams } from '../model/snowslide';
import { viewCssToWorld, viewWorldToCss, type ViewTransform } from '../model/view-transform';
import type { AvalancheReading } from '../runtime/avalanche-grid';
import type { MainController } from './main-controller';

import './avalanche-instrument.css';

export const shownAvalanche = (object: FieldObjectDefinition | undefined): GridFieldObject | undefined =>
  object?.kind === 'grid' && object.grid.solver === 'avalanche' && object.appearance === 'avalanche'
    ? object
    : undefined;

const hints = ['Saw here', 'Hold the boulder here', 'Hold to let it snow here'],
  owner = {},
  /** A thumb's width in CSS pixels, as in the style sheet. */
  thumb = 44;

/** The hand on the slab, the grip of what stands in the way, and what became of hut and trees. */
export function AvalancheInstrument({
  controller,
  grid,
  reading,
  hand,
  view,
}: {
  controller: MainController;
  grid: GridFieldObject;
  reading: AvalancheReading;
  /** Only the Hand acts: the other tools act on the picture beneath. */
  hand: boolean;
  view: ViewTransform;
}) {
  const used = useSignal(false),
    params = grid.grid.params as unknown as SnowParams & { tool: number },
    setup = snowSetupOf(params),
    { from, to, old, weak, thick } = setup.slab,
    { i0, j0, nx, ny, h } = gridLattice(grid.grid, grid.frame),
    perMetre = (nx * h) / snowView.width,
    toCss = (x: number, y: number) =>
      viewWorldToCss(view, {
        x: (i0 - 0.5) * h + x * perMetre,
        y: (j0 + ny - 0.5) * h - y * perMetre,
      }),
    // Round the slab: the snow, and room for a hand beside it.
    reach = (
      [
        [from, -3.5],
        [to, -3.5],
        [to, 6],
        [from, 6],
      ] as const
    ).map(([along, out]) => toCss(...onSlope(setup, along, out))),
    left = Math.min(...reach.map(({ x }) => x)),
    top = Math.min(...reach.map(({ y }) => y)),
    wide = Math.max(...reach.map(({ x }) => x)) - left,
    high = Math.max(...reach.map(({ y }) => y)) - top,
    kind = snowBarriers[params.barrier]!,
    place = gridSolverRows.avalanche.params.find(({ key }) => key === 'place')!,
    [first, last] = [toCss(place.min, snowView.ground - 1.6), toCss(place.max, snowView.ground - 1.6)],
    hint = toCss(...onSlope(setup, (from + to) / 2, params.tool ? old + weak + thick + 1.4 : old + weak / 2));
  const hold = (event: PointerEvent & { currentTarget: HTMLElement }, holds: boolean) => {
    const box = event.currentTarget.parentElement!.getBoundingClientRect(),
      { x, y } = viewCssToWorld(view, { x: event.clientX - box.left, y: event.clientY - box.top });
    controller.holdBall(grid.id, [x, y], holds);
  };
  useEffect(() => () => controller.holdBall(grid.id, [0, 0], false), [controller, grid.id]);
  const trees = setup.stands.filter((stand) => stand.kind === 'tree').length;
  return (
    <>
      {hand && (
        <div
          class='avalanche-reach'
          data-avalanche-reach
          style={{
            left: `${left}px`,
            top: `${top}px`,
            width: `${wide}px`,
            height: `${high}px`,
            clipPath: `polygon(${reach.map(({ x, y }) => `${x - left}px ${y - top}px`).join(', ')})`,
          }}
          onPointerDown={(event) => {
            if (event.button || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
              return;
            }
            event.stopPropagation();
            if (!event.isPrimary) {
              return;
            }
            event.preventDefault();
            event.currentTarget.setPointerCapture(event.pointerId);
            used.value = true;
            hold(event, true);
          }}
          onPointerMove={(event) => {
            if (event.currentTarget.hasPointerCapture(event.pointerId)) {
              event.stopPropagation();
              hold(event, true);
            }
          }}
          onLostPointerCapture={(event) => hold(event, false)}
        />
      )}
      {hand && !used.value && !reading.released && (
        <span class='avalanche-hint' style={{ left: `${hint.x}px`, top: `${hint.y}px` }}>
          {hints[params.tool]}
        </span>
      )}
      {hand && kind !== 'none' && (
        <input
          class='avalanche-place'
          type='range'
          aria-label={kind === 'wall' ? 'Place of the wall' : 'Place of the dam'}
          min={place.min}
          max={place.max}
          step={0.5}
          value={params.place}
          style={{
            left: `${first.x - thumb / 2}px`,
            top: `${first.y}px`,
            width: `${last.x - first.x + thumb}px`,
          }}
          onPointerDown={(event) => {
            event.stopPropagation();
            controller.beginPropertyGesture('avalanche-place', 'Place', owner);
          }}
          onInput={(event) =>
            void controller
              .edit(
                [
                  {
                    kind: 'patch-grid-parameter',
                    target: grid.id,
                    parameter: 'place',
                    value: event.currentTarget.valueAsNumber,
                  },
                ],
                `avalanche-${grid.id}-place`,
              )
              .catch(() => {
                // The controller reports edit refusal with the rest of the scene's errors.
              })
          }
          onLostPointerCapture={() => controller.endPropertyGesture(owner)}
          onChange={() => controller.endPropertyGesture(owner)}
        />
      )}
      {reading.released && (
        <div class='avalanche-state' data-avalanche-hut={reading.hut ? 'stands' : 'gone'}>
          <strong>
            {reading.hut ? (reading.moves ? 'The hut stands' : 'The hut is safe') : 'The hut is gone'}
          </strong>
          <span>
            Trees standing{' '}
            <output data-avalanche-trees={reading.trees}>
              {reading.trees} of {trees}
            </output>
          </span>
          {reading.slow && <span data-avalanche-slow>Slow motion</span>}
        </div>
      )}
      {hand && params.tool === 2 && !reading.clouds && (
        <span class='avalanche-hint' style={{ left: `${hint.x}px`, top: `${hint.y}px` }}>
          The cloud is empty
        </span>
      )}
    </>
  );
}
