import { afterEach, expect, test } from 'vite-plus/test';
import { page, userEvent } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { defaultMotionSettings, gravityConstant } from '../../field';
import { layerOf } from '../../looks';
import { fieldGroupMemberMotion, sliceRateOf, type FieldGroupDefinition } from '../../model/field-document';
import { decodeFieldRecipe, encodeFieldRecipe } from '../../model/field-recipe';
import { gravityBody } from '../../model/gravity-orbit';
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

test('every gravity scene opens from the Scene menu, plays and moves its bodies', async () => {
  await page.viewport(1280, 900);
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initialMainRecipe());
  const controller = mounted.controller;
  await controller.ready;
  await expect.poll(() => controller.available.value).toBe(true);
  for (const id of [
    'gravity-solar-system',
    'gravity-binary-stars',
    'gravity-two-galaxies',
    'gravity-figure-eight',
    'gravity-slingshot',
    'gravity-lagrange',
    'gravity-sandbox',
  ]) {
    controller.handle({ kind: 'scene', id });
    await expect
      .poll(() => controller.acceptedView.workspace.modes.living.provenance, { timeout: 15_000 })
      .toMatchObject({ id });
    expect(controller.workspace.value.playback.playing).toBe(true);
    const view = controller.workspace.value.modes.living.views[0].id;
    await expect
      .poll(() => controller.getDisplayControls(view)?.statistics.available, { timeout: 15_000 })
      .toBe(true);
    const living = controller.acceptedView.document.root.children.find((node) => node.id === '$living');
    const system = (living as FieldGroupDefinition).children[0] as FieldGroupDefinition;
    expect(system.memberMotion.mode, id).toBe('gravity');
    if (id === 'gravity-sandbox') {
      expect(system.children).toHaveLength(1);
    }
    if (id === 'gravity-slingshot') {
      expect(controller.workspace.value.playback.loop).toBe(5);
    }
    // Wait for observable scene travel rather than a fixed number of simulated seconds at the current draw rate.
    const moving = system.children.at(-1)!;
    const start = controller.committed.value!.time;
    if (id === 'gravity-sandbox') {
      await expect.poll(() => controller.committed.value!.time, { timeout: 20_000 }).toBeGreaterThan(start);
    } else {
      await expect
        .poll(
          () => {
            const pose = controller.committed.value!.poses[moving.id].frame;
            return Math.hypot(pose.x - moving.frame.x, pose.y - moving.frame.y);
          },
          { timeout: 20_000 },
        )
        .toBeGreaterThan(0.01);
    }
    expect(controller.error.value, id).toBe('');
    if (id === 'gravity-two-galaxies') {
      // Let ring stars leave their births so the recorded preset image shows two moving disks approaching.
      await expect.poll(() => controller.committed.value!.time, { timeout: 20_000 }).toBeGreaterThan(0.8);
    }
    // Each scene's picture, for judging by eye.
    await page.screenshot({
      path: browserScreenshotPath(`${id}.png`),
      element: host.querySelector('canvas')!,
    });
  }
}, 240_000);

test('the Gravity inspector writes orbit and escape speed through Undo', async () => {
  await page.viewport(1180, 900);
  host = document.createElement('div');
  document.body.append(host);
  const initial = initialMainRecipe('gravity-sandbox');
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  mounted = mountMainExplorer(host, initial);
  const controller = mounted.controller;
  await controller.ready;
  const result = await controller.addSource('well', { x: 0.7, y: 0.5 });
  const id = Object.keys(result.poses).find((key) => key.startsWith('source'))!;
  controller.selectObject(id);
  await page.getByRole('tab', { name: 'Objects', exact: true }).click();
  const motion = page.getByRole('region', { name: 'Motion', exact: true });
  await expect.element(motion.getByRole('button', { name: 'Orbit speed', exact: true })).toBeEnabled();
  const orbit = [...host.querySelectorAll('button')].find((button) => button.textContent === 'Orbit speed')!;
  const launch = () => controller.committed.value!.poses[id].velocity;
  const before = launch();
  const massEdit = controller.edit([{ kind: 'patch-scalar-values', targets: ['star'], patch: { gain: 20 } }]);
  orbit.click();
  await massEdit;
  const speed = Math.sqrt((gravityConstant * 20) / 0.2);
  await expect.poll(() => launch().y).toBeCloseTo(-speed);
  await motion.getByRole('button', { name: 'Escape speed', exact: true }).click();
  await expect.poll(() => launch().y).toBeCloseTo(-speed * Math.SQRT2);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => launch().y).toBeCloseTo(-speed);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(launch).toEqual(before);
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect.poll(() => launch().y).toBeCloseTo(-speed);
  expect(controller.error.value).toBe('');
});

test('Gravity Setup changes only the selected body and replays the accepted launch exactly', async () => {
  await page.viewport(1180, 900);
  host = document.createElement('div');
  document.body.append(host);
  const initial = initialMainRecipe('gravity-sandbox');
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  mounted = mountMainExplorer(host, initial);
  const controller = mounted.controller;
  await controller.ready;
  await page.getByRole('tab', { name: 'Scene', exact: true }).click();
  const overview = page.getByRole('region', { name: 'Scene overview', exact: true });
  await expect.element(overview.getByText(/Select one enabled Gravity body/)).toBeVisible();

  const added = await controller.addSource('well', { x: 0.7, y: 0.5 });
  const id = Object.keys(added.poses).find((key) => key.startsWith('source'))!;
  controller.selectObject(id);
  const living = initial.workspace.experiments.living;
  const target = () => gravityBody(controller.document.value.root, living, id)!;
  const before = target().body.initialVelocity;
  const select = async (name: string, value: string) => {
    const control = overview.getByRole('combobox', { name, exact: true });
    await expect.element(control).toBeEnabled();
    const element = control.element() as HTMLSelectElement;
    expect([...element.options].find((option) => option.value === value)?.disabled).toBe(false);
    element.value = value;
    element.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const inspect = () => ({
    release: target().motion.settings.release,
    velocity: target().body.initialVelocity,
    origin: target().body.setupPresetId,
  });

  await select('Setup', 'slingshot');
  await expect.poll(inspect).toEqual({ release: 'slingshot', velocity: before, origin: 'gravity/slingshot' });
  const slingshot = inspect();
  await select('Setup', 'stable');
  await expect.poll(() => inspect().origin).toEqual('gravity/stable');
  const orbit = inspect();
  expect(orbit.release).toBe('throw');
  expect(orbit.velocity.y).toBeCloseTo(-Math.sqrt((gravityConstant * 5) / 0.2));
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(inspect).toEqual(slingshot);
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect.poll(inspect).toEqual(orbit);
  await select('Setup', 'escape');
  await expect.poll(() => inspect().origin).toEqual('gravity/escape');
  expect(inspect().release).toBe('throw');
  expect(inspect().velocity.y).toBeCloseTo(orbit.velocity.y * Math.SQRT2);

  const pull = overview.getByRole('spinbutton', { name: 'Pull strength', exact: true });
  await pull.fill('2');
  await userEvent.keyboard('{Enter}');
  await expect.poll(() => target().motion.settings.forceStrength).toBe(2);
  expect(inspect().release).toBe('throw');
  await expect.element(overview.getByRole('button', { name: 'Reset Escape setup' })).toBeEnabled();
  const accuracy = overview.getByRole('spinbutton', { name: 'Accuracy', exact: true });
  await accuracy.fill('480');
  await userEvent.keyboard('{Enter}');
  await expect
    .poll(() => ({
      rate: sliceRateOf(controller.document.value),
      nextUndo: controller.undoLabel,
      error: controller.error.value,
    }))
    .toEqual({ rate: 480, nextUndo: 'Motion slice rate', error: '' });
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => sliceRateOf(controller.document.value)).toBe(240);
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect.poll(() => sliceRateOf(controller.document.value)).toBe(480);
  const trail = overview.getByRole('spinbutton', { name: 'Trail length', exact: true });
  await trail.fill('4');
  await userEvent.keyboard('{Enter}');
  await expect
    .poll(() => layerOf(controller.workspace.value.modes.living.views[0].look, 'trails')?.seconds)
    .toBe(4);

  const recipe = decodeFieldRecipe(encodeFieldRecipe(controller.document.value, controller.workspace.value));
  expect(gravityBody(recipe.document.root, living, id)?.motion.settings).toMatchObject({
    release: 'throw',
    forceStrength: 2,
  });
  expect(controller.error.value).toBe('');
});

test('Signed Setup changes the admitted Coulomb member settings and replays both bounce values', async () => {
  await page.viewport(1180, 900);
  host = document.createElement('div');
  document.body.append(host);
  const initial = initialMainRecipe('gravity-sandbox');
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  mounted = mountMainExplorer(host, initial);
  const controller = mounted.controller;
  await controller.ready;
  const added = await controller.addSource('blob', { x: 0.7, y: 0.5 });
  const charge = Object.keys(added.poses).find((key) => key.startsWith('source'))!;
  const group = initial.workspace.experiments.scalarAggregate!;
  await controller.edit([
    {
      kind: 'patch-motion',
      targets: [group],
      patch: {
        memberMotion: { mode: 'coulomb', settings: { ...defaultMotionSettings, restitution: 0.3 } },
      },
    },
  ]);
  controller.handle({ kind: 'select-output', views: [0], output: { object: charge, output: 'value' } });
  await expect
    .poll(() => controller.acceptedView.workspace.modes.living.views[0].subject.object)
    .toBe(charge);
  await page.getByRole('tab', { name: 'Scene', exact: true }).click();
  const overview = page.getByRole('region', { name: 'Scene overview', exact: true });
  const setup = overview.getByRole('combobox', { name: 'Setup', exact: true });
  const choose = async (value: string) => {
    await expect.element(setup).toBeEnabled();
    const control = setup.element() as HTMLSelectElement;
    control.value = value;
    control.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const motion = () => fieldGroupMemberMotion(controller.document.value.root, group)!.settings;
  await choose('signed/b');
  await expect.poll(() => motion().bz).toBe(1);
  const before = motion();
  await choose('signed/bouncy');
  await expect.poll(() => motion()).toEqual({ ...before, collision: 'bounce', restitution: 1 });
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(motion).toEqual(before);
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect.poll(() => motion()).toEqual({ ...before, collision: 'bounce', restitution: 1 });
  const damping = overview.getByRole('spinbutton', { name: 'Damping', exact: true });
  await damping.fill('0.25');
  await userEvent.keyboard('{Enter}');
  await expect.poll(() => motion().damping).toBe(0.25);
  await controller.edit([
    {
      kind: 'patch-motion',
      targets: [charge],
      patch: { motion: { mode: 'inherit', overrides: { bz: 3 } } },
    },
  ]);
  await expect.element(overview.getByText('This charge overrides Magnetic field.')).toBeVisible();
  await expect.element(damping).toBeVisible();
  const noField = [...(setup.element() as HTMLSelectElement).options].find(
    ({ value }) => value === 'signed/no-b',
  );
  expect(noField).toHaveProperty('disabled', true);
  expect(controller.error.value).toBe('');
});

test('a Mass well added in the sandbox can be thrown around the star', async () => {
  await page.viewport(1280, 900);
  host = document.createElement('div');
  document.body.append(host);
  const initial = initialMainRecipe('gravity-sandbox');
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  mounted = mountMainExplorer(host, initial);
  const controller = mounted.controller;
  await controller.ready;
  await expect.poll(() => controller.committed.value?.poses.star).toBeDefined();

  const added = await controller.addSource('well', { x: 0.7, y: 0.5 });
  const id = Object.keys(added.poses).find((key) => key.startsWith('source'))!;
  const relative = () => {
    const poses = controller.committed.value!.poses;
    return { x: poses[id].frame.x - poses.star.frame.x, y: poses[id].frame.y - poses.star.frame.y };
  };
  expect(relative().x).toBeCloseTo(0.2);

  controller.releaseObjects({ [id]: { x: 0, y: -0.4 } });
  host.querySelector<HTMLButtonElement>('button[aria-label="Play"]')!.click();
  await expect.poll(() => relative().y, { timeout: 15_000 }).toBeLessThan(-0.05);
  await expect
    .poll(
      () => {
        const { x, y } = relative();
        return Math.abs(Math.atan2(y, x));
      },
      { timeout: 15_000 },
    )
    .toBeGreaterThan(Math.PI / 2);
  host.querySelector<HTMLButtonElement>('button[aria-label="Pause"]')!.click();
  await applied(controller);
  expect(Math.hypot(relative().x, relative().y)).toBeLessThan(0.45);
  expect(controller.error.value).toBe('');
}, 40_000);
