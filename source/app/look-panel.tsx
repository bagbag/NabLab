import { sourceColorMixModes } from '../colors';
import {
  gridUpscales,
  levelDefaults,
  levelSpacings,
  levelStyles,
  paletteDefaultBounds,
  type FieldView,
  type LookSettings,
} from '../looks';
import { pivotsAtZero } from '../model/field-output';
import { fieldPalettes } from '../palettes';
import { Bounds, button, check, group, grouped, Numeric, option, select } from './control-fields';
import { panelModel, type FieldLookPanelProps } from './main-controls';

const shadingChoices: readonly Readonly<{ id: FieldView; name: string }>[] = [
  { id: 'shadingNone', name: 'No shading' },
  { id: 'solid', name: 'Threshold fill' },
  { id: 'heatmap', name: 'Color heatmap' },
  { id: 'mix', name: 'Source colors' },
  { id: 'phase', name: 'Wave phase' },
  { id: 'direction', name: 'Field slope direction' },
];

/** Look tab: how the field is drawn, grouped as in the prototype's Render / Palette / Contours. */
export function LookPanel(props: FieldLookPanelProps) {
  const { onIntent: emit, shadingAvailability } = props;
  const m = panelModel(props);
  const { look, view, busy, scalarDisabled, changeLook } = m;
  // Outputs that pivot at zero are marked only by a diverging palette (fx-cykp9). Twilight's ends meet.
  const zeroUncoloured =
    pivotsAtZero(view.output) &&
    fieldPalettes.find((palette) => palette.id === look.palette)?.kind !== 'diverging';
  const selectedShadingReason = shadingAvailability(look.shading, view.output);
  return (
    <section class='main-controls mc-panel' aria-label='Look settings' key={`look:${m.draftContext}`}>
      {view.kind !== 'scalar' && <p>Scalar appearance is retained for scalar views.</p>}
      {group(
        'Render',
        'render',
        select(
          'Shading',
          look.shading,
          (shading) => changeLook({ shading: shading as FieldView }),
          shadingChoices.map((choice) =>
            option(choice.id, choice.name, shadingAvailability(choice.id, view.output)),
          ),
          scalarDisabled,
        ),
        selectedShadingReason && <p role='status'>{selectedShadingReason}</p>,
        select(
          'Cyclic shading',
          look.cyclicIntensity ?? 'magnitude',
          (cyclicIntensity) =>
            changeLook({ cyclicIntensity: cyclicIntensity as LookSettings['cyclicIntensity'] }),
          [option('validity', 'Color only'), option('magnitude', 'Color × magnitude')],
          scalarDisabled,
        ),
        select(
          'Grid upscale',
          look.gridUpscale ?? gridUpscales[0].id,
          (gridUpscale) => changeLook({ gridUpscale: gridUpscale as LookSettings['gridUpscale'] }),
          gridUpscales.map((choice) => option(choice.id, choice.name)),
          scalarDisabled,
        ),
      )}
      {group(
        'Palette',
        'palette',
        select(
          'Scalar palette',
          look.palette,
          (palette) => changeLook({ palette }),
          grouped(fieldPalettes.map((palette) => ({ ...palette, group: palette.kind }))),
          scalarDisabled,
        ),
        zeroUncoloured && (
          <p role='status'>
            Zero has no colour of its own on this palette.{' '}
            {button('Use Berlin', () => changeLook({ palette: 'berlin' }), scalarDisabled)}
          </p>
        ),
        select(
          'Color mixing',
          look.mixMode,
          (mixMode) => changeLook({ mixMode: mixMode as LookSettings['mixMode'] }),
          sourceColorMixModes.map((mode) => option(mode, mode)),
          scalarDisabled,
        ),
        select(
          'Color range',
          look.colorRange,
          (colorRange) =>
            changeLook({
              colorRange: colorRange as LookSettings['colorRange'],
              ...(colorRange === 'fixed' && !look.fixedColorBounds
                ? { fixedColorBounds: paletteDefaultBounds(look.palette) }
                : {}),
            }),
          [
            option('field', 'Fit field'),
            option('threshold', 'Follow threshold'),
            option('fixed', 'Fixed bounds'),
          ],
          scalarDisabled,
        ),
        look.colorRange === 'fixed' && look.fixedColorBounds && (
          <Bounds
            label='Color bounds'
            value={look.fixedColorBounds}
            disabled={scalarDisabled}
            change={(fixedColorBounds) => changeLook({ fixedColorBounds })}
          />
        ),
        <div class='mc-buttons'>
          {button('Fit colors now', () => emit({ kind: 'fit-colors', views: m.targets }), scalarDisabled)}
          {button(
            'Palette default',
            () => changeLook({ colorRange: 'fixed', fixedColorBounds: paletteDefaultBounds(look.palette) }),
            scalarDisabled,
          )}
        </div>,
        <Numeric
          label='Color boost'
          value={look.colorBoost}
          min={0}
          max={1}
          disabled={scalarDisabled}
          change={(colorBoost) => changeLook({ colorBoost })}
        />,
      )}
      {group(
        'Contours',
        'contours',
        <Numeric
          label='Contour levels'
          value={look.levelCount}
          min={2}
          max={16}
          integer
          disabled={scalarDisabled}
          change={(levelCount) => changeLook({ levelCount })}
        />,
        select(
          'Level spacing',
          look.levelSpacing ?? levelDefaults.spacing,
          (levelSpacing) => changeLook({ levelSpacing: levelSpacing as LookSettings['levelSpacing'] }),
          levelSpacings.map((spacing) => option(spacing.id, spacing.name)),
          scalarDisabled,
        ),
        select(
          'Level line style',
          look.levelStyle ?? levelDefaults.style,
          (levelStyle) => changeLook({ levelStyle: levelStyle as LookSettings['levelStyle'] }),
          levelStyles.map((style) => option(style.id, style.name)),
          scalarDisabled,
        ),
      )}
      {view.kind === 'velocity' &&
        group(
          'Velocity',
          'velocity',
          <div class='mc-family' aria-label='Velocity appearance'>
            {check(
              'Velocity arrows',
              view.appearance.arrows,
              (arrows) =>
                emit({
                  kind: 'view-appearance',
                  views: m.targets,
                  changes: { arrows },
                }),
              busy,
            )}
            <Numeric
              label='Velocity arrow density'
              value={view.appearance.arrowDensity}
              min={Number.MIN_VALUE}
              disabled={busy}
              change={(arrowDensity) =>
                emit({
                  kind: 'view-appearance',
                  views: m.targets,
                  changes: { arrowDensity },
                })
              }
            />
            <label class='mc-control'>
              Arrow color
              <input
                type='color'
                value={view.appearance.arrowColor}
                disabled={busy}
                onInput={(event) =>
                  emit({
                    kind: 'view-appearance',
                    views: m.targets,
                    changes: { arrowColor: (event.currentTarget as HTMLInputElement).value },
                  })
                }
              />
            </label>
          </div>,
        )}
      {view.kind === 'phase-density' && (
        <>
          {check(
            'Fit density range',
            view.densityFit === true,
            (densityFit) => emit({ kind: 'view-appearance', views: m.targets, changes: { densityFit } }),
            busy,
            'Brightness follows the density’s range, as Fit field colors do; typed bounds turn it off',
          )}
          <Bounds
            label='Density bounds'
            value={{ min: view.densityBounds[0], max: view.densityBounds[1] }}
            nonnegative
            disabled={busy}
            change={(bounds) =>
              emit({
                kind: 'view-appearance',
                views: m.targets,
                changes: { densityBounds: [bounds.min, bounds.max], densityFit: false },
              })
            }
          />
        </>
      )}
    </section>
  );
}
