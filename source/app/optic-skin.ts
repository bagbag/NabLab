import { shapeDistance, shapeOutline, type ShapeKind } from '../fields/shape-field';

/** An object a Light grid binds as its glass, mirror or lamp, as it is drawn: the shape's frame in CSS pixels. */
export type OpticSkin = Readonly<{
  optic: 'glass' | 'mirror' | 'lamp';
  shape: ShapeKind;
  aspect: number;
  size: number;
  rotation: number;
}>;

export function hitsOptic({ shape, aspect, size, rotation }: OpticSkin, x: number, y: number): boolean {
  const c = Math.cos(rotation),
    s = Math.sin(rotation);
  return size * shapeDistance(shape, aspect, (c * x + s * y) / size, (c * y - s * x) / size) >= -4;
}

function tracePath(context: CanvasRenderingContext2D, { shape, aspect, size }: OpticSkin): void {
  context.beginPath();
  for (const edge of shapeOutline(shape, aspect)) {
    if (edge.kind === 'line') {
      context.lineTo(edge.ax * size, edge.ay * size);
      context.lineTo(edge.bx * size, edge.by * size);
    } else {
      context.arc(edge.x * size, edge.y * size, edge.r * size, edge.mid - edge.half, edge.mid + edge.half);
    }
  }
  context.closePath();
}

export function paintOptic(
  context: CanvasRenderingContext2D,
  { x, y, selected }: Readonly<{ x: number; y: number; selected: boolean }>,
  skin: OpticSkin,
): void {
  const { optic, size, aspect } = skin;
  const down = (stops: readonly (readonly [number, string])[]) => {
    const gradient = context.createLinearGradient(0, -size, 0, size);
    stops.forEach(([at, color]) => gradient.addColorStop(at, color));
    return gradient;
  };
  context.save();
  context.translate(x, y);
  context.rotate(skin.rotation);
  tracePath(context, skin);
  context.lineJoin = 'round';
  switch (optic) {
    case 'glass':
      // The beams pass inside, so glass is mostly its bright rim.
      context.fillStyle = down([
        [0, 'rgba(170,205,255,.13)'],
        [0.5, 'rgba(150,190,255,.045)'],
        [1, 'rgba(170,205,255,.1)'],
      ]);
      context.fill();
      context.save();
      context.clip();
      context.strokeStyle = 'rgba(190,220,255,.16)';
      context.lineWidth = 9;
      context.stroke();
      context.restore();
      context.strokeStyle = 'rgba(205,228,255,.75)';
      context.lineWidth = 1.25;
      context.stroke();
      break;
    case 'mirror':
      context.fillStyle = down([
        [0, '#8fa3b8'],
        [0.45, '#f4f9ff'],
        [0.6, '#c3d1e0'],
        [1, '#7f93a8'],
      ]);
      context.fill();
      break;
    case 'lamp': {
      context.fillStyle = down([
        [0, '#565d6b'],
        [0.2, '#3a404c'],
        [0.75, '#23272f'],
        [1, '#15181d'],
      ]);
      context.fill();
      context.strokeStyle = 'rgba(160,175,200,.35)';
      context.lineWidth = 1;
      context.stroke();
      // The bright slot the beam leaves by, dimmer towards its ends as the beam is.
      const face = aspect * size,
        deep = Math.min(4, 0.3 * face),
        slot = context.createLinearGradient(0, -size, 0, size);
      slot.addColorStop(0.08, 'rgba(255,255,255,.1)');
      slot.addColorStop(0.5, '#fff');
      slot.addColorStop(0.92, 'rgba(255,255,255,.1)');
      context.fillStyle = slot;
      context.fillRect(face - deep, -0.84 * size, deep, 1.68 * size);
      break;
    }
  }
  if (selected) {
    tracePath(context, skin);
    context.strokeStyle = '#fff';
    context.lineWidth = 2;
    context.stroke();
  }
  context.restore();
}
