/**
 * How a crack runs through clear plastic at rest (runtime/plastic-solve.ts). It is a path, not a set of cells: its tip
 * goes where the load round it points, so a slanted one comes out as clean as a straight one. Lengths are cells, a
 * direction is an angle, and the stiffness is 1. The solver knows the shift under two pulls at once; what is said of
 * a tip is said of each, and any other pull is a mix of the two.
 */
export type CrackPoint = Readonly<{ x: number; y: number }>;

/** Half the width of the gap. A slanted gap under 2.9 wide leaves cells that hang together by their corners. */
export const crackGap = 1.5;
/** The load at a tip is a mean over the cells between these distances. */
export const tipRing = { from: 5, to: 13 } as const;
/** The nodes of a piece of the grid, four numbers each, row by row from (x, y) on. */
export type NodeWindow = Readonly<{ values: Float32Array; x: number; y: number; wide: number }>;

const { hypot, sin, cos, min, max, floor, ceil, PI } = Math;

/** How far a place lies from the path. */
export function fromPath(path: readonly CrackPoint[], x: number, y: number) {
  let near = Infinity;
  for (let k = 1; k < path.length; k++) {
    const a = path[k - 1],
      dx = path[k].x - a.x,
      dy = path[k].y - a.y,
      t = max(0, min(1, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1)));
    near = min(near, hypot(x - a.x - t * dx, y - a.y - t * dy));
  }
  return near;
}

/** Takes the last stretch of the path out of the cells (four numbers each, `nx` a row) and tells which have changed. */
export function cutCells(cells: Float32Array, nx: number, path: readonly CrackPoint[]) {
  const end = path.slice(-6),
    [a, b] = path.slice(-2),
    changed: number[] = [];
  for (let j = floor(min(a.y, b.y) - 3); j <= max(a.y, b.y) + 2; j++) {
    for (let i = floor(min(a.x, b.x) - 3); i <= max(a.x, b.x) + 2; i++) {
      const to = 4 * (j * nx + i);
      if (i < 0 || i >= nx || !cells[to] || cells[to] > 1) {
        continue;
      }
      let left = 0;
      for (let s = 0; s < 64; s++) {
        left += fromPath(end, i + ((s % 8) + 0.5) / 8, j + ((s >> 3) + 0.5) / 8) > crackGap ? 1 / 64 : 0;
      }
      if (left < cells[to]) {
        cells[to] = left && max(0.02, left);
        changed.push(to / 4);
      }
    }
  }
  return changed;
}

/** Draws the last stretch of the path as far as `share` of it: cuts it out of the depths (two a node), and tells where. */
export function cutDepths(depths: Float32Array, nx: number, path: readonly CrackPoint[], share = 1) {
  const [a, b] = path.slice(-2),
    end = { x: a.x + share * (b.x - a.x), y: a.y + share * (b.y - a.y) },
    // The smooth curve through the depths looks two nodes round.
    box = {
      x: max(0, floor(min(a.x, end.x) - 8)),
      y: max(0, floor(min(a.y, end.y) - 8)),
      toX: min(nx, ceil(max(a.x, end.x) + 8)),
      toY: min(depths.length / 2 / (nx + 1) - 1, ceil(max(a.y, end.y) + 8)),
    };
  for (let j = box.y; j <= box.toY; j++) {
    for (let i = box.x; i <= box.toX; i++) {
      const to = 2 * (j * (nx + 1) + i);
      depths[to] = min(depths[to], fromPath([a, end], i, j) - crackGap);
    }
  }
  return box;
}

/** The load at a tip that opens the crack, and the one that slides its sides along each other. */
export type TipLoad = Readonly<{ open: number; slide: number }>;

/**
 * The load at a tip that runs towards `turn`, for both pulls: the work that the shift does together with the known
 * shift round a crack (interaction integral), so the few wrong cells right at the tip do not count.
 */
export function tipLoads(
  shift: NodeWindow,
  cells: Float32Array,
  nx: number,
  tip: CrackPoint,
  turn: number,
  poisson: number,
): readonly [TipLoad, TipLoad] {
  const c = 1 / (1 - poisson ** 2),
    shear = 1 / (2 * (1 + poisson)),
    kappa = (3 - poisson) / (1 + poisson),
    [tx, ty] = [cos(turn), sin(turn)],
    { values, wide } = shift,
    { from, to } = tipRing,
    sum = [0, 0, 0, 0],
    // How far the plastic round the tip has turned, and what a turn of 1 would add by mistake.
    turned = [0, 0],
    byTurn = [0, 0];
  let weight = 0;
  for (let j = floor(tip.y - to); j < tip.y + to; j++) {
    for (let i = max(0, floor(tip.x - to)); i < min(nx, tip.x + to); i++) {
      const there = cells[4 * (j * nx + i)],
        dx = i + 0.5 - tip.x,
        dy = j + 0.5 - tip.y,
        r = hypot(dx, dy);
      if (!there || r < from || r > to) {
        continue;
      }
      const a = Math.atan2(tx * dy - ty * dx, tx * dx + ty * dy),
        // How the weight falls from 1 inside to 0 outside, along the crack and across.
        fall = -1 / (to - from),
        qx = fall * cos(a),
        qy = fall * sin(a),
        n = (j - shift.y) * wide + i - shift.x,
        at = (node: number, axis: number) => values[4 * node + axis],
        known = [0, 1].map((mode) => nearTip(r, a, mode, kappa, shear));
      weight += there;
      known.forEach(({ sy, sxy }, mode) => (byTurn[mode] += there * (sxy * qx + sy * qy)));
      for (let load = 0; load < 2; load++) {
        const s = 2 * load,
          slope = (axis: number, right: number, up: number) =>
            (right * (at(n + 1, axis) - at(n + wide, axis)) +
              up * (at(n + wide, axis) - at(n + 1, axis)) +
              (right + up) * (at(n + wide + 1, axis) - at(n, axis))) /
            2,
          // In the crack's own frame: along it, and across.
          [ax, bx] = [slope(s, tx, ty), slope(s + 1, tx, ty)],
          [ay, by] = [slope(s, -ty, tx), slope(s + 1, -ty, tx)],
          xx = tx * ax + ty * bx,
          yx = -ty * ax + tx * bx,
          xy = tx * ay + ty * by,
          yy = -ty * ay + tx * by,
          sx = c * (xx + poisson * yy),
          sy = c * (yy + poisson * xx),
          sxy = shear * (xy + yx);
        turned[load] += (there * (yx - xy)) / 2;
        known.forEach((one, mode) => {
          const work = sx * one.xx + sy * one.yy + sxy * (one.xy + one.yx);
          sum[2 * load + mode] +=
            there *
            ((sx * one.xx + sxy * one.yx + one.sx * xx + one.sxy * yx - work) * qx +
              (sxy * one.xx + sy * one.yx + one.sxy * xx + one.sy * yx) * qy);
        });
      }
    }
  }
  const of = (load: number, mode: number) =>
    (sum[2 * load + mode] - (turned[load] / weight) * byTurn[mode]) / 2;
  return [
    { open: of(0, 0), slide: of(0, 1) },
    { open: of(1, 0), slide: of(1, 1) },
  ];
}

/** The nodes that `tipLoads` reads round a tip. */
export function tipNodes(tip: CrackPoint, nx: number, ny: number) {
  const { to } = tipRing,
    x = max(0, floor(tip.x - to)),
    y = max(0, floor(tip.y - to));
  return { x, y, wide: min(nx, ceil(tip.x + to)) - x + 1, high: min(ny, ceil(tip.y + to)) - y + 1 };
}

/** The slopes of the shift and the stress round the tip of a long crack under a load of 1 that opens it (0) or slides it (1). */
function nearTip(r: number, a: number, mode: number, kappa: number, shear: number) {
  const s = sin(a / 2),
    c = cos(a / 2),
    s3 = sin(1.5 * a),
    c3 = cos(1.5 * a),
    f = 1 / Math.sqrt(2 * PI * r),
    [sx, sy, sxy] = mode
      ? [-f * s * (2 + c * c3), f * s * c * c3, f * c * (1 - s * s3)]
      : [f * c * (1 - s * s3), f * c * (1 + s * s3), f * s * c * c3],
    // The shift is g r shape(a), along the crack and across; `turned` is how the shape changes with the angle.
    g = f / (2 * shear),
    shape = mode
      ? [s * (kappa + 1 + 2 * c * c), -c * (kappa - 1 - 2 * s * s)]
      : [c * (kappa - 1 + 2 * s * s), s * (kappa + 1 - 2 * c * c)],
    turned = mode
      ? [(c * (kappa + 1 + 2 * c * c)) / 2 - 2 * s * c * s, (s * (kappa - 1 - 2 * s * s)) / 2 + 2 * c * s * c]
      : [
          (-s * (kappa - 1 + 2 * s * s)) / 2 + 2 * c * s * c,
          (c * (kappa + 1 - 2 * c * c)) / 2 + 2 * s * c * s,
        ],
    slope = (k: number) => {
      const out = g * (shape[k] / 2),
        round = g * turned[k];
      return [out * cos(a) - round * sin(a), out * sin(a) + round * cos(a)];
    },
    [xx, xy] = slope(0),
    [yx, yy] = slope(1);
  return { sx, sy, sxy, xx, xy, yx, yy };
}

/** Where a crack turns to under this load, from its own direction, and how much of the load tears there. */
export function nextTurn({ open, slide }: TipLoad): Readonly<{ turn: number; load: number }> {
  // Towards the side where the pull round the tip is greatest (Erdogan and Sih, 1963).
  const turn = slide ? 2 * Math.atan((open - hypot(open, Math.sqrt(8) * slide)) / (4 * slide)) : 0,
    c = cos(turn / 2);
  return { turn, load: c * (open * c * c - 1.5 * slide * sin(turn)) };
}

/** How far a crack runs between two rest states, and how long a new one is: long enough to feel the plastic round it. */
export const crackStep = 8;
/**
 * The load at which plastic tears, as a stretch: a mean over a millimetre where there is no crack yet, and at a tip
 * the load of `tipLoads`. Set so that a new crack of `crackStep` runs on by itself; real rubber takes far more.
 */
export const tears = { pull: 0.04, tip: 0.18 } as const;

export type Crack = Readonly<{
  path: readonly CrackPoint[];
  /** Where its tip points, and whether it has come out at an edge. */
  turn: number;
  through: boolean;
}>;
type Depth = (x: number, y: number) => number;

const ahead = ({ x, y }: CrackPoint, turn: number, by: number) => ({
  x: x + by * cos(turn),
  y: y + by * sin(turn),
});
/** How far it is from a place to the edge, or `most`. */
const toEdge = (from: CrackPoint, turn: number, most: number, depth: Depth) => {
  for (let by = 0; by <= most; by++) {
    const { x, y } = ahead(from, turn, by);
    if (depth(x, y) <= 0) {
      return by;
    }
  }
  return most;
};

/** New cracks across the greatest pull (its angle is `pull`): one from the edge nearby, or two back to back inside. */
export function openCrack(at: CrackPoint, pull: number, depth: Depth): readonly Crack[] {
  const [turn, back] = [pull + PI / 2, pull - PI / 2].toSorted((a, b) => {
    const [p, q] = [ahead(at, a, crackStep), ahead(at, b, crackStep)];
    return depth(q.x, q.y) - depth(p.x, p.y);
  });
  if (toEdge(at, back, crackStep, depth) === crackStep) {
    return [turn, back].map((way) => ({
      path: [at, ahead(at, way, crackStep / 2)],
      turn: way,
      through: false,
    }));
  }
  const inside = ahead(at, turn, crackStep),
    edge = ahead(inside, back, toEdge(inside, back, 2 * crackStep, depth));
  return [{ path: [ahead(edge, back, 3), ahead(edge, turn, crackStep - crackGap)], turn, through: false }];
}

/** The crack's tip: the end of its gap. */
export const tipOf = ({ path, turn }: Crack) => ahead(path[path.length - 1], turn, crackGap);

/**
 * The crack one step on under this load, or itself where it holds. With the hand at its limit (`most`) it goes straight
 * on: the last bridge would turn further than the solver can follow, and tear.
 */
export function runCrack(crack: Crack, load: TipLoad, depth: Depth, most = false): Crack {
  const { turn: by, load: at } = nextTurn(load),
    runs = at >= tears.tip;
  if (crack.through || (!runs && !most)) {
    return crack;
  }
  const turn = crack.turn + (runs ? by : 0),
    { path } = crack,
    end = path[path.length - 1],
    reach = crackStep + crackGap + tipRing.to,
    // From a cell before the gap's end on, which is an edge too.
    clear = crackGap + 1,
    left = toEdge(ahead(end, turn, clear), turn, reach, depth),
    through = left < reach;
  // The last bit goes straight: the ring round the tip no longer fits.
  return {
    path: [...path, ahead(end, turn, through ? left + clear + crackGap + 1 : crackStep)],
    turn,
    through,
  };
}

/** The cells that no longer hang on anything that is held up: rails alone (`slides`) let a piece go. */
export function looseCells(cells: Float32Array, nx: number) {
  const seen = new Uint8Array(cells.length / 4),
    next: number[] = [];
  const visit = (e: number) => {
    if (cells[4 * e] && !seen[e]) {
      seen[e] = 1;
      next.push(e);
    }
  };
  for (let e = 0; e < seen.length; e++) {
    if (cells[4 * e + 3]) {
      visit(e);
    }
  }
  for (let e = next.pop(); e !== undefined; e = next.pop()) {
    // No shape comes near the picture's edge.
    [e - 1, e + 1, e - nx, e + nx].forEach(visit);
  }
  const loose: number[] = [];
  for (let e = 0; e < seen.length; e++) {
    if (cells[4 * e] && !seen[e]) {
      loose.push(e);
    }
  }
  return loose;
}
