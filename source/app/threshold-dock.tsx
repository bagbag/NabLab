import { defaultBreathe } from '../model/field-workspace';
import { formatSampleValue } from '../visuals';
import { ContextPopover } from './context-popover';
import { check, Numeric } from './control-fields';
import { thresholdQuantityControl, ThresholdPolicyControls } from './field-panel';
import { panelModel, type FieldLookPanelProps } from './main-controls';

export type DiagnosticsProps = Readonly<{
  diagnostics: Readonly<{
    fps: number | 'idle' | null;
    timings?: string;
    status?: string;
  }>;
}>;

/** Threshold and Auto level: the quick controls that live in the dock over the stage. */
export function ThresholdDock(props: FieldLookPanelProps & { onOpenPolicy?: () => void }) {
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
      {props.onOpenPolicy && (
        <div class='mc-dock-heading'>
          <ContextPopover label='Threshold policy' tool={props.workspace.tool} anchor={<>Threshold ▾</>}>
            <ThresholdPolicyControls {...props} />
            <button
              type='button'
              onClick={(event) => {
                event.currentTarget.closest<HTMLElement>('[popover]')?.hidePopover();
                props.onOpenPolicy?.();
              }}
            >
              Open in X-ray
            </button>
          </ContextPopover>
          <span aria-hidden='true'>on</span>
          {thresholdQuantityControl(props, m, true)}
        </div>
      )}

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

export function DiagnosticsReadout({
  diagnostics,
  onOpenEngine,
}: Pick<DiagnosticsProps, 'diagnostics'> & { onOpenEngine?: () => void }) {
  const status =
    diagnostics.fps === 'idle'
      ? 'FPS idle'
      : diagnostics.fps === null || !Number.isFinite(diagnostics.fps)
        ? 'FPS unavailable'
        : `${diagnostics.fps.toFixed(1)} FPS`;
  const line = [status, diagnostics.status, diagnostics.timings].filter(Boolean).join(' · ');
  return (
    <div class='main-controls mc-diagnostics' role='status' aria-live='off' aria-label='Diagnostics'>
      {onOpenEngine ? (
        <button type='button' title={`Open Engine diagnostics · ${line}`} onClick={onOpenEngine}>
          {line}
        </button>
      ) : (
        line
      )}
    </div>
  );
}
