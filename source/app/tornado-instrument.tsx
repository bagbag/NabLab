import { useEffect, useRef } from 'preact/hooks';

import type { FieldObjectDefinition, GridFieldObject } from '../model/field-document';
import {
  coreLayers,
  landToWorld,
  tornadoCut,
  tornadoDrag,
  tornadoEye,
  tornadoGround,
  tornadoScale,
  tornadoShown,
} from '../model/tornado';
import type { ViewPoint, ViewTransform } from '../model/view-transform';
import type { TornadoReading } from '../runtime/tornado-grid';
import type { MainController } from './main-controller';

import './tornado-instrument.css';
import './tree-instrument.css';

export const shownTornado = (object: FieldObjectDefinition | undefined): GridFieldObject | undefined =>
  object?.kind === 'grid' && object.grid.solver === 'tornado' && object.appearance === 'tornado'
    ? object
    : undefined;

/** Pointers that move less are a click, in CSS pixels. */
const clickReach = 4;

const where = (event: PointerEvent & { currentTarget: HTMLElement }): ViewPoint => {
  const box = event.currentTarget.getBoundingClientRect();
  return { x: event.clientX - box.left, y: event.clientY - box.top };
};

/** Metres as a height of the box. */
const metres = (value: number) => value / tornadoScale.height;

/** Heights beside the funnel, so that its size can be read. */
function HeightStaff({ place, view, watch }: { place: ViewPoint; view: ViewTransform; watch: number }) {
  const [x, y] = aside(view, [place.x, place.y], 0.24),
    foot = tornadoShown(view, [x, y, 0], watch);
  return (
    <svg class='tornado-lines' data-tornado-staff>
      <line x1={foot.x} y1={foot.y} x2={foot.x} y2={foot.y - metres(500) * foot.each} />
      {Array.from({ length: 11 }, (_, k) => {
        const up = foot.y - metres(50 * k) * foot.each;
        return (
          <g key={k}>
            <line x1={foot.x} y1={up} x2={foot.x + (k % 2 ? 5 : 9)} y2={up} />
            {k % 2 === 0 && (
              <text x={foot.x + 14} y={up} dominant-baseline='middle'>
                {k ? `${50 * k} m` : '0'}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}

/** A place so far to the right of another in the picture, on the ground. */
const aside = (view: ViewTransform, [x, y]: readonly [number, number], far: number) => {
  const { right } = tornadoEye(view),
    long = Math.hypot(right[0], right[1]);
  return [x + (far * right[0]) / long, y + (far * right[1]) / long] as const;
};

/** Lettering of the cut through the axis: heights, distances, the scale of its colors, and what the core does. */
function CutLettering({
  reading: { place, core, cut },
  view,
  watch,
}: {
  reading: TornadoReading;
  view: ViewTransform;
  watch: number;
}) {
  const axis = [place.x + (core?.axis[0] ?? 0), place.y + (core?.axis[1] ?? 0)] as const,
    { x, y, each } = tornadoShown(view, [...axis, 0], watch),
    half = tornadoCut.half * each,
    // The notes stand where there is more room, the heights on the other side.
    side = x > 0.62 * view.raster.cssWidth ? -1 : 1,
    edge = x + side * half,
    up = (height: number) => y - metres(height) * each,
    cell = tornadoScale.height / tornadoScale.cells,
    [low, whole] = [(coreLayers.low + 0.5) * cell, (coreLayers.whole + 0.5) * cell],
    radius = core && x + metres(core.radius) * each * side,
    beside = side > 0 ? { left: `${edge + 14}px` } : { right: `${view.raster.cssWidth - edge + 14}px` };
  return (
    <>
      <svg class='tornado-lines'>
        {Array.from({ length: 8 }, (_, k) => (
          <g key={k}>
            <line x1={x - side * half} y1={up(100 * k)} x2={x - side * (half + 7)} y2={up(100 * k)} />
            <text
              x={x - side * (half + 12)}
              y={up(100 * k)}
              text-anchor={side > 0 ? 'end' : 'start'}
              dominant-baseline='middle'
            >
              {k ? `${100 * k} m` : '0'}
            </text>
          </g>
        ))}
        {[-300, -150, 0, 150, 300].map((far) => (
          <g key={far}>
            <line x1={x + metres(far) * each} y1={y} x2={x + metres(far) * each} y2={y + 6} />
            <text x={x + metres(far) * each} y={y + 20} text-anchor='middle'>
              {far ? `${Math.abs(far)} m` : 'axis'}
            </text>
          </g>
        ))}
        {core && radius !== undefined && core.turning > 5 && (
          <>
            <path
              d={`M${x} ${up(whole) - 6}v12M${radius} ${up(whole) - 6}v12M${x} ${up(whole)}H${edge + side * 14}`}
            />
            <path d={`M${x} ${up(low)}H${edge + side * 14}`} />
            <circle cx={x} cy={up(low)} r='3' />
          </>
        )}
      </svg>
      <div class='tornado-scale' data-tornado-scale style={{ ...beside, top: `${up(545)}px` }}>
        <strong>{cut === 1 ? 'Wind, m/s' : 'Pressure drop, hPa'}</strong>
        <i />
        <ol>
          {[100, 80, 60, 40, 20, 0].map((value) => (
            <li key={value}>{value}</li>
          ))}
        </ol>
      </div>
      {core && core.turning > 5 && (
        <>
          <div class='tornado-note' data-tornado-core style={{ ...beside, top: `${up(whole)}px` }}>
            <strong>Radius {Math.round(core.radius)} m</strong>
            <span>
              {Math.round(core.turning)} m/s round the axis, {Math.round(whole)} m up
            </span>
          </div>
          <div class='tornado-note' style={{ ...beside, top: `${up(low)}px` }}>
            <strong>
              Core {core.rises < 0 ? 'sinks' : 'rises'} at {Math.round(Math.abs(core.rises))} m/s
            </strong>
            <span>on the axis, {Math.round(low)} m up</span>
          </div>
        </>
      )}
    </>
  );
}

/** The hand that takes the storm along or lets cold air down, how strong the wind is, and what the cut shows. */
export function TornadoInstrument({
  controller,
  grid,
  reading,
  surface,
  hand,
  view,
}: {
  controller: MainController;
  grid: GridFieldObject;
  reading: TornadoReading;
  surface: number;
  hand: boolean;
  view: ViewTransform;
}) {
  const from = useRef<{ css: ViewPoint; place: ViewPoint; moved: boolean } | undefined>(undefined),
    { wind, drop, foot, chill, rises, place, cut, damage } = reading,
    { rating } = damage,
    { watch } = grid.grid.params,
    reaches = foot < 30;
  useEffect(() => () => controller.holdBall(grid.id, [0, 0], false), [controller, grid.id]);
  return (
    <>
      {hand && (
        <div
          class='tornado-reach'
          data-tornado-reach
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
            from.current = { css: where(event), place, moved: false };
          }}
          onPointerMove={(event) => {
            const start = from.current;
            if (!start || !event.currentTarget.hasPointerCapture(event.pointerId)) {
              return;
            }
            event.stopPropagation();
            const css = where(event),
              moved = { x: css.x - start.css.x, y: css.y - start.css.y };
            start.moved ||= Math.hypot(moved.x, moved.y) >= clickReach;
            if (start.moved) {
              const { x, y } = landToWorld(tornadoDrag(view, start.place, moved, watch));
              controller.holdBall(grid.id, [x, y], true);
            }
          }}
          onPointerUp={() => {
            const start = from.current;
            from.current = undefined;
            if (start && !start.moved) {
              const { x, y } = landToWorld(tornadoGround(view, start.css, place, watch));
              controller.dropByClick(surface, [x, y]);
            }
          }}
          onPointerCancel={() => (from.current = undefined)}
        />
      )}
      {cut ? (
        <CutLettering reading={reading} view={view} watch={watch} />
      ) : (
        <HeightStaff place={place} view={view} watch={watch} />
      )}
      {rises && (
        <div class='tree-state tornado-state' data-tornado-state={reaches ? 'ground' : 'rises'}>
          <strong>
            {reaches
              ? 'Down on the ground'
              : foot < 430
                ? `Funnel ends ${10 * Math.round(foot / 10)} m up`
                : 'Warm air rises'}
          </strong>
          <span>
            Strongest wind <output data-tornado-wind>{Math.round(wind)} m/s</output>
          </span>
          <small>{Math.round(3.6 * wind)} km/h</small>
          <span>
            Pressure drop <output data-tornado-drop>{Math.round(drop)} hPa</output>
          </span>
          {chill > 0.5 && (
            <span>
              Cold air <output data-tornado-chill>{Math.round(chill)} °C colder</output>
            </span>
          )}
          {damage.felt > 20 && (
            <div class='tornado-damage' data-tornado-damage>
              <span>
                Damage{' '}
                <output>
                  {damage.buildings} of {damage.of} buildings, {damage.trees} trees
                </output>
              </span>
              {rating && (
                <span title={`Read from ${rating.by}`}>
                  Surveyors rate it{' '}
                  <output data-tornado-rating>
                    EF{rating.ef}, {Math.round(rating.winds[0])}
                    {rating.winds[1] ? ` to ${Math.round(rating.winds[1])}` : ' or more'} m/s
                  </output>
                </span>
              )}
              {rating && <small>by {rating.by}</small>}
              <span>
                True, at the ground <output data-tornado-felt>{Math.round(damage.felt)} m/s</output>
              </span>
            </div>
          )}
        </div>
      )}
    </>
  );
}
