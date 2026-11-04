import { afterEach, expect, test, vi } from 'vite-plus/test';

import { initialMainRecipe } from '../../app/main-controller';
import type { FieldSessionReply, FieldSessionRequest } from '../../runtime/field-session-protocol';
import ProfileWorkerHost from '../fixtures/field-profiler-worker-host.ts?worker';

type TestMessage = FieldSessionReply | Readonly<{ kind: 'test-host-ready' | 'test-profile-map-held' }>;
const workers: Worker[] = [];

afterEach(() => {
  for (const worker of workers.splice(0)) {
    worker.postMessage({ kind: 'test-release-profile-maps' });
    worker.postMessage({ kind: 'dispose', session: 1 });
    worker.terminate();
  }
});

function canvas(): HTMLCanvasElement {
  const value = document.createElement('canvas');
  value.width = 96;
  value.height = 96;
  document.body.append(value);
  return value;
}

test('actual worker acknowledges field publication while its profiler staging map is held', async ({
  skip,
}) => {
  const worker = new ProfileWorkerHost(),
    messages: TestMessage[] = [],
    errors: string[] = [];
  workers.push(worker);
  worker.onmessage = (event: MessageEvent<TestMessage>) => messages.push(event.data);
  worker.onerror = (event) => errors.push(event.message);
  const waitForMessage = async (predicate: (message: TestMessage) => boolean, label: string) => {
    await vi.waitFor(() => {
      expect(errors, `${label} worker errors`).toEqual([]);
      expect(messages.some(predicate), label).toBe(true);
    });
    return messages.find(predicate)!;
  };

  await waitForMessage((message) => message.kind === 'test-host-ready', 'test worker ready');
  const transferred = canvas().transferControlToOffscreen();
  worker.postMessage({ kind: 'init', session: 1, canvas: transferred } satisfies FieldSessionRequest, [
    transferred,
  ]);
  const ready = await waitForMessage((message) => message.kind === 'ready', 'GPU worker ready');
  if (ready.kind !== 'ready' || !ready.capabilities.gpuTimingSupported) {
    skip('Adapter does not advertise timestamp-query; no actual profiler-map behavior was measured.');
  }

  worker.postMessage({ kind: 'request-profiling', session: 1, enabled: true } satisfies FieldSessionRequest);
  worker.postMessage({ kind: 'test-hold-profile-maps' });
  const recipe = initialMainRecipe();
  worker.postMessage({
    kind: 'command',
    session: 1,
    id: 1,
    basis: { session: 1, document: 0, tick: 0 },
    command: { kind: 'replace', ...recipe, activateCustomCode: false },
  } satisfies FieldSessionRequest);
  await waitForMessage((message) => message.kind === 'test-profile-map-held', 'GPU profile map held');
  expect(
    messages.some(
      (message) =>
        message.kind === 'gpu-timing' &&
        message.sample.stamp?.commandId === 1 &&
        message.sample.spans.some((span) => span.label === 'field.evaluate'),
    ),
  ).toBe(false);
  const publication = await waitForMessage(
    (message) => message.kind === 'result' && message.id === 1,
    'field result while profile map held',
  );
  expect(publication.kind).toBe('result');
  if (publication.kind !== 'result' || publication.result.kind !== 'commit') {
    throw Error(`Expected a strict field commit, received ${JSON.stringify(publication)}`);
  }
  // Frames that cannot get a staging buffer while the map is held report 'dropped' without spans; no
  // measured sample may arrive before release.
  expect(
    messages.some(
      (message) =>
        message.kind === 'gpu-timing' &&
        (message.sample.status !== 'dropped' || message.sample.spans.length > 0),
    ),
  ).toBe(false);

  worker.postMessage({ kind: 'test-release-profile-maps' });
  const timing = await waitForMessage(
    (message) =>
      message.kind === 'gpu-timing' &&
      message.sample.stamp?.commandId === 1 &&
      message.sample.spans.some((span) => span.label === 'field.evaluate'),
    'field timing after releasing map',
  );
  expect(timing.kind).toBe('gpu-timing');
  if (timing.kind !== 'gpu-timing') {
    throw Error('Expected an unsolicited GPU timing reply');
  }
  expect(timing.sample.stamp).toMatchObject({
    generation: publication.result.generation,
    time: publication.result.time,
    commandId: 1,
  });
  expect(timing.sample.spans.some((span) => span.label === 'field.evaluate')).toBe(true);
  expect(
    timing.sample.spans.every((span) => Number.isFinite(span.milliseconds) && span.milliseconds >= 0),
  ).toBe(true);
});
