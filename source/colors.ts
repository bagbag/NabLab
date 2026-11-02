type SourceColorMixMode = 'weighted' | 'additive';

const sourceColorPalette: string[] = ['#ff8a65', '#64b5f6', '#81c784', '#ffd54f', '#ba68c8', '#4dd0e1'];

function sourceColorHex(source: Pick<FieldSource, 'id' | 'color'>): string {
  if (source.color !== undefined) {
    if (typeof source.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(source.color)) {
      throw new Error(`Source '${source.id}': Color must be a #rrggbb hex string`);
    }
    return source.color.toLowerCase();
  }
  // ID-based fallback stays stable when sources are reordered or previewed alone.
  let hash = 0;
  for (let i = 0; i < source.id.length; i++) hash = (Math.imul(hash, 31) + source.id.charCodeAt(i)) >>> 0;
  return sourceColorPalette[hash % sourceColorPalette.length];
}

// Row-major opaque RGBA, using byte-space RGB arithmetic. w_i = abs(contribution_i), S = sum(w_i).
// Weighted hue = sum(w_i * rgb_i) / S; additive hue = min(255, sum(w_i * rgb_i)) per channel.
// B = min(S, 1); output = round((1-B) * [16,23,37] + B * hue). S=0 yields #101725.
function mixSourceColors(sources: FieldSource[], n: number, t = 0, mode: SourceColorMixMode = 'weighted'): Uint8ClampedArray {
  if (mode !== 'weighted' && mode !== 'additive') throw new Error(`Unknown color mix mode '${mode}'`);
  const colors = sources.map(source => {
    const hex = sourceColorHex(source);
    return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
  });
  // Reuse scalar validation, including for an empty scene, without evaluating any source twice.
  const first = sampleLivingField(sources.slice(0, 1), n, 'sum', t);
  const sums = new Float64Array(n * n * 4);
  for (let i = 0; i < sources.length; i++) {
    const values = i === 0 ? first : sampleLivingField([sources[i]], n, 'sum', t);
    const color = colors[i];
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const offset = (y * n + x) * 4, weight = Math.abs(values[y][x]);
      for (let channel = 0; channel < 3; channel++) sums[offset + channel] += color[channel] * weight;
      sums[offset + 3] += weight;
    }
  }
  const pixels = new Uint8ClampedArray(n * n * 4), background = [16, 23, 37];
  for (let offset = 0; offset < pixels.length; offset += 4) {
    const weight = sums[offset + 3], brightness = Math.min(weight, 1);
    for (let channel = 0; channel < 3; channel++) {
      const hue = weight === 0 ? 0 : mode === 'weighted' ? sums[offset + channel] / weight : Math.min(255, sums[offset + channel]);
      pixels[offset + channel] = Math.round((1 - brightness) * background[channel] + brightness * hue);
    }
    pixels[offset + 3] = 255;
  }
  return pixels;
}

type SourcePhaseField = { angles: Float32Array; weights: Float32Array };

// Row-major radians in [-pi,pi]; weights are supported-source phasor coherence, not scalar amplitude.
// z = sum(strength * exp(i*phase)), S = sum(abs(strength)); angle = arg(z), weight = abs(z)/S.
// Unsupported sources are excluded. Zero strength and roundoff-sized coherence (<=64 eps) leave angle/weight 0.
function sourcePhaseField(sources: FieldSource[], n: number, t = 0): SourcePhaseField {
  if (!Number.isSafeInteger(n) || n < 2) throw new Error('Grid size n must be an integer of at least 2');
  if (!Number.isFinite(t) || t < 0) throw new Error('Simulation time t must be finite and nonnegative');
  for (const source of sources) {
    if (![source.x, source.y, source.radius, source.strength].every(Number.isFinite) || source.radius <= 0) {
      throw new Error(`Source '${source.id}' (${source.name}) requires finite coordinates, strength and a positive radius`);
    }
  }
  const angles = new Float32Array(n * n), weights = new Float32Array(n * n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    let real = 0, imaginary = 0, total = 0, scale = 0;
    for (const source of sources) {
      if (source.strength === 0) continue;
      let phase: number | null;
      try {
        phase = sourcePhaseAt(source, (x / (n - 1) - source.x) / source.radius, (y / (n - 1) - source.y) / source.radius, t);
        if (phase !== null && !Number.isFinite(phase)) throw new Error('Phase must be finite');
      } catch (error) {
        throw new Error(`Source '${source.id}' (${source.name}) at phase sample [${x}, ${y}]: ${error instanceof Error ? error.message : String(error)}`);
      }
      if (phase === null) continue;
      const strength = Math.abs(source.strength);
      // Normalize by the largest supported strength to avoid overflow without changing the phasor mean.
      if (strength > scale) {
        const ratio = scale / strength;
        real *= ratio;imaginary *= ratio;total *= ratio;scale = strength;
      }
      const weight = source.strength / scale;
      real += weight * Math.cos(phase);imaginary += weight * Math.sin(phase);total += strength / scale;
    }
    if (total === 0) continue;
    const coherence = Math.min(1, Math.hypot(real, imaginary) / total), offset = y * n + x;
    if (coherence <= 64 * Number.EPSILON) continue;
    angles[offset] = Math.atan2(imaginary, real);weights[offset] = coherence;
  }
  return { angles, weights };
}
