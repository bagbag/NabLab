import { maxAttackSeconds, maxHoldSeconds, maxMemorySeconds } from '../auto-threshold';
import { fieldRefKey } from '../model/field-output';
import {
  breathePeriodRange,
  thresholdChoices,
  viewSamples,
  type ScalarPolicy,
} from '../model/field-workspace';
import { Bounds, button, group, Numeric, option, select } from './control-fields';
import { DrawerHelp, DrawerMore } from './drawer-block';
import { panelModel, quantityLabel, type FieldLookPanelProps } from './main-controls';
import { FieldHistogram } from './xray-panels';

export function FieldPanel(props: FieldLookPanelProps) {
  const { workspace: w, onIntent: emit, drawnSamples } = props;
  const m = panelModel(props);
  const { busy, targets: views } = m;
  const asked = viewSamples(w, m.shown),
    drawn = drawnSamples?.get(m.shown.id);
  return (
    <section class='main-controls mc-panel' aria-label='Field settings' key={`field:${m.draftContext}`}>
      {group(
        'Analysis',
        'analysis',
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
        </div>,
        w.analysisPresetOverride && (
          <small>
            {`Scene analysis override: ${w.analysisPresetOverride.samples}. Editing Grid density clears it for every view.`}
          </small>
        ),
      )}
      <ThresholdPolicyControls {...props} />
    </section>
  );
}

export function thresholdQuantityControl(
  props: FieldLookPanelProps,
  model: ReturnType<typeof panelModel>,
  showSingle = false,
) {
  const { busy, policyView, policyOutput } = model;
  if (!policyOutput) {
    return null;
  }
  const label = (ref: typeof policyOutput) => quantityLabel(props.outputs, policyView.subject, ref);
  const choices = thresholdChoices(policyView, props.outputAvailable);
  if (choices.length <= 1) {
    return showSingle ? <span class='mc-dock-quantity-label'>{label(policyOutput)}</span> : null;
  }
  return select(
    'Threshold quantity',
    fieldRefKey(policyOutput),
    (key) => {
      const output = choices.find((ref) => fieldRefKey(ref) === key);
      if (output) {
        props.onIntent({ kind: 'threshold-quantity', views: [policyView.id], quantity: output });
      }
    },
    choices.map((ref) => option(fieldRefKey(ref), label(ref))),
    busy,
  );
}

export function ThresholdPolicyControls(props: FieldLookPanelProps) {
  const { onIntent: emit, rangeAvailability } = props;
  const m = panelModel(props);
  const { busy, targets: views } = m;
  const policy = m.controlPolicy;
  const effectivePolicy = m.effectiveControlPolicy;
  const scalarOutput = m.policyOutput;
  if (!scalarOutput) {
    return null;
  }
  const fitRangeReason =
    props.fitCurrentRangeUnavailable?.(m.policyExplicit ? scalarOutput : undefined) ?? null;
  return group(
    'Threshold policy',
    'policy',
    <>
      {thresholdQuantityControl(props, m)}
      <p class='mc-hint' role='note'>
        {m.policyExplicit
          ? `Edits ${quantityLabel(props.outputs, m.policyView.subject, scalarOutput)} on selected views that draw it.`
          : `Edits each selected view's subject quantity.`}
      </p>
    </>,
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
          [
            ['otsu', 'Otsu'],
            ['relative', 'Relative'],
            ['zero', 'Zero'],
          ].map(([id, name]) => (
            <option value={id} key={id} title={id}>
              {name}
            </option>
          )),
          busy,
        )}
        <DrawerHelp topic='Otsu'>
          <p>Otsu sets the threshold where the field values split most clearly into two groups.</p>
          {policy.autoThreshold && policy.autoRule === 'otsu' && (
            <FieldHistogram {...props} unit={props.capturedUnit} />
          )}
        </DrawerHelp>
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
        <DrawerMore
          name='policy'
          count={
            6 +
            (policy.breathe ? 2 : 0) +
            Number(policy.rangeMode === 'estimated' || policy.rangeMode === 'stress')
          }
        >
          <DrawerHelp topic='Attack, Hold and Memory'>
            <p>
              Attack controls how quickly Auto responds. Hold keeps a new range extreme before it relaxes.
              Memory controls how long earlier observations influence Auto.
            </p>
          </DrawerHelp>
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
            change={(bounds) =>
              emit({
                kind: 'scalar-bounds',
                views,
                bounds,
                ...(m.policyExplicit && scalarOutput ? { quantity: scalarOutput } : {}),
              })
            }
          />
          <div class='mc-buttons'>
            {button(
              'Fit current range',
              () =>
                emit({
                  kind: 'fit-threshold',
                  views,
                  ...(m.policyExplicit && scalarOutput ? { quantity: scalarOutput } : {}),
                }),
              busy || fitRangeReason !== null,
            )}
            {fitRangeReason && <small role='status'>{fitRangeReason}</small>}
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
        </DrawerMore>
      </div>
    ) : (
      <p role='status'>No accepted scalar policy for this output.</p>
    ),
  );
}
