import type { ReadonlySignal } from '@preact/signals';
import { useCallback, useLayoutEffect, useRef } from 'preact/hooks';

import { sameCompositionValue, type ResolvedCompositionMotion } from '../composition';
import { bzRange, motionSettingBounds } from '../field';
import { bloomSettings, fitLook, layerOf, on, ribbonSettings, trailSettings } from '../looks';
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
import { waveFrequencyRefusal, type waveSetupOverview } from '../model/wave-setup-preset';
import type { FieldLookPreview } from '../runtime/field-session';
import { lbmReynolds } from '../runtime/grid-solvers/lbm';
import { Numeric, option, select } from './control-fields';
import type { MainControlsCallback } from './main-controls';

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
  onShow,
  setupGrid,
  wave,
  quantum,
  analytic,
  gravity,
  changeGridParameter,
  beginGridParameter,
  setupTarget,
  memberMotion,
  threshold,
  onThreshold,
  onIntent,
  beginActivity,
  endActivity,
  onSettings,
  drawer,
}: Readonly<{
  scene: Readonly<{ id: string; name: string; description?: string; tryThis?: string }>;
  view: WorkspaceView;
  showPresets: readonly DesktopShowPreset[];
  visible: boolean;
  disabled: boolean;
  onPreview: (preview?: FieldLookPreview) => void;
  onShow: (id: string) => void;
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
  threshold?: ScalarPolicy;
  onThreshold: (value: number) => void;
  onIntent: MainControlsCallback;
  beginActivity: () => void;
  endActivity: () => void;
  onSettings?: () => void;
  drawer?: Readonly<{
    thumbnails: ReadonlySignal<ReadonlyMap<string, string>>;
    browse: () => void;
    random: () => void;
    reset: () => void;
  }>;
}>) {
  const baseline = showPresets.find(({ key }) => key === view.showPresetId);
  const edited = baseline && !sameCompositionValue(view.look, fitLook(baseline.look, view.subject));
  const gridChoices =
    wave?.overview.choices ?? quantum?.overview.choices ?? (setupGrid && gridSetupChoices(setupGrid.grid));
  const scalar = showPresets[0]?.key.startsWith('scalar/') ?? false;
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
  const setupBlocked = setup && 'reason' in setup ? setup.reason : undefined;
  const setupEdited = (setup && 'edited' in setup && setup.edited) || setupBlocked;
  const repeatsRestart = setup && 'restart' in setup && setup.restart;
  const otherEmitter =
    wave?.overview.grid.setupBoundTargetId !== undefined &&
    wave.overview.grid.setupBoundTargetId !== wave.overview.emitter?.id;
  const setupDifferences = setup && 'differences' in setup ? setup.differences : undefined;
  const contours = layerOf(view.look, 'contours');
  const levelCount = on(contours) && on(contours?.levels) ? (contours?.levels?.count ?? 8) : 0;
  const thumbnail = drawer?.thumbnails.value.get(scene.id);
  const previewing = useRef(false);
  const cancelPreview = useCallback(() => {
    if (previewing.current) {
      previewing.current = false;
      onPreview();
    }
  }, [onPreview]);

  useLayoutEffect(() => cancelPreview, [cancelPreview]);
  useLayoutEffect(() => {
    if (disabled || !visible) {
      cancelPreview();
    }
  }, [disabled, visible, cancelPreview]);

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
      {scene.description && <p>{scene.description}</p>}
      {scene.tryThis && (
        <p class='explorer-scene-try'>
          <strong>Try this.</strong> {scene.tryThis}
        </p>
      )}
      <div class='explorer-overview-caption'>Show</div>
      <div class='explorer-scene-shows' role='group' aria-label='Show presets' onPointerLeave={cancelPreview}>
        {showPresets.map((choice) => (
          <button
            key={choice.key}
            type='button'
            disabled={disabled}
            aria-pressed={baseline?.key === choice.key && !edited}
            onPointerEnter={() => {
              if (baseline?.key !== choice.key || edited) {
                previewing.current = true;
                onPreview({ views: [view.id], look: choice.look });
              } else {
                cancelPreview();
              }
            }}
            onClick={() => {
              cancelPreview();
              onShow(choice.key);
            }}
          >
            {choice.label}
          </button>
        ))}
      </div>
      {baseline && edited && <small>{baseline.label} · edited</small>}
      {waveWithoutGrid && <small>Wave Setup needs a unique Wave grid for its units and Drop size.</small>}
      {(scalar || gridChoices || gravity || analytic) && (
        <div class='explorer-scene-setup' role='group' aria-label='Setup controls'>
          {setupObject &&
            select(
              'Setup',
              setupEdited || otherEmitter ? '' : (setup?.id ?? ''),
              (id) => onIntent({ kind: 'setup-preset', id, object: setupObject }),
              [
                option(
                  '',
                  setup && (setupEdited || otherEmitter)
                    ? `${setup.label} · ${setupEdited ? 'edited' : 'applied'}`
                    : 'Choose Setup',
                  'Select a setup',
                ),
                ...choices.map((choice) =>
                  option(
                    choice.id,
                    'restart' in choice && choice.restart ? `${choice.label} · Restarts grid` : choice.label,
                    'reason' in choice ? choice.reason : undefined,
                  ),
                ),
              ],
              disabled,
            )}
          {setup && (
            <small>
              {setup.hint}
              {'emitterName' in setup && setup.emitterName ? ` · ${setup.emitterName}` : ''}
            </small>
          )}
          {setupBlocked && (wave || quantum || analytic) && <small>{setupBlocked}</small>}
          {setup && (setupEdited || repeatsRestart) && setupObject && (
            <button
              type='button'
              aria-label={`${setupEdited ? 'Reset' : 'Reapply'} ${setup.label} setup`}
              title={setupBlocked ?? setupDifferences?.join('\n')}
              disabled={disabled || !!setupBlocked}
              onClick={() =>
                onIntent({ kind: 'setup-preset', id: setup.id, object: setupObject, reset: true })
              }
            >
              ↺ {setup.label}
            </button>
          )}
          {choices.map(
            (choice) =>
              'reason' in choice &&
              choice.reason && (
                <small key={choice.id}>
                  {choice.label} · {choice.reason}
                </small>
              ),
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
                        note={qualityPresets
                          .map((preset) => `${qualityPresetNames[preset]} ${qualityTable.sliceRate[preset]}`)
                          .join(' · ')}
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
          {quantum?.overview.barrier && (
            <Numeric
              key={quantum.overview.barrier.target}
              label='Barrier strength'
              note={
                quantum.overview.height !== undefined
                  ? `· peak ${Number(quantum.overview.height.toPrecision(3))} rad/s on the launch row`
                  : undefined
              }
              value={quantum.overview.barrier.gain}
              min={0}
              disabled={disabled}
              change={quantum.changeStrength}
            />
          )}
          {setupGrid &&
            gridPresetDials(setupGrid.grid).map((dial) => {
              const critical =
                setupGrid.grid.solver === 'ising'
                  ? isingCriticalTemperature
                  : setupGrid.grid.solver === 'xy'
                    ? xyTransitionTemperature
                    : undefined;
              const note =
                dial.role === '@grid.params.inflow' && setupGrid.grid.solver === 'lbm'
                  ? `· ${dial.setting.label} · Re ${Math.round(lbmReynolds(setupGrid.grid))}`
                  : dial.role === '@grid.params.temperature' && critical
                    ? `· ${setupGrid.grid.inputs.temperature ? 'Base · ' : ''}Tc ${critical} · ${
                        dial.value === critical
                          ? 'Critical'
                          : dial.value < critical
                            ? 'Ordered'
                            : 'Disordered'
                      }`
                    : dial.restart
                      ? '· Restarts grid'
                      : undefined;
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
                  note={note}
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
                  return;
                }
                const ribbons = layerOf(view.look, 'ribbons');
                return (
                  <Numeric
                    key={dial.role}
                    label={dial.label}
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
                case scalarDialRoles.threshold:
                  return (
                    threshold && (
                      <Numeric
                        key={dial.role}
                        label={dial.label}
                        value={threshold.threshold}
                        min={threshold.bounds.min}
                        max={threshold.bounds.max}
                        slider
                        disabled={disabled}
                        change={onThreshold}
                      />
                    )
                  );
                case scalarDialRoles.activity:
                  return (
                    setupTarget &&
                    memberMotion &&
                    (memberMotion.mode === 'drift' || memberMotion.mode === 'attract') && (
                      <Numeric
                        key={dial.role}
                        label={dial.label}
                        value={memberMotion.settings.activity}
                        note='· Activity'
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
      {emitter && wavelength !== undefined && (
        <Numeric
          key={`${emitter.id}:${units.frequency}`}
          label={`Frequency (${units.frequency})`}
          value={emitter.producer.frequency * units.frequencyScale}
          note={`· ${emitter.name} · λ ${Number(wavelength.toPrecision(3))} ${units.length} in open space`}
          disabled={disabled}
          valid={(frequency) => !waveFrequencyRefusal(emitter.producer, frequency / units.frequencyScale)}
          change={(frequency) => wave.changeFrequency(frequency / units.frequencyScale)}
        />
      )}
      {loss && (
        <Numeric
          key={loss.id}
          label='Wall loss'
          value={loss.gain}
          min={0}
          disabled={disabled}
          change={wave.changeLoss}
        />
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
      <Numeric
        label='Brightness'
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
