import { advanceComposition, sampleComposition, validateComposition } from './composition.ts';
import type { CompositionNode, GroupNode } from './composition.ts';
import {
  advanceSources,
  combineValues,
  defaultMotionSettings,
  isSourceEnabled,
  sampleLivingField,
  sourceFormulas,
} from './field.ts';
import type { CombineMethod, FieldSource, MotionMode, MotionSettings } from './field.ts';
type CompositionEstimateOptions = { mode: 'typical' | 'stress'; speed: number };

// Bounds cover valid scalar samples, whose contributions and final values are limited to ±1e6.
export function deriveFieldBounds(
  sources: Pick<FieldSource, 'shape' | 'strength' | 'offset' | 'enabled'>[],
  method: CombineMethod,
): { min: number; max: number } | null {
  combineValues([], method);
  const intervals: { min: number; max: number }[] = [];
  let unknown = false;
  for (const source of sources) {
    if (!isSourceEnabled(source)) {
      continue;
    }
    if (!Number.isFinite(source.strength)) {
      throw new Error('Source strength must be finite');
    }
    const offset = source.offset === undefined ? 0 : source.offset;
    if (!Number.isFinite(offset)) {
      throw new Error('Source offset must be finite');
    }
    if (source.shape === 'custom') {
      unknown = true;
      continue;
    }
    const preset = sourceFormulas.find((preset) => preset.id === source.shape);
    if (!preset) {
      throw new Error(`Unknown source preset '${source.shape}'`);
    }
    const a = (preset.outputBounds.min + offset) * source.strength,
      b = (preset.outputBounds.max + offset) * source.strength;
    intervals.push(clampFieldBounds({ min: Math.min(a, b), max: Math.max(a, b) }));
  }
  if (unknown) {
    return null;
  }
  return clampFieldBounds(
    reduceFieldBounds(intervals, method, sources.length === 0 || isSourceEnabled(sources[0])),
  );
}

export function clampFieldBounds(bounds: { min: number; max: number }): { min: number; max: number } {
  const min = Math.max(-1e6, Math.min(1e6, bounds.min)),
    max = Math.max(-1e6, Math.min(1e6, bounds.max));
  return { min: min === 0 ? 0 : min, max: max === 0 ? 0 : max };
}

// A group may attenuate or offset an extended raw reduction before its own scalar boundary.
export function reduceFieldBounds(
  intervals: readonly { min: number; max: number }[],
  method: CombineMethod,
  baseEnabled = true,
): { min: number; max: number } {
  if (intervals.length === 0) {
    return { min: 0, max: 0 };
  }
  let min = method === 'product' ? 1 : method === 'min' ? Infinity : method === 'max' ? -Infinity : 0;
  let max = min;
  // Extended endpoints represent arbitrarily large finite intermediates, not sampled infinities.
  const multiply = (a: number, b: number): number => (a === 0 || b === 0 ? 0 : a * b);
  for (const [index, interval] of intervals.entries()) {
    switch (method) {
      case 'sum':
        min += interval.min;
        max += interval.max;
        break;
      case 'subtract':
        if (index === 0 && baseEnabled) {
          min = interval.min;
          max = interval.max;
        } else {
          min -= interval.max;
          max -= interval.min;
        }
        break;
      case 'mean':
        min += interval.min / intervals.length;
        max += interval.max / intervals.length;
        break;
      case 'min':
        min = Math.min(min, interval.min);
        max = Math.min(max, interval.max);
        break;
      case 'max':
        min = Math.max(min, interval.min);
        max = Math.max(max, interval.max);
        break;
      case 'product': {
        const products = [
          multiply(min, interval.min),
          multiply(min, interval.max),
          multiply(max, interval.min),
          multiply(max, interval.max),
        ];
        min = Math.min(...products);
        max = Math.max(...products);
        break;
      }
      case 'rss': {
        const nearest =
          interval.min <= 0 && interval.max >= 0
            ? 0
            : Math.min(Math.abs(interval.min), Math.abs(interval.max));
        const farthest = Math.max(Math.abs(interval.min), Math.abs(interval.max));
        min = Math.hypot(min, nearest);
        max = Math.hypot(max, farthest);
        break;
      }
    }
  }
  return { min: min === 0 ? 0 : min, max: max === 0 ? 0 : max };
}

// ESTIMATE of observed values only: layouts, times and custom outputs outside these probes are not bounded.
export function estimateFieldBounds(
  sources: FieldSource[],
  method: CombineMethod,
  t = 0,
  seed = 7123,
): { min: number; max: number; snapshots: number; samples: number } {
  if (!Number.isFinite(t) || t < 0) {
    throw new Error('Simulation time t must be finite and nonnegative');
  }
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) {
    throw new Error('Estimate seed must be an unsigned 32-bit integer');
  }
  combineValues([], method);
  // Same uint32 generator as scene layouts; local state keeps requests reproducible and independent.
  let state = seed;
  const random = (): number => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
  const columns = Math.max(1, Math.ceil(Math.sqrt(sources.length))),
    rows = Math.max(1, Math.ceil(sources.length / columns));
  let min = Infinity,
    max = -Infinity;
  for (let snapshot = 0; snapshot < 100; snapshot++) {
    const layout = sources.map((source, index) => {
      if (snapshot === 0) {
        return { ...source };
      }
      if (snapshot === 1) {
        return { ...source, x: 0.5, y: 0.5 };
      }
      if (snapshot === 2) {
        return {
          ...source,
          x: ((index % columns) + 0.5) / columns,
          y: (Math.floor(index / columns) + 0.5) / rows,
        };
      }
      return { ...source, x: random(), y: random() };
    });
    const field = sampleLivingField(layout, 31, method, t);
    for (const row of field) {
      for (const value of row) {
        if (value < min) {
          min = value;
        }
        if (value > max) {
          max = value;
        }
      }
    }
  }
  return { min, max, snapshots: 100, samples: 100 * 31 * 31 };
}

type FieldEstimateOptions = {
  mode: 'typical' | 'stress';
  motion: MotionMode;
  settings: MotionSettings;
  speed: number;
};

// Forecast the next 20 wall-clock seconds from this state. Percentiles describe typical sampled
// trajectory extrema, not guaranteed bounds; no cursor target or hypothetical layouts are introduced.
export function estimateTypicalFieldBounds(
  sources: FieldSource[],
  method: CombineMethod,
  t = 0,
  options: Omit<FieldEstimateOptions, 'mode'> = {
    motion: 'drift',
    settings: defaultMotionSettings,
    speed: 1,
  },
): { min: number; max: number; snapshots: number; samples: number } {
  if (!Number.isFinite(t) || t < 0) {
    throw new Error('Simulation time t must be finite and nonnegative');
  }
  if (!options || !Number.isFinite(options.speed) || options.speed < 0) {
    throw new Error('Estimate speed must be finite and nonnegative');
  }
  if (!options.settings || typeof options.settings !== 'object') {
    throw new Error('Motion settings must be a complete configuration');
  }
  if (Math.ceil(20 * options.speed * 60) > 100000) {
    throw new Error('Estimate exceeds the 100000-substep simulation limit');
  }
  // Validate even a zero-speed request before sampling; the empty motion state cannot be mutated.
  advanceSources([], 1 / 60, options.motion, undefined, t, options.settings);
  combineValues([], method);
  const layout = sources.map((source) => ({
    ...source,
    ...(source.orbit === undefined ? {} : { orbit: { ...source.orbit } }),
    ...(source.wander === undefined ? {} : { wander: { ...source.wander } }),
  }));
  const settings = { ...options.settings };
  const minima: number[] = [],
    maxima: number[] = [];
  let time = t;
  for (let snapshot = 0; snapshot < 100; snapshot++) {
    const nextTime = t + snapshot * (20 / 99) * options.speed;
    const elapsed = nextTime - time,
      steps = Math.ceil(elapsed / (1 / 60));
    for (let tick = 0; tick < steps; tick++) {
      advanceSources(
        layout,
        elapsed / steps,
        options.motion,
        undefined,
        time + (tick * elapsed) / steps,
        settings,
      );
    }
    time = nextTime;
    const field = sampleLivingField(layout, 31, method, time);
    let min = Infinity,
      max = -Infinity;
    for (const row of field) {
      for (const value of row) {
        min = Math.min(min, value);
        max = Math.max(max, value);
      }
    }
    minima.push(min);
    maxima.push(max);
  }
  minima.sort((a, b) => a - b);
  maxima.sort((a, b) => a - b);
  const percentile = (values: number[], fraction: number): number => {
    const index = (values.length - 1) * fraction,
      low = Math.floor(index),
      weight = index - low;
    return values[low] * (1 - weight) + values[Math.ceil(index)] * weight;
  };
  return { min: percentile(minima, 0.05), max: percentile(maxima, 0.95), snapshots: 100, samples: 96100 };
}

// Statistics describe a deterministic stratified sample, not unvisited cells.
export function analyzeThresholdField(
  field: number[][],
  maxSamples = 4096,
): { min: number; max: number; level: number; flat: boolean } {
  if (!Number.isSafeInteger(maxSamples) || maxSamples < 1) {
    throw new Error('Threshold sample budget must be a positive safe integer');
  }
  if (!Array.isArray(field) || field.length === 0 || !Array.isArray(field[0]) || field[0].length === 0) {
    throw new Error('Threshold field must have nonempty rows and columns');
  }
  const height = field.length,
    width = field[0].length;
  for (const row of field) {
    if (!Array.isArray(row) || row.length !== width) {
      throw new Error('Threshold field must be rectangular');
    }
  }
  const budget = Math.min(4096, maxSamples);
  let columns = Math.min(64, width),
    rows = Math.min(64, height);
  if (columns * rows > budget) {
    columns = Math.max(1, Math.floor(columns * Math.sqrt(budget / (columns * rows))));
    rows = Math.min(rows, Math.floor(budget / columns));
  }
  const samples = new Float64Array(columns * rows);
  let min = Infinity,
    max = -Infinity,
    count = 0;
  for (let y = 0; y < rows; y++) {
    const row = field[Math.floor(((y + 0.5) * height) / rows)];
    for (let x = 0; x < columns; x++) {
      const value = row[Math.floor(((x + 0.5) * width) / columns)];
      if (!Number.isFinite(value)) {
        throw new Error('Threshold field samples must be finite');
      }
      samples[count++] = value;
      if (value < min) {
        min = value;
      }
      if (value > max) {
        max = value;
      }
    }
  }
  if (min === max) {
    return { min, max, level: min, flat: true };
  }
  const span = max - min,
    finiteSpan = Number.isFinite(span),
    histogram = new Uint32Array(256);
  for (const value of samples) {
    const position = finiteSpan ? (value - min) / span : (value / 2 - min / 2) / (max / 2 - min / 2);
    histogram[Math.max(0, Math.min(255, Math.floor(position * 256)))]++;
  }
  return analyzeThresholdHistogram(min, max, histogram);
}

export function analyzeThresholdHistogram(
  min: number,
  max: number,
  histogram: ArrayLike<number>,
): { min: number; max: number; level: number; flat: boolean } {
  if (!Number.isFinite(min) || !Number.isFinite(max) || min > max) {
    throw new Error('Threshold observation requires ordered finite bounds');
  }
  if (
    !histogram ||
    !Number.isSafeInteger(histogram.length) ||
    histogram.length < 2 ||
    histogram.length > 4096
  ) {
    throw new Error('Invalid threshold histogram');
  }
  const bins = histogram.length;
  let count = 0;
  for (let i = 0; i < bins; i++) {
    if (!Number.isSafeInteger(histogram[i]) || histogram[i] < 0) {
      throw new Error('Threshold histogram counts must be nonnegative integers');
    }
    count += histogram[i];
  }
  if (count < 1 || count > 4096) {
    throw new Error('Threshold histogram requires 1–4096 observations');
  }
  if (min === max) {
    return { min, max, level: min, flat: true };
  }
  const span = max - min,
    finiteSpan = Number.isFinite(span);
  let totalSum = 0;
  for (let i = 0; i < bins; i++) {
    totalSum += i * histogram[i];
  }
  const scores = new Float64Array(bins - 1).fill(-1);
  let weight = 0,
    sum = 0,
    bestScore = -1;
  for (let i = 0; i < bins - 1; i++) {
    weight += histogram[i];
    sum += i * histogram[i];
    if (weight === 0 || weight === count) {
      continue;
    }
    const difference = sum / weight - (totalSum - sum) / (count - weight);
    const score = weight * (count - weight) * difference * difference;
    scores[i] = score;
    if (score > bestScore) {
      bestScore = score;
    }
  }
  // Center the longest maximizing plateau, rather than selecting its first bin's left edge.
  let start = 0,
    end = 0,
    longest = 0;
  for (let i = 0; i < scores.length; i++) {
    if (scores[i] !== bestScore) {
      continue;
    }
    const first = i;
    while (i + 1 < scores.length && scores[i + 1] === bestScore) {
      i++;
    }
    if (i - first + 1 > longest) {
      start = first;
      end = i;
      longest = i - first + 1;
    }
  }
  const fraction = (start + end + 2) / (2 * bins);
  let level = finiteSpan ? min + span * fraction : min * (1 - fraction) + max * fraction;
  // Adjacent floating-point values may have no representable interior boundary; max still separates them.
  if (level <= min || level > max) {
    level = max;
  }
  return { min, max, level, flat: false };
}

export function thresholdStep(span: number): number {
  if (!Number.isFinite(span) || span <= 0) {
    throw new Error('Threshold span must be finite and positive');
  }
  if (span >= 0.5) {
    return 0.01;
  }
  const target = span / 50;
  const step = target > 0 ? 10 ** Math.floor(Math.log10(target)) : 0;
  return step > 0 ? step : Number.MIN_VALUE;
}

export function deriveCompositionBounds(
  root: GroupNode,
  preview?: string,
): { min: number; max: number } | null {
  validateComposition(root);
  let selected: CompositionNode | null = preview === undefined ? root : null;
  let selectedEnabled = true;
  const locate = (node: CompositionNode, enabled: boolean): void => {
    const active = enabled && isSourceEnabled(node);
    if (node.id === preview) {
      selected = node;
      selectedEnabled = active;
    }
    if (node.kind === 'group') {
      for (const child of node.children) {
        locate(child, active);
      }
    }
  };
  if (preview !== undefined) {
    locate(root, true);
  }
  if (!selected) {
    throw new Error(`Unknown composition preview '${preview}'`);
  }
  if (!selectedEnabled) {
    return { min: 0, max: 0 };
  }
  const visit = (node: CompositionNode): { min: number; max: number } | null => {
    if (!isSourceEnabled(node)) {
      return { min: 0, max: 0 };
    }
    if (node.kind === 'source') {
      return deriveFieldBounds([node], 'sum');
    }
    const intervals: { min: number; max: number }[] = [];
    for (const child of node.children) {
      if (!isSourceEnabled(child)) {
        continue;
      }
      const interval = visit(child);
      if (interval === null) {
        return null;
      }
      intervals.push(interval);
    }
    const raw = reduceFieldBounds(
      intervals,
      node.method,
      node.children.length === 0 || isSourceEnabled(node.children[0]),
    );
    if (node.strength === 0) {
      return { min: 0, max: 0 };
    }
    const a = (raw.min + node.offset) * node.strength,
      b = (raw.max + node.offset) * node.strength;
    return clampFieldBounds({ min: Math.min(a, b), max: Math.max(a, b) });
  };
  return visit(selected);
}

export function estimateCompositionBounds(
  root: GroupNode,
  t = 0,
  seed = 7123,
  options: CompositionEstimateOptions = { mode: 'stress', speed: 1 },
  preview?: string,
): { min: number; max: number; snapshots: number; samples: number } {
  if (!Number.isFinite(t) || t < 0) {
    throw new Error('Simulation time t must be finite and nonnegative');
  }
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) {
    throw new Error('Estimate seed must be an unsigned 32-bit integer');
  }
  if (!options || (options.mode !== 'stress' && options.mode !== 'typical')) {
    throw new Error('Unknown estimate mode');
  }
  if (!Number.isFinite(options.speed) || options.speed < 0) {
    throw new Error('Estimate speed must be finite and nonnegative');
  }
  if (Math.ceil(20 * options.speed * 60) > 100000) {
    throw new Error('Estimate exceeds the 100000-substep simulation limit');
  }
  validateComposition(root);
  let randomState = seed;
  const random = (): number => {
    randomState = (Math.imul(randomState, 1664525) + 1013904223) >>> 0;
    return randomState / 0x100000000;
  };
  const layout = (node: CompositionNode, snapshot: number): CompositionNode => {
    if (node.kind === 'source') {
      return { ...node };
    }
    const columns = Math.max(1, Math.ceil(Math.sqrt(node.children.length))),
      rows = Math.max(1, Math.ceil(node.children.length / columns));
    return {
      ...node,
      children: node.children.map((child, index) => {
        const copy = layout(child, snapshot);
        if (snapshot === 0) {
          return copy;
        }
        if (snapshot === 1) {
          return { ...copy, x: 0.5, y: 0.5 };
        }
        if (snapshot === 2) {
          return {
            ...copy,
            x: ((index % columns) + 0.5) / columns,
            y: (Math.floor(index / columns) + 0.5) / rows,
          };
        }
        return { ...copy, x: random(), y: random() };
      }),
    };
  };
  let state = root,
    time = t;
  const minima: number[] = [],
    maxima: number[] = [];
  for (let snapshot = 0; snapshot < 100; snapshot++) {
    if (options.mode === 'typical') {
      const nextTime = t + snapshot * (20 / 99) * options.speed;
      const elapsed = nextTime - time,
        steps = Math.ceil(elapsed / (1 / 60));
      for (let tick = 0; tick < steps; tick++) {
        state = advanceComposition(state, elapsed / steps, undefined, time + (tick * elapsed) / steps);
      }
      time = nextTime;
    } else {
      state = layout(root, snapshot) as GroupNode;
    }
    const field = sampleComposition(state, 31, time, preview);
    let min = Infinity,
      max = -Infinity;
    for (const row of field) {
      for (const value of row) {
        min = Math.min(min, value);
        max = Math.max(max, value);
      }
    }
    minima.push(min);
    maxima.push(max);
  }
  minima.sort((a, b) => a - b);
  maxima.sort((a, b) => a - b);
  const percentile = (values: number[], fraction: number): number => {
    const index = 99 * fraction,
      low = Math.floor(index),
      weight = index - low;
    return values[low] * (1 - weight) + values[Math.ceil(index)] * weight;
  };
  return {
    min: options.mode === 'typical' ? percentile(minima, 0.05) : minima[0],
    max: options.mode === 'typical' ? percentile(maxima, 0.95) : maxima[99],
    snapshots: 100,
    samples: 96100,
  };
}
