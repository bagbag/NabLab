import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { colorScaleOf } from '../../looks';
import type { FieldGroupDefinition, FieldObjectDefinition } from '../../model/field-document';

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
  await expect.poll(() => controller.workspace.value.modes.living.provenance).toMatchObject({ id });
  expect(controller.workspace.value.playback.playing).toBe(true);
  const view = controller.workspace.value.modes.living.views[0].id;
  await expect
    .poll(() => controller.acceptedView.workspace.modes.living.provenance, { timeout: 10_000 })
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
  const view = controller.workspace.value.modes.living.views[0];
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

test('Lens and crescent opens with Intersection and Cut shape groups filled at depth 0, and its bite orbits the moon', async () => {
  const controller = await explorer();
  await openAndPlay(controller, 'shape-lens-crescent');
  const methods = groups(controller.acceptedView.document.root)
    .map((group) => (group.aggregate?.kind === 'scalar' ? group.aggregate.method : undefined))
    .filter(Boolean);
  expect(methods).toEqual(['union', 'intersection', 'cut']);
  const controls = controller.getDisplayControls(controller.workspace.value.modes.living.views[0].id)!;
  expect(controls.threshold).toBe(0);
  expect(controls.statistics.max).toBeGreaterThan(0);
  expect(controls.statistics.min).toBeLessThan(0);
  // Living: the bite moves and the crescent's drawn depth changes with it.
  const bite = groups(controller.acceptedView.document.root)
    .flatMap((group) => group.children)
    .find((child) => child.name === 'Bite')!;
  const biteX = () => controller.committed.value!.poses[bite.id].frame.x;
  const view = controller.workspace.value.modes.living.views[0].id;
  const [x0, max0] = [biteX(), controller.getDisplayControls(view)!.statistics.max!];
  await expect.poll(() => Math.abs(biteX() - x0), { timeout: 10_000 }).toBeGreaterThan(0.05);
  await expect
    .poll(() => Math.abs(controller.getDisplayControls(view)!.statistics.max! - max0), { timeout: 10_000 })
    .toBeGreaterThan(0.01);
}, 60_000);
