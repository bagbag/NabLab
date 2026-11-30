import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { colorScaleOf, layerOf } from '../../looks';
import type { FieldObjectDefinition } from '../../model/field-document';
import type { FieldRef } from '../../model/field-output';
import { createFieldScene, fieldScenePresets } from '../../model/field-scenes';
import { viewQuantities } from '../../model/field-workspace';
import { FieldSession, type FieldSessionCommit } from '../../runtime/field-session';
import { applied } from '../fixtures/frame-pump';
import { showPicker } from '../fixtures/show-picker';
import { browserScreenshotPath } from './browser-artifact-path';

const sceneId = 'wave-chladni';
const sessions: FieldSession[] = [];
let host: HTMLDivElement | undefined;
let mounted: ReturnType<typeof mountMainExplorer> | undefined;

afterEach(() => {
  sessions.splice(0).forEach((session) => session.dispose());
  mounted?.dispose();
  host?.remove();
  mounted = undefined;
  host = undefined;
});

const nodes = (node: FieldObjectDefinition): FieldObjectDefinition[] => [
  node,
  ...(node.kind === 'group' ? node.children.flatMap(nodes) : []),
];

async function observe(
  session: FieldSession,
  commit: FieldSessionCommit,
  output: FieldRef,
  points: readonly (readonly [number, number])[],
  view = 0,
) {
  const descriptor = commit.outputs.find(
    ({ descriptor }) => descriptor.ref.object === output.object && descriptor.ref.output === output.output,
  )?.descriptor;
  if (!descriptor) {
    throw Error(`The Chladni session did not publish '${output.object}'`);
  }
  const result = await session.observe(
    {
      view,
      kind: 'samples',
      output,
      latticeId: descriptor.lattice.id,
      policyRevision: 0,
      geometryRevision: 0,
      points,
    },
    commit.generation.document,
  );
  if (result.kind !== 'samples') {
    throw Error('The native Chladni observation returned no samples');
  }
  return result.samples;
}

test('the Chladni mode reverses at a lobe while its density remains selectable and stationary', async () => {
  const scene = createFieldScene(sceneId, 17),
    view = scene.workspace.viewState.views[0],
    preset = fieldScenePresets.find(({ id }) => id === sceneId)!,
    source = nodes(scene.document.root).find((node) => node.id === `${sceneId}-sources`);
  expect(preset.tryThis).toContain('idealized');
  expect(source?.kind).toBe('group');
  if (!source || source.kind !== 'group') {
    throw Error('Expected the Chladni coherent source group');
  }
  expect(source.aggregate).toMatchObject({ kind: 'coherent-amplitude' });
  expect(source.children).toHaveLength(8);
  expect(view.subject).toMatchObject({ output: 'value', object: `${sceneId}-view` });
  expect(layerOf(view.look, 'contours')?.levels).toBeDefined();
  expect(colorScaleOf(view.look).palette).toBe('berlin');

  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  document.body.append(canvas);
  const session = new FieldSession(canvas, {});
  sessions.push(session);
  await session.ready;
  const lobe = [0.1, 0.2] as const,
    node = [0.3, 0.3] as const,
    signedOutput = view.subject,
    densityOutput: FieldRef = {
      object: `${sceneId}-sources`,
      output: 'amplitude',
      derive: [{ op: 'density' }],
    },
    densityWorkspace = {
      ...scene.workspace,
      viewState: {
        ...scene.workspace.viewState,
        views: [
          scene.workspace.viewState.views[0],
          {
            ...scene.workspace.viewState.views[0],
            id: 1,
            ...viewQuantities(densityOutput),
          },
        ],
      },
    };
  let commit = await session.replace(scene.document, densityWorkspace, false);
  const firstSigned = await observe(session, commit, signedOutput, [lobe, node]),
    firstDensity = await observe(session, commit, densityOutput, [lobe, node], 1);
  commit = await session.advance(1);
  const secondSigned = await observe(session, commit, signedOutput, [lobe, node]),
    secondDensity = await observe(session, commit, densityOutput, [lobe, node], 1);
  const signedA = firstSigned[0].components[0],
    signedB = secondSigned[0].components[0],
    densityA = firstDensity[0].components[0],
    densityB = secondDensity[0].components[0];
  expect(Math.abs(signedA)).toBeGreaterThan(0.2);
  expect(signedA * signedB).toBeLessThan(0);
  expect(Math.abs(firstSigned[1].components[0])).toBeLessThan(1e-3);
  expect(Math.abs(secondSigned[1].components[0])).toBeLessThan(1e-3);
  expect(densityA).toBeGreaterThan(0.1);
  expect(Math.abs(densityA - densityB)).toBeLessThan(1e-4);
  expect(Math.abs(firstDensity[1].components[0])).toBeLessThan(1e-3);
  expect(Math.abs(secondDensity[1].components[0])).toBeLessThan(1e-3);

  await page.viewport(1280, 900);
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initialMainRecipe());
  const controller = mounted.controller;
  await controller.ready;
  await expect.poll(() => controller.available.value).toBe(true);
  await page.getByRole('button', { name: 'Browse scenes', exact: true }).click();
  const browser = page.getByRole('dialog', { name: 'Scene browser', exact: true });
  await browser.getByRole('searchbox', { name: 'Search scenes' }).fill('Chladni mode');
  const card = () => host!.querySelector<HTMLButtonElement>(`[data-scene-card="${sceneId}"]`);
  await expect.poll(() => card()?.getAttribute('aria-pressed')).toBe('true');
  await expect.element(browser.getByText(/Watch the idealized 3,5 plate mode reverse/)).toBeVisible();
  await page.screenshot({
    path: browserScreenshotPath('chladni-mode-browse.png'),
    element: host.querySelector('dialog')!,
  });
  await browser.getByRole('button', { name: 'Open', exact: true }).click();
  await expect
    .poll(() => controller.acceptedView.workspace.viewState.provenance)
    .toMatchObject({ id: sceneId });
  expect(controller.workspace.value.playback).toMatchObject({ playing: true, speed: 1 });
  const firstView = controller.workspace.value.viewState.views[0];
  expect(firstView.subject).toMatchObject({ object: `${sceneId}-view`, output: 'value' });
  expect(
    firstView.look.layers?.some((layer) => layer.kind === 'contours' && layer.levels !== undefined),
  ).toBe(true);
  expect(colorScaleOf(firstView.look).palette).toBe('berlin');

  const canvasView = () => host!.querySelector<HTMLCanvasElement>('canvas[aria-label="Rendered field"]')!,
    stage = () => host!.querySelector<HTMLElement>('.explorer-stage')!;
  const presentedChladni = (minimumTime = 1) => {
    const presented = controller.presentedScene(0);
    const provenance = presented?.workspace.viewState.provenance;
    return presented &&
      provenance?.kind === 'preset' &&
      provenance.id === sceneId &&
      presented.commit.time > minimumTime &&
      !host!.querySelector('[data-morph]')
      ? presented
      : undefined;
  };
  await expect.poll(() => controller.committed.value?.time ?? 0).toBeGreaterThan(1);
  await expect.poll(() => host!.querySelector('[data-morph]')).toBeNull();
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await applied(controller);
  await expect.poll(() => presentedChladni(), { timeout: 20_000 }).toBeTruthy();
  await page.screenshot({ path: browserScreenshotPath('chladni-mode-phase-a.png'), element: stage() });
  const firstPhaseTime = presentedChladni()!.commit.time,
    firstFrame = canvasView().toDataURL();
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect
    .poll(() => controller.committed.value?.time ?? 0, { timeout: 10_000 })
    .toBeGreaterThan(firstPhaseTime + 1);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await applied(controller);
  await expect.poll(() => presentedChladni(firstPhaseTime + 1), { timeout: 20_000 }).toBeTruthy();
  const secondFrame = canvasView().toDataURL();
  await page.screenshot({ path: browserScreenshotPath('chladni-mode-phase-b.png'), element: stage() });
  expect(secondFrame).not.toBe(firstFrame);
  expect(controller.error.value).toBe('');

  const addView = Array.from(host.querySelectorAll('button')).find(
    (button) => button.textContent === 'Add view',
  );
  expect(addView).toBeDefined();
  addView!.click();
  await expect.poll(() => controller.workspace.value.viewState.views).toHaveLength(2);
  const show = showPicker(host!);
  show.open();
  const density = show.options.find((option) => option.textContent?.trim() === 'Sources · density');
  expect(density).toBeDefined();
  show.choose(density!.value);
  await expect
    .poll(() => controller.workspace.value.viewState.views[1].subject)
    .toMatchObject({ object: `${sceneId}-sources`, output: 'amplitude', derive: [{ op: 'density' }] });
  expect(controller.workspace.value.viewState.views[0].subject).toMatchObject({
    object: `${sceneId}-view`,
    output: 'value',
  });
}, 60_000);
