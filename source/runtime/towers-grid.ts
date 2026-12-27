import type { GridFieldObject } from '../model/field-document';
import { gridLattice } from '../model/grid-field';
import { placeInPicture } from '../model/microphone';
import type { SceneSounding } from '../model/scene-hearing';
import {
  drawnFloors,
  drawnWeight,
  towerHeard,
  towerSettings,
  towerSite,
  type DrawnFloor,
} from '../model/tower-scene';
import { createTowerListener, towerListener, type TowerKnock } from '../model/tower-sound';
import {
  createTower,
  crushedStorey,
  groundWave,
  quakeSeconds,
  stepTower,
  towerBend,
  towerBuild,
  towerKinds,
  towerStep,
  weightRoom,
  type Tower,
  type TowerPush,
  type TowerSettings,
} from '../model/towers';
import type { GridAdapter } from './grid-webgpu';
import type { WebGpuContext } from './webgpu-context';

/** Something that breaks loose: glass out of a bent storey, or dust where one comes down or the pit's edge is hit. */
export type TowerCrash = Readonly<{ at: number; x: number; y: number; dust: boolean; size: number }>;
/** An eddy that left a tower on its right (1) or left side (-1). */
export type TowerEddy = Readonly<{ at: number; side: number }>;
export type TowerReading = Readonly<{
  state: 'whole' | 'cracked' | 'down';
  /** Metres the top has lately swung beside the foot. */
  sway: number;
  /** Watts its damper turns to heat, evened out. */
  heat: number;
  /** Whether the building has hit the edge of its pit. */
  hit: boolean;
  floors: readonly DrawnFloor[];
}>;
export type TowersReading = Readonly<{
  each: readonly TowerReading[];
  weight: ReturnType<typeof drawnWeight>;
  settings: TowerSettings;
  /** What goes on. */
  shaken: 'quake' | 'wind' | undefined;
  /** The wake behind the first tower, and its eddies, for the view from above; seconds as `time` counts. */
  eddies: readonly TowerEddy[];
  time: number;
  aside: number;
}>;
/** What draws the towers (runtime/field-towers.ts) and their readings. Borrowed until the grid's next advance. */
export type TowersPicture = Readonly<{
  reading: TowersReading;
  towers: readonly Tower[];
  /** Metres that the ground is aside, and the wind in m/s. */
  ground: number;
  wind: number;
  eddies: readonly (readonly TowerEddy[])[];
  crashes: readonly TowerCrash[];
  sounds: readonly SceneSounding[];
}>;

/** Seconds that a crash or an eddy shows. */
const crashSeconds = 7,
  eddySeconds = 6;
/** A hand is on the weight within these metres of its middle. */
const onWeight = 3.2;
/** A steady hand bends no storey further than this share of its height, so that it takes swinging along to break one. */
const gentle = 0.0105;

/**
 * Three towers as a grid: a few dozen numbers, which the CPU moves in a small part of a frame, and which rest until a
 * button or a hand shakes them. The nodes publish how far the storey there is bent.
 */
export function createTowersAdapter(context: WebGpuContext, node: GridFieldObject): GridAdapter {
  const { gpu } = context.device;
  let current = node,
    disposed = false,
    since = 0,
    steps = 0,
    owed = 0,
    /** Seconds of the towers, and since the shaking began; rhythms of the ground so far. */
    time = 0,
    clock = 0,
    turns = 0,
    shaken = false,
    awake = false,
    ground = 0,
    groundSpeed = 0,
    /** Metres a rhythm of the ground, and metres a second of the wind, which follow their settings softly. */
    size = 0,
    wind = 0,
    /** The node of a tower that the hand holds, where it is drawn to and where it is to go. */
    hand: { tower: number; node: number; x: number; to: number } | undefined,
    towers!: Tower[],
    sway!: number[],
    heat!: number[],
    eddies!: TowerEddy[][],
    crashes: TowerCrash[] = [],
    picture!: TowersPicture,
    knocks: TowerKnock[] = [];
  const listen = createTowerListener();
  let listener = towerListener;
  const blows = () => current.grid.params.source === 1;
  const show = () => {
    const settings = towerSettings(current.grid.params),
      { yields } = towerBuild;
    picture = {
      towers,
      ground,
      wind,
      eddies,
      crashes,
      sounds: listen.sounds,
      reading: {
        each: towers.map((tower, k) => ({
          state: tower.fallen.some((down) => down >= 0)
            ? 'down'
            : tower.worst.some((bend) => bend > yields)
              ? 'cracked'
              : 'whole',
          sway: sway[k],
          heat: heat[k],
          hit: tower.bumps > 0,
          floors: drawnFloors(tower),
        })),
        weight: drawnWeight(towers[2], current.grid.params.weight),
        settings,
        shaken: shaken ? (blows() ? 'wind' : 'quake') : undefined,
        eddies: eddies[0],
        time,
        aside: towers[0].x[towerBuild.storeys],
      },
    };
  };
  /** Three whole towers that stand still. */
  const begin = () => {
    towers = towerKinds.map(createTower);
    sway = [0, 0, 0];
    heat = [0, 0, 0];
    eddies = [[], [], []];
    crashes = [];
    shaken = false;
    awake = false;
    ground = groundSpeed = size = wind = turns = clock = owed = 0;
    hand = undefined;
    knocks = [];
    listen.begin();
    show();
  };
  begin();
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
      perMetre = nx / towerSite.width,
      { height, width, storeys } = towerBuild;
    for (const { x, kind } of towers) {
      const middle = towerSite.at[towerKinds.indexOf(kind)];
      for (let i = 1; i <= storeys; i++) {
        const bend = (100 * Math.abs(x[i] - x[i - 1])) / height,
          left = Math.round((middle + towerSite.enlarged * x[i] - width / 2) * perMetre),
          low = Math.round((towerSite.ground + (i - 1) * height) * perMetre);
        for (let j = 0; j < height * perMetre; j++) {
          const row = (ny - 1 - low - j) * nx;
          values.fill(bend, row + Math.max(0, left), row + Math.min(nx, left + Math.round(width * perMetre)));
        }
      }
    }
    return values;
  };
  const crash = (x: number, y: number, dust: boolean, big: number) => {
    crashes = [...crashes.slice(-23), { at: time, x, y, dust, size: big }];
  };
  /** One step of all three, with what breaks in it. */
  const step = (settings: TowerSettings) => {
    const { params } = current.grid,
      dt = towerStep,
      eases = dt / 0.4;
    time += dt;
    clock += dt;
    const blow = shaken && blows() ? params.wind / 3.6 : 0;
    wind += (blow - wind) * (dt / 1.2);
    if (!blow && wind < 0.3) {
      wind = 0;
    }
    size += ((shaken && !blows() ? params.strength * params.rhythm : 0) - size) * eases;
    turns += dt / params.rhythm;
    let lasts = Math.min(1, clock / quakeSeconds.grows);
    if (!params.pure && !blows()) {
      lasts *= Math.max(
        0,
        Math.min(1, (quakeSeconds.ends - clock) / (quakeSeconds.ends - quakeSeconds.fades)),
      );
      shaken &&= clock < quakeSeconds.ends;
    }
    const moved = size > 1e-5 ? size * lasts * groundWave(turns, params.pure === 1) : 0;
    groundSpeed = (moved - ground) / dt;
    ground = moved;
    if (hand) {
      // A whole building on its bearings takes longer to get going.
      hand.x += (hand.to - hand.x) * (dt / (hand.node ? 0.2 : 0.6));
    }
    towers.forEach((tower, k) => {
      const before = tower.wake,
        bumps = tower.bumps,
        worst = [...tower.worst],
        fallen = [...tower.fallen],
        push: TowerPush = {
          ground,
          groundSpeed,
          wind,
          ...(hand?.tower === k && {
            hand: {
              node: hand.node,
              x: hand.node > towerBuild.storeys ? tower.x[towerBuild.storeys] + hand.x : hand.x,
            },
          }),
        };
      if (wind > 0 && tower.wake === 0) {
        tower.wake = 0.3;
      }
      stepTower(tower, settings, push);
      if (wind === 0) {
        tower.wake = tower.wakeSpeed = 0;
      } else if (before * tower.wake < 0) {
        eddies[k] = [
          ...eddies[k].filter(({ at }) => time - at < eddySeconds),
          { at: time, side: -Math.sign(before) },
        ];
      }
      const bend = Math.abs(towerBend(tower));
      sway[k] = Math.max(bend, sway[k] * Math.exp(-dt / 2.5));
      heat[k] += (tower.heat - heat[k]) * (dt / 1.5);
      if (tower.bumps > bumps) {
        const side = Math.sign(tower.x[0] - ground);
        crash(
          towerSite.at[k] + towerSite.enlarged * tower.x[0] + side * (towerBuild.width / 2 + 0.8),
          -1,
          true,
          0.6,
        );
      }
      for (let i = 1; i <= towerBuild.storeys; i++) {
        // At each of these bends more panes come out.
        const glass = [0.018, 0.026, 0.036].some((at) => worst[i] < at && tower.worst[i] >= at),
          breaks = fallen[i] < 0 && tower.fallen[i] >= 0,
          lands = fallen[i] < crushedStorey && tower.fallen[i] >= crushedStorey;
        if (glass || breaks || lands) {
          const { x, y } = drawnFloors(tower)[i - 1];
          crash(x, y + (lands ? 0.6 : 2), breaks || lands, lands ? 2.6 : 1.6);
          if (breaks) {
            crash(x, y + 2, false, 1.6);
          }
          knocks.push({
            kind: lands ? 'lands' : breaks ? 'breaks' : 'glass',
            x: towerSite.at[k],
            // All floors from this one up came down on the next. Joints that give way tear like a beam of the bridge.
            energy: lands ? 0.5 * (towerBuild.storeys - i + 1) * towerBuild.mass * tower.falls[i] ** 2 : 2e4,
          });
        }
      }
    });
  };
  const still = () =>
    !shaken &&
    !hand &&
    wind === 0 &&
    size < 1e-5 &&
    crashes.every(({ at }) => time - at > crashSeconds) &&
    towers.every(({ v }) => v.every((speed) => Math.abs(speed) < 2e-4));
  /** Takes what of the towers lies nearest to a place in metres of the picture. */
  const grasp = (x: number, y: number) => {
    const { at, swing, enlarged } = towerSite,
      { storeys, height } = towerBuild,
      { weight, each, settings } = picture.reading,
      tower = at.reduce((best, middle, k) => (Math.abs(middle - x) < Math.abs(at[best] - x) ? k : best), 0),
      heavy = tower === 2 && Math.hypot(weight.x - x, weight.y - y) < onWeight,
      sorted = each[tower].floors
        .map((floor, i) => ({ i, off: Math.abs(floor.y - y) }))
        .sort((a, b) => a.off - b.off),
      nearest = heavy ? storeys + 1 : Math.max(tower === 1 && !settings.locked ? 0 : 1, sorted[0].i),
      { x: places } = towers[tower];
    return {
      tower,
      node: nearest,
      from: heavy ? places[storeys + 1] - places[storeys] : places[nearest],
      reach: heavy ? weightRoom : nearest ? gentle * height * nearest : 0.8 * settings.gap,
      at: x,
      scale: heavy ? swing : enlarged,
    };
  };
  let held: ReturnType<typeof grasp> | undefined;
  const preparePokes: GridAdapter['preparePokes'] = (pokes, world) => {
    alive();
    return () => {
      for (const { x: wx, y: wy, holds } of pokes) {
        if (!holds) {
          held = hand = undefined;
          continue;
        }
        const metre = world.size / towerSite.width,
          x = (wx - world.x) / metre + towerSite.width / 2,
          y = towerSite.height / 2 - (wy - world.y) / metre - towerSite.ground;
        held ??= grasp(x, y);
        const { tower, node, reach } = held,
          to = reach * Math.tanh((held.from + (x - held.at) / held.scale) / reach);
        hand = hand ? { ...hand, to } : { tower, node, x: held.from, to };
        awake = true;
      }
    };
  };
  return {
    id: node.id,
    get definition() {
      return current.grid;
    },
    slice: towerStep,
    get time() {
      return steps * towerStep;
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
    get towers() {
      return picture;
    },
    hearFrom(at) {
      listener = (at && placeInPicture(at, current.frame, towerHeard)) ?? towerListener;
    },
    fits: (next) => next.grid.solver === 'towers',
    update(next) {
      alive();
      const { params } = current.grid,
        changed = next.grid.params;
      current = next;
      if (params.source !== changed.source || params.locked !== changed.locked) {
        begin();
      } else if (params !== changed) {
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
      if (event === 'stop') {
        shaken = false;
        return;
      }
      begin();
      shaken = awake = true;
    },
    restart() {
      alive();
      begin();
      since = 0;
      steps = 0;
    },
    advance(seconds, outputs, offset) {
      alive();
      since += seconds;
      let taken = 0;
      if (awake) {
        owed += Math.min(0.1, seconds) * current.grid.params.pace;
        taken = Math.floor(owed / towerStep);
        owed -= taken * towerStep;
        const settings = towerSettings(current.grid.params);
        for (let k = 0; k < taken; k++) {
          step(settings);
        }
        steps += taken;
        towers.forEach((tower, k) => {
          if (tower.swallowed > 0) {
            knocks.push({ kind: 'bend', x: towerSite.at[k], energy: tower.swallowed });
            tower.swallowed = 0;
          }
        });
        listen.hear(since, knocks, listener);
        knocks = [];
        awake = !still();
        show();
      }
      gpu.queue.writeBuffer(outputs, 4 * offset, publish());
      return taken;
    },
    body: () => undefined,
    inspect() {
      throw Error('Towers keep no state on the GPU');
    },
    dispose() {
      disposed = true;
    },
  };
}
