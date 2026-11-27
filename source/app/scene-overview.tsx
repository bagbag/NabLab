import type { ReadonlySignal } from '@preact/signals';
import { useCallback, useLayoutEffect, useRef } from 'preact/hooks';

import { sameCompositionValue, type ResolvedCompositionMotion } from '../composition';
import { motionSettingBounds } from '../field';
import { fitLook, layerOf, on, ribbonSettings, trailSettings } from '../looks';
import {
  desktopPresetFamilies,
  scalarDialRoles,
  scalarSetupBaseline,
  type DesktopShowPreset,
  type gravitySetupChoices,
} from '../model/desktop-preset-catalogue';
import { sliceRateRange, type FieldGroupDefinition, type GridFieldObject } from '../model/field-document';
import type { ScalarPolicy, WorkspaceView } from '../model/field-workspace';
import { gridSolverRows } from '../model/grid-field';
import { gridSetupChoices } from '../model/grid-setup-preset';
import { qualityPresetNames, qualityPresets, qualityTable } from '../model/quality';
import { kindOf } from '../model/quantity';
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
  beginGridParameter: (parameter: string) => void;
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
  const flow = setupGrid && gridSetupChoices(setupGrid.grid);
  const scalar = scene.id === 'droplets';
  const setup = gravity
    ? gravity.presets?.setup
    : flow
      ? flow.find(({ id }) => id === setupGrid?.setupPresetId)
      : setupTarget && memberMotion && scalarSetupBaseline(setupTarget, memberMotion);
  const setupObject = gravity ? gravity.presets?.target.id : (setupGrid?.id ?? setupTarget?.id);
  const choices = gravity ? (gravity.presets?.choices ?? []) : (flow ?? setups);
  const setupBlocked = setup && 'reason' in setup ? setup.reason : undefined;
  const setupEdited = setup?.edited || setupBlocked;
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
      {scene.tryThis && <p class='explorer-scene-try'>{scene.tryThis}</p>}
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
      {(scalar || flow || gravity) && (
        <div class='explorer-scene-setup' role='group' aria-label='Setup controls'>
          {setupObject &&
            select(
              'Setup',
              setupEdited ? '' : (setup?.id ?? ''),
              (id) => onIntent({ kind: 'setup-preset', id, object: setupObject }),
              [
                option(
                  '',
                  setup && setupEdited ? `${setup.label} · edited` : 'Choose Setup',
                  'Select a setup',
                ),
                ...choices.map((choice) =>
                  option(choice.id, choice.label, 'reason' in choice ? choice.reason : undefined),
                ),
              ],
              disabled,
            )}
          {setup && <small>{setup.hint}</small>}
          {setup && setupEdited && setupObject && (
            <button
              type='button'
              aria-label={`Reset ${setup.label} setup`}
              title={setupBlocked ?? setup.differences?.join('\n')}
              disabled={disabled || !!setupBlocked}
              onClick={() => onIntent({ kind: 'setup-preset', id: setup.id, object: setupObject })}
            >
              ↺ {setup.label}
            </button>
          )}
          {(flow ?? gravity?.presets?.choices)?.map(
            ({ id, label, reason }) =>
              reason && (
                <small key={id}>
                  {label} · {reason}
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
          {setupGrid &&
            desktopPresetFamilies.flows.dials.map((dial) => {
              if (dial.for && dial.for !== `grid:${setupGrid.grid.solver}`) {
                return;
              }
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
              const key = dial.role === '@grid.params.inflow' ? 'inflow' : 'viscosity';
              const setting = gridSolverRows[setupGrid.grid.solver].params.find((param) => param.key === key);
              return (
                setting && (
                  <Numeric
                    key={dial.role}
                    label={dial.label}
                    note={
                      key === 'inflow' && setupGrid.grid.solver === 'lbm'
                        ? `· ${setting.label} · Re ${Math.round(lbmReynolds(setupGrid.grid))}`
                        : `· ${setting.label}`
                    }
                    value={setupGrid.grid.params[key]}
                    min={setting.min}
                    max={setting.max}
                    logarithmic={dial.scale === 'log'}
                    slider
                    disabled={disabled}
                    begin={() => beginGridParameter(key)}
                    end={endActivity}
                    change={(value) => changeGridParameter(key, value)}
                  />
                )
              );
            })}
          {scalar && !setupTarget && <small>This scene has no scalar group to set up.</small>}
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
