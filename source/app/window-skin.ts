import type { ViewTransform } from '../model/view-transform';
import { windowCell, windowLayout } from '../model/window-scene';
import { clipAround, pens, pill, type SkinPlace } from './skin-pens';

/** A wall with two windows, cut open: the room on the left, winter on the right. The glass and the air at it are the field. */
export type WindowSkin = SkinPlace &
  Readonly<{
    /** Air temperatures in °C. */
    room: number;
    outside: number;
    /** Whether there is air between the two panes. */
    gap: boolean;
    /** The glass that faces the room, °C: one pane and two. */
    glass?: readonly number[];
  }>;

const { windows, height, dew } = windowLayout;
const cell = windowCell;
/** The frame covers the outermost cell, which the picture blends with the wall. */
const sill = 1.1 * cell;
/** The wall: from the glass of the room's side to where the wider window ends. */
const wall = { left: -13 * cell, right: 13 * cell };
/** A fixed scatter, 0 to 1. */
const scatter = (k: number, salt: number) => {
  const wave = Math.sin(k * 127.1 + salt * 311.7) * 43758.5453;
  return wave - Math.floor(wave);
};

/** Drops on a pane's face at `x`, from `high` down to `low`, for how wet it is, 0 to 1; `size` 1 suits a view 1 across. */
export function paintDrops(
  context: CanvasRenderingContext2D,
  x: number,
  high: number,
  low: number,
  wet: number,
  size = 1,
) {
  const drops = Math.round(6 + 16 * wet);
  for (let k = 0; k < drops; k++) {
    const y = high + 0.01 * size + (low - high - 0.02 * size) * scatter(k, 5);
    const r = size * (0.004 + 0.006 * wet * scatter(k, 6));
    context.fillStyle = 'rgba(190,228,255,.95)';
    context.beginPath();
    context.ellipse(x - 0.5 * r, y, r, 1.35 * r, 0, 0, 2 * Math.PI);
    context.fill();
    context.fillStyle = '#ffffff';
    context.beginPath();
    context.arc(x - 0.8 * r, y - 0.5 * r, 0.28 * r, 0, 2 * Math.PI);
    context.fill();
  }
}

export function paintWindow(context: CanvasRenderingContext2D, skin: WindowSkin, view: ViewTransform): void {
  const { cssWidth, cssHeight } = view.raster;
  const { unit } = skin;
  const reach = (2 * (cssWidth + cssHeight)) / unit;
  const { linear, circle, box } = pens(context);
  const top = -height / 2 - 0.02;
  const floor = height / 2 + 0.005;
  const rect = (color: string | CanvasGradient, x: number, y: number, w: number, h: number) => {
    context.fillStyle = color;
    context.fillRect(x, y, w, h);
  };

  context.save();
  context.translate(skin.x, skin.y);
  context.rotate(skin.rotation);
  // World units from the middle of the windows.
  context.scale(unit, unit);

  context.save();
  clipAround(context, reach, () => {
    for (const { box: at } of windows) {
      context.rect(at[0], at[1] + sill, at[2] - at[0], at[3] - at[1] - 2 * sill);
    }
  });
  paintRoom();
  paintWinter();
  paintWall();
  context.restore();

  windows.forEach((window, k) => {
    const [left, right] = [window.box[0], window.box[2]];
    const [high, low] = [window.box[1] + sill, window.box[3] - sill];
    for (const { layer, box: at } of window.layers) {
      if (layer === 'glass' || (layer === 'gap' && !skin.gap)) {
        rect(
          linear(at[0], 0, at[2], 0, ['#ffffff66', '#ffffff14', '#ffffff40']),
          at[0],
          high,
          at[2] - at[0],
          low - high,
        );
      }
      if (layer === 'glass') {
        context.strokeStyle = 'rgba(255,255,255,.75)';
        context.lineWidth = 0.0022;
        context.strokeRect(at[0], high, at[2] - at[0], low - high);
      }
    }
    // Where the still air at the glass ends.
    context.setLineDash([0.008, 0.008]);
    context.strokeStyle = 'rgba(255,255,255,.55)';
    context.lineWidth = 0.002;
    for (const x of [left, right]) {
      context.beginPath();
      context.moveTo(x, high);
      context.lineTo(x, low);
      context.stroke();
    }
    context.setLineDash([]);
    const reading = skin.glass?.[k];
    if (reading !== undefined) {
      paintWater(window.layers[1].box[0], high, low, reading);
      const state = reading < 0 ? ', ice' : reading < dew ? ', wet' : '';
      pill(context, unit, left - 0.025, (high + low) / 2, `${window.name}: glass ${reading} °C${state}`, {
        align: 'right',
      });
    }
  });
  pill(context, unit, -0.4, top + 0.06, `Room ${skin.room} °C`);
  pill(context, unit, 0.5, top + 0.06, `Outside ${skin.outside} °C`);
  context.restore();

  function paintRoom() {
    rect(linear(0, top, 0, floor, ['#e9d9bf', '#dfc8a5']), -reach, -reach, reach, 2 * reach);
    for (let x = -1.6; x < wall.left; x += 0.075) {
      rect('rgba(150,110,60,.09)', x, -reach, 0.03, 2 * reach);
    }
    rect('#f4ead8', -reach, floor - 0.05, reach, 0.05);
    rect(linear(0, floor, 0, floor + 0.25, ['#9a6b43', '#6f4a2c']), -reach, floor, reach, reach);
    // A lamp and an armchair keep the room company.
    const glow = context.createRadialGradient(-0.78, -0.06, 0.01, -0.78, -0.06, 0.34);
    glow.addColorStop(0, 'rgba(255,214,120,.75)');
    glow.addColorStop(1, 'rgba(255,214,120,0)');
    rect(glow, -1.2, -0.45, 0.8, 0.8);
    rect('#5b4430', -0.785, 0, 0.01, floor);
    box(-0.84, floor - 0.012, 0.12, 0.012, 0.006);
    context.fill();
    context.fillStyle = '#fff0c4';
    context.beginPath();
    context.moveTo(-0.82, -0.12);
    context.lineTo(-0.74, -0.12);
    context.lineTo(-0.7, 0);
    context.lineTo(-0.86, 0);
    context.fill();
    context.fillStyle = '#8d3f3a';
    box(-0.67, 0.1, 0.09, 0.27, 0.04);
    context.fill();
    context.fillStyle = '#a64e47';
    box(-0.64, 0.23, 0.24, 0.1, 0.03);
    context.fill();
    context.fillStyle = '#8d3f3a';
    box(-0.63, 0.29, 0.25, 0.09, 0.02);
    context.fill();
    for (const x of [-0.62, -0.42]) {
      rect('#4a3423', x, 0.38, 0.015, floor - 0.38);
    }
  }

  function paintWinter() {
    const frost = Math.max(0, Math.min(1, (5 - skin.outside) / 5));
    rect(linear(0, top, 0, floor, ['#23395d', '#5f7fa6', '#b9cbdb']), wall.right, -reach, reach, 2 * reach);
    context.fillStyle = '#f5f1dc';
    circle(0.62, -0.24, 0.035);
    context.fill();
    const ground = frost > 0.5 ? ['#ffffff', '#c9d8e6'] : ['#7c9468', '#54683f'];
    context.fillStyle = linear(0, 0.2, 0, 0.5, ground);
    context.beginPath();
    context.moveTo(wall.right, 0.3);
    context.bezierCurveTo(0.5, 0.2, 0.7, 0.36, 1, 0.25);
    context.bezierCurveTo(1.3, 0.16, 1.5, 0.3, reach, 0.26);
    context.lineTo(reach, reach);
    context.lineTo(wall.right, reach);
    context.fill();
    for (const [x, y, size] of [
      [0.42, 0.28, 0.3],
      [0.74, 0.31, 0.42],
    ]) {
      rect('#4b3626', x - 0.012, y - 0.03, 0.024, 0.06);
      for (let tier = 0; tier < 3; tier++) {
        const width = size * (0.3 - 0.07 * tier);
        const base = y - 0.03 - tier * size * 0.24;
        const tree = (color: string, share: number) => {
          context.fillStyle = color;
          context.beginPath();
          context.moveTo(x, base - size * 0.36);
          context.lineTo(x + width * share, base - size * 0.36 * (1 - share));
          context.lineTo(x - width * share, base - size * 0.36 * (1 - share));
          context.fill();
        };
        tree('#1f4a3a', 1);
        if (frost > 0.5) {
          tree('#eef5fb', 0.45);
        }
      }
    }
    if (frost > 0.5) {
      context.fillStyle = 'rgba(255,255,255,.9)';
      for (let k = 0; k < 110; k++) {
        circle(wall.right + 1.3 * scatter(k, 1), -0.6 + 1.05 * scatter(k, 2), 0.002 + 0.0035 * scatter(k, 3));
        context.fill();
      }
    }
  }

  function paintWall() {
    const width = wall.right - wall.left;
    context.save();
    context.shadowColor = 'rgba(0,0,0,.35)';
    context.shadowBlur = 0.02 * unit;
    rect('#a9654c', wall.left, -reach, width, 2 * reach);
    context.restore();
    // Plaster to the room, insulation, and bricks to the weather.
    context.strokeStyle = 'rgba(70,30,20,.4)';
    context.lineWidth = 0.003;
    for (let row = -30; row < 30; row++) {
      context.beginPath();
      context.moveTo(wall.left, row * 0.035);
      context.lineTo(wall.right, row * 0.035);
      const x = wall.left + (row & 1 ? 0.1 : 0.21);
      context.moveTo(x, row * 0.035);
      context.lineTo(x, (row + 1) * 0.035);
      context.stroke();
    }
    rect('#efe6d6', wall.left, -reach, 0.02, 2 * reach);
    // The wooden frame above and below each window.
    for (const { box: at, layers } of windows) {
      const glazed = layers.filter(({ layer }) => layer !== 'inside' && layer !== 'outside');
      const [left, right] = [glazed[0].box[0], glazed.at(-1)!.box[2]];
      for (const y of [at[1] - 0.03 + sill, at[3] - sill]) {
        rect(linear(0, y, 0, y + 0.03, ['#fdfaf3', '#cfc4b0']), left - 0.02, y, right - left + 0.04, 0.03);
      }
    }
  }

  /** Drops on glass colder than the dew point, ferns of ice on frozen glass. */
  function paintWater(x: number, high: number, low: number, reading: number) {
    if (reading >= dew) {
      return;
    }
    context.save();
    if (reading < 0) {
      const size = 0.012 + 0.02 * Math.min(1, -reading / 8);
      context.fillStyle = 'rgba(255,255,255,.85)';
      context.fillRect(x - 0.3 * size, high, 0.3 * size, low - high);
      context.strokeStyle = '#ffffff';
      context.lineCap = 'round';
      context.lineWidth = 0.0022;
      context.beginPath();
      for (let k = 0; k < 70; k++) {
        const y = high + (low - high) * ((k + scatter(k, 4)) / 70);
        const length = size * (0.5 + scatter(k, 5));
        const lean = 2.4 * (scatter(k, 6) - 0.5);
        context.moveTo(x, y);
        context.lineTo(
          x - length * Math.cos(lean),
          Math.max(high, Math.min(low, y + length * Math.sin(lean))),
        );
      }
      context.stroke();
    } else {
      paintDrops(context, x, high, low, 1 - reading / dew);
    }
    context.restore();
  }
}
