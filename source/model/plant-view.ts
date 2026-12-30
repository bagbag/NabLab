import { solidEye, type FlatStand, type SolidEye, type SolidStand } from './solid-camera';
import { createViewTransform, viewWorldToCss, type ViewRaster, type ViewTransform } from './view-transform';

/** The two places to look from: at the open core, and over the whole plant. `wide`: the metres a window shows across. */
export type PlantStand = 'core' | 'plant';
export const stands: Readonly<Record<PlantStand, SolidStand & Readonly<{ wide: number }>>> = {
  core: {
    middle: [0.4, 7.2, 0],
    away: 15,
    high: 12.4,
    lift: 5,
    turns: 0.6,
    wide: 22.5,
    sun: { way: [-0.42, 0.8, 0.5], middle: [1, 6, -1], across: 13, up: 9 },
  },
  plant: {
    middle: [24, 12.3, -4],
    away: 85,
    high: 32,
    lift: 12,
    turns: 0.5,
    facing: -0.68,
    wide: 94,
    large: 5,
    sun: { way: [-0.62, 0.5, 0.6], middle: [38, 14, -5], across: 58, up: 36 },
  },
};
export const plantCamera = { x: 0.5, y: 0.5, zoom: 1 } as const;
/** Where a stand's middle shows, and how large, in a window whose own camera is not moved. */
export const plantFlat = (
  which: PlantStand,
  { cssWidth, cssHeight }: Pick<ViewRaster, 'cssWidth' | 'cssHeight'>,
  zoom = 1,
): FlatStand => ({
  x: cssWidth / 2,
  y: cssHeight / 2,
  scale: (zoom * Math.max(cssWidth, cssHeight * 1.6)) / stands[which].wide,
});
/** The scene's own camera moves and enlarges the picture of the stand. */
export function plantEye(which: PlantStand, view: ViewTransform): SolidEye {
  const flat = { ...view, tilt: undefined, pixelsPerWorld: view.tilt?.flat ?? view.pixelsPerWorld },
    home = createViewTransform(plantCamera, view.raster),
    [at, still] = [flat, home].map((one) => viewWorldToCss(one, plantCamera)),
    { x, y, scale } = plantFlat(which, view.raster, flat.pixelsPerWorld / home.pixelsPerWorld);
  return solidEye(view, { x: x + at.x - still.x, y: y + at.y - still.y, scale }, stands[which]);
}
