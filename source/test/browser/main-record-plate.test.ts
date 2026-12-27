import { expect, test, vi } from 'vite-plus/test';
import { page, userEvent } from 'vite-plus/test/browser';

import { initialMainRecipe, type MainController } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { validateFieldDocument } from '../../model/field-document';
import { decodeFieldRecipe } from '../../model/field-recipe';
import { viewWorldToCss } from '../../model/view-transform';
import { fieldSessionOutputFor } from '../../runtime/field-session';
import { openPanel } from '../fixtures/explorer-shell';
import { applied, stillView } from '../fixtures/frame-pump';
import { browserScreenshotPath } from './browser-artifact-path';

const gridId = 'grid-zone-plate-grid';
const pointId = 'zone-point';
const density = { object: gridId, output: 'density' } as const;
const size = 256;
const plateX = 120.5 / size;
const targetDistance = 76 / size;

const screenshot = (name: string) => page.screenshot({ path: browserScreenshotPath(name) });

const button = (name: string) => page.getByRole('button', { name, exact: true });
const row = (name: string) => page.getByRole('treeitem', { name, exact: true });

async function selectAperture(controller: MainController, host: HTMLDivElement) {
  const stage = page.elementLocator(host.querySelector<HTMLElement>('.explorer-stage[data-view="0"]')!);
  await stillView(controller);
  const { view } = controller.presentedScene(0)!;
  await stage.dropTo(stage, {
    sourcePosition: viewWorldToCss(view, { x: 120 / size, y: 38 / size }),
    targetPosition: viewWorldToCss(view, { x: 121 / size, y: 218 / size }),
  });
}

async function steady(controller: MainController) {
  await button('Replay').click();
  await expect.poll(() => controller.committed.value?.time).toBe(0);
  await button('More playback').click();
  const playbackSpeed = page.getByRole('spinbutton', { name: 'Speed', exact: true });
  await playbackSpeed.fill('8');
  await userEvent.keyboard('{Enter}');
  await button('More playback').click();
  await applied(controller);
  expect(controller.workspace.value.playback.speed).toBe(8);
  // Both branches use the real mounted pump with the same elapsed frame times.
  const frame = controller.frame.bind(controller);
  const automatic = vi.spyOn(controller, 'frame').mockResolvedValue(undefined);
  try {
    await frame(0);
    await button('Play').click();
    // Fast enough that the scene does not go into slow motion.
    for (let i = 1; i <= 30; i++) {
      await frame(i * 31.25);
    }
    await button('Pause').click();
  } finally {
    automatic.mockRestore();
  }
  await applied(controller);
  expect(controller.presentedScene(0)?.commit.time).toBe(7.5);
}

async function densityWindow(controller: MainController, points: readonly (readonly [number, number])[]) {
  const frame = controller.presentedScene(0)!;
  const { commit } = frame;
  expect(frame.submitted.output).toEqual(density);
  expect(commit.time).toBe(7.5);
  const descriptor = fieldSessionOutputFor(commit.outputs, density)!.descriptor;
  const measured = await controller['session'].observe(
    {
      kind: 'samples',
      view: 0,
      output: density,
      latticeId: descriptor.lattice.id,
      policyRevision: 0,
      geometryRevision: 0,
      points,
    },
    commit.generation.document,
  );
  expect(measured.generation).toEqual(commit.generation);
  expect(measured.time).toBe(7.5);
  if (measured.kind !== 'samples' || measured.samples.some(({ nativeValid }) => !nativeValid)) {
    throw Error('The replay comparison needs valid native Density observations');
  }
  return measured.samples.map(({ components }) => components[0]);
}

test(
  'desktop records and reopens a measured Wave plate that focuses the reference beam',
  { timeout: 150_000 },
  async () => {
    await page.viewport(1440, 900);
    const host = document.createElement('div');
    document.body.append(host);
    const nativeObjectUrl = URL.createObjectURL;
    let saved: Blob | undefined;
    const save = vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
      if (blob instanceof Blob && blob.type === 'application/json') {
        saved = blob;
      }
      return nativeObjectUrl(blob);
    });
    const mounted = mountMainExplorer(host, initialMainRecipe());
    const { controller } = mounted;
    const node = (id: string) => validateFieldDocument(controller.document.value).get(id);
    const loss = () => {
      const grid = node(gridId);
      return grid?.kind === 'grid' ? grid.grid.inputs.loss : undefined;
    };
    try {
      await controller.ready;
      await button('All scenes').click();
      const browser = page.getByRole('dialog', { name: 'Scene browser' });
      await browser.getByRole('searchbox', { name: 'Search scenes' }).fill('Zone plate');
      await browser.getByRole('button', { name: /Zone plate/ }).click();
      await browser.getByRole('button', { name: 'Open', exact: true }).click();
      await expect.poll(() => controller.presentedScene(0)?.submitted.output).toEqual(density);
      if (controller.workspace.value.playback.playing) {
        await button('Pause').click();
      }
      await applied(controller);
      await steady(controller);
      expect(loss()).toBeUndefined();

      await page.getByRole('tab', { name: 'Objects', exact: true }).click();
      await row('Wave grid').click();
      await applied(controller);
      const tool = page.getByRole('region', { name: 'Record plate', exact: true });
      await expect.element(tool.getByRole('combobox', { name: 'Record output' })).toHaveValue('density');
      await expect
        .element(tool.getByRole('combobox', { name: 'Bind recorded plate to' }))
        .toHaveValue('loss');
      await tool.getByRole('button', { name: 'Record plate', exact: true }).click();
      await selectAperture(controller, host);
      await expect.poll(() => controller.undoLabel).toBe('Record plate');
      const binding = loss()!;
      expect(binding.mapping).toEqual({ scale: 1 });
      const created = node(binding.object);
      if (created?.kind !== 'field' || created.producer.kind !== 'painted') {
        throw Error('The binding must use a normal Painted field');
      }
      expect(created.producer.samples).toBe(181);
      expect(created.frame.size).toBeCloseTo(180 / size, 10);
      const recorded = created.producer.values;
      expect(recorded.filter((value) => value > 0)).toHaveLength(361);
      expect(recorded.includes(1)).toBe(true);
      await screenshot('zone-plate-desktop-recorded.png');

      await button('Undo').click();
      await expect.poll(loss).toBeUndefined();
      expect(node(binding.object)).toBeUndefined();
      expect(controller.redoLabel).toBe('Record plate');
      await button('Redo').click();
      await expect.poll(loss).toEqual(binding);
      expect(node(binding.object)).toEqual(created);
      const afterUndo = node(gridId);
      expect(afterUndo?.kind === 'grid' && afterUndo.grid.inputs.emitters?.object).toBe(
        'grid-zone-plate-emitters',
      );

      const lossScale = page.getByRole('spinbutton', { name: 'Loss scale', exact: true });
      await lossScale.fill('84');
      await userEvent.keyboard('{Enter}');
      await expect.poll(() => loss()?.mapping.scale).toBe(84);
      const pointToggle = page.getByRole('switch', { name: 'Enable Point source', exact: true });
      await pointToggle.click();
      await expect.poll(() => node(pointId)?.enabled).toBe(false);

      openPanel('Physics');
      const recipes = page.getByRole('region', { name: 'Recipes', exact: true });
      await recipes.getByRole('button', { name: 'Save JSON', exact: true }).click();
      await expect.poll(() => saved).toBeDefined();
      const data = await saved!.text();
      expect(validateFieldDocument(decodeFieldRecipe(data).document).get(binding.object)).toEqual(created);
      await recipes
        .getByLabelText('Recipe JSON file', { exact: true })
        .upload(new File([data], 'zone-plate.json', { type: 'application/json' }));
      const before = controller.committed.value!.generation.document;
      await recipes.getByRole('button', { name: 'Open recipe', exact: true }).click();
      await expect
        .poll(() => controller.presentedScene(0)?.commit.generation.document ?? 0)
        .toBeGreaterThan(before);
      expect(loss()).toEqual({ ...binding, mapping: { scale: 84 } });
      expect(node(pointId)?.enabled).toBe(false);
      expect(node(binding.object)).toEqual(created);
      await steady(controller);

      const low = Math.ceil(0.55 * targetDistance * size + 0.5);
      const high = Math.floor(1.4 * targetDistance * size + 0.5);
      const width = high - low + 1;
      const points = Array.from(
        { length: width * 45 },
        (_, index) =>
          [(120 + low + (index % width)) / size, (106 + Math.floor(index / width)) / size] as const,
      );
      const replay = await densityWindow(controller, points);
      await expect.poll(() => host.querySelector('.explorer-morph[data-morph]')).toBeNull();
      const replayView = controller.presentedScene(0)!.view;
      await screenshot('zone-plate-desktop-replay.png');

      await page.getByRole('tab', { name: 'Objects', exact: true }).click();
      await row('Wave grid').click();
      await page.getByRole('combobox', { name: 'Loss input', exact: true }).selectOptions('');
      await expect.poll(loss).toBeUndefined();
      expect(node(pointId)?.enabled).toBe(false);
      await steady(controller);
      const blank = await densityWindow(controller, points);
      openPanel('Physics');
      await applied(controller);
      await expect.poll(() => host.querySelector('.explorer-morph[data-morph]')).toBeNull();
      expect(controller.presentedScene(0)?.view).toEqual(replayView);
      expect(controller.presentedScene(0)?.submitted.output).toEqual(density);
      await screenshot('zone-plate-desktop-blank.png');
      await page.getByRole('tab', { name: 'Objects', exact: true }).click();
      await row('Wave grid').click();
      await applied(controller);

      const index = replay.reduce((peak, sample, i) => (sample > replay[peak] ? i : peak), 0);
      const [x, y] = points[index];
      const offset = x - plateX;
      const center = 22 * width + (index % width);
      const shoulders = Math.max(replay[center - 5 * width], replay[center + 5 * width]);
      console.info('DESKTOP_RECORDED_ZONE_PLATE', {
        offset,
        y,
        focus: replay[index],
        blankAtFocus: blank[index],
        blankPeak: Math.max(...blank),
        shoulders,
      });
      expect(Math.abs(offset / targetDistance - 1)).toBeLessThanOrEqual(0.05);
      expect(Math.abs(y - 0.5)).toBeLessThanOrEqual(2 / size);
      expect(replay[index]).toBeGreaterThan(1.03 * Math.max(...blank));
      expect(replay[index]).toBeGreaterThan(1.2 * blank[index]);
      expect(shoulders).toBeLessThan(0.83 * replay[index]);
      // Finish the genuine native read after a user's ordinary binding edit was queued first.
      const session = controller['session'];
      const capture = session.captureWaveRectangle.bind(session);
      let release!: () => void;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      const read = vi.spyOn(session, 'captureWaveRectangle').mockImplementation(async (request) => {
        const result = await capture(request);
        await held;
        return result;
      });
      const frames = vi.spyOn(controller, 'frame').mockResolvedValue(undefined);
      try {
        await tool.getByRole('button', { name: 'Record plate', exact: true }).click();
        await selectAperture(controller, host);
        await expect.poll(() => read.mock.calls.length).toBe(1);
        await page.getByRole('combobox', { name: 'Loss input', exact: true }).selectOptions(binding.object);
        release();
        await expect.poll(() => controller['commands'].length).toBe(2);
      } finally {
        release();
        frames.mockRestore();
        read.mockRestore();
      }
      await expect.poll(loss).toEqual(binding);
      await expect
        .poll(() => controller.recordPlateProgress.value?.message)
        .toContain('recording target changed');
      expect(
        controller.document.value.root.children.filter(({ name }) => name === 'Recorded plate'),
      ).toHaveLength(1);
      expect(controller.error.value).toBe('');
    } finally {
      save.mockRestore();
      mounted.dispose();
      host.remove();
    }
  },
);
