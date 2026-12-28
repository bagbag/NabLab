import { tiltedCss, tiltedWorld, type TiltedSurface, type ViewTilt } from './view-tilt';

/** `tilt` is there while the picture is shown as a relief from an angle (view-tilt.ts). */
export type ViewCamera = Readonly<{ x: number; y: number; zoom: number; tilt?: ViewTilt }>;
/** Distances to the four sides of a box. */
export type ViewSides = Readonly<{ left: number; right: number; top: number; bottom: number }>;
/** How far a scene reaches from its opening camera, and whether it opens filling the stage, behind the floating UI. */
export type ViewFrame = ViewSides & Readonly<{ fills?: true }>;
export type ViewRaster = Readonly<{
  cssWidth: number;
  cssHeight: number;
  width: number;
  height: number;
  /**
   * CSS pixels at each edge covered by floating UI, absent when nothing covers the stage. The scene moves and
   * shrinks just enough for `frame` to show in the rest. Part of the view, never the saved camera, and absent from
   * stills and exports.
   */
  cover?: ViewSides;
  /**
   * How far the scene reaches from the camera of its opening view, in shorter sides of the stage. It never follows
   * the live camera, so zooming and panning keep their meaning. Absent means the scene square at zoom 1.
   */
  frame?: ViewFrame;
}>;
const squareFrame: ViewFrame = Object.freeze({ left: 0.5, right: 0.5, top: 0.5, bottom: 0.5 });
/** The edges of the part of the stage no floating UI covers, in CSS pixels. */
export function clearEdges({ cssWidth, cssHeight, cover }: ViewRaster): ViewSides {
  return {
    left: cover?.left ?? 0,
    right: cssWidth - (cover?.right ?? 0),
    top: cover?.top ?? 0,
    bottom: cssHeight - (cover?.bottom ?? 0),
  };
}
export type ViewPoint = Readonly<{ x: number; y: number }>;
/** Device measurements win; multiplication is the single fallback for callers without a device box. */
export function measuredViewRaster(
  cssWidth: number,
  cssHeight: number,
  dpr: number,
  physical?: Readonly<{ width: number; height: number }>,
  cover?: ViewSides,
): ViewRaster {
  return Object.freeze({
    ...(cover && Object.values(cover).some((side) => side > 0) && { cover }),
    cssWidth,
    cssHeight,
    width: physical?.width ?? Math.max(1, Math.round(cssWidth * dpr)),
    height: physical?.height ?? Math.max(1, Math.round(cssHeight * dpr)),
  });
}
export type ViewTransform = Readonly<{
  camera: ViewCamera;
  raster: ViewRaster;
  /** CSS pixel of the camera center: the raster center, moved only as far as `raster.cover` demands. */
  center: ViewPoint;
  /**
   * CSS pixels per world unit, the one scale on both axes: zoom 1 fits the scene to the shorter side, or to less
   * where floating UI would cover its opening view.
   */
  pixelsPerWorld: number;
  /** Set by `tiltedView` alone: the view then maps to and from points on the surface. */
  tilt?: TiltedSurface;
  /** The view of a scene that maps between window and world in its own way, for the probes. */
  own?: Readonly<{ toCss: (point: ViewPoint) => ViewPoint; toWorld: (point: ViewPoint) => ViewPoint }>;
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
  const short = Math.min(raster.cssWidth, raster.cssHeight);
  const { fit, center } = placeFrame(raster, short);
  return {
    camera: { ...camera },
    raster: { ...raster },
    center,
    pixelsPerWorld: short * camera.zoom * fit,
  };
}

/** Chrome never takes more than this share of a side from the scene; a smaller window overlaps instead. */
const leastClearShare = 0.25;
/** A filling scene reaches this much past the stage, so the last cells of its grid stay out of sight. */
const fillMargin = 1.01;
/** The largest scale up to 1, and the center nearest the middle, that show `frame` clear of the cover, or fill the stage with it. */
function placeFrame(raster: ViewRaster, short: number): { fit: number; center: ViewPoint } {
  const { cssWidth, cssHeight, frame = squareFrame } = raster;
  const cover = raster.cover ?? (frame.fills && { left: 0, right: 0, top: 0, bottom: 0 });
  const middle = { x: cssWidth / 2, y: cssHeight / 2 };
  if (!cover) {
    return { fit: 1, center: middle };
  }
  const sides = Object.values(cover);
  if (!sides.every((side) => Number.isFinite(side) && side >= 0)) {
    throw Error('View raster cover must be finite and nonnegative');
  }
  const clear = clearEdges(raster);
  // A scene that opens larger than the window is cropped on purpose, so only the shown part has to stay clear.
  const reach = {
    left: Math.min(frame.left * short, middle.x),
    right: Math.min(frame.right * short, middle.x),
    top: Math.min(frame.top * short, middle.y),
    bottom: Math.min(frame.bottom * short, middle.y),
  };
  // A shared setup can open with its camera away from every grid, where there is nothing to keep clear.
  if (reach.left + reach.right <= 0 || reach.top + reach.bottom <= 0) {
    return { fit: 1, center: middle };
  }
  const room = (from: number, to: number, size: number) => Math.max(to - from, size * leastClearShare);
  const clearFit = Math.min(
    1,
    room(clear.left, clear.right, cssWidth) / (reach.left + reach.right),
    room(clear.top, clear.bottom, cssHeight) / (reach.top + reach.bottom),
  );
  const fit = frame.fills
    ? Math.max(
        clearFit,
        (fillMargin * cssWidth) / ((frame.left + frame.right) * short),
        (fillMargin * cssHeight) / ((frame.top + frame.bottom) * short),
      )
    : clearFit;
  const place = (at: number, from: number, to: number, before: number, after: number) => {
    const least = from + before * fit,
      most = to - after * fit;
    return least > most ? (least + most) / 2 : Math.max(least, Math.min(most, at));
  };
  const center = {
    x: place(middle.x, clear.left, clear.right, reach.left, reach.right),
    y: place(middle.y, clear.top, clear.bottom, reach.top, reach.bottom),
  };
  if (!frame.fills) {
    return { fit, center };
  }
  // As far towards the clear part as the scene still reaches the edges of the stage.
  const span = (short * fit) / fillMargin;
  return {
    fit,
    center: {
      x: Math.max(cssWidth - frame.right * span, Math.min(frame.left * span, center.x)),
      y: Math.max(cssHeight - frame.bottom * span, Math.min(frame.top * span, center.y)),
    },
  };
}

export function viewWorldToCss(view: ViewTransform, point: ViewPoint): ViewPoint {
  if (view.own) {
    return view.own.toCss(point);
  }
  if (view.tilt) {
    return tiltedCss(view, view.tilt, point);
  }
  return {
    x: view.center.x + (point.x - view.camera.x) * view.pixelsPerWorld,
    y: view.center.y + (point.y - view.camera.y) * view.pixelsPerWorld,
  };
}

export function viewCssToWorld(view: ViewTransform, point: ViewPoint): ViewPoint {
  if (view.own) {
    return view.own.toWorld(point);
  }
  if (view.tilt) {
    return tiltedWorld(view, view.tilt, point);
  }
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
