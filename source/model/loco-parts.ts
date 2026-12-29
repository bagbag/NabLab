import { body, fire } from './loco-body';
import { motion, trucks } from './loco-motion';
import { locoSizes } from './loco-sizes';
import { G, M, trackLong, wagonRolls } from './loco-stuff';
import {
  band,
  bent,
  createSolids,
  oblong,
  pairs,
  triples,
  type Place,
  type Point,
  type Solids,
} from './solid-shapes';

/**
 * The locomotive, its tender, a coal wagon and the track as solid parts, on the numbers of loco-sizes.ts. The engine's near
 * half is taken away over the frames; its wheels, rods and frames are whole. From the tender's front the saw goes on as far
 * as the coal; its tank behind is whole.
 */
const { tank, tenderEnd, wagon: wagonLong, stoker, axles, wheels } = locoSizes,
  upright = { x: [0, 1, 0] as Place, y: [1, 0, 0] as Place },
  across = { x: [0, 0, 1] as Place, y: [0, 1, 0] as Place };

/** Coal in a heap, as a rugged surface seen from above and from the side. */
const heap = (
  s: Solids,
  [x0, x1]: readonly [number, number],
  [z0, z1]: readonly [number, number],
  high: (x: number, z: number) => number,
) => {
  const [columns, rows] = [Math.round((x1 - x0) / 0.11), Math.round((z1 - z0) / 0.11)];
  s.sheet(
    Array.from({ length: rows + 1 }, (_, j) =>
      Array.from({ length: columns + 1 }, (_, k): Place => {
        const [x, z] = [x0 + ((x1 - x0) * k) / columns, z0 + ((z1 - z0) * j) / rows];
        return [x + 0.03 * s.random(), high(x, z) + 0.09 * (s.random() - 0.5), z + 0.03 * s.random()];
      }),
    ),
    M.COAL,
  );
};

function tender(s: Solids) {
  const { plate, pipe, rivet, within, lump, random, turned } = s,
    { front, top, bottom } = tank,
    half = 1.52,
    end = tenderEnd + 0.45,
    /** Where the coal's room ends, and with it the saw. */
    room = -5.3,
    slope = (x: number) => (x > stoker.from ? 1.8 : 1.8 + ((stoker.from - x) / (stoker.from - room)) * 1.35),
    side = pairs(
      end,
      bottom,
      front,
      bottom,
      front,
      2.95,
      front - 0.32,
      3.05,
      front - 0.7,
      3.95,
      front - 0.75,
      top,
      room,
      top,
      room,
      top - 0.25,
      end,
      top - 0.25,
    );
  within({ cut: 0 }, () => {
    plate(side, -half - 0.02, -half, M.PAINTED);
    for (const line of [
      pairs(front, bottom, front, 2.95, front - 0.32, 3.05, front - 0.7, 3.95),
      pairs(front, 1.8, stoker.from, 1.8, room, slope(room)),
      pairs(front, bottom, room, bottom),
    ]) {
      plate(band(line, 0.024), -half, 0, M.PAINTED);
    }
    plate(
      pairs(front - 0.02, bottom, front - 0.02, 1.8, stoker.from, 1.8, room, slope(room), room, bottom),
      -half + 0.01,
      -half + 0.02,
      M.SCALED,
    );
    // Coal: at the saw one looks into the heap.
    const pile = (x: number) =>
      Math.min(4.2 - 0.1 * (x + 3.4) ** 2, 4.0 + 1.1 * (-0.95 - x), 3.05 + 6 * (front - 0.35 - x));
    plate(
      [
        ...pairs(front - 0.04, 1.84, stoker.from, 1.84, room + 0.03, slope(room) + 0.03),
        ...Array.from({ length: 13 }, (_, k): Point => {
          const x = room + 0.03 + ((front - 0.07 - room) * k) / 12;
          return [x, Math.max(2, pile(x)) - 0.12];
        }),
      ],
      -half,
      -0.12,
      M.COAL,
    );
    for (let k = 0; k < 1150; k++) {
      const x = room + 0.08 + (front - room - 0.16) * random(),
        size = 0.045 + 0.05 * random() ** 2,
        low = slope(x) + size,
        y = low + (pile(x) - low - size) * random();
      if (y > low) {
        lump([x, y, -0.07 - 0.06 * random()], size * 1.2, M.COAL);
      }
    }
    heap(s, [room, front - 0.6], [-half, -0.1], (x, z) => pile(x) - 0.12 * (z + 0.4) ** 2);
  });
  // The tank behind the coal is whole: its near side with seams of rivets, ladder and rail.
  plate(oblong(end, room, bottom, top - 0.25), -half, half, M.PAINTED);
  plate(oblong(room - 0.012, room + 0.012, bottom, top), -half, half, M.PAINTED);
  for (const x of [end + 0.05, -9.4, -7.35, room - 0.07]) {
    plate(oblong(x - 0.05, x + 0.05, bottom, top - 0.25), half, half + 0.01, M.PAINTED);
    for (let y = bottom + 0.05; y < top - 0.28; y += 0.1) {
      rivet([x, y, half + 0.01], [0, 0, 1], 0.014, M.PAINTED, 5);
    }
  }
  for (const y of [bottom + 0.06, top - 0.32]) {
    for (let x = end + 0.12; x < room - 0.1; x += 0.11) {
      rivet([x, y, half], [0, 0, 1], 0.014, M.PAINTED, 5);
    }
  }
  for (const z of [-0.5, 0.5]) {
    within({ at: [-9.6, top - 0.25, z], ...upright }, () =>
      turned(pairs(0, 0, 0.12, 0, 0.12, 0.26, 0, 0.3), M.PAINTED, { steps: 24 }),
    );
  }
  pipe(triples(end + 0.1, top - 0.05, half - 0.06, room - 0.1, top - 0.05, half - 0.06), 0.018, M.STEEL, 8);
  for (const x of [end + 0.1, -8.4, room - 0.1]) {
    pipe(triples(x, top - 0.26, half - 0.06, x, top - 0.05, half - 0.06), 0.014, M.STEEL, 8);
  }
  for (const x of [end + 0.12, end + 0.5]) {
    pipe(triples(x, 0.85, half + 0.07, x, top - 0.1, half + 0.07), 0.016, M.STEEL, 8);
  }
  for (let y = 0.95; y < top - 0.2; y += 0.34) {
    pipe(triples(end + 0.12, y, half + 0.07, end + 0.5, y, half + 0.07), 0.014, M.STEEL, 8);
  }
  // Its cast bed, trucks, steps and couplers.
  plate(
    pairs(end - 0.05, 1.02, end + 0.6, 0.94, -1, 0.94, -0.36, 1.02, -0.36, bottom, end - 0.05, bottom),
    0.95,
    1.12,
    M.CAST,
    { bevel: 0.015 },
  );
  plate(oblong(end - 0.05, -0.36, 0.98, bottom), -1.12, 0.95, M.CAST);
  trucks(s, G.ROLLS + 2, axles.tender, wheels.tender);
  coupler(s, tenderEnd, -1);
  pipe(triples(-0.4, 1.12, 0, 0.4, 1.12, 0), 0.07, M.FORGED, 10);
  pipe(
    bent(triples(-0.42, 1.0, 0.8, -0.3, 0.7, 0.8, 0.12, 0.7, 0.8, 0.3, 0.98, 0.7), 0.2),
    0.036,
    M.SOOTY,
    9,
  );
}
function coupler(s: Solids, x: number, ahead: number) {
  s.within({ at: [x, 0.78, 0], x: [ahead, 0, 0], y: [0, 0, -1] }, () =>
    s.plate(
      pairs(
        -0.62,
        -0.09,
        -0.24,
        -0.09,
        -0.16,
        -0.2,
        0.05,
        -0.18,
        0.05,
        0.1,
        -0.14,
        0.2,
        -0.24,
        0.13,
        -0.62,
        0.09,
      ),
      -0.11 * ahead,
      0.11 * ahead,
      M.RUSTY,
      { bevel: 0.015 },
    ),
  );
}

/** A coal wagon of steel with four doors under it: ribs outside, sloping ends, a heap on top. Behind the tender. */
function wagon(s: Solids) {
  const { plate, within, pipe } = s,
    half = 1.5,
    [ahead, back] = [-0.55, 0.55 - wagonLong],
    [low, high] = [1.32, 3.25],
    side = (z: number) => {
      const [a, b] = z > 0 ? [z, z + 0.012] : [z - 0.012, z];
      plate(oblong(back, ahead, low, high), a, b, M.WAGON);
      const [c, d] = z > 0 ? [z, z + 0.09] : [z - 0.09, z];
      plate(oblong(back - 0.02, ahead + 0.02, high - 0.04, high + 0.06), c, d, M.WAGON, { bevel: 0.01 });
      plate(oblong(back - 0.02, ahead + 0.02, low - 0.16, low + 0.06), c, d, M.WAGON, { bevel: 0.01 });
      for (let k = 0; k <= 8; k++) {
        const x = back + 0.05 + ((ahead - back - 0.1) * k) / 8;
        plate(oblong(x - 0.05, x + 0.05, low, high), c, d, M.WAGON, { bevel: 0.012 });
      }
    };
  within({ group: G.WAGON }, () => {
    side(half);
    side(-half);
    for (const [end, e] of [
      [ahead, -1],
      [back, 1],
    ] as const) {
      plate(
        pairs(end, high, end + e * 0.02, high, end + e * 1.7, low, end + e * 1.68, low),
        -half,
        half,
        M.WAGON,
      );
      plate(oblong(end - 0.05, end + 0.05, low - 0.1, low + 0.1), -half, half, M.WAGON);
      plate(band(pairs(end, low, end + e * 0.62, 2.55), 0.08), half - 0.12, half - 0.04, M.WAGON);
      for (const z of [-1.25, 1.25]) {
        pipe(triples(end - e * 0.05, 0.75, z, end - e * 0.05, high, z), 0.02, M.WAGON, 6);
      }
    }
    // Four hoppers between the trucks, their doors shut.
    const middle = (ahead + back) / 2;
    for (const x of [-1.05, 1.05]) {
      for (const z of [-0.78, 0.78]) {
        within({ at: [middle + x, 0, z] }, () =>
          plate(pairs(-1.0, low, -0.3, 0.5, 0.3, 0.5, 1.0, low), -0.62, 0.62, M.WAGON, { bevel: 0.02 }),
        );
      }
    }
    plate(oblong(back - 0.1, ahead + 0.1, 0.9, 1.2), -0.2, 0.2, M.WAGON);
    heap(
      s,
      [back + 0.03, ahead - 0.03],
      [-half, half],
      (x, z) =>
        high +
        0.02 +
        0.34 * (1 - ((x - middle) / 4.7) ** 4) * (1 - (z / 1.55) ** 2) * (1 + 0.16 * Math.sin(2.1 * x)),
    );
    coupler(s, 0, 1);
    coupler(s, -wagonLong, -1);
  });
  within({ group: G.WAGON }, () => trucks(s, wagonRolls, axles.wagon, wheels.wagon));
}

/** One stretch of the track: rails in their chairs, sleepers, stones on the shoulders. */
function track(s: Solids) {
  const { plate, nut, lump, random, within } = s;
  within({ group: G.TRACK }, () => {
    within(across, () =>
      plate(
        [
          // As far as into the bank, whose height wavers.
          [-3.6, -1.263],
          [3.6, -1.263],
          [1.7, -0.25],
          [-1.7, -0.25],
        ],
        -trackLong,
        0,
        M.BED,
        { back: false },
      ),
    );
    const rail: Point[] = [
      [-0.065, -0.16],
      [0.065, -0.16],
      [0.065, -0.15],
      [0.012, -0.13],
      [0.009, -0.05],
      [0.034, -0.036],
      [0.036, -0.008],
      [0.028, 0],
      [-0.028, 0],
      [-0.036, -0.008],
      [-0.034, -0.036],
      [-0.009, -0.05],
      [-0.012, -0.13],
      [-0.065, -0.15],
    ];
    for (const z of [-0.75, 0.75]) {
      within({ at: [0, 0, z], ...across }, () => plate(rail, -trackLong, 0, M.RAIL));
    }
    for (let k = 0; k < 16; k++) {
      const x = 0.62 * (k + 0.5);
      within({ at: [0, 0, 0] }, () =>
        plate(oblong(x - 0.12, x + 0.12, -0.31, -0.165, 0.008, 2), -1.28, 1.28, M.SLEEPER, { bevel: 0.006 }),
      );
      for (const z of [-0.75, 0.75]) {
        plate(oblong(x - 0.085, x + 0.085, -0.168, -0.152), z - 0.15, z + 0.15, M.RUSTY, { bevel: 0.003 });
        for (const e of [-1, 1]) {
          nut([x, -0.152, z + e * 0.1], [0, 1, 0], 0.02, M.RUSTY);
          plate(
            oblong(x - 0.03, x + 0.03, -0.152, -0.135),
            z + e * 0.075 - 0.02,
            z + e * 0.075 + 0.02,
            M.RUSTY,
            { bevel: 0.003 },
          );
        }
      }
    }
    // Single stones on the photographed ones, on the side that is seen; most lie at the bank's foot.
    for (let k = 0; k < 420; k++) {
      const z = 0.95 + 1.9 * Math.sqrt(random()),
        y = -0.25 - Math.max(0, z - 1.7) * 0.535,
        size = 0.022 + 0.03 * random() ** 2;
      lump([trackLong * random(), y + 0.15 * size, z], size, M.STONE, { round: 0.3 });
    }
  });
}
function poles(s: Solids) {
  const { within, turned } = s;
  // Stumps of the line's old fence: low and far back, they pass by and show the speed without crossing the steam.
  within({ group: G.POLES, at: [0, 0, -9] }, () => {
    for (let k = 0; k < 7; k++) {
      within({ at: [6 * k, -1.4, 0], ...upright }, () =>
        turned(
          [
            [0, 0],
            [1.5, 0],
            [1.5, 0.055],
            [0, 0.08],
          ],
          M.WOOD,
          { steps: 8 },
        ),
      );
    }
  });
}

/** All of it: what is drawn once, and what is drawn again and again along the way. */
export function layLoco() {
  const make = (...parts: readonly ((s: Solids) => void)[]) => {
    const solids = createSolids({
      ...Object.fromEntries(
        [M.PAINTED, M.STEEL, M.FORGED, M.CAST, M.SOOTY, M.SCALED, M.STAYED].map((one) => [one, M.SAWN]),
      ),
      [M.BRASS]: M.SAWN_BRASS,
    });
    parts.forEach((part) => part(solids));
    return solids.done();
  };
  return {
    engine: make(body, motion, fire),
    tender: make(tender),
    wagon: make(wagon),
    track: make(track),
    poles: make(poles),
  };
}
