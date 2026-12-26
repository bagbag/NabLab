import type { FieldObjectDefinition, GridFieldObject } from '../model/field-document';
import type { ObjectAppearance } from '../model/scene-presentation';
import { viewWorldToCss, type ViewPoint, type ViewTransform } from '../model/view-transform';
import { windSpeed } from '../model/wind-scenes';
import type { WindBody } from '../runtime/wind-bodies';
import type { WindReading } from '../runtime/wind-gauge';

/** A body in the wind, in CSS pixels. */
export type WindSkin = ViewPoint &
  Readonly<{
    appearance: ObjectAppearance;
    rotation: number;
    /** The pixels of the body's own unit of length. */
    scale: number;
    outline: readonly ViewPoint[];
    selected: boolean;
  }>;
export type RoadSkin = Readonly<{ y: number; left: number; right: number }>;

export function projectWindBody(body: WindBody, view: ViewTransform, selected: boolean): WindSkin {
  return {
    ...viewWorldToCss(view, body.frame),
    appearance: body.appearance,
    rotation: body.rotation,
    scale: body.frame.size * view.pixelsPerWorld,
    outline: body.outline.map((point) => viewWorldToCss(view, point)),
    selected,
  };
}

export function windTunnelGrid(object: FieldObjectDefinition | undefined): GridFieldObject | undefined {
  return object?.kind === 'grid' && object.grid.solver === 'lbm' && object.appearance === 'wind-tunnel'
    ? object
    : undefined;
}

export function projectRoad(
  grid: GridFieldObject,
  frame: ViewPoint & Readonly<{ size: number }>,
  view: ViewTransform,
): RoadSkin | undefined {
  if (!grid.grid.params.road) {
    return undefined;
  }
  const { width, height } = grid.grid.extent;
  const at = (side: number) =>
    viewWorldToCss(view, {
      x: frame.x + (side * width * frame.size) / 2,
      y: frame.y + (height * frame.size) / 2,
    });
  const { x: left, y } = at(-1);
  return { y, left, right: at(1).x };
}

export function hitsWindBody({ outline }: WindSkin, point: ViewPoint): boolean {
  let inside = false;
  for (let k = 0, before = outline.length - 1; k < outline.length; before = k++) {
    const a = outline[k],
      b = outline[before];
    if (a.y > point.y !== b.y > point.y && point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x) {
      inside = !inside;
    }
  }
  return inside;
}

/** The wheels of a vehicle in its own unit of length, from the road under its middle. They are drawn only: in two dimensions a wheel would dam the air under the car. */
export const windWheels = {
  'wind-van': { radius: 0.031, at: [-0.115, 0.11] },
  'wind-car': { radius: 0.028, at: [-0.112, 0.112] },
} as const;
export const wheelsOf = (appearance: ObjectAppearance) =>
  appearance === 'wind-van' || appearance === 'wind-car' ? windWheels[appearance] : undefined;

const metal = [
  [0, '#f7fafd'],
  [0.35, '#c4ccd6'],
  [0.7, '#838f9e'],
  [1, '#4f5a68'],
] as const;
const paints: Partial<Record<ObjectAppearance, readonly (readonly [number, string])[]>> = {
  'wind-van': [
    [0, '#ffffff'],
    [0.6, '#e4e8ec'],
    [0.62, '#f0a63a'],
    [0.7, '#e08c22'],
    [0.72, '#cfd5dc'],
    [1, '#7f8995'],
  ],
  'wind-car': [
    [0, '#ff9d8d'],
    [0.35, '#e8432e'],
    [0.75, '#b02318'],
    [1, '#4d1210'],
  ],
  'wind-ball': [
    [0, '#ffffff'],
    [0.6, '#ece7dc'],
    [1, '#b3a994'],
  ],
};

/** Details in the body's own unit of length, its middle at 0, inside its edge. */
function paintDetails(context: CanvasRenderingContext2D, appearance: ObjectAppearance) {
  const glass = '#1f3346';
  if (appearance === 'wind-van') {
    context.fillStyle = glass;
    context.beginPath();
    context.moveTo(-0.168, -0.078);
    context.lineTo(-0.15, -0.096);
    context.lineTo(-0.13, -0.096);
    context.lineTo(-0.13, -0.068);
    context.lineTo(-0.172, -0.068);
    context.fill();
    context.strokeStyle = '#8f99a5';
    context.lineWidth = 0.0016;
    context.strokeRect(-0.108, -0.166, 0.276, 0.112);
    context.fillStyle = '#fff3c4';
    context.fillRect(-0.18, -0.052, 0.01, 0.009);
    context.fillStyle = '#d4322a';
    context.fillRect(0.174, -0.06, 0.006, 0.016);
  } else if (appearance === 'wind-car') {
    context.fillStyle = glass;
    context.beginPath();
    context.moveTo(-0.082, -0.07);
    context.quadraticCurveTo(-0.045, -0.096, -0.004, -0.096);
    context.lineTo(-0.004, -0.07);
    context.fill();
    context.beginPath();
    context.moveTo(0.004, -0.096);
    context.quadraticCurveTo(0.06, -0.096, 0.1, -0.072);
    context.lineTo(0.004, -0.07);
    context.fill();
    context.fillStyle = '#fff3c4';
    context.beginPath();
    context.ellipse(-0.166, -0.05, 0.009, 0.004, -0.3, 0, 2 * Math.PI);
    context.fill();
    context.fillStyle = '#ffb3a6';
    context.fillRect(0.168, -0.055, 0.008, 0.007);
    context.strokeStyle = '#7d1610';
    context.lineWidth = 0.0014;
    context.beginPath();
    context.moveTo(0, -0.07);
    context.lineTo(0.002, -0.034);
    context.stroke();
  }
}

export function paintWheel(context: CanvasRenderingContext2D, x: number, y: number, radius: number) {
  context.beginPath();
  context.arc(x, y, radius, 0, 2 * Math.PI);
  context.fillStyle = '#11151c';
  context.fill();
  context.beginPath();
  context.arc(x, y, 0.62 * radius, 0, 2 * Math.PI);
  context.fillStyle = '#aab4c0';
  context.fill();
}

export function paintWindBody(context: CanvasRenderingContext2D, skin: WindSkin) {
  const { x, y, rotation, scale, outline, appearance, selected } = skin;
  const ys = outline.map((point) => point.y);
  const top = Math.min(...ys),
    bottom = Math.max(...ys);
  const path = new Path2D();
  outline.forEach((point, k) => (k ? path.lineTo(point.x, point.y) : path.moveTo(point.x, point.y)));
  path.closePath();
  context.save();
  const fill = context.createLinearGradient(0, top, 0, bottom);
  (paints[appearance] ?? metal).forEach(([at, color]) => fill.addColorStop(at, color));
  context.fillStyle = fill;
  context.fill(path);
  context.save();
  context.clip(path);
  context.translate(x, y);
  context.rotate(rotation);
  context.scale(scale, scale);
  paintDetails(context, appearance);
  context.restore();
  context.lineJoin = 'round';
  context.strokeStyle = selected ? '#fff' : '#0b1018c0';
  context.lineWidth = selected ? 2.5 : 1.5;
  context.stroke(path);
  const wheels = wheelsOf(appearance);
  for (const at of wheels?.at ?? []) {
    paintWheel(context, x + at * scale, y - wheels!.radius * scale, wheels!.radius * scale);
  }
  context.restore();
}

export function paintRoad(context: CanvasRenderingContext2D, { y, left, right }: RoadSkin, bottom: number) {
  if (y >= bottom) {
    return;
  }
  const asphalt = context.createLinearGradient(0, y, 0, bottom);
  asphalt.addColorStop(0, '#3a414b');
  asphalt.addColorStop(0.08, '#262c35');
  asphalt.addColorStop(1, '#141921');
  context.fillStyle = asphalt;
  context.fillRect(left, y, right - left, bottom - y);
}

/** Pixels of an arrow per coefficient and unit of length, so each kind's arrows fit beside it. */
const arrowReach: Partial<Record<ObjectAppearance, number>> = {
  'wind-wing': 0.22,
  'wind-post': 0.12,
  'wind-van': 0.3,
  'wind-car': 0.3,
  'wind-ball': 0.075,
};
export type WindArrow = Readonly<{
  kind: 'lift' | 'drag';
  from: ViewPoint;
  to: ViewPoint;
  label: string;
}>;

/** The lift and drag arrows on a body. A vehicle shows its drag alone, over its roof. */
export function windArrows(
  { appearance, x, y, scale, outline }: WindSkin,
  { lift, drag }: WindReading,
  wind: number,
): readonly WindArrow[] {
  // A force grows with the square of the wind; at the scenes' own wind it is the coefficient.
  const strength = (wind / windSpeed) ** 2;
  const forces = { lift: strength * lift, drag: strength * drag };
  const reach = (arrowReach[appearance] ?? 0.15) * scale;
  const most = 0.42 * scale;
  const length = (value: number) => Math.max(-most, Math.min(most, value * reach));
  const arrow = (kind: 'lift' | 'drag', from: ViewPoint): WindArrow => ({
    kind,
    from,
    to: {
      x: from.x + (kind === 'drag' ? length(forces.drag) : 0),
      y: from.y - (kind === 'lift' ? length(forces.lift) : 0),
    },
    label: `${kind === 'lift' ? 'Lift' : 'Drag'} ${forces[kind].toFixed(2)}`,
  });
  if (wheelsOf(appearance)) {
    return [arrow('drag', { x, y: Math.min(...outline.map((point) => point.y)) - 0.03 * scale })];
  }
  return [arrow('lift', { x, y }), arrow('drag', { x, y })];
}

export const windArrowColor = { lift: '#8dffb8', drag: '#ffc65c' } as const;
/** The head of an arrow as the points of a triangle; an arrow too short to see has none. */
export function arrowHead({ from, to }: WindArrow): readonly ViewPoint[] {
  const dx = to.x - from.x,
    dy = to.y - from.y,
    length = Math.hypot(dx, dy),
    size = Math.min(12, length);
  if (length < 2) {
    return [];
  }
  const u = { x: dx / length, y: dy / length };
  return [
    { x: to.x + 0.5 * size * u.x, y: to.y + 0.5 * size * u.y },
    { x: to.x - 0.7 * size * u.x - 0.6 * size * u.y, y: to.y - 0.7 * size * u.y + 0.6 * size * u.x },
    { x: to.x - 0.7 * size * u.x + 0.6 * size * u.y, y: to.y - 0.7 * size * u.y - 0.6 * size * u.x },
  ];
}
/** Where an arrow's label starts, clear of its head. */
export const arrowLabelAt = ({ kind, to, from }: WindArrow): ViewPoint =>
  kind === 'lift'
    ? { x: to.x + 14, y: to.y + (to.y > from.y ? 6 : 2) }
    : { x: Math.max(to.x, from.x) + 14, y: to.y + 5 };

/** The arrows in a still; the live ones are elements (wind-instruments.tsx). */
export function paintWindArrows(context: CanvasRenderingContext2D, arrows: readonly WindArrow[]) {
  context.save();
  context.font = '600 13px system-ui';
  context.textAlign = 'left';
  context.lineCap = 'round';
  for (const arrow of arrows) {
    const { from, to, kind, label } = arrow;
    const head = arrowHead(arrow);
    const line = new Path2D();
    line.moveTo(from.x, from.y);
    line.lineTo(to.x, to.y);
    const tip = new Path2D();
    head.forEach((point, k) => (k ? tip.lineTo(point.x, point.y) : tip.moveTo(point.x, point.y)));
    tip.closePath();
    context.strokeStyle = '#0b1018d0';
    context.lineWidth = 8;
    context.stroke(line);
    context.strokeStyle = windArrowColor[kind];
    context.fillStyle = windArrowColor[kind];
    context.lineWidth = 4;
    context.stroke(line);
    context.fill(tip);
    const at = arrowLabelAt(arrow);
    context.strokeStyle = '#0b1018d0';
    context.lineWidth = 4;
    context.strokeText(label, at.x, at.y);
    context.fillText(label, at.x, at.y);
  }
  context.restore();
}
