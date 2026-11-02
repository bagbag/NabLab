// Bounds cover valid scalar samples, whose contributions and final values are limited to ±1e6.
function deriveFieldBounds(sources: Pick<FieldSource, 'shape' | 'strength'>[], method: CombineMethod): { min: number; max: number } | null {
  combineValues([], method);
  const intervals: { min: number; max: number }[] = [];
  let unknown = false;
  for (const source of sources) {
    if (!Number.isFinite(source.strength)) throw new Error('Source strength must be finite');
    if (source.shape === 'custom') { unknown = true; continue; }
    const preset = sourceFormulas.find(preset => preset.id === source.shape);
    if (!preset) throw new Error(`Unknown source preset '${source.shape}'`);
    const a = preset.outputBounds.min * source.strength, b = preset.outputBounds.max * source.strength;
    intervals.push({ min: Math.max(-1e6, Math.min(a, b)), max: Math.min(1e6, Math.max(a, b)) });
  }
  if (unknown) return null;
  if (intervals.length === 0) return { min: 0, max: 0 };
  let min = method === 'product' ? 1 : method === 'min' ? Infinity : method === 'max' ? -Infinity : 0;
  let max = min;
  // Extended endpoints represent arbitrarily large finite intermediates, not sampled infinities.
  const multiply = (a: number, b: number): number => a === 0 || b === 0 ? 0 : a*b;
  for (const interval of intervals) {
    switch (method) {
      case 'sum': min += interval.min; max += interval.max; break;
      case 'mean': min += interval.min / intervals.length; max += interval.max / intervals.length; break;
      case 'min': min = Math.min(min, interval.min); max = Math.min(max, interval.max); break;
      case 'max': min = Math.max(min, interval.min); max = Math.max(max, interval.max); break;
      case 'product': {
        const products = [multiply(min, interval.min), multiply(min, interval.max), multiply(max, interval.min), multiply(max, interval.max)];
        min = Math.min(...products); max = Math.max(...products); break;
      }
      case 'rss': {
        const nearest = interval.min <= 0 && interval.max >= 0 ? 0 : Math.min(Math.abs(interval.min), Math.abs(interval.max));
        const farthest = Math.max(Math.abs(interval.min), Math.abs(interval.max));
        min = Math.hypot(min, nearest); max = Math.hypot(max, farthest); break;
      }
    }
  }
  min = Math.max(-1e6, Math.min(1e6, min)); max = Math.max(-1e6, Math.min(1e6, max));
  return { min: min === 0 ? 0 : min, max: max === 0 ? 0 : max };
}

// ESTIMATE of observed values only: layouts, times and custom outputs outside these probes are not bounded.
function estimateFieldBounds(sources: FieldSource[], method: CombineMethod, t = 0, seed = 7123): { min: number; max: number; snapshots: number; samples: number } {
  if (!Number.isFinite(t) || t < 0) throw new Error('Simulation time t must be finite and nonnegative');
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new Error('Estimate seed must be an unsigned 32-bit integer');
  combineValues([], method);
  // Same uint32 generator as scene layouts; local state keeps requests reproducible and independent.
  let state = seed;
  const random = (): number => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 0x100000000; };
  const columns = Math.max(1, Math.ceil(Math.sqrt(sources.length))), rows = Math.max(1, Math.ceil(sources.length / columns));
  let min = Infinity, max = -Infinity;
  for (let snapshot = 0; snapshot < 100; snapshot++) {
    const layout = sources.map((source, index) => {
      if (snapshot === 0) return { ...source };
      if (snapshot === 1) return { ...source, x: 0.5, y: 0.5 };
      if (snapshot === 2) return { ...source, x: (index % columns + 0.5) / columns, y: (Math.floor(index / columns) + 0.5) / rows };
      return { ...source, x: random(), y: random() };
    });
    const field = sampleLivingField(layout, 31, method, t);
    for (const row of field) for (const value of row) {
      if (value < min) min = value;
      if (value > max) max = value;
    }
  }
  return { min, max, snapshots: 100, samples: 100 * 31 * 31 };
}

// Statistics describe a deterministic stratified sample, not unvisited cells.
function analyzeThresholdField(field: number[][], maxSamples = 4096): { min: number; max: number; level: number; flat: boolean } {
  if (!Number.isSafeInteger(maxSamples) || maxSamples < 1) throw new Error('Threshold sample budget must be a positive safe integer');
  if (!Array.isArray(field) || field.length === 0 || !Array.isArray(field[0]) || field[0].length === 0) throw new Error('Threshold field must have nonempty rows and columns');
  const height = field.length, width = field[0].length;
  for (const row of field) if (!Array.isArray(row) || row.length !== width) throw new Error('Threshold field must be rectangular');
  const budget = Math.min(4096, maxSamples);
  let columns = Math.min(64, width), rows = Math.min(64, height);
  if (columns*rows > budget) {
    columns = Math.max(1, Math.floor(columns*Math.sqrt(budget/(columns*rows))));
    rows = Math.min(rows, Math.floor(budget/columns));
  }
  const samples = new Float64Array(columns*rows);
  let min = Infinity, max = -Infinity, count = 0;
  for (let y = 0; y < rows; y++) {
    const row = field[Math.floor((y + 0.5)*height/rows)];
    for (let x = 0; x < columns; x++) {
      const value = row[Math.floor((x + 0.5)*width/columns)];
      if (!Number.isFinite(value)) throw new Error('Threshold field samples must be finite');
      samples[count++] = value;
      if (value < min) min = value;
      if (value > max) max = value;
    }
  }
  if (min === max) return { min, max, level: min, flat: true };
  const span = max - min, finiteSpan = Number.isFinite(span), histogram = new Uint32Array(256);
  for (const value of samples) {
    const position = finiteSpan ? (value - min)/span : (value/2 - min/2)/(max/2 - min/2);
    histogram[Math.max(0, Math.min(255, Math.floor(position*256)))]++;
  }
  let totalSum = 0;
  for (let i = 0; i < 256; i++) totalSum += i*histogram[i];
  const scores = new Float64Array(255).fill(-1);
  let weight = 0, sum = 0, bestScore = -1;
  for (let i = 0; i < 255; i++) {
    weight += histogram[i]; sum += i*histogram[i];
    if (weight === 0 || weight === count) continue;
    const difference = sum/weight - (totalSum - sum)/(count - weight);
    const score = weight*(count - weight)*difference*difference;
    scores[i] = score;
    if (score > bestScore) bestScore = score;
  }
  // Center the longest maximizing plateau, rather than selecting its first bin's left edge.
  let start = 0, end = 0, longest = 0;
  for (let i = 0; i < scores.length; i++) {
    if (scores[i] !== bestScore) continue;
    const first = i;
    while (i + 1 < scores.length && scores[i + 1] === bestScore) i++;
    if (i - first + 1 > longest) { start = first; end = i; longest = i - first + 1; }
  }
  const fraction = (start + end + 2)/512;
  let level = finiteSpan ? min + span*fraction : min*(1 - fraction) + max*fraction;
  // Adjacent floating-point values may have no representable interior boundary; max still separates them.
  if (level <= min || level > max) level = max;
  return { min, max, level, flat: false };
}

function thresholdStep(span: number): number {
  if (!Number.isFinite(span) || span <= 0) throw new Error('Threshold span must be finite and positive');
  if (span >= 0.5) return 0.01;
  const target = span/50;
  const step = target > 0 ? 10 ** Math.floor(Math.log10(target)) : 0;
  return step > 0 ? step : Number.MIN_VALUE;
}
