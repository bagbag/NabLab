import { schlierenLayout } from '../model/schlieren-scene';
import type { ViewTransform } from '../model/view-transform';
import { clipAround, pens, type SkinPlace } from './skin-pens';
import type { Grab } from './source-marker-plan';

/** Where a thing stands, and the object that a drag of it moves. */
type Spot = Readonly<{ x: number; y: number; id: string }>;
/** A dark laboratory with a big round mirror, in whose light things stand as shadows; the light is the field. */
export type SchlierenSkin = SkinPlace &
  Readonly<{
    /** What stands in front of the mirror, from the mirror's middle in world units. */
    things: Readonly<Partial<Record<keyof typeof schlierenLayout.things, Spot>>>;
    /** What stands in the returning light: 0 nothing, 1 the knife, 2 the colour filter. */
    filter: number;
    /** The knife's turn in degrees and the share of the light it cuts. */
    angle: number;
    cut: number;
  }>;

const { mirror, table, things: sizes } = schlierenLayout;
const shade = '#0b0e12';

/** How far each drawn thing reaches round its warm or cold place; all stand on the table. */
const bodies: Readonly<Record<keyof typeof sizes, Readonly<{ left: number; right: number; top: number }>>> = {
  candle: { left: -0.055, right: 0.055, top: -0.05 },
  hand: { left: -1.6 * sizes.hand.size, right: 0.9 * sizes.hand.size, top: -2.15 * sizes.hand.size },
  dryer: { left: -0.18, right: 0.02, top: -0.05 },
  glass: { left: -0.075, right: 0.075, top: -sizes.glass.size },
};
/** The thing drawn at `css`, or the one that `held` names: people reach for the candle, not for its flame. */
export function grabSchlieren(
  skin: SchlierenSkin,
  css: Readonly<{ x: number; y: number }>,
  held?: string,
): Grab | undefined {
  const { x: middleX, y: middleY, unit } = skin;
  for (const [name, { x, y, id }] of Object.entries(skin.things)) {
    const { left, right, top } = bodies[name as keyof typeof bodies];
    const at = { x: middleX + (x + (left + right) / 2) * unit, y: middleY + ((y + top + table) / 2) * unit };
    const halfWidth = ((right - left) / 2) * unit,
      halfHeight = ((table - y - top) / 2) * unit;
    if (
      held === undefined
        ? Math.abs(css.x - at.x) <= halfWidth && Math.abs(css.y - at.y) <= halfHeight
        : held === id
    ) {
      return { id, ring: { kind: 'box', ...at, halfWidth, halfHeight, rotation: 0, cornerRadius: 8 } };
    }
  }
  return undefined;
}

export function paintSchlieren(
  context: CanvasRenderingContext2D,
  skin: SchlierenSkin,
  view: ViewTransform,
): void {
  const { cssWidth, cssHeight } = view.raster;
  const reach = (2 * (cssWidth + cssHeight)) / skin.unit;
  const { linear, circle, box } = pens(context);

  /** Each thing as a shadow round its warm or cold place, on a foot that reaches `down` to the table. */
  const silhouettes = {
    candle(down: number) {
      const top = 0.028;
      context.strokeStyle = shade;
      context.lineWidth = 0.003;
      context.beginPath();
      context.moveTo(0, top);
      context.quadraticCurveTo(0.003, 0.018, 0, 0.012);
      context.stroke();
      context.fillStyle = linear(-0.03, 0, 0.03, 0, ['#2a2420', '#51463c', '#1c1815']);
      box(-0.03, top, 0.06, Math.max(0.02, down - top - 0.012), 0.006);
      context.fill();
      context.fillStyle = '#39424c';
      box(-0.055, down - 0.014, 0.11, 0.014, 0.004);
      context.fill();
      // The flame itself shines.
      const flame = context.createLinearGradient(0, -0.045, 0, 0.018);
      flame.addColorStop(0, 'rgba(255,214,120,.95)');
      flame.addColorStop(0.7, '#fff6d8');
      flame.addColorStop(1, 'rgba(120,160,255,.6)');
      context.fillStyle = flame;
      context.beginPath();
      context.moveTo(0, -0.05);
      context.bezierCurveTo(0.004, -0.025, 0.013, -0.012, 0.011, 0.003);
      context.bezierCurveTo(0.009, 0.018, -0.009, 0.018, -0.011, 0.003);
      context.bezierCurveTo(-0.013, -0.012, -0.004, -0.025, 0, -0.05);
      context.fill();
    },
    hand(down: number) {
      context.strokeStyle = shade;
      context.fillStyle = shade;
      context.lineCap = 'round';
      context.lineJoin = 'round';
      const { size } = sizes.hand;
      box(-0.8 * size, -0.7 * size, 1.6 * size, 1.75 * size, 0.55 * size);
      context.fill();
      // Four fingers, a thumb, and the arm.
      for (const [x, tilt, length] of [
        [-0.6, -0.16, 1.15],
        [-0.2, -0.04, 1.4],
        [0.2, 0.05, 1.3],
        [0.58, 0.17, 0.95],
      ]) {
        context.lineWidth = 0.34 * size;
        context.beginPath();
        context.moveTo(x * size, -0.4 * size);
        context.lineTo((x + length * Math.sin(tilt)) * size, (-0.55 - length) * size);
        context.stroke();
      }
      context.lineWidth = 0.38 * size;
      context.beginPath();
      context.moveTo(-0.55 * size, 0.55 * size);
      context.quadraticCurveTo(-1.2 * size, 0.3 * size, -1.4 * size, -0.35 * size);
      context.stroke();
      context.beginPath();
      context.moveTo(-0.45 * size, 0.8 * size);
      context.lineTo(0.45 * size, 0.8 * size);
      context.lineTo(0.62 * size, down);
      context.lineTo(-0.62 * size, down);
      context.fill();
    },
    dryer(down: number) {
      context.save();
      context.rotate((-25 * Math.PI) / 180);
      context.fillStyle = shade;
      context.beginPath();
      context.moveTo(0.004, -0.032);
      context.lineTo(-0.09, -0.045);
      context.lineTo(-0.09, 0.045);
      context.lineTo(0.004, 0.032);
      context.fill();
      circle(-0.115, 0, 0.056);
      context.fill();
      context.restore();
      context.strokeStyle = shade;
      context.lineCap = 'round';
      context.lineWidth = 0.034;
      context.beginPath();
      context.moveTo(-0.1, 0.06);
      context.lineTo(-0.085, 0.15);
      context.stroke();
      context.lineWidth = 0.01;
      context.beginPath();
      context.moveTo(-0.085, 0.15);
      context.lineTo(-0.085, down);
      context.stroke();
      box(-0.145, down - 0.012, 0.12, 0.012, 0.004);
      context.fillStyle = '#39424c';
      context.fill();
    },
    glass(down: number) {
      const { size } = sizes.glass;
      const half = 0.6 * size;
      context.fillStyle = 'rgba(26,36,46,.82)';
      context.beginPath();
      context.moveTo(-half, -size);
      context.lineTo(half, -size);
      context.lineTo(0.86 * half, size);
      context.lineTo(-0.86 * half, size);
      context.closePath();
      context.fill();
      context.lineWidth = 0.005;
      context.strokeStyle = shade;
      context.stroke();
      context.fillStyle = 'rgba(190,225,245,.5)';
      for (const [x, y, turn] of [
        [-0.35, -0.6, 0.3],
        [0.3, -0.45, -0.4],
        [-0.1, -0.15, 0.8],
      ]) {
        context.save();
        context.translate(x * half, y * size);
        context.rotate(turn);
        box(-0.016, -0.016, 0.032, 0.032, 0.005);
        context.fill();
        context.restore();
      }
      context.fillStyle = '#39424c';
      box(-0.075, size, 0.15, 0.012, 0.004);
      context.fill();
      context.fillRect(-0.008, size, 0.016, Math.max(0, down - size));
    },
  };

  context.save();
  context.translate(skin.x, skin.y);
  context.rotate(skin.rotation);
  // World units from the middle of the mirror.
  context.scale(skin.unit, skin.unit);

  context.save();
  clipAround(context, reach, () => {
    context.moveTo(mirror, 0);
    context.arc(0, 0, mirror, 0, 2 * Math.PI);
  });
  const room = context.createRadialGradient(0, 0, mirror, 0, 0, 1.3);
  room.addColorStop(0, '#2b333d');
  room.addColorStop(1, '#0d1116');
  context.fillStyle = room;
  context.fillRect(-reach, -reach, 2 * reach, 2 * reach);
  // The mirror's cell and its foot.
  context.fillStyle = linear(-0.06, 0, 0.06, 0, ['#1a2027', '#3f4954', '#1a2027']);
  box(-0.06, mirror, 0.12, table - mirror, 0);
  context.fill();
  context.shadowColor = 'rgba(0,0,0,.6)';
  context.shadowBlur = 0.03 * skin.unit;
  context.fillStyle = linear(-mirror, -mirror, mirror, mirror, ['#7b8793', '#39424c', '#1d242b']);
  circle(0, 0, mirror + 0.028);
  context.fill();
  context.shadowColor = 'transparent';
  context.lineWidth = 0.004;
  context.strokeStyle = '#0a0d10';
  circle(0, 0, mirror + 0.002);
  context.stroke();
  paintSpot();
  context.restore();

  // The table's edge in front of everything.
  context.fillStyle = linear(0, table, 0, table + 0.12, ['#59402c', '#2a1d13']);
  context.fillRect(-reach, table, 2 * reach, reach);
  context.fillStyle = '#8a6748';
  context.fillRect(-reach, table, 2 * reach, 0.005);
  for (const [name, spot] of Object.entries(skin.things)) {
    context.save();
    context.translate(spot.x, spot.y);
    silhouettes[name as keyof typeof silhouettes](table - spot.y);
    context.restore();
  }
  context.restore();

  /** The lamp's returning spot of light seen from close by, with the knife or the filter in it. */
  function paintSpot() {
    const [x, y, r] = [0.61, 0.3, 0.075];
    context.save();
    context.translate(x, y);
    context.fillStyle = '#05070a';
    circle(0, 0, r + 0.008);
    context.fill();
    context.beginPath();
    context.arc(0, 0, r, 0, 2 * Math.PI);
    context.clip();
    const spot = 0.6 * r;
    context.fillStyle = '#fff3cf';
    circle(0, 0, spot);
    context.fill();
    context.rotate((-skin.angle * Math.PI) / 180);
    if (skin.filter === 1) {
      const edge = spot - 2 * spot * skin.cut;
      context.fillStyle = linear(edge, 0, edge + r, 0, ['#e6edf3', '#8b97a3', '#5a6570']);
      context.fillRect(edge, -2 * r, 3 * r, 4 * r);
    } else if (skin.filter === 2) {
      const wheel = context.createConicGradient(0, 0, 0);
      for (let k = 0; k <= 12; k++) {
        wheel.addColorStop(k / 12, `hsla(${30 * k},85%,60%,.85)`);
      }
      context.fillStyle = wheel;
      circle(0, 0, r);
      context.fill();
      context.fillStyle = '#fff3cf';
      circle(0, 0, 0.25 * r);
      context.fill();
    }
    context.restore();
    context.lineWidth = 0.005;
    context.strokeStyle = '#6d7986';
    circle(x, y, r + 0.004);
    context.stroke();
  }
}
