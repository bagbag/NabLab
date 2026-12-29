import { locoRods, type LocoUnit } from './loco-gear';
import { castTop, mouth } from './loco-rooms';
import { locoSizes } from './loco-sizes';
import { frontUnit, G, locoCarrying, M } from './loco-stuff';
import {
  band,
  bent,
  oblong,
  pairs,
  round,
  triples,
  type Place,
  type Point,
  type Solids,
} from './solid-shapes';

/**
 * What runs: frames, wheels, and for each of both units its rods, valve gear and cylinders. The near cylinders are sawn along
 * their own middle. From the wheels toward the eye every rod has a lane of its own, given from the cylinder's middle.
 */
const { PI } = Math,
  { wheels, axles, axis, stroke, rail, valve, clearance } = locoSizes,
  crank = stroke / 2,
  mixed = (a: number, b: number, t: number) => a + (b - a) * t,
  far = { from: PI, to: 2 * PI },
  upright = { x: [0, 1, 0] as Place, y: [1, 0, 0] as Place },
  across = { x: [0, 0, 1] as Place, y: [0, 1, 0] as Place },
  /** Turned round a line toward the eye. */
  facing = { x: [0, 0, 1] as Place, y: [1, 0, 0] as Place },
  /** The frame's bars lie between these, on both sides. */
  bars = [0.49, 0.61] as const,
  coupled = 0.93,
  lane = { arm: 0.075, bracket: 0.08, lever: 0.137, link: 0.177, hanger: 0.212, lift: 0.247 },
  /** What is seen on a pipe's bore. */
  OF = { live: M.LIVE, receiver: M.BETWEEN, exhaust: M.SPENT },
  drum = (a: number, b: number, inner: number, outer: number) =>
    pairs(a, inner, b, inner, b, outer, a, outer);

/** The tire with its flange, on the inner side. */
const tire = (r: number) =>
  pairs(
    -0.065,
    r - 0.07,
    0.065,
    r - 0.07,
    0.07,
    r - 0.064,
    0.07,
    r - 0.012,
    0.062,
    r - 0.004,
    -0.03,
    r,
    -0.042,
    r + 0.008,
    -0.05,
    r + 0.026,
    -0.06,
    r + 0.028,
    -0.068,
    r + 0.018,
    -0.068,
    r - 0.064,
  );
/** A cast wheel with spokes; a driven one has its crank's boss at angle 0 and its weight over against it. */
function wheel(s: Solids, r: number, spokes: number, side: number, weight = 0) {
  const { plate, turned, swept, within } = s;
  // Seen from outside: this frame's x runs along the axle to the outside.
  within({ x: [0, 0, side], y: [1, 0, 0] }, () => {
    turned(tire(r), M.TREAD, { steps: 64 });
    turned(
      pairs(
        -0.05,
        r - 0.13,
        0.05,
        r - 0.13,
        0.058,
        r - 0.12,
        0.058,
        r - 0.072,
        -0.058,
        r - 0.072,
        -0.058,
        r - 0.12,
      ),
      M.PAINTED,
      { steps: 56 },
    );
    turned(
      pairs(
        -0.09,
        0,
        0.1,
        0,
        0.1,
        0.075,
        0.094,
        0.08,
        0.094,
        0.115,
        0.085,
        0.13,
        0.03,
        0.15,
        -0.03,
        0.15,
        -0.08,
        0.13,
        -0.09,
        0.12,
      ),
      M.PAINTED,
      { steps: 28 },
    );
    turned(pairs(0.1, 0, 0.108, 0, 0.108, 0.07, 0.1, 0.075), M.STEEL, { steps: 24 });
  });
  for (let k = 0; k < spokes; k++) {
    const a = (2 * PI * (k + 0.5)) / spokes,
      at = (d: number, z: number): Place => [d * Math.cos(a), d * Math.sin(a), z * side],
      oval = round(0, 0, 1, 8).map(([x, y]): Point => [0.027 * x, 0.038 * y]);
    swept([at(0.11, 0.012), at(r - 0.115, 0)], oval, M.PAINTED, false);
  }
  if (weight) {
    const rim = round(0, 0, r - 0.1, 16, PI - weight, PI + weight),
      [back, front] = side > 0 ? [-0.045, 0.062] : [-0.062, 0.045];
    plate(rim, back, front, M.PAINTED, {
      bevel: 0.01,
    });
    plate(
      [...round(0, 0, 0.15, 10, PI / 2 + 0.2, 1.5 * PI - 0.2), ...round(crank, 0, 0.12, 10, -PI / 2, PI / 2)],
      side > 0 ? 0 : -0.1,
      side > 0 ? 0.1 : 0,
      M.PAINTED,
      { bevel: 0.01 },
    );
  }
}
/** A carrying wheel, a plain dished disc. */
function disc(s: Solids, r: number, side: number) {
  s.within({ x: [0, 0, side], y: [1, 0, 0] }, () => {
    s.turned(tire(r), M.TREAD, { steps: 48 });
    s.turned(
      pairs(
        -0.09,
        0,
        0.1,
        0,
        0.1,
        0.085,
        0.07,
        0.1,
        0.02,
        0.13,
        -0.005,
        0.6 * r,
        0.03,
        r - 0.085,
        0.045,
        r - 0.069,
        -0.05,
        r - 0.069,
        -0.04,
        r - 0.09,
        -0.04,
        0.6 * r,
        -0.03,
        0.12,
        -0.09,
        0.1,
      ),
      M.PAINTED,
      { steps: 36 },
    );
  });
}
/** A forged rod between two pins, `long` apart, lying along x: its shaft fluted, its ends round with brass in them. */
export function rod(
  s: Solids,
  long: number,
  wide: number,
  thick: number,
  a: number,
  b: number,
  { brass = true, flute = long > 0.6 && wide > 0.03 } = {},
) {
  const { plate, turned, within } = s,
    open = (r: number) => Math.atan2(wide, Math.sqrt(Math.max(1e-4, r * r - wide * wide)));
  plate(
    [
      ...round(0, 0, a, 14, open(a), 2 * PI - open(a)),
      ...round(long, 0, b, 14, PI + open(b), 3 * PI - open(b)),
    ],
    -thick / 2,
    thick / 2,
    M.STEEL,
    { bevel: Math.min(0.009, thick / 4) },
  );
  if (flute) {
    // The flute is a sunk band: two lips stand up beside it.
    const [from, to] = [1.5 * a, long - 1.5 * b];
    plate(oblong(from, to, -wide * 0.55, wide * 0.55), thick / 2 - 0.002, thick / 2 + 0.0015, M.FORGED, {
      back: false,
    });
    for (const [low, high] of [
      [-0.98, -0.55],
      [0.55, 0.98],
    ]) {
      plate(oblong(from, to, wide * low, wide * high), thick / 2 - 0.002, thick / 2 + 0.01, M.STEEL, {
        bevel: 0.003,
        back: false,
      });
    }
  }
  for (const [x, r] of [
    [0, a],
    [long, b],
  ] as const) {
    within({ at: [x, 0, 0], ...facing }, () => {
      if (brass) {
        turned(
          pairs(
            thick / 2 - 0.002,
            r * 0.48,
            thick / 2 + 0.01,
            r * 0.5,
            thick / 2 + 0.01,
            r * 0.72,
            thick / 2 - 0.002,
            r * 0.76,
          ),
          M.BRASS,
          { steps: 20 },
        );
      }
      turned(
        pairs(
          -thick / 2 - 0.01,
          0,
          thick / 2 + 0.016,
          0,
          thick / 2 + 0.018,
          r * 0.4,
          thick / 2 + 0.01,
          r * 0.52,
          -thick / 2 - 0.01,
          r * 0.5,
        ),
        M.STEEL,
        { steps: 20 },
      );
    });
    if (r > 0.08) {
      // Oil cup on top.
      within({ at: [x, r - 0.004, 0], ...upright }, () =>
        turned(pairs(0, 0, 0.034, 0, 0.034, 0.018, 0.006, 0.022, 0, 0.024), M.BRASS, { steps: 10 }),
      );
    }
  }
}
const spindle = (s: Solids, r: number) => s.pipe(triples(0, 0, -rail, 0, 0, rail), r, M.FORGED, 14, false);

/** One unit's wheels, rods, gear and cylinders. */
function unit(s: Solids, which: LocoUnit) {
  const { plate, turned, pipe, within, nut } = s,
    its = locoSizes[which],
    { cylinder, z, behind, valve: chest } = its,
    rods = locoRods(which),
    { main, hang, share, stem, shaft } = rods,
    by = (group: number, at: Place, work: () => void) =>
      within({ group: group + (which === 'front' ? frontUnit : 0), at }, work),
    driven = axles[which],
    apart = driven[1] - driven[0],
    middle = main + locoSizes.mainRod,
    half = stroke / 2 + locoSizes.piston / 2 + clearance,
    bore = its.bore / 2,
    port = valve.bore / 2;

  // ---- Wheels
  driven.forEach((_, k) =>
    by(G.DRIVES + k, [0, 0, 0], () => {
      const heavy = k ? 0.62 : 0.95;
      within({ at: [0, 0, rail] }, () => wheel(s, wheels.driver, 15, 1, heavy));
      // The far side's crank is a quarter turn ahead.
      within({ at: [0, 0, -rail], x: [0, -1, 0], y: [1, 0, 0] }, () => {
        wheel(s, wheels.driver, 15, -1, heavy);
        pipe(triples(crank, 0, -0.09, crank, 0, k ? -0.24 : -0.42), 0.055, M.STEEL, 12);
      });
      spindle(s, 0.1);
      within({ at: [crank, 0, 0], ...facing }, () => {
        const end = k ? coupled + 0.055 : z + lane.arm + 0.02;
        turned(pairs(rail + 0.09, 0, end, 0, end, 0.035, end - 0.012, 0.055, rail + 0.09, 0.055), M.STEEL, {
          steps: 18,
        });
      });
      if (!k) {
        // The arm outside the main rod holds the eccentric's pin, a quarter turn ahead less the slant of its rod.
        const a = PI / 2 - rods.slant,
          eccentric: Point = [rods.throws * Math.cos(a), -rods.throws * Math.sin(a)];
        within({ at: [0, 0, z + lane.arm] }, () => {
          plate(
            band(
              [[crank + 0.05, 0.014], [crank, 0], eccentric, [eccentric[0] - 0.03, eccentric[1] - 0.03]],
              0.09,
            ),
            -0.018,
            0.018,
            M.STEEL,
            { bevel: 0.006 },
          );
          pipe(
            [
              [...eccentric, 0],
              [...eccentric, lane.link - lane.arm + 0.03],
            ],
            0.026,
            M.STEEL,
            12,
          );
        });
      }
    }),
  );
  for (const [group, side] of [
    [G.COUPLES, 1],
    [G.FAR_COUPLES, -1],
  ] as const) {
    by(group, [0, 0, coupled * side], () => {
      rod(s, apart, 0.05, 0.06, 0.115, 0.105);
      within({ at: [apart, 0, 0] }, () => rod(s, apart, 0.05, 0.056, 0.1, 0.1));
    });
  }
  for (const [group, side] of [
    [G.PUSHES, 1],
    [G.FAR_PUSHES, -1],
  ] as const) {
    by(group, [0, 0, z * side], () => rod(s, locoSizes.mainRod, 0.062, 0.07, 0.135, 0.085));
  }

  // ---- Crosshead, its rod and piston; on the near side the arm that works the combination lever
  for (const [group, side] of [
    [G.CROSSES, 1],
    [G.FAR_CROSSES, -1],
  ] as const) {
    by(group, [0, 0, z * side], () => {
      const head = pairs(
        -0.19,
        0.15,
        -0.15,
        -0.09,
        -0.08,
        -0.13,
        0.09,
        -0.13,
        0.17,
        -0.06,
        0.17,
        0.06,
        0.2,
        0.15,
      );
      for (const e of [-1, 1]) {
        plate(head, e * 0.066 - 0.018, e * 0.066 + 0.018, M.STEEL, {
          bevel: 0.006,
          holes: [round(0, 0, 0.045, 14)],
        });
      }
      plate(oblong(0.1, 0.24, -0.08, 0.08, 0.02), -0.05, 0.05, M.STEEL, { bevel: 0.01 });
      plate(oblong(-0.22, 0.22, 0.14, 0.186), -0.088, 0.088, M.STEEL, { bevel: 0.006 });
      plate(oblong(-0.21, 0.21, 0.184, 0.198), -0.08, 0.08, M.BRASS);
      within(facing, () =>
        turned(pairs(-0.09, 0, 0.09, 0, 0.09, 0.035, 0.078, 0.052, -0.09, 0.052), M.STEEL, { steps: 18 }),
      );
      pipe(triples(0.2, 0, 0, side > 0 ? behind + 0.12 : 1, 0, 0), locoSizes.pistonRod / 2, M.STEEL, 20);
      pipe(triples(0.2, 0, 0, 0.34, 0, 0), 0.078, M.STEEL, 18);
    });
  }
  by(G.CROSSES, [locoSizes.gear.union, 0, z + lane.lever], () => {
    // On a stud from the crosshead's pin.
    pipe(triples(0, 0, 0.08 - lane.lever, 0, 0, 0.014), 0.034, M.STEEL, 14);
    plate(
      pairs(
        -0.045,
        0.02,
        0.045,
        0.02,
        0.03,
        locoSizes.gear.foot - axis - 0.03,
        -0.03,
        locoSizes.gear.foot - axis - 0.03,
      ),
      -0.014,
      0.014,
      M.STEEL,
      { bevel: 0.004 },
    );
  });

  // ---- Valve gear
  by(G.THROWS, [0, 0, z + lane.link], () => rod(s, rods.eccentricRod, 0.034, 0.034, 0.062, 0.05));
  by(G.LINKS, [0, 0, z + lane.link], () => {
    // Its frame: x down, y ahead. The slot is the bow the block runs in.
    const [cx, cy] = rods.centre,
      bow = (up: number, off: number): Point => {
        const r = rods.radiusRod - off,
          a = Math.atan2(-cy, -cx) - up / rods.radiusRod;
        return [-(cy + r * Math.sin(a)), cx + r * Math.cos(a)];
      },
      strip = (from: number, to: number, off: number, wide: number) => {
        const line = Array.from({ length: 11 }, (_, k) => from + ((to - from) * k) / 10);
        return [
          ...line.map((up) => bow(up, off - wide)),
          ...line.map((up) => bow(up, off + wide)).toReversed(),
        ];
      };
    plate(strip(-0.33, 0.33, 0, 0.066), -0.042, -0.012, M.STEEL, {
      bevel: 0.005,
      holes: [strip(-0.29, 0.29, 0, 0.027)],
    });
    plate(
      [
        bow(-0.27, -0.05),
        [locoSizes.gear.down, -0.034],
        [locoSizes.gear.down + 0.045, 0],
        [locoSizes.gear.down, 0.034],
        bow(-0.27, 0.05),
      ],
      -0.044,
      -0.018,
      M.STEEL,
      { bevel: 0.004 },
    );
    within(facing, () =>
      turned(
        pairs(lane.bracket - lane.link, 0, -0.012, 0, -0.012, 0.05, lane.bracket - lane.link, 0.06),
        M.STEEL,
        { steps: 18 },
      ),
    );
  });
  by(G.SLIDES, [0, 0, z + lane.link], () => {
    rod(s, rods.radiusRod, 0.026, 0.028, 0.042, 0.042, { flute: true });
    plate(oblong(-0.05, 0.05, -0.026, 0.026, 0.004, 2), -0.05, 0.02, M.BRASS, { bevel: 0.004 });
    pipe(triples(rods.held, 0, -0.02, rods.held, 0, 0.05), 0.02, M.STEEL, 10);
    pipe(triples(rods.radiusRod, 0, -0.05, rods.radiusRod, 0, 0.02), 0.018, M.STEEL, 10);
  });
  by(G.COMBINES, [0, 0, z + lane.lever], () => {
    rod(s, rods.lever, 0.026, 0.03, 0.04, 0.036);
    pipe(triples(rods.lever * (1 - share), 0, -0.1, rods.lever * (1 - share), 0, 0.028), 0.02, M.STEEL, 10);
  });
  by(G.JOINS, [0, 0, z + lane.link], () => {
    rod(s, rods.union, 0.02, 0.026, 0.036, 0.036);
    for (const x of [0, rods.union]) {
      pipe(triples(x, 0, -0.055, x, 0, 0.02), 0.016, M.STEEL, 10);
    }
  });
  by(G.LIFTS, [0, 0, z + lane.lift], () => rod(s, rods.arm, 0.032, 0.03, 0.06, 0.04));
  by(G.HANGS, [0, 0, z + lane.hanger], () => rod(s, rods.hanger, 0.018, 0.022, 0.034, 0.034));

  // ---- What carries it: bars for the crosshead, the yoke at their rear end, the bracket of the link, the reversing shaft
  const from = middle - crank - 0.32,
    to = cylinder - half - 0.03 - 0.09;
  for (const side of [-1, 1]) {
    plate(oblong(from, to, axis + 0.2, axis + 0.285, 0.012, 2), z * side - 0.09, z * side + 0.09, M.STEEL, {
      bevel: 0.008,
    });
    for (const e of [-1, 1]) {
      plate(
        oblong(from, to, axis + 0.112, axis + 0.138),
        z * side + e * 0.099 - 0.014,
        z * side + e * 0.099 + 0.014,
        M.STEEL,
        { bevel: 0.004 },
      );
      for (const x of [from + 0.1, to - 0.08]) {
        plate(
          oblong(x - 0.07, x + 0.07, axis + 0.12, axis + 0.28),
          z * side + e * 0.104 - 0.01,
          z * side + e * 0.104 + 0.01,
          M.CAST,
          { bevel: 0.004 },
        );
        nut([x, axis + 0.2, z * side + e * 0.106], [0, 0, e], 0.014, M.STEEL);
      }
    }
    // Over the coupling rod and the wheel's tread, down to the bars.
    within({ at: [from + 0.12, 0, 0], ...across }, () =>
      plate(
        pairs(
          bars[0],
          1.06,
          bars[1] + 0.03,
          1.06,
          bars[1] + 0.03,
          1.24,
          1,
          1.24,
          1.02,
          axis + 0.285,
          z + 0.14,
          axis + 0.285,
          z + 0.14,
          axis + 0.4,
          0.95,
          1.36,
          bars[0],
          1.36,
        ).map(([a, y]): Point => [a * side, y]),
        -0.03,
        0.03,
        M.CAST,
        { bevel: 0.008 },
      ),
    );
  }
  const foot_: Point = [from + 0.14, axis + 0.33],
    stands: Point = [shaft[0], shaft[1]],
    [low, high] = [z + lane.bracket - 0.03, z + lane.bracket - 0.004];
  for (const [line, wide] of [
    [[hang, [stands[0], stands[1] - 0.02]], 0.1],
    [[stands, [stands[0] + 0.02, 1.32], foot_], 0.13],
    [[hang, [mixed(hang[0], foot_[0], 0.5), mixed(hang[1], foot_[1], 0.62)], foot_], 0.08],
  ] as const) {
    plate(band(line, wide), low, high, M.CAST, { bevel: 0.007 });
  }
  for (const [[x, y], r] of [
    [hang, 0.095],
    [stands, 0.095],
    [foot_, 0.1],
  ] as const) {
    plate(round(x, y, r, 20), low - 0.01, high + 0.012, M.CAST, { bevel: 0.007 });
  }
  // The yoke carries it. Of the reversing shaft each side has its own stub: straight across it would pass through the boiler.
  for (const side of [-1, 1]) {
    pipe(triples(...shaft, (z - 0.1) * side, ...shaft, (z + lane.lift + 0.03) * side), 0.045, M.STEEL, 14);
  }

  // ---- Cylinders: the near one sawn, chest over barrel, with the ways that join their ends
  const { liner, roof } = locoSizes.casting,
    // Down to where the round shells behind the saw end, so that no slot is left before them.
    foot = axis - bore - 0.082,
    top = chest.y + port + roof,
    seat = chest.y - port,
    inner = valve.port - chest.port,
    /** How far the covers stand out from bore and chest. */
    ends = 0.03,
    /** How far the ways go on behind the saw. */
    waysDeep = 0.16,
    /** From where to where, from the cylinder's middle, the ways to the barrel's ends open, and the pipes into the chest. */
    both = (from: number, to: number) => [
      [-to, -from],
      [from, to],
    ],
    tops =
      which === 'rear'
        ? [[-locoSizes.bores.live, locoSizes.bores.live]]
        : [
            [-locoSizes.bores.receiver, locoSizes.bores.receiver],
            // Past where the valve's head ever leaves new steam.
            [locoSizes.casting.mouth, valve.chest + ends],
          ],
    /** Half the hole in the rear chest's front cover, through which its spent steam goes on. */
    onward = which === 'rear' ? locoSizes.bores.receiver : 0,
    drums = (around: Readonly<{ from?: number; to?: number }>, sawn: boolean) => {
      for (const [y, r, long, body_] of [
        [axis, bore, half, 0.05],
        [chest.y, port, valve.chest, 0.045],
      ] as const) {
        within({ at: [cylinder, y, 0] }, () => {
          // Sawn open, no shell lies across a way: on top, below, or to the ways between chest and barrel.
          const outside = r + body_ + 0.02,
            shell = (
              radius: number,
              thick: number,
              what: number,
              steps: number,
              ways: number[][],
              out = long + ends,
            ) => {
              // The one outside ends well before the casting's edges at the pipes.
              const aside = radius > r ? 0.05 : 0,
                top_ = y === axis ? ways : tops.map(([from, to]) => [from - aside, to + aside]),
                under = y === axis ? [] : ways,
                stops = [-out, ...[...top_, ...under].flat().filter((x) => Math.abs(x) < out), out]
                  .filter((x) => sawn || Math.abs(x) === out)
                  .toSorted((a, b) => a - b),
                by = Math.asin(Math.min(waysDeep / radius, 0.9)),
                // Below, only what would hang before the ways.
                low = Math.max(0.3, Math.acos(port / radius) + 0.05);
              stops.slice(1).forEach((b, k) => {
                const a = stops[k],
                  open = (some: number[][]) =>
                    sawn && some.some(([from, to]) => a >= from - 1e-6 && b <= to + 1e-6);
                if (b - a > 1e-6) {
                  turned(drum(a, b, radius, radius + thick), what, {
                    ...around,
                    ...(open(under) && { from: PI + low }),
                    ...(open(top_) && { to: 2 * PI - by }),
                    steps,
                  });
                }
              });
            };
          if (sawn) {
            shell(
              r,
              liner,
              M.BORE,
              32,
              y === axis ? both(half - 0.06, half + ends) : both(inner, valve.port),
              long,
            );
          }
          shell(outside, 0.012, M.PAINTED, 36, both(inner, half + ends));
          for (const e of [-1, 1]) {
            const rodHole = e < 0 ? (y === axis ? 0.06 : 0.026) : sawn && y !== axis ? onward : 0,
              a = (long + ends) * e;
            // Where the intercepting valve's casting joins the chest, a flange is all there is of a cover.
            const joined = sawn && y !== axis && e > 0 && onward > 0;
            turned(
              joined
                ? drum(a - ends, a, onward, r + body_ + 0.032)
                : pairs(
                    a - ends * e,
                    rodHole,
                    a + 0.05 * e,
                    rodHole,
                    a + 0.075 * e,
                    Math.max(rodHole, 0.4 * r),
                    a + 0.075 * e,
                    Math.max(rodHole + 0.004, 0.8 * r),
                    a + 0.06 * e,
                    r + body_ + 0.035,
                    a,
                    r + body_ + 0.035,
                    a,
                    r,
                    a - ends * e,
                    r,
                  ),
              M.CAST,
              { ...around, steps: 36 },
            );
            // Its face toward the bore, where that is seen into, is as dull as the bore's wall.
            if (sawn) {
              const face = long * e,
                proud = (long - 0.002) * e;
              turned(drum(Math.min(face, proud), Math.max(face, proud), rodHole, r), M.BORE, {
                ...around,
                steps: 32,
              });
            }
            const nuts = y === axis ? 14 : 10;
            for (let k = 0; k < nuts; k++) {
              const turn = PI + (2 * PI * (k + 0.5)) / nuts;
              if (!joined && (!sawn || turn < 2 * PI)) {
                nut(
                  [a + 0.065 * e, (r + 0.045) * Math.cos(turn), (r + 0.045) * Math.sin(turn)],
                  [e, 0, 0],
                  0.02,
                  M.STEEL,
                );
              }
            }
          }
        });
      }
    };
  within({ at: [0, 0, -z] }, () => {
    drums({}, false);
    plate(oblong(cylinder - 0.42, cylinder + 0.42, axis + bore, chest.y), -0.2, 0.3, M.PAINTED, {
      bevel: 0.01,
    });
  });
  within({ at: [0, 0, z], cut: z }, () => {
    drums(far, true);
    const at = (points: readonly Point[]) => points.map(([x, y]): Point => [cylinder + x, y]),
      join = axis + bore - 0.055,
      edges = (e: number) =>
        pairs(
          e * (half + ends),
          foot,
          e * (half + ends),
          axis + bore,
          e * (valve.chest + ends),
          seat - 0.082,
          e * (valve.chest + ends),
          top,
        ),
      side = (e: number) =>
        pairs(
          e * half,
          axis - bore,
          e * half,
          join,
          e * valve.port,
          seat,
          e * valve.chest,
          seat,
          e * valve.chest,
          chest.y + port,
        );
    // The casting where it is sawn: one opening for bore, ways, chest and its pipes, and the block between the ways.
    plate(
      at([
        ...edges(1).slice(0, -1),
        [valve.chest + ends, onward ? chest.y - onward : top],
        [valve.chest, onward ? chest.y - onward : top],
        ...side(1).toReversed(),
        ...side(-1),
        [-valve.chest, top],
        ...edges(-1).toReversed(),
      ]),
      -0.05,
      0,
      M.CAST,
    );
    if (onward) {
      plate(
        oblong(cylinder + valve.chest, cylinder + valve.chest + ends, chest.y + onward, top),
        -0.05,
        0,
        M.CAST,
      );
    }
    if (which === 'rear') {
      // The intercepting valve's chamber between the chest and the receiver, and over the chest the reducing valve's passage.
      const { saddle, bores } = locoSizes,
        { seat: seat_, hole, passage, down, slot, high, end, out, outHalf } = saddle,
        chamber = bores.receiver,
        from = cylinder + valve.chest + ends,
        pipe_ = cylinder + bores.live,
        cast = (x0: number, x1: number, y0: number, y1: number) =>
          plate(oblong(x0, x1, y0, y1), -waysDeep, 0, M.CAST),
        /** What is seen behind the saw. */
        lit = (x0: number, x1: number, y0: number, y1: number, near: number, what: number) =>
          plate(oblong(x0, x1, y0, y1), near - 0.01, near, what);
      cast(pipe_, end, passage + slot, high);
      cast(pipe_, from, chest.y + port + liner, passage - slot);
      cast(from, down - slot, chest.y + chamber, passage - slot);
      cast(down + slot, end, chest.y + chamber, passage + slot);
      cast(from, out - outHalf, chest.y - chamber - 0.05, chest.y - chamber);
      cast(out + outHalf, end, chest.y - chamber - 0.05, chest.y - chamber);
      for (const e of [-1, 1]) {
        plate(
          pairs(
            seat_ - 0.022,
            chest.y + e * chamber,
            seat_ - 0.022,
            chest.y + e * (hole + 0.004),
            seat_,
            chest.y + e * (hole + 0.012),
            seat_,
            chest.y + e * chamber,
          ),
          -waysDeep,
          0,
          M.CAST,
        );
      }
      lit(pipe_, down + slot, passage - slot, passage + slot, -0.03, M.LIVE);
      lit(down - slot, down + slot, chest.y + chamber, passage + slot, -0.03, M.LIVE);
      lit(out - outHalf, out + outHalf, chest.y - chamber - 0.06, chest.y - chamber + 0.03, -0.04, M.CAST);
      s.halfPipe(
        triples(from - 0.012, chest.y, -0.002, end, chest.y, -0.002),
        chamber,
        chamber + 0.0005,
        M.BETWEEN,
        14,
      );
    }
    // Behind each mouth in the roof: what is seen past the pipe's edge, before the round of the chest begins.
    for (const [from, to, what] of which === 'rear'
      ? [[-locoSizes.bores.live, locoSizes.bores.live, M.LIVE] as const]
      : [
          [-locoSizes.bores.receiver, locoSizes.bores.receiver, M.BETWEEN] as const,
          [locoSizes.casting.mouth, valve.chest, M.SPENT] as const,
        ]) {
      plate(
        oblong(cylinder + from, cylinder + to, chest.y + 0.5 * port, top),
        -waysDeep - 0.01,
        -waysDeep,
        what,
      );
    }
    // The casting over the chest: its edge is the wall of each pipe that comes in, from the chest to where the pipe itself begins.
    const over = chest.y + port + liner,
      local = (edge: readonly Point[]) => edge.map(([x, y]): Point => [x - cylinder, y]),
      cast = (points: readonly Point[], deep = 0.05) => plate(at(points), -deep, 0, M.CAST);
    for (const name of which === 'rear' ? (['live'] as const) : (['receiver', 'exhaust'] as const)) {
      // The round of that wall behind the saw, in the colour of its steam; set back by a hair, it leaves openings to the side free.
      s.halfPipe(
        mouth(name).within.map(([x, y]) => [x, y, -0.002] as const),
        locoSizes.bores[name],
        locoSizes.bores[name] + 0.0005,
        OF[name],
        14,
      );
    }
    if (which === 'rear') {
      const [wall] = mouth('live').edges.map(local),
        r = locoSizes.bores.live;
      cast([[-valve.chest, over], ...wall, [-r - 0.05, castTop.live], [-r - 0.05, top], [-valve.chest, top]]);
    } else {
      const [back, fore] = mouth('receiver').edges.map(local),
        { mouth: opens } = locoSizes.casting,
        pipe_ = locoSizes.ways.exhaust[0][0] - cylinder - locoSizes.bores.exhaust,
        high = castTop.exhaust;
      cast([[-valve.chest, over], ...back, [-valve.chest, top]]);
      // The way out narrows from its pipe to the mouth.
      cast(
        [[opens, over], [pipe_, high], [pipe_ - 0.03, high], [pipe_ - 0.03, top], ...fore.toReversed()],
        0.1,
      );
      cast(pairs(valve.chest, top, valve.chest + ends, top, valve.chest + ends, high, valve.chest, high));
    }
    plate(
      at(pairs(half - 0.06, axis + bore, inner, seat, -inner, seat, 0.06 - half, axis + bore)),
      -0.05,
      0,
      M.CAST,
    );
    for (const e of [-1, 1]) {
      // How the ways go on behind the saw, round both bores.
      for (const [a, b] of [
        [half - 0.06, inner],
        [half, valve.port],
      ] as const) {
        plate(
          at(band(pairs(e * a, a === half ? join : axis + bore, e * b, seat), 0.012)),
          -waysDeep,
          -0.05,
          M.CAST,
        );
      }
      plate(
        at(
          pairs(
            e * (half - 0.06),
            axis + bore - 0.02,
            e * inner,
            seat + 0.03,
            e * valve.port,
            seat + 0.03,
            e * half,
            axis + bore - 0.02,
          ),
        ),
        -waysDeep - 0.01,
        -waysDeep,
        M.CAST,
      );
      // Cocks under the bore.
      within({ at: [cylinder + e * (half - 0.09), foot - 0.12, -0.02], ...upright }, () =>
        turned(
          pairs(-0.02, 0, 0.13, 0, 0.13, 0.024, 0.07, 0.024, 0.06, 0.04, 0.02, 0.04, -0.02, 0.016),
          M.BRASS,
          { steps: 14 },
        ),
      );
    }
    pipe(
      triples(cylinder - half + 0.05, foot - 0.07, 0.03, cylinder + half - 0.05, foot - 0.07, 0.03),
      0.01,
      M.STEEL,
      8,
    );
    // Glands of both rods.
    for (const [x, y, r, g] of [
      [cylinder - half - ends - 0.15, axis, 0.056, 0.12],
      [cylinder - valve.chest - ends - 0.15, chest.y, 0.023, 0.065],
    ] as const) {
      within({ at: [x, y, 0] }, () =>
        turned(
          pairs(-0.05, r, 0.076, r, 0.076, g, 0.04, g, 0.03, g * 0.8, -0.03, g * 0.8, -0.05, g * 0.65),
          M.BRASS,
          { ...far, steps: 24 },
        ),
      );
    }
    // Piston, halved, with its rings.
    by(G.CROSSES, [behind, 0, 0], () => {
      const e = locoSizes.piston / 2;
      turned(
        pairs(
          -e,
          0.05,
          e,
          0,
          e,
          bore - 0.02,
          e - 0.01,
          bore - 0.006,
          0.01 - e,
          bore - 0.006,
          -e,
          bore - 0.02,
        ),
        M.STEEL,
        { ...far, steps: 40 },
      );
      for (const x of [-0.034, 0, 0.034]) {
        turned(drum(x - 0.007, x + 0.007, bore - 0.02, bore - 0.002), M.CAST, { ...far, steps: 40 });
      }
      nut([e, 0, -0.001], [1, 0, 0], 0.06, M.STEEL);
    });
    // The valve: two heads on a hollow body; new steam lies between them, spent steam leaves past their outer ends.
    by(G.VALVES, [cylinder - stem, 0, 0], () => {
      for (const e of [-1, 1]) {
        const [a, b] = [inner - chest.lap, valve.port + 0.004];
        turned(
          pairs(
            e * a,
            0.05,
            e * b,
            0.05,
            e * b,
            port - 0.012,
            e * (b - 0.008),
            port - 0.004,
            e * (a + 0.008),
            port - 0.004,
            e * a,
            port - 0.012,
          ),
          M.BRASS,
          { ...far, steps: 28 },
        );
      }
      turned(drum(-inner, inner, 0.05, 0.066), M.BRASS, { ...far, steps: 20 });
      nut([valve.port, 0, -0.001], [1, 0, 0], 0.034, M.STEEL);
    });
  });
  by(G.VALVES, [0, 0, z], () => {
    pipe(triples(0, 0, 0, cylinder - stem + valve.port, 0, 0), 0.022, M.STEEL, 14);
    plate(oblong(-0.075, 0.075, -0.045, 0.045, 0.01, 2), -0.045, 0.045, M.STEEL, { bevel: 0.008 });
  });
  for (const y of [chest.y - 0.062, chest.y + 0.062]) {
    plate(
      oblong(stem - 0.24, cylinder - valve.chest - 0.1, y - 0.014, y + 0.014),
      z - 0.04,
      z + 0.04,
      M.STEEL,
      { bevel: 0.003 },
    );
  }

  // ---- Brakes: hangers, shoes, and the rod that pulls them
  for (const side of [-1, 1]) {
    for (const x of driven) {
      within({ group: G.BLOCKS, at: [0, 0, rail * side] }, () =>
        plate(
          [
            ...round(x, wheels.driver, wheels.driver + 0.003, 8, PI - 0.36, PI + 0.3),
            ...round(x, wheels.driver, wheels.driver + 0.06, 8, PI + 0.3, PI - 0.36),
          ],
          // Beside the flange, which runs on the inner side.
          side > 0 ? -0.024 : -0.07,
          side > 0 ? 0.07 : 0.024,
          M.RUSTY,
          { bevel: 0.006 },
        ),
      );
      pipe(triples(x - 0.77, 1.2, rail * side, x - 0.785, 0.42, rail * side), 0.022, M.FORGED, 8);
    }
    pipe(triples(driven[0] - 0.8, 0.4, 0.66 * side, driven[2] - 0.78, 0.4, 0.66 * side), 0.018, M.FORGED, 8);
  }
}

function frames(s: Solids) {
  const { plate, turned, pipe, nut, within } = s,
    { rear, front, hinge } = locoSizes;
  for (const side of [-1, 1]) {
    const [near, away] = side > 0 ? bars : [-bars[1], -bars[0]],
      bar = (x0: number, x1: number, y0: number, y1: number) =>
        plate(oblong(x0, x1, y0, y1, 0.012, 2), near, away, M.CAST, { bevel: 0.01 });
    // Cast bars: deep behind the drivers, an upper and a lower one between which the axles run.
    plate(
      pairs(
        0.28,
        0.92,
        1.3,
        0.92,
        1.45,
        1.13,
        2.32,
        1.13,
        2.5,
        0.92,
        3.95,
        0.92,
        4.15,
        1.06,
        9.6,
        1.06,
        9.6,
        1.24,
        0.28,
        1.24,
      ),
      near,
      away,
      M.CAST,
      {
        bevel: 0.01,
        holes: [oblong(0.45, 1.15, 0.99, 1.17, 0.03), oblong(2.7, 3.8, 0.99, 1.17, 0.03)],
      },
    );
    bar(4.2, 8.6, 0.38, 0.5);
    bar(10.2, 17.4, 1.06, 1.24);
    bar(10.45, 14.95, 0.38, 0.5);
    plate(pairs(14.95, 0.45, 15.05, 1.08, 16.2, 1.08, 16.1, 0.62), near, away, M.CAST, { bevel: 0.01 });
    for (const x of [...axles.rear, ...axles.front]) {
      for (const e of [-1, 1]) {
        plate(
          pairs(x + e * 0.17, 0.42, x + e * 0.29, 0.42, x + e * 0.35, 1.14, x + e * 0.17, 1.14),
          near - 0.01,
          away + 0.01,
          M.CAST,
          { bevel: 0.01 },
        );
        nut([x + e * 0.24, 0.44, side > 0 ? away + 0.01 : near - 0.01], [0, 0, side], 0.022, M.STEEL);
      }
      plate(oblong(x - 0.16, x + 0.16, 0.52, 0.93, 0.02), near - 0.03, away + 0.03, M.CAST, { bevel: 0.01 });
      // Its spring, leaf on leaf over the bar, and the hangers at the ends.
      for (let j = 0; j < 6; j++) {
        const long = 0.52 - 0.075 * j,
          leaf = Array.from({ length: 7 }, (_, k): Point => {
            const u = long * (k / 3 - 1);
            return [x + u, 1.42 - 0.22 * u * u - 0.019 * j];
          });
        plate(band(leaf, 0.016), near + 0.01, away - 0.01, M.FORGED, { bevel: 0.003 });
      }
      plate(oblong(x - 0.045, x + 0.045, 1.24, 1.45, 0.01, 2), near - 0.005, away + 0.005, M.CAST, {
        bevel: 0.006,
      });
      for (const e of [-1, 1]) {
        plate(
          oblong(x + e * 0.49 - 0.016, x + e * 0.49 + 0.016, 1.16, 1.39),
          near + 0.03,
          away - 0.03,
          M.FORGED,
          { bevel: 0.004 },
        );
      }
    }
    // The trailing truck's own frame lies outside its wheels.
    const outside = (a: number, b: number) => (side > 0 ? ([a, b] as const) : ([-b, -a] as const));
    plate(
      pairs(1.05, 0.7, 2.75, 0.7, 4.0, 0.93, 4.0, 1.04, 2.7, 0.86, 1.05, 0.86),
      ...outside(0.93, 1.02),
      M.CAST,
      { bevel: 0.012 },
    );
    plate(
      oblong(axles.trailing - 0.21, axles.trailing + 0.21, 0.4, 0.8, 0.03),
      ...outside(0.9, 1.07),
      M.CAST,
      { bevel: 0.015 },
    );
    within({ at: [axles.trailing, wheels.trailing, 1.07 * side], x: [0, 0, side], y: [1, 0, 0] }, () =>
      turned(pairs(0, 0, 0.03, 0, 0.03, 0.09, 0, 0.11), M.CAST, { steps: 20 }),
    );
    for (let j = 0; j < 5; j++) {
      plate(
        band(
          pairs(
            axles.trailing - 0.5 + 0.08 * j,
            0.95 + 0.02 * j,
            axles.trailing,
            0.9 + 0.02 * j,
            axles.trailing + 0.5 - 0.08 * j,
            0.95 + 0.02 * j,
          ),
          0.017,
        ),
        ...outside(0.94, 1.01),
        M.FORGED,
        { bevel: 0.003 },
      );
    }
    // The leading truck: a bar over the axle, its box and spring.
    plate(
      pairs(
        16.1,
        0.9,
        16.35,
        0.72,
        17.15,
        0.72,
        17.35,
        0.9,
        17.2,
        0.94,
        17.05,
        0.82,
        16.45,
        0.82,
        16.2,
        0.96,
      ),
      ...outside(0.9, 0.98),
      M.CAST,
      { bevel: 0.01 },
    );
    plate(
      oblong(axles.leading - 0.15, axles.leading + 0.15, 0.24, 0.72, 0.03),
      ...outside(0.88, 1.0),
      M.CAST,
      { bevel: 0.012 },
    );
    // Air for the brakes runs along the frame; sand comes down before both units' wheels.
    pipe(triples(0.4, 0.98, 0.645 * side, 9.4, 0.98, 0.645 * side), 0.02, M.PAINTED, 8);
    pipe(triples(10.3, 1.27, 0.66 * side, 17.2, 1.27, 0.66 * side), 0.02, M.PAINTED, 8);
    for (const [x, toward] of [
      [axles.rear[2], 1],
      [axles.rear[0], -1],
      [axles.front[2], 1],
      [axles.front[0], -1],
    ] as const) {
      const at = x + toward * 0.8;
      within({ at: [at, 1.15, 0.68 * side], ...upright }, () =>
        turned(pairs(-0.05, 0, 0.12, 0, 0.12, 0.05, 0.02, 0.06, -0.05, 0.03), M.CAST, { steps: 12 }),
      );
      s.swept(
        triples(at, 1.13, 0.68 * side, at, 0.6, 0.7 * side, at - toward * 0.24, 0.09, rail * side),
        round(0, 0, 0.02, 8),
        M.PAINTED,
      );
    }
  }
  // Between both sides: cross pieces, the rear cylinders' saddle under the boiler, what the boiler slides on in front.
  plate(
    oblong(rear.cylinder - 0.42, rear.cylinder + 0.42, 0.55, locoSizes.boiler.bottom + 0.02, 0.04),
    -0.75,
    0.75,
    M.CAST,
    { bevel: 0.02 },
  );
  // Short of the front cylinders' bores, which reach back to 0.715: the near one is seen into.
  plate(oblong(front.cylinder - 0.5, front.cylinder + 0.5, 0.45, 1.32, 0.04), -0.7, 0.7, M.CAST, {
    bevel: 0.02,
  });
  for (const x of [11.76, 13.33]) {
    plate(pairs(x - 0.26, 1.83, x - 0.2, 1.42, x + 0.2, 1.42, x + 0.26, 1.83), -0.45, 0.36, M.CAST, {
      bevel: 0.015,
    });
    plate(oblong(x - 0.24, x + 0.24, 1.37, 1.42), -0.5, 0.4, M.BRASS, { bevel: 0.004 });
    plate(oblong(x - 0.28, x + 0.28, 1.22, 1.37), -0.5, 0.45, M.CAST, { bevel: 0.012 });
  }
  for (const [x, wide] of [
    [0.34, 0.12],
    [3.9, 0.1],
    [10.35, 0.12],
    [17.3, 0.12],
  ]) {
    plate(oblong(x - wide / 2, x + wide / 2, 0.92, 1.24), -0.5, 0.5, M.CAST);
  }
  // Beyond the frames, under the boiler's far side: air in two long drums, and the pipes that cool it.
  for (const [x0, x1] of [
    [4.6, 8.0],
    [10.6, 13.6],
  ]) {
    // Over the rods of that side, which rise to 1.28.
    within({ at: [0, 1.55, -1.2] }, () => {
      turned(
        [
          [x0, 0],
          [x1, 0],
          ...round(x1 - 0.06, 0, 1, 5, 0, PI / 2).map(([x, y]): Point => [
            x1 + (x - x1 + 0.06) * 0.09,
            y * 0.23,
          ]),
          ...round(x0, 0, 1, 5, PI / 2, PI).map(([x, y]): Point => [x0 + (x - x0) * 0.09, y * 0.23]),
        ],
        M.PAINTED,
        { steps: 28 },
      );
      for (const x of [x0 + 0.5, x1 - 0.5]) {
        turned(drum(x - 0.03, x + 0.03, 0.23, 0.245), M.FORGED, { steps: 28 });
      }
    });
    for (let k = 0; k < 4; k++) {
      pipe(triples(x0 - 0.2, 1.3 + 0.13 * k, -1.5, x1 + 0.3, 1.3 + 0.13 * k, -1.5), 0.028, M.PAINTED, 8);
    }
  }
  // Under the cab: the injector with its pipes, and the steps.
  within({ at: [0.55, 1.08, 1.12] }, () =>
    turned(
      pairs(
        0,
        0,
        0.42,
        0,
        0.42,
        0.045,
        0.36,
        0.065,
        0.3,
        0.065,
        0.28,
        0.045,
        0.14,
        0.06,
        0.08,
        0.06,
        0.06,
        0.04,
        0,
        0.04,
      ),
      M.BRASS,
      { steps: 18 },
    ),
  );
  pipe(
    bent(triples(0.56, 1.08, 1.12, 0.3, 1.08, 1.12, 0.1, 0.9, 1.05, -0.35, 0.86, 0.95), 0.12),
    0.034,
    M.COPPER,
    10,
  );
  pipe(
    bent(triples(0.96, 1.08, 1.12, 1.2, 1.08, 1.12, 1.35, 1.24, 1.05, 1.35, 1.5, 0.6), 0.1),
    0.03,
    M.COPPER,
    10,
  );
  pipe(triples(0.75, 1.08, 1.12, 0.75, 0.82, 1.12), 0.022, M.COPPER, 8);
  for (const y of [0.42, 0.8]) {
    plate(oblong(0.02, 0.32, y, y + 0.03), 1.05, 1.3, M.PAINTED, { bevel: 0.005 });
  }
  for (const x of [0.02, 0.32]) {
    plate(oblong(x - 0.012, x + 0.012, 0.42, 1.26), 1.06, 1.12, M.PAINTED);
  }
  plate(oblong(0.2, 1.25, 1.24, 1.32), -1.0, 1.0, M.CAST, { bevel: 0.01 });
  // The hinge: a pin upright in the middle, tongues of both frames round it.
  within({ at: [hinge[0], 0, 0], ...upright }, () => {
    turned(pairs(0.6, 0, 1.36, 0, 1.36, 0.1, 1.32, 0.14, 1.28, 0.09, 0.6, 0.09), M.STEEL, { steps: 24 });
    for (const [a, b] of [
      [0.72, 0.84],
      [1.16, 1.27],
    ]) {
      turned(drum(a, b, 0.09, 0.24), M.CAST, { steps: 28 });
    }
    turned(drum(0.86, 1.14, 0.09, 0.22), M.FORGED, { steps: 28 });
  });
  for (const [y0, y1] of [
    [0.72, 0.84],
    [1.16, 1.27],
  ]) {
    plate(oblong(9.5, hinge[0] - 0.1, y0, y1), -0.3, 0.3, M.CAST, { bevel: 0.01 });
  }
  plate(oblong(hinge[0] + 0.1, 10.35, 0.88, 1.12), -0.26, 0.26, M.FORGED, { bevel: 0.01 });
}

export function motion(s: Solids) {
  frames(s);
  locoCarrying.slice(0, 2).forEach(([, r], k) =>
    s.within({ group: G.ROLLS + k }, () => {
      for (const side of [-1, 1]) {
        s.within({ at: [0, 0, rail * side] }, () => (k ? disc(s, r, side) : wheel(s, r, 12, side)));
      }
      s.pipe(triples(0, 0, k ? -0.98 : -1.05, 0, 0, k ? 0.98 : 1.05), 0.075, M.FORGED, 14, false);
    }),
  );
  unit(s, 'rear');
  unit(s, 'front');
}
/** Two trucks of four wheels each, their side frames outside the wheels, `first` the group of their first axle. */
export function trucks(s: Solids, first: number, at: readonly number[], r: number) {
  const { plate, within, pipe, turned } = s;
  at.forEach((_, k) =>
    within({ group: first + k }, () => {
      for (const side of [-1, 1]) {
        within({ at: [0, 0, rail * side] }, () => disc(s, r, side));
      }
      pipe(triples(0, 0, -1, 0, 0, 1), 0.07, M.FORGED, 12, false);
    }),
  );
  for (const [ahead, back] of [
    [at[0], at[1]],
    [at[2], at[3]],
  ]) {
    const middle = (ahead + back) / 2;
    for (const side of [-1, 1]) {
      const span = (a: number, b: number) => (side > 0 ? ([a, b] as const) : ([-b, -a] as const));
      plate(
        [
          ...pairs(
            back - 0.2,
            0.42,
            back - 0.2,
            0.6,
            middle - 0.42,
            0.76,
            middle + 0.42,
            0.76,
            ahead + 0.2,
            0.6,
            ahead + 0.2,
            0.42,
            ahead - 0.16,
            0.42,
            middle + 0.4,
            0.24,
            middle - 0.4,
            0.24,
            back + 0.16,
            0.42,
          ),
        ],
        ...span(0.93, 1.03),
        M.CAST,
        { bevel: 0.014, holes: [oblong(middle - 0.3, middle + 0.3, 0.32, 0.6, 0.03)] },
      );
      for (const x of [-0.17, 0, 0.17]) {
        within({ at: [middle + x, 0, 0.99 * side], ...upright }, () =>
          turned(
            Array.from({ length: 5 }, (_, k) =>
              pairs(0.33 + 0.054 * k, 0.07, 0.355 + 0.054 * k, 0.085, 0.38 + 0.054 * k, 0.07),
            )
              .flat()
              .concat(pairs(0.6, 0, 0.33, 0)),
            M.FORGED,
            { steps: 12 },
          ),
        );
      }
      for (const x of [ahead, back]) {
        plate(oblong(x - 0.13, x + 0.13, 0.3, 0.55, 0.03), ...span(0.94, 1.1), M.CAST, { bevel: 0.015 });
      }
    }
    plate(oblong(middle - 0.2, middle + 0.2, 0.5, 0.72), -1, 1, M.CAST);
  }
}
