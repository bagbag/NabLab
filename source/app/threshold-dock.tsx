import { defaultBreathe } from '../model/field-workspace';
import { formatSampleValue } from '../visuals';
import { check, Numeric } from './control-fields';
import { panelModel, type FieldLookPanelProps } from './main-controls';

export type DiagnosticsProps = Readonly<{
  diagnostics: Readonly<{
    fps: number | 'idle' | null;
    timings?: string;
    status?: string;
  }>;
}>;

/** Threshold and Auto level: the quick controls that open the Measure panel. */
export function ThresholdDock(props: FieldLookPanelProps) {
  const { onIntent: emit } = props;
  const m = panelModel(props);
  const { controlPolicy: policy, effectiveControlPolicy: effectivePolicy, busy } = m;
  if (!policy) {
    return null;
  }
  const captured = m.capturedControls,
    statistics = captured?.statistics,
    unit = captured && props.outputUnits?.(captured.identity.output);
  const observed =
    captured && statistics
      ? statistics.available &&
        statistics.validCount > 0 &&
        statistics.min !== undefined &&
        statistics.max !== undefined &&
        Number.isFinite(statistics.min) &&
        Number.isFinite(statistics.max)
        ? `Observed ${formatSampleValue(statistics.min, unit)}–${formatSampleValue(statistics.max, unit)}
${statistics.validCount.toLocaleString()} samples · t=${formatSampleValue(captured.identity.time)}`
        : `No valid samples · t=${formatSampleValue(captured.identity.time)}`
      : '';
  return (
    <section class='main-controls mc-dock-threshold' aria-label='Threshold' key={`dock:${m.draftContext}`}>
      <Numeric
        label='Threshold'
        value={effectivePolicy!.threshold}
        min={effectivePolicy!.bounds.min}
        max={effectivePolicy!.bounds.max}
        disabled={busy}
        slider
        change={(threshold) =>
          emit({
            kind: 'scalar-threshold',
            views: m.targets,
            threshold,
            ...(m.policyExplicit && m.policyOutput ? { quantity: m.policyOutput } : {}),
          })
        }
      />
      <div class='mc-dock-toggles'>
        {check(
          'Auto level',
          policy.autoThreshold,
          (autoThreshold) => m.changePolicy({ autoThreshold }),
          busy,
        )}
        {check(
          'Breathe',
          !!policy.breathe,
          (on) => m.changePolicy({ breathe: on ? defaultBreathe : undefined }),
          busy,
          'Sweeps the drawn level around the threshold to show how the field is layered',
        )}
      </div>
      {policy.breathe && captured?.level !== undefined && (
        <small class='mc-explanation' aria-label='Breathing level'>
          {`Level ${formatSampleValue(captured.level, unit)}`}
        </small>
      )}
      <small
        class='mc-explanation mc-two-lines'
        aria-label={observed ? 'Captured scalar statistics' : undefined}
      >
        {observed || ' '}
      </small>
    </section>
  );
}

export function DiagnosticsReadout({ diagnostics }: DiagnosticsProps) {
  const status =
    diagnostics.fps === 'idle'
      ? 'FPS idle'
      : diagnostics.fps === null || !Number.isFinite(diagnostics.fps)
        ? 'FPS unavailable'
        : `${diagnostics.fps.toFixed(1)} FPS`;
  return (
    <div class='main-controls mc-diagnostics' role='status' aria-live='off' aria-label='Diagnostics'>
      {[status, diagnostics.status, diagnostics.timings].filter(Boolean).join(' · ')}
    </div>
  );
}
