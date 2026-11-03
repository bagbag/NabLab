import type { FieldSessionRequest } from '../../runtime/field-session-protocol';

type TestControl = Readonly<{
  kind: 'test-hold-profile-maps' | 'test-release-profile-maps';
}>;
const host = globalThis as unknown as {
  GPUBuffer: { prototype: GPUBuffer };
  onmessage: ((event: MessageEvent<FieldSessionRequest | TestControl>) => void) | null;
  postMessage: (value: unknown) => void;
};
let holdProfileMaps = false;
const releaseProfileMaps: (() => void)[] = [],
  prototype = host.GPUBuffer.prototype,
  original = prototype.mapAsync;
prototype.mapAsync = function (mode, offset, size) {
  const mapped = original.call(this, mode, offset, size);
  if (holdProfileMaps && this.size === 512) {
    return mapped.then(
      () =>
        new Promise<void>((resolve) => {
          releaseProfileMaps.push(resolve);
          host.postMessage({ kind: 'test-profile-map-held' });
        }),
    );
  }
  return mapped;
};
await import('../../runtime/field-execution-worker');
const production = host.onmessage!;
host.onmessage = (event) => {
  if (event.data.kind === 'test-hold-profile-maps') {
    holdProfileMaps = true;
  } else if (event.data.kind === 'test-release-profile-maps') {
    holdProfileMaps = false;
    for (const release of releaseProfileMaps.splice(0)) {
      release();
    }
  } else {
    production(event);
  }
};
host.postMessage({ kind: 'test-host-ready' });
