import { useSignal } from '@preact/signals';
import { useEffect } from 'preact/hooks';

import type { SkinView } from '../looks';
import { cityOutlines, citySling, cityStreets, cityView, throwPath } from '../model/city-block';
import type { FieldObjectDefinition, GridFieldObject } from '../model/field-document';
import { viewCssToWorld, viewWorldToCss, type ViewTransform } from '../model/view-transform';
import type { CityPicture, CityStanding } from '../runtime/city-grid';
import type { MainController } from './main-controller';

import './city-instrument.css';

export const cityBlockGrid = (object: FieldObjectDefinition | undefined): GridFieldObject | undefined =>
  object?.kind === 'grid' && object.grid.solver === 'city' && object.appearance === 'city-block'
    ? object
    : undefined;

/** What the colours of a view say, from one end of its bar to the other. */
const legends: Readonly<Partial<Record<SkinView, readonly [name: string, from: string, to: string]>>> = {
  forces: ['Load', 'none', 'high'],
  movement: ['Movement ×20', 'back', 'out'],
  heat: ['Warmth', 'cool', 'fire'],
  schlieren: ['Air to the left', 'thinner', 'denser'],
};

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
  const legend = shown && legends[shown];
  const { each, all } = standing,
    outlines = cityOutlines(street, ground),
    high = Math.max(...outlines.map(({ height }) => height));
  return (
    <div class='city-standing'>
      <svg viewBox={`0 ${-high} 78 ${high}`} aria-hidden='true'>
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
      {legend && (
        <div class='city-legend' data-shown={shown}>
          <strong>{legend[0]}</strong>
          <span>{legend[1]}</span>
          <i />
          <span>{legend[2]}</span>
        </div>
      )}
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
    metre = grid.frame.size / cityView.width,
    cssOf = (at: Readonly<{ x: number; y: number }>) =>
      viewWorldToCss(view, {
        x: grid.frame.x + (at.x - cityView.width / 2) * metre,
        y: grid.frame.y - (at.y + cityView.ground - cityView.height / 2) * metre,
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
