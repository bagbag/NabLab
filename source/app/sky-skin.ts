import type { ViewPoint, ViewTransform } from '../model/view-transform';

/** Always the same scattered number in 0..1. */
const scatter = (n: number) => {
  const value = Math.sin(n * 127.1) * 43758.5453;
  return value - Math.floor(value);
};

/** A few faint stars, fixed to the pane. */
export function paintStars(context: CanvasRenderingContext2D, { raster }: ViewTransform): void {
  const scale = Math.max(1, raster.cssHeight / 1000);
  context.save();
  context.fillStyle = '#dfe9f5';
  for (let star = 1; star <= 90; star++) {
    const size = scale * (0.8 + 1.1 * scatter(star + 0.7) ** 3);
    context.globalAlpha = 0.15 + 0.45 * scatter(star + 0.4) ** 2;
    context.fillRect(raster.cssWidth * scatter(star), raster.cssHeight * scatter(star + 0.2), size, size);
  }
  context.restore();
}

/** Darker and lighter belts of a gas planet, across a disc of radius 1: middle, half width, white or black, strength. */
const belts = [
  [-0.78, 0.14, '#000', 0.12],
  [-0.42, 0.12, '#5b2c12', 0.34],
  [-0.12, 0.13, '#fff', 0.22],
  [0.2, 0.1, '#5b2c12', 0.3],
  [0.47, 0.09, '#fff', 0.14],
  [0.76, 0.13, '#000', 0.14],
] as const;

/** A planet lit from `light`: belts once it is big enough to show them, and a night side. */
export function paintPlanet(
  context: CanvasRenderingContext2D,
  { x, y }: ViewPoint,
  radius: number,
  color: string,
  light: ViewPoint,
): void {
  const far = Math.hypot(light.x - x, light.y - y) || 1,
    towards = { x: (light.x - x) / far, y: (light.y - y) / far };
  context.save();
  context.translate(x, y);
  context.scale(radius, radius);
  context.beginPath();
  context.arc(0, 0, 1, 0, 2 * Math.PI);
  context.clip();
  context.fillStyle = color;
  context.fillRect(-1, -1, 2, 2);
  if (radius >= 14) {
    context.save();
    context.rotate(-0.2);
    for (const [middle, half, tint, strength] of belts) {
      context.globalAlpha = strength;
      context.fillStyle = tint;
      context.fillRect(-1, middle - half, 2, 2 * half);
    }
    context.globalAlpha = 0.55;
    context.fillStyle = '#a8431f';
    context.beginPath();
    context.ellipse(0.34, 0.33, 0.2, 0.11, 0, 0, 2 * Math.PI);
    context.fill();
    context.restore();
  }
  const shade = context.createRadialGradient(
    0.55 * towards.x,
    0.55 * towards.y,
    0.1,
    0.55 * towards.x,
    0.55 * towards.y,
    1.55,
  );
  shade.addColorStop(0, '#ffffff38');
  shade.addColorStop(0.35, '#ffffff00');
  shade.addColorStop(0.62, '#04081266');
  shade.addColorStop(1, '#040812e6');
  context.fillStyle = shade;
  context.fillRect(-1, -1, 2, 2);
  context.restore();
}

/** A star's disc: white hot in the middle and deeper at the rim. */
export function paintStarDisc(
  context: CanvasRenderingContext2D,
  { x, y }: ViewPoint,
  radius: number,
  color: string,
): void {
  const disc = context.createRadialGradient(x, y, 0, x, y, radius);
  disc.addColorStop(0, '#fffdf2');
  disc.addColorStop(0.45, color);
  disc.addColorStop(1, '#f08a24');
  context.beginPath();
  context.arc(x, y, radius, 0, 2 * Math.PI);
  context.fillStyle = disc;
  context.fill();
}
