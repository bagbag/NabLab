/**
 * A tree in a storm, in SI units and one plane: some thousand beams stiffly joined, from the twigs to the roots, which lie
 * in ground that yields. The wind pushes its leaves and its bark, each by how fast the air passes it.
 *
 * Every step is one of implicit Euler. A tree's matrix, solved from the twigs to the root and back, fills in nowhere, so
 * stiff wood costs no more than soft (Featherstone, Rigid Body Dynamics Algorithms, 2008, has the same order).
 */
export const treeStep = 1 / 120;

/** Green beech: how stiff (Pa), where it breaks in a bend (Pa), and how heavy (kg/m³). USDA Wood Handbook, table 5-3. */
export const greenWood = { stiff: 9.5e9, breaks: 59e6, density: 1000 } as const;
export const treeBuild = {
  high: 21,
  /** Where its crown begins and how wide it is. */
  low: 4.2,
  wide: 11,
  /** How deep the crown is, seen from the side: the picture's plane stands for all of it. */
  deep: 8.5,
  /** The trunk at breast height, 1.3 m. */
  trunk: 0.4,
  /** At the ground it is wider by this share, and that is gone over so many metres. */
  foot: 0.55,
  flare: 0.75,
  /** Square metres of leaves, and what they weigh with the shoots that bear them, in kg/m². */
  leaves: 300,
  leafWeight: 0.55,
} as const;
/** Thinner wood, once broken off, only flies and falls. */
export const lightWood = 0.05;

/** The ground: metres the root plate reaches to a side and down, then cohesion (Pa) and weight (N/m³). All four are chosen. */
export type Ground = Readonly<{ reach: number; depth: number; cohesion: number; weight: number }>;
export const grounds = {
  firm: { reach: 1.7, depth: 0.8, cohesion: 8e3, weight: 18e3 },
  deep: { reach: 2.6, depth: 1.5, cohesion: 28e3, weight: 19e3 },
  wet: { reach: 1.7, depth: 0.8, cohesion: 3e3, weight: 14e3 },
  shallow: { reach: 1.8, depth: 0.45, cohesion: 8e3, weight: 18e3 },
} as const satisfies Record<string, Ground>;
export type GroundKind = keyof typeof grounds;
export const groundKinds = ['firm', 'deep', 'wet', 'shallow'] as const satisfies readonly GroundKind[];

const gravity = 9.81;
export const airDensity = 1.2;
/** Seconds: how strongly green wood and its joints damp a bend. */
const woodDamping = 0.012;
/**
 * Drag over an area of leaves at 5 m/s. They fold and turn away in the wind, so that the push grows less than with its
 * square; bark does not.
 */
export const leafDrag = 0.08,
  leafFolds = -0.25,
  barkDrag = 0.5;
/** Newtons a metre a cubic metre of ground gives under a root, per square metre. */
const groundStiff = 1.5e6;
/** Bits of root to a side. */
const rootBits = 5;
/** Metres a root may lift before what held its rim has torn. */
const tears = 0.05;
/** How fast turf throws back what sinks into it, and brakes what slides over it, per second. */
const turf = 25,
  rubs = 12;
/** Metres a second from which leaves tear off, and the share of them a second at twice that. */
const leavesTear = 17,
  leavesGo = 0.03;
/** Nodes: those that grew, and one more for every break. */
const room = 1800;

/** What a wind field tells: velocities in m/s, x then y, at the middles of cells, from the lower left. */
export type WindField = Readonly<{
  /** Metres from the trunk to the left edge. */
  left: number;
  cell: number;
  across: number;
  up: number;
  speed: Float32Array;
}>;
/** A bit of root in the ground: where it was laid, how far the ground has given way there, and what it holds. */
type Hold = {
  readonly node: number;
  readonly x: number;
  readonly y: number;
  readonly weight: number;
  readonly rim: number;
  readonly bears: number;
  readonly slides: number;
  readonly stiff: number;
  up: number;
  side: number;
  torn: number;
  /** How near the ground is to giving way here: 1 where it lifts, -1 where it is pressed in. */
  load: number;
};
/** Light wood that broke off: a stiff piece that flies. */
type Loose = {
  readonly nodes: readonly number[];
  x: number;
  y: number;
  vx: number;
  vy: number;
  turn: number;
};
export type TreeBreak = Readonly<{
  what: 'twig' | 'branch' | 'trunk' | 'root';
  time: number;
  x: number;
  y: number;
  /** Metres thick. */
  thick: number;
}>;
export type Tree = ReturnType<typeof createTree>;

export function chances(seed: number) {
  let s = seed >>> 0;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32;
}

/** The tree's nodes, each with the one it grew from, the thickness of the wood between them and the leaves at its end. */
function grow({ reach, depth }: Ground) {
  const { high, low, wide, trunk, foot, flare, leaves } = treeBuild,
    chance = chances(1),
    nodes: { x: number; y: number; from: number; thick: number; leaf: number; hard: number }[] = [
      { x: 0, y: 0, from: -1, thick: 0, leaf: 0, hard: 1 },
    ],
    middle = (low + high) / 2,
    half = (high - low) / 2,
    inside = (x: number, y: number) => (x / (wide / 2)) ** 2 + ((y - middle) / half) ** 2 < 1;
  const branch = (start: number, angle: number, length: number, level: number) => {
    // Knots and joints weaken grown wood, and no two branches are equally strong.
    const hard = Math.max(
        0.45,
        0.72 + 0.12 * Math.sqrt(-2 * Math.log(chance() + 1e-9)) * Math.cos(2 * Math.PI * chance()),
      ),
      path: number[] = [],
      bit = [0.8, 0.8, 0.7, 0.7][level];
    let at = start,
      a = angle,
      side = chance() < 0.5 ? 1 : -1;
    for (let gone = 0; gone < length;) {
      const long = Math.min(bit, length - gone + 0.05);
      a +=
        (chance() - 0.5) * (level ? 0.28 : 0.12) +
        (level ? 0.05 * Math.sign(Math.PI / 2 - a) : (Math.PI / 2 - a) * 0.3);
      const x = nodes[at].x + long * Math.cos(a),
        y = nodes[at].y + long * Math.sin(a);
      if (level && !inside(x, y)) {
        break;
      }
      nodes.push({ x, y, from: at, thick: 0, leaf: 0, hard: level ? hard : 0.8 });
      at = nodes.length - 1;
      gone += long;
      path.push(at);
      if (level < 3 && (level ? gone > (level === 1 ? 1 : 0.6) : y > low)) {
        side = -side;
        const open = level ? 0.75 : 1.15 - (0.5 * (y - low)) / (high - low);
        branch(
          at,
          a + side * (open + 0.3 * (chance() - 0.5)),
          level ? (length - gone) * 0.55 + 0.4 : wide * 0.62,
          level + 1,
        );
      }
    }
    // A shoot bears leaves along its last bits.
    const last = path.length ? path.slice(-3) : [at];
    last.forEach((k) => (nodes[k].leaf += 1 / last.length));
  };
  branch(0, Math.PI / 2, high - 0.8, 0);
  // The wood is as thick as the leaves it bears need it: Shinozaki's pipes (1964), a little slimmer toward the foot.
  const shoots = nodes.reduce((sum, { leaf }) => sum + leaf, 0),
    bears = nodes.map((node) => (node.leaf *= leaves / shoots));
  for (let i = nodes.length - 1; i > 0; i--) {
    bears[nodes[i].from] += bears[i];
  }
  nodes.forEach((node, i) => {
    node.thick = trunk * (bears[i] / leaves) ** (1 / 2.2) * (1 + foot * Math.exp(-node.y / flare));
  });
  const wood = nodes.length;
  for (const side of [-1, 1]) {
    for (let k = 1, from = 0; k <= rootBits; k++) {
      nodes.push({
        x: (side * reach * k) / rootBits,
        y: -0.55 * depth * (k / rootBits) ** 0.8,
        from,
        // All roots to that side in one.
        thick: 0.75 * trunk * (1 - (0.72 * (k - 1)) / (rootBits - 1)),
        leaf: 0,
        hard: 1,
      });
      from = nodes.length - 1;
    }
  }
  return { nodes, wood };
}

/** A whole tree that does not bear its weight yet. */
function createTree(kind: GroundKind) {
  const ground: Ground = grounds[kind],
    { nodes, wood } = grow(ground),
    count = nodes.length,
    numbers = (of?: (node: (typeof nodes)[number]) => number) => {
      const all = new Float64Array(room);
      if (of) {
        nodes.forEach((node, i) => (all[i] = of(node)));
      }
      return all;
    },
    tree = {
      kind,
      /** Nodes so far: a break adds one. The first is the foot of the trunk. */
      count,
      /** Of them the first so many are above the ground, the next ones roots. */
      wood,
      roots: count - wood,
      x: numbers(({ x }) => x),
      y: numbers(({ y }) => y),
      /** How far each has turned from how it grew. */
      turned: numbers(),
      vx: numbers(),
      vy: numbers(),
      spin: numbers(),
      mass: numbers(),
      inertia: numbers(),
      from: Int32Array.from({ length: room }, (_, i) => nodes[i]?.from ?? -1),
      thick: numbers(({ thick }) => thick),
      /** Square metres of leaves it still has, and had. */
      leaf: numbers(({ leaf }) => leaf),
      grown: numbers(({ leaf }) => leaf),
      hard: numbers(({ hard }) => hard),
      long: numbers(),
      angle: numbers(),
      /** The way the wood goes on at each node as it grew, and what grew on from there: the thickest. */
      heads: numbers(),
      next: new Int32Array(room).fill(-1),
      /** The trunk up to its thin top. */
      stem: new Uint8Array(room),
      /** Light wood that has left the tree. */
      loose: new Uint8Array(room),
      /** How near each beam is to its end: 1 breaks. The stresses over its strength: pulled along, and bent at both ends. */
      load: numbers(),
      pull: numbers(),
      bendLow: numbers(),
      bendHigh: numbers(),
      /** Newtons a hand puts on a node. */
      hand: undefined as { node: number; x: number; y: number } | undefined,
      holds: [] as Hold[],
      flying: [] as Loose[],
      breaks: [] as TreeBreak[],
      time: 0,
      order: undefined as Int32Array | undefined,
    };
  for (let i = 1; i < count; i++) {
    const p = nodes[i].from,
      first = tree.next[p];
    if (first < 0 || nodes[i].thick > nodes[first].thick) {
      tree.next[p] = i;
    }
  }
  for (let at = 0; at >= 0 && nodes[at].thick > 0.2 * treeBuild.trunk; at = tree.next[at]) {
    tree.stem[at] = 1;
  }
  for (let i = 0; i < count; i++) {
    const p = nodes[i].from;
    tree.mass[i] += nodes[i].leaf * treeBuild.leafWeight;
    if (p < 0) {
      continue;
    }
    const dx = nodes[i].x - nodes[p].x,
      dy = nodes[i].y - nodes[p].y,
      long = Math.hypot(dx, dy),
      { mass, inertia } = barLumps(nodes[i].thick, long);
    tree.long[i] = long;
    tree.angle[i] = Math.atan2(dy, dx);
    for (const k of [i, p]) {
      tree.mass[k] += mass;
      tree.inertia[k] += inertia;
    }
  }
  for (let i = 0; i < count; i++) {
    const on = tree.next[i] < 0 ? i : tree.next[i],
      from = i ? tree.angle[i] : Math.PI / 2;
    tree.heads[i] = from + 0.5 * Math.atan2(Math.sin(tree.angle[on] - from), Math.cos(tree.angle[on] - from));
  }
  // The roots hold a round plate of ground, each bit the part of it that lies as far out; its rim shears off.
  const { reach, depth, cohesion, weight } = ground,
    half = (u: number) => (u * Math.sqrt(1 - u * u) + Math.asin(u)) * reach * reach;
  for (let i = wood; i < count; i++) {
    const k = ((i - wood) % rootBits) + 1,
      inner = k === 1 ? 0 : (k - 0.5) / rootBits,
      outer = Math.min(1, (k + 0.5) / rootBits),
      area = half(outer) - half(inner),
      heavy = area * depth * weight;
    tree.mass[i] += heavy / gravity;
    tree.holds.push({
      node: i,
      x: nodes[i].x,
      y: nodes[i].y,
      weight: heavy,
      rim: 2 * reach * (Math.asin(outer) - Math.asin(inner)) * depth * cohesion,
      bears: area * (6 * cohesion + 3 * weight * depth),
      slides: 1.5 * area * cohesion + 0.5 * heavy,
      stiff: area * groundStiff,
      up: 0,
      side: 0,
      torn: 0,
      load: 0,
    });
  }
  return tree;
}
/** Half a round bar's mass, and its resistance to turning as an end feels it. */
function barLumps(thick: number, long: number) {
  const mass = (greenWood.density * Math.PI * thick ** 2 * long) / 8;
  return { mass, inertia: (mass * long * long) / 12 + (mass * thick ** 2) / 16 };
}

const isRoot = ({ wood, roots }: Tree, i: number) => i >= wood && i < wood + roots;

/** All that is still in the solver, each node after the one it hangs on. */
function orderOf(tree: Tree) {
  const kids: number[][] = Array.from({ length: tree.count }, () => []),
    out: number[] = [],
    open: number[] = [];
  for (let i = 0; i < tree.count; i++) {
    if (tree.loose[i]) {
      continue;
    }
    (tree.from[i] < 0 ? open : kids[tree.from[i]]).push(i);
  }
  while (open.length) {
    const i = open.pop()!;
    out.push(i);
    open.push(...kids[i]);
  }
  return Int32Array.from(out);
}

/** Parts beam `i` from what it grew on: it gets an end of its own there. */
function snap(tree: Tree, i: number) {
  const p = tree.from[i],
    q = tree.count++,
    root = isRoot(tree, i),
    light = tree.thick[i] < lightWood && !root,
    { mass, inertia } = barLumps(tree.thick[i], tree.long[i]);
  for (const all of [tree.x, tree.y, tree.turned, tree.vx, tree.vy, tree.spin]) {
    all[q] = all[p];
  }
  tree.mass[q] = mass;
  tree.inertia[q] = inertia;
  tree.mass[p] = Math.max(0.2, tree.mass[p] - mass);
  tree.inertia[p] = Math.max(1e-4, tree.inertia[p] - inertia);
  tree.from[q] = -1;
  tree.from[i] = q;
  tree.breaks.push({
    what: root ? 'root' : light ? 'twig' : tree.stem[i] ? 'trunk' : 'branch',
    time: tree.time,
    x: tree.x[p],
    y: tree.y[p],
    thick: tree.thick[i],
  });
  if (light) {
    const off = new Set([q, i]);
    for (const j of tree.order!) {
      if (off.has(tree.from[j])) {
        off.add(j);
      }
    }
    let mass = 0;
    const piece: Loose = { nodes: [...off], x: 0, y: 0, vx: 0, vy: 0, turn: tree.spin[i] };
    for (const j of off) {
      const m = tree.mass[j];
      mass += m;
      piece.x += m * tree.x[j];
      piece.y += m * tree.y[j];
      piece.vx += m * tree.vx[j];
      piece.vy += m * tree.vy[j];
      tree.loose[j] = 1;
      tree.load[j] = tree.pull[j] = tree.bendLow[j] = tree.bendHigh[j] = 0;
    }
    piece.x /= mass;
    piece.y /= mass;
    piece.vx /= mass;
    piece.vy /= mass;
    piece.turn = Math.max(-6, Math.min(6, piece.turn));
    tree.flying.push(piece);
  }
  tree.order = undefined;
}

const air = new Float64Array(2);
/** The wind at a place, into `air`. */
export function windAt({ left, cell, across, up, speed }: WindField, x: number, y: number) {
  const gx = Math.max(0, Math.min(across - 1.001, (x - left) / cell - 0.5)),
    gy = Math.max(0, Math.min(up - 1.001, y / cell - 0.5)),
    i = Math.floor(gx),
    j = Math.floor(gy),
    s = gx - i,
    t = gy - j,
    k = 2 * (j * across + i),
    above = k + 2 * across;
  for (let a = 0; a < 2; a++) {
    air[a] =
      (1 - t) * ((1 - s) * speed[k + a] + s * speed[k + 2 + a]) +
      t * ((1 - s) * speed[above + a] + s * speed[above + 2 + a]);
  }
  return air;
}

/** Half the drag area of a node in square metres, by how fast the air passes it: its leaves', then its bark's. */
const leafArea = (tree: Tree, i: number) => 0.5 * leafDrag * tree.leaf[i],
  barkArea = (tree: Tree, i: number) =>
    tree.from[i] < 0 || isRoot(tree, i) ? 0 : 0.5 * barkDrag * tree.thick[i] * tree.long[i];
/** How much less leaves catch at a speed: air this slow passes them as they hang. */
const folded = (speed: number) => (Math.max(2, speed) / 5) ** leafFolds;

/** Metres of the crown's depth that the plane stands for. */
const { deep } = treeBuild;
/**
 * What slows the air, into `crown`, four numbers a cell of `field`: how strongly the leaves and the bark slow it, over a
 * metre, then the speed of both.
 */
export function spreadCrown(tree: Tree, field: WindField, crown: Float32Array) {
  const { left, cell, across, up } = field;
  crown.fill(0);
  for (let i = 0; i < tree.count; i++) {
    const leaves = leafArea(tree, i),
      bark = barkArea(tree, i);
    if (tree.loose[i] || leaves + bark === 0) {
      continue;
    }
    const gx = (tree.x[i] - left) / cell - 0.5,
      gy = tree.y[i] / cell - 0.5,
      x0 = Math.floor(gx),
      y0 = Math.floor(gy);
    for (let s = 0; s < 4; s++) {
      const x = x0 + (s & 1),
        y = Math.max(0, y0 + (s >> 1));
      if (x < 1 || x >= across - 1 || y >= up) {
        continue;
      }
      const part =
          ((s & 1 ? gx - x0 : 1 - gx + x0) * (s >> 1 ? gy - y0 : 1 - gy + y0)) / (cell * cell * deep),
        k = 4 * (y * across + x);
      crown[k] += leaves * part;
      crown[k + 1] += bark * part;
      crown[k + 2] += (leaves + bark) * part * tree.vx[i];
      crown[k + 3] += (leaves + bark) * part * tree.vy[i];
    }
  }
  for (let k = 0; k < crown.length; k += 4) {
    const all = crown[k] + crown[k + 1];
    if (all > 0) {
      crown[k + 2] /= all;
      crown[k + 3] /= all;
    }
  }
}

const diagonal = new Float64Array(9 * room),
  beside = new Float64Array(9 * room),
  inverse = new Float64Array(9 * room),
  right = new Float64Array(3 * room),
  change = new Float64Array(3 * room),
  rows = new Float64Array(18),
  stiff = new Float64Array(36),
  back = new Float64Array(6),
  speeds = new Float64Array(6),
  passed = new Float64Array(9);

/** Newtons of wind on the whole tree in the last step, for its drag coefficient. */
export const windPush = { x: 0 };

/** Moves the tree by one step of `treeStep` in the wind. `unbreakable` is for the time in which it takes on its weight. */
export function stepTree(tree: Tree, field?: WindField, unbreakable = false) {
  const h = treeStep,
    order = (tree.order ??= orderOf(tree)),
    { x, y, turned, vx, vy, spin, mass, inertia, from } = tree,
    { stiff: E, breaks } = greenWood;
  windPush.x = 0;
  for (let o = 0; o < order.length; o++) {
    const i = order[o],
      k = 9 * i;
    let drag = 0,
      wx = 0,
      wy = 0;
    if (field && !isRoot(tree, i)) {
      const wind = windAt(field, x[i], y[i]),
        passes = Math.hypot(wind[0] - vx[i], wind[1] - vy[i]);
      drag = airDensity * passes * (leafArea(tree, i) * folded(passes) + barkArea(tree, i));
      if (passes > leavesTear && tree.leaf[i] > 0) {
        tree.leaf[i] *= 1 - h * leavesGo * (passes / leavesTear - 1) ** 2;
      }
      wx = wind[0];
      wy = wind[1];
      windPush.x += drag * (wx - vx[i]);
    }
    diagonal.fill(0, k, k + 9);
    diagonal[k] = diagonal[k + 4] = mass[i] + h * drag;
    diagonal[k + 8] = inertia[i];
    right[3 * i] = h * drag * (wx - vx[i]);
    right[3 * i + 1] = h * (drag * (wy - vy[i]) - (isRoot(tree, i) ? 0 : mass[i] * gravity));
    right[3 * i + 2] = 0;
    const deep = 0.5 * tree.thick[i] - y[i];
    if (deep > 0 && i > 0 && !isRoot(tree, i)) {
      // Turf bears what comes down on it, softly, and lets nothing slide far.
      const bears = mass[i] * turf ** 2;
      right[3 * i] -= h * mass[i] * rubs * vx[i];
      right[3 * i + 1] += h * (bears * deep - (h * bears + mass[i] * turf) * vy[i]);
      diagonal[k] += h * mass[i] * rubs;
      diagonal[k + 4] += h * (h * bears + mass[i] * turf);
    }
  }
  if (tree.hand) {
    const { node: i } = tree.hand,
      // It draws harder at thicker wood, and gives as it moves.
      grip = 1.5e6 * Math.max(0.03, tree.thick[i]) ** 2,
      damps = 0.12 * grip,
      far = Math.hypot(tree.hand.x - x[i], tree.hand.y - y[i]),
      most = Math.min(1, 3 / Math.max(far, 1e-9));
    right[3 * i] += h * (grip * most * (tree.hand.x - x[i]) - damps * vx[i]);
    right[3 * i + 1] += h * (grip * most * (tree.hand.y - y[i]) - damps * vy[i]);
    diagonal[9 * i] += h * damps + h * h * grip;
    diagonal[9 * i + 4] += h * damps + h * h * grip;
  }
  for (const hold of tree.holds) {
    const i = hold.node,
      up = y[i] - hold.y - hold.up,
      keeps = hold.weight + hold.rim * Math.max(0, 1 - hold.torn / tears);
    let k = hold.stiff,
      push = -k * up;
    if (push < -keeps) {
      const gives = up - keeps / k;
      hold.up += gives;
      hold.torn += gives;
      push = -keeps;
      k = 0;
    } else if (push > hold.bears) {
      hold.up += up + hold.bears / k;
      push = hold.bears;
      k = 0;
    }
    hold.load = push < 0 ? -push / keeps : push / -hold.bears;
    right[3 * i + 1] += h * (push - (h + 0.02) * k * vy[i]);
    diagonal[9 * i + 4] += h * (h + 0.02) * k;
    const aside = x[i] - hold.x - hold.side;
    k = 0.5 * hold.stiff;
    push = -k * aside;
    if (Math.abs(push) > hold.slides) {
      hold.side += aside - (Math.sign(aside) * hold.slides) / k;
      push = Math.sign(push) * hold.slides;
      k = 0;
    }
    right[3 * i] += h * (push - (h + 0.02) * k * vx[i]);
    diagonal[9 * i] += h * (h + 0.02) * k;
  }
  let worst = -1;
  for (let o = 0; o < order.length; o++) {
    const i = order[o],
      p = from[i];
    if (p < 0) {
      continue;
    }
    const dx = x[i] - x[p],
      dy = y[i] - y[p],
      now = Math.hypot(dx, dy),
      c = dx / now,
      s = dy / now,
      long = tree.long[i],
      thick = tree.thick[i],
      // A root bundle is three times as wide as it is deep.
      band = isRoot(tree, i) ? 3 : 1,
      area = (band * Math.PI * thick * thick) / 4,
      bends = (E * band * Math.PI * thick ** 4) / 64 / long,
      // Slender wood is so much stiffer along than across that less will do.
      pulls = Math.min((E * area) / long, (2e4 * bends) / long ** 2),
      turn = Math.atan2(dy, dx) - tree.angle[i],
      line = turn - 2 * Math.PI * Math.round((turn - turned[p]) / (2 * Math.PI)),
      low = turned[p] - line,
      high = turned[i] - line,
      along = pulls * (now - long),
      bendLow = bends * (4 * low + 2 * high),
      bendHigh = bends * (2 * low + 4 * high);
    // How the length and the turns of both ends change with the six motions of the two nodes.
    rows[0] = -c;
    rows[1] = -s;
    rows[3] = c;
    rows[4] = s;
    rows[6] = rows[12] = -s / now;
    rows[7] = rows[13] = c / now;
    rows[9] = rows[15] = s / now;
    rows[10] = rows[16] = -c / now;
    rows[8] = rows[17] = 1;
    // A pulled beam is stiffer across, too.
    const taut = Math.max(along, 0) * now;
    speeds[0] = vx[p];
    speeds[1] = vy[p];
    speeds[2] = spin[p];
    speeds[3] = vx[i];
    speeds[4] = vy[i];
    speeds[5] = spin[i];
    const later = h * h + h * woodDamping;
    for (let a = 0; a < 6; a++) {
      let holds = 0;
      const pull = pulls * rows[a],
        first = bends * (4 * rows[6 + a] + 2 * rows[12 + a]),
        second = bends * (2 * rows[6 + a] + 4 * rows[12 + a]),
        across = a % 3 === 2 ? 0 : taut * rows[6 + a];
      for (let g = 0; g < 6; g++) {
        const k =
          pull * rows[g] +
          first * rows[6 + g] +
          second * rows[12 + g] +
          (g % 3 === 2 ? 0 : across * rows[6 + g]);
        stiff[6 * a + g] = later * k;
        holds += k * speeds[g];
      }
      back[a] = -h * (rows[a] * along + rows[6 + a] * bendLow + rows[12 + a] * bendHigh) - later * holds;
    }
    for (let a = 0; a < 3; a++) {
      right[3 * p + a] += back[a];
      right[3 * i + a] += back[3 + a];
      for (let g = 0; g < 3; g++) {
        diagonal[9 * p + 3 * a + g] += stiff[6 * a + g];
        diagonal[9 * i + 3 * a + g] += stiff[6 * (3 + a) + 3 + g];
        beside[9 * i + 3 * a + g] = stiff[6 * (3 + a) + g];
      }
    }
    const strength = breaks * tree.hard[i],
      width = (band * Math.PI * thick ** 3) / 32;
    tree.pull[i] = along / area / strength;
    tree.bendLow[i] = bendLow / width / strength;
    tree.bendHigh[i] = -bendHigh / width / strength;
    tree.load[i] = Math.max(Math.abs(tree.bendLow[i]), Math.abs(tree.bendHigh[i])) + Math.abs(tree.pull[i]);
    if (tree.load[i] > 1 && (worst < 0 || tree.load[i] > tree.load[worst])) {
      worst = i;
    }
  }
  solve(order, from);
  for (let o = 0; o < order.length; o++) {
    const i = order[o];
    vx[i] += change[3 * i];
    vy[i] += change[3 * i + 1];
    spin[i] += change[3 * i + 2];
    x[i] += h * vx[i];
    y[i] += h * vy[i];
    turned[i] += h * spin[i];
  }
  fly(tree, field);
  tree.time += h;
  // Only the worst goes in a step: what it lets go of eases its neighbours.
  if (worst >= 0 && !unbreakable && tree.count < room) {
    snap(tree, worst);
  }
}

/** From the twigs to the root, then back. */
function solve(order: Int32Array, from: Int32Array) {
  const D = diagonal,
    O = beside;
  for (let o = order.length - 1; o >= 0; o--) {
    const i = order[o],
      k = 9 * i,
      n = 3 * i,
      p = from[i],
      a = D[k],
      b = D[k + 1],
      c = D[k + 2],
      d = D[k + 3],
      e = D[k + 4],
      f = D[k + 5],
      g = D[k + 6],
      m = D[k + 7],
      q = D[k + 8],
      A = e * q - f * m,
      B = f * g - d * q,
      C = d * m - e * g,
      over = 1 / (a * A + b * B + c * C);
    inverse[k] = A * over;
    inverse[k + 1] = (c * m - b * q) * over;
    inverse[k + 2] = (b * f - c * e) * over;
    inverse[k + 3] = B * over;
    inverse[k + 4] = (a * q - c * g) * over;
    inverse[k + 5] = (c * d - a * f) * over;
    inverse[k + 6] = C * over;
    inverse[k + 7] = (b * g - a * m) * over;
    inverse[k + 8] = (a * e - b * d) * over;
    if (p < 0) {
      continue;
    }
    for (let r = 0; r < 3; r++) {
      for (let t = 0; t < 3; t++) {
        passed[3 * r + t] =
          O[k + r] * inverse[k + t] + O[k + 3 + r] * inverse[k + 3 + t] + O[k + 6 + r] * inverse[k + 6 + t];
      }
    }
    for (let r = 0; r < 3; r++) {
      const [u, v, w] = [passed[3 * r], passed[3 * r + 1], passed[3 * r + 2]];
      right[3 * p + r] -= u * right[n] + v * right[n + 1] + w * right[n + 2];
      for (let t = 0; t < 3; t++) {
        D[9 * p + 3 * r + t] -= u * O[k + t] + v * O[k + 3 + t] + w * O[k + 6 + t];
      }
    }
  }
  for (let o = 0; o < order.length; o++) {
    const i = order[o],
      k = 9 * i,
      n = 3 * i,
      p = 3 * from[i];
    let u = right[n],
      v = right[n + 1],
      w = right[n + 2];
    if (p >= 0) {
      u -= O[k] * change[p] + O[k + 1] * change[p + 1] + O[k + 2] * change[p + 2];
      v -= O[k + 3] * change[p] + O[k + 4] * change[p + 1] + O[k + 5] * change[p + 2];
      w -= O[k + 6] * change[p] + O[k + 7] * change[p + 1] + O[k + 8] * change[p + 2];
    }
    change[n] = inverse[k] * u + inverse[k + 1] * v + inverse[k + 2] * w;
    change[n + 1] = inverse[k + 3] * u + inverse[k + 4] * v + inverse[k + 5] * w;
    change[n + 2] = inverse[k + 6] * u + inverse[k + 7] * v + inverse[k + 8] * w;
  }
}

/** Metres a second at which a leafy twig falls. */
const twigFalls = 7;
function fly(tree: Tree, field: WindField | undefined) {
  const h = treeStep;
  for (const piece of tree.flying) {
    const wind = field ? windAt(field, piece.x, piece.y) : undefined,
      wx = (wind?.[0] ?? 0) - piece.vx,
      wy = (wind?.[1] ?? 0) - piece.vy,
      drag = (gravity * Math.hypot(wx, wy)) / twigFalls ** 2;
    piece.vx += h * drag * wx;
    piece.vy += h * (drag * wy - gravity);
    let least = Infinity;
    const c = Math.cos(h * piece.turn),
      s = Math.sin(h * piece.turn),
      dx = h * piece.vx,
      dy = h * piece.vy;
    for (const j of piece.nodes) {
      const rx = tree.x[j] - piece.x,
        ry = tree.y[j] - piece.y;
      tree.x[j] = piece.x + dx + c * rx - s * ry;
      tree.y[j] = piece.y + dy + s * rx + c * ry;
      tree.turned[j] += h * piece.turn;
      least = Math.min(least, tree.y[j]);
    }
    piece.x += dx;
    piece.y += dy;
    if (least < 0.03) {
      // It lies down on its longer side and stays.
      const lift = 0.03 - least;
      piece.y += lift;
      for (const j of piece.nodes) {
        tree.y[j] += lift;
      }
      piece.vy = Math.max(0, piece.vy);
      piece.vx *= 0.93;
      piece.turn *= 0.94;
    }
  }
  tree.flying = tree.flying.filter(
    ({ vx, vy, turn, y }) => y > 4 || Math.abs(vx) + Math.abs(vy) + Math.abs(turn) > 0.15,
  );
}

const settled = new Map<GroundKind, Tree>();
/** A whole tree that bears its own weight, at rest. */
export function plantTree(kind: GroundKind): Tree {
  let tree = settled.get(kind);
  if (!tree) {
    tree = createTree(kind);
    // Held back just so much that it comes to rest without swinging.
    for (let k = 0; k < 360; k++) {
      stepTree(tree, undefined, true);
      for (const all of [tree.vx, tree.vy, tree.spin]) {
        all.forEach((v, i) => (all[i] = 0.96 * v));
      }
    }
    tree.time = 0;
    tree.order = undefined;
    settled.set(kind, tree);
  }
  return structuredClone(tree);
}

/** How much of what holds the root plate down on the side that lifts is taken up: at 1 all of it gives. */
export function rootGrip({ holds }: Tree) {
  const side = (from: number) => {
    let pulls = 0,
      all = 0;
    for (const { load, weight, rim, torn } of holds.slice(from, from + rootBits)) {
      const keeps = weight + rim * Math.max(0, 1 - torn / tears);
      all += keeps;
      pulls += Math.max(0, load) * keeps;
    }
    return pulls / all;
  };
  return Math.max(side(0), side(rootBits));
}

/** Degrees that the root plate leans. */
export function plateTilt({ x, y, wood }: Tree) {
  const a = wood + rootBits - 1,
    b = a + rootBits;
  return (180 / Math.PI) * Math.atan2(y[b] - y[a], x[b] - x[a]);
}

/** The light breeze in which the tree stands until the storm, in m/s. */
export const breeze = 3;
/** Seconds in which the storm comes up, and dies down again. */
const rises = 4;
/** Air that comes at the tree from the left: its mean speed 10 m up follows what is asked, with gusts on it. */
export function createStorm(seed = 7) {
  const chance = chances(seed),
    // Slow gusts are strong, quick ones weak (the falling end of a wind's spectrum).
    waves = Array.from({ length: 18 }, (_, k) => {
      const lasts = 0.8 * 1.25 ** k;
      return {
        rate: (2 * Math.PI) / lasts,
        size: Math.min(1, lasts / 8) ** 0.4,
        first: 2 * Math.PI * chance(),
      };
    }),
    all = Math.sqrt(waves.reduce((sum, { size }) => sum + size ** 2 / 2, 0));
  let mean = breeze,
    share = 0.1,
    time = 0,
    lately: number[] = [];
  const at = (y: number) =>
    Math.max(
      0,
      // Rough open land holds up the air near it (EN 1991-1-4: a roughness of 0.1 m).
      mean *
        (Math.log((y + 0.3) / 0.1) / Math.log(103)) *
        (1 +
          (share / all) *
            waves.reduce(
              (sum, { rate, size, first }) => sum + size * Math.sin(rate * (time + 0.045 * y) + first),
              0,
            )),
    );
  return {
    /** A new storm brings the same gusts. */
    begin() {
      time = 0;
      lately = [];
    },
    /** One `treeStep` on, toward a wind and a share of gusts. */
    step(wind: number, gusts: number) {
      time += treeStep;
      mean += (wind - mean) * (treeStep / rises);
      share += (gusts - share) * treeStep;
      lately.push(at(10));
      if (lately.length > 3 / treeStep) {
        lately.shift();
      }
    },
    at,
    /** The mean of the last three seconds 10 m up, which weather reports call a gust. */
    get gust() {
      return lately.reduce((sum, v) => sum + v, 0) / Math.max(1, lately.length);
    },
  };
}
