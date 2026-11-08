import type { Lattice } from './lattice';
import { createViewTransform, viewCssToWorld, type ViewCamera, type ViewRaster } from './view-transform';

/** The default for the setting: most nodes one analysis grid may hold before its cell size doubles. */
export const DEFAULT_ANALYSIS_CELL_BUDGET = 2_000_000;
/** Below this a window needs a drawn step so coarse the grid is useless. */
export const MIN_ANALYSIS_CELL_BUDGET = 10_000;
/** The largest per-cell consumer: Marching squares' two 16-byte segments per cell (the samples take 16). */
const ANALYSIS_BYTES_PER_CELL = 32;

/** The most cells a device can hold: its largest storage binding over the largest per-cell consumer. */
export function analysisCellCap(maxBufferBytes: number, maxStorageBindingBytes: number): number {
  return Math.floor(Math.min(maxBufferBytes, maxStorageBindingBytes) / ANALYSIS_BYTES_PER_CELL);
}

/** The density the grid is drawn at, which is below the requested one when the budget coarsened it. */
export function drawnSamples(lattice: Pick<Lattice, 'h'>): number {
  return Math.round(1 / lattice.h);
}

/**
 * The grid Marching squares, gradient arrows and the X-ray grid read. Nodes sit at whole multiples of `h`, the
 * density's step 1/samples (doubled in whole steps when the budget demands), so a density's nodes include those
 * of any density that divides it. Values never depend on the camera and a pan changes only the origin. `fixed`
 * replaces the view with the rectangle that fills the window at zoom 1.
 */
export function analysisLattice(
  samples: number,
  fixed: boolean,
  camera: ViewCamera,
  rasters: readonly ViewRaster[],
  budget: number,
): Lattice {
  const rects = rasters.map((raster) => {
    if (fixed) {
      const short = Math.min(raster.cssWidth, raster.cssHeight);
      return {
        left: 0.5 - raster.cssWidth / short / 2,
        top: 0.5 - raster.cssHeight / short / 2,
        width: raster.cssWidth / short,
        height: raster.cssHeight / short,
      };
    }
    const view = createViewTransform(camera, raster),
      corner = viewCssToWorld(view, { x: 0, y: 0 });
    return {
      left: corner.x,
      top: corner.y,
      width: raster.cssWidth / view.pixelsPerWorld,
      height: raster.cssHeight / view.pixelsPerWorld,
    };
  });
  if (rects.length === 0) {
    throw Error('An analysis grid needs a view to span');
  }
  if (!(budget >= 4)) {
    throw Error('An analysis grid needs a budget of at least 4 cells');
  }
  const left = Math.min(...rects.map((rect) => rect.left)),
    top = Math.min(...rects.map((rect) => rect.top)),
    width = Math.max(...rects.map((rect) => rect.left + rect.width)) - left,
    height = Math.max(...rects.map((rect) => rect.top + rect.height)) - top;
  let h = 1 / samples;
  for (;;) {
    // Rounded first so Float32-free camera arithmetic cannot tip a whole number of cells over its ceiling on a pan.
    const nx = Math.ceil(Math.round((width / h) * 1e6) / 1e6) + 2,
      ny = Math.ceil(Math.round((height / h) * 1e6) / 1e6) + 2;
    if (nx * ny <= budget) {
      return { i0: Math.floor(left / h), j0: Math.floor(top / h), nx, ny, h };
    }
    h *= 2;
  }
}
