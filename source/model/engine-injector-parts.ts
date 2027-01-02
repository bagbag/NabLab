/**
 * The injectors that reach into the cylinder, the diesel's and the petrol's direct one, as solid bodies sawn open: the
 * fuel's line from above, its bore full of fuel, and the needle that lifts while it sprays. In the head's frame and head
 * units (model/petrol-parts.ts). The cut face stands a little before the head's, so that the head does not hide it.
 */
import { machines } from './engine-machine';
import { directInjection } from './injection';
import type { createSolids, Place, Point } from './solid-shapes';

const { cos, sin, PI } = Math,
  { tilt } = directInjection,
  /** The direct injector lies flatter than it sprays, as its holes are drilled askew: so it fits below the intake. */
  lies = (11 * PI) / 180,
  /** How far before the cut the injectors' own face stands, and the bore's and the needle's radii. */
  face = 0.066,
  bore = 0.017,
  needle = 0.007;

/** Drawn: a needle lifts some tenths of a millimetre, which nobody would see. */
export const needleLift = 0.022;
/** Where the direct injector's nozzle is, and which way it sprays. In head units every bore is as wide as the small engine's. */
export const directSpray = {
  at: [-5 * machines.small.bore, 0.012],
  way: [cos(tilt), -sin(tilt)],
} as const;

export type Nozzle = Readonly<{
  /** The nozzle's tip, and the way from it up the injector. */
  at: Point;
  back: Point;
}>;
export const nozzleOf = (kind: 'direct' | 'diesel', roof: number): Nozzle =>
  kind === 'direct'
    ? { at: directSpray.at, back: [-cos(lies), sin(lies)] }
    : { at: [0, roof - 0.03], back: [0, 1] };

type Solids = ReturnType<typeof createSolids>;

/** Body, fuel and fuel line of an injector from its nozzle on along `line`, which leaves its far end. */
export function layInjectorBody(
  { turned, within, halfPipe, pipe }: Solids,
  of: Readonly<{ steel: number; brass: number; sawn_steel: number }>,
  { at, back }: Nozzle,
  fuel: number,
  line: readonly Place[],
) {
  within({ at: [at[0], at[1], face], x: [back[0], back[1], 0], y: [back[1], -back[0], 0] }, () => {
    // Half a turned body from 0 to half way round: the half behind its own face.
    const half = (profile: readonly Point[], material: number, ends = material) =>
      turned(profile, material, { from: 0, to: PI, steps: 16, ends });
    half([[0, needle], [0, 0.026], [0.04, 0.034], [0.2, 0.034], [0.2, 0.048], [0.45, 0.048], [0.45, bore], [0.04, bore], [0.02, needle]], of.steel, of.sawn_steel); // prettier-ignore
    half(
      [
        [0.45, bore],
        [0.45, 0.064],
        [0.68, 0.064],
        [0.68, 0.04],
        [0.8, 0.04],
        [0.8, bore],
      ],
      of.brass,
    );
    half(
      [
        [0.02, needle],
        [0.04, bore - 0.001],
        [0.8, bore - 0.001],
        [0.8, needle],
      ],
      fuel,
    );
  });
  const [first, second] = line;
  if (first && second) {
    halfPipe([first, second], bore, 0.026, of.steel, 10);
    halfPipe([first, second], needle, bore, fuel, 10);
    pipe(line.slice(1), 0.022, of.steel, 8);
  }
}
/** The needle, laid along x from the tip, for the group that moves it. */
export function layNeedle({ turned, within }: Solids, of: Readonly<{ bright: number }>) {
  within(
    { at: [0, 0, face] },
    () =>
    turned([[0.004, 0], [0.022, needle], [0.5, needle], [0.5, 0.015], [0.58, 0.015], [0.58, 0]], of.bright, { from: 0, to: PI, steps: 12 }), // prettier-ignore
  );
}

/** The direct injector's line from the rail and its winding's lead, which the small engine's leave the picture with. */
export function layDirect(
  solids: Solids,
  of: Readonly<{ steel: number; brass: number; sawn_steel: number; rubber: number }>,
  roof: number,
  fuel: number,
  /** How far behind the cut they go at x. */
  behind: (x: number) => number,
  /** Where the big engine's lines end, as the port injector's do. */
  floor?: number,
) {
  const nozzle = nozzleOf('direct', roof),
    along = (far: number, z = face): Place => [
      nozzle.at[0] + far * nozzle.back[0],
      nozzle.at[1] + far * nozzle.back[1],
      z,
    ],
    down = (end: Place, z: number): Place[] =>
      floor === undefined
        ? [end]
        : [
            [-3.8, -2.5, z],
            [-3.8, floor, z],
          ];
  const back = (line: readonly Place[]) => line.map(([x, y, z]): Place => [x, y, z - behind(x)]);
  layInjectorBody(solids, of, nozzle, fuel, back([along(0.78), along(0.98), [-1.55, 0.14, 0], [-2.6, 0.02, -0.1], [-3.6, -0.6, -0.15], ...down([-4.2, -2.6, -0.2], -0.2)])); // prettier-ignore
  // The big one's lead runs off to the side: below end its fuel lines in their tank.
  const off: Place = floor === undefined ? [-3.4, -2.8, -0.25] : [-7, -1.8, -0.25];
  solids.pipe(back([along(0.62, 0), [-1.2, 0.04, -0.2], [-2.4, -0.1, -0.25], [-3.2, -1.2, -0.25], off]), 0.018, of.rubber, 8); // prettier-ignore
}
