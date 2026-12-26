import type { ComponentChildren } from 'preact';

import { sourceColorMixModes } from '../colors';
import { sourceFormulas } from '../field';
import {
  arrowDensitySettings,
  bloomSettings,
  bloomTintDefault,
  causticSettings,
  coloredLevelsApply,
  contourColorDefault,
  firstMarks,
  fitLook,
  gridUpscales,
  isViewRelative,
  layerKinds,
  layerNames,
  layerOf,
  quantityKey,
  layerReason,
  legendScales,
  levelDefaults,
  levelSpacings,
  levelStyles,
  offsetRingLook,
  offsetRingSettings,
  objectDisplayModes,
  on,
  resolve,
  ribbonBirths,
  ribbonColorings,
  ribbonFollows,
  ribbonLook,
  ribbonMotionDefaults,
  ribbonSettings,
  trailSettings,
  ribbonStarts,
  reliefApplies,
  sameQuantity,
  slopeQuantity,
  scaleOf,
  type FieldDraw,
  type FieldLayer,
  type Layer,
  type LayerKind,
  type TrailsLayer,
  type LookPatch,
  type QuantityRef,
  type RibbonBirth,
  type RibbonsLayer,
  type ViewQuantity,
  warmBloom,
} from '../looks';
import { atReferencePhase, fieldRefKey, referencePhaseOf, type FieldRef } from '../model/field-output';
import { activeViews, viewLetter, type WorkspaceView } from '../model/field-workspace';
import {
  accepts,
  drawingNames,
  fieldDraws,
  kindOf,
  scalarReadings,
  typeOf,
  type QuantityType,
} from '../model/quantity';
import { ContextPopover } from './context-popover';
import { Bounds, button, check, group, Numeric, option, select } from './control-fields';
import { DrawerBlock, DrawerDisclosureContext, DrawerHelp, DrawerMore } from './drawer-block';
import { lookPresetNumbers } from './look-preset-numbers';
import {
  panelModel,
  quantityLabel,
  sameOutput,
  selectedViews,
  type FieldLookPanelProps,
  type OutputChoice,
} from './main-controls';
import { PaletteControls } from './palette-controls';
import { PreviewChoice } from './preview-choice';
import { ViewPresetPicker, type GlobalPreset } from './view-preset-picker';

/** What the cyclic drawing colours on a subject of `type`: a slope's direction, a Flow's, a complex phase. */
const cyclicQuantity: Readonly<Record<QuantityType, ViewQuantity | undefined>> = {
  scalar: slopeQuantity,
  vector: { from: 'view', derive: [{ op: 'direction' }] },
  complex: { from: 'view', derive: [{ op: 'phase' }] },
  angle: undefined,
};
const cyclicNames: Readonly<Record<QuantityType, string>> = {
  scalar: 'Field slope direction',
  vector: 'Flow direction',
  complex: 'Phase × density',
  angle: 'Angle cycle',
};
const hints: Readonly<Record<LayerKind, string>> = {
  field: 'The field itself, coloured.',
  contours: 'The threshold line, evenly spaced level lines and offset rings.',
  arrows: 'Arrows pointing uphill on a field, along the flow on a Flow.',
  ribbons: 'Ribbons that drift along the field.',
  trails: 'Recent paths of moving objects, fading with age.',
  caustics: 'Light bent by the field as a water surface draws its bright net on a floor below.',
  analysis: 'The sample lattice, its point classes, critical points, phase singularities and sample values.',
};
const coloredLevelsReason =
  'Level lines are white where the Color heatmap paints their quantity, whose palette color would match the field.';
/** Rows whose chip picks a quantity: each draws a value the view reads per pixel or on its lattice. */
const pickable: readonly LayerKind[] = ['field', 'contours', 'caustics', 'analysis'];

function defaultLayer(kind: LayerKind, subject: WorkspaceView['subject']): Layer {
  const layer: Layer =
    kind === 'field' ? { kind, draw: typeOf(subject) === 'angle' ? 'cyclic' : 'palette' } : { kind };
  return fitLook({ layers: [layer] }, subject).layers[0];
}

function drawingReason(props: FieldLookPanelProps, layer: Layer, subject: WorkspaceView['subject']) {
  if (layer.kind === 'trails') {
    return props.trailsAvailable === false ? 'Trails need moving scene objects.' : undefined;
  }
  const resolved = resolve(subject, layer.quantity),
    ref = resolved?.type ? resolved.ref : undefined;
  if (ref && props.outputAvailable && !props.outputAvailable(ref)) {
    return layerReason(layer, subject, props.outputAvailable) ?? 'This output is unavailable.';
  }
  return (
    layerReason(layer, subject, props.outputAvailable) ??
    (layer.kind === 'field' && (layer.draw === 'source-colors' || layer.draw === 'wave-phase')
      ? (props.appearanceAvailability(layer.draw, subject) ?? undefined)
      : undefined)
  );
}

function lookLayerTargets(props: FieldLookPanelProps, kind: LayerKind) {
  return activeViews(props.workspace).flatMap((view, index) => {
    if (!props.views.includes(view.id)) {
      return [];
    }
    const layer = layerOf(view.look, kind);
    const fallback = defaultLayer(kind, view.subject);
    const fallbackReason = drawingReason(props, fallback, view.subject);
    const unsupported = layer ? drawingReason(props, layer, view.subject) : fallbackReason;
    return [{ view, index, layer, fallback, fallbackReason, unsupported }];
  });
}

export function activeLookLayerCount(props: FieldLookPanelProps) {
  return layerKinds.filter((kind) =>
    lookLayerTargets(props, kind).some(({ layer, unsupported }) => on(layer) && !unsupported),
  ).length;
}

function setLayerVisible(props: FieldLookPanelProps, kind: LayerKind, visible: boolean) {
  const eligible = lookLayerTargets(props, kind).filter(
    ({ layer, unsupported }) => !unsupported && (visible || layer),
  );
  const cyclic: number[] = [];
  const ordinary = new Map<string, { views: number[]; change: object }>();
  for (const { view, layer } of eligible) {
    if (kind === 'field' && !layer && typeOf(view.subject) === 'angle') {
      cyclic.push(view.id);
      continue;
    }
    const marks = visible ? firstMarks(kind, layer, view.subject) : {};
    const key = Object.keys(marks).join();
    const same = ordinary.get(key) ?? {
      views: [],
      change: { hidden: visible ? undefined : true, ...marks },
    };
    same.views.push(view.id);
    ordinary.set(key, same);
  }
  for (const { views, change } of ordinary.values()) {
    props.onIntent({ kind: 'look-settings', views, changes: { layers: { [kind]: change } } });
  }
  if (cyclic.length) {
    props.onIntent({
      kind: 'look-settings',
      views: cyclic,
      changes: { layers: { field: { draw: 'cyclic' } } },
    });
  }
}

function SkippedLayerViews({ targets }: { targets: ReturnType<typeof lookLayerTargets> }) {
  const skipped = targets.filter(({ unsupported }) => unsupported);
  return skipped.length ? (
    <div class='mc-reason'>
      {skipped.map(({ index, unsupported }) => (
        <div key={index}>
          View {viewLetter(index)} · {unsupported}
        </div>
      ))}
    </div>
  ) : null;
}

export function LookLayerChips({
  onOpenLayer,
  ...props
}: FieldLookPanelProps & { onOpenLayer: (kind: LayerKind) => void }) {
  const busy = props.busy ?? false;
  return (
    <div class='main-controls explorer-layer-chips' role='group' aria-label='Look layers'>
      <span class='explorer-strip-title' aria-hidden='true'>
        Show
      </span>
      {layerKinds.flatMap((kind) => {
        const targets = lookLayerTargets(props, kind);
        const matches = targets.filter(({ unsupported }) => !unsupported);
        const first = matches[0];
        const name = layerNames[kind];
        if (!first) {
          return targets.length
            ? [
                <div key={kind} class='explorer-layer-chip'>
                  <button
                    class='explorer-layer-switch'
                    type='button'
                    aria-label={name}
                    title={targets[0].unsupported}
                    disabled
                  >
                    {name}
                  </button>
                </div>,
              ]
            : [];
        }
        const { layer, view } = first;
        const scoped = { ...props, views: matches.map(({ view: { id } }) => id) };
        const shown = on(layer);
        const quantity = layer?.quantity && quantityLabel(props.outputs, view.subject, layer.quantity);
        return (
          <div key={kind} class='explorer-layer-chip' data-layer-on={shown || undefined}>
            <button
              class='explorer-layer-switch'
              type='button'
              aria-label={name}
              aria-pressed={shown}
              title={`${shown ? 'Hide' : 'Show'} ${name}`}
              disabled={busy}
              onClick={() => setLayerVisible(scoped, kind, !shown)}
            >
              {name}
              {quantity && <small>{quantity}</small>}
            </button>
            <ContextPopover label={`${name} settings`} tool={props.workspace.tool} mountOnOpen anchor='▾'>
              <DrawerDisclosureContext.Provider value='basic'>
                <LookPanel {...scoped} layerCard={kind} />
              </DrawerDisclosureContext.Provider>
              <SkippedLayerViews targets={targets} />
              <button
                type='button'
                onClick={(event) => {
                  event.currentTarget.closest<HTMLElement>('[popover]')?.hidePopover();
                  onOpenLayer(kind);
                }}
              >
                Open in Look
              </button>
            </ContextPopover>
          </div>
        );
      })}
    </div>
  );
}

const sourceColorMixNames = {
  weighted: 'Weighted',
  additive: 'Additive',
  linear: 'Linear light',
  oklab: 'Oklab',
  screen: 'Screen',
  dominant: 'Dominant',
} satisfies Record<(typeof sourceColorMixModes)[number], string>;

/**
 * Look tab (docs/layered-view.md, Look panel): the Look preset, Show, then one row per layer in canonical order with
 * its switch, the quantity it draws, its controls and why it does not draw here; Effects and Frame follow.
 */
export function LookPanel(
  props: FieldLookPanelProps & {
    layerCard?: LayerKind;
    embeddedLayer?: boolean;
    canRestoreLook?: (view: number) => boolean;
    globalPresets?: readonly GlobalPreset[];
  },
) {
  const {
    workspace: w,
    onIntent: emit,
    outputs,
    lookAvailability,
    appearanceAvailability,
    layerCard,
    embeddedLayer,
  } = props;
  const m = panelModel(props);
  const presetNumber = lookPresetNumbers(props);
  const { look, subject, busy, changeLook, targets: views } = m;
  const hintId = (name: string) => `drawer-layer-hint-${name.toLowerCase().replace(/\W+/g, '-')}`;
  const pass = m.pass.look,
    subjectType = typeOf(subject);
  // One patch reaches every target, so a setting whose quantity depends on the subject goes once per subject type.
  const byType = (patchFor: (type: QuantityType | undefined) => LookPatch) => {
    const groups = new Map<QuantityType | undefined, number[]>();
    for (const view of selectedViews(w, views)) {
      const type = typeOf(view.subject);
      groups.set(type, [...(groups.get(type) ?? []), view.id]);
    }
    for (const [type, ids] of groups) {
      emit({ kind: 'look-settings', views: ids, changes: patchFor(type) });
    }
  };
  const choiceOutput = atReferencePhase(subject, 0),
    shownChoice = outputs.findIndex((choice) => sameOutput(choice.output, choiceOutput)),
    referencePhase = referencePhaseOf(subject);
  const showChoices = new Map(outputs.map((choice) => [fieldRefKey(choice.output), choice]));
  // Quantity labels and availability use the first matching choice at zero reference phase.
  const quantityChoices = new Map<string, OutputChoice>();
  const choiceKey = (ref: FieldRef) => `${kindOf(ref)}:${fieldRefKey(ref)}`;
  for (const choice of outputs) {
    const key = choiceKey(choice.output);
    if (!quantityChoices.has(key)) {
      quantityChoices.set(key, choice);
    }
  }
  const findChoice = (ref: FieldRef) => quantityChoices.get(choiceKey(atReferencePhase(ref, 0)));
  const shownKey = shownChoice < 0 ? '' : fieldRefKey(outputs[shownChoice].output);
  const layerReading = (view: WorkspaceView, layer?: Layer) => {
    const reading = resolve(view.subject, layer?.quantity);
    if (
      !reading ||
      (!reading.draw.length && reading.type !== undefined && sameOutput(reading.ref, view.subject)) ||
      (reading.type === undefined && !isViewRelative(layer?.quantity))
    ) {
      return undefined;
    }
    return quantityLabel(outputs, view.subject, layer?.quantity, findChoice);
  };
  const quantityPicker = (
    kind: LayerKind,
    layer: Exclude<Layer, TrailsLayer>,
    targets = selectedViews(w, views),
    disabled = busy,
  ) => {
    const relativeQuantities: (QuantityRef | undefined)[] = [undefined];
    for (const derive of scalarReadings(subjectType)) {
      if (derive.length) {
        relativeQuantities.push({ from: 'view', derive });
      }
    }
    const groups = [
      { label: 'Readings of the subject', quantities: relativeQuantities, portable: true },
      {
        label: 'Other outputs of this object',
        quantities: [] as (QuantityRef | undefined)[],
        portable: false,
      },
      { label: 'Outputs of other objects', quantities: [] as (QuantityRef | undefined)[], portable: false },
    ];
    const relativeOutputs = new Set(
      relativeQuantities.flatMap((quantity) => {
        const resolved = resolve(subject, quantity);
        return resolved?.type ? [fieldRefKey(resolved.ref)] : [];
      }),
    );
    for (const { output } of outputs) {
      if (relativeOutputs.has(fieldRefKey(output)) && !sameQuantity(output, layer.quantity)) {
        continue;
      }
      groups[output.object === subject.object ? 1 : 2].quantities.push(output);
    }
    if (
      !groups.some(({ quantities }) => quantities.some((quantity) => sameQuantity(quantity, layer.quantity)))
    ) {
      const quantity = layer.quantity;
      groups[
        isViewRelative(quantity) ? 0 : resolve(subject, quantity)?.ref.object === subject.object ? 1 : 2
      ].quantities.unshift(quantity);
    }
    const options = new Map(
      groups.flatMap(({ quantities }) =>
        quantities.map((quantity) => {
          const resolved = resolve(subject, quantity),
            ref = resolved?.type ? resolved.ref : undefined;
          const output = ref && findChoice(ref);
          const reason =
            output?.unavailableReason ??
            (!output && !isViewRelative(quantity)
              ? 'This output is unavailable.'
              : drawingReason(props, { ...layer, quantity }, subject));
          return [quantityKey(quantity), { quantity, output, reason }] as const;
        }),
      ),
    );
    const caption = layerReading(m.shown, layer);
    return (
      <span class='explorer-layer-quantity'>
        <span class='mc-chip' aria-hidden='true'>
          {caption ?? 'Quantity'} ▾
        </span>
        <select
          aria-label={`${layerNames[kind]} quantity`}
          title={caption ?? `Change ${layerNames[kind]} quantity`}
          value={quantityKey(layer.quantity)}
          disabled={disabled}
          onChange={(event) => {
            const choice = options.get(event.currentTarget.value);
            if (choice && !choice.reason) {
              const applicable = targets.filter((view) => {
                const current = layerOf(view.look, kind) ?? defaultLayer(kind, view.subject);
                return (
                  current.kind !== 'trails' &&
                  !drawingReason(props, { ...current, quantity: choice.quantity }, view.subject)
                );
              });
              if (applicable.length) {
                emit({
                  kind: 'look-settings',
                  views: applicable.map(({ id }) => id),
                  changes: { layers: { [kind]: { quantity: choice.quantity } } },
                });
              }
            }
          }}
        >
          {groups.map(
            ({ label, quantities, portable }) =>
              quantities.length > 0 && (
                <optgroup key={label} label={label}>
                  {quantities.map((quantity) => {
                    const key = quantityKey(quantity);
                    const choice = options.get(key);
                    const reason = choice?.reason;
                    const optionLabel = isViewRelative(quantity)
                      ? quantityLabel(outputs, subject, quantity, findChoice)
                      : (choice?.output?.label ?? 'Shown output');
                    return (
                      <option key={key} value={key} disabled={!!reason}>
                        {portable ? '◦ ' : ''}
                        {optionLabel}
                        {reason ? ` · ${reason}` : ''}
                      </option>
                    );
                  })}
                </optgroup>
              ),
          )}
        </select>
      </span>
    );
  };
  const presetReason = lookAvailability(m.shown.lookId) ?? props.outputNote;

  const field = layerOf(look, 'field'),
    contours = layerOf(look, 'contours'),
    arrows = layerOf(look, 'arrows'),
    ribbons = layerOf(look, 'ribbons'),
    trails = layerOf(look, 'trails'),
    caustics = layerOf(look, 'caustics'),
    analysis = layerOf(look, 'analysis');
  // A scale's controls sit in each row that colours by it: the Field's palette, then palette-coloured levels on
  // another quantity; levels on the Field's quantity say they share its scale.
  const fieldScaled = field !== undefined && on(field) && field.draw === 'palette';
  const levelsScaled =
    contours !== undefined && on(contours) && on(contours.levels) && pass.coloredLevels && pass.levels;
  const sharedScale =
    contours !== undefined &&
    on(contours) &&
    on(contours.levels) &&
    pass.levels &&
    !coloredLevelsApply(look, subject);

  // Real water reads the foam and wet ground only a water grid has.
  const onWater = outputs.some(
    ({ output }) =>
      output.object === subject.object && output.output === 'named' && output.name === 'wetness',
  );
  const fieldControls = field && (
    <>
      {select(
        'Shading',
        field.draw,
        (draw) =>
          byType((type) => ({
            layers: {
              field: {
                draw: draw as FieldDraw,
                quantity: draw === 'cyclic' && type ? cyclicQuantity[type] : undefined,
              },
            },
            ...(draw === 'fire' &&
              !on(look.effects?.bloom) && { effects: { bloom: { ...warmBloom, hidden: undefined } } }),
          })),
        fieldDraws
          .filter((id) => id !== 'sea' || field.draw === 'sea' || onWater)
          .map((id) => {
            const candidate: FieldLayer = {
              ...field,
              draw: id,
              quantity: id === 'cyclic' && subjectType ? cyclicQuantity[subjectType] : undefined,
            };
            return option(
              id,
              id === 'cyclic' && subjectType ? cyclicNames[subjectType] : drawingNames[id],
              layerReason(candidate, subject) ??
                (id === 'source-colors' || id === 'wave-phase' ? appearanceAvailability(id, subject) : null),
            );
          }),
        busy,
      )}
      {(field.draw === 'cyclic' || field.draw === 'wave-phase') &&
        select(
          'Cyclic shading',
          field.cyclicWeight === 'none' ? 'validity' : 'magnitude',
          (weight) =>
            changeLook({ layers: { field: { cyclicWeight: weight === 'validity' ? 'none' : undefined } } }),
          [option('validity', 'Color only'), option('magnitude', 'Color × magnitude')],
          busy,
        )}
      {field.draw === 'source-colors' && (
        <>
          {select(
            'Color mixing',
            field.mixMode ?? 'weighted',
            (mixMode) => changeLook({ layers: { field: { mixMode: mixMode as FieldLayer['mixMode'] } } }),
            sourceColorMixModes.map((mode) => (
              <option value={mode} key={mode} title={mode}>
                {sourceColorMixNames[mode]}
              </option>
            )),
            busy,
          )}
          <DrawerHelp topic='Color mixing'>
            <p>
              Choose how overlapping source colors blend. Dominant uses the strongest source’s color. Linear
              light blends light intensity, and Oklab blends in a perceptual color space.
            </p>
          </DrawerHelp>
        </>
      )}
      {subjectType === 'complex' && field.draw === 'cyclic' && (
        <>
          {check(
            'Fit density range',
            scaleOf(look, field.quantity)?.weightFit !== false,
            (weightFit) =>
              changeLook({ scale: { quantity: field.quantity, weightFit: weightFit ? undefined : false } }),
            busy,
            'Brightness follows the density’s range, as Fit field colors do; typed bounds turn it off',
          )}
          <Bounds
            label='Density bounds'
            value={(([min, max]) => ({ min, max }))(scaleOf(look, field.quantity)?.weightBounds ?? [0, 1])}
            nonnegative
            disabled={busy}
            change={(bounds) =>
              changeLook({
                scale: { quantity: field.quantity, weightBounds: [bounds.min, bounds.max], weightFit: false },
              })
            }
          />
        </>
      )}
      {/* Relief needs a surface; `reliefApplies` says whether this Field draws one. */}
      {accepts('relief', subjectType) && (
        <>
          {check(
            'Relief',
            on(field.relief),
            (relief) => changeLook({ layers: { field: { relief: { hidden: relief ? undefined : true } } } }),
            busy || !reliefApplies(field, subject),
            undefined,
            hintId('Relief'),
          )}
          <small class='mc-hint' id={hintId('Relief')}>
            {reliefApplies(field, subject)
              ? 'Light the field as a raised surface.'
              : 'Relief needs shading that draws a height at each point.'}
          </small>
          {!reliefApplies(field, subject) &&
            button(
              'Use Heatmap',
              () =>
                changeLook({
                  layers: { field: { draw: 'palette', quantity: undefined, relief: { hidden: undefined } } },
                }),
              busy,
            )}
          {on(field.relief) && (
            <Numeric
              label='Relief strength'
              {...presetNumber(
                (look) => layerOf(look, 'field')?.relief,
                (relief) => relief.strength,
                bloomSettings.relief.value,
                (strength) => ({ layers: { field: { relief: { strength } } } }),
              )}
              value={field.relief?.strength ?? bloomSettings.relief.value}
              min={bloomSettings.relief.min}
              max={bloomSettings.relief.max}
              slider
              disabled={busy || !pass.relief}
              change={(strength) => changeLook({ layers: { field: { relief: { strength } } } })}
            />
          )}
        </>
      )}
      {fieldScaled && (
        <PaletteControls panel={props} quantity={field.quantity} label='Color scale settings' />
      )}
      <DrawerMore name='field' count={1}>
        {check(
          'Fade unresolved',
          field.fadeUnresolved !== false,
          (fadeUnresolved) =>
            changeLook({ layers: { field: { fadeUnresolved: fadeUnresolved ? undefined : false } } }),
          busy,
          'Softens unresolved wave detail; this picture choice is saved with the Look.',
        )}
      </DrawerMore>
    </>
  );

  const levels = contours?.levels,
    rings = offsetRingLook({ ...pass, offsetRings: on(contours?.rings) });
  const contourOutput = contours && resolve(subject, contours.quantity)?.ref;
  const wetLineUnavailable =
    contours?.at === '@grid.wet.threshold' &&
    props.hasWetShoreline !== undefined &&
    (!contourOutput || !props.hasWetShoreline(contourOutput));
  const contourSwitch = (label: string, key: 'threshold' | 'levels' | 'rings', hint: string) => (
    <>
      {check(
        label,
        on(contours?.[key]),
        (value) => changeLook({ layers: { contours: { [key]: { hidden: value ? undefined : true } } } }),
        busy,
        undefined,
        hintId(label),
      )}
      <small class='mc-hint' id={hintId(label)}>
        {hint}
      </small>
    </>
  );
  const contoursControls = contours && (
    <>
      {contourSwitch(
        'Contour',
        'threshold',
        contours.at === '@grid.wet.threshold'
          ? 'The wet shoreline follows the Depth mask.'
          : typeof contours.at === 'number'
            ? `The line where the field equals ${contours.at}.`
            : 'The line where the field equals the threshold.',
      )}
      {on(contours.threshold) && wetLineUnavailable && (
        <small class='mc-reason' role='status'>
          The contour quantity has no wet shoreline.
        </small>
      )}
      {contourSwitch('Level contours', 'levels', 'Evenly spaced lines of equal field value.')}
      {contourSwitch('Offset rings', 'rings', 'Echo rings spaced outward from the contour.')}
      {(on(contours.threshold) || on(levels) || rings || (levelsScaled && !sharedScale)) && (
        <DrawerMore
          name='contours'
          count={
            Number(on(contours.threshold)) +
            (on(levels) ? 5 : 0) +
            (rings ? 4 : 0) +
            Number(levelsScaled && !sharedScale)
          }
        >
          {on(contours.threshold) && (
            <label class='mc-control'>
              Contour color
              <input
                type='color'
                value={contours.threshold?.color ?? contourColorDefault}
                disabled={busy}
                onInput={(event) =>
                  changeLook({
                    layers: {
                      contours: { threshold: { color: (event.currentTarget as HTMLInputElement).value } },
                    },
                  })
                }
              />
            </label>
          )}
          {on(levels) && (
            <div class='mc-family' role='group' aria-label='Level settings'>
              <Numeric
                label='Contour levels'
                {...presetNumber(
                  (look) => layerOf(look, 'contours')?.levels,
                  (levels) => levels.count,
                  levelDefaults.count,
                  (count) => ({ layers: { contours: { levels: { count } } } }),
                )}
                value={levels?.count ?? levelDefaults.count}
                min={2}
                max={16}
                integer
                disabled={busy}
                change={(count) => changeLook({ layers: { contours: { levels: { count } } } })}
              />
              {select(
                'Level spacing',
                levels?.spacing ?? levelDefaults.spacing,
                (spacing) =>
                  changeLook({
                    layers: { contours: { levels: { spacing: spacing as 'threshold' | 'log' } } },
                  }),
                levelSpacings.map((spacing) => option(spacing.id, spacing.name)),
                busy,
              )}
              {select(
                'Level line style',
                levels?.style ?? levelDefaults.style,
                (style) =>
                  changeLook({
                    layers: { contours: { levels: { style: style as 'contrast' | 'strength' | 'thicker' } } },
                  }),
                levelStyles.map((style) => option(style.id, style.name)),
                busy,
              )}
              {check(
                'Palette-colored levels',
                levels?.colored !== false,
                (colored) =>
                  changeLook({ layers: { contours: { levels: { colored: colored ? undefined : false } } } }),
                busy || !coloredLevelsApply(look, subject),
                coloredLevelsApply(look, subject) ? undefined : coloredLevelsReason,
              )}
              {!coloredLevelsApply(look, subject) && <small role='status'>{coloredLevelsReason}</small>}
              {sharedScale && <small role='status'>Shares the Field’s color scale.</small>}
              <Numeric
                label='Bloom level ring strength'
                {...presetNumber(
                  (look) => layerOf(look, 'contours')?.levels,
                  (levels) => levels.glow,
                  bloomSettings.rings.value,
                  (glow) => ({ layers: { contours: { levels: { glow } } } }),
                )}
                value={levels?.glow ?? bloomSettings.rings.value}
                min={bloomSettings.rings.min}
                max={bloomSettings.rings.max}
                slider
                disabled={busy || !on(look.effects?.bloom)}
                note={on(look.effects?.bloom) ? undefined : '(shows with Bloom)'}
                change={(glow) => changeLook({ layers: { contours: { levels: { glow } } } })}
              />
            </div>
          )}
          {rings && (
            <div class='mc-family' role='group' aria-label='Offset ring settings'>
              {(
                [
                  ['Ring spacing world units', 'spacing', false],
                  ['Ring count', 'count', true],
                  ['Ring width CSS pixels', 'width', false],
                ] as const
              ).map(([label, setting, integer]) => (
                <Numeric
                  key={setting}
                  label={label}
                  {...presetNumber(
                    (look) => layerOf(look, 'contours')?.rings,
                    (rings) => rings[setting],
                    offsetRingSettings[setting].value,
                    (value) => ({ layers: { contours: { rings: { [setting]: value } } } }),
                  )}
                  value={rings[setting]}
                  min={offsetRingSettings[setting].min}
                  max={offsetRingSettings[setting].max}
                  integer={integer}
                  slider
                  logarithmic={setting === 'spacing'}
                  disabled={busy}
                  change={(value) => changeLook({ layers: { contours: { rings: { [setting]: value } } } })}
                />
              ))}
              <Numeric
                label='Ring glow'
                {...presetNumber(
                  (look) => layerOf(look, 'contours')?.rings,
                  (rings) => rings.glow,
                  offsetRingSettings.glow.value,
                  (glow) => ({ layers: { contours: { rings: { glow } } } }),
                )}
                value={rings.glow}
                min={offsetRingSettings.glow.min}
                max={offsetRingSettings.glow.max}
                slider
                disabled={busy || !on(look.effects?.bloom)}
                note={on(look.effects?.bloom) ? undefined : '(shows with Bloom)'}
                change={(glow) => changeLook({ layers: { contours: { rings: { glow } } } })}
              />
            </div>
          )}
          {levelsScaled && !sharedScale && (
            <PaletteControls
              panel={props}
              quantity={contours.quantity}
              label={fieldScaled ? 'Level color scale settings' : 'Color scale settings'}
            />
          )}
        </DrawerMore>
      )}
    </>
  );

  const arrowsControls = arrows && (
    <>
      <Numeric
        label='Arrow density'
        {...presetNumber(
          (look) => layerOf(look, 'arrows'),
          (arrows) => arrows.density,
          arrowDensitySettings.value,
          (density) => ({ layers: { arrows: { density } } }),
        )}
        value={arrows.density ?? arrowDensitySettings.value}
        min={arrowDensitySettings.min}
        max={arrowDensitySettings.max}
        integer
        disabled={busy}
        change={(density) => changeLook({ layers: { arrows: { density } } })}
      />
      {subjectType === 'vector' && (
        <label class='mc-control'>
          Arrow color
          <input
            type='color'
            value={arrows.color ?? contourColorDefault}
            disabled={busy}
            onInput={(event) =>
              changeLook({ layers: { arrows: { color: (event.currentTarget as HTMLInputElement).value } } })
            }
          />
        </label>
      )}
    </>
  );

  const followed = resolve(subject, ribbons?.quantity)?.ref ?? subject;
  const ribbonsControls = ribbons && (
    <>
      {ribbons.start === 'line' && ribbons.line === '@gas.inlet' && (
        <small>
          {props.hasGasInlet?.(subject)
            ? 'Line follows the gas inlet.'
            : 'Ribbon line needs a Velocity view with an open gas inlet.'}
        </small>
      )}
      <RibbonControls
        layer={ribbons}
        presetNumber={presetNumber}
        settings={ribbonLook(pass, followed, props.sourceCount)}
        flow={kindOf(followed) === 'vector'}
        bloom={on(look.effects?.bloom)}
        noSources={ribbons.start === 'sources' && !props.sourceCount}
        busy={busy}
        change={(patch) => changeLook({ layers: { ribbons: patch } })}
      />
    </>
  );

  const trailsControls = trails && (
    <>
      {(
        [
          ['Trail length seconds', 'seconds'],
          ['Trail width CSS pixels', 'width'],
          ['Trail opacity', 'opacity'],
        ] as const
      ).map(([label, key]) => (
        <Numeric
          key={key}
          label={label}
          {...presetNumber(
            (look) => layerOf(look, 'trails'),
            (trails) => trails[key],
            trailSettings[key].value,
            (value) => ({ layers: { trails: { [key]: value } } }),
          )}
          value={trails[key] ?? trailSettings[key].value}
          min={trailSettings[key].min}
          max={trailSettings[key].max}
          slider
          disabled={busy}
          change={(value) => changeLook({ layers: { trails: { [key]: value } } })}
        />
      ))}
      <DrawerMore name='trails' count={trails.color ? 2 : 1}>
        {check(
          'Use object color',
          trails.color === undefined,
          (value) => changeLook({ layers: { trails: { color: value ? undefined : '#ffffff' } } }),
          busy,
        )}
        {trails.color && (
          <label class='mc-control'>
            Trail color
            <input
              type='color'
              value={trails.color}
              disabled={busy}
              onInput={(event) =>
                changeLook({ layers: { trails: { color: (event.currentTarget as HTMLInputElement).value } } })
              }
            />
          </label>
        )}
      </DrawerMore>
    </>
  );

  const causticsControls = caustics && (
    <div class='mc-family' role='group' aria-label='Caustics settings'>
      {(
        [
          ['Caustic depth', 'depth'],
          ['Caustic refractive index', 'index'],
          ['Caustic strength', 'strength'],
        ] as const
      ).map(([label, setting]) => (
        <Numeric
          key={setting}
          label={label}
          {...presetNumber(
            (look) => layerOf(look, 'caustics'),
            (caustics) => caustics[setting],
            causticSettings[setting].value,
            (value) => ({ layers: { caustics: { [setting]: value } } }),
          )}
          value={caustics[setting] ?? causticSettings[setting].value}
          min={causticSettings[setting].min}
          max={causticSettings[setting].max}
          slider
          disabled={busy}
          change={(value) => changeLook({ layers: { caustics: { [setting]: value } } })}
        />
      ))}
    </div>
  );

  const analysisSettings = [
    ['Grid', 'grid', 'The sample lattice the contour is traced on.'],
    ['Point classes', 'points', 'Each sample node marked inside or outside.'],
    ['Critical points', 'criticalPoints', 'Peaks, pits and saddles of the field.'],
    [
      'Phase singularities',
      'phaseSingularities',
      'Plus and minus marks where a complex field vanishes and its phase winds.',
    ],
    ['Sample values', 'values', 'The field value at readable nodes.'],
  ] as const;
  const analysisRows = (settings: readonly (typeof analysisSettings)[number][]) =>
    settings.map(([label, key, hint]) => (
      <div key={key}>
        {check(
          label,
          analysis?.[key] === true,
          (value) => changeLook({ layers: { analysis: { [key]: value ? true : undefined } } }),
          // Phase singularities mark a complex subject, the rest read a scalar's samples.
          busy || !accepts(key === 'phaseSingularities' ? 'phase-singularities' : 'analysis', subjectType),
          undefined,
          hintId(label),
        )}
        <small class='mc-hint' id={hintId(label)}>
          {hint}
        </small>
      </div>
    ));

  const analysisControls = analysis && (
    <>
      {analysisRows(analysisSettings.slice(0, 3))}
      <DrawerMore name='analysis' count={analysisSettings.length - 3}>
        {analysisRows(analysisSettings.slice(3))}
      </DrawerMore>
    </>
  );

  const rowControls: Readonly<Record<LayerKind, ComponentChildren>> = {
    field: fieldControls,
    contours: contoursControls,
    arrows: arrowsControls,
    ribbons: ribbonsControls,
    trails: trailsControls,
    caustics: causticsControls,
    analysis: analysisControls,
  };
  const bloom = look.effects?.bloom,
    brightness = look.effects?.brightness,
    frame = look.frame;
  const frameSwitch = (label: string, key: 'orbitPaths' | 'readout' | 'legend', disabled = false) =>
    check(
      label,
      frame?.[key] === true,
      (value) => changeLook({ frame: { [key]: value ? true : undefined } }),
      busy || disabled,
    );

  const layerBody = (kind: LayerKind) => {
    const layer = layerOf(look, kind);
    const drawn = on(layer);
    const reason = drawn && layer ? drawingReason(props, layer, subject) : undefined;
    return (
      <>
        <div class='explorer-layer-reading'>
          <small class='mc-hint' id={layerCard && !embeddedLayer ? undefined : hintId(layerNames[kind])}>
            {hints[kind]}
          </small>
          {layer &&
            layer.kind !== 'trails' &&
            pickable.includes(kind) &&
            (layer.kind !== 'field' ||
              ['palette', 'smoke', 'fire', 'water', 'threshold-fill'].includes(layer.draw)) &&
            quantityPicker(kind, layer, undefined, busy || !drawn)}
        </div>
        {reason && (
          <small class='mc-reason' role='status'>
            {reason}
          </small>
        )}
        {layer && (
          <fieldset class='mc-layer-body' disabled={!drawn}>
            {rowControls[kind]}
          </fieldset>
        )}
      </>
    );
  };
  if (layerCard) {
    return embeddedLayer ? (
      layerBody(layerCard)
    ) : (
      <section class='mc-family' key={`${layerCard}:${m.draftContext}`}>
        <h3>{layerNames[layerCard]}</h3>
        {layerBody(layerCard)}
      </section>
    );
  }
  const layerRows = layerKinds.map((kind) => ({
    kind,
    targets: lookLayerTargets(props, kind),
  }));
  const unavailableRows = layerRows.filter(
    ({ targets }) => targets.length > 0 && targets.every(({ unsupported }) => unsupported),
  );

  return (
    <section
      class='main-controls mc-panel mc-switches'
      aria-label='Look settings'
      key={`look:${m.draftContext}`}
    >
      <ViewPresetPicker
        targets={activeViews(w).flatMap((view, index) =>
          views.includes(view.id)
            ? [{ view, letter: viewLetter(index), presets: props.showPresetsFor?.(view) ?? [] }]
            : [],
        )}
        globals={props.globalPresets ?? []}
        disabled={busy || !!props.presetPending}
        canRestore={views.some((id) => props.canRestoreLook?.(id))}
        drawer
        onPreview={props.onLookPreview}
        onIntent={emit}
      >
        {check('Keep current look', w.keepCurrentLook, (value) => emit({ kind: 'keep-look', value }), busy)}
        {presetReason && (
          <small class='mc-explanation' role='status'>
            {presetReason}
          </small>
        )}
      </ViewPresetPicker>
      <DrawerBlock
        title='Subject'
        name='subject'
        summary={outputs[shownChoice]?.label}
        onCollapse={props.onLookPreview}
      >
        <PreviewChoice
          label='Show'
          value={shownKey}
          choices={[
            ...(shownChoice < 0
              ? [
                  {
                    value: '',
                    label: 'Current output',
                    disabled: true,
                    title: 'Current output is not in the supplied choices',
                  },
                ]
              : []),
            ...[...showChoices].map(([value, choice]) => ({
              value,
              label: choice.label,
              disabled: !!choice.unavailableReason,
              title:
                choice.unavailableReason ??
                sourceFormulas.find((formula) => formula.id === choice.formulaId)?.name,
            })),
          ]}
          disabled={busy}
          preview={(value) => {
            const choice = value && showChoices.get(value);
            props.onLookPreview?.(
              choice && !choice.unavailableReason ? { views, output: choice.output } : undefined,
            );
          }}
          change={(value) => {
            const choice = showChoices.get(value);
            if (choice && !choice.unavailableReason) {
              emit({ kind: 'select-output', views, output: choice.output });
            }
          }}
        />
        {referencePhase !== undefined && (
          <Numeric
            label='Reference phase (rad)'
            value={referencePhase}
            min={0}
            max={2 * Math.PI}
            slider
            disabled={busy}
            change={(referencePhase) => emit({ kind: 'reference-phase', views, referencePhase })}
          />
        )}
        {shownChoice >= 0 && outputs[shownChoice].unavailableReason && (
          <small role='status'>{outputs[shownChoice].unavailableReason}</small>
        )}
      </DrawerBlock>
      {layerRows.flatMap(({ kind, targets }) => {
        const applicable = targets.filter(({ unsupported }) => !unsupported);
        if (!applicable.length) {
          return [];
        }
        const { layer, view } = applicable[0];
        const name = layerNames[kind];
        const drawn = on(layer);
        const mixed = applicable.length !== targets.length;
        const layerProps = mixed ? { ...props, views: applicable.map(({ view: { id } }) => id) } : props;
        return (
          <DrawerBlock
            title={name}
            label={`${name} layer`}
            name={kind}
            key={kind}
            summary={drawn ? layerReading(view, layer) : 'Off'}
            switchControl={check(
              name,
              drawn,
              (value) => setLayerVisible(layerProps, kind, value),
              busy,
              undefined,
              hintId(name),
            )}
          >
            {mixed && <SkippedLayerViews targets={targets} />}
            {mixed ? <LookPanel {...layerProps} layerCard={kind} embeddedLayer /> : layerBody(kind)}
          </DrawerBlock>
        );
      })}
      {unavailableRows.length > 0 && (
        <section class='mc-group' aria-label='Unavailable Look layers'>
          <details class='explorer-more-settings'>
            <summary>Not for this simulation ({unavailableRows.length})</summary>
            <div class='explorer-block-content'>
              {unavailableRows.map(({ kind, targets }) => {
                const { layer, fallback, unsupported } = targets[0];
                const current = layer ?? fallback;
                const recoveries = targets.flatMap(({ view, layer }) => {
                  if (!layer || layer.kind === 'trails') {
                    return [];
                  }
                  const fitted = fitLook({ layers: [{ ...layer, quantity: undefined }] }, view.subject)
                    .layers[0];
                  return fitted.kind !== 'trails' && !drawingReason(props, fitted, view.subject)
                    ? [{ id: view.id, quantity: fitted.quantity }]
                    : [];
                });
                const changeShading = targets.flatMap(({ view, fallback, fallbackReason }) =>
                  fallback.kind === 'field' && !fallbackReason && !recoveries.some(({ id }) => id === view.id)
                    ? [{ id: view.id, fallback }]
                    : [],
                );
                const rebind =
                  current.kind !== 'trails' &&
                  pickable.includes(kind) &&
                  outputs.some(
                    ({ output, unavailableReason }) =>
                      !unavailableReason && !drawingReason(props, { ...current, quantity: output }, subject),
                  );
                return (
                  <div key={kind} class='mc-family'>
                    <small>
                      {layerNames[kind]} · {unsupported}
                    </small>
                    {recoveries.length > 0 && (
                      <button
                        type='button'
                        disabled={busy}
                        onClick={() => {
                          for (const { id, quantity } of recoveries) {
                            emit({
                              kind: 'look-settings',
                              views: [id],
                              changes: { layers: { [kind]: { quantity } } },
                            });
                          }
                        }}
                      >
                        Use the view’s reading for {layerNames[kind]}
                      </button>
                    )}
                    {changeShading.length > 0 && (
                      <button
                        type='button'
                        disabled={busy}
                        onClick={() => {
                          for (const { id, fallback } of changeShading) {
                            emit({
                              kind: 'look-settings',
                              views: [id],
                              changes: {
                                layers: { field: { draw: fallback.draw, quantity: fallback.quantity } },
                              },
                            });
                          }
                        }}
                      >
                        Change Field shading to fit the view
                      </button>
                    )}
                    {rebind && quantityPicker(kind, current)}
                  </div>
                );
              })}
            </div>
          </details>
        </section>
      )}
      {group(
        'Effects',
        'effects',
        check(
          'Bloom',
          on(bloom),
          (value) => changeLook({ effects: { bloom: { hidden: value ? undefined : true } } }),
          busy,
        ),
        <Numeric
          label='Brightness'
          {...presetNumber(
            (look) => look.effects?.brightness ?? {},
            ({ value }) => value,
            bloomSettings.brightness.value,
            (value) => ({ effects: { brightness: { value } } }),
          )}
          value={brightness?.value ?? bloomSettings.brightness.value}
          min={bloomSettings.brightness.min}
          max={bloomSettings.brightness.max}
          slider
          disabled={busy}
          change={(value) => changeLook({ effects: { brightness: { value } } })}
        />,
        on(bloom) && (
          <DrawerMore name='effects' count={6}>
            <div class='mc-family' role='group' aria-label='Bloom settings'>
              {(
                [
                  ['Bloom line strength', 'line'],
                  ['Bloom field strength', 'field'],
                  ['Bloom threshold', 'threshold'],
                  ['Bloom spread CSS pixels', 'spread'],
                ] as const
              ).map(([label, setting]) => (
                <Numeric
                  key={setting}
                  label={label}
                  {...presetNumber(
                    (look) => look.effects?.bloom,
                    (bloom) => bloom[setting],
                    bloomSettings[setting].value,
                    (value) => ({ effects: { bloom: { [setting]: value } } }),
                  )}
                  value={bloom?.[setting] ?? bloomSettings[setting].value}
                  min={bloomSettings[setting].min}
                  max={bloomSettings[setting].max}
                  slider
                  disabled={busy}
                  change={(value) => changeLook({ effects: { bloom: { [setting]: value } } })}
                />
              ))}
              {select(
                'Brightness applies',
                brightness?.at ?? 'after',
                (at) => changeLook({ effects: { brightness: { at: at as 'before' | 'after' } } }),
                [option('after', 'After bloom'), option('before', 'Before bloom')],
                busy,
              )}
              <DrawerHelp topic='Brightness applies'>
                <p>
                  Before bloom changes which bright areas produce glow. After bloom scales the whole image
                  after glow is added.
                </p>
              </DrawerHelp>
              <label class='mc-control'>
                Bloom tint
                <input
                  type='color'
                  value={bloom?.tint ?? bloomTintDefault}
                  disabled={busy}
                  onInput={(event) =>
                    changeLook({
                      effects: { bloom: { tint: (event.currentTarget as HTMLInputElement).value } },
                    })
                  }
                />
              </label>
            </div>
          </DrawerMore>
        ),
      )}
      {group(
        'Frame',
        'frame',
        select(
          'Grid upscale',
          frame?.gridUpscale ?? gridUpscales[0].id,
          (gridUpscale) =>
            changeLook({
              frame: {
                gridUpscale: gridUpscale === gridUpscales[0].id ? undefined : (gridUpscale as 'catmull-rom'),
              },
            }),
          gridUpscales.map((choice) => option(choice.id, choice.name)),
          busy,
        ),
        select(
          'Objects',
          frame?.objects ?? 'off',
          (value) => {
            const objects = objectDisplayModes.find(({ id }) => id === value)?.id;
            changeLook({ frame: { objects: objects === 'off' ? undefined : objects } });
          },
          objectDisplayModes.map(({ id, name }) => option(id, name)),
          busy,
        ),
        frameSwitch('Color scale', 'legend', legendScales(look, subject).length === 0),
        <DrawerMore name='frame' count={2}>
          {frameSwitch('Orbit paths', 'orbitPaths')}
          {frameSwitch('Cursor readout', 'readout')}
        </DrawerMore>,
      )}
    </section>
  );
}

/** The Ribbons row's controls; `settings` are the layer's with absent values filled in for the subject. */
function RibbonControls({
  layer,
  presetNumber,
  settings: ribbons,
  flow,
  bloom,
  noSources,
  busy,
  change,
}: Readonly<{
  layer: RibbonsLayer;
  presetNumber: ReturnType<typeof lookPresetNumbers>;
  settings: ReturnType<typeof ribbonLook>;
  flow: boolean;
  bloom: boolean;
  noSources: boolean;
  busy: boolean;
  change: (patch: NonNullable<NonNullable<LookPatch['layers']>['ribbons']>) => void;
}>) {
  const ribbonLayer = (look: WorkspaceView['look']) => layerOf(look, 'ribbons');
  const beam = (look: WorkspaceView['look']) => {
    const birth = ribbonLayer(look)?.birth;
    return birth?.kind === 'beam' ? birth : undefined;
  };
  const degreesOf = (radians: number) => ((((radians * 180) / Math.PI) % 360) + 360) % 360;
  return (
    <div class='mc-family' role='group' aria-label='Ribbon settings'>
      {select(
        'Ribbon follow',
        ribbons.follow,
        (follow) => change({ follow: follow as RibbonsLayer['follow'] }),
        // A Flow has no slope to fall down, and only a Flow carries smoke.
        ribbonFollows
          .filter(({ id }) => (flow ? id !== 'fall' : id !== 'smoke' && id !== 'capped'))
          .map((follow) => option(follow.id, follow.name)),
        busy,
      )}
      <DrawerHelp topic='Even and True speed'>
        <p>
          Even speed caps the visible pace. True speed follows the field’s magnitude, so ribbons move faster
          where the field is stronger.
        </p>
      </DrawerHelp>
      {select(
        'Ribbon start',
        layer.start ?? 'random',
        (start) => change({ start: start as RibbonsLayer['start'] }),
        // Point and Line start where the Ribbon point and Ribbon line tools last put them.
        ribbonStarts.map((start) => option(start.id, start.name)),
        busy,
        noSources ? '(no sources: random)' : undefined,
      )}
      {select(
        'Ribbon color',
        ribbons.coloring,
        (coloring) => change({ coloring: coloring as RibbonsLayer['coloring'] }),
        ribbonColorings.map((coloring) => option(coloring.id, coloring.name)),
        busy,
      )}
      <DrawerMore
        name='ribbons'
        count={
          8 +
          (ribbons.follow === 'capped' ? 1 : 0) +
          (ribbons.coloring === 'single' ? 1 : 0) +
          (ribbons.follow === 'fall'
            ? 2 + (ribbons.birth.kind === 'beam' ? 2 : ribbons.birth.kind === 'orbit' ? 1 : 0)
            : 0) +
          (layer.start === 'sources' && ribbons.follow === 'fall' ? (layer.sourceRing ? 3 : 1) : 0)
        }
      >
        {(ribbons.follow === 'fall' || ribbons.follow === 'capped') && (
          <Numeric
            label={ribbons.follow === 'fall' ? 'Ribbon fall strength' : 'Ribbon strength'}
            {...presetNumber(
              ribbonLayer,
              (ribbons) => ribbons.strength,
              ribbonSettings.strength.value,
              (strength) => ({ layers: { ribbons: { strength } } }),
            )}
            value={ribbons.strength}
            min={ribbonSettings.strength.min}
            max={ribbonSettings.strength.max}
            slider
            logarithmic
            disabled={busy}
            change={(strength) => change({ strength })}
          />
        )}
        {ribbons.follow === 'fall' && (
          <>
            {select(
              'Ribbon birth',
              ribbons.birth.kind,
              (kind) =>
                change({
                  birth:
                    kind === 'beam'
                      ? { kind, direction: 0, speed: ribbonSettings.birthSpeed.value }
                      : kind === 'orbit'
                        ? { kind, sense: 1 }
                        : { kind: 'none' },
                }),
              ribbonBirths.map((birth) => option(birth.id, birth.name)),
              busy,
            )}
            {ribbons.birth.kind === 'beam' && (
              <>
                <Numeric
                  label='Ribbon beam angle degrees'
                  value={degreesOf(ribbons.birth.direction)}
                  {...presetNumber(
                    beam,
                    ({ direction }) => direction,
                    0,
                    (direction, current) => ({
                      layers: {
                        ribbons: { birth: { ...current, direction: direction ?? current.direction } },
                      },
                    }),
                  )}
                  min={0}
                  max={360}
                  slider
                  disabled={busy}
                  change={(degrees) =>
                    change({
                      birth: { ...ribbons.birth, direction: (degrees * Math.PI) / 180 } as RibbonBirth,
                    })
                  }
                />
                <Numeric
                  label='Ribbon beam speed'
                  {...presetNumber(
                    beam,
                    ({ speed }) => speed,
                    ribbonSettings.birthSpeed.value,
                    (speed, current) => ({
                      layers: {
                        ribbons: { birth: { ...current, speed: speed ?? ribbonSettings.birthSpeed.value } },
                      },
                    }),
                  )}
                  value={ribbons.birth.speed}
                  min={ribbonSettings.birthSpeed.min}
                  max={ribbonSettings.birthSpeed.max}
                  slider
                  logarithmic
                  disabled={busy}
                  change={(speed) => change({ birth: { ...ribbons.birth, speed } as RibbonBirth })}
                />
              </>
            )}
            {ribbons.birth.kind === 'orbit' &&
              select(
                'Ribbon orbit sense',
                String(ribbons.birth.sense),
                (sense) => change({ birth: { kind: 'orbit', sense: sense === '-1' ? -1 : 1 } }),
                [option('1', 'Counter-clockwise on screen'), option('-1', 'Clockwise on screen')],
                busy,
              )}
          </>
        )}
        {layer.start === 'sources' && ribbons.follow === 'fall' && (
          <>
            {check(
              'Ring births in source frame',
              layer.sourceRing !== undefined,
              (enabled) =>
                change({
                  sourceRing: enabled
                    ? {
                        inner: ribbonSettings.sourceRing.inner,
                        outer: ribbonSettings.sourceRing.outer,
                      }
                    : undefined,
                }),
              busy,
            )}
            {layer.sourceRing &&
              (
                [
                  ['Ribbon source ring inner radius', 'inner'],
                  ['Ribbon source ring outer radius', 'outer'],
                ] as const
              ).map(([label, radius]) => (
                <Numeric
                  key={radius}
                  label={label}
                  {...presetNumber(
                    (look) => ribbonLayer(look)?.sourceRing,
                    (ring) => ring[radius],
                    ribbonSettings.sourceRing[radius],
                    (value, ring) => ({
                      layers: { ribbons: { sourceRing: { ...ring, [radius]: value ?? ring[radius] } } },
                    }),
                  )}
                  value={layer.sourceRing![radius]}
                  min={ribbonSettings.sourceRing.min}
                  max={ribbonSettings.sourceRing.max}
                  slider
                  disabled={busy}
                  change={(value) => change({ sourceRing: { ...layer.sourceRing!, [radius]: value } })}
                />
              ))}
          </>
        )}
        {(
          [
            ['Ribbon speed', 'speed', false],
            ['Ribbon count', 'count', true],
            ['Ribbon tail points', 'tail', true],
            ['Ribbon width CSS pixels', 'width', false],
            ['Ribbon opacity', 'opacity', false],
            ['Ribbon lifetime seconds', 'lifetime', false],
            ['Ribbon swirl degrees', 'swirl', false],
          ] as const
        ).map(([label, setting, integer]) => {
          // Fall follows the slope itself in scene time, so swirl does not turn it and speed does not scale it.
          const fallen = ribbons.follow === 'fall' && (setting === 'swirl' || setting === 'speed');
          return (
            <Numeric
              key={setting}
              label={label}
              {...presetNumber(
                ribbonLayer,
                (ribbons) => ribbons[setting],
                setting === 'swirl'
                  ? (view) => ribbonMotionDefaults(view.subject).swirl
                  : ribbonSettings[setting].value,
                (value) => ({ layers: { ribbons: { [setting]: value } } }),
              )}
              value={ribbons[setting]}
              min={ribbonSettings[setting].min}
              max={ribbonSettings[setting].max}
              integer={integer}
              slider
              disabled={busy || fallen}
              note={fallen ? '(not with Fall)' : undefined}
              change={(value) => change({ [setting]: value })}
            />
          );
        })}
        {ribbons.coloring === 'single' && (
          <label class='mc-control'>
            Ribbon one color
            <input
              type='color'
              value={ribbons.color}
              disabled={busy}
              onInput={(event) => change({ color: (event.currentTarget as HTMLInputElement).value })}
            />
          </label>
        )}
        <Numeric
          label='Ribbon glow'
          {...presetNumber(
            ribbonLayer,
            (ribbons) => ribbons.glow,
            ribbonSettings.glow.value,
            (glow) => ({ layers: { ribbons: { glow } } }),
          )}
          value={ribbons.glow}
          min={ribbonSettings.glow.min}
          max={ribbonSettings.glow.max}
          slider
          disabled={busy || !bloom}
          note={bloom ? undefined : '(shows with Bloom)'}
          change={(glow) => change({ glow })}
        />
      </DrawerMore>
    </div>
  );
}
