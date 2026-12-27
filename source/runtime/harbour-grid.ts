import type { GridFieldObject } from '../model/field-document';
import {
  boatRows,
  createBay,
  stampBoat,
  stillMetal,
  type BayGrid,
  type BayPlace,
  type Boat,
} from '../model/harbour';
import { createGlow } from '../model/harbour-glow';
import { placeInBay } from '../model/harbour-scene';
import { middle } from './grid-solvers/radar';
import type { GridAdapter } from './grid-webgpu';
import { withRadar, type RadarFelt, type RadarReading } from './radar-grid';
import type { WebGpuContext } from './webgpu-context';

/** How one's own boat fares. */
export type HarbourReading = Readonly<{
  boat: Boat;
  /** Just ran into something, or lies in the harbour. */
  end?: 'bump' | 'home';
  /** Pulses sent so far, a sweep's beams among them. */
  pulses: number;
  /** What the antenna heard: the trace along its beam, and the voltages behind it. */
  radar?: RadarReading;
  felt?: RadarFelt;
}>;
/** What the picture of the bay draws. */
export type HarbourPicture = Readonly<{
  /** One's own first. */
  boats: readonly (Boat & Readonly<{ moves: boolean }>)[];
  goal?: BayPlace;
  /** Where the fog is open to show what the boat ran into, and how far around. */
  bump?: BayPlace & Readonly<{ open: number }>;
  /** From 0, clear, to 1. */
  fog: number;
  /** The scene second that `glow` counts in. */
  now: number;
  /** The brightness of the fog and since when (model/harbour-glow.ts); another version whenever it changed. */
  glow: Float32Array;
  glowVersion: number;
  /** The waves run too fast to follow. */
  quick: boolean;
  /** The way of a sweep's beam, in radians, and how bright it is. */
  sweep: Readonly<{ aim: number; bright: number }>;
  /** Nodes of the picture, and there the antenna's middle, with the nodes a wave. */
  picture: readonly [number, number];
  node: Readonly<{ x: number; y: number; fine: number }>;
  reading: HarbourReading;
}>;

/** Seconds that the fog takes to lift, waves around a bump that it leaves open, and seconds until it is. */
const lifting = 1.4,
  opening = { reach: 8, seconds: 0.7 } as const;

/**
 * A radar (`radar-grid.ts`) in the bay of model/harbour.ts. The ground and the boats are written into the grid as metal
 * for every picture; what its emitters felt becomes the glow. The event `fog` lifts the fog or lets it down again, and
 * what holds the boat steers it.
 */
export function withHarbour(grid: GridAdapter, first: GridFieldObject, context: WebGpuContext): GridAdapter {
  const { gpu } = context.device,
    bay = createBay(),
    glow = createGlow();
  let node = first,
    now = 0,
    fog = 1,
    lifted = false,
    glowVersion = 0,
    pulses = 0,
    felt: RadarFelt | undefined,
    heard: { number: number; hear: ReturnType<(typeof glow)['listen']> } | undefined,
    beam = { aim: 0, before: 0, at: -Infinity },
    /** The boats as the metal has them, and before the last step. */
    stamped: readonly Boat[] = [],
    last: readonly Boat[] = [],
    metal:
      | { buffer: GPUBuffer; key: string; at: BayGrid; still: Float32Array; depth: Float32Array }
      | undefined;
  const radar = withRadar(grid, first, context, (latest) => {
    const { pulse, number, room, slice, voltages, heard: slices } = latest;
    felt = latest;
    if (heard?.number !== number) {
      heard = { number, hear: glow.listen(pulse, room, slice) };
      pulses += Number(!bay.state.home);
      beam = { aim: pulse.aim, before: beam.aim, at: now };
    }
    if (heard.hear(voltages, slices, now)) {
      glowVersion++;
    }
  });
  /** Writes what stands in the bay into the plane of the walls, which no object of the scene is bound to. */
  const writeMetal = () => {
    const { definition, band, nodes } = grid,
      { medium } = grid.inspect(),
      [x, y] = middle(definition, band),
      fine = definition.params.wavelength * definition.size,
      key = [...nodes, x, y, fine].join(' '),
      write = (from: number, to: number) =>
        gpu.queue.writeBuffer(
          medium,
          4 * from * nodes[0],
          metal!.depth as Float32Array<ArrayBuffer>,
          from * nodes[0],
          (to - from) * nodes[0],
        );
    const { boats } = bay.state;
    if (metal?.buffer !== medium || metal.key !== key) {
      const at = { across: nodes[0], up: nodes[1], fine, x, y },
        still = metal?.key === key ? metal.still : stillMetal(at);
      metal = { buffer: medium, key, at, still, depth: still.slice() };
      boats.forEach((boat) => stampBoat(metal!.depth, at, boat));
      write(0, nodes[1]);
    } else {
      const { at, still, depth } = metal,
        rows = boats.flatMap((boat, k) =>
          boat === stamped[k] ? [] : [boatRows(at, stamped[k]), boatRows(at, boat)],
        );
      for (const [from, to] of rows) {
        depth.set(still.subarray(from * at.across, to * at.across), from * at.across);
      }
      if (rows.length) {
        boats.forEach((boat) => stampBoat(depth, at, boat));
      }
      rows.forEach(([from, to]) => write(from, to));
    }
    stamped = boats;
  };
  const steer: GridAdapter['poke'] = (pokes, world) => {
    const held = pokes.findLast(({ holds }) => holds);
    if (held) {
      bay.steer(placeInBay(world, node.grid, held));
    }
  };
  return Object.create(
    radar,
    Object.getOwnPropertyDescriptors({
      get harbour(): HarbourPicture {
        const { goal, bump, home } = bay.state,
          [across, up] = grid.nodes,
          [x, y] = middle(grid.definition, 0),
          quick = !!radar.quick,
          turn = beam.aim - beam.before,
          // From one beam to the next in as long as a beam takes; back to the first at once.
          way = Math.min(1, (now - beam.at) / 0.4);
        return {
          boats: bay.state.boats.map((boat, k) => ({ ...boat, moves: boat !== last[k] })),
          // Once its way has ended, no line shows it.
          ...(goal && !bump && !home && { goal }),
          ...(bump && {
            bump: {
              x: bump.x,
              y: bump.y,
              open: opening.reach * Math.min(1, bump.ago / opening.seconds),
            },
          }),
          fog,
          now,
          glow: glow.cells,
          glowVersion,
          quick,
          sweep: {
            aim: Math.abs(turn) < 0.3 ? beam.before + turn * way : beam.aim,
            bright: quick ? 0.07 : 0,
          },
          picture: [across - 2 * grid.band, up - 2 * grid.band],
          node: { x, y, fine: grid.definition.params.wavelength * grid.definition.size },
          reading: {
            boat: bay.state.boats[0],
            ...((bump || home) && { end: bump ? 'bump' : 'home' }),
            pulses,
            ...(radar.radar && { radar: radar.radar, felt }),
          },
        };
      },
      preparePokes: ((pokes, world) => () => steer(pokes, world)) as GridAdapter['preparePokes'],
      poke: steer,
      trigger(event: string) {
        if (event === 'fog') {
          lifted = !lifted;
        } else {
          radar.trigger?.(event);
        }
      },
      update(...args: Parameters<GridAdapter['update']>) {
        radar.update(...args);
        [node] = args;
      },
      restart(sceneTime: number) {
        bay.restart();
        glow.clear();
        glowVersion++;
        heard = felt = undefined;
        pulses = 0;
        lifted = false;
        fog = 1;
        radar.restart(sceneTime);
      },
      advance(...args: Parameters<GridAdapter['advance']>) {
        const [seconds] = args;
        now += seconds;
        if (seconds) {
          last = bay.state.boats;
        }
        bay.step(seconds);
        // At home the fog lifts and shows the bay that was crossed.
        const clear = lifted || bay.state.home ? -1 : 1;
        fog = Math.min(1, Math.max(0, fog + (clear * seconds) / lifting));
        writeMetal();
        return radar.advance(...args);
      },
    }),
  ) as GridAdapter;
}
