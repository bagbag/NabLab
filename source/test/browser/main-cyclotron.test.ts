import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { layerOf } from '../../looks';
import type { FieldGroupDefinition, FieldObjectDefinition } from '../../model/field-document';
import { commitNumber } from '../fixtures/commit-number';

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

test('Coulomb exposes and saves Mass; Gravity exposes neither Mass nor Bz', async () => {
  await page.viewport(1280, 900);
  host = document.createElement('div');
  document.body.append(host);
  mounted = mountMainExplorer(host, initialMainRecipe());
  const controller = mounted.controller;
  await controller.ready;
  await expect.poll(() => controller.available.value).toBe(true);
  controller.handle({ kind: 'scene', id: 'cyclotron' });
  await expect.poll(() => controller.workspace.value.viewState.provenance).toMatchObject({ id: 'cyclotron' });
  await page.getByRole('tab', { name: 'Objects' }).click();
  const motionPanel = () => host!.querySelector<HTMLElement>('[aria-label="Motion settings"]');
  const numeric = (name: string) =>
    [
      ...(motionPanel()?.querySelectorAll<HTMLInputElement>('.mc-number input[role="spinbutton"]') ?? []),
    ].find(
      (input) =>
        input.offsetParent !== null &&
        input
          .closest('.mc-number')
          ?.querySelector('.mc-number-label > span')
          ?.textContent?.trim()
          .startsWith(`${name} `),
    );
  await expect.poll(() => numeric('Mass')).toBeTruthy();
  const mass = numeric('Mass');
  expect(numeric('Bz')).toBeTruthy();
  commitNumber(mass!, '0.2');
  await expect
    .poll(
      () =>
        groups(controller.acceptedView.document.root).find((group) => group.memberMotion.mode === 'coulomb')
          ?.memberMotion.settings?.mass,
    )
    .toBe(0.2);

  controller.handle({ kind: 'scene', id: 'gravity-solar-system' });
  await expect
    .poll(() => controller.workspace.value.viewState.provenance)
    .toMatchObject({ id: 'gravity-solar-system' });
  await expect.poll(() => numeric('Mass')).toBeUndefined();
  expect(numeric('Bz')).toBeUndefined();
}, 60_000);

test('Cyclotron charges leave four fading circles when paused, with the right turn directions', async () => {
  await page.viewport(1280, 900);
  host = document.createElement('div');
  document.body.append(host);
  mounted = mountMainExplorer(host, initialMainRecipe());
  const controller = mounted.controller;
  await controller.ready;
  await expect.poll(() => controller.available.value).toBe(true);
  controller.handle({ kind: 'scene', id: 'cyclotron' });
  await expect.poll(() => controller.workspace.value.viewState.provenance).toMatchObject({ id: 'cyclotron' });
  const membersOf = () =>
    groups(controller.acceptedView.document.root).find((group) => group.memberMotion.mode === 'coulomb');
  await expect.poll(() => membersOf()?.children.length).toBe(4);
  const members = membersOf()!;
  // Charge 1 is positive and charge 2 negative; their velocity heading turns with the field, wrapped to ±π per sample.
  const [positive, negative] = members.children.map((child) => child.id);
  const heading = (id: string) => {
    const { x, y } = controller.committed.value!.poses[id].velocity;
    return Math.atan2(y, x);
  };
  const turns = [positive, negative].map((id) => ({ id, last: heading(id), total: 0 }));
  // One turn takes 4.2 scene s: play it four times as fast.
  controller.setWorkspace({ ...controller.workspace.value, playback: { playing: true, speed: 4 } });
  await expect
    .poll(
      () => {
        for (const turn of turns) {
          const now = heading(turn.id);
          turn.total += Math.atan2(Math.sin(now - turn.last), Math.cos(now - turn.last));
          turn.last = now;
        }
        return turns.map((turn) => turn.total);
      },
      { timeout: 30_000, interval: 50 },
    )
    .toSatisfy(([a, b]: number[]) => a < -2 * Math.PI && b > 2 * Math.PI);
  controller.handle({ kind: 'playing', value: false });
  const paths = () => [...host!.querySelectorAll('[data-trail-id]')];
  await expect.poll(() => paths().length).toBe(4);
  for (const path of paths()) {
    const lines = [...path.querySelectorAll('polyline')];
    const points = lines.flatMap((line) =>
      [...Array(line.points.numberOfItems)].map((_, i) => line.points.getItem(i)),
    );
    const xs = points.map(({ x }) => x),
      ys = points.map(({ y }) => y);
    const width = Math.max(...xs) - Math.min(...xs),
      height = Math.max(...ys) - Math.min(...ys);
    expect(width).toBeGreaterThan(30);
    expect(height / width).toBeGreaterThan(0.75);
    expect(height / width).toBeLessThan(1.25);
    expect(Number(lines[0].getAttribute('stroke-opacity'))).toBeLessThan(
      Number(lines.at(-1)!.getAttribute('stroke-opacity')),
    );
  }

  const acceptedTrails = () => layerOf(controller.acceptedView.workspace.viewState.views[0].look, 'trails');
  // Wait for the hidden Look to commit. The optimistic UI can hide the overlay before the history updates.
  controller.handle({ kind: 'look-settings', views: [0], changes: { layers: { trails: { hidden: true } } } });
  await expect.poll(() => acceptedTrails()?.hidden).toBe(true);
  await expect.poll(() => paths().length).toBe(0);
  const pausedAt = controller.committed.value?.time;
  controller.handle({
    kind: 'look-settings',
    views: [0],
    changes: { layers: { trails: { hidden: undefined } } },
  });
  await expect.poll(() => paths().length).toBe(4);
  expect(controller.committed.value?.time).toBe(pausedAt);

  const strokes = () => [
    ...new Set(
      [...host!.querySelectorAll(`[data-trail-id="${positive}"] polyline`)].map((line) =>
        line.getAttribute('stroke'),
      ),
    ),
  ];
  await controller.edit([{ kind: 'patch-scalar-values', targets: [positive], patch: { color: '#00ff00' } }]);
  await expect.poll(strokes).toEqual(['#00ff00']);
  controller.handle({
    kind: 'look-settings',
    views: [0],
    changes: { layers: { trails: { color: '#ffffff' } } },
  });
  await expect.poll(() => acceptedTrails()?.color).toBe('#ffffff');
  await controller.edit([{ kind: 'patch-scalar-values', targets: [positive], patch: { color: '#00ffff' } }]);
  await expect.poll(strokes).toEqual(['#ffffff']);
  controller.handle({ kind: 'look-settings', views: [0], changes: { layers: { trails: { hidden: true } } } });
  await expect.poll(() => acceptedTrails()?.hidden).toBe(true);
  await controller.edit([{ kind: 'patch-scalar-values', targets: [positive], patch: { color: '#ff00ff' } }]);
  expect(paths()).toHaveLength(0);
  controller.handle({
    kind: 'look-settings',
    views: [0],
    changes: { layers: { trails: { hidden: undefined, color: undefined } } },
  });
  await expect.poll(strokes).toEqual(['#ff00ff']);
  expect(controller.committed.value?.time).toBe(pausedAt);

  controller.handle({ kind: 'restart-time' });
  await expect.poll(() => controller.committed.value?.time).toBe(0);
  await expect.poll(() => paths().length).toBe(0);
  expect(controller.error.value).toBe('');
}, 60_000);
