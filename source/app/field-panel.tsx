import { maxAttackSeconds, maxHoldSeconds, maxMemorySeconds } from '../auto-threshold';
import { sourceFormulas, type CombineMethod } from '../field';
import { scalarCombineMethods } from '../model/field-document';
import { atReferencePhase, referencePhaseOf } from '../model/field-output';
import { breathePeriodRange, viewSamples, type ScalarPolicy } from '../model/field-workspace';
import { maxMirrors, symmetryTwinNames, type FieldSymmetry } from '../model/symmetry';
import { Bounds, button, group, Numeric, option, select } from './control-fields';
import { panelModel, sameOutput, type FieldLookPanelProps } from './main-controls';
import { combineNames } from './sources';

const mirrorLineNames: Readonly<Record<number, string>> = { 1: 'Mirror', 2: 'Quad', 6: 'Kaleido' };

/** Field tab: the analysis grid, the combined output and the rest of the threshold policy. */
export function FieldPanel(props: FieldLookPanelProps) {
  const {
    workspace: w,
    onIntent: emit,
    outputs,
    rangeAvailability,
    aggregate,
    symmetry,
    paintDataSamples,
    drawnSamples,
  } = props;
  const m = panelModel(props);
  const { mode, view, policy, effectivePolicy, busy, targets: views } = m;
  const scalarOutput = m.scalarShown?.binding.output;
  const scalarAggregate = w.experiments.scalarAggregate;
  const asked = viewSamples(w, m.shown),
    drawn = drawnSamples?.get(m.shown.id);
  // The signed amplitude choice stands for every reference phase, which has its own control.
  const referencePhase = referencePhaseOf(view.output),
    choiceOutput = atReferencePhase(view.output, 0);
  const selectedOutput = outputs.findIndex((choice) => sameOutput(choice.output, choiceOutput));
  return (
    <section class='main-controls mc-panel' aria-label='Field settings' key={`field:${m.draftContext}`}>
      {group(
        'Field',
        'field',
        <div class='mc-field-row'>
          <Numeric
            label='Grid density'
            value={m.shown.samples}
            min={2}
            max={1024}
            integer
            disabled={busy}
            change={(samples) => emit({ kind: 'analysis-samples', views, samples })}
            note={drawn !== undefined && drawn < asked ? `(drawn at ${drawn})` : undefined}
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
              scalarCombineMethods(aggregate.units).map((method) => option(method, combineNames[method])),
              busy,
            )}
          {mode === 'living' &&
            select(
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
          {mode === 'living' &&
            symmetry &&
            select(
              'Twins',
              symmetry.twins,
              (twins) =>
                emit({ kind: 'symmetry', symmetry: { ...symmetry, twins: twins as FieldSymmetry['twins'] } }),
              Object.entries(symmetryTwinNames).map(([twins, name]) => option(twins, name)),
              busy,
            )}
          {select(
            'Preview output',
            String(selectedOutput),
            (index) => {
              const choice = outputs[Number(index)];
              if (choice) {
                emit({ kind: 'select-output', views, output: choice.output });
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
        referencePhase !== undefined && (
          <Numeric
            label='Reference phase (rad)'
            value={referencePhase}
            min={0}
            max={2 * Math.PI}
            slider
            disabled={busy}
            change={(referencePhase) => emit({ kind: 'reference-phase', views, referencePhase })}
          />
        ),
        mode === 'living' && symmetry && (
          <small>
            Mirrors not drawn yet: grids, their medium inputs and emitters driving them, and operands read
            through density, phase, signed amplitude or speed or under an incoherent-density group. A source
            read on its own (the root, or one source in Preview output) is mirrored. Under Alternating, shape
            distances keep their sign.
          </small>
        ),
        w.analysisPresetOverride && (
          <small>
            {`Scene analysis override: ${w.analysisPresetOverride.samples}. Editing Grid density clears it for every view.`}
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
                (rangeMode) => m.changePolicy({ rangeMode: rangeMode as ScalarPolicy['rangeMode'] }),
                (
                  [
                    ['auto', 'Auto · useful range'],
                    ['full', 'Full source bounds'],
                    ['estimated', 'Estimated · typical motion'],
                    ['stress', 'Stress estimate'],
                    ['manual', 'Manual'],
                  ] as const
                ).map(([id, name]) => option(id, name, rangeAvailability(id, scalarOutput!))),
                busy,
              )}
              {rangeAvailability(policy.rangeMode, scalarOutput!) && (
                <small role='status'>{rangeAvailability(policy.rangeMode, scalarOutput!)}</small>
              )}
              {select(
                'Auto rule',
                policy.autoRule,
                (autoRule) => m.changePolicy({ autoRule: autoRule as ScalarPolicy['autoRule'] }),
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
              {policy.breathe && (
                <>
                  <Numeric
                    label='Breathe amount'
                    value={policy.breathe.amount}
                    min={0}
                    max={1}
                    disabled={busy}
                    change={(amount) => m.changePolicy({ breathe: { ...policy.breathe!, amount } })}
                  />
                  <Numeric
                    label='Breathe period (s)'
                    value={policy.breathe.period}
                    min={breathePeriodRange.min}
                    max={breathePeriodRange.max}
                    disabled={busy}
                    change={(period) => m.changePolicy({ breathe: { ...policy.breathe!, period } })}
                  />
                </>
              )}
              <Bounds
                label='Threshold bounds'
                value={effectivePolicy!.bounds}
                disabled={busy}
                change={(bounds) => emit({ kind: 'scalar-bounds', views, bounds })}
              />
              <div class='mc-buttons'>
                {button('Fit current range', () => emit({ kind: 'fit-threshold', views }), busy)}
                {(policy.rangeMode === 'estimated' || policy.rangeMode === 'stress') &&
                  button(
                    'Re-estimate range',
                    () => emit({ kind: 'estimate-range', views }),
                    busy || !!rangeAvailability(policy.rangeMode, scalarOutput!),
                  )}
              </div>
              {select(
                'Ambiguous cells (Marching squares only)',
                policy.ambiguity,
                (ambiguity) => m.changePolicy({ ambiguity: ambiguity as ScalarPolicy['ambiguity'] }),
                [
                  option('center', 'Center value'),
                  option('high', 'Connect high corners'),
                  option('low', 'Connect low corners'),
                  option('decider', 'Asymptotic decider'),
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
