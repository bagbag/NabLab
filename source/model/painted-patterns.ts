import { validateScalarProducer, type ScalarProducer } from './scalar-document.ts';

export type PaintedProducer = Extract<ScalarProducer, { kind: 'painted' }>;
export type PaintedPattern = Readonly<{ id: string; label: string }>;

export const paintedPatterns = [
  { id: 'islands', label: 'Islands' },
  { id: 'saddle', label: 'Saddle' },
  { id: 'gradient', label: 'Gradient' },
  { id: 'empty', label: 'Empty' },
] as const satisfies readonly PaintedPattern[];

// Paint's grid size n holds n + 1 samples (fx-5zkl), so size 1024 needs 1025.
const maximumSamples = 1025;

function validateSampleCount(samples: number): void {
  if (!Number.isSafeInteger(samples) || samples < 2 || samples > maximumSamples) {
    throw Error(`Painted sample count must be 2–${maximumSamples}`);
  }
}

function clampUnit(value: number): number {
  return Math.max(0, Math.min(1, value));
}

export function createPaintedPattern(id: string, samples: number): PaintedProducer {
  validateSampleCount(samples);
  if (!paintedPatterns.some((pattern) => pattern.id === id)) {
    throw Error(`Unknown painted pattern '${id}'`);
  }
  // oxlint-disable-next-line unicorn/no-new-array -- samples is validated to 2-1025 and the loops below fill every slot.
  const values = new Array<number>(samples * samples);
  for (let row = 0; row < samples; row++) {
    for (let column = 0; column < samples; column++) {
      const gx = (column / (samples - 1)) * 14,
        gy = (row / (samples - 1)) * 14,
        index = row * samples + column;
      switch (id) {
        case 'empty':
          values[index] = 0;
          break;
        case 'gradient':
          values[index] = column / (samples - 1);
          break;
        case 'saddle':
          values[index] = clampUnit(0.5 + ((gx - 7.5) * (gy - 7.5) * 0.8) / 9);
          break;
        case 'islands':
          values[index] = clampUnit(
            Math.exp(-((gx - 5) ** 2 + (gy - 6) ** 2) / 18) +
              Math.exp(-((gx - 10) ** 2 + (gy - 8) ** 2) / 14) * 0.9,
          );
          break;
      }
    }
  }
  return { kind: 'painted', samples, values };
}

export function resamplePaintedProducer(producer: PaintedProducer, count: number): PaintedProducer {
  validateSampleCount(count);
  if (!producer || producer.kind !== 'painted') {
    throw Error('Expected a Painted producer');
  }
  validateScalarProducer(producer);
  if (count === producer.samples) {
    return producer;
  }

  const old = producer.samples,
    // oxlint-disable-next-line unicorn/no-new-array -- count is validated to 2-1024 and the loops below fill every slot.
    values = new Array<number>(count * count);
  for (let row = 0; row < count; row++) {
    for (let column = 0; column < count; column++) {
      const gx = (column / (count - 1)) * (old - 1),
        gy = (row / (count - 1)) * (old - 1),
        x = Math.min(old - 2, Math.floor(gx)),
        y = Math.min(old - 2, Math.floor(gy)),
        u = gx - x,
        v = gy - y,
        upperLeft = producer.values[y * old + x],
        upperRight = producer.values[y * old + x + 1],
        lowerLeft = producer.values[(y + 1) * old + x],
        lowerRight = producer.values[(y + 1) * old + x + 1];
      values[row * count + column] =
        (upperLeft * (1 - u) + upperRight * u) * (1 - v) + (lowerLeft * (1 - u) + lowerRight * u) * v;
    }
  }
  return { kind: 'painted', samples: count, values };
}
