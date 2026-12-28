import { useEffect, useRef } from 'preact/hooks';

import type { CompositionFrame } from '../composition';
import type { FieldObjectDefinition, GridFieldObject } from '../model/field-document';
import type { ViewTransform } from '../model/view-transform';
import { labSetup } from '../model/wind-lab';
import { lbmReynolds } from '../runtime/grid-solvers/lbm';
import type { WindReading } from '../runtime/wind-gauge';
import type { WingSkin } from '../runtime/wind-holes';
import type { MainController } from './main-controller';
import type { SourceMarker } from './scene-presentation-overlay';
import { Arrow, LiftCurve } from './wind-chart';
import { WindLab } from './wind-lab';
import { windArrows, type WindSkin } from './wind-skin';

import './wind-instruments.css';

const px = (value: number) => `${value}px`;
const spins = { min: 0, max: 2.5 } as const;

/** The seams of a ball that turns in the wind. The browser turns them, not the frame loop, in a box of their own. */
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
  if (appearance !== 'wind-ball') {
    return null;
  }
  const radius =
    (Math.max(...skin.outline.map((point) => point.x)) - Math.min(...skin.outline.map((point) => point.x))) /
    2;
  const speed = spin * wind,
    circumference = (2 * Math.PI * radius) / scale;
  const seam = (side: number) =>
    `M ${side * 0.62 * radius} ${-0.72 * radius} Q ${side * 0.12 * radius} 0 ${side * 0.62 * radius} ${0.72 * radius}`;
  return (
    <svg
      class='wind-turning'
      aria-hidden='true'
      fill='none'
      stroke='#d0342c'
      viewBox={`${-radius} ${-radius} ${2 * radius} ${2 * radius}`}
      style={{
        left: px(x - radius),
        top: px(y - radius),
        width: px(2 * radius),
        height: px(2 * radius),
        animationDuration: `${speed ? circumference / Math.abs(speed) : 1}s`,
        animationDirection: speed < 0 ? 'reverse' : 'normal',
        animationPlayState: running && speed ? 'running' : 'paused',
      }}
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

/** What a wind tunnel shows on the picture: the forces on its bodies and a small read-only instrument, or the laboratory's own. */
export function WindInstruments({
  controller,
  grid,
  frame,
  objects,
  markers,
  readings,
  skin: wingSkin,
  view,
  fieldShown,
  pressure,
}: {
  controller: MainController;
  grid: GridFieldObject;
  frame: CompositionFrame;
  objects: ReadonlyMap<string, FieldObjectDefinition>;
  markers: readonly SourceMarker[];
  readings: readonly WindReading[];
  /** What the air does along the skin of the tunnel's own wing. */
  skin: WingSkin | undefined;
  view: ViewTransform;
  /** The view colours the air itself. */
  fieldShown: boolean;
  /** The view shows the pressure in the laboratory. */
  pressure: boolean;
}) {
  const owner = useRef({}).current;
  useEffect(() => () => controller.endPropertyGesture(owner), [controller, owner]);
  const { playing, speed: playback } = controller.workspace.value.playback;
  const input = grid.grid.inputs.obstacles;
  const obstacles = input && objects.get(input.object);
  const bodies = obstacles?.kind === 'group' ? obstacles.children.filter(({ id }) => objects.has(id)) : [];
  if (labSetup(grid.grid)) {
    return (
      <WindLab
        controller={controller}
        owner={owner}
        grid={grid}
        frame={frame}
        markers={markers}
        readings={readings}
        skin={wingSkin}
        view={view}
        fieldShown={fieldShown}
        pressure={pressure}
        cars={bodies.map((body) => ({
          id: body.id,
          name: body.name,
          x: body.frame.x,
          form: (body.kind === 'group' && body.children.find(({ id }) => objects.has(id))?.name) || body.name,
        }))}
      />
    );
  }
  const skins = markers.flatMap(({ id, wind }) => (wind ? [{ id, skin: wind }] : []));
  const wind = grid.grid.params.inflow;
  const { spin } = grid.grid.params;
  const ball = bodies.find(({ id }) => skins.find((item) => item.id === id)?.skin.appearance === 'wind-ball');
  const single = bodies.length === 1 ? bodies[0] : undefined;
  const reading = single && readings.find(({ id }) => id === single.id);
  const length = (grid.grid.reynoldsLength ?? 1) * (single?.frame.size ?? 1);
  return (
    <>
      <div class='wind-layer'>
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
        </svg>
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
        {reading && ball && (
          <LiftCurve
            reading={reading}
            range={{ min: 10 * spins.min, max: 10 * spins.max }}
            up={{ min: -1, max: 5 }}
            marksUp={[0, 5]}
            label='Lift and drag against spin'
            mark={(tenths) => (tenths / 10).toFixed(1)}
          />
        )}
        {reading && ball && (
          <p class='wind-status'>
            {reading.measured < 1
              ? `Hold this spin to measure it: ${Math.round(100 * reading.measured)} %`
              : 'Measured: mean over 4 s'}
          </p>
        )}
        {single && (
          <dl class='wind-numbers'>
            <div title='How much stronger the push of the moving air is than its stickiness'>
              <dt>Reynolds</dt>
              <dd>{Math.round(lbmReynolds(grid.grid, length)).toLocaleString()}</dd>
            </div>
            <div title='Swirls of one side a second, times the size, over the wind speed'>
              <dt>Strouhal</dt>
              <dd>{reading?.strouhal?.toFixed(2) ?? '–'}</dd>
            </div>
          </dl>
        )}
      </section>
    </>
  );
}
