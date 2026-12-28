import { useEffect } from 'preact/hooks';

import type { SkinView } from '../looks';
import type { FieldObjectDefinition, GridFieldObject } from '../model/field-document';
import { gridLattice } from '../model/grid-field';
import { ballRadius, speedUnit, usualWind } from '../model/solar-wind';
import { groundWindow, windSpace, type SolarWindReading } from '../model/solar-wind-scene';
import { viewCssToWorld, viewWorldToCss, type ViewTransform } from '../model/view-transform';
import type { MainController } from './main-controller';
import { SkinLegend } from './skin-legend';

import './solar-wind-instrument.css';

export const shownSolarWind = (object: FieldObjectDefinition | undefined): GridFieldObject | undefined =>
  object?.kind === 'grid' && object.grid.solver === 'magnet-gas' && object.appearance === 'earth-in-wind'
    ? object
    : undefined;

const bright = (lights: number) =>
  lights < 0.06 ? 'none' : lights < 0.3 ? 'faint' : lights < 0.65 ? 'bright' : 'very bright';

/** The hand on the Earth's magnet, how bright its northern lights are, and the name of the window to the ground. */
export function SolarWindInstrument({
  controller,
  grid,
  reading: { blows, storm, lights, best },
  hand,
  shown,
  view,
}: {
  controller: MainController;
  grid: GridFieldObject;
  reading: SolarWindReading;
  /** Only the Hand turns the magnet: the other tools act on the picture beneath. */
  hand: boolean;
  shown: SkinView | undefined;
  view: ViewTransform;
}) {
  // The wind that is let in, as model/solar-wind-scene.ts sets it.
  const gust = storm ? windSpace.storm : usualWind;
  const { i0, j0, nx, ny, h } = gridLattice(grid.grid, grid.frame),
    unit = (nx * h) / (windSpace.right - windSpace.left),
    earth = viewWorldToCss(view, {
      x: (i0 - 0.5) * h - windSpace.left * unit,
      y: (j0 + ny - 0.5) * h - windSpace.side * unit,
    }),
    reach = Math.max(28, 2.2 * ballRadius * unit * view.pixelsPerWorld),
    ground = groundWindow(view.raster);
  const hold = (event: PointerEvent & { currentTarget: HTMLElement }, holds: boolean) => {
    const box = event.currentTarget.parentElement!.getBoundingClientRect(),
      { x, y } = viewCssToWorld(view, { x: event.clientX - box.left, y: event.clientY - box.top });
    controller.holdBall(grid.id, [x, y], holds);
  };
  useEffect(() => () => controller.holdBall(grid.id, [0, 0], false), [controller, grid.id]);
  return (
    <>
      {hand && (
        <div
          class='wind-magnet'
          data-wind-magnet
          title="Drag to turn the Earth's magnet"
          style={{
            left: `${earth.x - reach}px`,
            top: `${earth.y - reach}px`,
            width: `${2 * reach}px`,
            height: `${2 * reach}px`,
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
      <p
        class='wind-ground'
        style={{ left: `${ground.x}px`, top: `${ground.y}px`, width: `${ground.width}px` }}
      >
        In the far north tonight
      </p>
      <div class='wind-state' data-wind-state={storm ? 'storm' : blows ? 'wind' : 'calm'}>
        <strong>{storm ? 'Solar storm' : blows ? 'The wind blows' : 'No wind yet'}</strong>
        <span>
          Wind speed <output data-wind-speed>{blows ? Math.round(gust.speed * speedUnit) : 0} km/s</output>
        </span>
        {blows && (
          <span>
            Gas density <output>{gust.density} × a usual wind</output>
          </span>
        )}
        <span>
          Northern lights <output data-wind-lights={lights.toFixed(2)}>{bright(lights)}</output>
        </span>
        <div class='wind-lights'>
          <i style={{ width: `${100 * lights}%` }} />
          {best > 0.06 && <b data-wind-best={best.toFixed(2)} style={{ left: `${100 * best}%` }} />}
        </div>
        <small>1 s here is {Math.round((windSpace.pace * 160) / 60)} min of the real wind</small>
        {best > 0.06 && <small>The mark is your brightest so far</small>}
        {shown && <SkinLegend shown={shown} />}
      </div>
    </>
  );
}
