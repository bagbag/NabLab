export type ViewCamera = Readonly<{ x: number; y: number; zoom: number }>;
export type ViewRaster = Readonly<{ cssWidth: number; cssHeight: number; width: number; height: number }>;
export type ViewPoint = Readonly<{ x: number; y: number }>;
/** Device measurements win; multiplication is the single fallback for callers without a device box. */
export function measuredViewRaster(
  cssWidth: number,
  cssHeight: number,
  dpr: number,
  physical?: Readonly<{ width: number; height: number }>,
): ViewRaster {
  return Object.freeze({
    cssWidth,
    cssHeight,
    width: physical?.width ?? Math.max(1, Math.round(cssWidth * dpr)),
    height: physical?.height ?? Math.max(1, Math.round(cssHeight * dpr)),
  });
}
export type ViewTransform = Readonly<{
  camera: ViewCamera;
  raster: ViewRaster;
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
  return {
    camera: { ...camera },
    raster: { ...raster },
    pixelsPerWorld: Math.min(raster.cssWidth, raster.cssHeight) * camera.zoom,
  };
}

export function viewWorldToCss(view: ViewTransform, point: ViewPoint): ViewPoint {
  return {
    x: view.raster.cssWidth / 2 + (point.x - view.camera.x) * view.pixelsPerWorld,
    y: view.raster.cssHeight / 2 + (point.y - view.camera.y) * view.pixelsPerWorld,
  };
}

export function viewCssToWorld(view: ViewTransform, point: ViewPoint): ViewPoint {
  return {
    x: view.camera.x + (point.x - view.raster.cssWidth / 2) / view.pixelsPerWorld,
    y: view.camera.y + (point.y - view.raster.cssHeight / 2) / view.pixelsPerWorld,
  };
}

export function packViewTransform(view: ViewTransform): Float32Array<ArrayBuffer> {
  const packed = Float32Array.from([
    view.pixelsPerWorld,
    0,
    view.camera.x,
    view.camera.y,
    view.camera.zoom,
    view.raster.width,
    view.raster.height,
    view.raster.cssWidth,
    view.raster.cssHeight,
    0,
    0,
    0,
  ]);
  if (![...packed].every(Number.isFinite) || packed[0] <= 0 || packed[7] <= 0 || packed[8] <= 0) {
    throw Error('View transform is not representable in Float32');
  }
  return packed;
}
