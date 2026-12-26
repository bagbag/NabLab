/** Metres, y up from the road. Joints lie on a lattice of `cell` metres whose (0, 0) is the road's left end. */
export const bridgeSite = {
  cell: 2,
  /** The valley's width. */
  span: 32,
  /** The river's surface. */
  water: -11,
  /** The stretch the picture is made for, and where its middle and its lower edge lie. */
  view: { width: 56, height: 31.5, left: -12, bottom: -16 },
  /** Joints on the walls at these heights are bolted to the rock. */
  anchors: [0, -2, -4, -6],
} as const;

/** The ground from left to right; between two points it runs straight. Its two walls are upright. */
export const bridgeGround: readonly (readonly [x: number, y: number])[] = [
  [-60, 0],
  [0, 0],
  [0, -7],
  [3, -9.4],
  [7, -11.8],
  [12, -13.2],
  [19, -13.6],
  [25, -12.2],
  [28.5, -9.8],
  [32, -7],
  [32, 0],
  [92, 0],
];

const groundX = bridgeGround.map(([x]) => x),
  groundY = bridgeGround.map(([, y]) => y);
/** The ground's height; at a wall, that of its top. */
export function groundAt(x: number) {
  for (let k = 1; k < groundX.length; k++) {
    if (x <= groundX[k]) {
      const wide = groundX[k] - groundX[k - 1];
      return wide > 0
        ? groundY[k - 1] + ((x - groundX[k - 1]) / wide) * (groundY[k] - groundY[k - 1])
        : groundY[k];
    }
  }
  return 0;
}

/** A beam between two joints in lattice steps. One that lies on the road's line carries the road. */
export type BridgeBeam = readonly [x1: number, y1: number, x2: number, y2: number];
export const carriesRoad = ([, y1, , y2]: BridgeBeam) => y1 === 0 && y2 === 0;

/** The bridge a newcomer finds: sound to look at, but its long top beams buckle. */
export const weakBridge: readonly BridgeBeam[] = [
  ...Array.from({ length: 8 }, (_, k): BridgeBeam => [2 * k, 0, 2 * k + 2, 0]),
  ...[2, 6, 10].map((x): BridgeBeam => [x, 2, x + 4, 2]),
  ...[2, 6, 10, 14].map((x): BridgeBeam => [x, 0, x, 2]),
  ...[0, 4, 8, 12].flatMap((x): BridgeBeam[] => [
    [x, 0, x + 2, 2],
    [x + 2, 2, x + 4, 0],
  ]),
];

/** Metres: longer beams do not come. */
export const longestBeam = 12;
/** More would no longer move in a small part of a frame. */
export const mostBeams = 300;
const steps = bridgeSite.span / bridgeSite.cell,
  highest = 5,
  lowest = -4;
/** Whether a beam may end there: in the valley, clear of its floor. */
export const jointAllowed = (x: number, y: number) =>
  Number.isInteger(x) &&
  Number.isInteger(y) &&
  x >= 0 &&
  x <= steps &&
  y <= highest &&
  y >= lowest &&
  (y >= 0 ||
    bridgeSite.cell * y >
      groundAt(Math.min(bridgeSite.span - 0.01, Math.max(0.01, bridgeSite.cell * x))) + 0.2);
export const beamLength = ([x1, y1, x2, y2]: BridgeBeam) => bridgeSite.cell * Math.hypot(x2 - x1, y2 - y1);
const sameBeam = (a: BridgeBeam, b: BridgeBeam) =>
  a.every((v, k) => v === b[k]) || a.every((v, k) => v === b[(k + 2) % 4]);
/** Whether a joint lies on a beam between its ends. */
const liesOn = ([x1, y1, x2, y2]: BridgeBeam, [x, y]: readonly [number, number]) => {
  const along = (x - x1) * (x2 - x1) + (y - y1) * (y2 - y1);
  return (
    (x - x1) * (y2 - y1) === (y - y1) * (x2 - x1) && along > 0 && along < (x2 - x1) ** 2 + (y2 - y1) ** 2
  );
};
/** A beam cut wherever one of these joints lies on it. */
const cutAt = (beam: BridgeBeam, joints: readonly (readonly [number, number])[]): BridgeBeam[] => {
  const joint = joints.find((at) => liesOn(beam, at));
  return joint
    ? [...cutAt([beam[0], beam[1], ...joint], joints), ...cutAt([...joint, beam[2], beam[3]], joints)]
    : [beam];
};
const endsOf = ([x1, y1, x2, y2]: BridgeBeam) =>
  [
    [x1, y1],
    [x2, y2],
  ] as const;

/** The beams with one more; where it meets a joint, or ends on a beam, the two are joined. */
export function withBeam(beams: readonly BridgeBeam[], beam: BridgeBeam): readonly BridgeBeam[] {
  const cut = beams.flatMap((old) => cutAt(old, endsOf(beam))),
    added = cutAt(beam, cut.flatMap(endsOf)).filter((part) => !cut.some((old) => sameBeam(old, part)));
  return added.length ? [...cut, ...added] : beams;
}
/** Why this beam cannot be drawn, or nothing. */
export function beamRefusal(beams: readonly BridgeBeam[], beam: BridgeBeam): string | undefined {
  const next = withBeam(beams, beam);
  return beamLength(beam) > longestBeam
    ? `Too long: ${longestBeam} m at most`
    : next === beams
      ? 'There is one already'
      : next.length > mostBeams
        ? `${mostBeams} beams at most`
        : undefined;
}
/** The beam within `reach` metres of a place, but not at its joints, where a new one starts. */
export function beamNear(beams: readonly BridgeBeam[], x: number, y: number, reach: number) {
  let best: BridgeBeam | undefined,
    nearest = reach;
  for (const beam of beams) {
    const [x1, y1, x2, y2] = beam.map((v) => bridgeSite.cell * v),
      long = Math.hypot(x2 - x1, y2 - y1),
      along = ((x - x1) * (x2 - x1) + (y - y1) * (y2 - y1)) / long,
      off = Math.abs((x - x1) * (y2 - y1) - (y - y1) * (x2 - x1)) / long;
    if (along > 0.25 * long && along < 0.75 * long && off < nearest) {
      best = beam;
      nearest = off;
    }
  }
  return best;
}

/** What a beam is made of, in SI units. */
export type BeamKind = Readonly<{
  /** Cross-section, and how far from the middle line it lies on average (its radius of gyration). */
  area: number;
  spread: number;
  /** Half its height. */
  half: number;
  /** Mass a metre, with what lies on it. */
  mass: number;
}>;
export const beamKinds = {
  steel: { area: 0.004, spread: 0.1, half: 0.14, mass: 31 },
  road: { area: 0.008, spread: 0.2, half: 0.22, mass: 150 },
} as const satisfies Readonly<Record<string, BeamKind>>;
/**
 * Structural steel gives at 235 MPa. It is six times as stretchy here as in life, so that a loaded bridge visibly bends;
 * slender beams therefore also buckle at a sixth of the real push.
 */
export const bridgeSteel = { stiffness: 210e9 / 6, strength: 235e6, density: 7850 } as const;
export const bridgeGravity = 9.81;

/** What the trucks weigh, one after the other, in tonnes. */
export const truckLoads = [10, 14, 18, 24, 30, 38, 48, 60, 75, 95] as const;
