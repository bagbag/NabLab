import { panLayout } from '../model/pan-scene';
import type { ViewTransform } from '../model/view-transform';
import type { PanReading } from '../runtime/pan-gauge';

/** The stove, its pans and the food in them; the metal inside the rims is the field. */
export type StoveSkin = Readonly<{
  id: string;
  x: number;
  y: number;
  /** CSS px per world unit. */
  unit: number;
  rotation: number;
  /** Each burner's middle from the stove's, in world units. */
  burners: readonly Readonly<{ x: number; y: number; on: boolean }>[];
  /** How far the flames are turned up, 0 to 1. */
  flame: number;
  pans?: readonly PanReading[];
}>;

const ramp = (from: number, to: number, value: number) =>
  Math.max(0, Math.min(1, (value - from) / (to - from)));
const { burner, egg, butter } = panLayout;
/** The rim covers the metal's outermost nodes, whose edge is stepped. */
const radius = panLayout.radius - 0.008;
const rim = 0.029;
const metals = {
  steel: { name: 'Steel', edge: ['#f3f5f6', '#9aa3aa', '#5e676e'], handle: ['#3a4046', '#15181b'] },
  copper: { name: 'Copper', edge: ['#ffd9bd', '#cf7f4d', '#7c3f1e'], handle: ['#8a5a3a', '#3b2113'] },
} as const;

/** The white of an egg round the origin: a circle with a few lazy bulges. */
function eggWhite(context: CanvasRenderingContext2D, size: number, turn: number) {
  context.beginPath();
  for (let k = 0; k <= 72; k++) {
    const angle = (k * Math.PI) / 36;
    const r = size * (0.9 + 0.045 * Math.sin(3 * angle + turn) + 0.035 * Math.sin(5 * angle + 2 * turn));
    context.lineTo(r * Math.cos(angle), r * Math.sin(angle));
  }
  context.closePath();
}

function pens(context: CanvasRenderingContext2D) {
  const linear = (x0: number, y0: number, x1: number, y1: number, colors: readonly string[]) => {
    const gradient = context.createLinearGradient(x0, y0, x1, y1);
    colors.forEach((color, k) => gradient.addColorStop(k / (colors.length - 1), color));
    return gradient;
  };
  const circle = (x: number, y: number, r: number) => {
    context.beginPath();
    context.arc(x, y, r, 0, 2 * Math.PI);
  };
  const box = (x: number, y: number, w: number, h: number, r: number) => {
    context.beginPath();
    context.roundRect(x, y, w, h, r);
  };
  return { linear, circle, box };
}

function paintWorktop(context: CanvasRenderingContext2D, unit: number, reach: number) {
  const { linear, box } = pens(context);
  context.fillStyle = linear(0, -0.7, 0, 0.8, ['#cfc6b8', '#b9ad9b']);
  context.fillRect(-reach, -reach, 2 * reach, 2 * reach);
  // A steel hob let into the stone.
  context.save();
  context.shadowColor = 'rgba(40,30,20,.45)';
  context.shadowBlur = 0.03 * unit;
  context.fillStyle = linear(-0.8, -0.4, 0.8, 0.4, ['#4a5157', '#2c3136', '#3b4147', '#23272b']);
  box(-0.76, -0.4, 1.52, 0.8, 0.045);
  context.fill();
  context.restore();
  context.lineWidth = 0.004;
  context.strokeStyle = 'rgba(255,255,255,.28)';
  box(-0.756, -0.396, 1.512, 0.792, 0.042);
  context.stroke();
  // The iron supports the pans stand on.
  context.lineCap = 'round';
  for (const { x, y } of panLayout.pans) {
    for (let k = 0; k < 4; k++) {
      const angle = Math.PI / 4 + (k * Math.PI) / 2;
      const [c, s] = [Math.cos(angle), Math.sin(angle)];
      context.strokeStyle = '#0d0f11';
      context.lineWidth = 0.026;
      context.beginPath();
      context.moveTo(x + 0.06 * c, y + 0.06 * s);
      context.lineTo(x + 0.375 * c, y + 0.375 * s);
      context.stroke();
      context.strokeStyle = 'rgba(255,255,255,.14)';
      context.lineWidth = 0.005;
      context.stroke();
    }
  }
}

function paintPan(
  context: CanvasRenderingContext2D,
  unit: number,
  { metal, x, y }: (typeof panLayout.pans)[number],
) {
  const { linear, circle, box } = pens(context);
  const { edge, handle } = metals[metal];
  context.save();
  context.translate(x, y);
  context.shadowColor = 'rgba(0,0,0,.5)';
  context.shadowBlur = 0.035 * unit;
  context.shadowOffsetY = 0.012 * unit;
  context.save();
  // The handle points at whoever cooks, a little outwards.
  context.rotate(x < 0 ? 0.16 : -0.16);
  context.fillStyle = linear(-0.03, 0, 0.03, 0, [handle[1], handle[0], handle[1]]);
  context.beginPath();
  context.moveTo(-0.026, radius);
  context.lineTo(0.026, radius);
  context.lineTo(0.034, radius + 0.25);
  context.arc(0, radius + 0.25, 0.034, 0, Math.PI);
  context.closePath();
  context.fill();
  context.shadowColor = 'transparent';
  context.fillStyle = linear(-0.03, 0, 0.03, 0, [edge[2], edge[0], edge[1]]);
  box(-0.036, radius + 0.004, 0.072, 0.05, 0.012);
  context.fill();
  context.fillStyle = '#1c1e20';
  circle(0, radius + 0.247, 0.013);
  context.fill();
  context.restore();
  context.lineWidth = rim;
  context.strokeStyle = linear(-radius, -radius, radius, radius, [
    edge[0],
    edge[1],
    edge[2],
    edge[1],
    edge[0],
  ]);
  circle(0, 0, radius + rim / 2 - 0.002);
  context.stroke();
  context.restore();
}

export function paintStove(context: CanvasRenderingContext2D, stove: StoveSkin, view: ViewTransform): void {
  const { cssWidth, cssHeight } = view.raster;
  const { unit } = stove;
  const reach = (2 * (cssWidth + cssHeight)) / unit;
  const { linear, circle, box } = pens(context);

  context.save();
  context.translate(stove.x, stove.y);
  context.rotate(stove.rotation);
  // World units from the stove's middle.
  context.scale(unit, unit);

  // Everything but the metal inside the rims.
  context.save();
  context.beginPath();
  context.rect(-reach, -reach, 2 * reach, 2 * reach);
  for (const { x, y } of panLayout.pans) {
    context.moveTo(x + radius - 1 / unit, y);
    context.arc(x, y, radius - 1 / unit, 0, 2 * Math.PI);
  }
  context.clip('evenodd');
  paintWorktop(context, unit, reach);
  stove.burners.forEach(paintBurner);
  panLayout.pans.forEach((pan) => paintPan(context, unit, pan));
  context.restore();

  stove.burners.forEach((ring, k) => {
    context.save();
    circle(panLayout.pans[k].x, panLayout.pans[k].y, radius - 1 / unit);
    context.clip();
    // Seen through the metal, so there is something to take hold of.
    context.globalAlpha = ring.on ? 0.5 : 0.35;
    context.setLineDash([0.012, 0.012]);
    context.lineWidth = 0.004;
    context.strokeStyle = '#ffffff';
    circle(ring.x, ring.y, burner.outer);
    context.stroke();
    context.restore();
  });
  panLayout.pans.forEach(({ x, y }, k) => {
    context.save();
    context.translate(x, y);
    // The wall of the pan stands over its edge.
    const wall = context.createRadialGradient(0, 0, 0.86 * radius, 0, 0, radius);
    wall.addColorStop(0, 'rgba(0,0,0,0)');
    wall.addColorStop(1, 'rgba(0,0,0,.42)');
    context.fillStyle = wall;
    circle(0, 0, radius);
    context.fill();
    const reading = stove.pans?.[k];
    butter.forEach(([bx, by], pat) => paintButter(bx, by, reading?.butter[pat] ?? panLayout.room, pat));
    paintEgg(reading?.egg, k);
    if (reading) {
      paintReading(metals[panLayout.pans[k].metal].name, reading);
    }
    context.restore();
  });
  context.restore();

  function paintBurner({ x, y, on }: StoveSkin['burners'][number]) {
    context.save();
    context.translate(x, y);
    context.fillStyle = linear(-0.1, -0.1, 0.1, 0.1, ['#5b6269', '#1b1e21']);
    circle(0, 0, burner.outer - 0.012);
    context.fill();
    context.fillStyle = '#121416';
    circle(0, 0, burner.inner - 0.014);
    context.fill();
    if (on) {
      const length = 0.02 + 0.03 * stove.flame;
      for (let k = 0; k < 28; k++) {
        context.save();
        context.rotate((k * Math.PI) / 14);
        context.translate(burner.outer - 0.016, 0);
        context.fillStyle = linear(0, 0, length, 0, ['#e8f6ff', '#4aa3ff', 'rgba(40,90,255,0)']);
        context.beginPath();
        context.ellipse(length / 2, 0, length / 2, 0.0075, 0, 0, 2 * Math.PI);
        context.fill();
        context.restore();
      }
    }
    context.restore();
  }

  function paintButter(x: number, y: number, hottest: number, pat: number) {
    const melted = ramp(32, 70, hottest);
    const brown = ramp(150, 205, hottest);
    const side = 0.044 * (1 - melted) ** 0.6;
    context.save();
    context.translate(x, y);
    context.rotate(0.5 + 1.9 * pat);
    if (melted > 0) {
      context.fillStyle = `rgba(${255 - 90 * brown},${214 - 110 * brown},${92 - 50 * brown},${0.62 + 0.2 * brown})`;
      eggWhite(context, 0.02 + 0.022 * melted, pat);
      context.fill();
      context.strokeStyle = 'rgba(255,250,220,.55)';
      context.lineWidth = 0.0025;
      context.beginPath();
      context.arc(0, 0, 0.012 + 0.014 * melted, 3.6, 4.7);
      context.stroke();
    }
    if (side > 0.004) {
      context.shadowColor = 'rgba(0,0,0,.45)';
      context.shadowBlur = 0.008 * unit;
      context.shadowOffsetY = 0.004 * unit;
      context.fillStyle = '#e9bf45';
      box(-side / 2, -side / 2, side, side, 0.18 * side);
      context.fill();
      context.shadowColor = 'transparent';
      context.fillStyle = '#ffe58a';
      box(-side / 2, -side / 2, 0.9 * side, 0.86 * side, 0.18 * side);
      context.fill();
    }
    context.restore();
  }

  function paintEgg(peaks: readonly number[] | undefined, turn: number) {
    const size = egg.reach;
    context.save();
    context.save();
    context.shadowColor = 'rgba(0,0,0,.55)';
    context.shadowBlur = 0.012 * unit;
    // Raw white is clear and only shines.
    context.fillStyle = 'rgba(255,244,214,.3)';
    eggWhite(context, size, turn);
    context.fill();
    context.restore();
    if (peaks) {
      const patch = document.createElement('canvas');
      patch.width = patch.height = egg.cells;
      const paint = patch.getContext('2d')!;
      const image = paint.createImageData(egg.cells, egg.cells);
      peaks.forEach((hottest, k) => {
        const across = (cell: number) => (2 * cell) / (egg.cells - 1) - 1;
        const out = Math.hypot(across(k % egg.cells), across(Math.floor(k / egg.cells)));
        // The thin rim browns first and the thick middle stays white.
        const set = ramp(58, 82, hottest),
          brown = ramp(140, 200, hottest) * ramp(0.6, 1, out);
        image.data.set([255 - 45 * brown, 253 - 120 * brown, 248 - 190 * brown, 255 * set], 4 * k);
      });
      paint.putImageData(image, 0, 0);
      context.save();
      eggWhite(context, size, turn);
      context.clip();
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = 'high';
      // The readings lie on the patch's pixel centres.
      const side = (2 * size * egg.cells) / (egg.cells - 1);
      context.drawImage(patch, -side / 2, -side / 2, side, side);
      context.restore();
    }
    context.strokeStyle = 'rgba(255,255,255,.5)';
    context.lineWidth = 0.003;
    eggWhite(context, size, turn);
    context.stroke();
    const middle = peaks?.[(egg.cells >> 1) * (egg.cells + 1)] ?? panLayout.room;
    const done = ramp(64, 90, middle);
    const yolk = context.createRadialGradient(-0.01, -0.012, 0.003, 0, 0, 0.036);
    yolk.addColorStop(0, done > 0.5 ? '#ffc933' : '#ffd23c');
    yolk.addColorStop(1, done > 0.5 ? '#f39a12' : '#f08a13');
    context.fillStyle = yolk;
    circle(0, 0, 0.036);
    context.fill();
    context.fillStyle = `rgba(255,255,255,${0.75 - 0.5 * done})`;
    context.beginPath();
    context.ellipse(-0.012, -0.014, 0.009, 0.005, -0.7, 0, 2 * Math.PI);
    context.fill();
    context.restore();
  }

  function paintReading(name: string, { middle, rim: edge }: PanReading) {
    const text = `${name}: middle ${middle} °C, edge ${edge} °C`;
    const size = Math.max(13 / unit, 0.026);
    context.font = `600 ${size}px "IBM Plex Sans", system-ui`;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    const width = context.measureText(text).width + 1.6 * size;
    context.fillStyle = 'rgba(18,24,30,.88)';
    box(-width / 2, -radius - rim - 2.15 * size, width, 1.8 * size, 0.9 * size);
    context.fill();
    context.fillStyle = '#f3f6f8';
    context.fillText(text, 0, -radius - rim - 1.25 * size);
  }
}
