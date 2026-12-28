import { flumeMetres } from '../model/flume';
import type { ViewTransform } from '../model/view-transform';

type Box = Readonly<{ x: number; y: number; halfWidth: number; halfHeight: number; rotation: number }>;
/** One thing in the water, drawn on the shape that holds it back or, for the tap, pours it. */
export type WaterBody = Box &
  Readonly<{ id: string; kind: 'test-block' | 'float' | 'drinking-glass' | 'table' | 'tap'; on: boolean }>;
export type WaterSkin = Box &
  Readonly<{
    id: string;
    /** A tank has glass walls and a floor; without them it runs off through the floor and the picture's sides. */
    tank: boolean;
    bodies: readonly WaterBody[];
    /** What acts on the water but is not drawn: where it stands at the start. */
    unseen: readonly string[];
  }>;

/** The wall behind the water, as field-art-water.wgsl paints it inside the grid. */
const wall = ['#bccfd9', '#e4eaea'] as const;

export function paintWater(
  context: CanvasRenderingContext2D,
  water: WaterSkin,
  view: ViewTransform,
  selected: ReadonlySet<string>,
): void {
  const { cssWidth, cssHeight } = view.raster;
  const { halfWidth, halfHeight } = water;
  const unit = 2 * halfHeight;
  const inBox = ({ x, y, rotation }: Box, paint: () => void) => {
    context.save();
    context.translate(x, y);
    context.rotate(rotation);
    paint();
    context.restore();
  };
  const blend = (gradient: CanvasGradient, colors: readonly string[]) => {
    colors.forEach((color, i) => gradient.addColorStop(i / (colors.length - 1), color));
    return gradient;
  };
  const rect = (
    fill: string | CanvasGradient,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number | number[] = 0,
  ) => {
    context.fillStyle = fill;
    context.beginPath();
    context.roundRect(x, y, w, h, r);
    context.fill();
  };

  // The room goes on around the grid, over the rim where the field fades out.
  context.save();
  context.beginPath();
  context.rect(0, 0, cssWidth, cssHeight);
  inBox(water, () => context.rect(2 - halfWidth, 2 - halfHeight, 2 * halfWidth - 4, unit - 4));
  context.clip('evenodd');
  inBox(water, () => {
    const reach = 2 * (cssWidth + cssHeight);
    rect(
      blend(context.createLinearGradient(0, -halfHeight, 0, halfHeight), wall),
      -reach,
      -reach,
      2 * reach,
      2 * reach,
    );
    if (!water.tank) {
      rect('#a98360', -reach, halfHeight, 2 * reach, reach);
      rect('#c49d76', -reach, halfHeight, 2 * reach, 0.03 * unit);
      // The water ends at the floor, so it runs off through a grating there.
      const bars = 60,
        bar = (2 * halfWidth) / bars;
      rect('#2f3b40', -halfWidth, halfHeight, 2 * halfWidth, 0.03 * unit);
      for (let k = 0; k < bars; k++) {
        rect('#9fb0b5', -halfWidth + k * bar, halfHeight, 0.45 * bar, 0.03 * unit);
      }
      rect('#c3d0d3', -halfWidth, halfHeight, 2 * halfWidth, 0.006 * unit);
    } else {
      const glass = 0.014 * unit;
      const top = -halfHeight - 0.03 * unit;
      // The laboratory's floor, and the steel frame that the flume stands on.
      const beam = 0.045 * unit;
      const floor = halfHeight + glass + 0.085 * unit;
      const steel = ['#7d8b93', '#b9c5ca', '#5f6d75', '#4a565d'];
      rect(
        blend(context.createLinearGradient(0, floor, 0, floor + 0.14 * unit), ['#8f999d', '#6d777c']),
        -reach,
        floor,
        2 * reach,
        reach,
      );
      rect('#5b656a', -reach, floor - 0.012 * unit, 2 * reach, 0.012 * unit);
      for (let k = 0; k < 5; k++) {
        const x = (-0.96 + 0.48 * k) * halfWidth;
        rect(
          'rgba(30,40,46,.35)',
          x - 0.03 * unit,
          floor + 0.008 * unit,
          0.075 * unit,
          0.01 * unit,
          0.005 * unit,
        );
        rect(
          blend(context.createLinearGradient(x, 0, x + 0.022 * unit, 0), steel),
          x,
          halfHeight + glass,
          0.022 * unit,
          0.085 * unit,
        );
        rect('#39444a', x - 0.014 * unit, floor + 0.002 * unit, 0.05 * unit, 0.01 * unit, 0.003 * unit);
      }
      rect(
        blend(context.createLinearGradient(0, halfHeight + glass, 0, halfHeight + glass + beam), steel),
        -halfWidth - 2 * glass,
        halfHeight + glass,
        2 * halfWidth + 4 * glass,
        beam,
        0.1 * beam,
      );
      for (const side of [-1, 1]) {
        const x = side < 0 ? -halfWidth - glass : halfWidth;
        rect(
          blend(context.createLinearGradient(x, 0, x + glass, 0), ['#eef8fa', '#9fc0c8', '#dcedf0']),
          x,
          top,
          glass,
          halfHeight - top + glass,
          0.3 * glass,
        );
      }
      rect(
        blend(context.createLinearGradient(0, halfHeight, 0, halfHeight + glass), ['#e6f3f5', '#8fb1ba']),
        -halfWidth - glass,
        halfHeight,
        2 * (halfWidth + glass),
        glass,
      );
    }
  });
  context.restore();
  if (water.tank) {
    inBox(water, paintScale);
  }

  for (const body of water.bodies) {
    const w = 2 * body.halfWidth;
    const h = 2 * body.halfHeight;
    const x = -body.halfWidth;
    const y = -body.halfHeight;
    inBox(body, () => {
      switch (body.kind) {
        case 'test-block':
          paintBlock(x, y, w, h);
          break;
        case 'float':
          paintFloat(body.halfHeight);
          break;
        case 'drinking-glass':
          rect(
            blend(context.createLinearGradient(x, 0, x + w, 0), [
              'rgba(248,253,254,.95)',
              'rgba(150,190,200,.9)',
              'rgba(232,246,248,.95)',
            ]),
            x,
            y,
            w,
            h,
            0,
          );
          break;
        case 'table':
          for (const leg of [x + 0.09 * w, x + 0.88 * w]) {
            rect('#8c6443', leg, y + 0.8 * h, 0.03 * w, water.y + halfHeight - body.y - y - 0.8 * h);
          }
          rect(
            blend(context.createLinearGradient(0, y, 0, y + h), ['#d2a87c', '#a87b53', '#8c6443']),
            x,
            y,
            w,
            h,
            0.2 * h,
          );
          rect('rgba(255,240,220,.45)', x + 0.1 * h, y, w - 0.2 * h, 0.08 * h);
          break;
        case 'tap':
          paintTap(x, y, w, h, body.on);
          break;
      }
      if (selected.has(body.id)) {
        context.strokeStyle = '#1a6fb0';
        context.lineWidth = 2;
        context.beginPath();
        context.roundRect(x - 3, y - 3, w + 6, h + 6, body.kind === 'float' ? body.halfHeight + 3 : 3);
        context.stroke();
      }
    });
  }

  /** On the front glass: a line for every half metre, and a rule in tenths up both ends, the right one with numbers. */
  function paintScale() {
    const metre = unit / flumeMetres;
    context.fillStyle = 'rgba(24,52,70,.2)';
    for (let k = 1; 0.5 * k < flumeMetres; k++) {
      context.fillRect(-halfWidth, halfHeight - 0.5 * k * metre, 2 * halfWidth, 1);
    }
    for (let k = 1; 0.5 * k * metre < halfWidth; k++) {
      for (const x of [-0.5 * k * metre, 0.5 * k * metre]) {
        context.fillRect(x, -halfHeight, 1, unit);
      }
    }
    context.fillRect(0, -halfHeight, 1, unit);
    context.font = `600 ${0.02 * unit}px system-ui`;
    context.textBaseline = 'middle';
    const wide = 0.044 * unit;
    rect('rgba(247,250,250,.62)', halfWidth - wide, -halfHeight, wide, unit);
    context.fillStyle = '#15232c';
    context.textAlign = 'center';
    for (let k = 1; k <= 10 * flumeMetres; k++) {
      const y = halfHeight - (k * metre) / 10,
        long = (k % 5 ? 0.18 : 0.3) * wide;
      for (const x of [-halfWidth, halfWidth - long]) {
        context.fillRect(x, y - 0.5, long, k % 5 ? 1 : 1.6);
      }
      if (k % 5 === 0) {
        context.fillText((k / 10).toFixed(1), halfWidth - 0.62 * wide, y);
      }
    }
  }

  /** The mark for a measured point: a circle in black and white quarters. */
  function paintMark(r: number) {
    context.beginPath();
    context.arc(0, 0, r, 0, 2 * Math.PI);
    context.fillStyle = '#f7f9f9';
    context.fill();
    context.fillStyle = '#14191c';
    for (const from of [0, Math.PI]) {
      context.beginPath();
      context.moveTo(0, 0);
      context.arc(0, 0, r, from, from + Math.PI / 2);
      context.fill();
    }
    context.strokeStyle = '#14191c';
    context.lineWidth = 0.12 * r;
    context.beginPath();
    context.arc(0, 0, r, 0, 2 * Math.PI);
    context.stroke();
  }

  /** A block of grey plastic, hatched as cut through. */
  function paintBlock(x: number, y: number, w: number, h: number) {
    const edge = 0.025 * Math.min(w, h);
    rect('#3d4950', x, y, w, h);
    rect(
      blend(context.createLinearGradient(x, y, x + 0.4 * w, y + h), ['#d3dadd', '#b4bec3', '#98a4aa']),
      x + edge,
      y + edge,
      w - 2 * edge,
      h - 2 * edge,
    );
    context.save();
    context.beginPath();
    context.rect(x + edge, y + edge, w - 2 * edge, h - 2 * edge);
    context.clip();
    context.strokeStyle = 'rgba(45,58,66,.35)';
    context.lineWidth = 1;
    const step = 0.11 * h;
    context.beginPath();
    for (let from = x - h; from < x + w; from += step) {
      context.moveTo(from, y + h);
      context.lineTo(from + h, y);
    }
    context.stroke();
    context.restore();
    paintMark(0.1 * Math.min(w, h));
  }

  /** A hollow float with a band at its middle. */
  function paintFloat(r: number) {
    context.save();
    context.beginPath();
    context.arc(0, 0, r, 0, 2 * Math.PI);
    context.clip();
    rect('#d9622b', -r, -r, 2 * r, 2 * r);
    rect('#eef1f0', -r, -0.2 * r, 2 * r, 0.4 * r);
    const light = context.createRadialGradient(-0.35 * r, -0.45 * r, 0.05 * r, -0.1 * r, -0.1 * r, 1.15 * r);
    light.addColorStop(0, 'rgba(255,255,255,.55)');
    light.addColorStop(0.35, 'rgba(255,255,255,0)');
    light.addColorStop(0.7, 'rgba(20,28,40,.1)');
    light.addColorStop(1, 'rgba(20,28,40,.55)');
    context.fillStyle = light;
    context.fillRect(-r, -r, 2 * r, 2 * r);
    context.restore();
    paintMark(0.16 * r);
  }

  /** The pipe is the shape, which the water leaves at its lower end; the handle and the arm to the wall come on top. */
  function paintTap(x: number, y: number, w: number, h: number, on: boolean) {
    const metal = (from: number, to: number, down = false) =>
      blend(
        down ? context.createLinearGradient(0, from, 0, to) : context.createLinearGradient(from, 0, to, 0),
        ['#8b979d', '#f6fafb', '#c3ccd0', '#76828a'],
      );
    const side = 0.12 * w;
    const arm = 1.05 * w;
    rect(metal(y, y + arm, true), x + 0.2 * w, y, 2.6 * w, arm);
    rect('#7c888f', x + 2.7 * w, y - 0.3 * w, 0.22 * w, 1.65 * w, 0.08 * w);
    rect(metal(x - side, x + w + side), x - side, y, w + 2 * side, h, [0.4 * w, 0, 0, 0]);
    rect(
      metal(x - 2 * side, x + w + 2 * side),
      x - 2 * side,
      y + h - 0.6 * w,
      w + 4 * side,
      0.6 * w,
      0.06 * w,
    );
    // The handle lies along the arm when the tap runs and is turned up when it is shut.
    const turn = x + 1.55 * w;
    rect(metal(turn - 0.12 * w, turn + 0.12 * w), turn - 0.12 * w, y - 0.65 * w, 0.24 * w, 0.7 * w);
    context.save();
    context.translate(turn, y - 0.7 * w);
    context.rotate(on ? 0 : -0.9);
    rect(on ? '#2f7fb8' : '#8a969c', -0.75 * w, -0.14 * w, 1.5 * w, 0.28 * w, 0.14 * w);
    context.restore();
  }
}
