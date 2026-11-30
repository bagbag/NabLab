import { useRef } from 'preact/hooks';

import { sourceLinearToSrgb, sourceSrgbToLinear } from '../colors';
import {
  bloomSettings,
  legendScales,
  passLook,
  quantityKey,
  resolve,
  type LegendScale,
  type Look,
  type OutputAvailable,
} from '../looks';
import type { FieldDistanceAccuracy, FieldDocument } from '../model/field-document';
import { fieldRefKey, readsPhase, type FieldRef } from '../model/field-output';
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
export type ColorScaleBar = ColorScaleModel &
  Readonly<{ label: string; scale: LegendScale; distanceAccuracy?: FieldDistanceAccuracy }>;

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
  available?: OutputAvailable,
  distanceAccuracyOf?: (ref: FieldRef) => FieldDistanceAccuracy | undefined,
): readonly ColorScaleBar[] {
  const look = passLook(view, output, available).look;
  if (look.colorScale !== true) {
    return [];
  }
  const brightness = look.brightness ?? bloomSettings.brightness.value;
  return legendScales(view, output, available).flatMap((scale) => {
    const resolved = resolve(output, scale.quantity);
    if (resolved && readsPhase(resolved.ref) && phaseUnavailableNoteOf?.(resolved.ref)) {
      return [];
    }
    const { effective, fitted } =
      resolved && scale.kind !== 'cyclic' && scale.scale.colorRange !== 'fixed' ? ranges(resolved.ref) : {};
    const bar = colorScaleBar(scale, brightness, effective, fitted);
    const distanceAccuracy = resolved && distanceAccuracyOf?.(resolved.ref);
    return bar
      ? [{ ...bar, label: label(scale.quantity), scale, ...(distanceAccuracy && { distanceAccuracy }) }]
      : [];
  });
}

function LegendRangeHandles({
  label,
  range,
  scene,
  change,
  restore,
}: {
  label: string;
  range: Range;
  scene?: FieldDocument;
  change: (bounds: Range) => void;
  restore: () => void;
}) {
  const drag = useRef<{
    pointer: number;
    scene?: FieldDocument;
    startX: number;
    lastX: number;
    unitsPerPixel: number;
    endpoint: keyof Range;
    range: Range;
  } | null>(null);

  return (
    <>
      {(['min', 'max'] as const).map((endpoint) => (
        <button
          key={endpoint}
          type='button'
          class={`mc-scale-handle mc-scale-handle-${endpoint}`}
          aria-label={`${label} color range ${endpoint === 'min' ? 'minimum' : 'maximum'}`}
          title='Drag to set the range · Double-click to restore Fit'
          tabIndex={-1}
          onPointerDown={(event) => {
            if (event.button !== 0 || !event.isPrimary) {
              return;
            }
            const width = event.currentTarget.parentElement?.getBoundingClientRect().width ?? 0;
            const span = range.max - range.min;
            if (!(width > 0) || !Number.isFinite(span) || !(span > 0)) {
              return;
            }
            event.currentTarget.setPointerCapture(event.pointerId);
            drag.current = {
              pointer: event.pointerId,
              scene,
              startX: event.clientX,
              lastX: event.clientX,
              unitsPerPixel: span / width,
              endpoint,
              range,
            };
          }}
          onPointerMove={(event) => {
            const gesture = drag.current;
            if (
              !gesture ||
              gesture.pointer !== event.pointerId ||
              gesture.scene !== scene ||
              gesture.endpoint !== endpoint ||
              event.clientX === gesture.lastX
            ) {
              return;
            }
            const value = gesture.range[endpoint] + (event.clientX - gesture.startX) * gesture.unitsPerPixel;
            const next = { ...gesture.range, [endpoint]: value };
            if (Number.isFinite(value) && Number.isFinite(next.max - next.min) && next.min < next.max) {
              gesture.lastX = event.clientX;
              change(next);
            }
          }}
          onLostPointerCapture={() => (drag.current = null)}
          onDblClick={restore}
        />
      ))}
    </>
  );
}

/**
 * Look > Frame > Legend: a bar per drawn scale under the dock whose ends read as the numbers the colors mean,
 * titled with the slice the picture is when it shows orbitals, and each named by its quantity when they stack.
 */
export function ColorScale(
  props: FieldLookPanelProps &
    Readonly<{
      caption?: string;
      viewLetter?: string;
      scene?: FieldDocument;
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
    props.outputAvailable,
    props.outputDistanceAccuracy,
  );
  const scope = { ...props, views: [m.shown.id] };
  const phaseNote = legendScales(m.look, m.subject, props.outputAvailable).flatMap((scale) => {
    const ref = resolve(m.subject, scale.quantity)?.ref,
      reason = ref && readsPhase(ref) ? props.phaseUnavailableNoteOf?.(ref) : null;
    return reason ? [reason] : [];
  })[0];
  if (!bars.length && !phaseNote) {
    return null;
  }
  return (
    <section
      class='main-controls mc-color-scale'
      aria-label={props.viewLetter ? `View ${props.viewLetter} color scale` : 'Color scale'}
    >
      {props.caption && <div class='mc-scale-title'>{props.caption}</div>}
      {phaseNote && <p role='status'>{phaseNote}</p>}
      {bars.map((bar) => {
        const distanceLabel =
          bar.distanceAccuracy === 'exact'
            ? 'exact'
            : bar.distanceAccuracy === 'approximate'
              ? 'approximate'
              : undefined;
        const barLabel = distanceLabel ? `${bar.label} · ${distanceLabel}` : bar.label;
        const label = props.viewLetter ? `${props.viewLetter} · ${barLabel}` : barLabel;
        const named = bars.length > 1 || props.viewLetter !== undefined || distanceLabel !== undefined;
        return (
          <div class='mc-scale' key={bar.label} aria-label={named ? label : undefined}>
            {named && <div class='mc-scale-name'>{label}</div>}
            <div class='mc-scale-track'>
              <ContextPopover
                label={`Palette for ${label}`}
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
                    panel={scope}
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
              {bar.range && !props.busy && (
                <LegendRangeHandles
                  key={`${m.shown.id}:${fieldRefKey(m.subject)}:${bar.scale.layer}:${quantityKey(bar.scale.quantity)}`}
                  scene={props.scene}
                  label={label}
                  range={bar.range}
                  change={(fixedBounds) =>
                    props.onIntent({
                      kind: 'look-settings',
                      views: scope.views,
                      changes: { scale: { quantity: bar.scale.quantity, colorRange: 'fixed', fixedBounds } },
                    })
                  }
                  restore={() =>
                    props.onIntent({
                      kind: 'look-settings',
                      views: scope.views,
                      changes: { scale: { quantity: bar.scale.quantity, colorRange: 'field' } },
                    })
                  }
                />
              )}
            </div>
            <div class='mc-scale-labels'>
              {bar.labels.map((label) => (
                <span key={label}>{label}</span>
              ))}
            </div>
          </div>
        );
      })}
    </section>
  );
}
