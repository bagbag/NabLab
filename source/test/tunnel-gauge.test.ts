import { expect, test } from 'vite-plus/test';

import { validateFieldDocument, type FieldDocument } from '../model/field-document';
import { createFieldScene } from '../model/field-scenes';
import { gridBandCells, gridLattice, quantumHbarOverMass, type GridDefinition } from '../model/grid-field';
import { quantumBandRate, quantumSlice } from '../runtime/grid-solvers/quantum';
import { createSpatialState, spatialWorldFrames } from '../runtime/spatial-state';
import { barrierColumn, createTunnelGauge, type TunnelReading } from '../runtime/tunnel-gauge';

const scene = createFieldScene('quantum-tunnel').document.root.children.find(({ kind }) => kind === 'grid')!;
const authored = (scene as Extract<typeof scene, { kind: 'grid' }>).grid;

/** The scene's grid with other settings, its barrier as high as `peak`. */
const setting = (peak: number, params: Record<string, number> = {}): GridDefinition => ({
  ...authored,
  params: { ...authored.params, ...params },
  inputs: {
    potential: {
      ...authored.inputs.potential!,
      mapping: { ...authored.inputs.potential!.mapping, max: peak },
    },
  },
});
const height = authored.inputs.potential!.mapping.max;
/** The node at the middle of the barrier, from 0.55 to 0.585. */
const column = 0.5675 * 256 - 1;

/**
 * The step of fields/grid-quantum.wgsl along one row, for a wave that is the same in every row, in doubles; `sends` are the
 * times of its packets. The gauge sees it on six rows, `every` seconds apart.
 */
function pass(definition: GridDefinition, seconds: number, sends: readonly number[] = [0], every = 0.05) {
  const { size, params } = definition,
    band = gridBandCells(definition),
    n = size + 2 * band,
    dt = quantumSlice(definition),
    kinetic = (quantumHbarOverMass * dt * size ** 2) / 2,
    centre = band + params.packetX * (size - 1),
    width = params.packetWidth * size,
    turns = params.momentumX / size,
    // The strip from 0.55 to 0.585, with the scale that saturates the clamp within a cell; node i of 256 lies at (i + 1) / size.
    potential = Float64Array.from({ length: n }, (_, k) => {
      const x = (k - band + 1) / size;
      return (
        dt *
        Math.min(definition.inputs.potential!.mapping.max, Math.max(0, 1e4 * Math.min(x - 0.55, 0.585 - x)))
      );
    }),
    keep = Float64Array.from({ length: n }, (_, k) => {
      const depth = Math.max(0, band - k, k - (n - 1 - band)) / Math.max(1, band);
      return Math.exp(-quantumBandRate(definition, band) * depth ** 2 * dt);
    }),
    gauge = createTunnelGauge(size, 6, size),
    levels = Array.from({ length: 3 }, () => new Float64Array(2 * n)),
    readings: TunnelReading[] = [];
  const send = () => {
    for (let k = 0; k < n; k++) {
      const d = k - centre,
        envelope = Math.exp(-(d * d) / (4 * width * width)),
        energy = (quantumHbarOverMass * params.momentumX ** 2) / 2;
      for (const [level, back] of [
        [0, 0],
        [1, energy * dt],
      ]) {
        levels[level][2 * k] += envelope * Math.cos(turns * d + back);
        levels[level][2 * k + 1] += envelope * Math.sin(turns * d + back);
      }
    }
  };
  const left = [...sends];
  let next = 0;
  for (let step = 0; step * dt < seconds; step++) {
    if (left.length && step * dt >= left[0]) {
      left.shift();
      send();
    }
    if (step * dt >= next) {
      next += every;
      const psi = new Float32Array(12 * size);
      for (let row = 0; row < 6; row++) {
        psi.set(levels[0].subarray(2 * band, 2 * (band + size)), 2 * size * row);
      }
      readings.push(gauge(psi, step * dt, column, turns)!);
    }
    const [now, before, then] = levels;
    const h = (k: number, part: number) => {
      const at = (j: number) => (j < 0 || j >= n ? 0 : now[2 * j + part]);
      return (
        (-kinetic * (16 * (at(k - 1) + at(k + 1)) - at(k - 2) - at(k + 2) - 30 * at(k))) / 12 +
        potential[k] * at(k)
      );
    };
    for (let k = 0; k < n; k++) {
      then[2 * k] = keep[k] * (before[2 * k] + 2 * h(k, 1));
      then[2 * k + 1] = keep[k] * (before[2 * k + 1] - 2 * h(k, 0));
    }
    levels.unshift(levels.pop()!);
  }
  return readings;
}

/** What a flat barrier `thick` wide lets through of a plane wave (Griffiths, Introduction to Quantum Mechanics, problem 2.33). */
function letThrough(k: number, peak: number, thick: number) {
  const energy = (quantumHbarOverMass * k * k) / 2,
    inside = Math.sqrt((2 * Math.abs(peak - energy)) / quantumHbarOverMass) * thick,
    wave = energy < peak ? Math.sinh(inside) : Math.sin(inside);
  return 1 / (1 + (peak * peak * wave * wave) / (4 * energy * Math.abs(peak - energy)));
}
/** That for the packet, whose wavenumbers spread by 1 / (2 σ) around its own. */
function packetThrough({ params }: GridDefinition, peak: number, thick: number) {
  let sum = 0,
    weight = 0;
  for (let z = -4; z <= 4; z += 0.01) {
    const share = Math.exp((-z * z) / 2);
    sum += share * letThrough(params.momentumX + z / (2 * params.packetWidth), peak, thick);
    weight += share;
  }
  return sum / weight;
}

test('the scene’s wave: about 8 % get through and the rest comes back, counted from the wave itself', () => {
  const readings = pass(setting(height), 7),
    end = readings.at(-1)!;
  expect(readings[0].coming).toBeGreaterThan(0.99);
  for (const { through, back, coming } of readings) {
    expect(through + back + coming).toBeCloseTo(1, 6);
  }
  expect(end.coming).toBeLessThan(0.005);
  // The same steps on a row so long that nothing leaves it end with 8.39 % of the wave behind the barrier, summed there.
  expect(end.through).toBeCloseTo(0.0839, 3);
  expect(Math.abs(end.through - packetThrough(authored, height, 0.035))).toBeLessThan(0.015);
  // Neither share runs back much on the way.
  readings.slice(1).forEach(({ through, back }, k) => {
    expect(through).toBeGreaterThan(readings[k].through - 0.002);
    expect(back).toBeGreaterThan(readings[k].back - 0.03);
  });
});

test('a lower barrier lets more through, none lets all through, and a slow or a wide wave is counted as well', () => {
  const end = (peak: number, seconds: number, params?: Record<string, number>) =>
    pass(setting(peak, params), seconds).at(-1)!;
  for (const [peak, seconds, params] of [
    [10, 7, {}],
    [height, 16, { momentumX: 45 }],
    [height, 8, { packetWidth: 0.15 }],
    [30, 6, { momentumX: 140 }],
  ] as const) {
    const { through } = end(peak, seconds, params),
      right = packetThrough(setting(peak, params), peak, 0.035);
    expect(Math.abs(through - right), JSON.stringify([peak, params, through, right])).toBeLessThan(0.03);
  }
  expect(end(0, 6).through).toBeGreaterThan(0.99);
});

test('waves sent one after the other add up to the same share', () => {
  const one = pass(setting(height), 7).at(-1)!,
    three = pass(setting(height), 19, [0, 6, 12]).at(-1)!;
  expect(three.through).toBeCloseTo(one.through, 2);
});

test('rare readings, as at high speed, count right, and what was missed is not made up', () => {
  const { through } = pass(setting(height), 7).at(-1)!;
  for (const every of [0.2, 0.4, 0.8]) {
    const sparse = pass(setting(height), 7.3, [0], every).at(-1)!;
    expect(Math.abs(sparse.through - through), JSON.stringify([every, sparse])).toBeLessThan(0.01);
  }
  expect(pass(setting(height), 7, [0], 6.5).at(-1)).toBeUndefined();
});

test('the scene’s own barrier is found where the wave meets it, and none where it stands across', () => {
  const { document } = createFieldScene('quantum-tunnel'),
    columnOf = (turned: number) => {
      const { root } = JSON.parse(JSON.stringify(document), (key, value) =>
          value?.id === 'barrier' ? { ...value, frame: { ...value.frame, rotation: turned } } : value,
        ) as FieldDocument,
        index = validateFieldDocument({ ...document, root }),
        grid = index.get('quantum-tunnel-grid')!;
      return grid.kind === 'grid'
        ? barrierColumn(grid, index, spatialWorldFrames(root, createSpatialState(root)))
        : undefined;
    };
  // Node i lies at (i + 1) / 256, as the row above has it.
  expect(gridLattice(authored, scene.frame)).toMatchObject({ nx: 256, i0: 1 });
  expect(columnOf(0)).toBeCloseTo(column, 3);
  expect(columnOf(Math.PI / 2)).toBeUndefined();
});
