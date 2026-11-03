import type { FieldSessionRequest } from '../../runtime/field-session-protocol';

// Test-only wrapper around the actual production worker, not an alternate runtime.
const host = globalThis as unknown as {
  GPUBuffer: { prototype: GPUBuffer };
  onmessage:
    | ((
        event: MessageEvent<
          | FieldSessionRequest
          | { kind: 'test-release-controls' | 'test-hold-samples' | 'test-release-samples' }
        >,
      ) => void)
    | null;
  postMessage: (value: unknown) => void;
};
let release!: () => void;
let held = true;
let holdSamples = false,
  releaseSamples!: () => void;
const samplesGate = new Promise<void>((resolve) => {
  releaseSamples = resolve;
});
const gate = new Promise<void>((resolve) => {
  release = resolve;
});
const prototype = host.GPUBuffer.prototype;
const original = prototype.mapAsync;
prototype.mapAsync = function (mode, offset, size) {
  host.postMessage({ kind: 'test-map', bytes: this.size });
  const result = original.call(this, mode, offset, size);
  if (holdSamples && this.size === 289 * 16) {
    return result.then(() => {
      host.postMessage({ kind: 'test-samples-held' });
      return samplesGate;
    });
  }
  if (held && this.size === 36) {
    return result.then(() => {
      host.postMessage({ kind: 'test-controls-held' });
      return gate;
    });
  }
  return result;
};
await import('../../runtime/field-execution-worker');
const production = host.onmessage!;
host.onmessage = (event) => {
  if (event.data.kind === 'test-release-controls') {
    held = false;
    release();
  } else if (event.data.kind === 'test-hold-samples') {
    holdSamples = true;
  } else if (event.data.kind === 'test-release-samples') {
    holdSamples = false;
    releaseSamples();
  } else {
    production(event);
  }
};
host.postMessage({ kind: 'test-host-ready' });
