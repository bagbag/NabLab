/** Millimetres: the picture, with its middle at 0, 0 and y up. */
export const glassView = { width: 104, height: 65 } as const;
/** Half its sides. */
export const glassPane = { wide: 40, high: 25 } as const;
/** Millimetres from one cell to the next. The strength at a crack belongs to it, and falls with the root of a longer one. */
const cell = 0.34;

/**
 * The pane has two layers of the same cells: the skin of both its faces, and the core between them, twice as thick.
 * Stresses are shares of the glass's stiffness, times are microseconds.
 */
export const glass = {
  /** Stiffness over density, in mm²/µs²: sound runs at 5.5 mm/µs. */
  stiff: 30,
  /** The stiffness itself. */
  megapascals: 70000,
  /** How stiff a side is against sliding. */
  slide: 0.35,
  /** Pull in the core of toughened glass, and twice that push in its skin. */
  tension: 0.0027,
  /** How much more or less of it a spot has where the cooling jets hit or missed. */
  uneven: 0.15,
  /** What a side bears inside, at the scratched surface, and beside a crack; by chance up to `spread` more or less. */
  whole: 0.02,
  scratched: 0.006,
  cracked: 0.0022,
  spread: 0.25,
  /** mm/µs: no crack opens faster, as measured in real glass. */
  crack: 1.5,
  /** What holds the layers together. */
  couple: 0.15,
  /** µs: the glass's own friction. */
  damp: 0.005,
  /** Of the speed, a µs. */
  drag: 0.002,
} as const;
/** A blow of size 1 pushes the skin apart with this force round so many mm, for so many µs. */
export const glassBlow = { force: 0.08, radius: 2, lasts: 40 } as const;

/** A number between 0 and 1 that is always the same for the same inputs. */
const chance = (...parts: readonly number[]) => {
  const v =
    Math.sin(parts.reduce((sum, part, k) => sum + part * [12.9898, 78.233, 37.719][k], 0)) * 43758.5453;
  return v - Math.floor(v);
};

/** Glass in irregular cells, each joined to its neighbours along the side they share. */
export type GlassCells = Readonly<{
  count: number;
  x: readonly number[];
  y: readonly number[];
  /** Square millimetres. */
  area: readonly number[];
  /** Per cell where its sides start in `sides`, and where the last one's end. */
  first: readonly number[];
  /** Round each cell in turn: a corner from its middle, and the joint of the side from there on, or -1 at the rim. */
  sides: readonly Readonly<{ x: number; y: number; joint: number }>[];
  /** The two cells, and the ends of the side they share. */
  joints: readonly Readonly<{ a: number; b: number; ends: readonly [number, number, number, number] }>[];
}>;

function cutPane(): GlassCells {
  const { wide, high } = glassPane,
    rise = cell * Math.sqrt(0.75),
    columns = Math.ceil((2 * wide) / cell) + 6,
    rows = Math.ceil((2 * high) / rise) + 6,
    grid = new Int32Array(columns * rows).fill(-1),
    spots: number[] = [],
    x: number[] = [],
    y: number[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < columns; c++) {
      const px = (c - columns / 2 + (r % 2) / 2 + 0.62 * (chance(c, r, 1) - 0.5)) * cell,
        py = (r - rows / 2) * rise + 0.62 * (chance(c, r, 2) - 0.5) * cell;
      if (Math.min(wide - Math.abs(px), high - Math.abs(py)) > 0.3 * cell) {
        grid[r * columns + c] = x.length;
        spots.push(r * columns + c);
        x.push(px);
        y.push(py);
      }
    }
  }
  const area: number[] = [],
    first = [0],
    sides: GlassCells['sides'][number][] = [],
    joints: GlassCells['joints'][number][] = [],
    // The joints a cell has with later ones, by that cell.
    ahead = x.map(() => new Map<number, number>());
  type Corner = Readonly<{ x: number; y: number; to: number }>;
  for (let i = 0; i < x.length; i++) {
    // What is nearer to it than to any other, and inside the pane.
    let shape: Corner[] = [
      { x: -wide - x[i], y: -high - y[i], to: -1 },
      { x: wide - x[i], y: -high - y[i], to: -1 },
      { x: wide - x[i], y: high - y[i], to: -1 },
      { x: -wide - x[i], y: high - y[i], to: -1 },
    ];
    for (let dr = -2; dr <= 2; dr++) {
      for (let dc = -3; dc <= 3; dc++) {
        const j = grid[spots[i] + dr * columns + dc] ?? -1;
        if (j < 0 || j === i) {
          continue;
        }
        const dx = x[j] - x[i],
          dy = y[j] - y[i],
          reach = (dx * dx + dy * dy) / 2,
          next: Corner[] = [];
        for (let k = 0; k < shape.length; k++) {
          const p = shape[k],
            q = shape[(k + 1) % shape.length],
            past = p.x * dx + p.y * dy - reach,
            then = q.x * dx + q.y * dy - reach;
          if (past <= 0) {
            next.push(p);
          }
          if (past <= 0 !== then <= 0) {
            const share = past / (past - then);
            next.push({
              x: p.x + share * (q.x - p.x),
              y: p.y + share * (q.y - p.y),
              to: past <= 0 ? j : p.to,
            });
          }
        }
        shape = next;
      }
    }
    let twice = 0;
    shape.forEach((p, k) => {
      const q = shape[(k + 1) % shape.length];
      twice += p.x * q.y - p.y * q.x;
      if (p.to > i) {
        ahead[i].set(p.to, joints.length);
        joints.push({ a: i, b: p.to, ends: [x[i] + p.x, y[i] + p.y, x[i] + q.x, y[i] + q.y] });
      }
      const joint = p.to < 0 ? undefined : ahead[Math.min(i, p.to)].get(Math.max(i, p.to));
      sides.push({ x: p.x, y: p.y, joint: joint ?? -1 });
    });
    area.push(twice / 2);
    first.push(sides.length);
  }
  return { count: x.length, x, y, area, first, sides, joints };
}
let made: GlassCells | undefined;
/** The pane's cells, the same for every pane. */
export const paneCells = () => (made ??= cutPane());

/** What cooling leaves uneven, -1 to 1: the jets stood in rows 11 mm apart. */
export const coolingSpots = (x: number, y: number) => {
  const turn = (2 * Math.PI) / 11;
  return (
    (Math.cos(turn * x) + Math.cos(turn * (0.5 * x + 0.866 * y)) + Math.cos(turn * (0.5 * x - 0.866 * y))) / 3
  );
};
/** Chance of a joint, 0 to 1: how sound the glass is there. */
export const soundness = (joint: number) => chance(joint, 0, 3);
