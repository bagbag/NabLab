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
