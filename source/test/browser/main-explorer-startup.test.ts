import { afterEach, expect, test, vi } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import type { FieldSessionOptions } from '../../runtime/field-session';

const boundary = vi.hoisted(() => ({
  failure: undefined as (Error & { code?: string }) | undefined,
  disposeCalls: 0,
}));

vi.mock('../../runtime/field-session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../runtime/field-session')>()),
  FieldSession: class {
    readonly ready: Promise<never>;

    constructor(_canvas: HTMLCanvasElement, _options: FieldSessionOptions) {
      this.ready = Promise.reject(boundary.failure ?? new Error('Missing simulated failure'));
    }

    async resizeView() {}

    async setViewVisible() {}

    setViewCoverage() {
      return 0;
    }

    setDisplay() {}

    dispose() {
      boundary.disposeCalls++;
    }
  },
}));

let host: HTMLDivElement | undefined;
let mounted: ReturnType<typeof mountMainExplorer> | undefined;

afterEach(() => {
  mounted?.dispose();
  host?.remove();
  mounted = undefined;
  host = undefined;
  boundary.failure = undefined;
  boundary.disposeCalls = 0;
});

function mountWithFailure(failure: Error & { code?: string }) {
  boundary.failure = failure;
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initialMainRecipe());
  return mounted;
}

test('mounted explorer shows the requirement screen only for the typed unavailable code and disposes', async () => {
  await page.viewport(1280, 900);
  const failure = Object.assign(new Error('WebGPU unavailable'), { code: 'webgpu-unavailable' });
  const view = mountWithFailure(failure);

  await expect.poll(() => host!.querySelector('h1')?.textContent).toBe('NabLab needs WebGPU');
  expect(host!.querySelector('.webgpu-required [role="alert"]')?.textContent).toContain(
    'This browser or device could not provide WebGPU.',
  );
  expect(host!.querySelector('.webgpu-required-card button')).not.toBeNull();
  expect(host!.querySelector('.explorer-error')).toBeNull();

  view.dispose();
  mounted = undefined;
  expect(boundary.disposeCalls).toBe(1);
  expect(host!.querySelector('.webgpu-required')).toBeNull();
});

test('mounted explorer keeps a generic capability failure on the normal error page', async () => {
  await page.viewport(1280, 900);
  const failure = Object.assign(new Error('Session initialization failed'), { code: 'capability' });
  mountWithFailure(failure);

  await expect
    .poll(() => host!.querySelector('.explorer-error')?.textContent)
    .toContain('Session initialization failed');
  expect(host!.querySelector('h1')?.textContent).toBe('NabLab');
  expect(host!.querySelector('.webgpu-required')).toBeNull();
  expect(host!.querySelector('a')).toBeNull();
});
