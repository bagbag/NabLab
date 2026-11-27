import type { ReadonlySignal } from '@preact/signals';
import { useCallback, useLayoutEffect, useRef } from 'preact/hooks';

import { sameCompositionValue, type ResolvedCompositionMotion } from '../composition';
import { motionSettingBounds } from '../field';
import { fitLook, layerOf, on } from '../looks';
import {
  desktopPresetFamilies,
  scalarDialRoles,
  scalarSetupBaseline,
  type DesktopShowPreset,
} from '../model/desktop-preset-catalogue';
import type { FieldGroupDefinition } from '../model/field-document';
import type { ScalarPolicy, WorkspaceView } from '../model/field-workspace';
import type { FieldLookPreview } from '../runtime/field-session';
import { Numeric, option, select } from './control-fields';
import type { MainControlsCallback } from './main-controls';

const { setups, dials } = desktopPresetFamilies.scalar;
const [, minActivity, maxActivity] = motionSettingBounds.find(([key]) => key === 'activity')!;

export function SceneOverview({
  scene,
  view,
  showPresets,
  visible,
  disabled,
  onPreview,
  onShow,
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
  const setup = setupTarget && memberMotion && scalarSetupBaseline(setupTarget, memberMotion);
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
      {scene.id === 'droplets' && (
        <div class='explorer-scene-setup' role='group' aria-label='Setup controls'>
          {setupTarget &&
            select(
              'Setup',
              setup?.edited ? '' : (setup?.id ?? ''),
              (id) => onIntent({ kind: 'setup-preset', id, object: setupTarget.id }),
              [
                option('', setup?.edited ? `${setup.label} · edited` : 'Choose Setup', 'Select a setup'),
                ...setups.map(({ id, label }) => option(id, label)),
              ],
              disabled,
            )}
          {setup && <small>{setup.hint}</small>}
          {setup?.edited && setupTarget && (
            <button
              type='button'
              aria-label={`Reset ${setup.label} setup`}
              title={setup.differences.join('\n')}
              disabled={disabled}
              onClick={() => onIntent({ kind: 'setup-preset', id: setup.id, object: setupTarget.id })}
            >
              ↺ {setup.label}
            </button>
          )}
          {!setupTarget && <small>This scene has no scalar group to set up.</small>}
          {dials.map((dial) => {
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
