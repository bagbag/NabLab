import { trailSettings, type TrailsLayer } from '../looks';
import { viewWorldToCss, type ViewTransform } from '../model/view-transform';
import type { ObjectTrail } from '../runtime/object-trails';
import type { PlannedOrbitPath } from './orbit-path-plan';

export type ObjectPathOverlayProps = Readonly<{
  paths?: readonly PlannedOrbitPath[];
  trails?: readonly ObjectTrail[];
  look?: TrailsLayer;
  time?: number;
  view: ViewTransform;
}>;

// Bin adjacent segments by age, so every object draws only a few polylines even at a high Slice rate.
const fadeSteps = 12;
function trailLines(trail: ObjectTrail, view: ViewTransform, now: number, seconds: number) {
  const lines: { opacity: number; points: string[] }[] = [];
  const pointText = (point: { x: number; y: number }) => {
    const css = viewWorldToCss(view, point);
    return `${css.x.toFixed(2)},${css.y.toFixed(2)}`;
  };
  for (let i = 1; i < trail.points.length; i++) {
    const a = trail.points[i - 1],
      b = trail.points[i],
      age = now - b.time;
    if (age >= seconds) {
      continue;
    }
    const fade = Math.ceil((1 - Math.max(0, age) / seconds) * fadeSteps) / fadeSteps;
    const last = lines.at(-1);
    if (last?.opacity === fade) {
      last.points.push(pointText(b));
    } else {
      const ratio = a.time < now - seconds ? (now - seconds - a.time) / (b.time - a.time) : 0;
      lines.push({
        opacity: fade,
        points: [pointText({ x: a.x + (b.x - a.x) * ratio, y: a.y + (b.y - a.y) * ratio }), pointText(b)],
      });
    }
  }
  return lines;
}

export function ObjectPathOverlay({ paths, trails, look, time, view }: ObjectPathOverlayProps) {
  const { cssWidth, cssHeight } = view.raster;
  const scale = view.pixelsPerWorld;
  return (
    <svg
      xmlns='http://www.w3.org/2000/svg'
      aria-hidden='true'
      width={cssWidth}
      height={cssHeight}
      viewBox={`0 0 ${cssWidth} ${cssHeight}`}
      preserveAspectRatio='none'
      style={{
        position: 'absolute',
        inset: 0,
        width: '100%',
        height: '100%',
        pointerEvents: 'none',
        background: 'transparent',
        overflow: 'hidden',
      }}
    >
      {look &&
        time !== undefined &&
        trails?.map((trail) => (
          <g key={trail.id} data-trail-id={trail.id}>
            {trailLines(trail, view, time, look.seconds ?? trailSettings.seconds.value).map(
              ({ opacity, points }) => (
                <polyline
                  key={opacity}
                  points={points.join(' ')}
                  fill='none'
                  stroke={look.color ?? trail.color}
                  stroke-width={look.width ?? trailSettings.width.value}
                  stroke-opacity={opacity * (look.opacity ?? trailSettings.opacity.value)}
                  stroke-linejoin='round'
                  stroke-linecap='round'
                />
              ),
            )}
          </g>
        ))}
      {paths?.map(({ id, orbit, color }) => {
        const center = viewWorldToCss(view, { x: orbit.cx, y: orbit.cy });
        const cosine = Math.cos(orbit.angle),
          sine = Math.sin(orbit.angle);
        const matrix = [scale * cosine, scale * sine, -scale * sine, scale * cosine, center.x, center.y];
        return (
          <ellipse
            key={id}
            data-orbit-id={id}
            cx={0}
            cy={0}
            rx={orbit.rx}
            ry={orbit.ry}
            transform={`matrix(${matrix.join(' ')})`}
            fill='none'
            stroke={color}
            stroke-width={1}
            vector-effect='non-scaling-stroke'
          />
        );
      })}
    </svg>
  );
}
