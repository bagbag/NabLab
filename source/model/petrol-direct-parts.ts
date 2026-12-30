/**
 * The petrol's direct injector as a solid body, in the head's frame and head units (model/petrol-parts.ts): seated at the rim under the intake's port, its
 * nozzle at the bore's edge, tilted down across the cylinder as the run takes it (`directInjection.tilt`).
 */
import { machines } from './engine-machine';
import { directInjection } from './injection';
import type { createSolids, Place } from './solid-shapes';

const { cos, sin } = Math,
  { tilt } = directInjection;

/** Where its nozzle is, and which way it sprays. In head units every bore is as wide as the small engine's. */
export const directSpray = {
  at: [-5 * machines.small.bore, 0.012],
  way: [cos(tilt), -sin(tilt)],
} as const;

export function layDirect(
  { turned, within, pipe }: ReturnType<typeof createSolids>,
  of: Readonly<{ brass: number; rubber: number; steel: number }>,
  /** Where the big engine's lines end, as the port injector's do; the small one's leave the picture. */
  floor?: number,
) {
  const [x, y] = directSpray.at,
    back = [-cos(tilt), sin(tilt), 0] as const,
    along = (far: number, z = 0): Place => [x + far * back[0], y + far * back[1], z];
  within({ at: along(0), x: back, y: [sin(tilt), cos(tilt), 0] }, () => {
    // The long thin nose in the head, its seal, the body and the plug of its winding.
    turned([[0, 0], [0, 0.022], [0.04, 0.03], [0.2, 0.03], [0.2, 0.045], [0.45, 0.045], [0.45, 0]], of.steel, { steps: 18 }); // prettier-ignore
    turned(
      [
        [0.1, 0.03],
        [0.1, 0.04],
        [0.13, 0.04],
        [0.13, 0.03],
      ],
      of.brass,
      { steps: 18 },
    );
    turned([[0.45, 0], [0.45, 0.062], [0.68, 0.062], [0.68, 0.038], [0.8, 0.038], [0.8, 0]], of.brass, { steps: 18 }); // prettier-ignore
  });
  // The fuel's line from the rail, and the winding's lead.
  const down = (end: Place, z: number): Place[] =>
    floor === undefined
      ? [end]
      : [
          [-3.8, -2.5, z],
          [-3.8, floor, z],
        ];
  pipe([along(0.78), along(0.98), [-1.55, 0.3, -0.05], [-2.6, 0.12, -0.1], [-3.6, -0.6, -0.15], ...down([-4.2, -2.6, -0.2], -0.2)], 0.022, of.steel, 8); // prettier-ignore
  pipe([along(0.6, -0.05), [-1.2, 0.2, -0.2], [-2.4, 0.05, -0.25], [-3.2, -1.2, -0.25], ...down([-3.4, -2.8, -0.25], -0.25)], 0.018, of.rubber, 8); // prettier-ignore
}
