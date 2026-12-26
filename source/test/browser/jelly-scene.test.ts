import { expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { passLook } from '../../looks';
import type { FieldGroupDefinition } from '../../model/field-document';
import { sameFieldGeneration } from '../../model/field-generation';
import { decodeFieldRecipe, encodeFieldRecipe } from '../../model/field-recipe';
import { openPanel, pickTool } from '../fixtures/explorer-shell';
import { applied } from '../fixtures/frame-pump';
import { browserScreenshotPath } from './browser-artifact-path';

test('Jelly wobbles in Browse and a paused warp edit agrees with the native depth probes', async () => {
  await page.viewport(1440, 900);
  const initial = initialMainRecipe('shape-union');
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  const host = document.createElement('div');
  document.body.append(host);
  let mounted = mountMainExplorer(host, initial);
  let controller = mounted.controller;
  const playback = page.getByRole('region', { name: 'Playback' });
  const point = [0.7, 0.52] as const;
  const read = async (object: string) => {
    controller.handle({ kind: 'select-output', views: [0], output: { object, output: 'value' } });
    await expect
      .poll(() => controller.acceptedView.workspace.viewState.views[0]?.subject.object)
      .toBe(object);
    controller.setProbes({ point: { view: 0, position: point }, line: null, recording: false });
    controller.clearProbes();
    await expect.poll(() => controller.canCaptureProbes).toBe(true);
    controller.captureProbes();
    await expect
      .poll(() => {
        const frame = controller.committed.value;
        return frame && sameFieldGeneration(controller.pointReading.value?.generation, frame.generation);
      })
      .toBe(true);
    return controller.pointReading.value!.value!;
  };
  try {
    await controller.ready;
    await applied(controller);
    await page.getByRole('button', { name: 'All scenes', exact: true }).click();
    const browser = page.getByRole('dialog', { name: 'Scene browser' });
    await browser.getByRole('searchbox', { name: 'Search scenes' }).fill('Jelly');
    await browser.getByRole('button', { name: 'Open', exact: true }).click();
    await expect
      .poll(() => controller.acceptedView.workspace.viewState.provenance)
      .toMatchObject({ id: 'shape-jelly' });
    if (controller.acceptedView.workspace.playback.playing) {
      await playback.getByRole('button', { name: 'Pause', exact: true }).click();
    }
    await expect.poll(() => controller.acceptedView.workspace.playback.playing).toBe(false);
    const view = controller.acceptedView.workspace.viewState.views[0]!;
    expect(passLook(view.look, view.subject, controller.outputAvailable).look.offsetRings).toBe(true);
    const first = await read('jelly');
    const firstTime = controller.committed.value!.time;
    await playback.getByRole('button', { name: 'Play', exact: true }).click();
    await expect
      .poll(() => controller.committed.value?.time ?? 0, { timeout: 10_000 })
      .toBeGreaterThan(firstTime + 1.25);
    await playback.getByRole('button', { name: 'Pause', exact: true }).click();
    await expect.poll(() => controller.acceptedView.workspace.playback.playing).toBe(false);
    expect(Math.abs((await read('jelly')) - first)).toBeGreaterThan(0.002);
    await page.screenshot({ path: browserScreenshotPath('jelly-paused.png'), element: host });

    pickTool('e');
    openPanel('Objects');
    await controller.selectObject('jelly');
    const strength = host.querySelector<HTMLInputElement>('#explorer-group-warp-strength')!;
    const warp = () => {
      const group = controller.acceptedView.document.root.children[0] as FieldGroupDefinition;
      return group.aggregate?.kind === 'scalar' && group.aggregate.warp;
    };
    strength.focus();
    strength.value = '0';
    strength.dispatchEvent(new Event('input', { bubbles: true }));
    strength.blur();
    await expect.poll(warp).toMatchObject({ strength: 0, scale: 0.27, speed: 1.5 });
    await expect.poll(() => controller.undoLabel).toBe('Warp');
    controller.undo();
    await expect.poll(warp).toMatchObject({ strength: 0.29 });

    const snapshot = controller.acceptedView;
    const outer = snapshot.document.root.children[0] as FieldGroupDefinition;
    if (outer.aggregate?.kind !== 'scalar') {
      throw Error('Jelly needs its Shape group');
    }
    const inner: FieldGroupDefinition = {
      ...outer,
      id: 'jelly-inner',
      name: 'Inner',
      children: [outer.children[0]!],
      aggregate: { ...outer.aggregate, warp: { strength: 0.18, scale: 0.57, speed: 2 } },
    };
    const document = {
      ...snapshot.document,
      root: {
        ...snapshot.document.root,
        children: [{ ...outer, children: [inner, ...outer.children.slice(1)] }],
      },
    };
    const saved = decodeFieldRecipe(encodeFieldRecipe(document, snapshot.workspace));
    mounted.dispose();
    mounted = mountMainExplorer(host, saved);
    controller = mounted.controller;
    await controller.ready;
    await applied(controller);
    await read('jelly');
    expect(warp()).toMatchObject({ strength: 0.29, scale: 0.27, speed: 1.5 });
    controller.setContributionsWanted(true);
    await expect
      .poll(
        () =>
          typeof controller.pointContributions.value?.terms.find(({ object }) => object === 'jelly-left')
            ?.value,
      )
      .toBe('number');
    const part = controller.pointContributions.value!.terms.find(
      ({ object }) => object === 'jelly-left',
    )!.value!;
    const at = controller.committed.value!.time;
    expect(await read('jelly-left')).toBeCloseTo(part, 5);
    expect(controller.committed.value!.time).toBe(at);
    expect(controller.outputDistanceAccuracy({ object: 'jelly-left', output: 'value' })).toBe('approximate');
    expect(controller.error.value).toBe('');
  } finally {
    mounted.dispose();
    host.remove();
  }
});
