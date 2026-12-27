import { useSignal } from '@preact/signals';
import { useEffect, useMemo, useRef } from 'preact/hooks';

import type { SkinView } from '../looks';
import type { FieldObjectDefinition, GridFieldObject } from '../model/field-document';
import { gridLattice } from '../model/grid-field';
import { towerSite } from '../model/tower-scene';
import {
  eddyRhythm,
  steadyBend,
  strouhal,
  towerBuild,
  towerKinds,
  type TowerKind,
  type TowerSettings,
} from '../model/towers';
import { viewCssToWorld, viewWorldToCss, type ViewTransform } from '../model/view-transform';
import type { TowerReading, TowersReading } from '../runtime/towers-grid';
import type { MainController } from './main-controller';
import { SkinLegend } from './skin-legend';

import './tower-instrument.css';

export const shownTowers = (object: FieldObjectDefinition | undefined): GridFieldObject | undefined =>
  object?.kind === 'grid' && object.grid.solver === 'towers' && object.appearance === 'towers'
    ? object
    : undefined;

const names: Readonly<Record<TowerKind, string>> = {
  plain: 'Plain',
  bearings: 'On bearings',
  weight: 'Weight at the top',
};
const long = (metres: number) =>
  metres < 0.995 ? `${Math.round(100 * metres)} cm` : `${metres.toFixed(1)} m`;
const fares = ({ state, hit, sway, floors }: TowerReading) =>
  state === 'down'
    ? floors.at(-1)!.y < 0.7 * towerBuild.storeys * towerBuild.height
      ? 'Collapsed'
      : 'A storey gave way'
    : hit
      ? 'Hit the edge of its pit'
      : sway < 0.005
        ? 'Stands still'
        : `${state === 'cracked' ? 'Cracked, sways' : 'Sways'} ${long(sway)}`;

const chart = { width: 250, height: 150, rhythm: [0.5, 10], sway: [0.01, 10] } as const,
  share = (value: number, [low, high]: readonly [number, number]) =>
    Math.log(Math.min(high, Math.max(low, value)) / low) / Math.log(high / low),
  chartX = (seconds: number) => chart.width * share(seconds, chart.rhythm),
  chartY = (metres: number) => chart.height * (1 - share(metres, chart.sway)),
  samples = Array.from({ length: 121 }, (_, k) => 0.5 * 20 ** (k / 120));

/** How far each tower would sway in lasting shaking of every rhythm, and how far it sways now. */
function SwayChart({
  reading,
  params,
}: {
  reading: TowersReading;
  params: GridFieldObject['grid']['params'];
}) {
  const { settings, each } = reading,
    blows = params.source === 1,
    now = blows ? eddyRhythm(params.wind / 3.6) : params.rhythm,
    lines = useMemo(
      () =>
        towerKinds.map((kind) => {
          const sways = (seconds: number, of: TowerSettings) =>
            steadyBend(
              kind,
              of,
              seconds,
              blows
                ? { wind: towerBuild.width / (strouhal * seconds) }
                : { ground: (params.strength * seconds) / (2 * Math.PI) },
            );
          return samples
            .map(
              (seconds, k) =>
                `${k ? 'L' : 'M'}${chartX(seconds).toFixed(1)} ${chartY(sways(seconds, settings)).toFixed(1)}`,
            )
            .join('');
        }),
      [params],
    ),
    tall = towerBuild.storeys * towerBuild.height,
    cracks = chartY(towerBuild.yields * tall),
    falls = chartY(towerBuild.breaks * tall);
  return (
    <figure class='tower-chart' data-tower-chart>
      <figcaption>How far the top sways, by period</figcaption>
      <svg viewBox={`-34 -6 ${chart.width + 46} ${chart.height + 26}`} aria-hidden='true'>
        <rect class='tower-falls' x='0' y='0' width={chart.width} height={falls} />
        <rect class='tower-cracks' x='0' y={falls} width={chart.width} height={cracks - falls} />
        <text class='tower-zone' x={chart.width - 4} y={falls - 5}>
          gives way
        </text>
        <text class='tower-zone' x={chart.width - 4} y={cracks - 5}>
          cracks
        </text>
        {[0.01, 0.1, 1, 10].map((metres) => (
          <g key={metres}>
            <line class='tower-rule' x1='0' x2={chart.width} y1={chartY(metres)} y2={chartY(metres)} />
            <text class='tower-tick' data-side x='-5' y={chartY(metres) + 4}>
              {metres < 1 ? `${100 * metres} cm` : `${metres} m`}
            </text>
          </g>
        ))}
        {[0.5, 1, 2, 5, 10].map((seconds) => (
          <text key={seconds} class='tower-tick' x={chartX(seconds)} y={chart.height + 15}>
            {seconds}
            {seconds === 10 ? ' s' : ''}
          </text>
        ))}
        <line class='tower-now' x1={chartX(now)} x2={chartX(now)} y1='0' y2={chart.height} />
        {towerKinds.map((kind, k) => (
          <path
            key={kind}
            data-tower={kind}
            data-same={(kind === 'bearings' && settings.locked) || undefined}
            d={lines[k]}
          />
        ))}
        {towerKinds.map((kind, k) => (
          <circle key={kind} data-tower={kind} cx={chartX(now)} cy={chartY(each[k].sway)} r='4.5' />
        ))}
      </svg>
      <p>Lines: where lasting shaking would lead. Dots: now, at {now.toFixed(1)} s to and fro.</p>
    </figure>
  );
}

/** The plain tower from above, with the eddies that leave it: true to the wake that pushes it. */
function FromAbove({ reading: { eddies, time, aside }, wind }: { reading: TowersReading; wind: number }) {
  const box = 34,
    x = 130 + (aside * towerSite.enlarged * box) / towerBuild.width,
    // Eddies go with four fifths of the wind; the picture has room for the last few.
    pace = ((0.8 * wind) / 3.6 / towerBuild.width) * box * 0.42;
  return (
    <figure class='tower-above'>
      <figcaption>From above: eddies pull left, then right</figcaption>
      <svg viewBox='0 0 260 128' aria-hidden='true'>
        {[40, 85, 175, 220].map((at) => (
          <path key={at} class='tower-wind' d={`M${at} 124V104m-4 6 4 -6 4 6`} />
        ))}
        {eddies
          .map(({ at, side }) => ({ side, at, y: 74 - (time - at) * pace }))
          .filter(({ y }) => y > -14)
          .map(({ side, at, y }) => {
            const size = 9 + Math.min(7, (time - at) * 5);
            return (
              <g
                key={at}
                class='tower-eddy'
                transform={`translate(${130 + side * 21} ${y}) rotate(${side * (time - at) * -260}) scale(${(side * size) / 10} ${size / 10})`}
              >
                <path d='M9 0A9 9 0 1 1 0 -9M5 1A5 5 0 1 1 0 -5' />
              </g>
            );
          })}
        <rect data-tower='plain' x={x - box / 2} y={78 - box / 2 + 6} width={box} height={box} rx='2' />
      </svg>
    </figure>
  );
}

/** Milliseconds a press lasts at least: a frame takes only the last of what the hand did, so a quick tap would be lost. */
const shortest = 120;

/** The hand on the towers, how each fares, and their sway against the rhythm. */
export function TowerInstrument({
  controller,
  grid,
  reading,
  hand,
  shown,
  view,
}: {
  controller: MainController;
  grid: GridFieldObject;
  reading: TowersReading;
  /** Only the Hand pulls: the other tools act on the picture beneath. */
  hand: boolean;
  shown?: SkinView;
  view: ViewTransform;
}) {
  const used = useSignal(false),
    press = useRef({ at: 0, end: 0 }),
    { params } = grid.grid,
    { each, shaken } = reading,
    { i0, j0, nx, ny, h } = gridLattice(grid.grid, grid.frame),
    perMetre = (nx * h) / towerSite.width,
    toCss = (x: number, y: number) =>
      viewWorldToCss(view, {
        x: (i0 - 0.5) * h + x * perMetre,
        y: (j0 + ny - 0.5) * h - (y + towerSite.ground) * perMetre,
      }),
    scale = view.pixelsPerWorld * perMetre;
  const hold = (event: PointerEvent & { currentTarget: HTMLElement }, holds: boolean) => {
    const bounds = event.currentTarget.parentElement!.getBoundingClientRect(),
      { x, y } = viewCssToWorld(view, { x: event.clientX - bounds.left, y: event.clientY - bounds.top });
    clearTimeout(press.current.end);
    if (holds) {
      controller.holdBall(grid.id, [x, y], true);
    } else {
      press.current.end = window.setTimeout(
        () => controller.holdBall(grid.id, [x, y], false),
        press.current.at + shortest - performance.now(),
      );
    }
  };
  useEffect(
    () => () => {
      clearTimeout(press.current.end);
      controller.holdBall(grid.id, [0, 0], false);
    },
    [controller, grid.id],
  );
  const heat = each[2].heat / 1000,
    standing = each.findIndex(({ state }) => state !== 'down'),
    tip = toCss(towerSite.at[standing], 0.8 * towerBuild.storeys * towerBuild.height);
  return (
    <>
      {hand &&
        each.map(({ floors }, k) => {
          const { x, y } = toCss(floors[0].x - 8, floors[towerBuild.storeys].y + 2),
            low = toCss(0, -1.5).y;
          return (
            <div
              key={k}
              class='tower-reach'
              data-tower-reach={towerKinds[k]}
              style={{ left: `${x}px`, top: `${y}px`, width: `${16 * scale}px`, height: `${low - y}px` }}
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
                press.current.at = performance.now();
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
          );
        })}
      {hand && !used.value && !shaken && standing >= 0 && (
        <span class='tower-tip' style={{ left: `${tip.x}px`, top: `${tip.y}px` }}>
          Pull aside, let go
        </span>
      )}
      {each.map((tower, k) => {
        const kind = towerKinds[k],
          at = toCss(towerSite.at[k], towerBuild.storeys * towerBuild.height + 5.6);
        return (
          <div
            key={kind}
            class='tower-name'
            data-tower={kind}
            data-tower-state={tower.state}
            style={{ left: `${at.x}px`, top: `${at.y}px` }}
          >
            <strong>
              {kind === 'bearings' && reading.settings.locked ? 'Bearings held fast' : names[kind]}
            </strong>
            <output data-tower-sway={tower.sway.toFixed(4)}>{fares(tower)}</output>
            {kind === 'weight' && heat >= 1 && (
              <span class='tower-heat'>Damper turns {heat.toFixed(0)} kW to heat</span>
            )}
          </div>
        );
      })}
      <div class='tower-side'>
        {shown === 'forces' && (
          <figure>
            <SkinLegend shown='forces' />
            <p>At the top a storey bends for good. Rubble bears no colour.</p>
          </figure>
        )}
        <SwayChart reading={reading} params={params} />
        {params.source === 1 && <FromAbove reading={reading} wind={params.wind} />}
      </div>
    </>
  );
}
