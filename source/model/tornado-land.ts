import { tornadoShader, woodRadius } from './tornado';

/** The barn, in heights of the box (1 km): its middle, its turn, half its length and width, its walls and the ridge over them. */
const barn = {
    x: 0.07,
    y: -0.5,
    turn: -0.35,
    long: 0.027,
    wide: 0.012,
    wall: 0.0105,
    ridge: 0.0095,
  } as const,
  road = { x: 0.016, slope: 0.03 } as const,
  roadAt = (y: number) => road.x + road.slope * (y + 1) + 0.006 * Math.sin(9 * y),
  vector = (...values: number[]) => `vec${values.length}f(${values.join(', ')})`;
export const landShader = (wgsl: string) =>
  tornadoShader(
    [
      `const ROAD = ${vector(road.x, road.slope)};`,
      `const BARN = ${vector(barn.long, barn.wide, barn.wall, barn.ridge)};`,
      `const BARN_AT = ${vector(barn.x, barn.y, barn.turn)};`,
      wgsl,
    ].join('\n'),
  );

/** What flies: sheets of the roof, rails of the fence, bales, straw and boards of the barn's walls, by their numbers in the shaders. */
export const pieceKinds = { sheet: 0, rail: 1, bale: 2, straw: 3, board: 4 } as const;
/** What stands: `Thing` of fields/field-tornado.wgsl. */
export const thingKinds = { tree: 0, post: 1, shadow: 2, silo: 3 } as const;
/** Place, kind, width and height, turn, seed. */
type Thing = readonly [
  x: number,
  y: number,
  z: number,
  kind: number,
  wide: number,
  high: number,
  turn: number,
  seed: number,
];
export const thingFloats = 8;

/** An invented farm: always the same. */
export function layLand(): Readonly<{
  pieces: readonly Thing[];
  things: readonly Thing[];
  wood: readonly Thing[];
}> {
  let state = 7;
  const chance = () => (state = (state * 48271) % 2147483647) / 2147483647,
    pieces: Thing[] = [],
    things: Thing[] = [],
    { x, y, turn, long, wide, wall, ridge } = barn,
    /** Along the barn and across it. */
    at = (along: number, across: number): readonly [number, number] => [
      x + along * Math.cos(turn) - across * Math.sin(turn),
      y + along * Math.sin(turn) + across * Math.cos(turn),
    ],
    tree = (left: number, far: number, high: number) => {
      const seed = chance();
      things.push([left, far, 0, thingKinds.tree, high * (0.95 + 0.3 * chance()), high, 0, seed]);
      things.push([left, far, 0, thingKinds.shadow, 0.9 * high, high, 0, seed]);
    };
  const over = 1.03,
    down = 1.06;
  for (const side of [-1, 1]) {
    for (let i = 0; i < 9; i++) {
      for (let k = 0; k < 3; k++) {
        const share = ((k + 0.5) / 3) * down;
        pieces.push([
          ...at((((i + 0.5) / 9) * 2 - 1) * long * over, side * wide * share),
          wall + ridge * (1 - share) + 0.0001,
          pieceKinds.sheet,
          (2 * long * over) / 9,
          (Math.hypot(wide, ridge) * down) / 3,
          turn,
          // The sign says on which of the two slopes it lies.
          side * (0.1 + 0.9 * chance()),
        ]);
      }
    }
  }
  for (const side of [-1, 1]) {
    for (let i = 0; i < 14; i++) {
      pieces.push([
        ...at((((i + 0.5) / 14) * 2 - 1) * long, side * wide),
        wall / 2,
        pieceKinds.board,
        (2 * long) / 14,
        wall,
        turn,
        // Over a half on the far side; the next digit says whether it has a window.
        (side < 0 ? 0.01 : 0.61) + 0.03 * chance() + (i % 2 ? 0 : 0.05),
      ]);
    }
  }
  const post = 0.004,
    fence = (far: number) => roadAt(far) - 0.006;
  for (let k = 0; k < 160; k++) {
    const far = -0.84 + k * post,
      [near, next] = [fence(far), fence(far + post)];
    things.push([near, far, 0, thingKinds.post, 0.00026, 0.0017 + 0.0003 * chance(), 0, chance()]);
    for (const high of [0.0007, 0.0014]) {
      pieces.push([
        (near + next) / 2,
        far + post / 2,
        high,
        pieceKinds.rail,
        Math.hypot(post, next - near),
        0.0003,
        Math.atan2(post, next - near),
        chance(),
      ]);
    }
  }
  for (let k = 0; k < 26; k++) {
    const left = -0.14 + 0.34 * chance(),
      far = -0.76 + 0.5 * chance();
    if (Math.abs(left - roadAt(far)) > 0.015) {
      pieces.push([left, far, 0.0012, pieceKinds.bale, 0.0024, 0.0024, 0, chance()]);
    }
  }
  for (let k = 0; k < 500; k++) {
    const r = 0.6 * Math.sqrt(chance()),
      angle = 2 * Math.PI * chance();
    pieces.push([
      r * Math.cos(angle),
      -0.1 + r * Math.sin(angle),
      0.001,
      pieceKinds.straw,
      0.0012 + 0.002 * chance(),
      0.00025,
      0,
      chance(),
    ]);
  }
  tree(-0.085, -0.66, 0.0155);
  tree(-0.103, -0.645, 0.012);
  tree(-0.16, -0.55, 0.015);
  tree(-0.178, -0.54, 0.011);
  for (let i = 0; i < 9; i++) {
    tree(-0.42 + 0.03 * i + 0.01 * chance(), -0.5 + 0.012 * i, 0.009 + 0.006 * chance());
  }
  for (let i = 0; i < 5; i++) {
    tree(0.14 + 0.022 * i, -0.43 + 0.02 * chance(), 0.01 + 0.005 * chance());
  }
  for (let k = 0; k < 70; k++) {
    const left = -0.95 + 1.9 * chance();
    tree(left, -0.35 + 1.3 * chance(), 0.008 + 0.007 * chance());
  }
  things.push([...at(long + 0.005, 0.004), 0, thingKinds.silo, 0.0055, 0.019, 0, 0.3]);
  // Round its middle, more of them where it begins: from the plain only those are seen.
  const wood = Array.from({ length: 130 }, (): Thing => {
    const r = woodRadius * 0.95 * Math.cbrt(chance()),
      angle = 2 * Math.PI * chance(),
      high = 0.011 + 0.007 * chance();
    return [r * Math.cos(angle), r * Math.sin(angle), 0, thingKinds.tree, 1.1 * high, high, 0, chance()];
  });
  return { pieces, things, wood };
}
