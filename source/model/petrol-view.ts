import type { PetrolShown } from './petrol-shown';
import { solidEye, type SolidEye, type SolidStand } from './solid-camera';
import { createViewTransform, viewWorldToCss, type ViewTransform } from './view-transform';

const sun = { way: [-0.62, 0.62, 0.7], middle: [0.3, 0.9, -1.4], across: 4.6, up: 3.5 } as const;
/** The places to look from, in decimetres; late light from tall windows on the left. `wide`: what a window shows across. */
export const petrolStands: Readonly<Record<PetrolShown['stand'], SolidStand & Readonly<{ wide: number }>>> = {
  engine: { middle: [0.15, 0.8, -0.3], away: 17, high: 2.75, lift: 6, turns: 1.25, wide: 8.9, sun },
  chamber: { middle: [0, 1.92, -0.2], away: 10, high: 2.2, lift: 4, turns: 1.0, wide: 5.1, sun },
  carburettor: { middle: [-1.86, 2.36, -0.1], away: 8, high: 2.9, lift: 2.6, turns: 1.0, wide: 3.35, sun },
};
export const petrolCamera = { x: 0.5, y: 0.5, zoom: 1 } as const;
/** The scene's own camera moves and enlarges the picture of the stand. */
export function petrolEye(which: PetrolShown['stand'], view: ViewTransform): SolidEye {
  const { cssWidth, cssHeight } = view.raster,
    flat = { ...view, tilt: undefined, pixelsPerWorld: view.tilt?.flat ?? view.pixelsPerWorld },
    home = createViewTransform(petrolCamera, view.raster),
    [at, still] = [flat, home].map((one) => viewWorldToCss(one, petrolCamera)),
    stand = petrolStands[which],
    zoom = flat.pixelsPerWorld / home.pixelsPerWorld;
  return solidEye(
    view,
    {
      x: cssWidth / 2 + at.x - still.x,
      y: cssHeight / 2 + at.y - still.y,
      scale: (zoom * Math.max(cssWidth, cssHeight * 1.6)) / stand.wide,
    },
    stand,
  );
}
