import { sourceLinearToSrgb, sourceSrgbToLinear } from '../colors';
import { bloomSettings, colorScaleKind, type LookSettings } from '../looks';
import type { FieldRef } from '../model/field-output';
import { fieldPalette, paletteIndexer } from '../palettes';
import { panelModel, type FieldLookPanelProps } from './main-controls';

type Range = Readonly<{ min: number; max: number }>;
export type ColorScaleModel = Readonly<{ gradient: string; labels: readonly string[] }>;

const stops = 24;
// Brightness multiplies in linear light and clamps, as the compose shader does; with Bloom off, before and after
// bloom give the same color. Bloom adds glow a bar cannot show.
const rgb = (rgba: Uint8ClampedArray, index: number, brightness: number) =>
  `rgb(${[0, 1, 2]
    .map((c) =>
      Math.round(sourceLinearToSrgb(Math.min(1, sourceSrgbToLinear(rgba[index * 4 + c]) * brightness))),
    )
    .join(' ')})`;
// Three significant digits of the range's width, so 100.2 to 100.4 keeps its tenths and a value
// that is zero up to float noise reads 0.
const number = (value: number, range: Range) => {
  const width = range.max - range.min;
  const decimals = Math.min(20, Math.max(0, 3 - Math.ceil(Math.log10(width))));
  const step = width / 1000;
  return String(Number((Math.round(value / step) * step).toFixed(decimals)));
};

/** The colors the picture uses with the values they stand for; undefined when the Look is off or has none. */
export function colorScale(
  look: Pick<
    LookSettings,
    'colorScale' | 'shading' | 'brightness' | 'palette' | 'colorBoost' | 'colorRange' | 'fixedColorBounds'
  >,
  output: FieldRef,
  effective: Range | undefined,
  observed: Range | undefined,
): ColorScaleModel | undefined {
  const brightness = look.brightness ?? bloomSettings.brightness.value;
  const kind = look.colorScale === true ? colorScaleKind(look.shading, output) : undefined;
  if (kind === 'cyclic') {
    const { rgba } = fieldPalette('twilight');
    const colors = Array.from({ length: stops + 1 }, (_, i) =>
      rgb(rgba, Math.round((i / stops) * 255), brightness),
    );
    return { gradient: colors.join(), labels: ['0', 'π', '2π'] };
  }
  // The picture takes Fit field from the observed range when it has width, else from the effective one.
  const range =
    look.colorRange === 'fixed'
      ? look.fixedColorBounds
      : look.colorRange === 'field' && observed && observed.min < observed.max
        ? observed
        : effective;
  if (kind !== 'range' || !range || !(range.min < range.max)) {
    return undefined;
  }
  const { rgba, kind: paletteKind } = fieldPalette(look.palette);
  // The view rejects a cyclic palette with a boost, so no picture exists to explain.
  if (paletteKind === 'cyclic' && look.colorBoost !== 0) {
    return undefined;
  }
  const index = paletteIndexer(range.min, range.max, look.palette, look.colorBoost);
  const colors = Array.from({ length: stops + 1 }, (_, i) =>
    rgb(rgba, index(range.min + (i / stops) * (range.max - range.min)), brightness),
  );
  return { gradient: colors.join(), labels: [number(range.min, range), number(range.max, range)] };
}

/** Layers > Color scale: a bar under the dock whose ends read as the numbers the colors mean. */
export function ColorScale(props: FieldLookPanelProps) {
  const m = panelModel(props);
  const s = m.statistics;
  const observed =
    s?.available && s.validCount > 0 && s.min !== undefined && s.max !== undefined
      ? { min: s.min, max: s.max }
      : undefined;
  const scale = colorScale(m.look, m.view.output, m.effectivePolicy?.bounds, observed);
  if (!scale) {
    return null;
  }
  return (
    <section class='main-controls mc-color-scale' aria-label='Color scale'>
      <div class='mc-scale-bar' style={{ background: `linear-gradient(to right, ${scale.gradient})` }} />
      <div class='mc-scale-labels'>
        {scale.labels.map((label) => (
          <span key={label}>{label}</span>
        ))}
      </div>
    </section>
  );
}
