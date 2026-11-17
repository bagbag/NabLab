import { expect, test, vi } from 'vite-plus/test';

import { planSampleValues, type SampleValuePlanRequest } from '../app/sample-value-plan';
import type { FieldOutputDescriptor } from '../model/field-output';
import { createViewTransform, viewWorldToCss } from '../model/view-transform';

const descriptor: FieldOutputDescriptor = {
  ref: { object: 'field', kind: 'scalar', output: 'value' },
  units: 'dimensionless',
  evaluation: 'analytic',
  lattice: { id: 7, h: 1 / 16 },
  reconstruction: { kind: 'component-bilinear', components: 1 },
  outside: 'unavailable',
  validity: 'finite',
};

function request(overrides: Partial<SampleValuePlanRequest> = {}): SampleValuePlanRequest {
  return {
    descriptor,
    view: createViewTransform(
      { x: 0.5, y: 0.5, zoom: 1 },
      { cssWidth: 656, cssHeight: 656, width: 1312, height: 1312 },
    ),
    fixed: false,
    numericBounds: { min: 0, max: 1 },
    measureText: (text) => text.length * 6,
    ...overrides,
  };
}

test('keeps all 289 readable integer nodes, exact CSS anchors and aligned world positions', () => {
  const plan = planSampleValues(request())!;
  expect(plan.points).toHaveLength(289);
  expect(plan.positions).toHaveLength(289);
  expect(plan.worldPoints).toHaveLength(289);
  expect(plan.points[0]).toEqual([0, 0]);
  expect(plan.points[1]).toEqual([1, 0]);
  expect(plan.points.at(-1)).toEqual([16, 16]);
  expect(plan.worldPoints[0]).toEqual([0, 0]);
  expect(plan.worldPoints[1]).toEqual([1 / 16, 0]);
  expect(plan.worldPoints.at(-1)).toEqual([1, 1]);
  expect(plan.positions[0]).toEqual({ x: 0, y: 0 });
  expect(plan.positions.at(-1)).toEqual({ x: 656, y: 656 });
  expect(new Set(plan.points.map((point) => point.join(','))).size).toBe(289);
});

test('dense 1024 lattices retain readable coverage above 256 without planning the whole grid', () => {
  const input = request({
    descriptor: { ...descriptor, lattice: { id: 7, h: 1 / 1023 } },
    view: createViewTransform(
      { x: 0.5, y: 0.5, zoom: 1 },
      { cssWidth: 1024, cssHeight: 1024, width: 2048, height: 2048 },
    ),
  });
  const plan = planSampleValues(input)!;
  // Multiples of the 40-node stride from 0 to 1000, in both axes.
  expect(plan.points).toHaveLength(676);
  expect(plan.points[0]).toEqual([0, 0]);
  expect(plan.points.at(-1)).toEqual([1000, 1000]);
  expect(plan.positions[0]).toEqual({ x: 0, y: 0 });
  expect(plan.positions.at(-1)!.x).toBeCloseTo((1000 / 1023) * 1024, 6);
});

test('density uses the actual formatted sign/width and the legacy 40px spacing floor', () => {
  const measureText = vi.fn((text: string) => text.length * 6);
  const ordinary = planSampleValues(request({ numericBounds: { min: -0.001, max: 0.001 }, measureText }))!;
  expect(measureText).toHaveBeenLastCalledWith('88888');
  expect(ordinary.points).toHaveLength(289);
  const wide = planSampleValues(request({ numericBounds: { min: -12345.67, max: 12345.67 }, measureText }))!;
  expect(measureText).toHaveBeenLastCalledWith('888888888');
  expect(wide.points).toHaveLength(81);
  expect(wide.geometryKey).not.toBe(ordinary.geometryKey);
  expect(planSampleValues(request({ numericBounds: { min: 0, max: 0 } }))!.points).toHaveLength(289);
});

test('world-unit bounds measure with three decimals', () => {
  const measureText = vi.fn((text: string) => text.length * 6);
  planSampleValues(
    request({
      descriptor: { ...descriptor, units: 'world' },
      numericBounds: { min: -1234.5, max: 1234.5 },
      measureText,
    }),
  );
  expect(measureText).toHaveBeenLastCalledWith('888888888');
});

test('zoom and pan select visible integer samples through the shared camera transform', () => {
  const base = request();
  const view = createViewTransform({ x: 0.625, y: 0.375, zoom: 2 }, base.view.raster);
  const plan = planSampleValues({ ...base, view })!;
  expect(plan.points).toHaveLength(81);
  expect(plan.points[0]).toEqual([6, 2]);
  expect(plan.points.at(-1)).toEqual([14, 10]);
  expect(plan.positions[0]).toEqual({ x: 0, y: 0 });
  expect(plan.positions.at(-1)).toEqual({ x: 656, y: 656 });
});

test('panned half-labels near the canvas edges keep their exact anchors without inward bounding', () => {
  const base = request();
  const view = createViewTransform(
    { x: (328 - 5.25) / 1312, y: (328 - 5.25) / 1312, zoom: 2 },
    base.view.raster,
  );
  const plan = planSampleValues({ ...base, view })!;
  const corner = plan.points.findIndex(([column, row]) => column === 0 && row === 0);
  expect(corner).toBeGreaterThanOrEqual(0);
  expect(plan.positions[corner]).toEqual(viewWorldToCss(view, { x: 0, y: 0 }));
  expect(plan.positions[corner].x).toBeCloseTo(5.25, 10);
  expect(plan.positions[corner].y).toBeCloseTo(5.25, 10);
  const opposite = createViewTransform(
    { x: (328 + 1312 - 650.75) / 1312, y: (328 + 1312 - 650.75) / 1312, zoom: 2 },
    base.view.raster,
  );
  const rightPlan = planSampleValues({ ...base, view: opposite })!;
  const last = rightPlan.points.findIndex(([column, row]) => column === 16 && row === 16);
  expect(last).toBeGreaterThanOrEqual(0);
  expect(rightPlan.positions[last]).toEqual(viewWorldToCss(opposite, { x: 1, y: 1 }));
  expect(rightPlan.positions[last].x).toBeCloseTo(650.75, 10);
  expect(rightPlan.positions[last].y).toBeCloseTo(650.75, 10);
  expect(rightPlan.positions[last].x).toBeGreaterThan(648);
  for (const [center, node, edge] of [
    [0.25, 0, 0],
    [0.75, 16, 656],
  ]) {
    const boundary = createViewTransform({ x: center, y: center, zoom: 2 }, base.view.raster);
    const atBoundary = planSampleValues({ ...base, view: boundary })!;
    const index = atBoundary.points.findIndex(([column, row]) => column === node && row === node);
    expect(index).toBeGreaterThanOrEqual(0);
    expect(atBoundary.positions[index]).toEqual(viewWorldToCss(boundary, { x: node / 16, y: node / 16 }));
    expect(atBoundary.positions[index].x).toBeCloseTo(edge, 10);
    expect(atBoundary.positions[index].y).toBeCloseTo(edge, 10);
  }
});

test("non-square fractional CSS geometry keeps unrounded positions on the density's nodes", () => {
  const view = createViewTransform(
    { x: 0.5, y: 0.5, zoom: 1 },
    { cssWidth: 253.5, cssHeight: 171.25, width: 507, height: 343 },
  );
  const plan = planSampleValues({ ...request(), view })!;
  expect(plan.points.length).toBeGreaterThan(0);
  plan.points.forEach(([column, row], index) => {
    const [x, y] = plan.worldPoints[index];
    expect(x).toBeCloseTo(column / 16, 12);
    expect(y).toBeCloseTo(row / 16, 12);
    expect(plan.positions[index]).toEqual(viewWorldToCss(view, { x, y }));
  });
  expect(plan.positions.some(({ x, y }) => x !== Math.round(x) || y !== Math.round(y))).toBe(true);
});

test('labels cover the window beyond the old square, on the same absolute nodes as a pan moves them', () => {
  const base = request();
  const wide = planSampleValues({
    ...base,
    view: createViewTransform({ x: 0.5, y: 0.5, zoom: 0.5 }, base.view.raster),
  })!;
  const columns = new Set(wide.points.map(([column]) => column));
  expect([...columns].some((column) => column < 0)).toBe(true);
  expect([...columns].some((column) => column > 16)).toBe(true);
  const stride = [...columns].sort((a, b) => a - b)[1]! - [...columns].sort((a, b) => a - b)[0]!;
  expect(wide.points.every(([column, row]) => column % stride === 0 && row % stride === 0)).toBe(true);
  const panned = planSampleValues({
    ...base,
    view: createViewTransform({ x: 0.53, y: 0.5, zoom: 0.5 }, base.view.raster),
  })!;
  const shared = panned.points.filter((point) =>
    wide.points.some((other) => other[0] === point[0] && other[1] === point[1]),
  );
  expect(shared.length).toBeGreaterThan(panned.points.length / 2);
  expect(panned.points.every(([column, row]) => column % stride === 0 && row % stride === 0)).toBe(true);
});

test('labels stop at the fixed rectangle', () => {
  const base = request();
  const plan = planSampleValues({
    ...base,
    fixed: true,
    view: createViewTransform({ x: 0.5, y: 0.5, zoom: 0.25 }, base.view.raster),
  })!;
  expect(plan.points.length).toBeGreaterThan(0);
  expect(plan.points.every(([column, row]) => column >= 0 && column <= 16 && row >= 0 && row <= 16)).toBe(
    true,
  );
});

test('visible windows omit off-canvas addresses and a fixed rectangle off the window plans no requests', () => {
  const base = request();
  const view = createViewTransform({ x: 0.5, y: 0.5, zoom: 2 }, base.view.raster);
  const plan = planSampleValues({ ...base, view })!;
  expect(plan.points.length).toBeGreaterThan(0);
  expect(plan.positions.every(({ x, y }) => x >= 0 && x <= 656 && y >= 0 && y <= 656)).toBe(true);
  const outside = planSampleValues({
    ...base,
    fixed: true,
    view: createViewTransform({ x: 3, y: 3, zoom: 1 }, base.view.raster),
  })!;
  expect(outside.points).toEqual([]);
  expect(outside.worldPoints).toEqual([]);
  expect(outside.positions).toEqual([]);
});

test('geometry identity covers output/projection, lattice, camera, CSS size and density but not DPR', () => {
  const base = request(),
    key = planSampleValues(base)!.geometryKey;
  expect(planSampleValues(request())!.geometryKey).toBe(key);
  const variants: SampleValuePlanRequest[] = [
    { ...base, descriptor: { ...descriptor, ref: { object: 'other', kind: 'scalar', output: 'value' } } },
    { ...base, descriptor: { ...descriptor, lattice: { ...descriptor.lattice, id: 8 } } },
    { ...base, descriptor: { ...descriptor, lattice: { ...descriptor.lattice, h: 1 / 32 } } },
    { ...base, fixed: true },
    { ...base, view: createViewTransform({ x: 0.4, y: 0.5, zoom: 2 }, base.view.raster) },
    { ...base, view: createViewTransform(base.view.camera, { ...base.view.raster, cssWidth: 700 }) },
    { ...base, measureText: (text) => text.length * 20 },
  ];
  for (const variant of variants) {
    expect(planSampleValues(variant)!.geometryKey).not.toBe(key);
  }
  const dpr = planSampleValues({
    ...base,
    view: createViewTransform(base.view.camera, { ...base.view.raster, width: 1968, height: 1968 }),
  })!;
  expect(dpr.geometryKey).toBe(key);
  const phase = {
    ...descriptor,
    ref: {
      object: 'wave',
      kind: 'scalar' as const,
      output: 'amplitude' as const,
      derive: [{ op: 'signed-amplitude' as const, referencePhase: 0.3 }] as const,
    },
  };
  expect(planSampleValues({ ...base, descriptor: phase })!.geometryKey).not.toBe(
    planSampleValues({
      ...base,
      descriptor: {
        ...phase,
        ref: { ...phase.ref, derive: [{ op: 'signed-amplitude', referencePhase: 0.4 }] },
      },
    })!.geometryKey,
  );
});

test('raw vector and complex descriptors do not invent a scalar projection', () => {
  const base = request(),
    measureText = vi.fn(() => 30);
  for (const ref of [
    { object: 'flow', kind: 'vector' as const, output: 'velocity' as const, meaning: 'velocity' as const },
    { object: 'wave', kind: 'complex' as const, output: 'amplitude' as const },
  ]) {
    expect(planSampleValues({ ...base, descriptor: { ...descriptor, ref }, measureText })).toBeUndefined();
  }
  expect(measureText).not.toHaveBeenCalled();
});

test('model lattice admission and invalid metric/bounds inputs fail without changing metadata', () => {
  const base = request();
  for (const h of [NaN, -1, Infinity]) {
    expect(() =>
      planSampleValues({ ...base, descriptor: { ...descriptor, lattice: { ...descriptor.lattice, h } } }),
    ).toThrow();
  }
  for (const width of [NaN, Infinity, -1]) {
    expect(() => planSampleValues({ ...base, measureText: () => width })).toThrow('measurement');
  }
  expect(() => planSampleValues({ ...base, numericBounds: { min: 2, max: 1 } })).toThrow('bounds');
  expect(() =>
    planSampleValues({
      ...base,
      descriptor: {
        ...descriptor,
        lattice: { ...descriptor.lattice, h: 0 },
      },
    }),
  ).toThrow('lattice');
  expect(descriptor.lattice).toEqual({ id: 7, h: 1 / 16 });
});
