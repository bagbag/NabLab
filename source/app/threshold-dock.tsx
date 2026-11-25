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

/** Threshold and Auto level: the quick controls that live in the dock over the stage. */
export function ThresholdDock(props: FieldLookPanelProps) {
  const { onIntent: emit } = props;
  const m = panelModel(props);
  const { controlPolicy: policy, effectiveControlPolicy: effectivePolicy, busy } = m;
  if (!policy) {
    return null;
  }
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
      {check('Auto level', policy.autoThreshold, (autoThreshold) => m.changePolicy({ autoThreshold }), busy)}
      {check(
        'Breathe',
        !!policy.breathe,
        (on) => m.changePolicy({ breathe: on ? defaultBreathe : undefined }),
        busy,
        'Sweeps the drawn level around the threshold to show how the field is layered',
      )}
      {policy.breathe && m.capturedLevel !== undefined && (
        <small class='mc-explanation' aria-label='Breathing level'>
          {`Level ${formatSampleValue(m.capturedLevel, props.capturedUnit)}`}
        </small>
      )}
      <small
        class='mc-explanation mc-two-lines'
        aria-label={m.capturedRange ? 'Captured scalar statistics' : undefined}
      >
        {m.capturedRange || ' '}
      </small>
    </section>
  );
}

export function DiagnosticsReadout({ diagnostics }: Pick<DiagnosticsProps, 'diagnostics'>) {
  return (
    <div
      class='main-controls mc-diagnostics mc-two-lines'
      role='status'
      aria-live='off'
      aria-label='Diagnostics'
    >
      {diagnostics.fps === 'idle'
        ? 'FPS idle'
        : diagnostics.fps === null || !Number.isFinite(diagnostics.fps)
          ? 'FPS unavailable'
          : `${diagnostics.fps.toFixed(1)} FPS`}
      {diagnostics.status && ` · ${diagnostics.status}`}
      {diagnostics.timings && `\n${diagnostics.timings}`}
    </div>
  );
}
