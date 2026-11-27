import { afterEach, expect, test } from 'vite-plus/test';
import { page, userEvent } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { defaultMotionSettings } from '../../field';
import type { FieldGroupDefinition, FieldObjectDefinition } from '../../model/field-document';

let host: HTMLDivElement | undefined;
let mounted: ReturnType<typeof mountMainExplorer> | undefined;
afterEach(() => {
  mounted?.dispose();
  mounted = undefined;
  host?.remove();
  host = undefined;
});

const widths = [
  ['desktop', 1280, 900],
  ['narrow', 390, 844],
] as const;

async function mount(width: number, height: number, scene?: string) {
  await page.viewport(width, height);
  const initial = initialMainRecipe(scene);
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const controller = mounted.controller;
  await controller.ready;
  await expect.poll(() => controller.available.value).toBe(true);
  return controller;
}

function namedButton(name: string) {
  const button = Array.from(host!.querySelectorAll('button')).find(
    (candidate) => candidate.textContent?.trim() === name,
  );
  if (!button) {
    throw Error(`Missing button '${name}'`);
  }
  return button;
}
function find(node: FieldObjectDefinition, id: string): FieldObjectDefinition | undefined {
  return node.id === id
    ? node
    : node.kind === 'group'
      ? node.children.map((child) => find(child, id)).find(Boolean)
      : undefined;
}
/** Runs `act`, waits for the next commit and asserts no listed member jumped. Each step is in world units under
 * the 0.3 speed cap; a restart would also stamp the scene time its motion starts from, so a continuing member
 * has none (fx-9khvq). */
function continuing(controller: Awaited<ReturnType<typeof mount>>, ids: readonly string[]) {
  return async (act: () => unknown, accepted: () => boolean) => {
    const before = controller.committed.value!;
    await act();
    await expect.poll(accepted).toBe(true);
    const update = controller.acceptedView.commit!.generation.update;
    await expect.poll(() => controller.acceptedView.commit!.generation.update).toBeGreaterThan(update);
    const after = controller.committed.value!;
    for (const id of ids) {
      const from = before.poses[id].frame,
        to = after.poses[id].frame;
      expect(after.poses[id].motionEpochTime, id).toBeUndefined();
      expect(Math.hypot(to.x - from.x, to.y - from.y), id).toBeLessThan(
        0.45 * (after.time - before.time) + 0.002,
      );
    }
    expect(controller.error.value).toBe('');
  };
}
const input = (id: string) => host!.querySelector<HTMLInputElement>(`#${id}`)!;
async function showAdvancedShape() {
  const advanced = host!.querySelector<HTMLDetailsElement>(
    '.explorer-object-inspector .explorer-more-settings',
  )!;
  if (!advanced.open) {
    advanced.querySelector('summary')!.click();
  }
  await expect.poll(() => advanced.open).toBe(true);
}
const toast = () => host!.querySelector('.explorer-toast')?.textContent;
function expectInside(element: Element, width: number) {
  const rect = element.getBoundingClientRect();
  expect(rect.width).toBeGreaterThan(0);
  expect(rect.left).toBeGreaterThanOrEqual(0);
  expect(rect.right).toBeLessThanOrEqual(width);
}

for (const [name, width, height] of widths) {
  test(`${name}: member motion edits continue the playing members, on Undo and Redo too`, async () => {
    const controller = await mount(width, height, 'vortex');
    const aggregate = controller.workspace.value.experiments.scalarAggregate!;
    const members = () => find(controller.acceptedView.document.root, aggregate) as FieldGroupDefinition;
    const inheriting = members()
      .children.filter((child) => child.motion.mode === 'inherit')
      .map(({ id }) => id);
    expect(inheriting.length).toBeGreaterThan(0);
    expect(members().memberMotion.mode).toBe('vortex');
    const continues = continuing(controller, inheriting);

    namedButton('Play').click();
    // Long enough for the members to swirl well away from their authored setup.
    await expect.poll(() => controller.committed.value?.time ?? 0, { timeout: 5000 }).toBeGreaterThan(1.5);
    Array.from(host!.querySelectorAll<HTMLElement>('[role="tab"]'))
      .find((tab) => tab.textContent === 'Objects')!
      .click();
    const control = (label: string, tag: 'select' | 'input') =>
      Array.from(host!.querySelectorAll<HTMLLabelElement>('.mc-motion label'))
        .find((candidate) => candidate.textContent?.includes(label))
        ?.querySelector(tag);
    await expect.poll(() => control('Swirl', 'input')?.getBoundingClientRect().width).toBeGreaterThan(0);
    expectInside(control('Swirl', 'input')!, width);
    const swirl = members().memberMotion.settings!.swirl;
    await continues(
      async () => {
        await userEvent.fill(control('Swirl', 'input')!, String(swirl + 2));
        control('Swirl', 'input')!.blur();
      },
      () => members().memberMotion.settings?.swirl === swirl + 2,
    );

    await expect.poll(() => namedButton('Undo').disabled).toBe(false);
    await continues(
      () => namedButton('Undo').click(),
      () => members().memberMotion.settings?.swirl === swirl,
    );
    expect(toast()).toBe('Undo: Field member motion');
    await continues(
      () => namedButton('Redo').click(),
      () => members().memberMotion.settings?.swirl === swirl + 2,
    );
    expect(toast()).toBe('Redo: Field member motion');
    await continues(
      () => namedButton('Undo').click(),
      () => members().memberMotion.settings?.swirl === swirl,
    );
    const select = control('Field member motion', 'select')!;
    await continues(
      () => userEvent.selectOptions(select, 'drift'),
      () => members().memberMotion.mode === 'drift',
    );
    select.blur();
    await continues(
      () => namedButton('Undo').click(),
      () => members().memberMotion.mode === 'vortex',
    );
    // The smallest Wander radius leaves the swirled members outside their region (0.19 or more): they return
    // instead of snapping onto its edge (fx-y49gg).
    await continues(
      () => userEvent.selectOptions(select, 'wander'),
      () => members().memberMotion.mode === 'wander',
    );
    select.blur();
    await expect.poll(() => control('Wander radius', 'input')).toBeTruthy();
    await continues(
      async () => {
        await userEvent.fill(control('Wander radius', 'input')!, '0.25');
        control('Wander radius', 'input')!.blur();
      },
      () => members().memberMotion.settings?.wanderRadius === 0.25,
    );
    await continues(
      () => namedButton('Undo').click(),
      () => members().memberMotion.settings?.wanderRadius === 1,
    );
    await continues(
      () => namedButton('Undo').click(),
      () => members().memberMotion.mode === 'vortex',
    );
  });

  // The Droplets members carry no authored path; these ones do, and a strong wide swirl carries some beyond the
  // largest ellipse that fits their box (fx-jij45).
  test(`${name}: Orbit takes members beyond their largest fitting path over without a jump`, async () => {
    const controller = await mount(width, height, 'charge-dance');
    const aggregate = controller.workspace.value.experiments.scalarAggregate!;
    const members = () => find(controller.acceptedView.document.root, aggregate) as FieldGroupDefinition;
    const ids = members().children.map(({ id }) => id);
    expect(members().memberMotion.mode).toBe('orbit');
    const continues = continuing(controller, ids);
    Array.from(host!.querySelectorAll<HTMLElement>('[role="tab"]'))
      .find((tab) => tab.textContent === 'Objects')!
      .click();
    const control = (label: string, tag: 'select' | 'input') =>
      Array.from(host!.querySelectorAll<HTMLLabelElement>('.mc-motion label'))
        .find((candidate) => candidate.textContent?.includes(label))
        ?.querySelector(tag);
    await expect
      .poll(() => control('Field member motion', 'select')?.getBoundingClientRect().width)
      .toBeGreaterThan(0);
    namedButton('Play').click();
    await expect.poll(() => controller.committed.value?.time ?? 0).toBeGreaterThan(0.3);
    await continues(
      () => userEvent.selectOptions(control('Field member motion', 'select')!, 'vortex'),
      () => members().memberMotion.mode === 'vortex',
    );
    for (const [label, value] of [
      ['Swirl', '3'],
      ['Vortex radius', '0.45'],
    ] as const) {
      await userEvent.fill(control(label, 'input')!, value);
      control(label, 'input')!.blur();
    }
    await expect.poll(() => members().memberMotion.settings?.vortexRadius).toBe(0.45);
    // Wait until a member is well beyond the largest ellipse of its path that fits.
    const beyond = () =>
      members().children.some((child) => {
        const { cx, cy, rx, ry, angle } = child.orbit!,
          frame = controller.committed.value!.poses[child.id].frame,
          [dx, dy] = [frame.x - cx, frame.y - cy],
          [cos, sin] = [Math.cos(angle), Math.sin(angle)],
          reach = Math.hypot((dx * cos + dy * sin) / rx, (-dx * sin + dy * cos) / ry),
          fit = Math.min(
            Math.min(cx, 1 - cx) / Math.hypot(rx * cos, ry * sin),
            Math.min(cy, 1 - cy) / Math.hypot(rx * sin, ry * cos),
          );
        // Far enough beyond it that the old clamp onto the largest fitting path would move the member 0.1 or more.
        return (reach - fit) * Math.min(rx, ry) > 0.12;
      });
    await expect.poll(beyond, { timeout: 20_000 }).toBe(true);
    await continues(
      () => userEvent.selectOptions(control('Field member motion', 'select')!, 'orbit'),
      () => members().memberMotion.mode === 'orbit',
    );
  }, 40_000);

  test(`${name}: Sources edits Rotation, Softness and Color, each with a named Undo`, async () => {
    const controller = await mount(width, height);
    namedButton('Edit').click();
    await expect.poll(() => host!.querySelector('[aria-label="Sources"]')).not.toBeNull();
    const objectRow = host!.querySelector<HTMLElement>('[data-object-row="object:source-1"]')!;
    objectRow.focus();
    objectRow.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    const source = () => find(controller.acceptedView.document.root, 'source-1')!;
    await expect.poll(() => input('explorer-color')).not.toBeNull();
    await showAdvancedShape();
    const before = source();

    const rows: readonly [string, string, string, () => unknown, unknown][] = [
      ['explorer-rotation', '30', 'Rotation', () => source().frame.rotation, Math.PI / 6],
      [
        'explorer-softness',
        '0.4',
        'Softness',
        () => {
          const node = source();
          return node.kind === 'field' && node.producer.kind === 'influence'
            ? node.producer.softness
            : undefined;
        },
        0.4,
      ],
      ['explorer-color', '#ff0000', 'Color', () => (source() as { color?: string }).color, '#ff0000'],
    ];
    for (const [id, typed, label, read, wanted] of rows) {
      const original = read();
      expectInside(input(id), width);
      await userEvent.fill(input(id), typed);
      input(id).blur();
      await expect.poll(read).toBe(wanted);
      if (id === 'explorer-rotation') {
        // The document holds radians; the row shows degrees.
        await expect.poll(() => host!.querySelector('#explorer-rotation-value')?.textContent).toBe('30.00');
      }
      await expect.poll(() => namedButton('Undo').disabled).toBe(false);
      namedButton('Undo').click();
      await expect.poll(toast).toBe(`Undo: ${label}`);
      await expect.poll(read).toBe(original);
    }
    expect(source()).toEqual(before);
    expect(controller.error.value).toBe('');
  });
}

test('every Field member motion runs on the playing Droplets members without an error', async () => {
  const controller = await mount(1280, 900);
  namedButton('Play').click();
  await expect.poll(() => controller.acceptedView.commit?.generation.update ?? 0).toBeGreaterThan(2);
  Array.from(host!.querySelectorAll<HTMLElement>('[role="tab"]'))
    .find((tab) => tab.textContent === 'Objects')!
    .click();
  const select = () =>
    Array.from(host!.querySelectorAll<HTMLLabelElement>('.mc-motion label'))
      .find((label) => label.textContent?.startsWith('Field member motion'))!
      .querySelector('select')!;
  await expect.poll(() => select().getBoundingClientRect().width).toBeGreaterThan(0);
  const aggregate = controller.workspace.value.experiments.scalarAggregate!;
  for (const mode of Array.from(select().options, ({ value }) => value)) {
    await userEvent.selectOptions(select(), mode);
    await expect
      .poll(() => {
        const node = find(controller.acceptedView.document.root, aggregate);
        return node?.kind === 'group' ? node.memberMotion.mode : undefined;
      })
      .toBe(mode);
    const update = controller.acceptedView.commit!.generation.update;
    await expect.poll(() => controller.acceptedView.commit!.generation.update).toBeGreaterThan(update + 3);
    expect(controller.error.value, mode).toBe('');
    expect(controller.workspace.value.playback.playing, mode).toBe(true);
  }
});

test('a value typed into a motion setting is one Undo step', async () => {
  const controller = await mount(1280, 900);
  const aggregate = controller.workspace.value.experiments.scalarAggregate!;
  const members = () => find(controller.acceptedView.document.root, aggregate) as FieldGroupDefinition;
  Array.from(host!.querySelectorAll<HTMLElement>('[role="tab"]'))
    .find((tab) => tab.textContent === 'Objects')!
    .click();
  const control = (label: string, tag: 'select' | 'input') =>
    Array.from(host!.querySelectorAll<HTMLLabelElement>('.mc-motion label'))
      .find((candidate) => candidate.textContent?.includes(label))
      ?.querySelector(tag);
  await expect
    .poll(() => control('Field member motion', 'select')?.getBoundingClientRect().width)
    .toBeGreaterThan(0);
  await userEvent.selectOptions(control('Field member motion', 'select')!, 'wander');
  await expect.poll(() => members().memberMotion.mode).toBe('wander');
  const speed = members().memberMotion.settings!.wanderSpeed;

  await expect.poll(() => control('Wander speed', 'input')).toBeTruthy();
  await userEvent.click(control('Wander speed', 'input')!);
  const selectAll = navigator.platform.startsWith('Mac') ? '{Meta>}a{/Meta}' : '{Control>}a{/Control}';
  await userEvent.keyboard(`${selectAll}2`);
  await expect.poll(() => members().memberMotion.settings?.wanderSpeed).toBe(2);
  await userEvent.keyboard('{Backspace}3');
  await expect.poll(() => members().memberMotion.settings?.wanderSpeed).toBe(3);
  control('Wander speed', 'input')!.blur();
  await expect.poll(() => namedButton('Undo').disabled).toBe(false);

  namedButton('Undo').click();
  await expect.poll(toast).toBe('Undo: Field member motion');
  await expect.poll(() => members().memberMotion.settings?.wanderSpeed).toBe(speed);
  expect(members().memberMotion.mode).toBe('wander');
  namedButton('Undo').click();
  await expect.poll(() => members().memberMotion.mode).toBe('drift');
  expect(controller.error.value).toBe('');
});

for (const [name, width, height] of widths) {
  test(`${name}: Sources edits an object's motion and a group's member motion, with Undo and Inherit`, async () => {
    const controller = await mount(width, height);
    const aggregate = controller.workspace.value.experiments.scalarAggregate!;
    const node = (id: string) => find(controller.acceptedView.document.root, id)!;
    const select = (...selection: string[]) =>
      controller.setWorkspace({ ...controller.workspace.value, selection });
    const row = (label: string) =>
      Array.from(host!.querySelectorAll<HTMLLabelElement>('[aria-label="Sources"] .mc-motion label')).find(
        (candidate) => candidate.textContent?.startsWith(label),
      );
    const mode = (label: string) => row(label)?.querySelector('select') as HTMLSelectElement | undefined;
    const sources = ['source-1', 'source-2'];

    // Selecting the Objects tab in Pan exposes the same inspector that Edit opens.
    select(sources[0]);
    Array.from(host!.querySelectorAll<HTMLElement>('[role="tab"]'))
      .find((tab) => tab.textContent === 'Objects')!
      .click();
    await expect.poll(() => mode('Motion')?.getBoundingClientRect().width).toBeGreaterThan(0);
    expect(controller.workspace.value.tool).toBe('pan');
    expectInside(mode('Motion')!, width);
    expect(row('Member motion')).toBeUndefined();
    const inherited = node(sources[0]).motion;

    await userEvent.selectOptions(mode('Motion')!, 'orbit');
    await expect.poll(() => node(sources[0]).motion.mode).toBe('orbit');
    expect(node(sources[1]).motion).not.toEqual(node(sources[0]).motion);
    mode('Motion')!.blur();
    await expect.poll(() => namedButton('Undo').disabled).toBe(false);
    namedButton('Undo').click();
    await expect.poll(toast).toBe('Undo: Motion');
    await expect.poll(() => node(sources[0]).motion).toEqual(inherited);

    // Motion and Rotation are separate steps, so Undo of a transform never replays a motion edit.
    await userEvent.selectOptions(mode('Motion')!, 'wander');
    await expect.poll(() => node(sources[0]).motion.mode).toBe('wander');
    mode('Motion')!.blur();
    await showAdvancedShape();
    await userEvent.fill(input('explorer-rotation'), '30');
    input('explorer-rotation').blur();
    await expect.poll(() => node(sources[0]).frame.rotation).toBeCloseTo(Math.PI / 6);
    namedButton('Undo').click();
    await expect.poll(toast).toBe('Undo: Rotation');
    await expect.poll(() => node(sources[0]).frame.rotation).toBe(0);
    expect(node(sources[0]).motion.mode).toBe('wander');
    await expect.poll(() => namedButton('Undo').disabled).toBe(false);
    namedButton('Undo').click();
    await expect.poll(toast).toBe('Undo: Motion');
    await expect.poll(() => node(sources[0]).motion).toEqual(inherited);

    // Inherit hands the object back to its group's member motion.
    await userEvent.selectOptions(mode('Motion')!, 'orbit');
    await expect.poll(() => node(sources[0]).motion.mode).toBe('orbit');
    mode('Motion')!.blur();
    await userEvent.selectOptions(mode('Motion')!, 'inherit');
    await expect.poll(() => node(sources[0]).motion).toEqual({ mode: 'inherit' });
    mode('Motion')!.blur();

    // A mixed selection shows only the common mode control.
    await userEvent.selectOptions(mode('Motion')!, 'orbit');
    await expect.poll(() => node(sources[0]).motion.mode).toBe('orbit');
    mode('Motion')!.blur();
    // Inherit stores no settings, and a mode pick on it pins none either.
    expect(node(sources[0]).motion).toEqual({ mode: 'orbit' });
    await controller.edit([
      {
        kind: 'patch-motion',
        targets: [sources[1]],
        patch: { motion: { mode: 'wander', settings: { ...defaultMotionSettings, wanderSpeed: 2 } } },
      },
    ]);
    select(...sources);
    await expect.poll(() => mode('Motion')?.value).toBe('');
    expect(row('Motion')!.closest('.mc-motion')!.querySelectorAll('input')).toHaveLength(0);
    expect(row('Member motion')).toBeUndefined();
    // Picking a mode for the mixed selection sets only the mode; each keeps its own settings.
    await userEvent.selectOptions(mode('Motion')!, 'orbit');
    await expect.poll(() => node(sources[1]).motion.mode).toBe('orbit');
    expect(node(sources[1]).motion.settings).toEqual({ ...defaultMotionSettings, wanderSpeed: 2 });
    expect(node(sources[0]).motion).toEqual({ mode: 'orbit' });
    mode('Motion')!.blur();

    // A group's member motion has its own row.
    select(aggregate);
    await expect.poll(() => mode('Member motion')).toBeTruthy();
    expectInside(mode('Member motion')!, width);
    const before = (node(aggregate) as FieldGroupDefinition).memberMotion;
    await userEvent.selectOptions(mode('Member motion')!, 'wander');
    await expect.poll(() => (node(aggregate) as FieldGroupDefinition).memberMotion.mode).toBe('wander');
    mode('Member motion')!.blur();
    namedButton('Undo').click();
    await expect.poll(toast).toBe('Undo: Member motion');
    await expect.poll(() => (node(aggregate) as FieldGroupDefinition).memberMotion).toEqual(before);
    expect(controller.error.value).toBe('');
  });
}
