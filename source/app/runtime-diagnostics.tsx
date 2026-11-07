import type { FieldSessionDiagnostics, FieldSessionWorkerTimings } from '../runtime/field-session';
import type { WebGpuProfilerSample } from '../runtime/webgpu-profiler';
import { formatSampleValue } from '../visuals';

import './runtime-diagnostics.css';

const stages: readonly [keyof Omit<FieldSessionWorkerTimings, 'basis' | 'mode'>, string][] = [
  ['planningMs', 'Prepare'],
  ['customMs', 'Custom JS'],
  ['inputMs', 'Inputs'],
  ['fieldMs', 'Field compute'],
  ['analysisMs', 'Auto / analysis'],
  ['flowMs', 'Flow'],
  ['observationCopyMs', 'Capture copies'],
];

const passNames: Readonly<Record<string, string>> = {
  'field.evaluate': 'Field compute',
  'query.reduce': 'Reduction',
  'query.histogram': 'Histogram',
  'query.auto': 'Auto',
  'query.observation': 'Observation',
  'query.recording': 'Recording',
  'flow.advance': 'Flow advance',
  'flow.reset': 'Flow reset',
  'flow.validation': 'Flow validation',
};
const viewPassNames: Readonly<Record<string, string>> = {
  policy: 'View policy',
  contours: 'Marching squares',
  particles: 'Particles',
  render: 'Render',
  bloom: 'Bloom',
  compose: 'Compose',
  overlays: 'Overlays',
};

function passName(label: string): string {
  if (passNames[label]) {
    return passNames[label];
  }
  const view = /^view\.(policy|contours|particles|render|bloom|compose|overlays)\.(.+)$/.exec(label);
  if (view) {
    const name = viewPassNames[view[1]];
    return `${name} · ${view[2]}`;
  }
  return label;
}

export function RuntimeDiagnostics({
  value,
  drawMs,
  readback,
  gpu,
}: {
  value: FieldSessionDiagnostics | undefined;
  /** The latest drawn frame's draw time; frames, not updates, carry it. */
  drawMs?: number | null;
  readback?: Readonly<{ kind: string; milliseconds: number; time: number }> | null;
  gpu?: Readonly<{
    supported: boolean | null;
    enabled: boolean;
    passes: readonly Readonly<{ label: string; milliseconds: number; sequence: number; time: number }>[];
    status: WebGpuProfilerSample | null;
    onToggle: (enabled: boolean) => void;
  }>;
}) {
  if (!value && !gpu) {
    return null;
  }
  const timings = value?.timings;
  // Every stage keeps its row (— when it didn't run in this update): stages come and go per update, and a
  // row appearing for one update shook the panel. Render is the latest drawn frame, so it comes last.
  const measured = [
    ...stages.map(([key, label]) => ({ label, ms: timings?.[key] })),
    { label: 'Render', ms: drawMs ?? undefined },
  ];
  return (
    <div class='runtime-diagnostics'>
      {value && (
        <>
          <span
            class='runtime-diagnostics-basis'
            title='Elapsed time of the update, including submission and validation waits. Render is the latest drawn frame and is not in Total.'
          >
            Worker wall
          </span>
          <dl aria-label='Worker timing breakdown'>
            {[{ label: 'Total', ms: value.updateMs }, ...measured].map(({ label, ms }) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{ms === undefined ? '—' : `${formatSampleValue(ms)} ms`}</dd>
              </div>
            ))}
          </dl>
        </>
      )}
      {!gpu && value?.gpuMs === undefined ? (
        <span class='runtime-diagnostics-gpu'>GPU time not captured</span>
      ) : !gpu && value?.gpuMs !== undefined ? (
        <span class='runtime-diagnostics-gpu'>GPU {formatSampleValue(value.gpuMs)} ms</span>
      ) : null}
      {readback && (
        <span title={`Latest captured ${readback.kind} read at t=${formatSampleValue(readback.time)}`}>
          Readback ({readback.kind}) <output>{formatSampleValue(readback.milliseconds)} ms</output>
        </span>
      )}
      {gpu && (
        <div class='runtime-diagnostics-gpu-panel'>
          <label>
            <input
              type='checkbox'
              checked={gpu.enabled}
              disabled={gpu.supported !== true}
              onChange={(event) => gpu.onToggle(event.currentTarget.checked)}
            />
            GPU profiling
          </label>
          {gpu.supported === false ? (
            <span>
              GPU timestamps unavailable here (Firefox's are unreliable: zeros, stale or neighbouring values,
              so it gets none)
            </span>
          ) : gpu.enabled ? (
            <>
              <span title='Latest completed measurements per pass; captures can belong to different frames. Combined render includes shading and enabled shader overlays.'>
                Latest GPU passes
              </span>
              {gpu.passes.length > 0 ? (
                <dl aria-label='Latest GPU pass timings'>
                  {gpu.passes.map((pass) => (
                    <div
                      key={pass.label}
                      title={`Captured at t=${formatSampleValue(pass.time)} · submission ${pass.sequence}`}
                    >
                      <dt>{passName(pass.label)}</dt>
                      <dd>{formatSampleValue(pass.milliseconds)} ms</dd>
                    </div>
                  ))}
                </dl>
              ) : (
                <span>Waiting for captured timings</span>
              )}
              {gpu.status?.droppedSamples ? <span>{gpu.status.droppedSamples} captures skipped</span> : null}
              {gpu.status?.droppedPasses ? (
                <span>{gpu.status.droppedPasses} passes unavailable in latest capture</span>
              ) : null}
              {gpu.status?.error && <span role='status'>Profiling: {gpu.status.error}</span>}
            </>
          ) : null}
        </div>
      )}
    </div>
  );
}
