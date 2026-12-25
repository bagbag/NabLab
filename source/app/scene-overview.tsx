import type { ReadonlySignal } from '@preact/signals';

import type { ResolvedCompositionMotion } from '../composition';
import { bzRange, motionSettingBounds } from '../field';
import { bloomSettings, layerOf, levelDefaults, on, ribbonSettings, trailSettings } from '../looks';
import { orbitalSetupAngles, type analyticSetupOverview } from '../model/analytic-setup-preset';
import {
  desktopPresetFamilies,
  scalarDialRoles,
  scalarSetupBaseline,
  type DesktopShowPreset,
  type gravitySetupChoices,
} from '../model/desktop-preset-catalogue';
import { sliceRateRange, type FieldGroupDefinition, type GridFieldObject } from '../model/field-document';
import type { FieldEditOperation } from '../model/field-edits';
import type { ScalarPolicy, WorkspaceView } from '../model/field-workspace';
import {
  gridSizeRange,
  isingCriticalTemperature,
  xyTransitionTemperature,
  type GridDefinition,
} from '../model/grid-field';
import { gridPresetDials, gridSetupChoices, gridSetupFamily } from '../model/grid-setup-preset';
import { qualityPresetNames, qualityPresets, qualityTable } from '../model/quality';
import { kindOf } from '../model/quantity';
import type { quantumSetupOverview } from '../model/quantum-setup-preset';
import { sceneVersions } from '../model/scene-catalog';
import { waveFrequencyRefusal, type waveSetupOverview } from '../model/wave-setup-preset';
import type { FieldLookPreview } from '../runtime/field-session';
import { lbmReynolds } from '../runtime/grid-solvers/lbm';
import { Numeric } from './control-fields';
import type { MainControlsCallback } from './main-controls';
import { PresetChoices } from './preset-choices';
import { SetupPicker } from './setup-picker';
import { ViewPresetPicker, type GlobalPreset } from './view-preset-picker';

const { setups, dials } = desktopPresetFamilies.scalar;
const [, minPull, maxPull] = motionSettingBounds.find(([key]) => key === 'forceStrength')!;
const [, minActivity, maxActivity] = motionSettingBounds.find(([key]) => key === 'activity')!;

export function SceneOverview({
  scene,
  view,
  showPresets,
  visible,
  disabled,
  onPreview,
  globalPresets,
  canRestoreLook,
  setupGrid,
  wave,
  quantum,
  analytic,
  gravity,
  changeGridParameter,
  beginGridParameter,
  setupTarget,
  memberMotion,
  readThreshold,
  onThreshold,
  onIntent,
  beginActivity,
  endActivity,
  onSettings,
  onTryDrop,
  drawer,
}: Readonly<{
  scene: Readonly<{ id: string; name: string; description?: string; tryThis?: string }>;
  view: WorkspaceView;
  showPresets: readonly DesktopShowPreset[];
  visible: boolean;
  disabled: boolean;
  onPreview: (preview?: FieldLookPreview) => void;
  globalPresets: readonly GlobalPreset[];
  canRestoreLook: boolean;
  setupGrid?: GridFieldObject;
  analytic?: Readonly<{
    overview: NonNullable<ReturnType<typeof analyticSetupOverview>>;
    selected?: string;
    edit: (operation: FieldEditOperation) => void;
    begin: (label: string) => void;
  }>;
  quantum?: Readonly<{
    overview: ReturnType<typeof quantumSetupOverview>;
    changeStrength: (strength: number) => void;
  }>;
  wave?: Readonly<{
    overview: ReturnType<typeof waveSetupOverview>;
    changeFrequency: (frequency: number) => void;
    changeLoss: (strength: number) => void;
    raiseSize: () => void;
  }>;
  gravity?: Readonly<{
    presets: ReturnType<typeof gravitySetupChoices>;
    pullStrength?: number;
    changePullStrength: (value: number) => void;
    beginPullStrength: () => void;
    sliceRate: number;
    beginSliceRate: () => void;
    changeSliceRate: (rate: number) => void;
  }>;
  changeGridParameter: (parameter: string, value: number) => void;
  beginGridParameter: (role: string, label: string) => void;
  setupTarget?: FieldGroupDefinition;
  memberMotion?: ResolvedCompositionMotion;
  readThreshold?: () => ScalarPolicy;
  onThreshold: (value: number) => void;
  onIntent: MainControlsCallback;
  beginActivity: () => void;
  endActivity: () => void;
  onSettings?: () => void;
  onTryDrop?: () => void;
  drawer?: Readonly<{
    thumbnails: ReadonlySignal<ReadonlyMap<string, string>>;
    browse: () => void;
    random: () => void;
    reset: () => void;
  }>;
}>) {
  const gridChoices =
    wave?.overview.choices ?? quantum?.overview.choices ?? (setupGrid && gridSetupChoices(setupGrid.grid));
  const family = showPresets[0]?.key.split('/')[0] as keyof typeof desktopPresetFamilies | undefined;
  const showFamily = family && desktopPresetFamilies[family]?.label;
  const showHint = showPresets.find(({ key }) => key === view.showPresetId)?.hint;
  const scalar = family === 'scalar';
  const waveWithoutGrid = !wave && showPresets.some(({ key }) => key.startsWith('waves/'));
  const setup = analytic
    ? analytic.overview.applied
    : wave || quantum
      ? (wave ?? quantum)?.overview.applied
      : gravity
        ? gravity.presets?.setup
        : gridChoices
          ? gridChoices.find(({ id }) => id === setupGrid?.setupPresetId)
          : setupTarget && memberMotion && scalarSetupBaseline(setupTarget, memberMotion);
  const setupObject =
    analytic?.overview.anchor.id ??
    (gravity ? gravity.presets?.target.id : (setupGrid?.id ?? setupTarget?.id));
  const choices =
    analytic?.overview.choices ?? (gravity ? (gravity.presets?.choices ?? []) : (gridChoices ?? setups));
  const otherEmitter =
    wave?.overview.grid.setupBoundTargetId !== undefined &&
    wave.overview.grid.setupBoundTargetId !== wave.overview.emitter?.id;
  const contours = layerOf(view.look, 'contours');
  const levelCount =
    on(contours) && on(contours?.levels) ? (contours?.levels?.count ?? levelDefaults.count) : 0;
  const versions = sceneVersions(scene.id);
  const thumbnail = drawer?.thumbnails.value.get(scene.id);
  return (
    <section class='main-controls mc-group explorer-scene-overview' aria-label='Scene overview'>
      {drawer && (
        <div class='explorer-overview-heading'>
          <span class='explorer-overview-thumbnail'>
            {thumbnail && <img src={thumbnail} alt='' width='64' height='42' />}
          </span>
          <h3>{scene.name}</h3>
        </div>
      )}
      {versions.length > 0 && (
        <>
          <div class='explorer-overview-caption'>Versions</div>
          {/* Never disabled: disabling while the scene loads would drop keyboard focus from the row. */}
          <PresetChoices
            label='Versions'
            choices={versions}
            active={scene.id}
            pick={(id) => {
              // Picking the open version again would restart it and drop its edits.
              if (id !== scene.id) {
                onIntent({ kind: 'scene', id });
              }
            }}
          />
        </>
      )}
      {scene.description && <p>{scene.description}</p>}
      {scene.tryThis && (
        <p class='explorer-scene-try'>
          <strong>Try this.</strong> {scene.tryThis}
        </p>
      )}
      {onTryDrop && (
        <button
          type='button'
          class='explorer-overview-drop-action'
          disabled={disabled || !visible}
          onClick={onTryDrop}
        >
          Try a drop
        </button>
      )}
      <div class='explorer-overview-caption'>
        Show
        {showFamily && <small>{showFamily} presets · View A</small>}
      </div>
      <ViewPresetPicker
        targets={[{ view, letter: 'A', presets: showPresets }]}
        globals={globalPresets}
        disabled={disabled || !visible}
        canRestore={canRestoreLook}
        onPreview={onPreview}
        onIntent={onIntent}
      />
      {showHint && <small class='explorer-overview-preset-hint'>{showHint}</small>}
      {waveWithoutGrid && <small>Wave Setup needs a unique Wave grid for its units and Drop size.</small>}
      {(scalar || gridChoices || gravity || analytic) && (
        <div class='explorer-scene-setup' role='group' aria-label='Setup controls'>
          {setupObject && (
            <SetupPicker
              choices={choices}
              context={`${scene.id}:${setupObject}`}
              applied={setup}
              otherEmitter={otherEmitter}
              disabled={disabled || !visible}
              apply={(id, reset) => onIntent({ kind: 'setup-preset', id, object: setupObject, reset })}
            />
          )}
          {gravity && (
            <>
              {gravity.presets ? (
                <small>Selected body · {gravity.presets.target.name}</small>
              ) : (
                <small>Select one enabled Gravity body in Objects or on the stage to apply a Setup.</small>
              )}
              {desktopPresetFamilies.gravity.dials.map((dial) => {
                switch (dial.role) {
                  case '@group.memberMotion.settings.forceStrength':
                    return (
                      gravity.pullStrength !== undefined && (
                        <Numeric
                          key={dial.role}
                          label={dial.label}
                          note='· Gravity group · Force strength'
                          value={gravity.pullStrength}
                          min={minPull}
                          max={maxPull}
                          sliderRange={{ min: dial.range![0], max: dial.range![1] }}
                          slider
                          disabled={disabled}
                          begin={gravity.beginPullStrength}
                          end={endActivity}
                          change={gravity.changePullStrength}
                        />
                      )
                    );
                  case '@look.trails.seconds': {
                    const trails = layerOf(view.look, 'trails');
                    return (
                      <Numeric
                        key={dial.role}
                        label={dial.label}
                        note='· View A · Trails duration'
                        value={on(trails) ? (trails?.seconds ?? trailSettings.seconds.value) : 0}
                        min={0}
                        max={trailSettings.seconds.max}
                        sliderRange={{ min: 0, max: dial.range![1] }}
                        slider
                        disabled={disabled}
                        valid={(seconds) => seconds === 0 || seconds >= trailSettings.seconds.min}
                        change={(seconds) =>
                          onIntent({
                            kind: 'look-settings',
                            views: [view.id],
                            changes: {
                              layers: {
                                trails: seconds === 0 ? { hidden: true } : { hidden: undefined, seconds },
                              },
                            },
                          })
                        }
                      />
                    );
                  }
                  case '@scene.sliceRate':
                    return (
                      <Numeric
                        key={dial.role}
                        label={dial.label}
                        note={`· Scene · Slice rate · ${qualityPresets
                          .map((preset) => `${qualityPresetNames[preset]} ${qualityTable.sliceRate[preset]}`)
                          .join(' · ')}`}
                        value={gravity.sliceRate}
                        min={sliceRateRange.min}
                        max={sliceRateRange.max}
                        integer
                        logarithmic
                        slider
                        disabled={disabled}
                        begin={gravity.beginSliceRate}
                        end={endActivity}
                        change={gravity.changeSliceRate}
                      />
                    );
                }
              })}
            </>
          )}
          {analytic && (
            <AnalyticDials
              analytic={analytic}
              view={view}
              disabled={disabled}
              end={endActivity}
              onIntent={onIntent}
            />
          )}
          {wave && <WaveDials wave={wave} disabled={disabled} />}
          {quantum &&
            setupGrid?.grid.inputs.potential &&
            (quantum.overview.barrier ? (
              <Numeric
                key={quantum.overview.barrier.target}
                label='Barrier strength'
                note={`· Potential input · Strength${
                  quantum.overview.height === undefined
                    ? ''
                    : ` · peak ${Number(quantum.overview.height.toPrecision(3))} rad/s on the launch row`
                }`}
                value={quantum.overview.barrier.gain}
                min={0}
                disabled={disabled}
                change={quantum.changeStrength}
              />
            ) : (
              <small>Barrier strength needs a supported object bound to Potential.</small>
            ))}
          {setupGrid &&
            gridPresetDials(setupGrid.grid).map((dial) => {
              if (dial.reason !== undefined) {
                return <small key={dial.role}>{dial.reason}</small>;
              }
              const critical =
                setupGrid.grid.solver === 'ising'
                  ? isingCriticalTemperature
                  : setupGrid.grid.solver === 'xy'
                    ? xyTransitionTemperature
                    : undefined;
              const note =
                dial.role === '@grid.params.inflow' && setupGrid.grid.solver === 'lbm'
                  ? ` · Re ${Math.round(lbmReynolds(setupGrid.grid))}`
                  : dial.role === '@grid.params.temperature' && critical
                    ? ` · ${setupGrid.grid.inputs.temperature ? 'Base T · Input adds to it · ' : ''}Tc ${critical} reference`
                    : dial.role === '@grid.params.field' && setupGrid.grid.inputs.field
                      ? ' · Base h · Input adds to it'
                      : dial.restart
                        ? ' · Restarts grid'
                        : '';
              const logarithmic = dial.scale === 'log';
              const sliderRange = dial.range
                ? { min: dial.range[0], max: Math.min(dial.range[1], dial.max) }
                : logarithmic && dial.min <= 0
                  ? { min: Math.min(0.01, dial.max / 100), max: dial.max }
                  : undefined;
              return (
                <Numeric
                  key={dial.role}
                  label={dial.label}
                  note={`· ${dial.owner}${dial.setting.label === dial.label ? '' : ` · ${dial.setting.label}`}${note}`}
                  value={dial.value}
                  min={dial.min}
                  max={dial.max}
                  integer={dial.setting.integer}
                  step={dial.setting.step}
                  logarithmic={logarithmic}
                  slider
                  sliderRange={sliderRange}
                  commitOnRelease={dial.restart}
                  disabled={disabled}
                  begin={() => beginGridParameter(dial.role, dial.label)}
                  end={endActivity}
                  change={(value) => changeGridParameter(dial.role, value)}
                />
              );
            })}
          {setupGrid?.grid.solver === 'gray-scott' && <PatternRegimes grid={setupGrid.grid} />}
          {setupGrid &&
            gridSetupFamily(setupGrid.grid.solver) === 'flows' &&
            desktopPresetFamilies.flows.dials.map((dial) => {
              if (dial.role === '@look.ribbons.count') {
                if (kindOf(view.subject) !== 'vector') {
                  return <small key={dial.role}>Show Velocity to edit the Ribbons count.</small>;
                }
                const ribbons = layerOf(view.look, 'ribbons');
                return (
                  <Numeric
                    key={dial.role}
                    label={dial.label}
                    note='· View A · Ribbons count'
                    value={on(ribbons) ? (ribbons?.count ?? ribbonSettings.count.value) : 0}
                    min={0}
                    max={ribbonSettings.count.max}
                    sliderRange={{ min: 0, max: dial.range![1] }}
                    step={ribbonSettings.count.min}
                    integer
                    slider
                    disabled={disabled}
                    valid={(count) => count === 0 || count >= ribbonSettings.count.min}
                    change={(count) =>
                      onIntent({
                        kind: 'look-settings',
                        views: [view.id],
                        changes: {
                          layers: { ribbons: count === 0 ? { hidden: true } : { hidden: undefined, count } },
                        },
                      })
                    }
                  />
                );
              }
            })}
          {scalar && !setupTarget && <small>Show a scalar group to use its Setup and Liveliness.</small>}
          {scalar &&
            dials.map((dial) => {
              switch (dial.role) {
                case scalarDialRoles.threshold: {
                  const threshold = readThreshold?.();
                  return (
                    threshold && (
                      <Numeric
                        key={dial.role}
                        label={dial.label}
                        note='· View A'
                        value={threshold.threshold}
                        min={threshold.bounds.min}
                        max={threshold.bounds.max}
                        slider
                        disabled={disabled}
                        change={onThreshold}
                      />
                    )
                  );
                }
                case scalarDialRoles.activity:
                  return (
                    setupTarget &&
                    memberMotion &&
                    (memberMotion.mode === 'drift' || memberMotion.mode === 'attract') && (
                      <Numeric
                        key={dial.role}
                        label={dial.label}
                        value={memberMotion.settings.activity}
                        note={`· ${setupTarget.name} · Activity`}
                        min={minActivity}
                        max={maxActivity}
                        slider
                        disabled={disabled}
                        begin={beginActivity}
                        end={endActivity}
                        change={(activity) =>
                          onIntent({
                            kind: 'member-motion',
                            object: setupTarget.id,
                            activity,
                          })
                        }
                      />
                    )
                  );
                case scalarDialRoles.levels: {
                  const [min, max] = dial.range!;
                  return (
                    <Numeric
                      key={dial.role}
                      label={dial.label}
                      note='· View A · Contour levels'
                      value={levelCount}
                      min={min}
                      max={max}
                      slider
                      integer
                      disabled={disabled}
                      valid={(count) => count !== 1}
                      change={(count) => {
                        const next = count === 1 ? (levelCount === 0 ? 2 : 0) : count;
                        onIntent({
                          kind: 'look-settings',
                          views: [view.id],
                          changes: {
                            layers: {
                              contours:
                                next === 0
                                  ? { levels: { hidden: true } }
                                  : { hidden: undefined, levels: { hidden: undefined, count: next } },
                            },
                          },
                        });
                      }}
                    />
                  );
                }
              }
            })}
        </div>
      )}
      {onSettings && (
        <button type='button' onClick={onSettings}>
          All settings ›
        </button>
      )}
      {drawer && (
        <div class='explorer-overview-actions'>
          <button type='button' onClick={drawer.browse}>
            Browse scenes…
          </button>
          <button type='button' disabled={disabled} onClick={drawer.random}>
            Random
          </button>
          <button type='button' disabled={disabled} onClick={drawer.reset}>
            Reset setup
          </button>
        </div>
      )}
    </section>
  );
}

function PatternRegimes({ grid }: { grid: GridDefinition }) {
  const presets = desktopPresetFamilies.patterns.setups.flatMap((preset) =>
    preset.for === 'grid:gray-scott' &&
    'feed' in preset.set &&
    'kill' in preset.set &&
    preset.set.feed !== undefined &&
    preset.set.kill !== undefined
      ? [{ id: preset.id, label: preset.label, feed: preset.set.feed, kill: preset.set.kill }]
      : [],
  );
  const feed = grid.params.feed;
  const kill = grid.params.kill;
  const f0 = Math.min(feed, ...presets.map((preset) => preset.feed)) - 0.6;
  const f1 = Math.max(feed, ...presets.map((preset) => preset.feed)) + 0.6;
  const k0 = Math.min(kill, ...presets.map((preset) => preset.kill)) - 0.3;
  const k1 = Math.max(kill, ...presets.map((preset) => preset.kill)) + 0.3;
  const x = (value: number) => 40 + ((value - f0) / (f1 - f0)) * 202;
  const y = (value: number) => 77 - ((value - k0) / (k1 - k0)) * 64;
  return (
    <svg
      class='explorer-pattern-regimes'
      viewBox='0 0 270 112'
      role='img'
      aria-label={`Gray–Scott setup map. Current F ${feed / 200}, k ${kill / 200}.`}
    >
      <path d='M36 10V82H258' stroke='currentColor' opacity='.5' fill='none' />
      <text x='19' y='17'>
        k
      </text>
      <text x='253' y='96'>
        F
      </text>
      {presets.map((preset) => (
        <g key={preset.id}>
          <circle cx={x(preset.feed)} cy={y(preset.kill)} r='2.5' fill='currentColor' />
          <text
            x={x(preset.feed) + (preset.feed > 10 ? -5 : 5)}
            y={y(preset.kill) - 4}
            text-anchor={preset.feed > 10 ? 'end' : 'start'}
          >
            {preset.label}
          </text>
        </g>
      ))}
      <circle cx={x(feed)} cy={y(kill)} r='4' stroke='var(--mc-accent)' stroke-width='2' fill='none' />
      <text
        x='39'
        y='103'
      >{`Now F ${Number((feed / 200).toPrecision(3))} · k ${Number((kill / 200).toPrecision(3))}`}</text>
    </svg>
  );
}

function WaveDials({
  wave,
  disabled,
}: {
  wave: NonNullable<Parameters<typeof SceneOverview>[0]['wave']>;
  disabled: boolean;
}) {
  const { emitter, loss, units, wavelength, needed, grid } = wave.overview;
  return (
    <>
      {emitter && wavelength !== undefined ? (
        <Numeric
          key={`${emitter.id}:${units.frequency}`}
          label={`Frequency (${units.frequency})`}
          value={emitter.producer.frequency * units.frequencyScale}
          note={`· ${emitter.name} · λ ${Number(wavelength.toPrecision(3))} ${units.length} in open space`}
          disabled={disabled}
          valid={(frequency) => !waveFrequencyRefusal(emitter.producer, frequency / units.frequencyScale)}
          change={(frequency) => wave.changeFrequency(frequency / units.frequencyScale)}
        />
      ) : (
        <small>
          {wave.overview.emitters.length > 1
            ? 'Select an enabled emitter to edit Frequency.'
            : 'Bind an enabled emitter to edit Frequency.'}
        </small>
      )}
      {loss ? (
        <Numeric
          key={loss.id}
          label='Wall loss'
          note={`· ${loss.name} · Strength`}
          value={loss.gain}
          min={0}
          disabled={disabled}
          change={wave.changeLoss}
        />
      ) : (
        <small>Wall loss needs an enabled scalar object bound to Loss.</small>
      )}
      {needed > grid.grid.size && (
        <div role='status'>
          <small>{`The bound emitters need Size ${needed} for six cells per shortest wavelength.`}</small>
          {needed <= gridSizeRange.max && (
            <button type='button' disabled={disabled} onClick={wave.raiseSize}>
              Raise Size to {needed}
            </button>
          )}
        </div>
      )}
    </>
  );
}

function AnalyticDials({
  analytic,
  view,
  disabled,
  end,
  onIntent,
}: {
  analytic: NonNullable<Parameters<typeof SceneOverview>[0]['analytic']>;
  view: WorkspaceView;
  disabled: boolean;
  end: () => void;
  onIntent: MainControlsCallback;
}) {
  const { overview, begin, edit, selected } = analytic;
  if (overview.family === 'signed') {
    const anchor = overview.anchor.id;
    return (
      <>
        {desktopPresetFamilies.signed.dials.map(({ role, label }) => {
          const setting = role.endsWith('.bz')
            ? 'bz'
            : role.endsWith('.damping')
              ? 'damping'
              : 'forceStrength';
          if (overview.overrides?.[setting] !== undefined) {
            return <small key={role}>This charge overrides {label}.</small>;
          }
          const bounds = motionSettingBounds.find(([key]) => key === setting);
          const [min, max] = bounds ? [bounds[1], bounds[2]] : [bzRange.min, bzRange.max];
          return (
            <Numeric
              key={role}
              label={label}
              note={`· ${overview.anchor.name} · ${setting === 'bz' ? 'Bz' : setting === 'forceStrength' ? 'Force strength' : 'Damping'}`}
              value={overview.motion[setting] ?? 0}
              min={min}
              max={setting === 'forceStrength' ? Math.min(max, overview.forceLimit) : max}
              slider
              disabled={disabled}
              begin={() => begin(label)}
              end={end}
              change={(value) =>
                edit({
                  kind: 'patch-motion',
                  targets: [anchor],
                  patch: { memberSettings: { [setting]: value } },
                })
              }
            />
          );
        })}
      </>
    );
  }
  const orbital =
    overview.orbitals.find(({ id }) => id === selected) ??
    (overview.orbitals.length === 1 ? overview.orbitals[0] : undefined);
  const angles = orbital && orbitalSetupAngles(orbital);
  const brightness = bloomSettings.brightness;
  return (
    <>
      {orbital &&
        angles &&
        (['tilt', 'turn'] as const).map((angle) => {
          const label = angle === 'tilt' ? 'Tilt' : 'Turn';
          return (
            <Numeric
              key={`${orbital.id}:${angle}`}
              label={label}
              note={`· ${orbital.name} · Orientation`}
              value={angles[angle]}
              min={angle === 'tilt' ? 0 : -180}
              max={180}
              slider
              disabled={disabled}
              begin={() => begin(label)}
              end={end}
              change={(degrees) => edit({ kind: 'set-orbital-angle', target: orbital.id, angle, degrees })}
            />
          );
        })}
      {!orbital && <small>Select an orbital to edit Tilt and Turn.</small>}
      <Numeric
        label='Brightness'
        note='· View A'
        value={view.look.effects?.brightness?.value ?? brightness.value}
        min={brightness.min}
        max={brightness.max}
        slider
        disabled={disabled}
        change={(value) =>
          onIntent({
            kind: 'look-settings',
            views: [view.id],
            changes: { effects: { brightness: { value } } },
          })
        }
      />
    </>
  );
}
