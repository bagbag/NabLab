import { expect, test } from 'vite-plus/test';

import { decodeFieldRecipe, encodeFieldRecipe } from '../model/field-recipe';
import { createFieldScene } from '../model/field-scenes';
import { withRetainedViews } from '../model/field-workspace';
import type { Lattice } from '../model/lattice';
import { loopVerticesValid, signedLoopAreaTwice } from '../model/loop-probe';
import { prepareLoopProbe } from '../model/loop-probe-plan';
import type { ProbePoint } from '../model/scalar-probes';

const concave = [
  [0.07, 0.08],
  [0.91, 0.08],
  [0.91, 0.92],
  [0.62, 0.92],
  [0.62, 0.25],
  [0.29, 0.25],
  [0.29, 0.92],
  [0.07, 0.92],
] as const;
const lattice: Lattice = { i0: 0, j0: 0, nx: 9, ny: 9, h: 1 / 8 };
const budget = { edge: 100, area: 100 };

test('a valid saved v3 Loop keeps its world geometry and disappears with its view', () => {
  const { document, workspace } = createFieldScene('field-vortex');
  const base = encodeFieldRecipe(document, workspace);
  expect(JSON.parse(base).workspace.probes).not.toHaveProperty('loop');
  expect(encodeFieldRecipe(document, decodeFieldRecipe(base).workspace)).toBe(base);
  const [view] = workspace.viewState.views;
  const loop = { view: 1, vertices: concave };
  const withLoop = {
    ...workspace,
    tool: 'loop' as const,
    viewState: { ...workspace.viewState, views: [view, { ...view, id: 1 }] },
    probes: { ...workspace.probes, loop },
  };
  const text = encodeFieldRecipe(document, withLoop);
  const saved = decodeFieldRecipe(text).workspace;
  expect(JSON.parse(text).version).toBe(3);
  expect(saved.tool).toBe('pan');
  expect(saved.probes.loop).toEqual(loop);
  expect(encodeFieldRecipe(document, saved)).toBe(text);
  expect(withRetainedViews(saved, [view.id]).probes).not.toHaveProperty('loop');
  const crossed = [
    [0, 0],
    [1, 1],
    [0, 1],
    [0.75, 0],
  ] as const;
  const invalid = { ...withLoop, probes: { ...withLoop.probes, loop: { ...loop, vertices: crossed } } };
  expect(() => encodeFieldRecipe(document, invalid)).toThrow(/closed simple polygon/);
});

test('invalid crossings, tangencies and f32-collapse cannot become closed Loops', () => {
  expect(loopVerticesValid(concave)).toBe(true);
  expect(
    loopVerticesValid([
      [0, 0],
      [1, 0],
      [0.5, 1],
      [0, 0],
    ]),
  ).toBe(false);
  expect(
    loopVerticesValid([
      [0, 0],
      [2, 0],
      [2, 2],
      [1, 0],
      [0, 2],
    ]),
  ).toBe(false);
  expect(
    loopVerticesValid([
      [0, 0],
      [2, 0],
      [1, 0],
      [1, 2],
      [0, 2],
    ]),
  ).toBe(false);
  expect(
    loopVerticesValid([
      [1, 0],
      [1 + 1e-12, 0],
      [0, 1],
      [0, 0],
    ]),
  ).toBe(false);
  expect(
    loopVerticesValid([
      [0, 0],
      [1e40, 0],
      [0, 1],
    ]),
  ).toBe(false);
});

function loopMeasure(vertices: readonly ProbePoint[]) {
  const plan = prepareLoopProbe(vertices, lattice, true, budget);
  const { spans, boundary } = plan.area!;
  let coverage = 0;
  for (let index = 2; index < spans.length; index += 3) {
    coverage += spans[index];
  }
  for (let index = 2; index < boundary.length; index += 3) {
    coverage += boundary[index];
  }
  let circulation = 0,
    flux = 0;
  const edge = plan.edge!;
  for (let index = 0; index < edge.length; index += 4) {
    const [x, y, dx, dy] = edge.subarray(index, index + 4);
    expect(Math.hypot(dx, dy)).toBeLessThanOrEqual(lattice.h + 1e-8);
    // Counterclockwise vortex v=(y, -x) and outward linear field v=(x, y).
    circulation -= plan.winding * (y * dx - x * dy);
    flux += plan.winding * (x * dy - y * dx);
  }
  return { area: coverage * lattice.h ** 2, circulation, flux };
}

test('sparse enclosed cells and sampled edges cover the whole unaligned polygon in either winding', () => {
  const signed = signedLoopAreaTwice(concave);
  for (const vertices of [concave, concave.toReversed()]) {
    const { area, circulation, flux } = loopMeasure(vertices);
    expect(area).toBeCloseTo(signed / 2, 7);
    expect(circulation).toBeCloseTo(signed, 7);
    expect(flux).toBeCloseTo(signed, 7);
  }
  const clipped = prepareLoopProbe(concave, { ...lattice, nx: 5 }, true, budget);
  expect(clipped.area).toBeNull();
  expect(clipped.edge).not.toBeNull();
  const tooSmall = prepareLoopProbe(concave, lattice, true, { edge: 2, area: 2 });
  expect(tooSmall.edge).toBeNull();
  expect(tooSmall.area).toBeNull();
  const scalar = prepareLoopProbe(concave, lattice, false, budget);
  expect(scalar.area).toBeNull();
  expect(Array.from(scalar.edge!.slice(0, 2))).toEqual(concave[0].map(Math.fround));
  expect(Array.from(scalar.edge!.slice(-2))).not.toEqual(concave[0].map(Math.fround));
});
