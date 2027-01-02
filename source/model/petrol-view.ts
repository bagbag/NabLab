import type { MachineName } from './engine-machine';
import { hotBulbAt, hotBulbEnds } from './hot-bulb-parts';
import { boostLayout } from './petrol-boost-parts';
import type { EnginePlaces } from './petrol-ears';
import { engineShapes, outward, trumpetEnd, workshop, type EngineShape } from './petrol-parts';
import type { PetrolShown } from './petrol-shown';
import { solidEye, type SolidEye, type SolidStand } from './solid-camera';
import type { Place, Point } from './solid-shapes';
import { createViewTransform, viewWorldToCss, type ViewTransform } from './view-transform';
import { wankelEnds } from './wankel-parts';

const way = [-0.62, 0.62, 0.7] as const,
  sun = { way, middle: [0.3, 0.9, -1.4], across: 4.6, up: 3.5 } as const;
type Stand = SolidStand & Readonly<{ wide: number }>;
/**
 * The places to look from, in decimetres; late light from tall windows on the left. `wide`: what a window shows across.
 * The head's views go by the engine's size and by where its head is; the whole engine has a stand of its own for each.
 */
export function petrolStand(
  which: PetrolShown['stand'],
  shape: EngineShape,
  boost?: 'turbo' | 'belt',
): Stand {
  const { gear, unit, top } = shape;
  if (shape.kind === 'wankel' && which !== 'boost') {
    // Its housing fills the middle; from further off the wheel, the pipes and the dynamo show as well.
    const middle = which === 'engine' ? ([0.15, -0.95, -0.5] as const) : ([0, 0, -0.1] as const);
    return which === 'engine' && boost
      ? // Room for turbo and tank, left of it and above.
        { middle: [-1.55, 0.75, -0.4], away: 22, high: 2.1, lift: 3.5, turns: 1.25, wide: 11.6, sun: { way, middle: [-1, 0.9, -1.4], across: 5.4, up: 3.9 } } // prettier-ignore
      : which === 'engine'
        ? { middle, away: 17, high: 0.6, lift: 1.4, turns: 1.25, wide: 9.8, sun }
        : { middle, away: 11, high: 0.9, lift: 3, turns: 1.0, wide: 5.2, sun };
  }
  if (shape.kind === 'bulb' && which !== 'engine') {
    // Close on bulb, cylinder and ports; the crankcase shows as far as there is room.
    return { middle: [-6.6, -0.35, -0.5], away: 36, high: 3, lift: 10, turns: 1.1, wide: 17, sun: { way, middle: [-5, 0, -2], across: 10, up: 9 } }; // prettier-ignore
  }
  if (which === 'boost') {
    // Close on what boosts it, by its own size.
    const { hot, cold, shaft, blower, lobe, around, volute } = boostLayout(shape),
      middle = [
        (hot + cold) / 2 + (boost === 'belt' ? 0 : 0.12 * unit),
        boost === 'belt' ? blower[1] : shaft,
        0,
      ] as const,
      // Wide enough that all of it shows between the desk's panels.
      across = boost === 'belt' ? 14 * lobe : 2.45 * (hot - cold + around + volute);
    return { middle, away: 2.4 * across, high: middle[1] + 0.5 * across, lift: 0.7 * across, turns: 1.0, wide: across, sun: { way, middle, across, up: across } }; // prettier-ignore
  }
  if (which === 'engine') {
    if (shape.kind === 'bulb') {
      return { middle: [-2.2, -0.2, -1], away: 68, high: 6, lift: 19, turns: 1.25, wide: 34, sun: { way, middle: [-2, 0, -3], across: 17, up: 15 } }; // prettier-ignore
    }
    return gear === 'overhead' && boost
      ? // Room for the tank and what boosts it, one on either side of the engine, between the desk's panels.
        { middle: [-0.4, 0.8, -0.3], away: 23, high: 2.75, lift: 6, turns: 1.25, wide: 12, sun: { ...sun, middle: [0.6, 0.9, -1.4], across: 5.2 } } // prettier-ignore
      : gear === 'overhead'
      ? { middle: [0.15, 0.8, -0.3], away: 17, high: 2.75, lift: 6, turns: 1.25, wide: 8.9, sun }
      : { middle: [1.2, 3.1, -1], away: 62, high: 9, lift: 22, turns: 1.25, wide: 45, sun: { way, middle: [1.5, 0.5, -3], across: 17, up: 15 } }; // prettier-ignore
  }
  // A long stroke wants more below the head (head units from the head's rim down to the middle).
  const big = gear === 'pushrods',
    head = top * unit,
    over = (y: number) => head + y * unit,
    lit = big
      ? { way, middle: [0.3 * unit, head - unit, -1.4 * unit] as const, across: 4.6 * unit, up: 3.5 * unit }
      : sun;
  return which === 'chamber'
    ? { middle: [0, over(big ? -0.1 : 0.075), -0.2 * unit], away: 10 * unit, high: over(big ? 0.2 : 0.355), lift: 4 * unit, turns: 1.0, wide: (big ? 7.1 : 5.1) * unit, sun: lit } // prettier-ignore
    : { middle: [-1.86 * unit, over(0.515), -0.1 * unit], away: 8 * unit, high: over(1.055), lift: 2.6 * unit, turns: 1.0, wide: 3.35 * unit, sun: lit }; // prettier-ignore
}
/** Where the parts that sound are drawn, as heard by one who stands before the middle of the picture, whatever it shows of it. */
export function petrolPlaces(
  machine: MachineName,
  kind: 'petrol' | 'bulb' | 'wankel',
  boost: 'none' | 'turbo' | 'belt',
): EnginePlaces {
  const shape = engineShapes[machine][kind],
    { unit } = shape,
    at = boostLayout(shape),
    { leaves, mouths, shaft, blower } = at,
    inHead = ([x, y]: Point): Point => [unit * x, unit * (shape.top + y)],
    [pipes, intake] = {
      petrol: [inHead(outward.at(-1)!), inHead(trumpetEnd)],
      bulb: [hotBulbEnds.exhaust, hotBulbEnds.intake],
      wankel: [wankelEnds.exhaust, wankelEnds.intake],
    }[kind],
    block: Point =
      kind === 'petrol' ? [0, (unit * shape.top) / 2] : [kind === 'bulb' ? hotBulbAt.crownTop / 2 : 0, 0],
    // Set, dm: a grown man's ears over the floor, and so near that the picture is as wide to him as on a screen.
    ears = [
      petrolStand('engine', shape, boost === 'none' ? undefined : boost).middle[0],
      workshop.floor + 16,
      machine === 'big' ? 20 : 10,
    ] as const,
    from = ([x, y, z = 0]: Point | Place): Place => [
      (x - ears[0]) / 10,
      (y - ears[1]) / 10,
      (ears[2] - z) / 10,
    ];
  return {
    pipes: from(boost === 'turbo' ? leaves : pipes),
    intake: from(
      boost === 'turbo' ? [mouths.turbo, shaft] : boost === 'belt' ? [mouths.belt, blower[1]] : intake,
    ),
    block: from(block),
    boost: from(boost === 'belt' ? blower : [(at.hot + at.cold) / 2, shaft]),
    floor: (workshop.floor - ears[1]) / 10,
    back: (ears[2] - workshop.back) / 10,
  };
}
export const petrolCamera = { x: 0.5, y: 0.5, zoom: 1 } as const;
/** The scene's own camera moves and enlarges the picture of the stand. */
export function petrolEye(stand: Stand, view: ViewTransform): SolidEye {
  const { cssWidth, cssHeight } = view.raster,
    flat = { ...view, tilt: undefined, pixelsPerWorld: view.tilt?.flat ?? view.pixelsPerWorld },
    home = createViewTransform(petrolCamera, view.raster),
    [at, still] = [flat, home].map((one) => viewWorldToCss(one, petrolCamera)),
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
