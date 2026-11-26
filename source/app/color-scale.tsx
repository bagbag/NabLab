import { sourceLinearToSrgb, sourceSrgbToLinear } from '../colors';
import { bloomSettings, legendScales, passLook, resolve, type LegendScale, type Look } from '../looks';
import { readsPhase, type FieldRef } from '../model/field-output';
import { policyOf } from '../model/field-workspace';
import { fieldPalette, paletteIndexer } from '../palettes';
import { ContextPopover } from './context-popover';
import type { EffectiveScalarControls } from './main-controller';
import { panelModel, quantityLabel, type FieldLookPanelProps } from './main-controls';
import { PaletteControls } from './palette-controls';

type Range = Readonly<{ min: number; max: number }>;
export type ColorScaleModel = Readonly<{ gradient: string; labels: readonly string[]; range?: Range }>;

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

/** One bar: the colors a scale uses with the values they stand for, named by its quantity when bars stack. */
export type ColorScaleBar = ColorScaleModel & Readonly<{ label: string; scale: LegendScale }>;

/**
 * The bar of `scale`: a cycle, or a range from the quantity's `effective` bounds or `fitted` range as the picture
 * takes them; undefined where there is no range to show.
 */
export function colorScaleBar(
  scale: LegendScale,
  brightness: number,
  effective: Range | undefined,
  fitted: Range | undefined,
): ColorScaleModel | undefined {
  if (scale.kind === 'cyclic') {
    const { rgba } = fieldPalette('twilight');
    const colors = Array.from({ length: stops + 1 }, (_, i) =>
      rgb(rgba, Math.round((i / stops) * 255), brightness),
    );
    return { gradient: colors.join(), labels: ['0', 'π', '2π'] };
  }
  const look = scale.scale;
  // The picture takes Fit field from the remembered field range when it has width, else from the effective one.
  const range =
    look.colorRange === 'fixed'
      ? look.fixedBounds
      : look.colorRange === 'field' && fitted && fitted.min < fitted.max
        ? fitted
        : effective;
  if (!range || !(range.min < range.max)) {
    return undefined;
  }
  const { rgba, kind: paletteKind } = fieldPalette(look.palette);
  // The view rejects a cyclic palette with a boost, so no picture exists to explain.
  if (paletteKind === 'cyclic' && look.boost !== 0) {
    return undefined;
  }
  const index = paletteIndexer(range.min, range.max, look.palette, look.boost, look);
  const colors = Array.from({ length: stops + 1 }, (_, i) =>
    rgb(rgba, index(range.min + (i / stops) * (range.max - range.min)), brightness),
  );
  return { gradient: colors.join(), labels: [number(range.min, range), number(range.max, range)], range };
}

/**
 * The legend of `view` on `output`: one bar per drawn scale (`legendScales`), or none while Frame > Legend is off.
 * `ranges` gives a scale's quantity its effective bounds and remembered field range.
 */
export function colorScales(
  view: Look,
  output: FieldRef,
  ranges: (ref: FieldRef) => Readonly<{ effective?: Range; fitted?: Range }>,
  label: (quantity: LegendScale['quantity']) => string,
  phaseUnavailableNoteOf?: (ref: FieldRef) => string | null,
): readonly ColorScaleBar[] {
  const look = passLook(view, output).look;
  if (look.colorScale !== true) {
    return [];
  }
  const brightness = look.brightness ?? bloomSettings.brightness.value;
  return legendScales(view, output).flatMap((scale) => {
    const resolved = resolve(output, scale.quantity),
      { effective, fitted } = resolved ? ranges(resolved.ref) : {};
    if (resolved && readsPhase(resolved.ref) && phaseUnavailableNoteOf?.(resolved.ref)) {
      return [];
    }
    const bar = colorScaleBar(scale, brightness, effective, fitted);
    return bar ? [{ ...bar, label: label(scale.quantity), scale }] : [];
  });
}

/**
 * Look > Frame > Legend: a bar per drawn scale under the dock whose ends read as the numbers the colors mean,
 * titled with the slice the picture is when it shows orbitals, and each named by its quantity when they stack.
 */
export function ColorScale(
  props: FieldLookPanelProps &
    Readonly<{
      caption?: string;
      onOpenLook?: (scale: LegendScale) => void;
      /** The effective controls of a scalar quantity the view draws (its channel's last capture). */
      quantityControls?: (ref: FieldRef) => EffectiveScalarControls | undefined;
      /** Why a particular output cannot supply phase to a scale, or null when it can. */
      phaseUnavailableNoteOf?: (ref: FieldRef) => string | null;
    }>,
) {
  const m = panelModel(props);
  const bars = colorScales(
    m.look,
    m.subject,
    (ref) => {
      const controls = props.quantityControls?.(ref);
      return {
        effective: controls?.bounds ?? policyOf(m.shown, ref).bounds,
        ...(controls?.fieldRange ? { fitted: controls.fieldRange } : {}),
      };
    },
    (quantity) => quantityLabel(props.outputs, m.subject, quantity),
    props.phaseUnavailableNoteOf,
  );
  const phaseNote = legendScales(m.look, m.subject).flatMap((scale) => {
    const ref = resolve(m.subject, scale.quantity)?.ref,
      reason = ref && readsPhase(ref) ? props.phaseUnavailableNoteOf?.(ref) : null;
    return reason ? [reason] : [];
  })[0];
  if (!bars.length && !phaseNote) {
    return null;
  }
  return (
    <section class='main-controls mc-color-scale' aria-label='Color scale'>
      {props.caption && <div class='mc-scale-title'>{props.caption}</div>}
      {phaseNote && <p role='status'>{phaseNote}</p>}
      {bars.map((bar) => (
        <div class='mc-scale' key={bar.label} aria-label={bars.length > 1 ? bar.label : undefined}>
          {bars.length > 1 && <div class='mc-scale-name'>{bar.label}</div>}
          <ContextPopover
            label={`Palette for ${bar.label}`}
            tool={props.workspace.tool}
            anchor={
              <span
                class='mc-scale-bar'
                style={{ background: `linear-gradient(to right, ${bar.gradient})` }}
              />
            }
          >
            {bar.scale.kind === 'cyclic' ? (
              <p>The scale wraps around at the end of one cycle.</p>
            ) : (
              <PaletteControls
                panel={props}
                quantity={bar.scale.quantity}
                label='Color scale settings'
                shownRange={bar.range}
              />
            )}
            {props.onOpenLook && (
              <button
                type='button'
                onClick={(event) => {
                  event.currentTarget.closest<HTMLElement>('[popover]')?.hidePopover();
                  props.onOpenLook?.(bar.scale);
                }}
              >
                Open in Look
              </button>
            )}
          </ContextPopover>
          <div class='mc-scale-labels'>
            {bar.labels.map((label) => (
              <span key={label}>{label}</span>
            ))}
          </div>
        </div>
      ))}
    </section>
  );
}
