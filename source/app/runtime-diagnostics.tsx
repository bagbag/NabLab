import type { ReadonlySignal } from '@preact/signals';

import type { FieldSessionDiagnostics, FieldSessionUpdateTimings } from '../runtime/field-session';
import type { OutputReport } from '../runtime/webgpu-context';
import type { WebGpuProfilerSample } from '../runtime/webgpu-profiler';
import { formatSampleValue } from '../visuals';

import './runtime-diagnostics.css';

type Stage = keyof Omit<FieldSessionUpdateTimings, 'basis'>;
const stages: readonly [Stage, string][] = [
  ['planningMs', 'Prepare'],
  ['inputMs', 'Inputs'],
  ['fieldMs', 'Field compute'],
  ['analysisMs', 'Auto / analysis'],
  ['observationCopyMs', 'Capture copies'],
];

const passNames: Readonly<Record<string, string>> = {
  'grid.steps': 'Grid steps',
  'field.evaluate': 'Field compute',
  'query.reduce': 'Reduction',
  'query.histogram': 'Histogram',
  'query.auto': 'Auto',
  'query.observation': 'Observation',
  'query.recording': 'Recording',
};
const viewPassNames: Readonly<Record<string, string>> = {
  policy: 'View policy',
  contours: 'Marching squares',
  rings: 'Offset rings',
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
  const view = /^view\.(policy|contours|rings|particles|render|bloom|compose|overlays)\.(.+)$/.exec(label);
  if (view) {
    const name = viewPassNames[view[1]];
    return `${name} · ${view[2]}`;
  }
  return label;
}

/** What the canvas is configured as. It does not claim the display shows HDR; only a person on one can judge that. */
function describeOutput(output: OutputReport): string {
  const config = `${output.format} · ${output.colorSpace === 'srgb' ? 'sRGB' : 'display-p3'} · ${output.toneMapping} tone mapping`;
  return output.requested === 'sdr'
    ? `Output SDR · ${config}`
    : output.unavailable
      ? `Output HDR unavailable, this browser rejects a float16 canvas · ${config}`
      : `Output HDR configured · ${config}`;
}

type Readback = Readonly<{ kind: string; milliseconds: number; time: number }>;

function ReadbackTiming({ latest }: { latest: ReadonlySignal<Readback | null> }) {
  const readback = latest.value;
  return readback ? (
    <span title={`Latest captured ${readback.kind} read at t=${formatSampleValue(readback.time)}`}>
      Readback ({readback.kind}) <output>{formatSampleValue(readback.milliseconds)} ms</output>
    </span>
  ) : null;
}

export function RuntimeDiagnostics({
  value,
  drawMs,
  average,
  readback,
  gpu,
  output,
}: {
  value: FieldSessionDiagnostics | undefined;
  /** How the canvas is configured, from the session's output events. */
  output?: OutputReport;
  /** The latest drawn frame's draw time; frames, not updates, carry it. */
  drawMs?: number | null;
  /** The controller's mean over its 2-second window, a stage that did not run counting 0. */
  average: Readonly<{ updateMs: number | null; stages: Readonly<Partial<Record<Stage, number>>> }>;
  readback?: ReadonlySignal<Readback | null>;
  gpu?: Readonly<{
    supported: boolean | null;
    /** The context holds timestamps back because this browser's are unreliable (Firefox); otherwise the adapter lacks them. */
    withheld?: boolean;
    enabled: boolean;
    passes: readonly Readonly<{ label: string; milliseconds: number; sequence: number; time: number }>[];
    status: WebGpuProfilerSample | null;
    onToggle: (enabled: boolean) => void;
  }>;
}) {
  if (!value && !gpu) {
    return null;
  }
  // Every stage keeps its row (— when it didn't run in the window): stages come and go per update, and a
  // row appearing for one update shook the panel. Render is the latest drawn frame, not part of the update.
  const updateRows = [
    { label: 'Total', ms: average.updateMs ?? undefined },
    ...stages.map(([key, label]) => ({ label, ms: average.stages[key] })),
  ];
  const rows = (items: readonly { label: string; ms: number | undefined }[]) =>
    items.map(({ label, ms }) => (
      <div key={label}>
        <dt>{label}</dt>
        <dd>{ms === undefined ? '—' : `${formatSampleValue(ms)} ms`}</dd>
      </div>
    ));
  return (
    <div class='runtime-diagnostics'>
      {value && (
        <>
          <span
            class='runtime-diagnostics-basis'
            title='Elapsed time of the update, including submission and validation waits. Averaged over the 2 seconds up to the latest update; a stage that did not run in an update counts 0.'
          >
            Update time
          </span>
          <dl aria-label='Update time breakdown'>{rows(updateRows)}</dl>
          <span
            class='runtime-diagnostics-basis'
            title='The latest drawn frame; not part of the update time.'
          >
            Frame
          </span>
          <dl aria-label='Frame timing'>{rows([{ label: 'Render', ms: drawMs ?? undefined }])}</dl>
        </>
      )}
      {output && (
        <span class='runtime-diagnostics-gpu' role='status' aria-label='Output configuration'>
          {describeOutput(output)}
        </span>
      )}
      {!gpu && value?.gpuMs === undefined ? (
        <span class='runtime-diagnostics-gpu'>GPU time not captured</span>
      ) : !gpu && value?.gpuMs !== undefined ? (
        <span class='runtime-diagnostics-gpu'>GPU {formatSampleValue(value.gpuMs)} ms</span>
      ) : null}
      {readback && <ReadbackTiming latest={readback} />}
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
              {gpu.withheld
                ? 'GPU timestamps unreliable in Firefox (zeros, stale or neighbouring values), so none are shown'
                : 'GPU timestamps unavailable here'}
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
