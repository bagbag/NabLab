import { expect, test } from 'vite-plus/test';

import {
  beamKinds,
  beamRefusal,
  bridgeGravity,
  bridgeSite,
  bridgeSteel,
  weakBridge,
  withBeam,
  type BridgeBeam,
} from '../model/bridge';
import { sceneGrids } from '../model/field-document';
import { applyFieldEdits } from '../model/field-edits';
import { decodeFieldRecipe, encodeFieldRecipe } from '../model/field-recipe';
import { createFieldScene } from '../model/field-scenes';
import { createBridgeAdapter } from '../runtime/bridge-grid';
import {
  bridgeStep,
  buildFrame,
  createBridgeRun,
  pieceLoad,
  runBridge,
  type BridgeFrame,
} from '../runtime/bridge-solver';
import type { WebGpuContext } from '../runtime/webgpu-context';

const seconds = (count: number) => Math.round(count / bridgeStep);
const right = bridgeSite.span / bridgeSite.cell;
/** Bolted at its left end and free to slide at its right one, as in a textbook. */
const supported = (left: number, y: number) => (px: number, py: number) =>
  py !== y ? 0 : px === left ? 1 : px === right ? 2 : 0;
const jointAt = (frame: BridgeFrame, x: number, y: number) =>
  frame.x.findIndex(
    (at, i) => i < frame.nodes && at === bridgeSite.cell * x && frame.y[i] === bridgeSite.cell * y,
  );
/** The heaviest load of any piece of a beam, as a share of what ends it. */
const beamLoad = (frame: BridgeFrame, b: number) =>
  Math.max(
    ...Array.from({ length: frame.first[b + 1] - frame.first[b] }, (_, k) =>
      Math.abs(pieceLoad(frame, frame.first[b] + k)),
    ),
  );

test('a triangle with a weight on its top carries the forces of the textbook', () => {
  const [left, middle] = [right - 4, right - 2],
    beams: BridgeBeam[] = [
      [left, 1, middle, 3],
      [middle, 3, right, 1],
      [left, 1, right, 1],
    ];
  const forces = (kilograms: number) => {
    const frame = buildFrame(beams, supported(left, 1));
    frame.mass[jointAt(frame, middle, 3)] += kilograms;
    runBridge(frame, undefined, seconds(8));
    return beams.map((_, b) => frame.force[frame.first[b] + 1]);
  };
  const own = forces(0),
    weight = 4000 * bridgeGravity,
    shares = forces(4000).map((force, b) => (force - own[b]) / weight);
  // Legs at 45 degrees: half the weight over the sine pushes each, half the weight over the tangent pulls the tie.
  [-Math.SQRT1_2, -Math.SQRT1_2, 0.5].forEach((textbook, b) =>
    expect(Math.abs(shares[b] / textbook - 1)).toBeLessThan(0.03),
  );
});

test('a beam held at both ends sags by 5 q L⁴ / 384 E I under its own weight', () => {
  const steps = 4,
    frame = buildFrame([[right - steps, 1, right, 1]], supported(right - steps, 1)),
    { area, spread, mass } = beamKinds.steel,
    length = bridgeSite.cell * steps,
    middle = frame.to[frame.first[1] / 2 - 1],
    before = frame.y[middle];
  runBridge(frame, undefined, seconds(10));
  const formula =
    (5 * mass * bridgeGravity * length ** 4) / (384 * bridgeSteel.stiffness * area * spread ** 2);
  expect(Math.abs((before - frame.y[middle]) / formula - 1)).toBeLessThan(0.05);
});

test('a bridge at rest stays at rest', () => {
  const frame = buildFrame(weakBridge);
  const motion = () =>
    frame.vx.reduce((sum, v, i) => sum + 0.5 * frame.mass[i] * (v ** 2 + frame.vy[i] ** 2), 0);
  runBridge(frame, undefined, seconds(1));
  const early = motion();
  runBridge(frame, undefined, seconds(14));
  const settled = motion();
  expect(settled).toBeLessThan(early / 1000);
  runBridge(frame, undefined, seconds(30));
  expect(motion()).toBeLessThanOrEqual(settled + 1e-6);
  expect(frame.broken).toEqual([]);
}, 30_000);

test('of all beams the one nearest to its limit breaks first when the load grows slowly', () => {
  const frame = buildFrame(weakBridge),
    middle = jointAt(frame, 8, 0);
  runBridge(frame, undefined, seconds(4));
  frame.mass[middle] += 2000;
  runBridge(frame, undefined, seconds(4));
  const loads = weakBridge.map((_, b) => beamLoad(frame, b)),
    weakest = loads.indexOf(Math.max(...loads));
  for (let k = 0; k < 400 && !frame.broken.length; k++) {
    frame.mass[middle] += 100;
    runBridge(frame, undefined, seconds(0.1));
  }
  expect(frame.broken[0]).toBe(weakest);
});

test('a crossing ends the same at every frame rate', () => {
  const crossing = (gap: (k: number) => number) => {
    const run = createBridgeRun(weakBridge);
    run.drive();
    for (let k = 0; run.frame.steps < seconds(8); k++) {
      run.advance(gap(k));
    }
    // Frames end at different steps: on to the same one.
    runBridge(run.frame, run.truck, seconds(8.1) - run.frame.steps);
    return { state: run.state, broken: run.frame.broken, x: run.truck.x, y: run.truck.y };
  };
  const smooth = crossing(() => 1 / 144);
  expect(smooth.state).toBe('broke');
  for (const gap of [() => 1 / 30, () => 1 / 60, (k: number) => 0.004 + 0.03 * (k % 2)]) {
    expect(crossing(gap)).toEqual(smooth);
  }
}, 30_000);

const road = weakBridge.slice(0, 8);
/** The opening bridge with its long top beams cut in half and held up in their middle. */
const braced = [4, 8, 12].reduce<readonly BridgeBeam[]>(
  (beams, x) => withBeam(beams, [x, 0, x, 2]),
  weakBridge,
);
const cross = (run: ReturnType<typeof createBridgeRun>) => {
  run.drive();
  for (let k = 0; run.state === 'crossing' && k < 60 * 30; k++) {
    run.advance(1 / 60);
  }
  return run.state;
};

test('a new beam joins what it meets, and is refused where it cannot be', () => {
  expect(withBeam([[0, 0, 4, 0]], [2, 0, 2, 3])).toEqual([
    [0, 0, 2, 0],
    [2, 0, 4, 0],
    [2, 0, 2, 3],
  ]);
  // Laid over a beam that is there already, only what is missing is added.
  expect(withBeam([[2, 1, 4, 1]], [6, 1, 0, 1])).toHaveLength(3);
  expect(beamRefusal(weakBridge, [2, 2, 0, 0])).toBeDefined();
  expect(beamRefusal(weakBridge, [0, 0, 7, 1])).toBeDefined();
  expect(beamRefusal(weakBridge, [4, 0, 4, 2])).toBeUndefined();
});

test('a crossing tells apart what broke, folded, fell through a gap, stuck and held, and what holds gets a heavier truck', () => {
  expect(cross(createBridgeRun(road))).toBe('folded');
  expect(cross(createBridgeRun(road.slice(0, 5)))).toBe('gap');
  const run = createBridgeRun(weakBridge);
  expect(cross(run)).toBe('broke');
  expect(run.best).toBeUndefined();
  run.draw(braced);
  expect(run.state).toBe('drawn');
  expect(cross(run)).toBe('held');
  expect([run.best, run.tonnes]).toEqual([10, 10]);
  expect(cross(run)).toBe('held');
  expect([run.best, run.tonnes]).toEqual([14, 14]);
  // Undo back to the weak bridge, and Redo.
  run.draw(weakBridge);
  expect(run.best).toBeUndefined();
  run.draw(braced);
  expect(run.best).toBe(14);
  // A truck that something holds back.
  run.drive();
  for (let k = 0; run.state === 'crossing' && k < 60 * 10; k++) {
    [run.truck, ...run.truck.wheels].forEach((part) => (part.vx = 0));
    run.advance(1 / 60);
  }
  expect(run.state).toBe('stuck');
}, 30_000);

test('a drawn beam is saved, taken back by Undo and driven on, and an edit shows a broken bridge as drawn', () => {
  const { document, workspace } = createFieldScene('bridge-trucks'),
    bridge = (from: typeof document) => {
      const found = sceneGrids(from).find(({ node }) => node.grid.solver === 'bridge');
      return found!.node;
    },
    before = bridge(document),
    edited = applyFieldEdits(document, [
      { kind: 'replace-grid', target: before.id, grid: { ...before.grid, beams: braced } },
    ]),
    saved = bridge(decodeFieldRecipe(encodeFieldRecipe(edited.document, workspace)).document),
    undone = bridge(applyFieldEdits(edited.document, edited.inverse).document);
  expect(saved.grid.beams).toEqual(braced);
  expect(undone.grid.beams).toEqual(weakBridge);

  // Of the GPU the adapter only takes a place to write its loads to.
  const gpu = { queue: { writeBuffer: () => undefined } },
    adapter = createBridgeAdapter({ device: { gpu } } as unknown as WebGpuContext, before);
  const state = () => adapter.bridge!.crossing.state;
  const drive = () => {
    adapter.trigger!('drive');
    for (let k = 0; k < 60 * 30 && (k === 0 || state() === 'crossing'); k++) {
      adapter.advance(1 / 60, {} as GPUBuffer, 0);
    }
    return state();
  };
  // No truck comes by itself.
  adapter.advance(1, {} as GPUBuffer, 0);
  expect(state()).toBe('drawn');
  expect(drive()).toBe('broke');
  adapter.update(saved);
  expect(state()).toBe('drawn');
  expect(adapter.bridge!.frame.broken).toEqual([]);
  expect(drive()).toBe('held');
  adapter.restart(0);
  expect(state()).toBe('drawn');
  adapter.update(undone);
  expect(state()).toBe('drawn');
  expect(drive()).toBe('broke');
}, 30_000);
