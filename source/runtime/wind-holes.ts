import type { GridDefinition } from '../model/grid-field';
import { pivotPlace, turnedPlace, wingHoles, wingTufts, type SkinPlace } from '../model/naca-wing';
import { windLab } from '../model/wind-lab';
import { lbmInflowSpeed } from './grid-solvers/lbm';
import { readWords } from './read-words';
import type { WebGpuContext } from './webgpu-context';

/** What the air does along the wing's skin. */
export type WingSkin = Readonly<{
  /** The pressure at each hole over that at the pitot tube's still holes, as a share of the oncoming wind's own, ½ U². */
  pressures: readonly number[];
  /** The air beside each tuft, in wind speeds. */
  tufts: readonly Readonly<{ x: number; y: number }>[];
  /** How far along the chord the air stops running backwards or starts to: where it leaves the skin; undefined where it holds on. */
  leaves?: number;
}>;

/** Nodes from the skin that a hole reads at: closer, a node in the metal would count. */
const holeNodes = 2;
/** How far from the skin a tuft lies in the air, in the grid's units. */
const tuftHeight = 0.012;
/** Seconds over which the tufts follow the air, and over which the place where it leaves is averaged. */
const tuftSeconds = 0.1,
  leaveSeconds = 1;

type Place = Readonly<{ x: number; y: number }>;
/** The four nodes round a place, and how much each counts. */
function around({ x, y }: Place, [nx]: readonly [number, number]) {
  const i = Math.floor(x),
    j = Math.floor(y),
    a = x - i,
    b = y - j;
  return {
    nodes: [j * nx + i, (j + 1) * nx + i],
    shares: [(1 - a) * (1 - b), a * (1 - b), (1 - a) * b, a * b],
  };
}

/** Where the backward run of air begins, from the speed along the skin at each tuft. */
export function leavesAt(along: readonly number[]): number | undefined {
  const at = along.findIndex((speed) => speed < 0);
  if (at < 0) {
    return undefined;
  }
  const share = wingTufts[at].share;
  if (!at) {
    return share;
  }
  const before = along[at - 1];
  return wingTufts[at - 1].share + ((share - wingTufts[at - 1].share) * before) / (before - along[at]);
}

/** Reads the pressure holes and the air at the tufts from the outputs of a tunnel's grid, whose first word is `offset`. */
export function createWingHoles(context: WebGpuContext) {
  let time = -Infinity,
    air: readonly Place[] = [],
    slow: readonly number[] = [];
  return async (
    outputs: GPUBuffer,
    offset: number,
    grid: GridDefinition,
    nodes: readonly [number, number],
    tilt: number,
    now: number,
  ): Promise<WingSkin> => {
    const count = nodes[0] * nodes[1],
      pressure = offset + 4 * count,
      { size, params } = grid,
      node = (x: number, y: number) => ({
        x: (nodes[0] - 1) / 2 + x * size,
        y: (nodes[1] - 1) / 2 + y * size,
      }),
      /** A place `away` from the skin, in the grid's units. */
      beside = ({ x, y, nx, ny }: SkinPlace, away: number) => {
        const from = away / params.chord,
          at = turnedPlace(params.chord, tilt, { x: x + from * nx, y: y + from * ny });
        return around(node(pivotPlace.x + at.x, pivotPlace.y + at.y), nodes);
      },
      { pitot, middle } = windLab,
      still = around(node(pitot.x - middle.x, pitot.y - middle.y), nodes),
      holes = [still, ...wingHoles.map((hole) => beside(hole, holeNodes / size))],
      threads = wingTufts.map((tuft) => beside(tuft, tuftHeight)),
      words = await readWords(context, outputs, [
        ...holes.flatMap((place) => place.nodes.map((at) => ({ word: pressure + at, count: 2 }))),
        ...threads.flatMap((place) => place.nodes.map((at) => ({ word: offset + 2 * at, count: 4 }))),
      ]),
      [rest, ...pressures] = holes.map(({ shares }, k) =>
        shares.reduce((sum, share, corner) => sum + share * words[4 * k + corner], 0),
      ),
      push = 0.5 * lbmInflowSpeed(grid) ** 2,
      from = 4 * holes.length,
      seen = threads.map(({ shares }, k) => {
        const part = (axis: 0 | 1) =>
          shares.reduce((sum, share, corner) => sum + share * words[from + 8 * k + 2 * corner + axis], 0) /
          params.inflow;
        return { x: part(0), y: part(1) };
      }),
      passed = now - time,
      ease = (seconds: number) => (passed >= 0 && air.length ? 1 - Math.exp(-passed / seconds) : 1),
      angle = (tilt * Math.PI) / 180,
      // Along the skin towards the tail: across the way it faces.
      along = seen.map(({ x, y }, k) => {
        const { nx, ny } = wingTufts[k];
        return (
          x * (-ny * Math.cos(angle) - nx * Math.sin(angle)) +
          y * (-ny * Math.sin(angle) + nx * Math.cos(angle))
        );
      });
    slow = along.map((speed, k) => {
      const before = slow[k] ?? speed;
      return before + (speed - before) * ease(leaveSeconds);
    });
    air = seen.map(({ x, y }, k) => {
      const before = air[k] ?? { x, y },
        share = ease(tuftSeconds);
      return { x: before.x + (x - before.x) * share, y: before.y + (y - before.y) * share };
    });
    time = now;
    const leaves = leavesAt(slow);
    return {
      pressures: pressures.map((value) => (value - rest) / push),
      tufts: air,
      ...(leaves !== undefined && { leaves }),
    };
  };
}
