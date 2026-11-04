export type ViewCamera = Readonly<{ x: number; y: number; zoom: number }>;
export type ViewRaster = Readonly<{
  cssWidth: number;
  cssHeight: number;
  width: number;
  height: number;
  /**
   * CSS pixels at the right edge covered by floating UI; the scene centres in the rest at the same scale.
   * Absent means 0. Part of the view, never the saved camera, and absent from stills and exports.
   */
  insetRight?: number;
}>;
export type ViewPoint = Readonly<{ x: number; y: number }>;
/** Device measurements win; multiplication is the single fallback for callers without a device box. */
export function measuredViewRaster(
  cssWidth: number,
  cssHeight: number,
  dpr: number,
  physical?: Readonly<{ width: number; height: number }>,
  insetRight = 0,
): ViewRaster {
  return Object.freeze({
    ...(insetRight > 0 && { insetRight }),
    cssWidth,
    cssHeight,
    width: physical?.width ?? Math.max(1, Math.round(cssWidth * dpr)),
    height: physical?.height ?? Math.max(1, Math.round(cssHeight * dpr)),
  });
}
export type ViewTransform = Readonly<{
  camera: ViewCamera;
  raster: ViewRaster;
  /** CSS pixel of the camera center: the raster center, shifted left by half of `raster.insetRight`. */
  center: ViewPoint;
  /** CSS pixels per world unit, the one scale on both axes: zoom 1 fits the scene to the shorter side. */
  pixelsPerWorld: number;
}>;

export const viewZoomRange = Object.freeze({ min: 0.25, max: 32 });
/** Float32 spacing passes a device pixel near |128| at zoom 32, so the center stays well inside that. */
export const viewCenterLimit = 64;

export function clampViewCenter(value: number): number {
  return Math.max(-viewCenterLimit, Math.min(viewCenterLimit, value));
}

export function createViewTransform(camera: ViewCamera, raster: ViewRaster): ViewTransform {
  if (
    !camera ||
    ![camera.x, camera.y, camera.zoom].every(Number.isFinite) ||
    camera.zoom < viewZoomRange.min ||
    camera.zoom > viewZoomRange.max
  ) {
    throw Error(`View camera requires finite center and zoom ${viewZoomRange.min}–${viewZoomRange.max}`);
  }
  if (
    !raster ||
    ![raster.cssWidth, raster.cssHeight].every((value) => Number.isFinite(value) && value > 0) ||
    ![raster.width, raster.height].every((value) => Number.isSafeInteger(value) && value > 0)
  ) {
    throw Error('View raster requires positive CSS sizes and integer physical sizes');
  }
  const insetRight = raster.insetRight ?? 0;
  if (!Number.isFinite(insetRight) || insetRight < 0 || insetRight > raster.cssWidth) {
    throw Error('View raster inset must be finite and within the CSS width');
  }
  return {
    camera: { ...camera },
    raster: { ...raster },
    center: { x: (raster.cssWidth - insetRight) / 2, y: raster.cssHeight / 2 },
    pixelsPerWorld: Math.min(raster.cssWidth, raster.cssHeight) * camera.zoom,
  };
}

export function viewWorldToCss(view: ViewTransform, point: ViewPoint): ViewPoint {
  return {
    x: view.center.x + (point.x - view.camera.x) * view.pixelsPerWorld,
    y: view.center.y + (point.y - view.camera.y) * view.pixelsPerWorld,
  };
}

export function viewCssToWorld(view: ViewTransform, point: ViewPoint): ViewPoint {
  return {
    x: view.camera.x + (point.x - view.center.x) / view.pixelsPerWorld,
    y: view.camera.y + (point.y - view.center.y) / view.pixelsPerWorld,
  };
}

/** Float32 uniform words 0-11 (transform0-2); the center sits in words 1 and 11. */
export function packViewTransform(view: ViewTransform): Float32Array<ArrayBuffer> {
  const packed = Float32Array.from([
    view.pixelsPerWorld,
    view.center.x,
    view.camera.x,
    view.camera.y,
    view.camera.zoom,
    view.raster.width,
    view.raster.height,
    view.raster.cssWidth,
    view.raster.cssHeight,
    0, // [9], [10]: the renderer writes root size and kind
    0,
    view.center.y,
  ]);
  if (![...packed].every(Number.isFinite) || packed[0] <= 0 || packed[7] <= 0 || packed[8] <= 0) {
    throw Error('View transform is not representable in Float32');
  }
  return packed;
}
