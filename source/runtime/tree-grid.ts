import type { GridFieldObject } from '../model/field-document';
import { gridLattice } from '../model/grid-field';
import { metresIn } from '../model/microphone';
import type { SceneHearing } from '../model/scene-hearing';
import {
  breeze,
  createStorm,
  groundKinds,
  lightWood,
  plantTree,
  plateTilt,
  rootGrip,
  stepTree,
  treeBuild,
  treeStep,
  windAt,
  type Tree,
} from '../model/tree';
import { createDrift, type Drift } from '../model/tree-leaves';
import { treeHeard, treeSite } from '../model/tree-scene';
import { createTreeListener, treeListener } from '../model/tree-sound';
import type { ViewPoint } from '../model/view-transform';
import type { GridAdapter } from './grid-webgpu';
import { createTreeAir } from './tree-air';
import type { WebGpuContext } from './webgpu-context';

export type TreeEnd = Readonly<{
  /** The crown when the trunk snaps within it: then the tree still stands. */
  what: 'branch' | 'crown' | 'trunk' | 'roots';
  /** The strongest gust until then in m/s, or that a hand did it. */
  gust: number;
  pulled: boolean;
  /** Metres up. */
  high: number;
}>;
export type TreeReading = Readonly<{
  /** Whether the storm is on, and the mean of the last three seconds of wind in m/s. */
  storm: boolean;
  gust: number;
  /** How near each is to its end, 0 to 1. */
  load: Readonly<{ branches: number; trunk: number; roots: number }>;
  /** What gave way, in turn, and whether the tree came down with it. */
  ends: readonly TreeEnd[];
  down: boolean;
  /** The branch in a hand, in metres from the foot of the trunk. */
  held: Readonly<{ x: number; y: number }> | undefined;
}>;
/** What draws the tree (runtime/field-tree.ts) and its readings. Borrowed until the grid's next advance. */
export type TreePicture = Readonly<{
  tree: Tree;
  reading: TreeReading;
  /** Which tree this is: another for each that is planted. */
  planted: number;
  /** Two numbers a cell of the air (`treeAir`): its speed in m/s. */
  wind: GPUBuffer;
  /** The wind that comes at the tree, 10 m up, in m/s. */
  free: number;
  leaves: Drift;
  motes: Drift;
  /** Scene seconds, and how far the storm has come up, 0 to 1. */
  time: number;
  dark: number;
  /** Metres the clouds have gone. */
  gone: number;
  hearing: Omit<SceneHearing, 'now'>;
}>;

/** Degrees at which a root plate does not come back. */
const uproots = 8;
/** Metres from a branch at which a hand still takes it. */
const near = 2;

/**
 * A tree as a grid: its wood moves on the CPU, whose matrix is solved in turn from the twigs to the roots, and the air
 * round it on the GPU. The nodes publish how near the wood there is to breaking, 0 to 1.
 */
export async function createTreeAdapter(context: WebGpuContext, node: GridFieldObject): Promise<GridAdapter> {
  const { gpu } = context.device,
    air = await createTreeAir(context),
    drift = createDrift(),
    listen = createTreeListener();
  let current = node,
    disposed = false,
    since = 0,
    steps = 0,
    owed = 0,
    planted = 0,
    blows = false,
    dark = 0,
    gone = 0,
    strongest = 0,
    pulled = -1,
    grab = { x: 0, y: 0 },
    listener: ViewPoint = treeListener,
    tree!: Tree,
    storm!: ReturnType<typeof createStorm>,
    ends: TreeEnd[] = [],
    load = { branches: 0, trunk: 0, roots: 0 },
    picture!: TreePicture;
  const isDown = () => ends.some(({ what }) => what === 'trunk' || what === 'roots');
  const show = () => {
    const { hand } = tree;
    picture = {
      tree,
      planted,
      wind: air.wind,
      free: windAt(air.field, -9, 10)[0],
      leaves: drift.leaves,
      motes: drift.air,
      time: since,
      dark,
      gone,
      hearing: listen.hearing,
      reading: {
        storm: blows,
        gust: storm.gust,
        load,
        ends,
        down: isDown(),
        held: hand && { x: tree.x[hand.node], y: tree.y[hand.node] },
      },
    };
  };
  /** A whole tree in a light breeze. */
  const plant = () => {
    tree = plantTree(groundKinds[current.grid.params.ground]);
    planted++;
    ends = [];
    load = { branches: 0, trunk: 0, roots: 0 };
    strongest = 0;
    pulled = -1;
    storm = createStorm();
    storm.step(breeze, 0);
    air.fill(storm.at);
    drift.begin(tree);
    listen.begin();
  };
  plant();
  show();
  const alive = () => {
    if (disposed) {
      throw Error(`Grid '${node.id}' is disposed`);
    }
  };
  const nodes = (): readonly [number, number] => {
    const { nx, ny } = gridLattice(current.grid, current.frame);
    return [nx, ny];
  };
  const publish = () => {
    const [nx, ny] = nodes(),
      values = new Float32Array(nx * ny),
      perMetre = nx / treeSite.width,
      { count, from, long, x, y } = tree;
    for (let i = 1; i < count; i++) {
      const p = from[i];
      if (p < 0) {
        continue;
      }
      const dots = Math.ceil(long[i] * perMetre);
      for (let k = 0; k <= dots; k++) {
        const s = k / dots,
          a = Math.floor((treeSite.trunk + x[p] + s * (x[i] - x[p])) * perMetre),
          b = ny - 1 - Math.floor((treeSite.ground + y[p] + s * (y[i] - y[p])) * perMetre);
        if (a >= 0 && a < nx && b >= 0 && b < ny) {
          values[b * nx + a] = Math.max(values[b * nx + a], Math.min(1, tree.load[i]));
        }
      }
    }
    return values;
  };
  const end = (what: TreeEnd['what'], high: number) => {
    if (!ends.some((one) => one.what === what)) {
      ends = [...ends, { what, gust: strongest, pulled: steps - pulled < 60 && pulled >= 0, high }];
    }
  };
  const step = () => {
    const { wind, gusts } = current.grid.params;
    storm.step(blows ? wind / 3.6 : breeze, blows ? gusts / 100 : 0.1);
    if (blows) {
      strongest = Math.max(strongest, storm.gust);
    }
    const before = tree.breaks.length,
      down = isDown();
    stepTree(tree, air.field);
    steps++;
    if (tree.hand) {
      pulled = steps;
    }
    for (const { what, x, y, thick } of tree.breaks.slice(before)) {
      if (what !== 'branch' && what !== 'trunk') {
        continue;
      }
      listen.breaks(thick, { x, y });
      // What breaks as the tree comes down is no news.
      if (!down) {
        end(what === 'trunk' && y > treeBuild.low ? 'crown' : what, y);
      }
    }
    if (!down && Math.abs(plateTilt(tree)) > uproots) {
      end('roots', 0);
      listen.breaks(0.5, { x: 0, y: 0 });
    }
  };
  /** The middle of the leaves that still hang on the tree. */
  const crown = () => {
    let all = 1e-6,
      x = 0,
      y = 0;
    for (let i = 1; i < tree.count; i++) {
      const leaf = tree.loose[i] ? 0 : tree.leaf[i];
      all += leaf;
      x += leaf * tree.x[i];
      y += leaf * tree.y[i];
    }
    return { x: x / all, y: y / all };
  };
  const measure = (seconds: number) => {
    let branches = 0,
      trunk = 0;
    for (let i = 1; i < tree.wood; i++) {
      if (tree.stem[i]) {
        trunk = Math.max(trunk, tree.load[i]);
      } else if (tree.thick[i] >= lightWood) {
        branches = Math.max(branches, tree.load[i]);
      }
    }
    // The bars fall slowly, so that a peak can be read.
    const falls = Math.exp(-seconds / 1.2),
      now = { branches, trunk, roots: rootGrip(tree) };
    load = {
      branches: Math.min(1, Math.max(now.branches, load.branches * falls)),
      trunk: Math.min(1, Math.max(now.trunk, load.trunk * falls)),
      roots: Math.min(1, Math.max(now.roots, load.roots * falls)),
    };
  };
  const preparePokes: GridAdapter['preparePokes'] = (pokes, world) => {
    alive();
    return () => {
      for (const { x: wx, y: wy, holds } of pokes) {
        if (!holds) {
          tree.hand = undefined;
          continue;
        }
        const metre = world.size / treeSite.width,
          x = (wx - world.x) / metre + treeSite.width / 2 - treeSite.trunk,
          y = treeSite.height / 2 - (wy - world.y) / metre - treeSite.ground;
        if (!tree.hand) {
          let best = -1,
            least = near;
          for (let i = 1; i < tree.wood; i++) {
            const far = Math.hypot(tree.x[i] - x, tree.y[i] - y);
            // A thin twig would only come off in the hand.
            if (!tree.loose[i] && tree.thick[i] >= lightWood && far < least) {
              best = i;
              least = far;
            }
          }
          if (best < 0) {
            continue;
          }
          grab = { x: tree.x[best] - x, y: tree.y[best] - y };
          tree.hand = { node: best, x: 0, y: 0 };
        }
        tree.hand.x = x + grab.x;
        tree.hand.y = Math.max(0.3, y + grab.y);
      }
    };
  };
  return {
    id: node.id,
    get definition() {
      return current.grid;
    },
    slice: treeStep,
    get time() {
      return steps * treeStep;
    },
    get nodes() {
      return nodes();
    },
    band: 0,
    halted: false,
    get since() {
      return since;
    },
    crank: undefined,
    cruise: undefined,
    flown: 0,
    chain: undefined,
    atoms: undefined,
    get tree() {
      return picture;
    },
    hearFrom(at) {
      listener = at ? metresIn(at, current.frame, treeHeard) : treeListener;
    },
    fits: (next) => next.grid.solver === 'tree',
    update(next) {
      alive();
      const { ground } = current.grid.params;
      current = next;
      if (ground !== next.grid.params.ground) {
        plant();
        blows = false;
        show();
      }
    },
    reserve: async () => alive(),
    release: () => undefined,
    prepareMedium: async () => alive(),
    mediumReady: () => true,
    planHeat: () => ({ apply: false, remap: false }),
    prepareAdvance: async () => alive(),
    preparePokes,
    poke: (pokes, world) => preparePokes(pokes, world)(),
    trigger(event) {
      alive();
      if (event === 'calm') {
        blows = false;
        return;
      }
      if (ends.length) {
        plant();
      }
      if (!blows) {
        storm.begin();
        strongest = 0;
      }
      blows = true;
      show();
    },
    restart() {
      alive();
      plant();
      blows = false;
      since = steps = owed = 0;
      show();
    },
    advance(seconds, outputs, offset) {
      alive();
      since += seconds;
      owed += Math.min(0.05, seconds);
      const taken = Math.floor(owed / treeStep);
      owed -= taken * treeStep;
      for (let k = 0; k < taken; k++) {
        step();
      }
      if (taken) {
        const passed = taken * treeStep;
        air.run(tree, taken, storm.at);
        drift.step(tree, air.field, passed);
        measure(passed);
        dark += ((blows ? 1 : 0) - dark) * (1 - Math.exp(-passed / 3));
        gone += passed * storm.at(10);
        listen.hear(since, storm.at(10), crown(), listener);
        show();
      }
      gpu.queue.writeBuffer(outputs, 4 * offset, publish());
      return taken;
    },
    body: () => undefined,
    inspect() {
      throw Error('A tree shows its state in its picture');
    },
    dispose() {
      disposed = true;
      air.dispose();
    },
  };
}
