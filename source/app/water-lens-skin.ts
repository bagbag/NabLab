import { viewWorldToCss, type ViewPoint, type ViewTransform } from '../model/view-transform';
import { floorLine, landsAt, waterHeight, type WaterLens } from '../model/water-lens';

type Ray = Readonly<{ enters: ViewPoint; lands: ViewPoint }>;
export type WaterLensSkin = Readonly<{
  /** The water's upper line from edge to edge. */
  surface: readonly ViewPoint[];
  rays: readonly Ray[];
  /** The floor's line in the cut. */
  floor: number;
  /** The hump seen from above, and how wide it is. */
  hump: ViewPoint;
  radius: number;
  /** The water's refractive index: how many times slower light goes in it. */
  index: number;
  time: number;
}>;

/** World units between two lines of sunlight. */
const raySpacing = 0.0125;

/** A cut through the middle of the hump, over the floor as seen from above; both to the same scale and one above the other. */
export function planWaterLens(lens: WaterLens, time: number, view: ViewTransform): WaterLensSkin {
  const { x, y, size } = lens.bump.frame,
    css = (out: number, up: number) => viewWorldToCss(view, { x: x + out, y: floorLine - lens.depth - up }),
    middle = viewWorldToCss(view, { x, y }),
    left = -middle.x / view.pixelsPerWorld,
    right = left + view.raster.cssWidth / view.pixelsPerWorld,
    along = (step: number) =>
      Array.from(
        { length: Math.ceil(right / step) - Math.floor(left / step) + 1 },
        (_, at) => (Math.floor(left / step) + at) * step,
      );
  return {
    surface: along(0.008).map((out) => css(out, waterHeight(lens, out))),
    rays: along(raySpacing).map((out) => ({
      enters: css(out, waterHeight(lens, out)),
      lands: css(landsAt(lens, out), -lens.depth),
    })),
    floor: css(0, -lens.depth).y,
    hump: middle,
    radius: size * view.pixelsPerWorld,
    index: lens.index,
    time,
  };
}

export function paintWaterLens(
  context: CanvasRenderingContext2D,
  { surface, rays, floor, hump, radius, index, time }: WaterLensSkin,
  view: ViewTransform,
): void {
  const { cssWidth: width, cssHeight: height } = view.raster,
    // Bigger on a big screen.
    scale = Math.max(1, height / 1000);
  context.save();
  // Seen from above: the rim of the hump.
  context.setLineDash([5 * scale, 6 * scale]);
  context.lineWidth = 1.3 * scale;
  context.strokeStyle = '#d9f4ff80';
  context.beginPath();
  context.arc(hump.x, hump.y, radius, 0, 2 * Math.PI);
  context.stroke();
  context.setLineDash([]);
  // The cut covers the floor behind it.
  context.beginPath();
  context.rect(0, 0, width, Math.max(0, floor));
  context.clip();
  const air = context.createLinearGradient(0, 0, 0, floor);
  air.addColorStop(0, '#13202e');
  air.addColorStop(1, '#0c1620');
  context.fillStyle = air;
  context.fillRect(0, 0, width, floor);
  const water = context.createLinearGradient(0, Math.min(...surface.map(({ y }) => y)), 0, floor);
  water.addColorStop(0, '#1c6d86');
  water.addColorStop(1, '#0b2c3f');
  context.fillStyle = water;
  context.beginPath();
  context.moveTo(surface[0].x, floor);
  surface.forEach(({ x, y }) => context.lineTo(x, y));
  context.lineTo(surface.at(-1)!.x, floor);
  context.fill();
  // Light adds up where rays come together.
  context.globalCompositeOperation = 'lighter';
  const part = ({ enters, lands }: Ray, inWater: boolean) => {
    context.moveTo(enters.x, inWater ? enters.y : 0);
    context.lineTo(inWater ? lands.x : enters.x, inWater ? lands.y : enters.y);
  };
  context.lineWidth = 1.4 * scale;
  for (const inWater of [false, true]) {
    context.strokeStyle = inWater ? '#ffe9a845' : '#ffe9a81f';
    context.beginPath();
    rays.forEach((ray) => part(ray, inWater));
    context.stroke();
  }
  // Fronts of the light: flat in the air, slower in the water, so that the hump bends them round the focus.
  const apart = 170 * scale,
    long = 9 * scale,
    went = (time % 1) * apart * index;
  context.strokeStyle = '#fff3c980';
  for (const ray of rays) {
    for (const inWater of [false, true]) {
      const slower = inWater ? index : 1;
      context.setLineDash([long, (apart * index) / slower - long]);
      context.lineDashOffset = -(inWater ? went - ray.enters.y : went) / slower;
      context.beginPath();
      part(ray, inWater);
      context.stroke();
    }
  }
  context.setLineDash([]);
  context.fillStyle = '#ffe9a830';
  for (const { lands } of rays) {
    context.beginPath();
    context.ellipse(lands.x, floor, 9 * scale, 5 * scale, 0, 0, 2 * Math.PI);
    context.fill();
  }
  context.globalCompositeOperation = 'source-over';
  context.lineWidth = 2.2 * scale;
  context.strokeStyle = '#bfeeff';
  context.beginPath();
  surface.forEach(({ x, y }) => context.lineTo(x, y));
  context.stroke();
  context.lineWidth = 6 * scale;
  context.strokeStyle = '#9fb4bd';
  context.beginPath();
  context.moveTo(0, floor);
  context.lineTo(width, floor);
  context.stroke();
  context.restore();
  // The hump's edges, carried from the cut to the view from above.
  context.save();
  context.setLineDash([2 * scale, 6 * scale]);
  context.lineWidth = scale;
  context.strokeStyle = '#d9f4ff70';
  context.beginPath();
  for (const side of [-1, 1]) {
    context.moveTo(hump.x + side * radius, floor);
    context.lineTo(hump.x + side * radius, hump.y);
  }
  context.stroke();
  context.restore();
  // Which is which, on the right, clear of the card.
  context.save();
  context.font = `600 ${14 * scale}px "IBM Plex Sans", system-ui`;
  context.textAlign = 'center';
  context.lineJoin = 'round';
  context.lineWidth = 4 * scale;
  context.strokeStyle = '#0b0f17d9';
  context.fillStyle = '#d5e8ee';
  for (const [text, y] of [
    ['cut through the water', floor - 14 * scale],
    ['the floor from above', floor + 24 * scale],
  ] as const) {
    context.strokeText(text, hump.x + 3.6 * radius, y);
    context.fillText(text, hump.x + 3.6 * radius, y);
  }
  context.restore();
}
