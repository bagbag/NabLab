import { h, render } from 'preact';
import { afterEach, expect, test } from 'vite-plus/test';

import { RuntimeDiagnostics } from '../../app/runtime-diagnostics';
import type { FieldSessionDiagnostics } from '../../runtime/field-session';
import type { OutputReport } from '../../runtime/webgpu-context';

const noAverage = { updateMs: null, stages: {} };
let host: HTMLDivElement | undefined;
afterEach(() => host?.remove());

test('update stages retain their measured values without claiming GPU time or adding nested totals', () => {
  host = document.createElement('div');
  document.body.append(host);
  const diagnostics: FieldSessionDiagnostics = {
    updateMs: 4.123456,
    timings: { basis: 'update-wall', fieldMs: 0.312345, analysisMs: 0.4 },
    parameterUploadBytes: 0,
    inputUploadBytes: 0,
    readbackBytes: 0,
    liveBuffers: 3,
  };
  render(
    h(RuntimeDiagnostics, {
      value: diagnostics,
      drawMs: 1.125,
      average: { updateMs: 4.123456, stages: { fieldMs: 0.312345, analysisMs: 0.4 } },
    }),
    host,
  );
  const items = Array.from(host.querySelectorAll('dl > div'), (item) => item.textContent);
  // Every stage keeps its row, a skipped one reading —, so an update that skips a stage moves nothing.
  expect(items).toEqual([
    'Total4.12 ms',
    'Prepare—',
    'Custom JS—',
    'Inputs—',
    'Field compute0.31 ms',
    'Auto / analysis0.40 ms',
    'Capture copies—',
    'Render1.13 ms',
  ]);
  expect(host.textContent).toContain('Update time');
  expect(host.textContent).toContain('Frame');
  expect(host.querySelector('[aria-label="Update time breakdown"]')?.textContent).toContain('Total');
  expect(host.querySelector('[aria-label="Frame timing"]')?.textContent).toBe('Render1.13 ms');
  expect(host.textContent).toContain('GPU time not captured');
  expect(diagnostics.timings?.fieldMs).toBe(0.312345);
});

test('averaged stage timings replace the latest update, and a stage absent from the window keeps its row as —', () => {
  host = document.createElement('div');
  document.body.append(host);
  const diagnostics: FieldSessionDiagnostics = {
    updateMs: 9,
    timings: { basis: 'update-wall', observationCopyMs: 5 },
    parameterUploadBytes: 0,
    inputUploadBytes: 0,
    readbackBytes: 0,
    liveBuffers: 3,
  };
  render(
    h(RuntimeDiagnostics, {
      value: diagnostics,
      average: { updateMs: 2, stages: { fieldMs: 1.5, observationCopyMs: 0.25 } },
    }),
    host,
  );
  const items = Array.from(
    host.querySelectorAll('[aria-label="Update time breakdown"] > div'),
    (item) => item.textContent,
  );
  expect(items).toEqual([
    'Total2.00 ms',
    'Prepare—',
    'Custom JS—',
    'Inputs—',
    'Field compute1.50 ms',
    'Auto / analysis—',
    'Capture copies0.25 ms',
  ]);
});

test('optional GPU profiling shows captured pass costs separately and keeps combined render work honest', () => {
  host = document.createElement('div');
  document.body.append(host);
  let enabled = false;
  render(
    h(RuntimeDiagnostics, {
      value: undefined,
      average: noAverage,
      gpu: {
        supported: true,
        enabled: true,
        passes: [
          { label: 'field.evaluate', milliseconds: 0.123456, sequence: 7, time: 2 },
          { label: 'view.render.primary', milliseconds: 1.23456, sequence: 8, time: 2.5 },
        ],
        status: { sequence: 8, spans: [], status: 'partial', droppedPasses: 1, droppedSamples: 3 },
        onToggle: (next: boolean) => {
          enabled = next;
        },
      },
    }),
    host,
  );
  const gpuList = host.querySelector('[aria-label="Latest GPU pass timings"]')!;
  expect(gpuList.textContent).toContain('Field compute0.12 ms');
  expect(gpuList.textContent).toContain('Render · primary1.23 ms');
  expect(gpuList.textContent).not.toContain('Total');
  expect(host.textContent).toContain('3 captures skipped');
  expect(gpuList.querySelectorAll('div')[1].title).toContain('t=2.50');
  const toggle = host.querySelector('input')!;
  toggle.checked = false;
  toggle.dispatchEvent(new Event('change', { bubbles: true }));
  expect(enabled).toBe(false);
});

test('unsupported GPU timers do not offer an enabled control or fabricate zero timings', () => {
  host = document.createElement('div');
  document.body.append(host);
  render(
    h(RuntimeDiagnostics, {
      value: undefined,
      average: noAverage,
      gpu: { supported: false, enabled: false, passes: [], status: null, onToggle() {} },
    }),
    host,
  );
  expect(host.querySelector('input')?.disabled).toBe(true);
  expect(host.textContent).toContain('GPU timestamps unavailable here');
  expect(host.textContent).not.toContain('Firefox');
  expect(host.querySelector('[aria-label="Latest GPU pass timings"]')).toBeNull();
  expect(host.textContent).not.toContain('0.00 ms');
});

test('a context that withholds Firefox timestamps says why, in the approved wording', () => {
  host = document.createElement('div');
  document.body.append(host);
  render(
    h(RuntimeDiagnostics, {
      value: undefined,
      average: noAverage,
      gpu: { supported: false, withheld: true, enabled: false, passes: [], status: null, onToggle() {} },
    }),
    host,
  );
  expect(host.textContent).toContain(
    'GPU timestamps unreliable in Firefox (zeros, stale or neighbouring values), so none are shown',
  );
  expect(host.textContent).not.toContain('unavailable here');
});

test('the output line says what the canvas is configured as, and that HDR is unavailable where it is rejected', () => {
  host = document.createElement('div');
  document.body.append(host);
  const base: FieldSessionDiagnostics = {
    updateMs: 1,
    parameterUploadBytes: 0,
    inputUploadBytes: 0,
    readbackBytes: 0,
    liveBuffers: 0,
  };
  const line = (output: OutputReport | undefined) => {
    render(h(RuntimeDiagnostics, { value: base, average: noAverage, output }), host!);
    return host!.querySelector('[aria-label="Output configuration"]')?.textContent;
  };
  expect(line({ requested: 'sdr', format: 'bgra8unorm', colorSpace: 'srgb', toneMapping: 'standard' })).toBe(
    'Output SDR · bgra8unorm · sRGB · standard tone mapping',
  );
  expect(
    line({ requested: 'hdr', format: 'rgba16float', colorSpace: 'display-p3', toneMapping: 'extended' }),
  ).toBe('Output HDR configured · rgba16float · display-p3 · extended tone mapping');
  expect(
    line({
      requested: 'hdr',
      unavailable: 'float16-canvas',
      format: 'bgra8unorm',
      colorSpace: 'srgb',
      toneMapping: 'standard',
    }),
  ).toContain('Output HDR unavailable, this browser rejects a float16 canvas');
  expect(line(undefined)).toBeUndefined();
});
