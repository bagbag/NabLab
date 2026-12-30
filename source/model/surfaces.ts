/**
 * What things are made of: photographed surfaces from Poly Haven, all CC0 (public/RUNTIME-LICENSES.txt), made even by
 * `tooling/surfaces/draw.mjs`. A scene names those it uses.
 */
export const surfaces = [
  /**
   * `metres` is how much of the surface a picture shows, `relief` how high its highest place stands over its lowest,
   * both in metres, `hue` how much of its colors' own change is kept, `rough` how dull it is: 1
   * wholly, near 0 a mirror (set, not from the photographs). `grain`: it runs one way and must not be turned.
   */
  { name: 'soil', source: 'farm_soil', metres: 2, relief: 0.09, hue: 0.6, rough: 0.95, grain: false },
  { name: 'gravel', source: 'gravel_floor_02', metres: 2, relief: 0.035, hue: 0.6, rough: 0.9, grain: false },
  /** Broken stone of a railway's bed: shown somewhat larger than the photograph's, whose stones are smaller. */
  {
    name: 'ballast',
    source: 'gravel_stones',
    metres: 2.6,
    relief: 0.045,
    hue: 0.5,
    rough: 0.9,
    grain: false,
  },
  { name: 'grass', source: 'leafy_grass', metres: 2, relief: 0.08, hue: 0.6, rough: 0.9, grain: false },
  { name: 'straw', source: 'withered_grass', metres: 2, relief: 0.08, hue: 0.6, rough: 0.9, grain: false },
  {
    name: 'boards',
    source: 'weathered_plank_siding',
    metres: 1.57,
    relief: 0.025,
    hue: 0.7,
    rough: 0.8,
    grain: true,
  },
  {
    name: 'sheet',
    source: 'worn_corrugated_iron',
    metres: 1.8,
    relief: 0.03,
    hue: 0.5,
    rough: 0.38,
    grain: true,
  },
  { name: 'brick', source: 'brick_wall_006', metres: 3, relief: 0.02, hue: 0.7, rough: 0.9, grain: true },
  { name: 'tiled', source: 'roof_tiles_14', metres: 2.4, relief: 0.05, hue: 0.6, rough: 0.75, grain: true },
  { name: 'bark', source: 'bark_brown_02', metres: 1, relief: 0.04, hue: 0.4, rough: 0.95, grain: true },
  /** Poured between boards, and a floor worn by wheels. */
  {
    name: 'concrete',
    source: 'brushed_concrete',
    metres: 2.5,
    relief: 0.012,
    hue: 0.4,
    rough: 0.85,
    grain: true,
  },
  {
    name: 'worn',
    source: 'concrete_floor_worn_001',
    metres: 3,
    relief: 0.006,
    hue: 0.4,
    rough: 0.6,
    grain: false,
  },
  /** From the air, for what only shows from farther off. */
  {
    name: 'country',
    source: 'aerial_grass_rock',
    metres: 15,
    relief: 0.4,
    hue: 0.15,
    rough: 0.9,
    grain: false,
  },
] as const;

export type SurfaceName = (typeof surfaces)[number]['name'];

/** Those of these names, in their order: the layers of the scene's texture. */
export const surfacesOf = (names: readonly SurfaceName[]) =>
  names.map((name) => surfaces.find((one) => one.name === name)!);

/**
 * Their numbers for the shader: `SOIL` and so on are layers, `TILES` the metres a picture shows, `RELIEFS` the heights,
 * `ROUGHS` how dull, `GRAINS` what must not be turned.
 */
export const surfaceNumbers = (names: readonly SurfaceName[]) => {
  const used = surfacesOf(names),
    list = (what: 'metres' | 'relief' | 'rough') => used.map((one) => one[what].toFixed(3)).join(', ');
  return [
    ...names.map((name, layer) => `const ${name.toUpperCase()} = ${layer};`),
    `const TILES = array(${list('metres')});`,
    `const RELIEFS = array(${list('relief')});`,
    `const ROUGHS = array(${list('rough')});`,
    `const GRAINS = array(${used.map(({ grain }) => grain).join(', ')});`,
    '',
  ].join('\n');
};
