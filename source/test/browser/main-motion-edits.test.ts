import { afterEach, expect, test } from 'vite-plus/test';
import { page, userEvent } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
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

async function mount(width: number, height: number) {
  await page.viewport(width, height);
  const initial = initialMainRecipe();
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
const input = (id: string) => host!.querySelector<HTMLInputElement>(`#${id}`)!;
const toast = () => host!.querySelector('.explorer-toast')?.textContent;
function expectInside(element: Element, width: number) {
  const rect = element.getBoundingClientRect();
  expect(rect.width).toBeGreaterThan(0);
  expect(rect.left).toBeGreaterThanOrEqual(0);
  expect(rect.right).toBeLessThanOrEqual(width);
}

for (const [name, width, height] of widths) {
  test(`${name}: the Motion tab's member motion restarts the members and undoes by name`, async () => {
    const controller = await mount(width, height);
    const aggregate = controller.workspace.value.experiments.scalarAggregate!;
    const memberMotion = () => {
      const node = find(controller.acceptedView.document.root, aggregate);
      return node?.kind === 'group' ? node.memberMotion.mode : undefined;
    };
    const inheriting = (
      find(controller.acceptedView.document.root, aggregate) as FieldGroupDefinition
    ).children
      .filter((child) => child.motion.mode === 'inherit')
      .map(({ id }) => id);
    expect(inheriting.length).toBeGreaterThan(0);
    // Only a restart stamps a pose with the scene time its motion starts from; the scene keeps playing, so
    // each restart stamps a later time.
    const epoch = () => {
      const epochs = inheriting.map((id) => controller.committed.value?.poses[id]?.motionEpochTime);
      return epochs.every((time) => time === epochs[0]) ? epochs[0] : 'mixed';
    };
    const later = async (previous: number | undefined) => {
      await expect.poll(epoch).not.toBe(previous);
      expect(epoch()).toBeGreaterThan(previous ?? -1);
      const update = controller.acceptedView.commit!.generation.update;
      await expect.poll(() => controller.acceptedView.commit!.generation.update).toBeGreaterThan(update);
      return epoch() as number;
    };
    expect(memberMotion()).toBe('drift');
    expect(epoch()).toBeUndefined();

    namedButton('Play').click();
    await expect.poll(() => controller.acceptedView.commit?.generation.update ?? 0).toBeGreaterThan(2);
    Array.from(host!.querySelectorAll<HTMLElement>('[role="tab"]'))
      .find((tab) => tab.textContent === 'Motion')!
      .click();
    const select = Array.from(host!.querySelectorAll<HTMLLabelElement>('.mc-motion label'))
      .find((label) => label.textContent?.startsWith('Field member motion'))!
      .querySelector('select')!;
    await expect.poll(() => select.getBoundingClientRect().width).toBeGreaterThan(0);
    expectInside(select, width);
    await userEvent.selectOptions(select, 'wander');

    await expect.poll(memberMotion).toBe('wander');
    const edited = await later(undefined);
    expect(controller.error.value).toBe('');

    namedButton('Undo').click();
    await expect.poll(toast).toBe('Undo: Field member motion');
    await expect.poll(memberMotion).toBe('drift');
    const undone = await later(edited);
    namedButton('Redo').click();
    await expect.poll(toast).toBe('Redo: Field member motion');
    await expect.poll(memberMotion).toBe('wander');
    await later(undone);
    expect(controller.error.value).toBe('');
  });

  test(`${name}: Sources edits Rotation, Softness and Color, each with a named Undo`, async () => {
    const controller = await mount(width, height);
    namedButton('Edit').click();
    await expect.poll(() => host!.querySelector('[aria-label="Sources"]')).not.toBeNull();
    controller.setWorkspace({ ...controller.workspace.value, selection: ['source-1'] });
    const source = () => find(controller.acceptedView.document.root, 'source-1')!;
    await expect.poll(() => input('explorer-color')).not.toBeNull();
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
    .find((tab) => tab.textContent === 'Motion')!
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
    .find((tab) => tab.textContent === 'Motion')!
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

  await expect.poll(() => control('Speed', 'input')).toBeTruthy();
  await userEvent.click(control('Speed', 'input')!);
  const selectAll = navigator.platform.startsWith('Mac') ? '{Meta>}a{/Meta}' : '{Control>}a{/Control}';
  await userEvent.keyboard(`${selectAll}2`);
  await expect.poll(() => members().memberMotion.settings?.wanderSpeed).toBe(2);
  await userEvent.keyboard('{Backspace}3');
  await expect.poll(() => members().memberMotion.settings?.wanderSpeed).toBe(3);
  control('Speed', 'input')!.blur();
  await expect.poll(() => namedButton('Undo').disabled).toBe(false);

  namedButton('Undo').click();
  await expect.poll(toast).toBe('Undo: Field member motion');
  await expect.poll(() => members().memberMotion.settings?.wanderSpeed).toBe(speed);
  expect(members().memberMotion.mode).toBe('wander');
  namedButton('Undo').click();
  await expect.poll(() => members().memberMotion.mode).toBe('drift');
  expect(controller.error.value).toBe('');
});
