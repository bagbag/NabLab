import type { ComponentChildren } from 'preact';

import {
  bloomSettings,
  bloomTintDefault,
  causticSettings,
  causticsApply,
  contourColorDefault,
  coloredLevelsApply,
  colorScaleKind,
  offsetRingLook,
  offsetRingSettings,
  particlesApply,
  reliefApplies,
  ribbonBirths,
  ribbonColorings,
  ribbonFollows,
  ribbonLook,
  ribbonSettings,
  ribbonStarts,
  singularitiesApply,
  type LookSettings,
  type RibbonBirth,
} from '../looks';
import { kindOf } from '../model/quantity';
import { check, group, Numeric, option, select } from './control-fields';
import { panelModel, type FieldLookPanelProps } from './main-controls';

const coloredLevelsReason =
  'Level lines are white on Color heatmap, where a palette color would match the field.';

/** Each layer's group and one-line hint, in display order; Look options (fx-jwg) absorb this table. */
const layerGroups = [
  {
    title: 'Lines',
    layers: [
      ['Level contours', 'Evenly spaced lines of equal field value.'],
      ['Palette-colored levels', 'Tint those lines from the palette instead of white.'],
      ['Contour', 'The line where the field equals the threshold.'],
      ['Offset rings', 'Echo rings spaced outward from the contour.'],
    ],
  },
  {
    title: 'Art',
    layers: [
      ['Relief', 'Light the field as a raised surface.'],
      ['Caustics', 'Light bent by the field as a water surface draws its bright net on a floor below.'],
      ['Bloom', 'A soft glow around bright lines and areas.'],
      ['Particles', 'Ribbons that drift along the field.'],
    ],
  },
  {
    title: 'Analysis',
    layers: [
      ['Gradient arrows', 'Arrows pointing uphill.'],
      ['Grid', 'The sample lattice the contour is traced on.'],
      ['Point classes', 'Each sample node marked inside or outside.'],
      ['Critical points', 'Peaks, pits and saddles of the field.'],
      ['Phase singularities', 'Plus and minus marks where a complex field vanishes and its phase winds.'],
      ['Sample values', 'The field value at readable nodes.'],
      ['Cursor readout', 'A chip by the cursor with the value there and its side of the threshold.'],
      ['Cell diagram', 'The enlarged diagram of the inspected cell.'],
    ],
  },
  {
    title: 'Objects',
    layers: [
      ['Sources', 'A numbered marker on every source.'],
      ['Orbit paths', 'The path each moving object follows.'],
    ],
  },
  { title: 'Legend', layers: [['Color scale', 'A bar showing which values the colors mean.']] },
] as const;
const hintId = (name: string) => `layer-hint-${name.toLowerCase().replace(/\W+/g, '-')}`;
type ToggleRest = [checked: boolean, change: (value: boolean) => void, disabled?: boolean, title?: string];
type LayerName = (typeof layerGroups)[number]['layers'][number][0];

/** Layers tab: what is drawn over or with the field, one switch row each. */
export function LayersPanel(props: FieldLookPanelProps) {
  const { workspace: w, onIntent: emit } = props;
  const m = panelModel(props);
  const { look, view, busy, scalarDisabled, changeLook } = m;
  const ribbons = ribbonLook(look, view.output),
    ribbonsDisabled = busy || !particlesApply(view.output),
    rings = offsetRingLook(look);
  const toggle = (name: LayerName, ...[checked, change, disabled, title]: ToggleRest) =>
    check(name, checked, change, disabled, title, hintId(name));
  const overlay = (label: LayerName, key: keyof LookSettings['overlays']) =>
    toggle(label, look.overlays[key] === true, (value) => changeLook({ overlays: { [key]: value } }), busy);
  const contourColor = look.overlays.contour && (
    <label class='mc-control'>
      Contour color
      <input
        type='color'
        value={look.contourColor ?? contourColorDefault}
        disabled={busy}
        onInput={(event) => changeLook({ contourColor: (event.currentTarget as HTMLInputElement).value })}
      />
    </label>
  );
  const rows: Record<LayerName, ComponentChildren> = {
    'Level contours': toggle(
      'Level contours',
      look.levels,
      (levels) => changeLook({ levels }),
      scalarDisabled,
    ),
    'Palette-colored levels': toggle(
      'Palette-colored levels',
      look.coloredLevels,
      (coloredLevels) => changeLook({ coloredLevels }),
      scalarDisabled || !coloredLevelsApply(look.shading),
      coloredLevelsApply(look.shading) ? undefined : coloredLevelsReason,
    ),
    Contour: overlay('Contour', 'contour'),
    'Offset rings': toggle(
      'Offset rings',
      rings !== undefined,
      (offsetRings) => changeLook({ offsetRings }),
      scalarDisabled,
    ),
    Relief: toggle(
      'Relief',
      look.relief === true,
      (relief) => changeLook({ relief }),
      busy || !reliefApplies(look.shading, view.output),
    ),
    Caustics: toggle(
      'Caustics',
      look.caustics === true,
      (caustics) => changeLook({ caustics }),
      busy || !causticsApply(view.output),
    ),
    Bloom: toggle('Bloom', look.bloom === true, (bloom) => changeLook({ bloom }), busy),
    Particles: toggle(
      'Particles',
      look.particles === true,
      (particles) => changeLook({ particles }),
      busy || !particlesApply(view.output),
    ),
    'Gradient arrows': toggle(
      'Gradient arrows',
      look.gradient,
      (gradient) => changeLook({ gradient }),
      scalarDisabled,
    ),
    Grid: overlay('Grid', 'grid'),
    'Point classes': overlay('Point classes', 'points'),
    'Critical points': overlay('Critical points', 'criticalPoints'),
    'Phase singularities': toggle(
      'Phase singularities',
      look.overlays.phaseSingularities === true,
      (phaseSingularities) => changeLook({ overlays: { phaseSingularities } }),
      busy || !singularitiesApply(view.output),
    ),
    'Sample values': overlay('Sample values', 'values'),
    'Cursor readout': toggle(
      'Cursor readout',
      look.overlays.readout !== false,
      (readout) => changeLook({ overlays: { readout } }),
      busy,
    ),
    Sources: overlay('Sources', 'markers'),
    'Orbit paths': overlay('Orbit paths', 'orbitPaths'),
    'Cell diagram': toggle('Cell diagram', w.diagram, (value) => emit({ kind: 'diagram', value }), busy),
    'Color scale': toggle(
      'Color scale',
      look.colorScale === true,
      (colorScale) => changeLook({ colorScale }),
      busy || !colorScaleKind(look.shading, view.output),
    ),
  };
  return (
    <section class='main-controls mc-panel' aria-label='Layers' key={`layers:${m.draftContext}`}>
      {layerGroups.map(({ title, layers }) =>
        group(
          title,
          title,
          <div class='mc-layer-grid'>
            {layers.map(([name, hint]) => (
              <div key={name}>
                {rows[name]}
                <small class='mc-hint' id={hintId(name)}>
                  {hint}
                </small>
                {name === 'Contour' && contourColor}
              </div>
            ))}
          </div>,
        ),
      )}
      <Numeric
        label='Relief strength'
        value={look.reliefStrength ?? bloomSettings.relief.value}
        min={bloomSettings.relief.min}
        max={bloomSettings.relief.max}
        slider
        disabled={busy || look.relief !== true || !reliefApplies(look.shading, view.output)}
        change={(reliefStrength) => changeLook({ reliefStrength })}
      />
      {look.caustics === true && causticsApply(view.output) && (
        <div class='mc-caustics' role='group' aria-label='Caustics settings'>
          {(
            [
              ['Caustic depth', 'causticDepth', 'depth'],
              ['Caustic refractive index', 'causticIndex', 'index'],
              ['Caustic strength', 'causticStrength', 'strength'],
            ] as const
          ).map(([label, key, setting]) => (
            <Numeric
              key={key}
              label={label}
              value={look[key] ?? causticSettings[setting].value}
              min={causticSettings[setting].min}
              max={causticSettings[setting].max}
              slider
              disabled={busy}
              change={(value) => changeLook({ [key]: value })}
            />
          ))}
        </div>
      )}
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
            // A Flow has no slope to fall down.
            ribbonFollows
              .filter((follow) => follow.id !== 'fall' || kindOf(view.output) === 'scalar')
              .map((follow) => option(follow.id, follow.name)),
            ribbonsDisabled,
          )}
          {ribbons.follow === 'fall' && (
            <Numeric
              label='Ribbon fall strength'
              value={ribbons.strength}
              min={ribbonSettings.strength.min}
              max={ribbonSettings.strength.max}
              slider
              logarithmic
              disabled={ribbonsDisabled}
              change={(ribbonStrength) => changeLook({ ribbonStrength })}
            />
          )}
          {ribbons.follow === 'fall' && (
            <>
              {select(
                'Ribbon birth',
                ribbons.birth.kind,
                (kind) =>
                  changeLook({
                    ribbonBirth:
                      kind === 'beam'
                        ? { kind, direction: 0, speed: ribbonSettings.birthSpeed.value }
                        : kind === 'orbit'
                          ? { kind, sense: 1 }
                          : { kind: 'none' },
                  }),
                ribbonBirths.map((birth) => option(birth.id, birth.name)),
                ribbonsDisabled,
              )}
              {ribbons.birth.kind === 'beam' && (
                <>
                  <Numeric
                    label='Ribbon beam angle degrees'
                    value={((((ribbons.birth.direction * 180) / Math.PI) % 360) + 360) % 360}
                    min={0}
                    max={360}
                    slider
                    disabled={ribbonsDisabled}
                    change={(degrees) =>
                      changeLook({
                        ribbonBirth: {
                          ...ribbons.birth,
                          direction: (degrees * Math.PI) / 180,
                        } as RibbonBirth,
                      })
                    }
                  />
                  <Numeric
                    label='Ribbon beam speed'
                    value={ribbons.birth.speed}
                    min={ribbonSettings.birthSpeed.min}
                    max={ribbonSettings.birthSpeed.max}
                    slider
                    logarithmic
                    disabled={ribbonsDisabled}
                    change={(speed) =>
                      changeLook({ ribbonBirth: { ...ribbons.birth, speed } as RibbonBirth })
                    }
                  />
                </>
              )}
              {ribbons.birth.kind === 'orbit' &&
                select(
                  'Ribbon orbit sense',
                  String(ribbons.birth.sense),
                  (sense) => changeLook({ ribbonBirth: { kind: 'orbit', sense: sense === '-1' ? -1 : 1 } }),
                  [option('1', 'Counter-clockwise on screen'), option('-1', 'Clockwise on screen')],
                  ribbonsDisabled,
                )}
            </>
          )}
          {select(
            'Ribbon start',
            look.ribbonStart ?? 'random',
            (ribbonStart) => changeLook({ ribbonStart: ribbonStart as LookSettings['ribbonStart'] }),
            // Point and Line start where the Ribbon point and Ribbon line tools last put them.
            ribbonStarts.map((start) => option(start.id, start.name)),
            ribbonsDisabled,
            look.ribbonStart === 'sources' && !props.sourceCount ? '(no sources: random)' : undefined,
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
          ).map(([label, key, setting, integer]) => {
            // Fall follows the slope itself in scene time, so swirl does not turn it and speed does not scale it.
            const fallen = ribbons.follow === 'fall' && (key === 'ribbonSwirl' || key === 'ribbonSpeed');
            return (
              <Numeric
                key={key}
                label={label}
                value={ribbons[setting]}
                min={ribbonSettings[setting].min}
                max={ribbonSettings[setting].max}
                integer={integer}
                slider
                disabled={ribbonsDisabled || fallen}
                note={fallen ? '(not with Fall)' : undefined}
                change={(value) => changeLook({ [key]: value })}
              />
            );
          })}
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
      {rings && (
        <div class='mc-rings' role='group' aria-label='Offset ring settings'>
          {(
            [
              ['Ring spacing world units', 'offsetRingSpacing', 'spacing', false],
              ['Ring count', 'offsetRingCount', 'count', true],
              ['Ring width CSS pixels', 'offsetRingWidth', 'width', false],
            ] as const
          ).map(([label, key, setting, integer]) => (
            <Numeric
              key={key}
              label={label}
              value={rings[setting]}
              min={offsetRingSettings[setting].min}
              max={offsetRingSettings[setting].max}
              integer={integer}
              slider
              logarithmic={setting === 'spacing'}
              disabled={scalarDisabled}
              change={(value) => changeLook({ [key]: value })}
            />
          ))}
          <Numeric
            label='Ring glow'
            value={rings.glow}
            min={offsetRingSettings.glow.min}
            max={offsetRingSettings.glow.max}
            slider
            disabled={scalarDisabled || look.bloom !== true}
            note={look.bloom === true ? undefined : '(shows with Bloom)'}
            change={(offsetRingGlow) => changeLook({ offsetRingGlow })}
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
