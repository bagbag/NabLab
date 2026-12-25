import type { MainWorkspace } from '../model/field-workspace';
import { mutateAmountPercent } from '../model/scalar-remix';
import { isBadScene } from '../model/scene-catalog';
import { button, grouped, Numeric, option, select } from './control-fields';
import { DrawerMore } from './drawer-block';
import { mainSceneCatalog, type MainControlsCallback } from './main-controls';

/** Every scene, with the Bad ones in their own group at the end. */
const pickerScenes = [
  ...mainSceneCatalog.filter(({ id }) => !isBadScene(id)),
  ...mainSceneCatalog.filter(({ id }) => isBadScene(id)).map((scene) => ({ ...scene, group: 'Bad' })),
];

export type SceneLookControlsProps = Readonly<{
  workspace: MainWorkspace;
  onIntent: MainControlsCallback;
  busy?: boolean;
  canMutate?: boolean;
  mutateStatus?: string | null;
  hasOverview?: boolean;
  /** Mutate's Amount, in percent. */
  mutateAmount?: number;
}>;

/** Scene tab: scene and seed. */
export function SceneLookControls({
  workspace: w,
  onIntent: emit,
  busy = false,
  canMutate,
  mutateStatus,
  hasOverview = false,
  mutateAmount = mutateAmountPercent.default,
}: SceneLookControlsProps) {
  const { provenance } = w.viewState;
  const sceneId = provenance.kind === 'preset' ? provenance.id : '';
  const controls = (
    <div class='main-controls mc-scene-row'>
      {select(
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
          ...grouped(pickerScenes),
        ],
        busy,
      )}
      {provenance.kind === 'preset' && (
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
      {!hasOverview && button('Random scene', () => emit({ kind: 'random-scene' }), busy)}
      {canMutate !== undefined && button('Mutate', () => emit({ kind: 'mutate' }), busy || !canMutate)}
      {canMutate !== undefined && (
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
      {mutateStatus && (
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
