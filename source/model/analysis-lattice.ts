import type { Lattice } from './lattice';
import { createViewTransform, viewCssToWorld, type ViewCamera, type ViewRaster } from './view-transform';

/** Most nodes one analysis grid may hold before its cell size doubles. */
export const ANALYSIS_CELL_BUDGET = 2_000_000;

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
  const left = Math.min(...rects.map((rect) => rect.left)),
    top = Math.min(...rects.map((rect) => rect.top)),
    width = Math.max(...rects.map((rect) => rect.left + rect.width)) - left,
    height = Math.max(...rects.map((rect) => rect.top + rect.height)) - top;
  let h = 1 / samples;
  for (;;) {
    // Rounded first so Float32-free camera arithmetic cannot tip a whole number of cells over its ceiling on a pan.
    const nx = Math.ceil(Math.round((width / h) * 1e6) / 1e6) + 2,
      ny = Math.ceil(Math.round((height / h) * 1e6) / 1e6) + 2;
    if (nx * ny <= ANALYSIS_CELL_BUDGET) {
      return { i0: Math.floor(left / h), j0: Math.floor(top / h), nx, ny, h };
    }
    h *= 2;
  }
}
