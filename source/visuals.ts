export type ContourPoint = { x: number; y: number };
export type ContourCell = {
  values: number[];
  high: boolean[];
  code: number;
  segments: [ContourPoint, ContourPoint][];
  resolution: string;
};

export function formatSampleValue(value: number): string {
  return Math.abs(value) < 0.005 ? '0.00' : value.toFixed(2);
}

export function gridCoordinates(samples: number, first = 0, last = samples - 1): number[] {
  if (!Number.isInteger(samples) || samples < 2 || !Number.isInteger(first) || !Number.isInteger(last)) {
    throw new Error('Grid coordinates require integer sample count and index bounds');
  }
  const start = Math.max(0, first),
    end = Math.min(samples - 1, last);
  return Array.from({ length: Math.max(0, end - start + 1) }, (_, index) => (start + index) / (samples - 1));
}

/** Even integer index selection shared by legacy and GPU sample-value labels. */
export function scalarValueIndices(first: number, last: number, stride: number): number[] {
  if (![first, last, stride].every(Number.isInteger) || stride < 1) {
    throw new Error('Value indices require integer bounds and positive stride');
  }
  if (first > last) {
    return [];
  }
  const intervals = Math.floor((last - first) / stride);
  return intervals === 0
    ? [Math.round((first + last) / 2)]
    : Array.from({ length: intervals + 1 }, (_, i) => Math.round(first + (i * (last - first)) / intervals));
}

export function visualsValidateAmbiguity(ambiguity: 'center' | 'high' | 'low'): void {
  if (ambiguity !== 'center' && ambiguity !== 'high' && ambiguity !== 'low') {
    throw new Error('Unknown contour ambiguity method');
  }
}

export function visualsFieldWidth(field: number[][]): number {
  if (!Array.isArray(field) || field.length < 2 || !Array.isArray(field[0]) || field[0].length < 2) {
    throw new Error('Field requires at least two rows and columns');
  }
  const width = field[0].length;
  for (const row of field) {
    if (!Array.isArray(row) || row.length !== width) {
      throw new Error('Field must be rectangular');
    }
  }
  return width;
}

export function contourCell(
  field: number[][],
  x: number,
  y: number,
  t: number,
  ambiguity: 'center' | 'high' | 'low',
): ContourCell {
  visualsValidateAmbiguity(ambiguity);
  if (!Number.isFinite(t)) {
    throw new Error('Contour threshold must be finite');
  }
  if (
    !Number.isInteger(x) ||
    !Number.isInteger(y) ||
    x < 0 ||
    y < 0 ||
    !Array.isArray(field) ||
    !Array.isArray(field[y]) ||
    !Array.isArray(field[y + 1]) ||
    x + 1 >= field[y].length ||
    field[y + 1].length !== field[y].length
  ) {
    throw new Error('Contour cell must lie within the field');
  }
  const v = [field[y][x], field[y][x + 1], field[y + 1][x + 1], field[y + 1][x]];
  if (!v.every(Number.isFinite)) {
    throw new Error('Field samples must be finite');
  }
  const high = v.map((value) => value >= t);
  const code = high.reduce((sum, value, i) => sum + (value ? 1 << i : 0), 0);
  const corners: ContourPoint[] = [
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 1, y: 1 },
    { x: 0, y: 1 },
  ];
  const edges: (ContourPoint | null)[] = corners.map((p, i) => {
    const j = (i + 1) % 4;
    if (high[i] === high[j]) {
      return null;
    }
    const difference = v[j] - v[i],
      f = (t - v[i]) / difference;
    if (!Number.isFinite(difference) || !Number.isFinite(f)) {
      throw new Error('Contour interpolation exceeds finite numeric range');
    }
    return { x: x + p.x + (corners[j].x - p.x) * f, y: y + p.y + (corners[j].y - p.y) * f };
  });
  const crossings = edges.filter((p): p is ContourPoint => p !== null);
  let segments: [ContourPoint, ContourPoint][] = [];
  let resolution = 'Not ambiguous';
  if (crossings.length === 2) {
    segments = [[crossings[0], crossings[1]]];
  }
  if (crossings.length === 4) {
    const center = (v[0] + v[1] + v[2] + v[3]) / 4;
    if (!Number.isFinite(center)) {
      throw new Error('Contour center exceeds finite numeric range');
    }
    const centerHigh = ambiguity === 'high' || (ambiguity === 'center' && center >= t);
    // Pair edges around corners opposite to the connected region.
    const pairAdjacent = centerHigh === high[0];
    segments = pairAdjacent
      ? [
          [edges[0]!, edges[1]!],
          [edges[2]!, edges[3]!],
        ]
      : [
          [edges[0]!, edges[3]!],
          [edges[1]!, edges[2]!],
        ];
    resolution = `${centerHigh ? 'High' : 'Low'} corners connected${ambiguity === 'center' ? ` (center ${center.toFixed(2)})` : ''}`;
  }
  return { values: v, high, code, segments, resolution };
}

export function extractLevelContours(
  field: number[][],
  levels: number[],
  ambiguity: 'center' | 'high' | 'low',
): { level: number; segments: [ContourPoint, ContourPoint][] }[] {
  visualsValidateAmbiguity(ambiguity);
  const width = visualsFieldWidth(field);
  if (!Array.isArray(levels)) {
    throw new Error('Contour levels must be finite');
  }
  for (const level of levels) {
    if (!Number.isFinite(level)) {
      throw new Error('Contour levels must be finite');
    }
  }
  const sorted = [...new Set(levels)].toSorted((a, b) => a - b);
  const result = sorted.map((level) => ({ level, segments: [] as [ContourPoint, ContourPoint][] }));
  for (let y = 0; y < field.length - 1; y++) {
    for (let x = 0; x < width - 1; x++) {
      const a = field[y][x],
        b = field[y][x + 1],
        c = field[y + 1][x + 1],
        d = field[y + 1][x];
      if (!Number.isFinite(a) || !Number.isFinite(b) || !Number.isFinite(c) || !Number.isFinite(d)) {
        throw new Error('Field samples must be finite');
      }
      const min = Math.min(a, b, c, d),
        max = Math.max(a, b, c, d);
      // Equality is high: the minimum cannot cross, but the maximum can.
      let lo = 0,
        hi = sorted.length;
      while (lo < hi) {
        const middle = Math.floor((lo + hi) / 2);
        if (sorted[middle] <= min) {
          lo = middle + 1;
        } else {
          hi = middle;
        }
      }
      for (let i = lo; i < sorted.length && sorted[i] <= max; i++) {
        for (const segment of contourCell(field, x, y, sorted[i], ambiguity).segments) {
          result[i].segments.push(segment);
        }
      }
    }
  }
  return result;
}

// Reuse within one rendering pass whose grid dimensions stay fixed.
export function createGradientSampler(
  field: number[][],
): (x: number, y: number) => { dx: number; dy: number } {
  const width = visualsFieldWidth(field),
    height = field.length;
  return (x, y) => {
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= width || y >= height) {
      throw new Error('Gradient coordinates must be grid indices within the field');
    }
    const left = Math.max(0, x - 1),
      right = Math.min(width - 1, x + 1),
      top = Math.max(0, y - 1),
      bottom = Math.min(height - 1, y + 1);
    if (
      !Number.isFinite(field[y][x]) ||
      !Number.isFinite(field[y][left]) ||
      !Number.isFinite(field[y][right]) ||
      !Number.isFinite(field[top][x]) ||
      !Number.isFinite(field[bottom][x])
    ) {
      throw new Error('Gradient samples must be finite');
    }
    const dx = ((field[y][right] - field[y][left]) / (right - left)) * (width - 1),
      dy = ((field[bottom][x] - field[top][x]) / (bottom - top)) * (height - 1);
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) {
      throw new Error('Gradient exceeds finite numeric range');
    }
    return { dx, dy };
  };
}
export function gradientAt(field: number[][], x: number, y: number): { dx: number; dy: number } {
  return createGradientSampler(field)(x, y);
}
export function gradientArrowStyle(magnitude: number): { length: number; opacity: number } | null {
  const length = 16 * Math.tanh(magnitude);
  if (length <= 4) {
    return null;
  }
  const t = Math.max(0, Math.min(1, (length - 4) / 6));
  return { length, opacity: t * t * (3 - 2 * t) };
}

export function fieldDirections(
  field: number[][],
  size: number,
): { angles: Float32Array; weights: Float32Array } {
  const width = visualsFieldWidth(field),
    height = field.length;
  if (!Number.isInteger(size) || size < 2 || size > 512) {
    throw new Error('Direction image size must be 2–512');
  }
  for (const row of field) {
    for (const value of row) {
      if (!Number.isFinite(value)) {
        throw new Error('Direction samples must be finite');
      }
    }
  }
  const angles = new Float32Array(size * size),
    weights = new Float32Array(size * size),
    sample = createGradientSampler(field);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const x = Math.round((px / (size - 1)) * (width - 1)),
        y = Math.round((py / (size - 1)) * (height - 1));
      const { dx, dy } = sample(x, y);
      const offset = py * size + px;
      angles[offset] = Math.atan2(dy, dx);
      weights[offset] = Math.tanh(Math.hypot(dx, dy));
    }
  }
  return { angles, weights };
}

export function fittedFieldRange(min: number, max: number, threshold: number): { min: number; max: number } {
  if (![min, max, threshold].every(Number.isFinite) || min > max) {
    throw new Error('Range values must be finite and ordered');
  }
  const low = Math.min(min, threshold),
    high = Math.max(max, threshold),
    center = (low + high) / 2,
    span = high - low || Math.max(0.1, Math.abs(center) * 0.1);
  const padding = span * 0.05,
    bound = (value: number) => Math.max(-1e6, Math.min(1e6, value));
  return {
    min: bound((high === low ? center - span / 2 : low) - padding),
    max: bound((high === low ? center + span / 2 : high) + padding),
  };
}
