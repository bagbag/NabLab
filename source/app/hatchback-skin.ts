import { shapeDistance } from '../fields/shape-field';
import { layerOf, on, type Look } from '../looks';
import { viewWorldToCss, type ViewPoint, type ViewTransform } from '../model/view-transform';
import type { HatchbackBody } from '../runtime/hatchback-geometry';

type Piece = ViewPoint &
  Readonly<{
    radius: number;
    aspect: number;
    rotation: number;
    wheel: boolean;
    cabin: boolean;
  }>;
export type HatchbackSkin = Readonly<{
  pieces: readonly Piece[];
  name: string;
  arrowAt: ViewPoint;
}>;
export type TunnelSkin = ViewPoint &
  Readonly<{
    halfWidth: number;
    halfHeight: number;
    rotation: number;
    inflow: number;
  }>;

export function projectHatchback(body: HatchbackBody, view: ViewTransform): HatchbackSkin {
  const pieces = body.pieces.map(({ frame, aspect, wheel, cabin }) => ({
    ...viewWorldToCss(view, frame),
    radius: frame.size * view.pixelsPerWorld,
    rotation: frame.rotation,
    aspect,
    wheel,
    cabin,
  }));
  const xs = pieces.map(({ x }) => x);
  const y = Math.min(...pieces.map(({ y, radius, aspect }) => y - radius * Math.max(1, aspect)));
  return { pieces, name: body.name, arrowAt: { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: y - 14 } };
}

export function hitsHatchback(skin: HatchbackSkin, point: ViewPoint): boolean {
  return skin.pieces.some(({ x, y, rotation, aspect, radius, wheel }) => {
    const dx = (point.x - x) / radius;
    const dy = (point.y - y) / radius;
    const cos = Math.cos(rotation);
    const sin = Math.sin(rotation);
    return (
      shapeDistance(wheel ? 'circle' : 'capsule', aspect, dx * cos + dy * sin, -dx * sin + dy * cos) >= 0
    );
  });
}

export function smokeRake(look: Look | undefined) {
  const ribbons = look && layerOf(look, 'ribbons');
  return ribbons && on(ribbons) && ribbons.start === 'line' && typeof ribbons.line !== 'string'
    ? ribbons.line
    : undefined;
}

function paintLabel(context: CanvasRenderingContext2D, text: string, x: number, y: number) {
  context.save();
  context.strokeStyle = '#161b24d9';
  context.lineWidth = 3;
  context.lineJoin = 'round';
  context.strokeText(text, x, y);
  context.fillStyle = '#f4f1ea';
  context.fillText(text, x, y);
  context.restore();
}

export function paintSmokeRake(
  context: CanvasRenderingContext2D,
  line: NonNullable<ReturnType<typeof smokeRake>>,
  view: ViewTransform,
) {
  const [a, b] = line.map(([x, y]) => viewWorldToCss(view, { x, y }));
  context.save();
  context.strokeStyle = '#f5f8ffa6';
  context.lineWidth = 1.5;
  context.setLineDash([3, 4]);
  context.beginPath();
  context.moveTo(a.x, a.y);
  context.lineTo(b.x, b.y);
  context.stroke();
  paintLabel(context, 'Smoke rake', (a.x + b.x) / 2, Math.min(a.y, b.y) - 8);
  context.restore();
}

export function paintHatchback(
  context: CanvasRenderingContext2D,
  skin: HatchbackSkin,
  selected: boolean,
  color: string,
  force: number | undefined,
  peak: number,
  axis: number,
) {
  context.save();
  for (const piece of skin.pieces.toSorted((a, b) => Number(a.wheel) - Number(b.wheel))) {
    context.save();
    context.translate(piece.x, piece.y);
    context.rotate(piece.rotation);
    const width = piece.radius * piece.aspect;
    const height = piece.radius;
    const gradient = context.createLinearGradient(0, -height, 0, height);
    gradient.addColorStop(0, '#dfe7f0');
    gradient.addColorStop(1, color);
    context.beginPath();
    context.roundRect(-width, -height, 2 * width, 2 * height, Math.min(width, height));
    context.fillStyle = piece.wheel ? '#202630' : gradient;
    context.strokeStyle = selected ? '#fff' : piece.wheel ? '#bfc8d1' : '#3e4c5b';
    context.lineWidth = 1.5;
    context.fill();
    context.stroke();
    if (piece.cabin) {
      context.beginPath();
      context.roundRect(-width * 0.68, -height * 0.68, width * 1.36, height * 0.95, height * 0.45);
      context.fillStyle = '#4c748e';
      context.fill();
    }
    if (piece.wheel) {
      context.beginPath();
      context.arc(0, 0, height * 0.43, 0, 2 * Math.PI);
      context.fillStyle = '#8996a7';
      context.fill();
    }
    context.restore();
  }
  context.translate(skin.arrowAt.x, skin.arrowAt.y);
  context.font = '11px system-ui';
  context.textAlign = 'center';
  paintLabel(context, force === undefined ? skin.name : `${skin.name} · drag ${force.toPrecision(2)}`, 0, -9);
  if (force !== undefined && peak > 0 && force !== 0) {
    context.rotate(axis + (force < 0 ? Math.PI : 0));
    const length = 8 + (56 * Math.abs(force)) / peak;
    context.strokeStyle = '#ff9c80';
    context.fillStyle = '#ff9c80';
    context.lineWidth = 2;
    context.beginPath();
    context.moveTo(0, 0);
    context.lineTo(length, 0);
    context.stroke();
    context.beginPath();
    context.moveTo(length, 0);
    context.lineTo(length - 7, -4);
    context.lineTo(length - 7, 4);
    context.fill();
  }
  context.restore();
}

export function paintWindTunnel(context: CanvasRenderingContext2D, tunnel: TunnelSkin) {
  const { x, y, halfWidth, halfHeight, rotation, inflow } = tunnel;
  context.save();
  context.translate(x, y);
  context.rotate(rotation);
  for (const edge of [-halfHeight, halfHeight]) {
    context.save();
    context.translate(0, edge);
    const concrete = context.createLinearGradient(0, -5, 0, 5);
    concrete.addColorStop(0, '#afb4be');
    concrete.addColorStop(0.46, '#888e99');
    concrete.addColorStop(1, '#606977');
    context.fillStyle = concrete;
    context.fillRect(-halfWidth, -5, 2 * halfWidth, 10);
    context.strokeStyle = '#d2d6da45';
    context.lineWidth = 1;
    context.beginPath();
    for (let panel = -halfWidth + 24; panel < halfWidth; panel += 24) {
      context.moveTo(panel - 3, -5);
      context.lineTo(panel + 3, 5);
    }
    context.stroke();
    context.restore();
  }
  context.translate(-halfWidth + 23, 0);
  context.strokeStyle = '#d4dce6';
  context.lineWidth = 2;
  context.beginPath();
  context.arc(0, 0, 16, 0, 2 * Math.PI);
  context.stroke();
  context.lineWidth = 4;
  context.lineCap = 'round';
  context.beginPath();
  for (const angle of [-Math.PI / 4, (5 * Math.PI) / 12, (13 * Math.PI) / 12]) {
    context.moveTo(0, 0);
    context.lineTo(11 * Math.cos(angle), 11 * Math.sin(angle));
  }
  context.stroke();
  context.font = '11px system-ui';
  paintLabel(context, `Fan · inflow ${inflow.toPrecision(2)}`, 43, -21);
  context.restore();
}
