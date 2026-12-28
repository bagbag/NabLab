/**
 * What each picture of a home shows, in metres from the foot of its left-hand wall (the armchair's from its middle; the
 * garden's in metres across and up at a metre from the eye), and its pixels a metre. `tooling/home-pictures/draw.mjs`
 * draws them, so it imports this file and nothing may be imported here.
 */
export const homeBoxes = {
  house: { left: -0.8, right: 13, low: -0.5, high: 9.4, pixels: 200 },
  lounge: { left: -0.4, right: 6.1, low: -0.5, high: 3.5, pixels: 400 },
  armchair: { left: -0.6, right: 0.6, low: -0.1, high: 1.3, pixels: 400 },
  garden: { left: -0.75, right: 0.75, low: -0.27, high: 0.55, pixels: 2048 },
} as const;
/** The room of the picture `lounge` in metres, that of the scene Room with an air conditioner (model/scene-presentation.ts). */
export const lounge = { wide: 5.8333, high: 3.0942, wall: 0.1148 } as const;
/** How far the eye is from each home's cut, and how high over the ground outside. */
export const homeEyes = {
  house: { x: 5.5, up: 2.6, away: 22 },
  lounge: { x: 2.9, up: 1.22, away: 12 },
} as const;
