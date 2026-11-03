import { compositionLeaves } from './composition.ts';
import type { GroupNode } from './composition.ts';
import {
  isSourceEnabled,
  leafLocalCoordinates,
  prepareLeafKernel,
  sampleLivingField,
  sourceFormulas,
  sourcePhaseAt,
} from './field.ts';
import type { FieldSource } from './field.ts';
export type SourceColorMixMode = 'weighted' | 'additive' | 'linear' | 'oklab' | 'screen' | 'dominant';
export const sourceColorMixModes: readonly SourceColorMixMode[] = Object.freeze([
  'weighted',
  'additive',
  'linear',
  'oklab',
  'screen',
  'dominant',
]);

export function isSourceColorMixMode(mode: unknown): mode is SourceColorMixMode {
  return typeof mode === 'string' && sourceColorMixModes.includes(mode as SourceColorMixMode);
}

export const sourceColorPalette: string[] = [
  '#ff8a65',
  '#64b5f6',
  '#81c784',
  '#ffd54f',
  '#ba68c8',
  '#4dd0e1',
];

export function sourceColorHex(source: Pick<FieldSource, 'id' | 'color'>): string {
  if (source.color !== undefined) {
    if (typeof source.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(source.color)) {
      throw new Error(`Source '${source.id}': Color must be a #rrggbb hex string`);
    }
    return source.color.toLowerCase();
  }
  // ID-based fallback stays stable when sources are reordered or previewed alone.
  let hash = 0;
  for (let i = 0; i < source.id.length; i++) {
    hash = (Math.imul(hash, 31) + source.id.charCodeAt(i)) >>> 0;
  }
  return sourceColorPalette[hash % sourceColorPalette.length];
}

// sRGB transfer: https://www.w3.org/TR/css-color-4/#color-conversion-code
export function sourceSrgbToLinear(channel: number): number {
  const value = channel / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

export function sourceLinearToSrgb(channel: number): number {
  const value = Math.max(0, Math.min(1, channel));
  const encoded = 255 * (value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055);
  // Published matrix rounding can shift a byte round trip by <0.001, flipping half-byte background ties.
  const byte = Math.round(encoded);
  return Math.abs(encoded - byte) < 0.001 ? byte : encoded;
}

// Direct D65 linear-sRGB matrices: https://bottosson.github.io/posts/oklab/
export function sourceLinearToOklab(r: number, g: number, b: number): number[] {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

export function sourceOklabToLinear(L: number, a: number, b: number): number[] {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

export function prepareSourceMixColor(source: FieldSource, mode: SourceColorMixMode): number[] {
  const hex = sourceColorHex(source);
  const rgb = [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
  if (mode !== 'linear' && mode !== 'oklab') {
    return rgb;
  }
  const linear = rgb.map(sourceSrgbToLinear);
  return mode === 'oklab' ? sourceLinearToOklab(linear[0], linear[1], linear[2]) : linear;
}

// Opaque row-major RGBA. Means use abs(contribution) weights; screen multiplies channel transmittance.
// All modes fade over #101725 by min(sum(weights),1), except dominant uses the strongest weight.
export function mixSourceColors(
  sources: FieldSource[],
  n: number,
  t = 0,
  mode: SourceColorMixMode = 'weighted',
): Uint8ClampedArray {
  if (!isSourceColorMixMode(mode)) {
    throw new Error(`Unknown color mix mode '${mode}'`);
  }
  sources = sources.filter(isSourceEnabled);
  const colors = sources.map((source) => prepareSourceMixColor(source, mode));
  // Scalar sampling owns offset-before-strength scaling and validation; do not apply either again here.
  const first = sampleLivingField(sources.slice(0, 1), n, 'sum', t);
  const sums = new Float64Array(n * n * 4);
  if (mode === 'screen') {
    for (let offset = 0; offset < sums.length; offset += 4) {
      sums[offset] = 1;
      sums[offset + 1] = 1;
      sums[offset + 2] = 1;
    }
  }
  for (let i = 0; i < sources.length; i++) {
    const values = i === 0 ? first : sampleLivingField([sources[i]], n, 'sum', t);
    const color = colors[i];
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const offset = (y * n + x) * 4,
          weight = Math.abs(values[y][x]);
        if (mode === 'dominant') {
          // Strict comparison preserves the first source on equal magnitudes.
          if (weight > sums[offset + 3]) {
            for (let channel = 0; channel < 3; channel++) {
              sums[offset + channel] = color[channel];
            }
            sums[offset + 3] = weight;
          }
        } else {
          for (let channel = 0; channel < 3; channel++) {
            if (mode === 'screen') {
              sums[offset + channel] *= 1 - (Math.min(weight, 1) * color[channel]) / 255;
            } else {
              sums[offset + channel] += color[channel] * weight;
            }
          }
          sums[offset + 3] += weight;
        }
      }
    }
  }
  const pixels = new Uint8ClampedArray(n * n * 4),
    background = [16, 23, 37];
  for (let offset = 0; offset < pixels.length; offset += 4) {
    const weight = sums[offset + 3],
      brightness = Math.min(weight, 1);
    const linear =
      mode === 'oklab' && weight > 0
        ? sourceOklabToLinear(sums[offset] / weight, sums[offset + 1] / weight, sums[offset + 2] / weight)
        : null;
    for (let channel = 0; channel < 3; channel++) {
      let hue = 0;
      if (weight > 0) {
        switch (mode) {
          case 'weighted':
            hue = sums[offset + channel] / weight;
            break;
          case 'additive':
            hue = Math.min(255, sums[offset + channel]);
            break;
          case 'linear':
            hue = sourceLinearToSrgb(sums[offset + channel] / weight);
            break;
          case 'oklab':
            hue = sourceLinearToSrgb(linear![channel]);
            break;
          case 'screen':
            hue = 255 * (1 - sums[offset + channel]);
            break;
          case 'dominant':
            hue = sums[offset + channel];
            break;
        }
      }
      pixels[offset + channel] = Math.round((1 - brightness) * background[channel] + brightness * hue);
    }
    pixels[offset + 3] = 255;
  }
  return pixels;
}

export type SourcePhaseField = { angles: Float32Array; weights: Float32Array };

// Row-major radians in [-pi,pi]; weights are supported-source phasor coherence, not scalar amplitude.
// z = sum(strength * exp(i*phase)), S = sum(abs(strength)); angle = arg(z), weight = abs(z)/S.
// A source's DC offset does not contribute to its oscillatory phasor.
// Unsupported sources are excluded. Zero strength and roundoff-sized coherence (<=64 eps) leave angle/weight 0.
export function sourcePhaseField(sources: FieldSource[], n: number, t = 0): SourcePhaseField {
  if (!Number.isSafeInteger(n) || n < 2) {
    throw new Error('Grid size n must be an integer of at least 2');
  }
  if (!Number.isFinite(t) || t < 0) {
    throw new Error('Simulation time t must be finite and nonnegative');
  }
  sources = sources.filter(isSourceEnabled);
  for (const source of sources) {
    if (![source.x, source.y, source.radius, source.strength].every(Number.isFinite) || source.radius <= 0) {
      throw new Error(
        `Source '${source.id}' (${source.name}) requires finite coordinates, strength and a positive radius`,
      );
    }
    if (source.offset !== undefined && !Number.isFinite(source.offset)) {
      throw new Error(`Source '${source.id}' (${source.name}) requires a finite offset`);
    }
  }
  sources = sources.filter((source) =>
    sourceFormulas.some((preset) => preset.id === source.shape && preset.supportsPhase),
  );
  const angles = new Float32Array(n * n),
    weights = new Float32Array(n * n);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      let real = 0,
        imaginary = 0,
        total = 0,
        scale = 0;
      for (const source of sources) {
        if (source.strength === 0) {
          continue;
        }
        let phase: number | null;
        try {
          const local = leafLocalCoordinates(source, x / (n - 1), y / (n - 1));
          phase = sourcePhaseAt(source, local.x, local.y, t);
          if (phase !== null && !Number.isFinite(phase)) {
            throw new Error('Phase must be finite');
          }
        } catch (error) {
          throw new Error(
            `Source '${source.id}' (${source.name}) at phase sample [${x}, ${y}]: ${error instanceof Error ? error.message : String(error)}`,
            { cause: error },
          );
        }
        if (phase === null) {
          continue;
        }
        const strength = Math.abs(source.strength);
        // Normalize by the largest supported strength to avoid overflow without changing the phasor mean.
        if (strength > scale) {
          const ratio = scale / strength;
          real *= ratio;
          imaginary *= ratio;
          total *= ratio;
          scale = strength;
        }
        const weight = source.strength / scale;
        real += weight * Math.cos(phase);
        imaginary += weight * Math.sin(phase);
        total += strength / scale;
      }
      if (total === 0) {
        continue;
      }
      const coherence = Math.min(1, Math.hypot(real, imaginary) / total),
        offset = y * n + x;
      if (coherence <= 64 * Number.EPSILON) {
        continue;
      }
      angles[offset] = Math.atan2(imaginary, real);
      weights[offset] = coherence;
    }
  }
  return { angles, weights };
}

// Keep ancestor gains as factors: multiplying them first can overflow even when a subtree cancels to zero.
export function compositionDiagnosticGain(factors: readonly number[]): { log: number; sign: number } {
  let log = 0,
    sign = 1;
  for (const factor of factors) {
    if (!Number.isFinite(factor)) {
      throw new Error('Diagnostic gain factors must be finite');
    }
    if (factor === 0) {
      return { log: -Infinity, sign: 0 };
    }
    log += Math.log(Math.abs(factor));
    if (factor < 0) {
      sign = -sign;
    }
  }
  return { log, sign };
}

export function mixCompositionColors(
  root: GroupNode,
  n: number,
  t = 0,
  mode: SourceColorMixMode = 'weighted',
  preview?: string,
): Uint8ClampedArray {
  if (!isSourceColorMixMode(mode)) {
    throw new Error(`Unknown color mix mode '${mode}'`);
  }
  if (!Number.isSafeInteger(n) || n < 2) {
    throw new Error('Grid size n must be an integer of at least 2');
  }
  if (!Number.isFinite(t) || t < 0) {
    throw new Error('Simulation time t must be finite and nonnegative');
  }
  const leaves = compositionLeaves(root, preview).map(({ source, gain }) => ({
    source,
    gain: compositionDiagnosticGain(gain),
    color: prepareSourceMixColor(source, mode),
    kernel: prepareLeafKernel(source, n, t),
  }));
  const sums = new Float64Array(n * n * 4),
    scales = new Float64Array(n * n).fill(-Infinity);
  if (mode === 'screen') {
    for (let offset = 0; offset < sums.length; offset += 4) {
      sums[offset] = 1;
      sums[offset + 1] = 1;
      sums[offset + 2] = 1;
    }
  }
  for (const leaf of leaves) {
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        // Validate the leaf locally, even under zero diagnostic gain. The ancestor product has no scalar cap.
        const value = leaf.kernel.sample(x, y),
          point = y * n + x,
          offset = point * 4;
        if (value === 0 || leaf.gain.sign === 0) {
          continue;
        }
        const logWeight = Math.log(Math.abs(value)) + leaf.gain.log;
        if (mode === 'dominant') {
          if (logWeight > scales[point]) {
            scales[point] = logWeight;
            sums[offset + 3] = 1;
            for (let channel = 0; channel < 3; channel++) {
              sums[offset + channel] = leaf.color[channel];
            }
          }
          continue;
        }
        if (logWeight > scales[point]) {
          const ratio = Math.exp(scales[point] - logWeight);
          sums[offset + 3] *= ratio;
          if (mode !== 'screen') {
            for (let channel = 0; channel < 3; channel++) {
              sums[offset + channel] *= ratio;
            }
          }
          scales[point] = logWeight;
        }
        const weight = Math.exp(logWeight - scales[point]);
        sums[offset + 3] += weight;
        for (let channel = 0; channel < 3; channel++) {
          if (mode === 'screen') {
            sums[offset + channel] *= 1 - (Math.exp(Math.min(0, logWeight)) * leaf.color[channel]) / 255;
          } else {
            sums[offset + channel] += leaf.color[channel] * weight;
          }
        }
      }
    }
  }
  const pixels = new Uint8ClampedArray(n * n * 4),
    background = [16, 23, 37];
  for (let point = 0; point < n * n; point++) {
    const offset = point * 4,
      weight = sums[offset + 3];
    const brightness = weight === 0 ? 0 : Math.exp(Math.min(0, scales[point] + Math.log(weight)));
    const linear =
      mode === 'oklab' && weight > 0
        ? sourceOklabToLinear(sums[offset] / weight, sums[offset + 1] / weight, sums[offset + 2] / weight)
        : null;
    for (let channel = 0; channel < 3; channel++) {
      let hue = 0;
      if (weight > 0) {
        switch (mode) {
          case 'weighted':
            hue = sums[offset + channel] / weight;
            break;
          case 'additive':
            hue =
              sums[offset + channel] === 0
                ? 0
                : Math.exp(Math.min(Math.log(255), scales[point] + Math.log(sums[offset + channel])));
            break;
          case 'linear':
            hue = sourceLinearToSrgb(sums[offset + channel] / weight);
            break;
          case 'oklab':
            hue = sourceLinearToSrgb(linear![channel]);
            break;
          case 'screen':
            hue = 255 * (1 - sums[offset + channel]);
            break;
          case 'dominant':
            hue = sums[offset + channel];
            break;
        }
      }
      pixels[offset + channel] = Math.round((1 - brightness) * background[channel] + brightness * hue);
    }
    pixels[offset + 3] = 255;
  }
  return pixels;
}

export function compositionPhaseField(root: GroupNode, n: number, t = 0, preview?: string): SourcePhaseField {
  if (!Number.isSafeInteger(n) || n < 2) {
    throw new Error('Grid size n must be an integer of at least 2');
  }
  if (!Number.isFinite(t) || t < 0) {
    throw new Error('Simulation time t must be finite and nonnegative');
  }
  const leaves = compositionLeaves(root, preview)
    .filter(({ source }) => {
      const preset = sourceFormulas.find((preset) => preset.id === source.shape && preset.supportsPhase);
      return preset?.evaluate === source.evaluate;
    })
    .map(({ source, gain }) => ({
      source,
      gain: compositionDiagnosticGain(gain),
      kernel: prepareLeafKernel(source, n, t),
    }));
  const angles = new Float32Array(n * n),
    weights = new Float32Array(n * n);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      let scale = -Infinity,
        real = 0,
        imaginary = 0,
        total = 0;
      for (const leaf of leaves) {
        leaf.kernel.sample(x, y);
        if (leaf.source.strength === 0 || leaf.gain.sign === 0) {
          continue;
        }
        const local = leafLocalCoordinates(leaf.source, x / (n - 1), y / (n - 1));
        const phase = sourcePhaseAt(leaf.source, local.x, local.y, t);
        if (phase === null) {
          continue;
        }
        if (!Number.isFinite(phase)) {
          throw new Error(`Source '${leaf.source.id}': Phase must be finite`);
        }
        const logWeight = Math.log(Math.abs(leaf.source.strength)) + leaf.gain.log;
        if (logWeight > scale) {
          const ratio = Math.exp(scale - logWeight);
          real *= ratio;
          imaginary *= ratio;
          total *= ratio;
          scale = logWeight;
        }
        const weight = Math.exp(logWeight - scale),
          sign = Math.sign(leaf.source.strength) * leaf.gain.sign;
        real += sign * weight * Math.cos(phase);
        imaginary += sign * weight * Math.sin(phase);
        total += weight;
      }
      if (total === 0) {
        continue;
      }
      const coherence = Math.min(1, Math.hypot(real, imaginary) / total),
        point = y * n + x;
      if (coherence <= 64 * Number.EPSILON) {
        continue;
      }
      angles[point] = Math.atan2(imaginary, real);
      weights[point] = coherence;
    }
  }
  return { angles, weights };
}
