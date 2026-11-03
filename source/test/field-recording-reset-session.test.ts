import { afterEach, expect, test, vi } from 'vite-plus/test';

import type { FieldDocument } from '../model/field-document';
import type { MainWorkspace } from '../model/field-workspace';
import { FieldSession } from '../runtime/field-session';
import type { FieldSessionReply, FieldSessionRequest } from '../runtime/field-session-protocol';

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

test('recording reset uses the mutation command and preserves the field generation', async () => {
  vi.stubGlobal(
    'Worker',
    class extends TestWorker {
      constructor() {
        super();
        workers.push(this);
      }
    },
  );
  const session = new FieldSession({
      transferControlToOffscreen: () => ({}),
    } as unknown as HTMLCanvasElement),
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

  const replacement = session.replace(
    { root: { id: 'fixture' } } as unknown as FieldDocument,
    {} as MainWorkspace,
    false,
  );
  await Promise.resolve();
  const replaceRequest = worker.posts.findLast((request) => request.kind === 'command');
  if (!replaceRequest || replaceRequest.kind !== 'command') {
    throw Error('Expected replacement command');
  }
  const generation = { session: replaceRequest.session, document: 1, tick: 0 };
  worker.reply({
    kind: 'result',
    session: replaceRequest.session,
    id: replaceRequest.id,
    result: {
      kind: 'commit',
      generation,
      time: 0,
      poses: {},
      outputs: [],
      diagnostics: {
        updateMs: 0,
        parameterUploadBytes: 0,
        inputUploadBytes: 0,
        readbackBytes: 0,
        liveBuffers: 0,
      },
      drawErrors: [],
    },
  });
  await replacement;

  const resetPromise = session.resetRecording();
  await Promise.resolve();
  const resetRequest = worker.posts.findLast((request) => request.kind === 'command');
  if (!resetRequest || resetRequest.kind !== 'command' || resetRequest.command.kind !== 'reset-recording') {
    throw Error('Expected reset-recording on the existing mutation lane');
  }
  worker.reply({
    kind: 'result',
    session: resetRequest.session,
    id: resetRequest.id,
    result: { kind: 'recording-reset', generation, retiredThroughStreamId: 7 },
  });
  await expect(resetPromise).resolves.toEqual({
    kind: 'recording-reset',
    generation,
    retiredThroughStreamId: 7,
  });

  const advance = session.advance();
  await Promise.resolve();
  const next = worker.posts.findLast((request) => request.kind === 'command');
  if (!next || next.kind !== 'command') {
    throw Error('Expected field command after stream reset');
  }
  expect(next.basis).toEqual(generation);
  worker.reply({
    kind: 'result',
    session: next.session,
    id: next.id,
    result: {
      kind: 'commit',
      generation: { ...generation, tick: 1 },
      time: 1 / 60,
      poses: {},
      outputs: [],
      diagnostics: {
        updateMs: 0,
        parameterUploadBytes: 0,
        inputUploadBytes: 0,
        readbackBytes: 0,
        liveBuffers: 0,
      },
      drawErrors: [],
    },
  });
  await advance;
  session.dispose();
});
