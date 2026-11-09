/**
 * A still of a canvas as a data URL, or null when it cannot be read (zero size, blocked, unsupported).
 * Read it in the same task as a draw or right after one: `toDataURL` still works after a presented frame, while
 * `drawImage` of a WebGPU canvas reads blank in Chromium (capture spike, fx-dtgr6). JPEG keeps nine slots small;
 * the canvas is opaque.
 */
export function captureCanvas(canvas: HTMLCanvasElement): string | null {
  try {
    const url = canvas.toDataURL('image/jpeg', 0.85);
    return url.startsWith('data:image/') ? url : null;
  } catch {
    return null;
  }
}
