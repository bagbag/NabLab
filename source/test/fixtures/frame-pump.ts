import { expect, vi } from 'vite-plus/test';

import type { MainController } from '../../app/main-controller';

/**
 * The controller's command loop runs only from display frames, so a test with no display runs them itself.
 * These frames stand at one clock reading, so no time passes: a test that wants playback calls `frame(now)` itself.
 */
export function frames(controller: MainController, check: () => void) {
  return vi.waitFor(() => {
    controller.frame(0);
    check();
  });
}

/** One frame, then until its pass ends; a few passes cover work that arrived while the first one awaited. */
export async function settle(controller: MainController, passes = 3) {
  for (let pass = 0; pass < passes; pass++) {
    await controller.frame(0);
    await vi.waitFor(() => expect(controller.busy.value).toBe(false));
  }
}

/** Runs frames until the promise settles: edits and replacements complete in a pass, never on their own. */
export async function pumped<T>(controller: MainController, work: Promise<T>): Promise<T> {
  let settled = false;
  const result = work.finally(() => {
    settled = true;
  });
  result.catch(() => undefined);
  await frames(controller, () => expect(settled).toBe(true));
  return result;
}

const awaitedMethods = [
  'edit',
  'addSource',
  'addGroup',
  'removeSelection',
  'editSpatialTransform',
  'endPaint',
] as const;

/**
 * Stands in for the display in tests that await an intent's promise directly: a frame follows each such call,
 * after the caller has queued whatever else it means to, and frames continue until the promise settles.
 */
export function withDisplay(controller: MainController) {
  const target = controller as unknown as Record<string, (...args: unknown[]) => unknown>;
  for (const name of awaitedMethods) {
    const original = target[name].bind(controller);
    target[name] = (...args) => {
      const result = original(...args);
      if (result instanceof Promise) {
        void Promise.resolve()
          .then(() => pumped(controller, result))
          .catch(() => undefined);
      }
      return result;
    };
  }
  return controller;
}

/**
 * In a browser with a real display: an intent has been applied once the frames after it have run and the controller is idle.
 * Two frames cover work that arrived while the first pass awaited.
 */
export async function applied(controller: MainController) {
  for (let pass = 0; pass < 2; pass++) {
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    await expect.poll(() => controller.busy.value).toBe(false);
  }
}

/**
 * Opening a panel or a longer card shifts the picture a few frames later, once their new size is observed. A test that
 * turns world positions into pixels waits until the drawn view has stayed the same for ten frames.
 */
export async function stillView(controller: MainController) {
  const drawn = () => JSON.stringify(controller.presentedScene(0)?.view);
  let last = '',
    same = 0;
  await expect
    .poll(
      async () => {
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        const view = drawn();
        same = view === last && !controller.busy.value ? same + 1 : 0;
        last = view;
        return same;
      },
      { interval: 0, timeout: 10_000 },
    )
    .toBeGreaterThanOrEqual(10);
}
