import { chipCell, chipLayout } from '../model/chip-scene';
import type { ViewTransform } from '../model/view-transform';
import { clipAround, pens, pill, type SkinPlace } from './skin-pens';

/** A chip on its board under a heat sink and a fan; the metal and the chip are the field. */
export type ChipSkin = SkinPlace &
  Readonly<{
    /** In watts. */
    load: number;
    /** From off to full, 0 to 1. */
    fan: number;
    /** The chip's, °C. */
    temperature?: number;
  }>;

const { fins, base, chip, core, tooHot } = chipLayout;
const sinkTop = fins[0][1];
const fanBox = { left: base[0] - 0.01, right: base[2] + 0.01, top: sinkTop - 0.2, bottom: sinkTop - 0.05 };

/** Bare metal covers the outermost cell, which the picture blends with the air around it. */
const rim = 0.9 * chipCell;
/** The socket reaches up over the chip's lower edge, where the picture blends it with the hot layer below. */
const foot = chip[3] - 1.3 * chipCell;
/** Adds the heat sink and the chip under it to the path as one outline, drawn in by `inset`. */
function outline(context: CanvasRenderingContext2D, inset: number) {
  const points: [number, number][] = [
    [chip[0] + inset, foot - inset],
    [chip[0] + inset, base[3] - inset],
    [base[0] + inset, base[3] - inset],
  ];
  for (const [left, top, right] of fins) {
    points.push([left + inset, base[1] + inset], [left + inset, top + inset]);
    points.push([right - inset, top + inset], [right - inset, base[1] + inset]);
  }
  points.push([base[2] - inset, base[3] - inset], [chip[2] - inset, base[3] - inset]);
  points.push([chip[2] - inset, foot - inset]);
  points.forEach(([x, y], k) => (k ? context.lineTo(x, y) : context.moveTo(x, y)));
  context.closePath();
}

export function paintChip(context: CanvasRenderingContext2D, skin: ChipSkin, view: ViewTransform): void {
  const { cssWidth, cssHeight } = view.raster;
  const { unit, temperature = chipLayout.room } = skin;
  const reach = (2 * (cssWidth + cssHeight)) / unit;
  const { linear, circle, box } = pens(context);
  const alarm = temperature >= tooHot;
  const rect = (color: string | CanvasGradient, x: number, y: number, w: number, h: number) => {
    context.fillStyle = color;
    context.fillRect(x, y, w, h);
  };

  context.save();
  context.translate(skin.x, skin.y);
  context.rotate(skin.rotation);
  // World units from the middle of the heat sink's grid.
  context.scale(unit, unit);

  context.save();
  clipAround(context, reach, () => outline(context, rim));
  rect(linear(0, -0.6, 0, 0.5, ['#2b3440', '#171d25']), -reach, -reach, 2 * reach, 2 * reach);
  paintAir();
  paintBoard();
  context.fillStyle = '#c3ccd4';
  context.beginPath();
  outline(context, 0);
  context.fill();
  context.restore();
  // Where the chip meets the base.
  context.fillStyle = 'rgba(255,255,255,.6)';
  context.fillRect(chip[0] + rim, chip[1] - 0.001, chip[2] - chip[0] - 2 * rim, 0.002);
  paintFan();
  if (skin.temperature !== undefined) {
    const words = alarm ? `Chip ${temperature} °C, too hot` : `Chip ${temperature} °C`;
    pill(context, unit, 0, core[3] + 0.09, words, { alarm });
  }
  context.restore();

  /** The fan's air on its way down between the fins and out at the sides. */
  function paintAir() {
    if (skin.fan <= 0) {
      return;
    }
    context.lineCap = 'round';
    context.lineWidth = 0.005;
    const length = 0.05 + 0.2 * skin.fan;
    for (let k = 0; k + 1 < fins.length; k++) {
      const x = (fins[k][2] + fins[k + 1][0]) / 2;
      const from = sinkTop - 0.035;
      context.strokeStyle = linear(0, from, 0, from + length, [
        'rgba(150,205,255,0)',
        'rgba(150,205,255,.9)',
      ]);
      context.beginPath();
      context.moveTo(x, from);
      context.lineTo(x, from + length);
      context.moveTo(x - 0.01, from + length - 0.013);
      context.lineTo(x, from + length);
      context.lineTo(x + 0.01, from + length - 0.013);
      context.stroke();
    }
  }

  function paintBoard() {
    const top = core[3] - 0.004;
    if (alarm) {
      const glow = context.createRadialGradient(0, chip[3], 0.05, 0, chip[3], 0.42);
      glow.addColorStop(0, 'rgba(255,60,30,.75)');
      glow.addColorStop(1, 'rgba(255,60,30,0)');
      rect(glow, -0.5, chip[3] - 0.45, 1, 0.9);
    }
    context.fillStyle = linear(0, top, 0, top + 0.05, ['#2f7d55', '#175237']);
    box(-0.72, top, 1.44, 0.05, 0.006);
    context.fill();
    // The socket, the pins through the board, and parts beside it.
    context.fillStyle = '#10151b';
    box(chip[0] - 0.02, foot, chip[2] - chip[0] + 0.04, top - foot, 0.004);
    context.fill();
    context.fillStyle = '#d9b65c';
    for (let x = chip[0] + 0.012; x < chip[2]; x += 0.024) {
      context.fillRect(x - 0.003, top + 0.05, 0.006, 0.012);
    }
    for (const x of [-0.62, -0.55, 0.52, 0.6]) {
      context.fillStyle = linear(x, 0, x + 0.045, 0, ['#8f9aa5', '#e3e8ec', '#77828d']);
      box(x, top - 0.085, 0.045, 0.085, 0.008);
      context.fill();
    }
    for (const x of [-0.46, 0.44]) {
      context.fillStyle = '#0d1116';
      box(x, top - 0.022, 0.05, 0.022, 0.003);
      context.fill();
    }
  }

  function paintFan() {
    const { left, right, top, bottom } = fanBox;
    context.fillStyle = linear(0, top, 0, bottom, ['#3d4753', '#20272f']);
    box(left, top, right - left, bottom - top, 0.012);
    context.fill();
    context.fillStyle = '#0f1419';
    box(left + 0.03, top + 0.018, right - left - 0.06, bottom - top - 0.036, 0.008);
    context.fill();
    const middle = (top + bottom) / 2;
    // Side on, the blades cross the frame at a slant; at speed they blur into one another.
    const blades = 10;
    context.save();
    context.clip();
    context.fillStyle = `rgba(150,170,190,${0.85 - 0.45 * skin.fan})`;
    for (let k = 0; k < blades; k++) {
      const x = left + 0.05 + ((k + 0.5) * (right - left - 0.1)) / blades;
      const blur = 0.012 + 0.03 * skin.fan;
      context.beginPath();
      context.moveTo(x - 0.02 - blur, middle - 0.045);
      context.lineTo(x - 0.02 + blur, middle - 0.045);
      context.lineTo(x + 0.02 + blur, middle + 0.045);
      context.lineTo(x + 0.02 - blur, middle + 0.045);
      context.fill();
    }
    context.restore();
    context.fillStyle = linear(-0.07, 0, 0.07, 0, ['#2a323b', '#77848f', '#2a323b']);
    box(-0.07, middle - 0.05, 0.14, 0.1, 0.01);
    context.fill();
    circle(0, middle, 0.012);
    context.fillStyle = skin.fan > 0 ? '#7fd1ff' : '#4a545e';
    context.fill();
  }
}
