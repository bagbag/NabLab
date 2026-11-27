import type { MainWorkspace } from '../model/field-workspace';
import { mutateAmountPercent } from '../model/scalar-remix';
import { button, grouped, Numeric, option, select } from './control-fields';
import { DrawerMore } from './drawer-block';
import { mainSceneCatalog, type MainControlsCallback } from './main-controls';

export type SceneLookControlsProps = Readonly<{
  workspace: MainWorkspace;
  onIntent: MainControlsCallback;
  paintPatterns: readonly Readonly<{ id: string; name: string }>[];
  busy?: boolean;
  canMutate?: boolean;
  mutateStatus?: string | null;
  hasOverview?: boolean;
  /** Mutate's Amount, in percent. */
  mutateAmount?: number;
}>;

/** Scene tab: Field mode, scene and seed. */
export function SceneLookControls({
  workspace: w,
  onIntent: emit,
  paintPatterns,
  busy = false,
  canMutate,
  mutateStatus,
  hasOverview = false,
  mutateAmount = mutateAmountPercent.default,
}: SceneLookControlsProps) {
  const mode = w.experiments.active,
    retained = w.modes[mode],
    provenance = retained.provenance;
  const sceneId = provenance.kind === 'preset' ? provenance.id : '';
  const controls = (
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
          step={1}
          disabled={busy}
          change={(seed) => emit({ kind: 'scene-seed', seed })}
        />
      )}
      {mode === 'living' &&
        !hasOverview &&
        button('Random scene', () => emit({ kind: 'random-scene' }), busy)}
      {mode === 'living' &&
        canMutate !== undefined &&
        button('Mutate', () => emit({ kind: 'mutate' }), busy || !canMutate)}
      {mode === 'living' && canMutate !== undefined && (
        <Numeric
          label='Amount'
          note='%'
          value={mutateAmount}
          min={mutateAmountPercent.min}
          max={mutateAmountPercent.max}
          step={5}
          slider
          disabled={busy}
          change={(percent) => emit({ kind: 'mutate-amount', percent })}
        />
      )}
      {mode === 'living' && mutateStatus && (
        <small class='mc-explanation' role='status'>
          {mutateStatus}
        </small>
      )}
    </div>
  );
  return hasOverview ? (
    <DrawerMore name='scene-details' count={canMutate === undefined ? 3 : 5}>
      {controls}
    </DrawerMore>
  ) : (
    controls
  );
}
