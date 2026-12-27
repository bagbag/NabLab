import { useSignal } from '@preact/signals';
import { useEffect } from 'preact/hooks';

import type { SkinView } from '../looks';
import { cityOutlines, citySling, cityStreets, cityView, streetWidth, throwPath } from '../model/city-block';
import type { FieldObjectDefinition, GridFieldObject } from '../model/field-document';
import { placeInCity } from '../model/microphone';
import { cityListener } from '../model/rubble-sound';
import { viewCssToWorld, viewWorldToCss, type ViewTransform } from '../model/view-transform';
import type { CityPicture, CityStanding } from '../runtime/city-grid';
import type { MainController } from './main-controller';
import { SkinLegend } from './skin-legend';

import './city-instrument.css';

export const cityBlockGrid = (object: FieldObjectDefinition | undefined): GridFieldObject | undefined =>
  object?.kind === 'grid' && object.grid.solver === 'city' && object.appearance === 'city-block'
    ? object
    : undefined;

/** How much of each building still stands, and of all of them; below it what the colours of the view on say. */
export function CityInstrument({
  standing,
  street,
  ground,
  shown,
}: {
  standing: CityStanding;
  street: number;
  ground: number;
  shown: SkinView | undefined;
}) {
  const { each, all } = standing,
    outlines = cityOutlines(street, ground),
    high = Math.max(...outlines.map(({ height }) => height)),
    width = streetWidth({ street, ground });
  return (
    <div class='city-standing'>
      <svg
        viewBox={`0 ${-high} ${width} ${high}`}
        style={{ width: `${5 * Math.sqrt(width / cityView.width)}rem` }}
        aria-hidden='true'
      >
        {outlines.map(({ left, width, height }, k) => {
          const stands = height * (each[k] ?? 1);
          return (
            <g key={left}>
              <rect class='city-was' x={left} y={-height} width={width} height={height} />
              <rect class='city-is' x={left} y={-stands} width={width} height={stands} />
            </g>
          );
        })}
      </svg>
      <span>Still standing</span>
      <output data-city-standing>{Math.round(100 * all)} %</output>
      {shown && <SkinLegend shown={shown} />}
    </div>
  );
}

/** The hand on the wrecking ball or the stone: it goes after the pointer while held, and swings or flies once let go. */
export function CityGrip({
  controller,
  grid,
  ball,
  view,
}: {
  controller: MainController;
  grid: GridFieldObject;
  ball: NonNullable<CityPicture['ball']>;
  view: ViewTransform;
}) {
  const used = useSignal(false),
    held = useSignal(false),
    { sling } = cityStreets[grid.grid.params.street],
    { extent } = grid.grid,
    width = streetWidth(grid.grid.params),
    height = (width * extent.height) / extent.width,
    metre = (grid.frame.size * extent.width) / width,
    cssOf = (at: Readonly<{ x: number; y: number }>) =>
      viewWorldToCss(view, {
        x: grid.frame.x + (at.x - width / 2) * metre,
        y: grid.frame.y - (at.y + cityView.ground - height / 2) * metre,
      }),
    middle = cssOf(ball),
    // Easy to catch as it swings, even a small one.
    reach = Math.max(24, ball.radius * metre * view.pixelsPerWorld + 6),
    aims = ball.stone && held.value && Math.hypot(ball.x - sling, ball.y - citySling.y) > citySling.least;
  const hold = (event: PointerEvent & { currentTarget: HTMLElement }, holds: boolean) => {
    const box = event.currentTarget.parentElement!.getBoundingClientRect(),
      { x, y } = viewCssToWorld(view, { x: event.clientX - box.left, y: event.clientY - box.top });
    controller.holdBall(grid.id, [x, y], holds);
  };
  useEffect(() => () => controller.holdBall(grid.id, [0, 0], false), [controller, grid.id]);
  const grip = (
    <div
      class='city-ball'
      title={ball.stone ? 'Pull the stone back and let go' : 'Pull the ball back and let go'}
      data-city-ball
      style={{
        left: `${middle.x}px`,
        top: `${middle.y}px`,
        width: `${2 * reach}px`,
        height: `${2 * reach}px`,
      }}
      onPointerDown={(event) => {
        event.stopPropagation();
        if (event.button) {
          return;
        }
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        used.value = true;
        held.value = true;
        hold(event, true);
      }}
      onPointerMove={(event) => {
        event.stopPropagation();
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          hold(event, true);
        }
      }}
      onPointerUp={(event) => event.stopPropagation()}
      onLostPointerCapture={(event) => {
        held.value = false;
        hold(event, false);
      }}
    >
      {!used.value && <span>Pull back, let go</span>}
    </div>
  );
  return (
    <>
      {aims && (
        <svg class='city-aim' data-city-aim aria-hidden='true'>
          {throwPath(ball, sling, 1)
            .filter(({ x, y }) => Math.hypot(x - ball.x, y - ball.y) > ball.radius)
            .map(cssOf)
            .map(({ x, y }, k, { length }) => (
              <circle key={k} cx={x} cy={y} r={4 - (2 * k) / length} opacity={1 - (0.75 * k) / length} />
            ))}
        </svg>
      )}
      {grip}
    </>
  );
}

/** The microphone in the street, with how far in front it stands. The canvas under it takes the drags. */
export function CityMicrophone({
  microphone,
  grid,
  indoors,
  view,
}: {
  microphone: FieldObjectDefinition;
  grid: GridFieldObject;
  indoors: boolean;
  view: ViewTransform;
}) {
  const { x, y } = viewWorldToCss(view, microphone.frame),
    size = Math.max(30, microphone.frame.size * view.pixelsPerWorld),
    away = placeInCity(microphone.frame, grid.frame)?.away ?? cityListener;
  return (
    <div
      class='city-microphone'
      data-city-microphone
      style={{ left: `${x}px`, top: `${y}px`, height: `${size}px` }}
    >
      <svg viewBox='-10 -14 20 28' aria-hidden='true'>
        <rect x={-4.5} y={-13} width={9} height={16} rx={4.5} />
        <path d='M-8 -2v1a8 8 0 0 0 16 0v-1M0 7v6M-5 13h10' />
      </svg>
      <span>
        {indoors
          ? 'Indoors'
          : away > 5
            ? `${away < 100 ? Math.round(away) : 5 * Math.round(away / 5)} m`
            : 'In the street'}
      </span>
    </div>
  );
}
