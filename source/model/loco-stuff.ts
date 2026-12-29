import { locoSizes } from './loco-sizes';

/** What a part is made of: the shader has one look for each (fields/loco-look.wgsl). */
export const locoMaterials = [
  'PAINTED',
  'STEEL',
  'FORGED',
  'CAST',
  'COPPER',
  'BRASS',
  'SOOTY',
  'SCALED',
  'STAYED',
  'LAGGING',
  'SAWN',
  'SAWN_BRASS',
  'BORE',
  'BRICK',
  'COAL',
  'EMBER',
  'RUSTY',
  'WOOD',
  'RED',
  'DIAL',
  'GLASS',
  'TREAD',
  'STONE',
  'BED',
  'SLEEPER',
  'RAIL',
  'LAMP',
  'WAGON',
  // The bore of a sawn steam pipe shows what is in it: from the boiler, between both units, spent.
  'LIVE',
  'BETWEEN',
  'SPENT',
] as const;
const numbered = <Name extends string>(names: readonly Name[]) =>
  Object.fromEntries(names.map((name, k) => [name, k])) as Record<Name, number>;
export const M = numbered(locoMaterials);

/** The carrying wheels: where each axle is and how large; a wagon's go on with it, copy for copy. */
const { axles, wheels } = locoSizes,
  carrying: readonly (readonly [x: number, r: number])[] = [
    [axles.trailing, wheels.trailing],
    [axles.leading, wheels.leading],
    ...axles.tender.map((x) => [x, wheels.tender] as const),
    ...axles.wagon.map((x) => [locoSizes.tenderEnd + x, wheels.wagon] as const),
  ],
  /** What each unit moves, in the same order for both. */
  moves = [
    'DRIVES',
    'DRIVES_SECOND',
    'DRIVES_THIRD',
    'COUPLES',
    'PUSHES',
    'CROSSES',
    'THROWS',
    'LINKS',
    'SLIDES',
    'COMBINES',
    'JOINS',
    'VALVES',
    'LIFTS',
    'HANGS',
    'FAR_COUPLES',
    'FAR_PUSHES',
    'FAR_CROSSES',
  ] as const,
  others = [
    'FIXED',
    'OPENS',
    'SHIFTS',
    'BRAKES',
    'POINTS',
    'CALLS',
    'ADMITS',
    'BLOCKS',
    'BURNS',
    'FEEDS',
    'WAGON',
    'TRACK',
    'POLES',
  ] as const;
/**
 * What moves a part: `placed` in fields/loco-place.wgsl. First what stands alone, then a group for each carrying axle, then
 * those of the rear unit and of the front one.
 */
export const G = {
  ...numbered(others),
  ROLLS: others.length,
  ...(Object.fromEntries(moves.map((name, k) => [name, others.length + carrying.length + k])) as Record<
    (typeof moves)[number],
    number
  >),
};
export const locoGroups = others.length + carrying.length + 2 * moves.length;
/** Added to a group of the rear unit, it is the same of the front one. */
export const frontUnit = moves.length;
export const wagonRolls = G.ROLLS + 2 + axles.tender.length;

/** Metres after which the track repeats: 16 sleepers. */
export const trackLong = 16 * 0.62;
export const poleApart = 42;
export const locoWords = [
  ...locoMaterials.map((name, k) => `const OF_${name} = ${k}u;`),
  ...Object.entries(G).map(([name, k]) => `const BY_${name} = ${k}u;`),
  `const BY_WAGON_ROLLS = ${wagonRolls}u;`,
  `const MOVES = ${moves.length}u;`,
  `const CARRYING = array(${carrying.map(([x, r]) => `vec2f(${x.toFixed(4)}, ${r.toFixed(4)})`).join(', ')});`,
  `const LEAN = ${locoGroups}u;`,
  `const TRACK_LONG = ${trackLong};`,
  `const POLE_APART = ${poleApart}.0;`,
  '',
].join('\n');
export { carrying as locoCarrying };
