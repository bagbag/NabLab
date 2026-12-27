import type { ComponentChildren } from 'preact';

import { fitLook, lookPresets } from '../looks';
import { openingPresetId, type DesktopShowPreset } from '../model/desktop-preset-catalogue';
import type { WorkspaceView } from '../model/field-workspace';
import type { FieldLookPreview } from '../runtime/field-session';
import { DrawerBlock } from './drawer-block';
import { appliedLookPreset, lookDifferences } from './look-preset-differences';
import type { MainControlsCallback } from './main-controls';
import { PresetChoices, type PresetChoice } from './preset-choices';

type Target = Readonly<{ view: WorkspaceView; letter: string; presets: readonly DesktopShowPreset[] }>;
export type GlobalPreset = DesktopShowPreset & Readonly<{ group: string; unavailable?: boolean }>;

export function ViewPresetPicker({
  targets,
  globals,
  disabled,
  drawer,
  compact,
  tight,
  children,
  canRestore,
  onPreview,
  onIntent,
}: Readonly<{
  targets: readonly Target[];
  globals: readonly GlobalPreset[];
  disabled: boolean;
  drawer?: boolean;
  /** Only the scene's own presets: the global ones stay in the drawer. */
  compact?: boolean;
  /** Too little room for a row of buttons: a list that opens. */
  tight?: boolean;
  children?: ComponentChildren;
  canRestore: boolean;
  onPreview?: (preview?: FieldLookPreview) => void;
  onIntent: MainControlsCallback;
}>) {
  const views = targets.map(({ view }) => view.id);
  const common = (targets[0]?.presets ?? []).filter(({ key }) =>
    targets.every(({ presets }) => presets.some((preset) => preset.key === key)),
  );
  const leadsBack = common.some(({ opening }) => opening);
  const states = targets.map(({ view, presets, letter }) => {
    const baseline = appliedLookPreset(view, presets, globals);
    const difference = baseline
      ? lookDifferences(fitLook(baseline.look, view.subject), view.look, view.subject)
      : [];
    const name = baseline?.label ?? lookPresets.find(({ id }) => id === view.lookId)?.name ?? 'Custom look';
    return { view, letter, baseline, difference, name };
  });
  const first = states[0];
  const mixed = states.some(
    ({ view }) =>
      (view.showPresetId ?? view.lookId) !== (first.view.showPresetId ?? first.view.lookId) ||
      lookDifferences(first.view.look, view.look, first.view.subject, view.subject).length > 0,
  );
  const edited = states.some(({ difference }) => difference.length > 0);
  const active = !mixed && !edited ? first?.baseline?.key : undefined;
  const globalOrigin = globals.find(({ key }) => key === first?.baseline?.key);
  const summary = mixed ? 'Mixed' : (first?.name ?? 'Custom look');
  const details = mixed
    ? states.map(
        ({ letter, name, difference }) => `View ${letter} · ${name}${difference.length ? ' · edited' : ''}`,
      )
    : states.flatMap(({ letter, difference }) =>
        states.length === 1 ? difference : difference.map((text) => `View ${letter} · ${text}`),
      );
  const choice = ({ key, label, hint }: DesktopShowPreset): PresetChoice => ({
    value: key,
    label,
    title: hint,
  });
  const preview = (key?: string) => {
    if (key === undefined) {
      onPreview?.();
      return;
    }
    const global = globals.find((preset) => preset.key === key);
    const looks = new Map(
      targets.flatMap(({ view, presets }) => {
        const preset = global ?? presets.find((item) => item.key === key);
        return preset ? [[view.id, preset.look] as const] : [];
      }),
    );
    onPreview?.(looks.size ? { looks } : undefined);
  };
  const pick = (key: string) => {
    const global = globals.find((preset) => preset.key === key);
    onIntent(global ? { kind: 'look', views, id: global.id } : { kind: 'show-preset', views, id: key });
  };
  const label = (
    <small
      class='explorer-preset-summary'
      title={details.join('\n') || undefined}
      tabIndex={!drawer && details.length ? 0 : undefined}
    >
      {summary}
      {!mixed && edited ? ' · edited' : ''}
    </small>
  );
  const list = compact && tight;
  // A single look that is already shown leaves nothing to choose.
  const lone = compact && common.length === 1 && active === common[0].key && !canRestore;
  const choices = (
    <>
      {!lone && (
        <>
          {compact && !list && <span>Show</span>}
          <PresetChoices
            label={list ? 'Show as' : 'Show presets'}
            list={list || undefined}
            choices={common.map(choice)}
            active={active}
            disabled={disabled}
            preview={preview}
            pick={pick}
          >
            {!mixed && edited && first?.baseline && (
              <button
                type='button'
                aria-label={`Reset ${first.name} preset`}
                title={details.join('\n')}
                disabled={disabled || globalOrigin?.unavailable}
                onClick={() => pick(first.baseline!.key)}
              >
                ↺
              </button>
            )}
            {canRestore && (
              <button
                type='button'
                disabled={disabled}
                onClick={() => onIntent({ kind: 'restore-look', views })}
              >
                Your look
              </button>
            )}
          </PresetChoices>
        </>
      )}
      {compact && (
        <p class='explorer-show-hint'>
          {first?.baseline?.hint ?? 'Pick one to see the scene in another way.'}
        </p>
      )}
      {!compact && globals.length > 0 && (
        <details class='explorer-other-presets'>
          <summary>Other presets</summary>
          <PresetChoices
            label='Global Look presets'
            choices={globals
              .filter(({ key, unavailable }) => !unavailable && !(key === openingPresetId && leadsBack))
              .map((preset) => ({ ...choice(preset), group: preset.group }))}
            active={active}
            disabled={disabled}
            preview={preview}
            pick={pick}
          />
        </details>
      )}
      {children}
    </>
  );
  return drawer ? (
    <DrawerBlock title='Preset' name='preset' summary={label} onCollapse={onPreview}>
      {choices}
    </DrawerBlock>
  ) : (
    <>
      {!compact && (globalOrigin || mixed || edited) && label}
      {choices}
    </>
  );
}
