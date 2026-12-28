import { pieceKinds, type Building, type TornadoLand } from './tornado-land';

/**
 * What surveyors read a wind from, in mph: the expected value for a degree of damage on the Enhanced Fujita scale (Texas Tech
 * University, 2006, as its Wikipedia page lists them); for churches the scale of Environment Canada, in km/h there. From what is
 * worst downward.
 */
export const damageSigns = {
  house: [
    { walls: 1, mph: 170, name: 'a house without walls' },
    { walls: 0.6, mph: 152, name: 'a house with most walls down' },
    { walls: 0.01, mph: 132, name: 'a house with walls down' },
    { roof: 0.5, mph: 122, name: 'a house without most of its roof' },
    { roof: 0.01, mph: 97, name: 'a house roof torn open' },
  ],
  church: [
    { walls: 1, mph: 315 / 1.609, name: 'the church, all of it' },
    { walls: 0.5, mph: 270 / 1.609, name: 'the church with most walls down' },
    { walls: 0.01, mph: 225 / 1.609, name: 'the church with walls down' },
    { roof: 0.5, mph: 185 / 1.609, name: 'the church without most of its roof' },
    { tower: true, mph: 185 / 1.609, name: 'the steeple' },
    { roof: 0.01, mph: 115 / 1.609, name: 'the church roof torn open' },
  ],
  barn: [
    { walls: 0.8, mph: 112, name: 'the barn, all of it' },
    { walls: 0.01, mph: 97, name: 'the barn with walls down' },
    { roof: 0.5, mph: 90, name: 'the barn without most of its roof' },
    { roof: 0.01, mph: 74, name: 'the barn roof torn open' },
  ],
} as const;
type Sign = Readonly<{ walls?: number; roof?: number; tower?: true; mph: number; name: string }>;
/** Sheds count as barns; for a water tower the scale has no entry. */
const signsOf: Readonly<Record<Building['kind'], readonly Sign[]>> = {
  ...damageSigns,
  shed: damageSigns.barn.map((sign) => ({ ...sign, name: sign.name.replace('the barn', 'a shed') })),
  tower: [],
};
/** Trees uprooted and snapped, and a wooden frame of a power line broken. */
const others = { uprooted: 91, snapped: 107, frame: 118 } as const;
/** From which mph on each class counts, EF0 to EF5. */
const classes = [65, 86, 111, 136, 166, 201] as const;
const metres = 0.44704;

const roofs = new Set<number>([pieceKinds.sheet, pieceKinds.panel]),
  walls = new Set<number>([pieceKinds.board, pieceKinds.wall, pieceKinds.masonry]);

export type TornadoDamage = Readonly<{
  /** How many buildings have lost something, of how many, and how many trees are down. */
  buildings: number;
  of: number;
  trees: number;
  /** The rating by the worst damage: its class, what it is read from, and the winds in m/s that the class stands for. */
  rating?: Readonly<{ ef: number; by: string; winds: readonly [from: number, to?: number] }>;
}>;

/** What a surveyor finds: `gone` says whether the wind has taken a piece, `uprooted` and `snapped` how many trees it felled. */
export function tornadoDamage(
  { pieces, buildings }: Pick<TornadoLand, 'pieces' | 'buildings'>,
  gone: (piece: number) => boolean,
  trees: Readonly<{ uprooted: number; snapped: number }>,
): TornadoDamage {
  let hit = 0,
    mph = 0,
    by = '';
  const found = (value: number, name: string) => {
    if (value > mph) {
      [mph, by] = [value, name];
    }
  };
  for (const { kind, from, to } of buildings) {
    const all = { roof: 0, walls: 0 },
      lost = { roof: 0, walls: 0 };
    let tower = false,
      any = false;
    for (let k = from; k < to; k++) {
      const is = pieces[k][3],
        part = roofs.has(is) ? 'roof' : walls.has(is) ? 'walls' : undefined;
      if (part) {
        all[part]++;
      }
      if (gone(k)) {
        any = true;
        tower ||= is === pieceKinds.steeple;
        if (part) {
          lost[part]++;
        }
      }
    }
    hit += any ? 1 : 0;
    const sign = signsOf[kind].find(
      (one) =>
        (one.walls && lost.walls && lost.walls >= one.walls * all.walls) ||
        (one.roof && lost.roof && lost.roof >= one.roof * all.roof) ||
        (one.tower && tower),
    );
    if (sign) {
      found(sign.mph, sign.name);
    }
  }
  // One tree may have been rotten.
  if (trees.uprooted + trees.snapped > 2) {
    found(others.uprooted, 'trees uprooted');
  }
  if (trees.snapped > 2) {
    found(others.snapped, 'tree trunks snapped');
  }
  if (pieces.some(([, , , kind], k) => kind === pieceKinds.frame && gone(k))) {
    found(others.frame, 'broken poles of the power line');
  }
  const ef = classes.findLastIndex((from) => Math.round(mph) >= from);
  return {
    buildings: hit,
    of: buildings.length,
    trees: trees.uprooted + trees.snapped,
    ...(ef >= 0 && {
      rating: {
        ef,
        by,
        winds:
          ef + 1 < classes.length
            ? [classes[ef] * metres, (classes[ef + 1] - 1) * metres]
            : [classes[ef] * metres],
      },
    }),
  };
}
/** Before the storm. */
export const undamaged = (land: Pick<TornadoLand, 'pieces' | 'buildings'>): TornadoDamage =>
  tornadoDamage(land, () => false, { uprooted: 0, snapped: 0 });
