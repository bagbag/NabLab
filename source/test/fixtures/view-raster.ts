import type { MainController } from '../../app/main-controller';

/** View 0's last presented raster with its device pixel ratio; all zero before its first frame. */
export function viewRaster(controller: MainController) {
  const raster = controller.presentedScene(0)?.submitted.raster ?? {
    cssWidth: 0,
    cssHeight: 0,
    width: 0,
    height: 0,
  };
  return { ...raster, dpr: raster.cssWidth ? raster.width / raster.cssWidth : 1 };
}
