import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';

let host: HTMLDivElement | undefined;
let mounted: ReturnType<typeof mountMainExplorer> | undefined;
afterEach(() => {
  mounted?.dispose();
  host?.remove();
  mounted = undefined;
  host = undefined;
});

test('the mounted main reports optional actual GPU pass captures without advancing the paused scene', async () => {
  await page.viewport(1366, 768);
  const initial = initialMainRecipe();
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  host = document.createElement('div');
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const c = mounted.controller;
  await c.ready;
  await expect.poll(() => c.presentedScene(0) !== undefined).toBe(true);
  // A hidden tab's readouts do not follow the frames.
  host.querySelector<HTMLElement>('[role="tab"][aria-controls$="-panel-engine"]')!.click();
  const toggle = host.querySelector<HTMLInputElement>('.runtime-diagnostics input[type="checkbox"]')!;
  expect(toggle.checked).toBe(false);
  if (!c.gpuTimingSupported.value) {
    expect(toggle.disabled).toBe(true);
    expect(host.textContent).toContain(
      c.gpuTimingWithheld.value
        ? 'GPU timestamps unreliable in Firefox (zeros, stale or neighbouring values), so none are shown'
        : 'GPU timestamps unavailable here',
    );
    return;
  }
  expect(toggle.disabled).toBe(false);
  toggle.click();
  expect(c.gpuProfiling.value).toBe(true);
  const tick = c.committed.value!.generation.update;
  c.handle({ kind: 'step' });
  await expect.poll(() => c.committed.value!.generation.update).toBe(tick + 1);
  await expect
    .poll(
      () =>
        c.gpuPassTimings.value.has('field.evaluate') &&
        (c.gpuPassTimings.value.has('view.render.0') ||
          (c.gpuTimingStatus.value?.droppedSamples ?? 0) > 0 ||
          (c.gpuTimingStatus.value?.droppedPasses ?? 0) > 0),
    )
    .toBe(true);
  const captures = [...c.gpuPassTimings.value.values()];
  expect(captures.every((pass) => Number.isFinite(pass.milliseconds) && pass.milliseconds >= 0)).toBe(true);
  expect(captures.every((pass) => Number.isFinite(pass.stamp.time))).toBe(true);
  const timings = host.querySelector('[aria-label="Latest GPU pass timings"]')!;
  expect(timings.textContent).toContain('Field compute');
  expect(c.gpuTimingStatus.value?.status).not.toBe('error');
  if (c.gpuPassTimings.value.has('view.render.0')) {
    expect(timings.textContent).toContain('Render · 0');
  } else {
    expect(host.textContent).toMatch(/captures skipped|passes unavailable/);
    expect(timings.textContent).not.toContain('Render · 0');
  }
  expect(c.committed.value!.generation.update).toBe(tick + 1);
  expect(c.workspace.value.playback.playing).toBe(false);
  toggle.click();
  expect(c.gpuProfiling.value).toBe(false);
  expect(c.gpuPassTimings.value.size).toBe(0);
});
