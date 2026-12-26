import type { FieldGroupDefinition } from '../model/field-document';
import { flybySystem, kmPerSecond, type Flyby } from '../model/flyby';
import { viewWorldToCss, type ViewPoint, type ViewTransform } from '../model/view-transform';
import { drawnPoses, type SpatialRuntimeState } from '../runtime/spatial-state';

/** `below` keeps it off a flight that leaves upwards. */
type Tag = ViewPoint & Readonly<{ text: string; below?: boolean }>;
type Arrow = Readonly<{ from: ViewPoint; to: ViewPoint; color: string }>;
export type FlybySkin = Readonly<{
  /** The whole flight, faint. */
  path: readonly ViewPoint[];
  start: ViewPoint;
  tags: readonly Tag[];
  arrows: readonly Arrow[];
}>;

/** How many seconds of flight an arrow is long. */
const arrowSeconds = 0.4;
/** How near the start a press takes the probe, in CSS pixels. */
const startReach = 28;

/** The flight as drawn over the picture, in CSS pixels. */
export function planFlybySkin(
  root: FieldGroupDefinition,
  state: SpatialRuntimeState,
  view: ViewTransform,
  { points, after }: Flyby,
  aiming = false,
): FlybySkin | undefined {
  const bodies = flybySystem(root);
  if (!bodies) {
    return undefined;
  }
  const poses = drawnPoses(state),
    [first] = points,
    css = (at: ViewPoint) => viewWorldToCss(view, at),
    speed = (at: number) => `${Math.round(at * kmPerSecond)} km/s`;
  const arrow = (id: string, color: string): Arrow => {
    const { frame, velocity } = poses[id];
    return {
      from: css(frame),
      to: css({ x: frame.x + arrowSeconds * velocity.x, y: frame.y + arrowSeconds * velocity.y }),
      color,
    };
  };
  return {
    path: points.map(({ probe }) => css(probe)),
    start: css(first.probe),
    tags: [
      { text: `before ${speed(first.speed)}`, ...css(first.probe) },
      ...(after && (aiming || state.time >= after.time)
        ? [
            {
              text: `after ${speed(after.speed)}`,
              ...css(after.probe),
              below: points.at(-1)!.probe.y < after.probe.y,
            },
          ]
        : []),
    ],
    arrows: aiming ? [] : [arrow(bodies.planet.id, '#83c8f0'), arrow(bodies.probe.id, '#ffc27d')],
  };
}

/** The probe can be taken where it starts as well as where it is. */
export function grabFlybyStart(root: FieldGroupDefinition, { start }: FlybySkin, css: ViewPoint) {
  const probe = flybySystem(root)?.probe;
  return probe && Math.hypot(css.x - start.x, css.y - start.y) < startReach
    ? {
        id: probe.id,
        ring: {
          kind: 'box' as const,
          ...start,
          halfWidth: 14,
          halfHeight: 14,
          rotation: 0,
          cornerRadius: 14,
        },
      }
    : undefined;
}

export function paintFlyby(
  context: CanvasRenderingContext2D,
  { path, start, tags, arrows }: FlybySkin,
  view: ViewTransform,
): void {
  // Bigger on a big screen.
  const scale = Math.max(1, view.raster.cssHeight / 1000);
  context.save();
  context.lineCap = 'round';
  context.lineJoin = 'round';
  context.lineWidth = 1.5 * scale;
  context.strokeStyle = '#ffc27d66';
  context.setLineDash([1, 7 * scale]);
  context.beginPath();
  path.forEach(({ x, y }) => context.lineTo(x, y));
  context.stroke();
  context.setLineDash([]);
  for (const { from, to, color } of arrows) {
    const length = Math.hypot(to.x - from.x, to.y - from.y);
    if (length < 6 * scale) {
      continue;
    }
    const x = (to.x - from.x) / length,
      y = (to.y - from.y) / length,
      head = 8 * scale;
    context.strokeStyle = color;
    context.lineWidth = 2.5 * scale;
    context.beginPath();
    context.moveTo(from.x, from.y);
    context.lineTo(to.x, to.y);
    context.moveTo(to.x - head * (x - 0.6 * y), to.y - head * (y + 0.6 * x));
    context.lineTo(to.x, to.y);
    context.lineTo(to.x - head * (x + 0.6 * y), to.y - head * (y - 0.6 * x));
    context.stroke();
  }
  context.strokeStyle = '#ffc27d';
  context.lineWidth = 1.5 * scale;
  context.beginPath();
  context.arc(start.x, start.y, 9 * scale, 0, 2 * Math.PI);
  context.stroke();
  context.font = `600 ${15 * scale}px "IBM Plex Sans", system-ui`;
  context.textAlign = 'left';
  context.textBaseline = 'middle';
  for (const { x, y, text, below } of tags) {
    const line = y + (below ? 26 : -18) * scale;
    context.lineWidth = 4 * scale;
    context.strokeStyle = '#0b0f17d9';
    context.strokeText(text, x + 14 * scale, line);
    context.fillStyle = '#ffc27d';
    context.fillText(text, x + 14 * scale, line);
  }
  context.restore();
}
