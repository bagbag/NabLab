import type { CombineMethod } from '../field';
import { scalarCombineMethods } from '../model/field-document';
import { maxMirrors, symmetryTwinNames, type FieldSymmetry } from '../model/symmetry';
import { group, Numeric, option, select } from './control-fields';
import type { FieldLookPanelProps } from './main-controls';
import { combineNames } from './sources';

const mirrorLineNames: Readonly<Record<number, string>> = { 1: 'Mirror', 2: 'Quad', 6: 'Kaleido' };

export function ObjectSceneControls({
  workspace,
  onIntent: emit,
  aggregate,
  symmetry,
  paintDataSamples,
  busy,
}: Pick<
  FieldLookPanelProps,
  'workspace' | 'onIntent' | 'aggregate' | 'symmetry' | 'paintDataSamples' | 'busy'
>) {
  const mode = workspace.experiments.active;
  const scalarAggregate = workspace.experiments.scalarAggregate;
  return (
    <section class='main-controls mc-panel' aria-label='Scene objects settings'>
      {mode === 'living' &&
        group(
          'Scene',
          'object-scene',
          <div class='mc-field-row'>
            {aggregate &&
              scalarAggregate !== null &&
              select(
                'Combine',
                aggregate.method,
                (method) =>
                  emit({
                    kind: 'combine',
                    object: scalarAggregate,
                    method: method as CombineMethod,
                  }),
                scalarCombineMethods(aggregate.units).map((method) => option(method, combineNames[method])),
                busy,
              )}
            {select(
              'Mirror lines',
              String(symmetry?.mirrors ?? 0),
              (lines) =>
                emit({
                  kind: 'symmetry',
                  symmetry: Number(lines)
                    ? { mirrors: Number(lines), twins: symmetry?.twins ?? 'same' }
                    : null,
                }),
              Array.from({ length: maxMirrors + 1 }, (_, lines) =>
                option(
                  String(lines),
                  lines === 0
                    ? 'None'
                    : `${lines}${mirrorLineNames[lines] ? ` ${mirrorLineNames[lines]}` : ''}`,
                ),
              ),
              busy,
            )}
            {symmetry &&
              select(
                'Twins',
                symmetry.twins,
                (twins) =>
                  emit({
                    kind: 'symmetry',
                    symmetry: { ...symmetry, twins: twins as FieldSymmetry['twins'] },
                  }),
                Object.entries(symmetryTwinNames).map(([twins, name]) => option(twins, name)),
                busy,
              )}
          </div>,
        )}
      {mode === 'painted' &&
        paintDataSamples !== undefined &&
        group(
          'Paint · Brush',
          'paint-brush',
          <Numeric
            label='Paint grid size'
            value={paintDataSamples - 1}
            min={1}
            max={1024}
            integer
            disabled={busy}
            change={(size) => emit({ kind: 'paint-grid-samples', samples: size + 1 })}
          />,
        )}
    </section>
  );
}
