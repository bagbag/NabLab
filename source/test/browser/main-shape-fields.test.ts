import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import type { FieldAggregate, FieldGroupDefinition } from '../../model/field-document';

let host: HTMLDivElement | undefined;
let mounted: ReturnType<typeof mountMainExplorer> | undefined;
afterEach(() => {
  mounted?.dispose();
  host?.remove();
  mounted = undefined;
  host = undefined;
});

async function mountShapes() {
  await page.viewport(1280, 900);
  const initial = initialMainRecipe('shape-union');
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const controller = mounted.controller;
  await controller.ready;
  await expect.poll(() => controller.available.value).toBe(true);
  // Sources shows with the Edit tool.
  Array.from(host.querySelectorAll('button'))
    .find((button) => button.textContent?.trim() === 'Edit')!
    .click();
  await expect.poll(() => controller.workspace.value.tool).toBe('edit');
  return controller;
}

test('the smooth-union scene draws with Threshold 0 on the outline, so the fill covers the shapes', async () => {
  const controller = await mountShapes();
  await expect.poll(() => controller.getDisplayControls(0)?.statistics.available).toBe(true);
  const controls = controller.getDisplayControls(0)!;
  expect(controller.error.value).toBe('');
  expect(controls.threshold).toBe(0);
  expect(controls.statistics.validCount).toBeGreaterThan(0);
  // Circle A is 0.1 deep at its centre; outside is negative, so a fill at 0 covers exactly the shapes.
  expect(controls.statistics.max).toBeGreaterThan(0.09);
  expect(controls.statistics.min).toBeLessThan(0);
});

test('the Group row edits Combine, Blend width, Profile and group Strength, each with Undo', async () => {
  const controller = await mountShapes();
  const aggregate = () => {
    const living = controller.acceptedView.document.root.children[1] as FieldGroupDefinition;
    return (living.children[0] as FieldGroupDefinition).aggregate as Extract<
      FieldAggregate,
      { kind: 'scalar' }
    >;
  };
  const row = Array.from(host!.querySelectorAll<HTMLElement>('.explorer-source-row')).find(
    (candidate) => candidate.querySelector('label')?.textContent?.trim() === 'Shapes',
  );
  row!.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click();
  await expect.poll(() => host!.querySelector('#explorer-group-combine')).not.toBeNull();
  const combine = host!.querySelector<HTMLSelectElement>('#explorer-group-combine')!;
  expect(Array.from(combine.options).map((option) => option.textContent)).toEqual([
    'Union',
    'Intersection',
    'Cut',
  ]);

  combine.value = 'cut';
  combine.dispatchEvent(new Event('change', { bubbles: true }));
  await expect.poll(() => aggregate().method).toBe('cut');
  expect(controller.undoLabel).toBe('Combine');
  controller.undo();
  await expect.poll(() => aggregate().method).toBe('union');

  // One focus on the slider is one Undo step, however many values it passes through.
  const width = host!.querySelector<HTMLInputElement>('#explorer-group-blend')!;
  width.focus();
  for (const value of ['0.04', '0.05', '0.06']) {
    width.value = value;
    width.dispatchEvent(new Event('input', { bubbles: true }));
    await expect.poll(() => aggregate().blend?.width).toBe(Number(value));
  }
  width.blur();
  expect(host!.querySelector('#explorer-group-blend-value')?.textContent).toBe('0.060');
  await expect.poll(() => controller.undoLabel).toBe('Blend');
  controller.undo();
  await expect.poll(() => aggregate().blend).toEqual({ width: 0.03, profile: 'cubic' });

  const profile = host!.querySelector<HTMLSelectElement>('#explorer-group-profile')!;
  profile.value = 'circular';
  profile.dispatchEvent(new Event('change', { bubbles: true }));
  await expect.poll(() => aggregate().blend?.profile).toBe('circular');
  controller.undo();
  await expect.poll(() => aggregate().blend?.profile).toBe('cubic');

  const strength = host!.querySelector<HTMLInputElement>('#explorer-group-strength')!;
  strength.focus();
  strength.value = '2';
  strength.dispatchEvent(new Event('input', { bubbles: true }));
  await expect.poll(() => aggregate().gain).toBe(2);
  strength.blur();
  await expect.poll(() => controller.undoLabel).toBe('Strength');
  controller.undo();
  await expect.poll(() => aggregate().gain).toBe(1);
  expect(controller.error.value).toBe('');
});

test('Add shape group nests inside the selected shape group and leaves the picture drawn', async () => {
  const controller = await mountShapes();
  const buttons = () => Array.from(host!.querySelectorAll('button'));
  const named = (name: string) => buttons().find((button) => button.textContent?.trim() === name)!;
  // Influence types have no group to go into here.
  expect(named('Charge').disabled).toBe(true);
  expect(named('Add group').disabled).toBe(true);
  expect(named('Circle').disabled).toBe(false);
  named('Add shape group').click();
  await expect
    .poll(() => {
      const living = controller.acceptedView.document.root.children[1] as FieldGroupDefinition;
      return (living.children[0] as FieldGroupDefinition).children.length;
    })
    .toBe(4);
  await expect.poll(() => controller.getDisplayControls(0)?.statistics.max ?? 0).toBeGreaterThan(0.09);
  expect(controller.error.value).toBe('');
});

test('Looks that colour by source are unavailable on shape groups, with the reason, instead of drawing an error', async () => {
  const controller = await mountShapes();
  await expect.poll(() => controller.getDisplayControls(0)?.statistics.available).toBe(true);
  const look = Array.from(host!.querySelectorAll('label'))
    .find((label) => label.textContent?.trim().startsWith('Look'))!
    .querySelector('select')!;
  for (const id of ['art-flow', 'source-colors']) {
    const item = look.querySelector<HTMLOptionElement>(`option[value="${id}"]`)!;
    expect(item.disabled, id).toBe(true);
    expect(item.title, id).toContain('Source-color attribution is undefined');
  }
});

for (const [look, from, reason] of [
  ['art-flow', 'charge-dance', 'Source-color attribution is undefined'],
  ['wave-phase', 'wave-pulses', 'Wave phase shading needs an enabled wave source'],
] as const) {
  test(`a kept ${look} Look carried onto the shape scene draws the plain field and draws again where it can show`, async () => {
    await page.viewport(1280, 900);
    const initial = initialMainRecipe(from);
    initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
    host = document.createElement('div');
    host.style.width = '100%';
    document.body.append(host);
    mounted = mountMainExplorer(host, initial);
    const controller = mounted.controller;
    await controller.ready;
    await expect.poll(() => controller.available.value).toBe(true);
    controller.handle({ kind: 'keep-look', value: true });
    controller.handle({ kind: 'look', views: [0], id: look });
    await expect.poll(() => controller.workspace.value.modes.living.views[0].lookId).toBe(look);
    controller.handle({ kind: 'scene', id: 'shape-union' });
    await expect
      .poll(() => controller.workspace.value.modes.living.provenance)
      .toMatchObject({ id: 'shape-union' });
    await expect.poll(() => controller.getDisplayControls(0)?.statistics.available).toBe(true);
    expect(controller.workspace.value.modes.living.views[0].lookId).toBe(look);
    expect(controller.error.value).toBe('');
    const select = Array.from(host.querySelectorAll('label'))
      .find((label) => label.textContent?.trim().startsWith('Look'))!
      .querySelector('select')!;
    expect(select.value).toBe(look);
    expect(host.textContent).toContain(reason);
    controller.handle({ kind: 'scene', id: from });
    await expect.poll(() => controller.workspace.value.modes.living.provenance).toMatchObject({ id: from });
    await expect.poll(() => controller.getDisplayControls(0)?.statistics.available).toBe(true);
    expect(controller.workspace.value.modes.living.views[0].lookId).toBe(look);
    expect(controller.error.value).toBe('');
  });
}
