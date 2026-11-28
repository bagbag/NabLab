import type { Look, LookPatch } from '../looks';
import type { WorkspaceView } from '../model/field-workspace';
import { selectedViews, type FieldLookPanelProps } from './main-controls';

/** A shared control reads each target and restores only the preset-owned setting it displays. */
export function lookPresetNumbers(panel: FieldLookPanelProps) {
  const targets = selectedViews(panel.workspace, panel.views).map((view) => ({
    view,
    preset: panel.presetLookFor?.(view),
  }));
  return <Owner>(
    owner: (look: Look) => Owner | undefined,
    read: (owner: Owner) => number | undefined,
    fallback: number | ((view: WorkspaceView, owner: Owner) => number),
    patch: (value: number | undefined, current: Owner) => LookPatch,
  ) => {
    const values = targets.flatMap(({ view, preset }) => {
      const current = owner(view.look);
      if (!current) {
        return [];
      }
      const valueOf = (setting: Owner) =>
        read(setting) ?? (typeof fallback === 'function' ? fallback(view, setting) : fallback);
      const value = valueOf(current);
      const baseline = preset && owner(preset);
      return [
        {
          value,
          reset:
            baseline && valueOf(baseline) !== value
              ? { view: view.id, changes: patch(read(baseline), current) }
              : undefined,
        },
      ];
    });
    const byView = values.flatMap(({ reset }) => (reset ? [reset] : []));
    return {
      mixed: values.some(({ value }) => value !== values[0].value),
      presetReset: byView.length ? () => panel.onIntent({ kind: 'reset-look-setting', byView }) : undefined,
    };
  };
}
