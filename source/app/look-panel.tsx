import type { ComponentChildren } from 'preact';

import { sourceColorMixModes } from '../colors';
import { sourceFormulas } from '../field';
import {
  bloomSettings,
  bloomTintDefault,
  causticSettings,
  colorQuantity,
  colorScaleKind,
  colorScaleOf,
  coloredLevelsApply,
  contourColorDefault,
  gridUpscales,
  layerKinds,
  layerNames,
  layerOf,
  layerReason,
  levelDefaults,
  levelSpacings,
  levelStyles,
  lookPresets,
  offsetRingLook,
  offsetRingSettings,
  on,
  paletteDefaultBounds,
  ribbonBirths,
  ribbonColorings,
  ribbonFollows,
  ribbonLook,
  ribbonSettings,
  ribbonStarts,
  scaleOf,
  type FieldDraw,
  type FieldLayer,
  type Layer,
  type LayerKind,
  type LookPatch,
  type RibbonBirth,
  type RibbonsLayer,
  type ViewQuantity,
} from '../looks';
import { atReferencePhase, pivotsAtZero, referencePhaseOf } from '../model/field-output';
import { accepts, typeOf, type QuantityStep, type QuantityType } from '../model/quantity';
import { fieldPalettes } from '../palettes';
import { Bounds, button, check, group, grouped, Numeric, option, select } from './control-fields';
import { panelModel, sameOutput, selectedViews, type FieldLookPanelProps } from './main-controls';

const stepNames: Readonly<Record<QuantityStep['op'], string>> = {
  magnitude: 'speed',
  divergence: 'divergence',
  curl: 'curl',
  density: 'density',
  phase: 'phase',
  'signed-amplitude': 'signed amplitude',
  gradient: 'gradient',
  direction: 'direction',
};
const gradient: ViewQuantity = { from: 'view', derive: [{ op: 'gradient' }] };
/** What the cyclic drawing colours on a subject of `type`: a slope's direction, a Flow's, a complex phase. */
const cyclicQuantity: Readonly<Record<QuantityType, ViewQuantity | undefined>> = {
  scalar: { from: 'view', derive: [{ op: 'gradient' }, { op: 'direction' }] },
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
const fieldDraws: readonly Readonly<{ id: FieldDraw; name: string }>[] = [
  { id: 'palette', name: 'Color heatmap' },
  { id: 'threshold-fill', name: 'Threshold fill' },
  { id: 'source-colors', name: 'Source colors' },
  { id: 'wave-phase', name: 'Wave phase' },
  { id: 'cyclic', name: 'Cyclic' },
];
const hints: Readonly<Record<LayerKind, string>> = {
  field: 'The field itself, coloured.',
  contours: 'The threshold line, evenly spaced level lines and offset rings.',
  arrows: 'Arrows pointing uphill on a field, along the flow on a Flow.',
  ribbons: 'Ribbons that drift along the field.',
  caustics: 'Light bent by the field as a water surface draws its bright net on a floor below.',
  analysis: 'The sample lattice, its point classes, critical points, phase singularities and sample values.',
};
const coloredLevelsReason =
  'Level lines are white on Color heatmap, where a palette color would match the field.';

/**
 * Look tab (docs/layered-view.md, Look panel): the Look preset, Show, then one row per layer in canonical order with
 * its switch, the quantity it draws, its controls and why it does not draw here; Effects and Frame follow.
 */
export function LookPanel(props: FieldLookPanelProps) {
  const { workspace: w, onIntent: emit, outputs, lookAvailability, appearanceAvailability } = props;
  const m = panelModel(props);
  const { look, subject, busy, changeLook, targets: views } = m;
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
    referencePhase = referencePhaseOf(subject),
    subjectLabel = outputs[shownChoice]?.label ?? 'Shown output';
  const chip = (layer: Layer | undefined) =>
    [subjectLabel, ...(layer?.quantity?.derive ?? []).map((step) => stepNames[step.op])].join(' · ');
  const presetReason = lookAvailability(m.shown.lookId) ?? props.outputNote;

  const field = layerOf(look, 'field'),
    contours = layerOf(look, 'contours'),
    arrows = layerOf(look, 'arrows'),
    ribbons = layerOf(look, 'ribbons'),
    caustics = layerOf(look, 'caustics'),
    analysis = layerOf(look, 'analysis');
  const scale = colorScaleOf(look),
    scaleQuantity = colorQuantity(look),
    changeScale = (patch: Omit<NonNullable<LookPatch['scale']>, 'quantity'>) =>
      changeLook({ scale: { quantity: scaleQuantity, ...patch } }),
    // A scale's controls sit in the first row that colours by it.
    scaleRow: LayerKind | undefined =
      field && on(field) && field.draw === 'palette'
        ? 'field'
        : contours && on(contours) && on(contours.levels) && contours.levels?.colored !== false
          ? 'contours'
          : undefined;
  // Outputs that pivot at zero are marked only by a diverging palette (fx-cykp9). Twilight's ends meet.
  const zeroUncoloured =
    pivotsAtZero(subject) &&
    fieldPalettes.find((palette) => palette.id === scale.palette)?.kind !== 'diverging';
  const scaleControls = (
    <div class='mc-family' role='group' aria-label='Color scale settings'>
      {select(
        'Scalar palette',
        scale.palette,
        (palette) => changeScale({ palette }),
        grouped(fieldPalettes.map((palette) => ({ ...palette, group: palette.kind }))),
        busy,
      )}
      {zeroUncoloured && (
        <p role='status'>
          Zero has no colour of its own on this palette.{' '}
          {button('Use Berlin', () => changeScale({ palette: 'berlin' }), busy)}
        </p>
      )}
      {select(
        'Color range',
        scale.colorRange,
        (colorRange) =>
          changeScale({
            colorRange: colorRange as 'field' | 'threshold' | 'fixed',
            ...(colorRange === 'fixed' && !scale.fixedBounds
              ? { fixedBounds: paletteDefaultBounds(scale.palette) }
              : {}),
          }),
        [
          option('field', 'Fit field'),
          option('threshold', 'Follow threshold'),
          option('fixed', 'Fixed bounds'),
        ],
        busy,
      )}
      {scale.colorRange === 'fixed' && scale.fixedBounds && (
        <Bounds
          label='Color bounds'
          value={scale.fixedBounds}
          disabled={busy}
          change={(fixedBounds) => changeScale({ fixedBounds })}
        />
      )}
      <div class='mc-buttons'>
        {button('Fit colors now', () => emit({ kind: 'fit-colors', views }), busy || !m.scalarShown)}
        {button(
          'Palette default',
          () => changeScale({ colorRange: 'fixed', fixedBounds: paletteDefaultBounds(scale.palette) }),
          busy,
        )}
      </div>
      <Numeric
        label='Color boost'
        value={scale.boost}
        min={0}
        max={1}
        disabled={busy}
        change={(boost) => changeScale({ boost })}
      />
    </div>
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
          })),
        fieldDraws.map(({ id, name }) => {
          const candidate: FieldLayer = {
            ...field,
            draw: id,
            quantity: id === 'cyclic' && subjectType ? cyclicQuantity[subjectType] : undefined,
          };
          return option(
            id,
            id === 'cyclic' && subjectType ? cyclicNames[subjectType] : name,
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
      {field.draw === 'source-colors' &&
        select(
          'Color mixing',
          field.mixMode ?? 'weighted',
          (mixMode) => changeLook({ layers: { field: { mixMode: mixMode as FieldLayer['mixMode'] } } }),
          sourceColorMixModes.map((mode) => option(mode, mode)),
          busy,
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
      {/* Relief lights a scalar the Field paints (palette or source colors); other subjects have no surface. */}
      {subjectType === 'scalar' && (
        <>
          {check(
            'Relief',
            on(field.relief),
            (relief) => changeLook({ layers: { field: { relief: { hidden: relief ? undefined : true } } } }),
            busy || !['palette', 'source-colors'].includes(field.draw),
            undefined,
            hintId('Relief'),
          )}
          <small class='mc-hint' id={hintId('Relief')}>
            Light the field as a raised surface.
          </small>
          {on(field.relief) && (
            <Numeric
              label='Relief strength'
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
      {scaleRow === 'field' && scaleControls}
    </>
  );

  const levels = contours?.levels,
    rings = offsetRingLook({ ...pass, offsetRings: on(contours?.rings) });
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
      {contourSwitch('Contour', 'threshold', 'The line where the field equals the threshold.')}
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
      {contourSwitch('Level contours', 'levels', 'Evenly spaced lines of equal field value.')}
      {on(levels) && (
        <div class='mc-family' role='group' aria-label='Level settings'>
          <Numeric
            label='Contour levels'
            value={levels?.count ?? 8}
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
              changeLook({ layers: { contours: { levels: { spacing: spacing as 'threshold' | 'log' } } } }),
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
            busy || !coloredLevelsApply(pass.shading),
            coloredLevelsApply(pass.shading) ? undefined : coloredLevelsReason,
          )}
          {!coloredLevelsApply(pass.shading) && <small role='status'>{coloredLevelsReason}</small>}
          <Numeric
            label='Bloom level ring strength'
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
      {contourSwitch('Offset rings', 'rings', 'Echo rings spaced outward from the contour.')}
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
      {scaleRow === 'contours' && scaleControls}
    </>
  );

  const arrowsControls = arrows && (
    <>
      <Numeric
        label='Arrow density'
        value={arrows.density ?? 3}
        min={1}
        max={5}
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

  const ribbonsControls = ribbons && (
    <RibbonControls
      layer={ribbons}
      settings={ribbonLook(pass, subject, props.sourceCount)}
      flow={subjectType === 'vector'}
      bloom={on(look.effects?.bloom)}
      noSources={ribbons.start === 'sources' && !props.sourceCount}
      busy={busy}
      change={(patch) => changeLook({ layers: { ribbons: patch } })}
    />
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

  const analysisControls = analysis && (
    <>
      {(
        [
          ['Grid', 'grid', 'The sample lattice the contour is traced on.'],
          ['Point classes', 'points', 'Each sample node marked inside or outside.'],
          ['Critical points', 'criticalPoints', 'Peaks, pits and saddles of the field.'],
          [
            'Phase singularities',
            'phaseSingularities',
            'Plus and minus marks where a complex field vanishes and its phase winds.',
          ],
          ['Sample values', 'values', 'The field value at readable nodes.'],
        ] as const
      ).map(([label, key, hint]) => (
        <div key={key}>
          {check(
            label,
            analysis[key] === true,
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
      ))}
    </>
  );

  const rowControls: Readonly<Record<LayerKind, ComponentChildren>> = {
    field: fieldControls,
    contours: contoursControls,
    arrows: arrowsControls,
    ribbons: ribbonsControls,
    caustics: causticsControls,
    analysis: analysisControls,
  };
  const turn = (kind: LayerKind, value: boolean) =>
    value
      ? byType((type) => ({
          layers: {
            [kind]: {
              hidden: undefined,
              // Arrows draw a vector: a field's gradient, a Flow itself.
              ...(kind === 'arrows' && !layerOf(look, 'arrows')
                ? { quantity: type === 'scalar' ? gradient : undefined }
                : {}),
            },
          },
        }))
      : changeLook({ layers: { [kind]: { hidden: true } } });

  const bloom = look.effects?.bloom,
    brightness = look.effects?.brightness,
    frame = look.frame;
  const frameSwitch = (
    label: string,
    key: 'markers' | 'orbitPaths' | 'readout' | 'legend',
    disabled = false,
  ) =>
    check(
      label,
      frame?.[key] === true,
      (value) => changeLook({ frame: { [key]: value ? true : undefined } }),
      busy || disabled,
    );

  return (
    <section class='main-controls mc-panel' aria-label='Look settings' key={`look:${m.draftContext}`}>
      <div class='mc-family'>
        {select(
          'Look',
          m.shown.lookId,
          (id) => emit({ kind: 'look', views, id }),
          [
            ...grouped(lookPresets, lookAvailability),
            !lookPresets.some((item) => item.id === m.shown.lookId) &&
              option(m.shown.lookId, 'Custom look', 'Current customized appearance'),
          ],
          busy,
        )}
        {check('Keep current look', w.keepCurrentLook, (value) => emit({ kind: 'keep-look', value }), busy)}
        {presetReason && (
          <small class='mc-explanation' role='status'>
            {presetReason}
          </small>
        )}
        {select(
          'Show',
          String(shownChoice),
          (index) => {
            const choice = outputs[Number(index)];
            if (choice) {
              emit({ kind: 'select-output', views, output: choice.output });
            }
          },
          [
            shownChoice < 0 &&
              option('-1', 'Current output', 'Current output is not in the supplied choices'),
            ...outputs.map((choice, index) => (
              <option
                value={String(index)}
                key={index}
                disabled={!!choice.unavailableReason}
                title={
                  choice.unavailableReason ??
                  sourceFormulas.find((formula) => formula.id === choice.formulaId)?.name
                }
              >
                {choice.label}
              </option>
            )),
          ],
          busy,
        )}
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
      </div>
      {layerKinds.map((kind) => {
        const layer = layerOf(look, kind),
          name = layerNames[kind],
          drawn = layer !== undefined && on(layer),
          reason = drawn ? layerReason(layer, subject) : undefined;
        return (
          <section class='mc-layer' key={kind} aria-label={`${name} layer`}>
            <div class='mc-layer-head'>
              {check(name, drawn, (value) => turn(kind, value), busy, undefined, hintId(name))}
              <span class='mc-chip' title={chip(layer)}>
                {chip(layer)}
              </span>
            </div>
            <small class='mc-hint' id={hintId(name)}>
              {hints[kind]}
            </small>
            {reason && (
              <small class='mc-reason' role='status'>
                {reason}
              </small>
            )}
            {drawn && <div class='mc-layer-body'>{rowControls[kind]}</div>}
          </section>
        );
      })}
      {group(
        'Effects',
        'effects',
        check(
          'Bloom',
          on(bloom),
          (value) => changeLook({ effects: { bloom: { hidden: value ? undefined : true } } }),
          busy,
        ),
        on(bloom) && (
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
        ),
        <Numeric
          label='Brightness'
          value={brightness?.value ?? bloomSettings.brightness.value}
          min={bloomSettings.brightness.min}
          max={bloomSettings.brightness.max}
          slider
          disabled={busy}
          change={(value) => changeLook({ effects: { brightness: { value } } })}
        />,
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
        frameSwitch('Sources', 'markers'),
        frameSwitch('Orbit paths', 'orbitPaths'),
        frameSwitch('Cursor readout', 'readout'),
        frameSwitch('Color scale', 'legend', !colorScaleKind(pass, subject)),
        check('Cell diagram', w.diagram, (value) => emit({ kind: 'diagram', value }), busy),
      )}
    </section>
  );
}

const hintId = (name: string) => `layer-hint-${name.toLowerCase().replace(/\W+/g, '-')}`;

/** The Ribbons row's controls; `settings` are the layer's with absent values filled in for the subject. */
function RibbonControls({
  layer,
  settings: ribbons,
  flow,
  bloom,
  noSources,
  busy,
  change,
}: Readonly<{
  layer: RibbonsLayer;
  settings: ReturnType<typeof ribbonLook>;
  flow: boolean;
  bloom: boolean;
  noSources: boolean;
  busy: boolean;
  change: (patch: NonNullable<NonNullable<LookPatch['layers']>['ribbons']>) => void;
}>) {
  return (
    <div class='mc-family' role='group' aria-label='Ribbon settings'>
      {select(
        'Ribbon follow',
        ribbons.follow,
        (follow) => change({ follow: follow as RibbonsLayer['follow'] }),
        // A Flow has no slope to fall down.
        ribbonFollows
          .filter((follow) => follow.id !== 'fall' || !flow)
          .map((follow) => option(follow.id, follow.name)),
        busy,
      )}
      {ribbons.follow === 'fall' && (
        <>
          <Numeric
            label='Ribbon fall strength'
            value={ribbons.strength}
            min={ribbonSettings.strength.min}
            max={ribbonSettings.strength.max}
            slider
            logarithmic
            disabled={busy}
            change={(strength) => change({ strength })}
          />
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
                value={((((ribbons.birth.direction * 180) / Math.PI) % 360) + 360) % 360}
                min={0}
                max={360}
                slider
                disabled={busy}
                change={(degrees) =>
                  change({ birth: { ...ribbons.birth, direction: (degrees * Math.PI) / 180 } as RibbonBirth })
                }
              />
              <Numeric
                label='Ribbon beam speed'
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
      {select(
        'Ribbon start',
        layer.start ?? 'random',
        (start) => change({ start: start as RibbonsLayer['start'] }),
        // Point and Line start where the Ribbon point and Ribbon line tools last put them.
        ribbonStarts.map((start) => option(start.id, start.name)),
        busy,
        noSources ? '(no sources: random)' : undefined,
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
      {select(
        'Ribbon color',
        ribbons.coloring,
        (coloring) => change({ coloring: coloring as RibbonsLayer['coloring'] }),
        ribbonColorings.map((coloring) => option(coloring.id, coloring.name)),
        busy,
      )}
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
        value={ribbons.glow}
        min={ribbonSettings.glow.min}
        max={ribbonSettings.glow.max}
        slider
        disabled={busy || !bloom}
        note={bloom ? undefined : '(shows with Bloom)'}
        change={(glow) => change({ glow })}
      />
    </div>
  );
}
