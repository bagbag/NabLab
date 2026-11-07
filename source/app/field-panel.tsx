import { maxAttackSeconds, maxHoldSeconds, maxMemorySeconds } from '../auto-threshold';
import { sourceFormulas, type CombineMethod } from '../field';
import { requestedAnalysisSamples, type ScalarOutputPolicy } from '../model/field-workspace';
import { Bounds, button, group, Numeric, option, select } from './control-fields';
import { panelModel, sameOutput, type FieldLookPanelProps } from './main-controls';

/** Field tab: the analysis grid, the combined output and the rest of the threshold policy. */
export function FieldPanel(props: FieldLookPanelProps) {
  const { workspace: w, onIntent: emit, outputs, rangeAvailability, aggregate, paintDataSamples } = props;
  const m = panelModel(props);
  const { mode, view, policy, effectivePolicy, busy } = m;
  const scalarAggregate = w.experiments.scalarAggregate;
  const selectedOutput = outputs.findIndex((choice) => sameOutput(choice.output, view.output));
  return (
    <section class='main-controls mc-panel' aria-label='Field settings' key={`field:${m.draftContext}`}>
      {group(
        'Field',
        'field',
        <div class='mc-field-row'>
          <Numeric
            label='Grid density'
            value={w.preferredAnalysisSamples}
            min={2}
            max={1024}
            integer
            disabled={busy}
            change={(samples) => emit({ kind: 'analysis-samples', samples })}
          />
          {mode === 'living' &&
            aggregate &&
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
              ['sum', 'mean', 'max', 'min', 'product', 'rss', 'subtract'].map((method) =>
                option(method, method),
              ),
              busy,
            )}
          {select(
            'Preview output',
            String(selectedOutput),
            (index) => {
              const choice = outputs[Number(index)];
              if (choice) {
                emit({ kind: 'select-output', output: choice.output });
              }
            },
            [
              selectedOutput < 0 &&
                option('-1', 'Current output', 'Current output is not in the supplied choices'),
              ...outputs.map((choice, index) => (
                <option
                  value={String(index)}
                  key={index}
                  disabled={!!choice.unavailableReason}
                  title={
                    choice.unavailableReason ??
                    sourceFormulas.find((formula) => formula.id === choice.formulaId)?.name
                  }
                >
                  {choice.label}
                </option>
              )),
            ],
            busy,
          )}
        </div>,
        w.analysisPresetOverride && (
          <small>
            {`Scene analysis override: ${requestedAnalysisSamples(w)}. Editing Grid density clears it.`}
          </small>
        ),
        selectedOutput >= 0 && outputs[selectedOutput].unavailableReason && (
          <small role='status'>{outputs[selectedOutput].unavailableReason}</small>
        ),
        mode === 'painted' && paintDataSamples !== undefined && (
          <Numeric
            label='Paint grid size'
            value={paintDataSamples - 1}
            min={1}
            max={1024}
            integer
            disabled={busy}
            change={(size) => emit({ kind: 'paint-grid-samples', samples: size + 1 })}
          />
        ),
      )}
      {view.kind === 'scalar' &&
        group(
          'Threshold policy',
          'policy',
          policy ? (
            <div class='mc-threshold'>
              {select(
                'Threshold range',
                policy.rangeMode,
                (rangeMode) => m.changePolicy({ rangeMode: rangeMode as ScalarOutputPolicy['rangeMode'] }),
                (
                  [
                    ['auto', 'Auto · useful range'],
                    ['full', 'Full source bounds'],
                    ['estimated', 'Estimated · typical motion'],
                    ['stress', 'Stress estimate'],
                    ['manual', 'Manual'],
                  ] as const
                ).map(([id, name]) => option(id, name, rangeAvailability(id, policy.output))),
                busy,
              )}
              {rangeAvailability(policy.rangeMode, policy.output) && (
                <small role='status'>{rangeAvailability(policy.rangeMode, policy.output)}</small>
              )}
              {select(
                'Auto rule',
                policy.autoRule,
                (autoRule) => m.changePolicy({ autoRule: autoRule as ScalarOutputPolicy['autoRule'] }),
                ['otsu', 'relative', 'zero'].map((rule) => option(rule, rule)),
                busy,
              )}
              {policy.autoRule === 'relative' && (
                <Numeric
                  label='Auto fraction'
                  value={policy.autoFraction}
                  min={0}
                  max={1}
                  disabled={busy}
                  change={(autoFraction) => m.changePolicy({ autoFraction })}
                />
              )}
              <Numeric
                label='Attack seconds'
                value={policy.attackSeconds}
                min={0}
                max={maxAttackSeconds}
                disabled={busy}
                change={(attackSeconds) => m.changePolicy({ attackSeconds })}
              />
              <Numeric
                label='Hold seconds'
                value={policy.holdSeconds}
                min={0}
                max={maxHoldSeconds}
                disabled={busy}
                change={(holdSeconds) => m.changePolicy({ holdSeconds })}
              />
              <Numeric
                label='Memory seconds'
                value={policy.memorySeconds}
                min={0}
                max={maxMemorySeconds}
                disabled={busy}
                change={(memorySeconds) => m.changePolicy({ memorySeconds })}
              />
              <Bounds
                label='Threshold bounds'
                value={effectivePolicy!.bounds}
                disabled={busy}
                change={(bounds) => emit({ kind: 'scalar-bounds', output: policy.output, bounds })}
              />
              <div class='mc-buttons'>
                {button(
                  'Fit current range',
                  () => emit({ kind: 'fit-threshold', output: policy.output }),
                  busy,
                )}
                {(policy.rangeMode === 'estimated' || policy.rangeMode === 'stress') &&
                  button(
                    'Re-estimate range',
                    () => emit({ kind: 'estimate-range', output: policy.output }),
                    busy || !!rangeAvailability(policy.rangeMode, policy.output),
                  )}
              </div>
              {select(
                'Ambiguous cells (Marching squares only)',
                policy.ambiguity,
                (ambiguity) => m.changePolicy({ ambiguity: ambiguity as ScalarOutputPolicy['ambiguity'] }),
                [
                  option('center', 'Center value'),
                  option('high', 'Connect high corners'),
                  option('low', 'Connect low corners'),
                ],
                busy,
              )}
            </div>
          ) : (
            <p role='status'>No accepted scalar policy for this output.</p>
          ),
        )}
    </section>
  );
}
