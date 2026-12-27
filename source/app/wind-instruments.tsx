import { useEffect, useRef } from 'preact/hooks';

import type { FieldObjectDefinition, GridFieldObject } from '../model/field-document';
import type { ViewTransform } from '../model/view-transform';
import { lbmReynolds } from '../runtime/grid-solvers/lbm';
import type { WindReading } from '../runtime/wind-gauge';
import type { MainController } from './main-controller';
import type { SourceMarker } from './scene-presentation-overlay';
import {
  arrowHead,
  arrowLabelAt,
  wheelsOf,
  windArrowColor,
  windArrows,
  type WindArrow,
  type WindSkin,
} from './wind-skin';

import './wind-instruments.css';

const px = (value: number) => `${value}px`;
const degrees = 180 / Math.PI;
const tilts = { min: -6, max: 28 } as const;
const spins = { min: 0, max: 2.5 } as const;

function Arrow({ arrow }: { arrow: WindArrow }) {
  const { from, to, kind, label } = arrow;
  const color = windArrowColor[kind];
  const at = arrowLabelAt(arrow);
  const head = arrowHead(arrow)
    .map(({ x, y }) => `${x},${y}`)
    .join(' ');
  return (
    <g data-wind-arrow={kind}>
      <line x1={from.x} y1={from.y} x2={to.x} y2={to.y} stroke='#0b1018d0' stroke-width='8' />
      <line x1={from.x} y1={from.y} x2={to.x} y2={to.y} stroke={color} stroke-width='4' />
      <polygon points={head} fill={color} />
      <text x={at.x} y={at.y} fill={color}>
        {label}
      </text>
    </g>
  );
}

/**
 * What turns with the wind: the spokes of a vehicle's wheels, the seams of a ball. The browser turns them, not the frame
 * loop. Each is a box of its own, since a part turning inside a larger drawing makes the browser draw all of it again.
 */
function Turning({
  skin,
  wind,
  spin,
  running,
}: {
  skin: WindSkin;
  wind: number;
  spin: number;
  running: boolean;
}) {
  const { appearance, x, y, scale } = skin;
  /** A square box around a middle, and how fast it turns. */
  const turning = (at: number, up: number, half: number, radius: number, speed: number) => ({
    viewBox: `${-half} ${-half} ${2 * half} ${2 * half}`,
    style: {
      left: px(at - half),
      top: px(up - half),
      width: px(2 * half),
      height: px(2 * half),
      ...turn(radius, speed),
    },
  });
  const turn = (radius: number, speed: number) => ({
    animationDuration: `${speed ? (2 * Math.PI * radius) / Math.abs(speed) : 1}s`,
    animationDirection: speed < 0 ? ('reverse' as const) : ('normal' as const),
    animationPlayState: running && speed ? ('running' as const) : ('paused' as const),
  });
  const wheels = wheelsOf(appearance);
  if (wheels) {
    const radius = wheels.radius * scale;
    // The road runs with the wind under the wheels, which turns them counterclockwise.
    return wheels.at.map((at) => (
      <svg
        key={at}
        class='wind-turning'
        aria-hidden='true'
        {...turning(x + at * scale, y - radius, 0.6 * radius, wheels.radius, -wind)}
      >
        {[0, 72, 144, 216, 288].map((angle) => (
          <line
            key={angle}
            y1={-0.12 * radius}
            y2={-0.56 * radius}
            transform={`rotate(${angle})`}
            stroke='#39424f'
            stroke-width={0.16 * radius}
          />
        ))}
      </svg>
    ));
  }
  if (appearance !== 'wind-ball') {
    return null;
  }
  const radius =
    (Math.max(...skin.outline.map((point) => point.x)) - Math.min(...skin.outline.map((point) => point.x))) /
    2;
  const seam = (side: number) =>
    `M ${side * 0.62 * radius} ${-0.72 * radius} Q ${side * 0.12 * radius} 0 ${side * 0.62 * radius} ${0.72 * radius}`;
  return (
    <svg
      class='wind-turning'
      aria-hidden='true'
      fill='none'
      stroke='#d0342c'
      {...turning(x, y, radius, radius / scale, spin * wind)}
    >
      {[-1, 1].map((side) => (
        <g key={side}>
          <path d={seam(side)} stroke-width={0.035 * radius} />
          <path
            d={seam(side)}
            stroke-width={0.17 * radius}
            stroke-dasharray={`${0.03 * radius} ${0.09 * radius}`}
          />
        </g>
      ))}
    </svg>
  );
}

const chart = { width: 236, height: 128, left: 26, right: 8, top: 10, bottom: 20 } as const;
function LiftCurve({
  reading,
  range,
  top,
  label,
  mark,
}: {
  reading: WindReading;
  range: Readonly<{ min: number; max: number }>;
  top: number;
  label: string;
  mark: (setting: number) => string;
}) {
  const highest = Math.max(top, ...reading.curve.map(({ lift, drag }) => 1.05 * Math.max(lift, drag)));
  const lowest = -0.2 * top;
  const x = (setting: number) =>
    chart.left + ((setting - range.min) / (range.max - range.min)) * (chart.width - chart.left - chart.right);
  const y = (value: number) =>
    chart.top +
    ((highest - Math.max(lowest, value)) / (highest - lowest)) * (chart.height - chart.top - chart.bottom);
  const line = (kind: 'lift' | 'drag') =>
    reading.curve.map((point) => `${x(point.setting)},${y(point[kind])}`).join(' ');
  const middle = (range.min + range.max) / 2;
  return (
    <figure class='wind-curve'>
      <svg viewBox={`0 0 ${chart.width} ${chart.height}`} role='img' aria-label={label}>
        <line x1={chart.left} x2={chart.width - chart.right} y1={y(0)} y2={y(0)} stroke='#5a6a80' />
        <line x1={x(0)} x2={x(0)} y1={chart.top} y2={chart.height - chart.bottom} stroke='#5a6a8070' />
        {[0, top].map((value) => (
          <text key={value} x={chart.left - 5} y={y(value) + 3.5} text-anchor='end'>
            {value}
          </text>
        ))}
        {[range.min, middle, range.max].map((setting) => (
          <text
            key={setting}
            x={x(setting)}
            y={chart.height - 5}
            text-anchor={setting === range.max ? 'end' : 'middle'}
          >
            {mark(setting)}
          </text>
        ))}
        {(['drag', 'lift'] as const).map((kind) => (
          <g key={kind} stroke={windArrowColor[kind]} fill={windArrowColor[kind]}>
            <polyline points={line(kind)} fill='none' stroke-width='2' stroke-linejoin='round' />
            <circle
              cx={x(reading.setting)}
              cy={y(reading[kind])}
              r='4.5'
              stroke='#0b1018'
              stroke-width='1.5'
            />
          </g>
        ))}
      </svg>
      <figcaption>{label}</figcaption>
    </figure>
  );
}

/** What a wind tunnel shows on the picture: the forces on its bodies, a handle that tilts a wing, and a small read-only instrument. */
export function WindInstruments({
  controller,
  grid,
  objects,
  markers,
  readings,
  view,
}: {
  controller: MainController;
  grid: GridFieldObject;
  objects: ReadonlyMap<string, FieldObjectDefinition>;
  markers: readonly SourceMarker[];
  readings: readonly WindReading[];
  view: ViewTransform;
}) {
  const owner = useRef({}).current;
  useEffect(() => () => controller.endPropertyGesture(owner), [controller, owner]);
  const layer = useRef<HTMLDivElement>(null);
  const pending = controller.replacementPending.value;
  const { playing, speed: playback } = controller.workspace.value.playback;
  const input = grid.grid.inputs.obstacles;
  const obstacles = input && objects.get(input.object);
  const bodies = obstacles?.kind === 'group' ? obstacles.children.filter(({ id }) => objects.has(id)) : [];
  const skins = markers.flatMap(({ id, wind }) => (wind ? [{ id, skin: wind }] : []));
  const road = markers.find((marker) => marker.road)?.road;
  const wind = grid.grid.params.inflow;
  const { spin } = grid.grid.params;
  const appearanceOf = (id: string) => skins.find((item) => item.id === id)?.skin.appearance;
  const tilted = bodies.find(({ appearance }) => appearance === 'wind-wing');
  const tiltedSkin = tilted && skins.find(({ id }) => id === tilted.id)?.skin;
  const ball = bodies.find(({ id }) => appearanceOf(id) === 'wind-ball');
  const single = bodies.length === 1 ? bodies[0] : undefined;
  const reading = single && readings.find(({ id }) => id === single.id);
  const length = (grid.grid.reynoldsLength ?? 1) * (single?.frame.size ?? 1);
  const reach = tiltedSkin
    ? Math.max(...tiltedSkin.outline.map(({ x, y }) => Math.hypot(x - tiltedSkin.x, y - tiltedSkin.y))) + 30
    : 0;
  const drag = (event: PointerEvent) => {
    const box = layer.current!.getBoundingClientRect();
    const angle =
      degrees * Math.atan2(event.clientY - box.top - tiltedSkin!.y, event.clientX - box.left - tiltedSkin!.x);
    if (Math.abs(angle) < 90) {
      const tilt = Math.max(tilts.min, Math.min(tilts.max, angle));
      void controller
        .edit(
          [
            {
              kind: 'patch-spatial-transform',
              target: tilted!.id,
              patch: { frame: { rotation: tilt / degrees } },
            },
          ],
          `wind-${grid.id}-tilt`,
        )
        .catch(() => {
          // The controller reports edit refusal with the rest of the scene's errors.
        });
    }
  };
  const dash = 0.24 * view.pixelsPerWorld;
  const { cssHeight } = view.raster;
  return (
    <>
      <div class='wind-layer' ref={layer}>
        {road && road.y < cssHeight && (
          <div
            class='wind-road'
            style={{
              left: px(road.left),
              top: px(road.y),
              width: px(road.right - road.left),
              height: px(cssHeight - road.y),
            }}
          >
            <div
              class='wind-road-marks'
              style={{
                left: px(-dash),
                '--wind-dash': px(dash),
                animationDuration: `${0.24 / (wind * playback)}s`,
                animationPlayState: playing ? 'running' : 'paused',
              }}
            />
          </div>
        )}
        {skins.map(({ id, skin }) => (
          <Turning key={id} skin={skin} wind={wind * playback} spin={spin} running={playing} />
        ))}
        <svg class='wind-marks' aria-hidden='true'>
          {skins.flatMap(({ id, skin }) => {
            const forces = readings.find((body) => body.id === id);
            return forces
              ? windArrows(skin, forces, wind).map((arrow) => (
                  <Arrow key={`${id}-${arrow.kind}`} arrow={arrow} />
                ))
              : [];
          })}
          {tiltedSkin && (
            <path
              class='wind-tilt-arc'
              d={[-16, 16]
                .map((turn, k) => {
                  const angle = tiltedSkin.rotation + turn / degrees;
                  const x = tiltedSkin.x + reach * Math.cos(angle),
                    y = tiltedSkin.y + reach * Math.sin(angle);
                  return k ? `A ${reach} ${reach} 0 0 1 ${x} ${y}` : `M ${x} ${y}`;
                })
                .join(' ')}
            />
          )}
        </svg>
        {tiltedSkin && (
          <div
            class='wind-tilt-handle'
            title='Tilt the wing'
            data-wind-tilt
            style={{
              left: px(tiltedSkin.x + reach * Math.cos(tiltedSkin.rotation)),
              top: px(tiltedSkin.y + reach * Math.sin(tiltedSkin.rotation)),
            }}
            onPointerDown={(event) => {
              event.stopPropagation();
              if (event.button || pending) {
                return;
              }
              event.preventDefault();
              event.currentTarget.setPointerCapture(event.pointerId);
              controller.beginPropertyGesture('wind-tilt', 'Tilt', owner);
            }}
            onPointerMove={(event) => {
              event.stopPropagation();
              if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                drag(event);
              }
            }}
            onPointerUp={(event) => event.stopPropagation()}
            onLostPointerCapture={() => controller.endPropertyGesture(owner)}
          />
        )}
      </div>
      <section
        class='main-controls wind-instruments'
        aria-label='Wind tunnel'
        onPointerDown={(event) => event.stopPropagation()}
        onPointerMove={(event) => event.stopPropagation()}
        onPointerUp={(event) => event.stopPropagation()}
        onDblClick={(event) => event.stopPropagation()}
        onWheel={(event) => event.stopPropagation()}
      >
        {reading && tilted && (
          <LiftCurve
            reading={reading}
            range={tilts}
            top={1}
            label='Lift and drag against tilt'
            mark={(tilt) => `${tilt}°`}
          />
        )}
        {reading && ball && (
          <LiftCurve
            reading={reading}
            range={{ min: 10 * spins.min, max: 10 * spins.max }}
            top={5}
            label='Lift and drag against spin'
            mark={(tenths) => (tenths / 10).toFixed(1)}
          />
        )}
        {single && (
          <dl class='wind-numbers'>
            <div title='How much stronger the push of the moving air is than its stickiness'>
              <dt>Reynolds</dt>
              <dd>{Math.round(lbmReynolds(grid.grid, length)).toLocaleString()}</dd>
            </div>
            {!tilted && (
              <div title='Swirls of one side a second, times the size, over the wind speed'>
                <dt>Strouhal</dt>
                <dd>{reading?.strouhal?.toFixed(2) ?? '–'}</dd>
              </div>
            )}
          </dl>
        )}
        {bodies.length > 1 &&
          bodies.map((body) => {
            const forces = readings.find(({ id }) => id === body.id);
            return (
              <div key={body.id} class='wind-drag'>
                <span>{body.name} drag</span>
                <meter min={0} max={1.2} value={Math.max(0, forces?.drag ?? 0)} />
                <output>{forces?.drag.toFixed(2) ?? '–'}</output>
              </div>
            );
          })}
      </section>
    </>
  );
}
