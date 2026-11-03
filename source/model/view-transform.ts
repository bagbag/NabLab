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
  origin: number;
  span: number;
}>;

/** Matches main.ts view/world equations; inset is based on CSS width on both axes. */
export function createViewTransform(camera: ViewCamera, raster: ViewRaster): ViewTransform {
  if (
    !camera ||
    ![camera.x, camera.y, camera.zoom].every(Number.isFinite) ||
    camera.zoom < 1 ||
    camera.zoom > 32
  ) {
    throw Error('View camera requires finite center and zoom 1–32');
  }
  if (
    !raster ||
    ![raster.cssWidth, raster.cssHeight].every((value) => Number.isFinite(value) && value > 0) ||
    ![raster.width, raster.height].every((value) => Number.isSafeInteger(value) && value > 0)
  ) {
    throw Error('View raster requires positive CSS sizes and integer physical sizes');
  }
  const origin = Math.min(8, raster.cssWidth / 4) / raster.cssWidth;
  return { camera: { ...camera }, raster: { ...raster }, origin, span: 1 - 2 * origin };
}

export function viewWorldToCss(view: ViewTransform, point: ViewPoint): ViewPoint {
  const axis = (value: number, center: number) =>
    view.origin + view.span * (0.5 + (value - center) * view.camera.zoom);
  return {
    x: axis(point.x, view.camera.x) * view.raster.cssWidth,
    y: axis(point.y, view.camera.y) * view.raster.cssHeight,
  };
}

export function viewCssToWorld(view: ViewTransform, point: ViewPoint): ViewPoint {
  const axis = (value: number, size: number, center: number) =>
    center + ((value / size - view.origin) / view.span - 0.5) / view.camera.zoom;
  return {
    x: axis(point.x, view.raster.cssWidth, view.camera.x),
    y: axis(point.y, view.raster.cssHeight, view.camera.y),
  };
}

/** Three vec4 slots: origin/span/center, zoom/physical raster/CSS width, CSS height/pad. */
export function packViewTransform(view: ViewTransform): Float32Array<ArrayBuffer> {
  const packed = Float32Array.from([
    view.origin,
    view.span,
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
  if (![...packed].every(Number.isFinite) || packed[1] <= 0 || packed[7] <= 0 || packed[8] <= 0) {
    throw Error('View transform is not representable in Float32');
  }
  return packed;
}
