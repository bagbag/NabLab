import { lookPresets } from '../looks';
import type { MainWorkspace } from '../model/field-workspace';
import { button, check, grouped, Numeric, option, select } from './control-fields';
import {
  mainSceneCatalog,
  selectedViews,
  type MainControlsAvailability,
  type MainControlsCallback,
} from './main-controls';

export type SceneLookControlsProps = Readonly<{
  workspace: MainWorkspace;
  /** The selected views: a Look pick replaces each one's Look, and the picker shows the first. */
  views: readonly number[];
  onIntent: MainControlsCallback;
  lookAvailability: MainControlsAvailability;
  paintPatterns: readonly Readonly<{ id: string; name: string }>[];
  busy?: boolean;
  canRemix?: boolean;
  remixStatus?: string | null;
}>;

/** Scene tab: Field mode, scene, seed, Look preset. */
export function SceneLookControls({
  workspace: w,
  views,
  onIntent: emit,
  lookAvailability,
  paintPatterns,
  busy = false,
  canRemix,
  remixStatus,
}: SceneLookControlsProps) {
  const mode = w.experiments.active,
    retained = w.modes[mode],
    provenance = retained.provenance,
    shown = selectedViews(w, views)[0] ?? retained.views[0];
  const sceneId = provenance.kind === 'preset' ? provenance.id : '';
  const selectedReason = lookAvailability(shown.lookId);
  return (
    <div class='main-controls mc-scene-row'>
      {select(
        'Field',
        mode,
        (value) => emit({ kind: 'experiment', mode: value as 'painted' | 'living' }),
        [option('living', 'Living'), option('painted', 'Painted')],
        busy,
      )}
      {mode === 'living'
        ? select(
            'Scene',
            sceneId,
            (id) => emit({ kind: 'scene', id }),
            [
              provenance.kind === 'authored' &&
                option(
                  '',
                  provenance.origin === 'imported' ? 'Imported setup' : 'Authored setup',
                  'Choose a catalog scene to replace this setup',
                ),
              ...grouped(mainSceneCatalog),
            ],
            busy,
          )
        : select(
            'Starting pattern',
            w.modes.painted.preset,
            (id) => emit({ kind: 'paint-pattern', id }),
            paintPatterns.map((item) => option(item.id, item.name)),
            busy,
          )}
      {mode === 'living' && provenance.kind === 'preset' && (
        <Numeric
          key={provenance.id}
          label='Scene seed'
          value={provenance.seed}
          min={0}
          max={0xffffffff}
          integer
          disabled={busy}
          change={(seed) => emit({ kind: 'scene-seed', seed })}
        />
      )}
      {mode === 'living' && button('Random scene', () => emit({ kind: 'random-scene' }), busy)}
      {mode === 'living' &&
        canRemix !== undefined &&
        button('Remix', () => emit({ kind: 'remix' }), busy || !canRemix)}
      {mode === 'living' && remixStatus && (
        <small class='mc-explanation' role='status'>
          {remixStatus}
        </small>
      )}
      {select(
        'Look',
        shown.lookId,
        (id) => emit({ kind: 'look', views, id }),
        [
          ...grouped(lookPresets, lookAvailability),
          !lookPresets.some((item) => item.id === shown.lookId) &&
            option(shown.lookId, 'Custom look', 'Current customized appearance'),
        ],
        busy,
      )}
      {check('Keep current look', w.keepCurrentLook, (value) => emit({ kind: 'keep-look', value }), busy)}
      {selectedReason && (
        <small class='mc-explanation' role='status'>
          {selectedReason}
        </small>
      )}
    </div>
  );
}
