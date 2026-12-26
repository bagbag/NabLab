export type StepRange = Readonly<{ min?: number; max?: number; integer?: boolean; logarithmic?: boolean }>;
export type NumberStep = Readonly<{ step: number; min?: number; max?: number }>;

const round = (x: number) => Number(x.toPrecision(12));

/** The largest of 1, 2, 5 times a power of ten that is at most `target`; NaN when `target` is not positive. */
export function floor125(target: number): number {
  let decade = 10 ** Math.floor(Math.log10(target)),
    mantissa = round(target / decade);
  if (mantissa >= 10) {
    decade *= 10;
    mantissa = round(mantissa / 10);
  }
  return round(decade * (mantissa >= 5 ? 5 : mantissa >= 2 ? 2 : 1));
}

const alignedBounds = (low: number, high: number, step: number) => ({
  min: Number.isFinite(low) ? round(Math.ceil(round(low / step)) * step) : undefined,
  max: Number.isFinite(high) ? round(Math.floor(round(high / step)) * step) : undefined,
});

/**
 * What a number box's spinner and ArrowUp/Down move by. A bounded linear range steps by a 1-2-5 step of about a
 * hundredth of it, integers likewise but at least 1 (from the authored minimum, which stays reachable). A strictly
 * positive wide-ratio, logarithmic or half-bounded range steps by about a tenth of the value, so a press moves it a few
 * percent at any scale; a range that is unbounded below or reaches 0 steps by a tenth of the value but at least 0.1, so
 * it can reach 0 and cross the sign. A value-following step moves the bounds inward to its grid, so arrows may stop a
 * step short of an authored endpoint (sliders and typing reach it); bounds that would cross, or a value too small for a
 * step, fall back to the authored bounds. Typed values are never rounded.
 */
export function numberStep({ min, max, integer, logarithmic }: StepRange, value: number): NumberStep {
  const low = min ?? -Infinity,
    high = max ?? Infinity,
    bounded = Number.isFinite(low) && Number.isFinite(high) && high > low,
    span = bounded ? floor125((high - low) / 100) : NaN;
  if (integer) {
    return { step: bounded && high - low >= 100 ? span : 1, min, max };
  }
  if (bounded && !logarithmic && !(low > 0 && high / low >= 100)) {
    return { step: span, min, max };
  }
  const size = Number.isFinite(value) ? Math.abs(value) : 0,
    step = floor125((low > 0 ? size || low : Math.max(size, 1)) / 10),
    aligned = alignedBounds(low, high, step);
  if ((aligned.min ?? -Infinity) <= (aligned.max ?? Infinity)) {
    return { step, ...aligned };
  }
  return { step: span > 0 ? span : 1, min, max };
}

/** `numberStep` for a box whose text is being typed: the text's number while it parses, else the accepted value. */
export function typedStep(range: StepRange, text: string, value: number): NumberStep {
  const typed = Number(text.replace(',', '.'));
  return numberStep(range, text.trim() !== '' && Number.isFinite(typed) ? typed : value);
}

export type GainRange = Readonly<{ min: number; max: number }>;

// Hold an editing window; otherwise fit from typical bounds, never domain limits.
export function gainRange(value: number, typical: GainRange, held?: GainRange): GainRange {
  const range = held ?? typical;
  if (value >= range.min && value <= range.max) {
    return range;
  }
  const low = Math.min(range.min, value),
    high = Math.max(range.max, value),
    padding = (high - low) * 0.1;
  return {
    min: value < range.min ? low - padding : range.min,
    max: value > range.max ? high + padding : range.max,
  };
}
