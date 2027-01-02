/**
 * The two-stroke hot-bulb engine as solid bodies, sawn open in the plane z = 0 (model/solid-shapes.ts), in DECIMETRES of
 * the world: the crankshaft at the origin, the cylinder level and running to the left, the bulb at its end with the
 * blowlamp under it, the crankcase with its air flaps on the right. The room, the load bank, the flywheel, belt and
 * dynamo are the big engine's (model/petrol-parts.ts).
 *
 * The angle here is the DRAWN one: 0 at the top, and it grows the way that the engine runs forwards. Ports and piston are
 * even about the top, so backwards is the same engine with the crank going the other way round.
 */
import { pistonAt } from './engine-crank';
import { hotBulb, sizesOf } from './engine-machine';
import { bulbEngine } from './hot-bulb-engine';
import { offLine } from './off-line';
import {
  driveOf,
  layBank,
  layRoom,
  petrolSawn,
  of,
  by,
  petrolGroups,
  type EngineShape,
} from './petrol-parts';
import type { PetrolShown } from './petrol-shown';
import { createSolids, oblong, round, type Place, type Point } from './solid-shapes';

const { PI, sin, cos, sqrt } = Math,
  { crank, ports } = hotBulb,
  r = 10 * crank.radius,
  long = 10 * crank.rod,
  half = 5 * hotBulb.bore,
  /** From the gudgeon pin to the crown and to the skirt's end: as long as the stroke in all, so that the skirt covers the
   * exhaust port at the top. */
  crownAhead = r,
  skirt = r,
  /** m from the crankshaft to the pin at the top. */
  pinTop = r + long,
  /** How far the crown is from the top, by the crank's angle before the bottom: where a port opens. */
  crownAt = (before: number) => -(pinTop - 10 * pistonAt(crank, PI - before) + crownAhead),
  /** The head's face: the room left over the crown as the exhaust port shuts, less the bulb and its neck, gives the gap
   * over the crown at its top. */
  bulbAcross = 10 * hotBulb.bulb.radius,
  neckWide = 0.2,
  neckLong = 0.45,
  room = (() => {
    const { area } = sizesOf(hotBulb),
      trapped = 1000 * area * (2 * crank.radius - pistonAt(crank, PI - ports.exhaust.before));
    return trapped / (hotBulb.compression - 1);
  })(),
  gap = Math.max(
    0.12,
    (room - (4 / 3) * PI * bulbAcross ** 3 - PI * neckWide ** 2 * neckLong) / (PI * half * half),
  );

/** dm: the walls of the hollow piston, its crown and its skirt. */
const crownThick = 0.3,
  skirtThick = 0.2,
  /** The counterweight's radius, half the web's width at the shaft, and the round about the crank pin. */
  weight = 1.5,
  web = 0.8,
  eye = 0.5,
  /** Half the rod's width. */
  rodHalf = 0.36;

/** Where things are, for the bodies and for what the shader draws about them. x grows to the right, the head is left. */
export const hotBulbAt = {
  half,
  /** The piston's crown at the bottom and at the top. */
  crownLow: -(pinTop - 2 * r + crownAhead),
  crownTop: -(pinTop + crownAhead),
  head: -(pinTop + crownAhead + gap),
  /** The ports' left edges; both reach to `crownLow`. */
  exhaust: crownAt(ports.exhaust.before),
  transfer: crownAt(ports.transfer.before),
  bulb: [-(pinTop + crownAhead + gap + neckLong + bulbAcross), 0] as Point,
  bulbAcross,
  neckWide,
  /** The crankcase's inner radius. */
  around: r + 0.75,
} as const;

/** Where its exhaust pipe ends, and the pot through which it draws. */
export const hotBulbEnds = {
  exhaust: [(hotBulbAt.exhaust + hotBulbAt.crownLow) / 2 - 0.5, 15],
  intake: [1.75, hotBulbAt.around + 1.6],
} as const;

/** The transfer passage, from the crankcase to where it lies level under the cylinder. */
const passage: readonly Point[] = [[-1.3, -1.25], [-2.6, -(half + 1.07)], [-3.4, -(half + 1.17)]]; // prettier-ignore

/** The crank pin and the gudgeon pin at this drawn angle. */
function pins(angle: number) {
  const pin = [-r * cos(angle), r * sin(angle)] as const,
    high = r * cos(angle) + sqrt(long * long - (r * sin(angle)) ** 2);
  return { pin, high };
}

/** The air flaps, in dm: the underside of their seat, the seat's blocks with a slit between each two, and under each slit
 * a spring leaf: where its hinge is, how long and thick it is, and how far it turns at most. */
const flaps = {
  seat: hotBulbAt.around + 0.12,
  tall: 0.1,
  blocks: [[-0.62, -0.42], [-0.1, 0.1], [0.42, 0.62]],
  hinges: [-0.48, 0.04],
  long: 0.44,
  thick: 0.05,
  turns: 0.36,
} as const; // prettier-ignore
/**
 * How far the flaps stand open, 0 to 1, by the kg/s through them. A leaf lifts as the pressure on it, and what passes goes
 * as the gap and the root of that pressure, so its lift goes as the flow to the power of 2/3. The flow that lifts it
 * fully is set, and so is how far it stands off as soon as anything passes: two cells of the gas's grid.
 */
export const flapsOpen = ({ blur, bulb }: Pick<PetrolShown, 'blur' | 'bulb'>) => {
  const through = bulb?.flap ?? 0;
  return blur > 0.5 ? 1 : through > 1e-3 ? 0.4 + 0.6 * Math.min(1, through / 0.2) ** (2 / 3) : 0;
};

/** `Placed` for each of the petrol's groups (model/petrol-parts.ts) as this engine uses them. */
export function hotBulbPlaces(
  shape: EngineShape,
  shown: Pick<PetrolShown, 'angle' | 'turned' | 'flywheel' | 'blur' | 'bulb'>,
) {
  const { angle, turned, flywheel } = shown,
    { pin, high } = pins(angle),
    leaf = -flaps.turns * flapsOpen(shown),
    drive = driveOf(shape, flywheel),
    spun = (turned * drive.radius) / drive.pulley,
    { p: lace, out } = drive.at(-turned * drive.radius, drive.thick),
    places = new Float32Array(4 * petrolGroups.length),
    put = (group: number, x: number, y: number, u: number, v: number) => places.set([x, y, u, v], 4 * group);
  put(by.fixed, 0, 0, 1, 0);
  put(by.piston, -high, 0, 1, 0);
  put(by.rod, -high, 0, (pin[0] + high) / long, pin[1] / long);
  put(by.crank, 0, 0, pin[0] / r, pin[1] / r);
  put(by.dynamo, drive.x, drive.y, sin(spun), cos(spun));
  put(by.lace, lace[0], lace[1], -out[1], out[0]);
  [by.flap, by.push].forEach((group, k) => put(group, flaps.hinges[k]!, flaps.seat, cos(leaf), sin(leaf)));
  return places;
}

export function layHotBulb(shape: EngineShape) {
  const solids = createSolids(petrolSawn),
    { plate, turned, within, pipe, halfPipe, nut } = solids,
    { head, exhaust, transfer, crownLow, bulb, around } = hotBulbAt,
    liner = half + 0.16,
    jacket = half + 0.55,
    body = half + 0.72,
    deep = 1.1,
    mouth = -3.0,
    steel = of.steel,
    paint = of.bed,
    flat = (path: readonly Point[], z = 0): Place[] => path.map(([x, y]) => [x, y, z]),
    spun = (at: Place, profile: readonly Point[], material: number, steps = 32) =>
      within({ at, x: [0, 0, 1], y: [0, 1, 0] }, () => turned(profile, material, { steps })),
    /** Round an upright axis. */
    upright = (at: Place, profile: readonly Point[], material: number, steps = 32) =>
      within({ at, x: [0, 1, 0], y: [1, 0, 0] }, () => turned(profile, material, { steps }));

  solids.within({ cut: 0 }, layEngine);
  layRoom(solids, true);
  layBank(solids, shape);
  return solids.done();

  function layEngine() {
    // ---- The cylinder: its liner sawn, water round it, the casting outside; open where the ports are.
    for (const side of [1, -1]) {
      const port = side > 0 ? [exhaust, crownLow] : [transfer, crownLow];
      for (const [a, b] of [
        [head, port[0]!],
        [port[1]!, mouth],
      ] as const) {
        plate(oblong(a, b, side * half, side * liner), -deep, 0, of.iron);
        plate(oblong(a, b, side * jacket, side * body), -deep - 0.1, 0, paint, { bevel: 0.05 });
        plate(oblong(a, b, side * liner, side * jacket), -deep, -0.5, of.inside);
      }
      // The walls of the port's duct, through jacket and casting.
      for (const x of [port[0]! - 0.09, port[1]!]) {
        plate(oblong(x, x + 0.09, side * half, side * (body + 0.02)), -0.75, 0, of.iron);
      }
      for (const x of [head + 0.25, mouth - 0.3]) {
        nut([x, side * body, -0.35], [0, side, 0], 0.11, steel);
      }
    }
    // The back of the bore, which one sees past the piston.
    plate(oblong(head, mouth, -liner, liner), -deep - 0.1, -deep, of.inside);

    // ---- The head: a cooled slab with the neck through it, and the bulb before it.
    for (const side of [1, -1]) {
      plate(
        [[head - 0.45, side * neckWide], [head, side * neckWide], [head, side * body], [head - 0.45, side * body]], // prettier-ignore
        -deep - 0.1,
        0,
        paint,
        { holes: [oblong(head - 0.33, head - 0.1, side * 0.55, side * jacket, 0.07)] },
      );
      plate(oblong(head - 0.33, head - 0.1, side * 0.55, side * jacket), -0.8, -0.4, of.inside);
      nut([head - 0.45, side * (body - 0.3), -0.3], [-1, 0, 0], 0.14, steel);
    }
    // The bulb: a thick shell of iron, sawn through, open into the neck.
    const [bx, byy] = bulb,
      outer = bulbAcross + 0.28,
      open = Math.asin(neckWide / bulbAcross),
      openOuter = Math.asin((neckWide + 0.16) / outer),
      shell: Point[] = [
        ...round(bx, byy, outer, 40, openOuter, 2 * PI - openOuter),
        [head - 0.45, byy - neckWide - 0.16],
        [head - 0.45, byy - neckWide],
        ...round(bx, byy, bulbAcross, 36, 2 * PI - open, open),
        [head - 0.45, byy + neckWide],
        [head - 0.45, byy + neckWide + 0.16],
      ];
    plate(shell, -0.14, 0, of.hotbulb);
    within({ at: [bx, byy, 0], x: [0, 0, -1], y: [0, 1, 0] }, () => {
      // Behind the cut the bulb goes on as a half shell.
      turned(
        Array.from({ length: 13 }, (_, k): Point => [outer * sin((PI * k) / 24), outer * cos((PI * k) / 24)]),
        of.hotbulb,
        { from: 0, to: 2 * PI, steps: 40 },
      );
    });

    // ---- The injector from above into the bulb, and its pipe from the pump at the crankshaft.
    upright([bx, byy + bulbAcross - 0.05, 0], [[0, 0], [0, 0.05], [0.14, 0.11], [0.75, 0.11], [0.75, 0.17], [1.02, 0.17], [1.02, 0]], of.brass, 20); // prettier-ignore
    pipe(
      [[bx, byy + bulbAcross + 0.97, 0], [bx + 0.15, 2.45, -0.15], [bx + 0.9, 2.65, -0.93], [-3.2, 2.65, -0.93], [-1.9, 2.4, -0.93], [-1.3, 1.9, -0.6]], // prettier-ignore
      0.055,
      of.copper,
      10,
    );
    // The pump on the crankcase.
    plate(oblong(-1.75, -0.95, 1.55, 2.15, 0.1), -0.85, -0.35, of.brass, { bevel: 0.05 });

    // ---- The blowlamp: a brass tank on a bracket, its burner slanting up under the bulb.
    const lamp: Place = [bx - 1.35, -3.6, 0.15];
    upright(lamp, [[0, 0], [0, 0.55], [0.08, 0.62], [0.9, 0.62], [1.02, 0.45], [1.08, 0.2], [1.2, 0.16], [1.2, 0]], of.brass, 36); // prettier-ignore
    pipe([[lamp[0], lamp[1] + 1.15, 0.15], [lamp[0] + 0.12, lamp[1] + 1.55, 0.12], [bx - 0.62, -1.62, 0.08]], 0.09, of.brass, 12); // prettier-ignore
    halfPipe(
      flat(
        [
          [bx - 0.76, -1.82],
          [bx - 0.42, -1.33],
        ],
        0.1,
      ),
      0.13,
      0.2,
      steel,
      16,
    );
    pipe(flat([[lamp[0] - 0.55, lamp[1] + 0.3], [lamp[0] - 0.95, lamp[1] + 0.5], [lamp[0] - 0.95, lamp[1] + 0.95], [lamp[0] - 0.35, lamp[1] + 1.05]], 0.15), 0.05, steel, 8); // prettier-ignore
    plate(oblong(lamp[0] - 0.7, lamp[0] + 0.7, lamp[1] - 0.16, lamp[1], 0.03), -0.6, 0.8, steel);
    // Its stand: a post on a cast foot on the floor.
    pipe([[lamp[0], lamp[1] - 0.14, -0.1], [lamp[0], -10.8, -0.1]], 0.16, steel, 14); // prettier-ignore
    upright([lamp[0], -11, -0.1], [[0, 0], [0, 0.95], [0.12, 0.95], [0.3, 0.3], [0.5, 0.2], [0.5, 0]], of.iron, 36); // prettier-ignore

    // ---- The exhaust: a wide pipe from the port upward, out of the picture.
    const ex = (exhaust + crownLow) / 2,
      wide = (crownLow - exhaust) / 2,
      pipeWide = shape.chosen.width * (wide + 0.25);
    halfPipe(flat([[ex, body + 0.1], [ex, body + 0.7], [ex + 0.05, 4.2], [ex - 0.3, 5.1], [ex - 0.5, 6.4], hotBulbEnds.exhaust]), pipeWide, pipeWide + 0.15, of.rust, 26); // prettier-ignore
    for (const side of [-1, 1]) {
      const [a, b] = [ex + side * pipeWide, ex + side * (pipeWide + 0.3)];
      plate(oblong(Math.min(a, b), Math.max(a, b), body, body + 0.2), -0.9, -0.02, of.iron);
    }

    // ---- The transfer passage: from the crankcase under the cylinder to the port in its floor.
    const tx = (transfer + crownLow) / 2,
      through = (crownLow - transfer) / 2,
      under = -(body + 0.45);

    // ---- The crankcase: round about the crank, shut to the air but for the flaps on top.
    const lean = Math.asin(half / around),
      hollow: Point[] = [[mouth, half], ...round(0, 0, around, 56, PI - lean, -PI + lean), [mouth, -half]],
      far = around + 0.42,
      /** From straight up to the sides of the opening for the flaps, at a radius. */
      slit = (radius: number) => Math.asin(0.55 / radius),
      /** The transfer passage goes through the casting: its two sides, from the crankcase out. */
      [from, to] = [passage[0]!, passage[1]!],
      way = Math.hypot(to[0] - from[0], to[1] - from[1]),
      side = (off: number) => {
        const [u, v] = [(to[0] - from[0]) / way, (to[1] - from[1]) / way],
          [x, y] = [from[0] - v * off, from[1] + u * off],
          along = x * u + y * v,
          reach = sqrt(around * around - (x * v - y * u) ** 2) - along;
        return [
          [x + u * reach, y + v * reach],
          [x + u * way, y + v * way],
        ] as [Point, Point];
      },
      [low, high] = [side(through + 0.04), side(-through - 0.04)].toSorted(([a], [b]) => a[1] - b[1]) as [
        [Point, Point],
        [Point, Point],
      ],
      wall: Point[] = [
        [mouth, body],
        [-1.9, body + 0.45],
        ...round(0, 0, around + 0.42, 40, (2 * PI) / 3, -(2 * PI) / 3),
        [-1.9, -body - 0.45],
        [mouth, -body],
      ];
    // Sawn, it is three pieces: between them are the bore, the opening for the flaps and the passage.
    for (const piece of [
      [[mouth, body], [-1.9, body + 0.45], ...round(0, 0, far, 12, (2 * PI) / 3, PI / 2 + slit(far)), ...round(0, 0, around, 16, PI / 2 + slit(around), PI - lean), [mouth, half]], // prettier-ignore
      [...round(0, 0, far, 40, PI / 2 - slit(far), -(2 * PI) / 3), [-1.9, -body - 0.45], low[1], ...round(0, 0, around, 48, Math.atan2(low[0][1], low[0][0]), PI / 2 - slit(around))], // prettier-ignore
      [[mouth, -half], [-sqrt(around * around - half * half), -half], high[0], high[1], [mouth, -body]],
    ] as Point[][]) {
      plate(piece, -1.0, 0, paint, { bevel: 0.03 });
    }
    // Through the casting, too, the passage is round.
    halfPipe(flat([side(0)[0], [-2.6, under + 0.1], [-3.4, under], [tx + 0.7, under], [tx + 0.12, under + 0.2], [tx, -half - 0.01]]), through + 0.03, through + 0.19, paint, 22); // prettier-ignore
    plate(hollow, -1.1, -1.0, of.inside);
    plate(wall, -1.24, -1.12, paint, { bevel: 0.05 });
    for (const a of [0.2, 1.25, -0.5, -1.25, -2]) {
      nut([(around + 0.21) * cos(a), (around + 0.21) * sin(a), 0], [0, 0, 1], 0.12, steel);
    }
    // The air flaps.
    const { seat } = flaps;
    for (const [a, b] of flaps.blocks) {
      plate(oblong(a, b, seat, seat + flaps.tall), -0.9, -0.01, of.iron);
    }
    for (const group of [by.flap, by.push]) {
      within({ group }, () => plate(oblong(0, flaps.long, -flaps.thick, 0), -0.85, -0.02, of.bright));
    }
    // Over them the box, the pipe and the filter's pot.
    for (const side of [-1, 1]) {
      const wall_: Point[] = [[0.52, seat + 0.1], [0.75, seat + 0.1], [0.75, around + 1.1], [0.46, around + 1.1], [0.46, around + 0.95], [0.52, around + 0.95]]; // prettier-ignore
      plate(side > 0 ? wall_ : wall_.map(([x, y]): Point => [-x, y]).toReversed(), -0.95, 0, paint, { bevel: 0.04 }); // prettier-ignore
    }
    plate(oblong(-0.55, 0.55, seat + 0.1, around + 0.97), -0.95, -0.85, of.inside);
    halfPipe(flat([[0, around + 0.95], [0.1, around + 1.5], [0.7, around + 1.9], [1.35, around + 2.1]]), 0.46, 0.56, paint, 24); // prettier-ignore
    upright([...hotBulbEnds.intake, -0.3], [[0, 0], [0, 0.75], [0.15, 0.85], [1.6, 0.85], [1.75, 0.95], [1.9, 0.9], [2.1, 0.3], [2.25, 0.1], [2.25, 0]], of.iron, 40); // prettier-ignore

    // ---- What moves: piston, rod and crank.
    within({ group: by.piston }, () => {
      const front = -crownAhead,
      back = skirt,
      rim = half - 0.012,
      // The nose on the crown, below: it throws what comes through the transfer port up toward the head.
      nose: Point[] = [[front, -0.3], [front - 0.3, -0.48], [front - 0.3, -0.68], [front, -0.82]]; // prettier-ignore
      plate(
        [[front, rim], [front, -0.3], ...nose.slice(1), [front, -rim], [back, -rim], [back, -rim + skirtThick], [front + crownThick, -rim + skirtThick], [front + crownThick, rim - skirtThick], [back, rim - skirtThick], [back, rim]], // prettier-ignore
        -0.25,
        0,
        of.bare,
      );
      within({ x: [0, 0, -1], y: [0, 1, 0] }, () => {
        // Behind the cut the piston is round.
      });
      for (const x of [front + 0.16, front + 0.34, front + 0.52]) {
        for (const side of [1, -1]) {
          plate(oblong(x, x + 0.08, side * (rim - 0.1), side * (half - 0.001)), -0.25, 0.003, of.bright);
        }
      }
      plate(
        oblong(front + crownThick, back - 0.05, -rim + skirtThick, rim - skirtThick),
        -0.9,
        -0.62,
        of.inside,
      );
      spun(
        [0, 0, 0],
        [
          [-0.6, 0],
          [-0.6, 0.3],
          [0.05, 0.3],
          [0.05, 0],
        ],
        of.bright,
        24,
      );
    });
    within({ group: by.rod }, () => {
      plate(
        [...round(0, 0, 0.42, 16, PI / 2, (3 * PI) / 2), [long - 0.4, -0.36], ...round(long, 0, 0.55, 20, -PI / 2 - 0.6, PI / 2 + 0.6), [long - 0.4, 0.36]], // prettier-ignore
        0.06,
        0.3,
        of.forged,
        { bevel: 0.05 },
      );
      nut([0, 0, 0.3], [0, 0, 1], 0.16, steel);
      nut([long, 0, 0.3], [0, 0, 1], 0.2, steel);
    });
    within({ group: by.crank }, () => {
      // Web and counterweight, behind the rod; the shaft goes back to the flywheel.
      plate(
        [...round(r, 0, eye, 20, -PI / 2, PI / 2), [0, web], ...round(0, 0, weight, 28, (2 * PI) / 3, (4 * PI) / 3), [0, -web]], // prettier-ignore
        -0.34,
        // No gas shows before it.
        0.02,
        of.forged,
        { bevel: 0.06 },
      );
      spun(
        [r, 0, 0],
        [
          [-0.1, 0],
          [-0.1, 0.34],
          [0.34, 0.34],
          [0.34, 0],
        ],
        of.bright,
        24,
      );
      spun(
        [0, 0, 0],
        [
          [-1.3, 0],
          [-1.3, 0.55],
          [-0.4, 0.55],
          [-0.4, 0],
        ],
        steel,
        28,
      );
    });

    // ---- The bed: two girders on a plinth of concrete.
    plate(oblong(-6.2, 2.6, -5.9, -5.2, 0.08), -1.4, 0.3, paint, { bevel: 0.1 });
    for (const x of [-4.4, 0]) {
      plate([[x - 0.9, -5.2], [x + 0.9, -5.2], [x + 0.55, -2.6], [x - 0.55, -2.6]], -1.3, -1.12, paint, { bevel: 0.08 }); // prettier-ignore
    }
    plate(oblong(-6.8, 3.2, -11, -5.9, 0.1), -2.0, 0.6, of.concrete, { bevel: 0.14 });
    for (const x of [-5.4, -1.8, 1.8]) {
      nut([x, -5.2, -0.3], [0, 1, 0], 0.2, steel);
    }
  }
}

/** Where the injector's tip is, and which way it sprays. */
export const hotBulbSpray = { at: [hotBulbAt.bulb[0], bulbAcross - 0.05], way: [0, -1] } as const;

/** Where its fire starts: low on the bulb's wall, where the spray lands and its fuel lies. */
export const hotBulbKindles = [hotBulbAt.bulb[0], 0.1 - bulbAcross] as const;

/** The piston's crown at this angle of the crank, and how far the nose on it stands out. */
export const hotBulbCrown = (angle: number) => -(pins(angle).high + crownAhead);

/** The grid of its gas (runtime/petrol-flow.ts): from the bulb to the crankcase, up into the exhaust and the intake. */
export const hotBulbGrid = { size: [480, 256], low: [-10.2, -2.75], cell: 0.031, dense: 240 } as const;
const gridTop = hotBulbGrid.low[1] + hotBulbGrid.size[1] * hotBulbGrid.cell;
/** Where the gas of the drawn exhaust leaves the grid: head units (dm) up. */
const sinks = gridTop - 0.45;
/** m of exhaust that the cut shows: up from the bore to there. */
export const hotBulbDrawn = (sinks - half) / 10;

const box = (x: number, y: number, left: number, right: number, low: number, high: number) =>
  Math.max(left - x, x - right, low - y, y - high);

/** The still walls round the gas in the cut: to them, below 0 where gas can be. */
export function hotBulbWalls(wider = 1) {
  const { head, exhaust, transfer, crownLow, bulb, around } = hotBulbAt,
    body = half + 0.72,
    [ex, tx] = [(exhaust + crownLow) / 2, (transfer + crownLow) / 2],
    [wide, through] = [(crownLow - exhaust) / 2, (crownLow - transfer) / 2],
    under = -(body + 0.45),
    pipe = offLine([[ex, body], [ex, body + 0.7], [ex + 0.05, 5.6]]), // prettier-ignore
    transferred = offLine([...passage, [tx + 0.7, under], [tx + 0.12, under + 0.2], [tx, -body + 0.1]]), // prettier-ignore
    intake = offLine([[0, around + 0.9], [0.1, around + 1.5], [0.7, around + 1.9], [1.9, around + 2.1]]); // prettier-ignore
  return (x: number, y: number) =>
    Math.min(
      // Bore, crankcase, bulb and neck.
      box(x, y, head, -1, -half, half),
      Math.hypot(x, y) - around,
      Math.hypot(x - bulb[0], y - bulb[1]) - bulbAcross,
      box(x, y, bulb[0], head + 0.05, -neckWide, neckWide),
      // The exhaust's port and pipe.
      box(x, y, exhaust, crownLow, 0, body + 0.1),
      Math.max(pipe(x, y) - wider * (wide + 0.22), body - y), // prettier-ignore
      // The transfer passage and its port.
      box(x, y, transfer, crownLow, -body, 0),
      transferred(x, y) - (through + 0.04), // prettier-ignore
      // The intake: the box over the flaps, without their seat's blocks, and the pipe to the filter.
      Math.max(
        box(x, y, -0.5, 0.5, around - 0.15, around + 0.95),
        ...flaps.blocks.map(([from, to]) => -box(x, y, from, to, flaps.seat, flaps.seat + flaps.tall)),
      ),
      intake(x, y) - 0.44, // prettier-ignore
    );
}

/** What the shader draws about the bulb: its place, where the lamp's burner ends, and K at which the fuel boils. */
export const hotBulbWords = [
  `const HOT_AT = vec3f(${hotBulbAt.bulb[0].toFixed(3)}, ${hotBulbAt.bulb[1].toFixed(3)}, 0.0);`,
  `const HOT_R = ${(hotBulbAt.bulbAcross + 0.28).toFixed(3)};`,
  `const BURNER = vec3f(${(hotBulbAt.bulb[0] - 0.42).toFixed(3)}, -1.33, 0.1);`,
  `const HOT_BOILS = ${bulbEngine.fuel.boils}.0;`,
  // For the gas: the bore, the head, the ports' left edges, the piston's skirt, the crankcase and the pipes' ends.
  `const HB_HALF = ${half.toFixed(3)}; const HB_HEAD = ${hotBulbAt.head.toFixed(3)}; const HB_LOW = ${hotBulbAt.crownLow.toFixed(3)};`,
  `const HB_EX = ${hotBulbAt.exhaust.toFixed(3)}; const HB_LONG = ${(crownAhead + skirt).toFixed(3)}; const HB_AROUND = ${hotBulbAt.around.toFixed(3)};`,
  `const HB_SINK = ${sinks.toFixed(3)}; const HB_FROM = vec2f(1.0, ${(hotBulbAt.around + 1.55).toFixed(3)}); const HB_NECK = ${neckWide.toFixed(3)};`,
  `const HB_SEAT = ${flaps.seat.toFixed(3)}; const HB_HINGES = vec2f(${flaps.hinges.join(', ')}); const HB_LEAF = vec2f(${flaps.long}, ${flaps.thick}); const HB_TURNS = ${flaps.turns};`,
  `const HB_CROWN = ${crownThick}; const HB_SKIRT = ${skirtThick};`,
  `const HB_CRANK = ${r.toFixed(3)}; const HB_WEIGHT = ${weight.toFixed(3)}; const HB_WEB = ${web.toFixed(3)}; const HB_EYE = ${eye.toFixed(3)}; const HB_ROD = ${rodHalf};`,
].join('\n');
