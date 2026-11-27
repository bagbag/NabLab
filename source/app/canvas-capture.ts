/**
 * A still of a canvas as a data URL, or null when it cannot be read (zero size, blocked, unsupported).
 * Encode the composed 2D canvas as JPEG to keep nine slots small.
 */
export function captureCanvas(canvas: HTMLCanvasElement): string | null {
  try {
    const url = canvas.toDataURL('image/jpeg', 0.85);
    return url.startsWith('data:image/') ? url : null;
  } catch {
    return null;
  }
}

/** Copy the current pane out of the composite destination after its artwork has been painted. */
export function captureCanvasPane(
  context: CanvasRenderingContext2D,
  cssWidth: number,
  cssHeight: number,
): string | null {
  const { a, d, e, f } = context.getTransform();
  const width = cssWidth * a;
  const height = cssHeight * d;
  const pane = document.createElement('canvas');
  pane.width = Math.round(width);
  pane.height = Math.round(height);
  const target = pane.getContext('2d');
  if (!target || !pane.width || !pane.height) {
    return null;
  }
  target.drawImage(context.canvas, e, f, width, height, 0, 0, pane.width, pane.height);
  return captureCanvas(pane);
}
