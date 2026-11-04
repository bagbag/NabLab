import { afterEach, expect, test, vi } from 'vite-plus/test';

import { identityCompositionFrame } from '../composition';
import type { FieldDocument } from '../model/field-document';
import type { MainWorkspace } from '../model/field-workspace';
import { FieldSession, type FieldSessionEvent } from '../runtime/field-session';
import type {
  FieldSessionRecordingContext,
  FieldSessionReply,
  FieldSessionRequest,
} from '../runtime/field-session-protocol';

const workers: TestWorker[] = [];

class TestWorker {
  onmessage: ((event: { data: FieldSessionReply }) => void) | null = null;
  onerror = null;
  onmessageerror = null;
  posts: FieldSessionRequest[] = [];
  postMessage(message: FieldSessionRequest) {
    this.posts.push(message);
  }
  terminate() {}
  reply(message: FieldSessionReply) {
    this.onmessage?.({ data: message });
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
  workers.length = 0;
});

test('recording events are immutable and independent from the pending mutation', async () => {
  vi.stubGlobal(
    'Worker',
    class extends TestWorker {
      constructor() {
        super();
        workers.push(this);
      }
    },
  );
  const events: FieldSessionEvent[] = [],
    session = new FieldSession({ transferControlToOffscreen: () => ({}) } as unknown as HTMLCanvasElement, {
      onEvent: (event) => events.push(event),
    }),
    worker = workers[0]!;
  worker.reply({
    kind: 'ready',
    session: worker.posts[0]!.session,
    capabilities: {
      backend: 'webgpu',
      gpuTimingSupported: false,
      maxAnalysisSamples: 1024,
      maxOutputBytes: 1e8,
      maxInputBytes: 1e8,
    },
  });
  await session.ready;

  const request = session.replace(
    { root: { id: 'fixture' } } as unknown as FieldDocument,
    {} as MainWorkspace,
    false,
  );
  await Promise.resolve();
  const command = worker.posts.findLast((item) => item.kind === 'command');
  if (!command || command.kind !== 'command') {
    throw Error('Expected replacement command');
  }
  const generation = { session: command.session, document: 1, tick: 0 };
  const stream: FieldSessionRecordingContext = {
    streamId: 7,
    output: { object: 'scalar', kind: 'scalar' as const, output: 'value' as const },
    descriptor: {
      ref: { object: 'scalar', kind: 'scalar' as const, output: 'value' as const },
      units: 'dimensionless',
      evaluation: 'sampled' as const,
      lattice: { id: 4, samples: 17, frame: identityCompositionFrame },
      reconstruction: { kind: 'component-bilinear' as const, components: 1 },
      outside: 'unavailable' as const,
      validity: 'finite' as const,
    },
    latticeId: 4,
    point: [0.25, 0.75] as const,
  };
  worker.reply({
    kind: 'recording-batch',
    session: command.session,
    stream,
    observations: [{ sequence: 1, generation, time: 0, value: null }],
    closed: false,
  });

  expect(events.filter((event) => event.kind === 'recording-batch')).toHaveLength(1);
  expect(events[0]).toMatchObject({ kind: 'recording-batch', observations: [{ value: null }] });
  expect(Object.isFrozen(events[0])).toBe(true);
  expect(
    Object.isFrozen((events[0] as Extract<FieldSessionEvent, { kind: 'recording-batch' }>).observations[0]),
  ).toBe(true);
  await expect(session.advance()).rejects.toMatchObject({ code: 'busy' });

  worker.reply({
    kind: 'result',
    session: command.session,
    id: command.id,
    result: {
      kind: 'commit',
      generation,
      time: 0,
      poses: {},
      outputs: [],
      diagnostics: {
        updateMs: 1,
        parameterUploadBytes: 0,
        inputUploadBytes: 0,
        readbackBytes: 0,
        liveBuffers: 0,
      },
      drawErrors: [],
    },
  });
  await request;
  expect(events.filter((event) => event.kind === 'recording-batch')).toHaveLength(1);
  session.dispose();
});
