import { useSignal } from '@preact/signals';
import { useRef } from 'preact/hooks';

import type { CompositionFrame } from '../composition';
import type { GridFieldObject } from '../model/field-document';
import { wingHoles, wingTilts } from '../model/naca-wing';
import type { ViewTransform } from '../model/view-transform';
import { labSetup } from '../model/wind-lab';
import { lbmReynolds } from '../runtime/grid-solvers/lbm';
import { windWing } from '../runtime/wind-bodies';
import { bestGlide, type WindReading } from '../runtime/wind-gauge';
import type { WingSkin } from '../runtime/wind-holes';
import type { MainController } from './main-controller';
import type { SourceMarker } from './scene-presentation-overlay';
import { Arrow, LiftCurve, WindChart } from './wind-chart';
import { pressureColor, roomMarks, skinMarks, type WindMark } from './wind-marks';
import { projectWindBody, windArrowColor, windArrows } from './wind-skin';

const px = (value: number) => `${value}px`;
const degrees = 180 / Math.PI;
const number = (value: number | undefined, digits = 2) => value?.toFixed(digits).replace('-', '−') ?? '–';
/** The quick pull: from a tilt where the air holds on to one far past where it leaves. */
const pullTo = 24,
  pullFrom = 8;

function Marks({ marks }: { marks: readonly WindMark[] }) {
  return marks.map((mark, k) => {
    if (mark.kind === 'text') {
      const { at, text, size, color, anchor } = mark;
      return (
        <text
          key={k}
          class='wind-note'
          x={at.x}
          y={at.y}
          fill={color}
          text-anchor={anchor}
          style={{ fontSize: px(size) }}
        >
          {text}
        </text>
      );
    }
    if (mark.kind === 'dot') {
      return <circle key={k} cx={mark.at.x} cy={mark.at.y} r={mark.radius} fill={mark.color} />;
    }
    const points = mark.points.map(({ x, y }) => `${x},${y}`).join(' ');
    return mark.closed ? (
      <polygon key={k} points={points} fill={mark.color} />
    ) : (
      <polyline
        key={k}
        points={points}
        fill='none'
        stroke={mark.color}
        stroke-width={mark.width}
        stroke-linecap='round'
        stroke-linejoin='round'
      />
    );
  });
}

/** One water column for each pressure hole, the upper side left: the air draws the water up or presses it down. */
function Columns({ pressures }: { pressures: readonly number[] }) {
  const step = 236 / (pressures.length + 1.5),
    rest = 50,
    unit = 17,
    upper = wingHoles.filter(({ side }) => side === -1).length,
    middle = (from: number, to: number, gap: number) => (((from + to) / 2 + gap) * step).toFixed(1);
  return (
    <figure class='wind-columns'>
      <svg viewBox='0 0 236 88' role='img' aria-label='Pressure along the skin, one water column a hole'>
        {pressures.map((pressure, k) => {
          const x = (k + (k >= upper ? 1.5 : 0)) * step + 0.2 * step,
            top = Math.max(2, Math.min(72, rest + unit * pressure));
          return (
            <g key={k}>
              <rect x={x} y={1} width={0.6 * step} height={73} rx={0.3 * step} fill='#ffffff10' />
              <rect
                x={x}
                y={top}
                width={0.6 * step}
                height={74 - top}
                rx={0.3 * step}
                fill={pressureColor(pressure)}
              />
            </g>
          );
        })}
        <line x1='0' x2='236' y1={rest} y2={rest} stroke='#dfe8ea90' stroke-dasharray='4 3' />
        <text x={middle(0, upper, 0)} y='86' text-anchor='middle'>
          upper side
        </text>
        <text x={middle(upper, pressures.length, 1.5)} y='86' text-anchor='middle'>
          lower side
        </text>
      </svg>
      <figcaption>Pressure at the holes, as water columns</figcaption>
    </figure>
  );
}

/** The scale of the pressure view: c_p, with a line at every 0.1. */
function PressureScale() {
  return (
    <div class='wind-pressure-scale'>
      <i />
      <span>−4 pulls</span>
      <span>0</span>
      <span>1 pushes</span>
      <strong>Pressure over ½ ρ U², a line each 0.1</strong>
    </div>
  );
}

function BestTilt({ reading }: { reading: WindReading }) {
  const best = bestGlide(reading.curve),
    holding = reading.measured < 1;
  return (
    <>
      <LiftCurve
        reading={reading}
        range={wingTilts}
        up={{ min: -0.6, max: 1.6 }}
        marksUp={[0, 0.8, 1.6]}
        label='Lift and drag against tilt'
        mark={(tilt) => `${tilt}°`}
      />
      <p class='wind-status' data-wind-measured={!holding || undefined}>
        {holding
          ? `Hold this tilt to measure it: ${Math.round(100 * reading.measured)} %`
          : `Measured at ${number(reading.setting, 1)}°`}
      </p>
      <p class='wind-goal' data-wind-goal={best?.found ? 'done' : 'open'}>
        <strong>Which tilt carries most for its drag?</strong>{' '}
        {best
          ? best.found
            ? `${number(best.setting, 1)}°: lift ${number(best.ratio, 1)} times the drag. Less on both sides.`
            : `Best so far ${number(best.setting, 1)}°, ${number(best.ratio, 1)} times. Measure within 2.5° on both sides.`
          : 'No tilt measured yet.'}
      </p>
    </>
  );
}

const pullSeconds = 6;
function QuickPull({
  reading,
  tilt,
  turnTo,
}: {
  reading: WindReading;
  /** The tilt the motor is asked for. */
  tilt: number;
  turnTo: (tilt: number) => void;
}) {
  const { pull, bestPull } = reading,
    held = pull && reading.curve.find(({ setting }) => Math.abs(setting - pull.to) < 0.3)?.lift,
    up = tilt >= (pullFrom + pullTo) / 2;
  return (
    <>
      <WindChart
        label='Lift by seconds after the turn'
        across={{ min: 0, max: pullSeconds }}
        up={{ min: 0, max: 2.8 }}
        marksAcross={[0, 2, 4, 6]}
        marksUp={[0, 1.4, 2.8]}
        name={(seconds) => `${seconds} s`}
      >
        {(x, y) => (
          <g stroke={windArrowColor.lift} fill='none'>
            <polyline
              points={(pull?.trace ?? []).map(({ at, lift }) => `${x(at)},${y(lift)}`).join(' ')}
              stroke-width='2'
              stroke-linejoin='round'
            />
            {[pull?.peak, pull?.low].map(
              (point, k) =>
                point && (
                  <circle key={k} cx={x(point.at)} cy={y(point.lift)} r='4' stroke={windArrowColor.drag} />
                ),
            )}
            {held !== undefined && (
              <line
                x1={x(0)}
                x2={x(pullSeconds)}
                y1={y(held)}
                y2={y(held)}
                stroke={windArrowColor.drag}
                stroke-dasharray='4 4'
              />
            )}
          </g>
        )}
      </WindChart>
      <button type='button' data-wind-pull onClick={() => turnTo(up ? pullFrom : pullTo)}>
        {up ? 'Lower the nose' : `Pull up to ${pullTo}°`}
      </button>
      <dl class='wind-numbers'>
        <div title='Highest mean over half a second. The jolt while the wing turns is air pushed aside and does not count.'>
          <dt>Highest</dt>
          <dd>{number(pull?.peak?.lift)}</dd>
        </div>
        <div>
          <dt>then</dt>
          <dd>{number(pull?.low?.lift)}</dd>
        </div>
        <div title='Measured once the wing has been held at that tilt'>
          <dt>held</dt>
          <dd>{number(held)}</dd>
        </div>
      </dl>
      <p class='wind-goal'>
        <strong>How high does a quick pull lift it?</strong>{' '}
        {bestPull === undefined
          ? 'Any turn up by 8° or more counts; the motor turns at most 60° a second.'
          : `Highest so far ${number(bestPull)}. Does another start or end lift it higher?`}
      </p>
    </>
  );
}

/** A car's drag measured with the other one ahead of it, and without. */
function DraftedDrag({ name, reading }: { name: string; reading: WindReading | undefined }) {
  const at = (setting: number) => reading?.curve.find((point) => point.setting === setting)?.drag,
    behind = at(1),
    alone = at(0);
  return (
    <>
      <dl class='wind-pair'>
        {[
          ['Behind', behind, 1],
          ['Alone', alone, 0],
        ].map(([label, drag, setting]) => (
          <div key={label} data-now={reading?.setting === setting || undefined}>
            <dt>{label}</dt>
            <dd>{number(drag as number | undefined)}</dd>
          </div>
        ))}
      </dl>
      <p class='wind-status'>
        {reading && reading.measured < 1
          ? `Measuring ${reading.setting ? 'behind' : 'alone'}: ${Math.round(100 * reading.measured)} %`
          : 'Mean over 10 s, after 5 s of rest'}
      </p>
      <p class='wind-goal' data-wind-goal={behind !== undefined && alone !== undefined ? 'done' : 'open'}>
        <strong>How much drag does the car ahead take away?</strong>{' '}
        {behind !== undefined && alone !== undefined
          ? `${name}: ${number(alone - behind)} of ${number(alone)}.`
          : behind === undefined
            ? 'Put a car in front and wait for the mean.'
            : 'Now take the car in front away.'}
      </p>
    </>
  );
}

/** The laboratory's instruments: what is written on the picture, a handle that asks for another tilt, and the panel. */
export function WindLab({
  controller,
  owner,
  grid,
  frame,
  markers,
  readings,
  skin,
  view,
  fieldShown,
  pressure,
  cars,
}: {
  controller: MainController;
  owner: object;
  grid: GridFieldObject;
  frame: CompositionFrame;
  markers: readonly SourceMarker[];
  readings: readonly WindReading[];
  skin: WingSkin | undefined;
  view: ViewTransform;
  /** The view colours the air over the room. */
  fieldShown: boolean;
  pressure: boolean;
  cars: readonly Readonly<{ id: string; name: string; x: number; form: string }>[];
}) {
  const layer = useRef<HTMLDivElement>(null),
    page = useSignal<'curve' | 'pull'>('curve');
  const { params } = grid.grid,
    wing = labSetup(grid.grid) === 'wing',
    reading = wing ? readings.find(({ id }) => id === grid.id) : undefined,
    body = wing && windWing(grid, frame, reading?.setting ?? params.tilt),
    turned = body ? projectWindBody(body, view, false) : undefined,
    angle = frame.rotation + params.tilt / degrees,
    reach = turned ? 0.3 * turned.scale : 0,
    rear = cars.toSorted((a, b) => b.x - a.x)[0];
  const turnTo = (tilt: number) =>
    void controller
      .edit(
        [{ kind: 'patch-grid-parameter', target: grid.id, parameter: 'tilt', value: tilt }],
        `wind-${grid.id}-tilt`,
      )
      .catch(() => {
        // The controller reports edit refusal with the rest of the scene's errors.
      });
  const drag = (event: PointerEvent) => {
    const box = layer.current!.getBoundingClientRect();
    const tilt =
      degrees *
      (Math.atan2(event.clientY - box.top - turned!.y, event.clientX - box.left - turned!.x) -
        frame.rotation);
    if (Math.abs(tilt) < 90) {
      turnTo(Math.max(wingTilts.min, Math.min(wingTilts.max, tilt)));
    }
  };
  return (
    <>
      <div class='wind-layer' ref={layer}>
        <svg class='wind-marks' aria-hidden='true'>
          {!fieldShown && <Marks marks={roomMarks(grid, frame, view)} />}
          {reading && skin && <Marks marks={skinMarks(grid, frame, view, reading.setting, skin)} />}
          {turned &&
            reading &&
            windArrows(turned, reading, params.inflow).map((arrow) => (
              <Arrow key={arrow.kind} arrow={arrow} />
            ))}
          {markers.flatMap(({ id, wind }) => {
            const forces = wind && readings.find((item) => item.id === id);
            return wind && forces
              ? windArrows(wind, forces, params.inflow).map((arrow) => (
                  <Arrow key={`${id}-${arrow.kind}`} arrow={arrow} />
                ))
              : [];
          })}
          {turned && (
            <path
              class='wind-tilt-arc'
              d={[-12, 12]
                .map((turn, k) => {
                  const x = turned.x + reach * Math.cos(angle + turn / degrees),
                    y = turned.y + reach * Math.sin(angle + turn / degrees);
                  return k ? `A ${reach} ${reach} 0 0 1 ${x} ${y}` : `M ${x} ${y}`;
                })
                .join(' ')}
            />
          )}
        </svg>
        {turned && (
          <div
            class='wind-tilt-handle'
            title='Tilt the wing'
            data-wind-tilt
            style={{
              left: px(turned.x + reach * Math.cos(angle)),
              top: px(turned.y + reach * Math.sin(angle)),
            }}
            onPointerDown={(event) => {
              event.stopPropagation();
              if (event.button || controller.replacementPending.value) {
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
        class='main-controls wind-instruments wind-panel'
        aria-label='Wind tunnel'
        onPointerDown={(event) => event.stopPropagation()}
        onPointerMove={(event) => event.stopPropagation()}
        onPointerUp={(event) => event.stopPropagation()}
        onDblClick={(event) => event.stopPropagation()}
        onWheel={(event) => event.stopPropagation()}
      >
        {['a', 'b', 'c', 'd'].map((corner) => (
          <i key={corner} class='wind-screw' data-corner={corner} aria-hidden='true' />
        ))}
        {pressure && <PressureScale />}
        {wing ? (
          <>
            {skin && <Columns pressures={skin.pressures} />}
            <dl class='wind-readouts'>
              <div>
                <dt>Tilt</dt>
                <dd>{number(reading?.setting, 1)}°</dd>
              </div>
              <div data-kind='lift' title='Lift over ½ ρ U² and the chord'>
                <dt>
                  Lift c<sub>l</sub>
                </dt>
                <dd>{number(reading?.lift)}</dd>
              </div>
              <div title='Drag over ½ ρ U² and the chord'>
                <dt>
                  Drag c<sub>d</sub>
                </dt>
                <dd>{number(reading?.drag)}</dd>
              </div>
            </dl>
            <div class='wind-tabs' role='group' aria-label='Measurement'>
              {(
                [
                  ['curve', 'Best tilt'],
                  ['pull', 'Quick pull'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type='button'
                  aria-pressed={page.value === id}
                  onClick={() => (page.value = id)}
                >
                  {label}
                </button>
              ))}
            </div>
            {reading &&
              (page.value === 'curve' ? (
                <BestTilt reading={reading} />
              ) : (
                <QuickPull reading={reading} tilt={params.tilt} turnTo={turnTo} />
              ))}
            <p class='wind-honest'>
              Once the air has left it, a real wing loses a third to a half of its lift, this one 8 %: in a
              flat slice of air the swirls stay whole. Its drag at small tilt is too high.
            </p>
          </>
        ) : (
          <>
            {cars.map(({ id, name, form }) => {
              const forces = readings.find((item) => item.id === id);
              return (
                <div key={id} class='wind-drag'>
                  <span title={form}>{name} drag</span>
                  <meter min={0} max={1.2} value={Math.max(0, forces?.drag ?? 0)} />
                  <output>{number(forces?.drag)}</output>
                </div>
              );
            })}
            {rear && <DraftedDrag name={rear.form} reading={readings.find(({ id }) => id === rear.id)} />}
          </>
        )}
        <p class='wind-foot'>Reynolds number {Math.round(lbmReynolds(grid.grid)).toLocaleString('en')}</p>
      </section>
    </>
  );
}
