import { trailSettings, type TrailsLayer } from '../looks';
import { surfaceEllipse } from '../model/view-tilt';
import { viewWorldToCss, type ViewPoint, type ViewTransform } from '../model/view-transform';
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
  const lines: { opacity: number; points: ViewPoint[] }[] = [];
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
      last.points.push(viewWorldToCss(view, b));
    } else {
      const ratio = a.time < now - seconds ? (now - seconds - a.time) / (b.time - a.time) : 0;
      lines.push({
        opacity: fade,
        points: [
          viewWorldToCss(view, { x: a.x + (b.x - a.x) * ratio, y: a.y + (b.y - a.y) * ratio }),
          viewWorldToCss(view, b),
        ],
      });
    }
  }
  return lines;
}

const surfaceOrbit = (view: ViewTransform, { cx, cy, rx, ry, angle }: PlannedOrbitPath['orbit']) =>
  surfaceEllipse(view, { x: cx, y: cy, rx, ry, rotation: angle });

export function paintObjectPaths(
  context: CanvasRenderingContext2D,
  { paths, trails, look, time, view }: ObjectPathOverlayProps,
): void {
  context.save();
  if (look && time !== undefined) {
    context.lineJoin = 'round';
    context.lineCap = 'round';
    context.lineWidth = look.width ?? trailSettings.width.value;
    for (const trail of trails ?? []) {
      context.strokeStyle = look.color ?? trail.color;
      for (const { opacity, points } of trailLines(
        trail,
        view,
        time,
        look.seconds ?? trailSettings.seconds.value,
      )) {
        context.globalAlpha = opacity * (look.opacity ?? trailSettings.opacity.value);
        context.beginPath();
        for (const { x, y } of points) {
          context.lineTo(x, y);
        }
        context.stroke();
      }
    }
  }
  context.globalAlpha = 1;
  context.lineWidth = 1;
  const scale = view.pixelsPerWorld;
  for (const { orbit, color } of paths ?? []) {
    const center = viewWorldToCss(view, { x: orbit.cx, y: orbit.cy });
    context.strokeStyle = color;
    context.beginPath();
    const onSurface = surfaceOrbit(view, orbit);
    if (onSurface) {
      onSurface.forEach(({ x, y }) => context.lineTo(x, y));
    } else {
      context.ellipse(center.x, center.y, orbit.rx * scale, orbit.ry * scale, orbit.angle, 0, 2 * Math.PI);
    }
    context.stroke();
  }
  context.restore();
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
                  points={points.map(({ x, y }) => `${x.toFixed(2)},${y.toFixed(2)}`).join(' ')}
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
        const onSurface = surfaceOrbit(view, orbit);
        if (onSurface) {
          return (
            <polyline
              key={id}
              data-orbit-id={id}
              points={onSurface.map(({ x, y }) => `${x.toFixed(2)},${y.toFixed(2)}`).join(' ')}
              fill='none'
              stroke={color}
            />
          );
        }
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
