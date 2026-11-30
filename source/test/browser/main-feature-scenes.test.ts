import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { colorScaleOf } from '../../looks';
import type { FieldGroupDefinition, FieldObjectDefinition } from '../../model/field-document';
import { applied } from '../fixtures/frame-pump';
import { browserScreenshotPath } from './browser-artifact-path';

let host: HTMLDivElement | undefined;
let mounted: ReturnType<typeof mountMainExplorer> | undefined;
afterEach(() => {
  mounted?.dispose();
  host?.remove();
  mounted = undefined;
  host = undefined;
});

const groups = (node: FieldObjectDefinition): FieldGroupDefinition[] =>
  node.kind === 'group' ? [node, ...node.children.flatMap(groups)] : [];

/** Droplets mounted and playing, so each scene below is opened from the Scene menu's intent, as a person would. */
async function explorer() {
  await page.viewport(1280, 900);
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initialMainRecipe());
  const controller = mounted.controller;
  await controller.ready;
  await expect.poll(() => controller.available.value).toBe(true);
  return controller;
}

/** Opens the scene, then waits for it to draw and for its clock to move on. */
async function openAndPlay(controller: Awaited<ReturnType<typeof explorer>>, id: string) {
  controller.handle({ kind: 'scene', id });
  await expect.poll(() => controller.workspace.value.viewState.provenance).toMatchObject({ id });
  expect(controller.workspace.value.playback.playing).toBe(true);
  const view = controller.workspace.value.viewState.views[0].id;
  await expect
    .poll(() => controller.acceptedView.workspace.viewState.provenance, { timeout: 10_000 })
    .toMatchObject({ id });
  await expect
    .poll(
      () => {
        const controls = controller.getDisplayControls(view);
        const documentGeneration = controller.committed.value?.generation.document;
        return controls?.statistics.available && controls.identity.generation.document === documentGeneration
          ? controls.statistics.validCount
          : 0;
      },
      { timeout: 10_000 },
    )
    .toBeGreaterThan(0);
  const start = controller.committed.value!.time;
  await expect.poll(() => controller.committed.value!.time, { timeout: 10_000 }).toBeGreaterThan(start + 0.5);
  expect(controller.error.value).toBe('');
}

test('Charge merging and Falling wells open, play and move their members by their pair law', async () => {
  const controller = await explorer();
  for (const [id, mode, collision] of [
    ['charge-merging', 'coulomb', 'merge'],
    ['falling-wells', 'gravity', 'bounce'],
  ] as const) {
    await openAndPlay(controller, id);
    const members = groups(controller.acceptedView.document.root).find(
      (group) => group.memberMotion.mode === mode,
    );
    expect(members?.memberMotion.settings?.collision).toBe(collision);
    const leaves = members!.children.map((child) => child.id);
    const at = () => leaves.map((leaf) => controller.committed.value?.poses[leaf]?.frame.x);
    // From the authored start: a damped Falling wells settles into its clump within about 1.5 scene s.
    const before = members!.children.map((child) => child.frame.x);
    await expect
      .poll(() => at().some((x, i) => x !== undefined && Math.abs(x - before[i]!) > 0.01), {
        timeout: 10_000,
      })
      .toBe(true);
    if (id === 'charge-merging') {
      // Opposite charges meet within seconds and merge away.
      await expect
        .poll(() => leaves.filter((leaf) => controller.committed.value?.poses[leaf]?.removed).length, {
          timeout: 15_000,
        })
        .toBeGreaterThanOrEqual(2);
    }
  }
}, 90_000);

test('Turning 3d orbital opens on signed amplitude with its Reference phase control, and plays', async () => {
  const controller = await explorer();
  await openAndPlay(controller, 'orbital-signed');
  const view = controller.workspace.value.viewState.views[0];
  expect(view.subject).toMatchObject({
    output: 'amplitude',
    derive: [{ op: 'signed-amplitude', referencePhase: 0 }],
  });
  expect(colorScaleOf(view.look).palette).toBe('berlin');
  const statistics = controller.getDisplayControls(view.id)!.statistics;
  expect(statistics.min).toBeLessThan(0);
  expect(statistics.max).toBeGreaterThan(0);
  Array.from(host!.querySelectorAll<HTMLElement>('[role="tab"]'))
    .find((tab) => tab.textContent === 'Look')!
    .click();
  await expect
    .poll(() => host!.querySelector('input[aria-label="Reference phase (rad) slider"]'))
    .not.toBeNull();
}, 60_000);

test('Moon phases opens from Browse with a breathing lens and a near-dark-to-full Cut cycle', async () => {
  await page.viewport(1440, 900);
  const controller = await explorer();
  await page.getByRole('button', { name: 'Browse scenes', exact: true }).click();
  const browser = page.getByRole('dialog', { name: 'Scene browser', exact: true });
  await browser.getByRole('searchbox', { name: 'Search scenes' }).fill('Moon phases');
  const card = () => host!.querySelector<HTMLButtonElement>('[data-scene-card="shape-lens-crescent"]');
  await expect.poll(() => card() !== null).toBe(true);
  await page.elementLocator(card()!).click();
  await expect.poll(() => card()?.getAttribute('aria-pressed')).toBe('true');
  await browser.getByRole('button', { name: 'Open', exact: true }).click();
  const id = 'shape-lens-crescent';
  await expect.poll(() => controller.acceptedView.workspace.viewState.provenance).toMatchObject({ id });
  await expect.poll(() => controller.presentedScene(0)?.workspace.viewState.provenance).toMatchObject({ id });
  await expect.poll(() => controller.morphOverlay!.hasAttribute('data-morph')).toBe(false);
  await expect.poll(() => controller.getDisplayControls(0)?.statistics.available).toBe(true);
  await applied(controller);
  expect(controller.workspace.value.playback.playing).toBe(true);
  await page.getByRole('tab', { name: 'Look', exact: true }).click();
  await expect.poll(() => host!.querySelector('[aria-label="Look settings"]')).not.toBeNull();

  const methods = groups(controller.acceptedView.document.root)
    .map((group) => (group.aggregate?.kind === 'scalar' ? group.aggregate.method : undefined))
    .filter(Boolean);
  expect(methods).toEqual(['union', 'intersection', 'cut']);
  const controls = controller.getDisplayControls(controller.workspace.value.viewState.views[0].id)!;
  expect(controls.threshold).toBe(0);
  expect(controls.statistics.max).toBeGreaterThan(0);
  expect(controls.statistics.min).toBeLessThan(0);
  const view = controller.workspace.value.viewState.views[0].id;
  const all = groups(controller.acceptedView.document.root),
    lens = all.find((group) => group.id === 'lens')!,
    lensRight = lens.children.find((child) => child.id === 'lens-right')!,
    lensLeft = lens.children.find((child) => child.id === 'lens-left')!,
    moon = all.flatMap((group) => group.children).find((child) => child.id === 'moon')!,
    bite = all.flatMap((group) => group.children).find((child) => child.id === 'bite')!;
  expect(lensRight.motion.mode).toBe('orbit');
  expect(bite.motion.mode).toBe('orbit');
  const separation = (a: string, b: string) => {
    const poses = controller.committed.value!.poses,
      p = poses[a].frame,
      q = poses[b].frame;
    return Math.hypot(q.x - p.x, q.y - p.y);
  };
  const lensSeparation = () => separation(lensLeft.id, lensRight.id),
    moonSeparation = () => separation(moon.id, bite.id);
  const moonRim = async () => {
    const poses = controller.committed.value!.poses,
      m = poses[moon.id].frame,
      b = poses[bite.id].frame,
      distance = Math.hypot(b.x - m.x, b.y - m.y),
      radius = 0.075;
    return controller.readValueAt(view, [
      m.x + ((b.x - m.x) * radius) / distance,
      m.y + ((b.y - m.y) * radius) / distance,
    ]);
  };
  const pause = async () => {
    controller.handle({ kind: 'playing', value: false });
    await expect.poll(() => controller.workspace.value.playback.playing).toBe(false);
    await applied(controller);
  };
  await expect.poll(moonSeparation, { timeout: 10_000 }).toBeLessThan(0.04);
  await pause();
  const dark = {
    bite: controller.committed.value!.poses[bite.id].frame,
    lens: controller.committed.value!.poses[lensRight.id].frame,
    moonSeparation: moonSeparation(),
    lensSeparation: lensSeparation(),
    moonRim: await moonRim(),
    lensDepth: await controller.readValueAt(view, [0.27, 0.5]),
  };
  await page.screenshot({ path: browserScreenshotPath('moon-phases-dark.png'), element: host });

  controller.handle({ kind: 'playing', value: true });
  await expect.poll(moonSeparation, { timeout: 15_000 }).toBeGreaterThan(0.26);
  await pause();
  const full = {
    time: controller.committed.value!.time,
    bite: controller.committed.value!.poses[bite.id].frame,
    lens: controller.committed.value!.poses[lensRight.id].frame,
    moonSeparation: moonSeparation(),
    lensSeparation: lensSeparation(),
    moonRim: await moonRim(),
    lensDepth: await controller.readValueAt(view, [0.27, 0.5]),
  };
  expect(dark.moonSeparation).toBeLessThan(0.04);
  expect(full.moonSeparation).toBeGreaterThan(
    controller.committed.value!.poses[moon.id].frame.size +
      controller.committed.value!.poses[bite.id].frame.size +
      0.03,
  );
  expect(dark.moonRim).toBeLessThan(0);
  expect(full.moonRim).toBeGreaterThan(0);
  expect(Math.hypot(full.bite.x - dark.bite.x, full.bite.y - dark.bite.y)).toBeGreaterThan(0.2);
  expect(Math.hypot(full.lens.x - dark.lens.x, full.lens.y - dark.lens.y)).toBeGreaterThan(0.025);
  expect(Math.abs(full.lensSeparation - dark.lensSeparation)).toBeGreaterThan(0.025);
  expect(full.lensDepth! - dark.lensDepth!).toBeGreaterThan(0.02);
  await page.screenshot({ path: browserScreenshotPath('moon-phases-full.png'), element: host });
  const relief = Array.from(host!.querySelectorAll('[aria-label="Look settings"] label')).find(
    (label) => label.textContent?.trim() === 'Relief',
  );
  expect(relief?.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked).toBe(true);
  controller.handle({ kind: 'playing', value: true });
  await expect.poll(() => controller.committed.value!.time).toBeGreaterThan(full.time);
  expect(controller.workspace.value.playback.loop ?? 0).toBe(0);
  expect(controller.error.value).toBe('');
}, 60_000);
