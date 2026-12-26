import type { ViewTransform } from '../model/view-transform';

type Box = Readonly<{ x: number; y: number; halfWidth: number; halfHeight: number; rotation: number }>;
/** One thing in the water, drawn on the shape that holds it back or, for the tap, pours it. */
export type WaterBody = Box &
  Readonly<{ id: string; kind: 'crate' | 'beach-ball' | 'drinking-glass' | 'table' | 'tap'; on: boolean }>;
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
    rect('#a98360', -reach, halfHeight, 2 * reach, reach);
    rect('#c49d76', -reach, halfHeight, 2 * reach, 0.03 * unit);
    if (!water.tank) {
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

  for (const body of water.bodies) {
    const w = 2 * body.halfWidth;
    const h = 2 * body.halfHeight;
    const x = -body.halfWidth;
    const y = -body.halfHeight;
    inBox(body, () => {
      switch (body.kind) {
        case 'crate':
          paintCrate(x, y, w, h);
          break;
        case 'beach-ball':
          paintBall(body.halfHeight);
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
        context.roundRect(x - 3, y - 3, w + 6, h + 6, body.kind === 'beach-ball' ? body.halfHeight + 3 : 3);
        context.stroke();
      }
    });
  }

  function paintCrate(x: number, y: number, w: number, h: number) {
    const board = 0.15 * Math.min(w, h);
    rect('#9a6a3e', x, y, w, h, 0.02 * h);
    for (let k = 0; k < 4; k++) {
      rect(
        k % 2 ? '#b9834f' : '#c08c58',
        x + board,
        y + board + (k * (h - 2 * board)) / 4,
        w - 2 * board,
        (h - 2 * board) / 4 - 0.012 * h,
      );
    }
    context.save();
    context.beginPath();
    context.rect(x + board, y + board, w - 2 * board, h - 2 * board);
    context.clip();
    context.strokeStyle = '#8d5f37';
    context.lineWidth = 1.15 * board;
    for (const [color, width] of [
      ['#8a5c34', 1.2],
      ['#d09c66', 1],
    ] as const) {
      context.strokeStyle = color;
      context.lineWidth = width * board;
      context.beginPath();
      context.moveTo(x, y + h);
      context.lineTo(x + w, y);
      context.stroke();
    }
    context.restore();
    for (const [bx, by, bw, bh] of [
      [x, y, w, board],
      [x, y + h - board, w, board],
      [x, y, board, h],
      [x + w - board, y, board, h],
    ] as const) {
      rect('#8a5c34', bx, by, bw, bh, 0.1 * board);
      rect(
        '#d3a06a',
        bx + 0.06 * board,
        by + 0.06 * board,
        bw - 0.12 * board,
        bh - 0.12 * board,
        0.1 * board,
      );
    }
    context.fillStyle = '#6d5036';
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        context.beginPath();
        context.arc(sx * (w / 2 - board / 2), sy * (h / 2 - board / 2), 0.12 * board, 0, 2 * Math.PI);
        context.fill();
      }
    }
  }

  function paintBall(r: number) {
    context.save();
    context.beginPath();
    context.arc(0, 0, r, 0, 2 * Math.PI);
    context.clip();
    rect('#f7f4ea', -r, -r, 2 * r, 2 * r);
    // Six gores meeting at a pole a little up and to the left.
    ['#e2574c', '#f7f4ea', '#f0b83f', '#f7f4ea', '#3f8fc4', '#f7f4ea'].forEach((color, k) => {
      context.fillStyle = color;
      context.beginPath();
      context.moveTo(-0.25 * r, -0.3 * r);
      context.arc(0, 0, 1.2 * r, (k * Math.PI) / 3 + 0.3, ((k + 1) * Math.PI) / 3 + 0.3);
      context.fill();
    });
    context.fillStyle = '#f7f4ea';
    context.beginPath();
    context.arc(-0.25 * r, -0.3 * r, 0.13 * r, 0, 2 * Math.PI);
    context.fill();
    const light = context.createRadialGradient(-0.35 * r, -0.45 * r, 0.05 * r, -0.1 * r, -0.1 * r, 1.15 * r);
    light.addColorStop(0, 'rgba(255,255,255,.65)');
    light.addColorStop(0.3, 'rgba(255,255,255,0)');
    light.addColorStop(0.7, 'rgba(30,40,70,.05)');
    light.addColorStop(1, 'rgba(30,40,70,.45)');
    context.fillStyle = light;
    context.fillRect(-r, -r, 2 * r, 2 * r);
    context.restore();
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
