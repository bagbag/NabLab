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
  const { policy, effectivePolicy, busy } = m;
  if (m.view.kind !== 'scalar' || !policy) {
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
        change={(threshold) => emit({ kind: 'scalar-threshold', output: policy.output, threshold })}
      />
      {check('Auto level', policy.autoThreshold, (autoThreshold) => m.changePolicy({ autoThreshold }), busy)}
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
