import {
  bloomSettings,
  bloomTintDefault,
  contourColorDefault,
  coloredLevelsApply,
  colorScaleKind,
  particlesApply,
  reliefApplies,
  ribbonColorings,
  ribbonFollows,
  ribbonLook,
  ribbonSettings,
  type LookSettings,
} from '../looks';
import { check, Numeric, option, select } from './control-fields';
import { panelModel, type FieldLookPanelProps } from './main-controls';

const coloredLevelsReason =
  'Level lines are white on Color heatmap, where a palette color would match the field.';

/** Layers tab: what is drawn over or with the field, one switch row each. */
export function LayersPanel(props: FieldLookPanelProps) {
  const { workspace: w, onIntent: emit } = props;
  const m = panelModel(props);
  const { look, view, busy, scalarDisabled, changeLook } = m;
  const ribbons = ribbonLook(look, view.output),
    ribbonsDisabled = busy || !particlesApply(view.output);
  return (
    <section class='main-controls mc-panel' aria-label='Layers' key={`layers:${m.draftContext}`}>
      <div class='mc-layer-grid'>
        {check('Level contours', look.levels, (levels) => changeLook({ levels }), scalarDisabled)}
        {check(
          'Palette-colored levels',
          look.coloredLevels,
          (coloredLevels) => changeLook({ coloredLevels }),
          scalarDisabled || !coloredLevelsApply(look.shading),
          coloredLevelsApply(look.shading) ? undefined : coloredLevelsReason,
        )}
        {check(
          'Relief',
          look.relief === true,
          (relief) => changeLook({ relief }),
          busy || !reliefApplies(look.shading, view.output),
        )}
        {check('Bloom', look.bloom === true, (bloom) => changeLook({ bloom }), busy)}
        {check(
          'Particles',
          look.particles === true,
          (particles) => changeLook({ particles }),
          busy || !particlesApply(view.output),
        )}
        {check(
          'Color scale',
          look.colorScale === true,
          (colorScale) => changeLook({ colorScale }),
          busy || !colorScaleKind(look.shading, view.output),
        )}
        {check('Gradient arrows', look.gradient, (gradient) => changeLook({ gradient }), scalarDisabled)}
        {(
          [
            ['contour', 'Contour'],
            ['grid', 'Grid'],
            ['points', 'Point classes'],
            ['values', 'Sample values'],
            ['markers', 'Sources'],
            ['orbitPaths', 'Orbit paths'],
          ] as const
        ).map(([key, label]) => [
          check(
            label,
            look.overlays[key],
            (value) => changeLook({ overlays: { ...look.overlays, [key]: value } }),
            busy,
          ),
          key === 'contour' && look.overlays.contour && (
            <label class='mc-control'>
              Contour color
              <input
                type='color'
                value={look.contourColor ?? contourColorDefault}
                disabled={busy}
                onInput={(event) =>
                  changeLook({ contourColor: (event.currentTarget as HTMLInputElement).value })
                }
              />
            </label>
          ),
        ])}
        {check('Cell diagram', w.diagram, (value) => emit({ kind: 'diagram', value }), busy)}
      </div>
      <Numeric
        label='Relief strength'
        value={look.reliefStrength ?? bloomSettings.relief.value}
        min={bloomSettings.relief.min}
        max={bloomSettings.relief.max}
        slider
        disabled={busy || look.relief !== true || !reliefApplies(look.shading, view.output)}
        change={(reliefStrength) => changeLook({ reliefStrength })}
      />
      {!coloredLevelsApply(look.shading) && <p role='status'>{coloredLevelsReason}</p>}
      <Numeric
        label='Brightness'
        value={look.brightness ?? bloomSettings.brightness.value}
        min={bloomSettings.brightness.min}
        max={bloomSettings.brightness.max}
        slider
        disabled={busy}
        change={(brightness) => changeLook({ brightness })}
      />
      {look.bloom === true && (
        <div class='mc-bloom' role='group' aria-label='Bloom settings'>
          {(
            [
              ['Bloom line strength', 'bloomLine', 'line'],
              ['Bloom field strength', 'bloomField', 'field'],
              ['Bloom threshold', 'bloomThreshold', 'threshold'],
              ['Bloom spread CSS pixels', 'bloomSpread', 'spread'],
              ['Bloom level ring strength', 'bloomRings', 'rings'],
            ] as const
          ).map(([label, key, setting]) => (
            <Numeric
              key={key}
              label={label}
              value={look[key] ?? bloomSettings[setting].value}
              min={bloomSettings[setting].min}
              max={bloomSettings[setting].max}
              slider
              disabled={busy}
              change={(value) => changeLook({ [key]: value })}
            />
          ))}
          {select(
            'Brightness applies',
            look.brightnessAt ?? 'after',
            (brightnessAt) => changeLook({ brightnessAt: brightnessAt as 'before' | 'after' }),
            [option('after', 'After bloom'), option('before', 'Before bloom')],
            busy,
          )}
          <label class='mc-control'>
            Bloom tint
            <input
              type='color'
              value={look.bloomTint ?? bloomTintDefault}
              disabled={busy}
              onInput={(event) => changeLook({ bloomTint: (event.currentTarget as HTMLInputElement).value })}
            />
          </label>
        </div>
      )}
      {look.particles === true && (
        <div class='mc-ribbons' role='group' aria-label='Ribbon settings'>
          {select(
            'Ribbon follow',
            ribbons.follow,
            (ribbonFollow) => changeLook({ ribbonFollow: ribbonFollow as LookSettings['ribbonFollow'] }),
            ribbonFollows.map((follow) => option(follow.id, follow.name)),
            ribbonsDisabled,
          )}
          {(
            [
              ['Ribbon speed', 'ribbonSpeed', 'speed', false],
              ['Ribbon count', 'ribbonCount', 'count', true],
              ['Ribbon tail points', 'ribbonTail', 'tail', true],
              ['Ribbon width CSS pixels', 'ribbonWidth', 'width', false],
              ['Ribbon opacity', 'ribbonOpacity', 'opacity', false],
              ['Ribbon lifetime seconds', 'ribbonLifetime', 'lifetime', false],
              ['Ribbon swirl degrees', 'ribbonSwirl', 'swirl', false],
            ] as const
          ).map(([label, key, setting, integer]) => (
            <Numeric
              key={key}
              label={label}
              value={ribbons[setting]}
              min={ribbonSettings[setting].min}
              max={ribbonSettings[setting].max}
              integer={integer}
              slider
              disabled={ribbonsDisabled}
              change={(value) => changeLook({ [key]: value })}
            />
          ))}
          {select(
            'Ribbon color',
            ribbons.coloring,
            (ribbonColoring) =>
              changeLook({ ribbonColoring: ribbonColoring as LookSettings['ribbonColoring'] }),
            ribbonColorings.map((coloring) => option(coloring.id, coloring.name)),
            ribbonsDisabled,
          )}
          {ribbons.coloring === 'single' && (
            <label class='mc-control'>
              Ribbon one color
              <input
                type='color'
                value={ribbons.color}
                disabled={ribbonsDisabled}
                onInput={(event) =>
                  changeLook({ ribbonColor: (event.currentTarget as HTMLInputElement).value })
                }
              />
            </label>
          )}
          <Numeric
            label='Ribbon glow'
            value={ribbons.glow}
            min={ribbonSettings.glow.min}
            max={ribbonSettings.glow.max}
            slider
            disabled={ribbonsDisabled || look.bloom !== true}
            note={look.bloom === true ? undefined : '(shows with Bloom)'}
            change={(ribbonGlow) => changeLook({ ribbonGlow })}
          />
        </div>
      )}
      <Numeric
        label='Gradient arrow density'
        value={look.arrowDensity}
        min={1}
        max={5}
        integer
        disabled={scalarDisabled}
        change={(arrowDensity) => changeLook({ arrowDensity })}
      />
    </section>
  );
}
