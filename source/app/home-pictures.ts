import { homeBoxes, homeEyes } from './home-boxes';
import armchair from './home-pictures/armchair.webp';
import snowyGarden from './home-pictures/garden-snow.webp';
import garden from './home-pictures/garden.webp';
import house from './home-pictures/house.webp';
import lounge from './home-pictures/lounge.webp';

export const armchairPicture = armchair;

/**
 * The homes as they stand still, worked out by `tooling/home-pictures/draw.mjs`. The rooms are clear to the air behind
 * them: over the palettes' cream they look as they were worked out, and warmer or colder air tints them.
 */
const sources = { house, lounge, garden, snowyGarden } as const,
  images = new Map<string, HTMLImageElement>(),
  waiting = new Set<() => void>();
/** The picture, or nothing while it loads; `onHomePicture` tells when it is there. */
function pictureOf(name: keyof typeof sources): HTMLImageElement | undefined {
  let image = images.get(name);
  if (!image) {
    image = new Image();
    image.addEventListener('load', () => waiting.forEach((tell) => tell()));
    image.src = sources[name];
    images.set(name, image);
  }
  return image.complete && image.naturalWidth > 0 ? image : undefined;
}
export function onHomePicture(tell: () => void): () => void {
  waiting.add(tell);
  return () => waiting.delete(tell);
}

/** Paints a home into a context in metres, whose origin is the foot of its left-hand wall and whose y points down. */
export function paintHome(context: CanvasRenderingContext2D, name: 'house' | 'lounge'): void {
  const picture = pictureOf(name),
    { left, right, low, high } = homeBoxes[name];
  if (picture) {
    context.drawImage(picture, left, -high, right - left, high - low);
  }
}

/** Below this many °C outside the garden lies under snow. */
export const snowBelow = 2;
/** Paints the garden behind a home over everything up to `reach` metres away. */
export function paintGarden(
  context: CanvasRenderingContext2D,
  name: 'house' | 'lounge',
  outside: number,
  reach: number,
): void {
  const { x, up, away } = homeEyes[name],
    { left, right, low, high } = homeBoxes.garden,
    snowy = outside < snowBelow,
    picture = pictureOf(snowy ? 'snowyGarden' : 'garden'),
    wide = (right - left) * away,
    top = -up - high * away,
    bottom = -up - low * away;
  // Its uppermost and lowest colours go on beyond it, and stand in while it loads.
  context.fillStyle = snowy ? '#8fb3d6' : '#80b9dc';
  context.fillRect(-reach, -reach, 2 * reach, 2 * reach);
  context.fillStyle = '#33261f';
  context.fillRect(-reach, bottom - 0.02, 2 * reach, reach);
  if (!picture) {
    return;
  }
  // Its mirror images go on to both sides.
  const sides = Math.min(3, Math.ceil(reach / wide));
  for (let k = -sides; k <= sides; k++) {
    context.save();
    context.translate(x + k * wide, 0);
    context.scale(k % 2 ? -1 : 1, 1);
    context.drawImage(picture, left * away, top, wide, bottom - top);
    context.restore();
  }
}
