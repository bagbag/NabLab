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

/** A car model of the laboratory, which fields/field-wind.wgsl draws. */
export const isCarModel = (appearance: ObjectAppearance) =>
  appearance === 'wind-van' || appearance === 'wind-ahmed';

const metal = [
  [0, '#f7fafd'],
  [0.35, '#c4ccd6'],
  [0.7, '#838f9e'],
  [1, '#4f5a68'],
] as const;
const paints: Partial<Record<ObjectAppearance, readonly (readonly [number, string])[]>> = {
  'wind-ball': [
    [0, '#ffffff'],
    [0.6, '#ece7dc'],
    [1, '#b3a994'],
  ],
};

export function paintWindBody(context: CanvasRenderingContext2D, skin: WindSkin) {
  const { outline, appearance, selected } = skin;
  const ys = outline.map((point) => point.y);
  const top = Math.min(...ys),
    bottom = Math.max(...ys);
  const path = new Path2D();
  outline.forEach((point, k) => (k ? path.lineTo(point.x, point.y) : path.moveTo(point.x, point.y)));
  path.closePath();
  context.save();
  context.lineJoin = 'round';
  if (isCarModel(appearance)) {
    if (selected) {
      context.strokeStyle = '#fff';
      context.lineWidth = 2.5;
      context.stroke(path);
    }
    context.restore();
    return;
  }
  const fill = context.createLinearGradient(0, top, 0, bottom);
  (paints[appearance] ?? metal).forEach(([at, color]) => fill.addColorStop(at, color));
  context.fillStyle = fill;
  context.fill(path);
  context.strokeStyle = selected ? '#fff' : '#0b1018c0';
  context.lineWidth = selected ? 2.5 : 1.5;
  context.stroke(path);
  context.restore();
}

/** Pixels of an arrow per coefficient and unit of length, so each kind's arrows fit beside it. */
const arrowReach: Partial<Record<ObjectAppearance, number>> = {
  'wind-wing': 0.17,
  'wind-post': 0.12,
  'wind-van': 0.3,
  'wind-ahmed': 0.3,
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
  if (isCarModel(appearance)) {
    return [arrow('drag', { x, y: Math.min(...outline.map((point) => point.y)) - 0.03 * scale })];
  }
  return [arrow('lift', { x, y }), arrow('drag', { x, y })];
}

export const windArrowColor = { lift: '#ff8c26', drag: '#dfe8ea' } as const;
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
