/** Where a drawn thing lies on the page: its middle, CSS px per world unit, and its turn. */
export type SkinPlace = Readonly<{ id: string; x: number; y: number; unit: number; rotation: number }>;

/** Gradients and paths in the context's own units. */
export function pens(context: CanvasRenderingContext2D) {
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

/** Size in CSS px of words drawn in a scene: they grow with a thing `length` px long, but stay readable and small. */
export const wordSize = (length: number) => Math.min(18, Math.max(13, length));

/** Words on a dark pill round (`x`, `y`), readable at any zoom; `alarm` turns it red. */
export function pill(
  context: CanvasRenderingContext2D,
  unit: number,
  x: number,
  y: number,
  text: string,
  { alarm = false, align = 'center' as 'left' | 'center' | 'right' } = {},
) {
  const size = wordSize(0.02 * unit);
  context.save();
  // In CSS px: Firefox spaces letters wrongly when a font a fraction of a px high is scaled up.
  context.translate(x, y);
  context.scale(1 / unit, 1 / unit);
  context.font = `600 ${size}px "IBM Plex Sans", system-ui`;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  const width = context.measureText(text).width + 1.6 * size;
  const middle = align === 'left' ? width / 2 : align === 'right' ? -width / 2 : 0;
  context.fillStyle = alarm ? '#b3261e' : 'rgba(18,24,30,.88)';
  context.beginPath();
  context.roundRect(middle - width / 2, -0.9 * size, width, 1.8 * size, 0.9 * size);
  context.fill();
  context.fillStyle = '#f3f6f8';
  context.fillText(text, middle, 0);
  context.restore();
}

/** Clips to everything but these paths, each drawn into the open path. */
export function clipAround(context: CanvasRenderingContext2D, reach: number, holes: () => void) {
  context.beginPath();
  context.rect(-reach, -reach, 2 * reach, 2 * reach);
  holes();
  context.clip('evenodd');
}
