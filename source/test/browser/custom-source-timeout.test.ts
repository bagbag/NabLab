import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import type { FieldObjectDefinition } from '../../model/field-document';
import { applied } from '../fixtures/frame-pump';

let host: HTMLDivElement | undefined;
let mounted: ReturnType<typeof mountMainExplorer> | undefined;
afterEach(() => {
  mounted?.dispose();
  host?.remove();
  mounted = undefined;
  host = undefined;
});

function nodes(node: FieldObjectDefinition): FieldObjectDefinition[] {
  return [node, ...(node.kind === 'group' ? node.children.flatMap(nodes) : [])];
}

/** Draws fine until the clock passes 0.3, then never returns. */
const hangingCode = '(x, y, t, softness) => { if (t > 0.3) { while (true) {} } return 0.5; }';
const fixedCode = '(x, y, t, softness) => 0.4';

test('a hanging custom source shows its message, pauses, keeps the last picture and resumes on Play once fixed', async () => {
  await page.viewport(1280, 900);
  const initial = initialMainRecipe();
  const [healthy, target] = nodes(initial.document.root).filter(
    (node) => node.kind === 'field' && node.producer.kind === 'influence',
  );
  if (!healthy || !target) {
    throw Error('Missing two scalar influence fixtures');
  }
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const controller = mounted.controller;
  await controller.ready;
  await applied(controller);
  const transport = () =>
    host!.querySelector<HTMLButtonElement>('[aria-label="Playback"] [aria-keyshortcuts="Space"]')!;

  // Make the source custom through the editor, which activates its code.
  Array.from(host.querySelectorAll('button'))
    .find((button) => button.textContent === 'Edit')!
    .click();
  await expect.poll(() => controller.workspace.value.tool).toBe('edit');
  const setCode = async (object: FieldObjectDefinition, code: string) => {
    Array.from(host!.querySelectorAll<HTMLElement>('[role="treeitem"]'))
      .find((label) => label.getAttribute('aria-label') === object.name)!
      .click();
    await expect.poll(() => controller.workspace.value.selection).toEqual([object.id]);
    const shape = Array.from(host!.querySelectorAll('label'))
      .find((label) => label.textContent?.startsWith('Shape function'))!
      .querySelector('select')!;
    shape.value = 'custom';
    shape.dispatchEvent(new Event('change', { bubbles: true }));
    await expect.poll(() => host!.querySelector('[aria-label="JavaScript source"]')).not.toBeNull();
    const editor = host!.querySelector<HTMLTextAreaElement>('[aria-label="JavaScript source"]')!;
    editor.value = code;
    editor.dispatchEvent(new Event('input', { bubbles: true }));
    await expect.poll(() => controller.activatedCustomCode.value.get(object.id)).toBe(code);
    await applied(controller);
  };
  await setCode(healthy, fixedCode);
  await setCode(target, hangingCode);
  transport().click();

  // Time passes while it plays, then the source hangs; the 2 s watchdog ends the evaluator.
  await expect.poll(() => controller.error.value, { timeout: 15000 }).toContain('timed out');
  expect(controller.customTimeoutSourceId.value).toBe(target.id);
  expect(controller.activatedCustomCode.value.get(healthy.id)).toBe(fixedCode);
  await expect.poll(() => controller.workspace.value.playback.playing).toBe(false);
  expect(transport().textContent).toBe('Play');
  expect(host.textContent).toContain('timed out');
  expect(
    host.querySelector(`[data-object-row="object:${target.id}"] .explorer-object-summary`)?.textContent,
  ).toContain('Running at timeout');
  const openSource = Array.from(host.querySelectorAll('button')).find(
    (button) => button.textContent?.trim() === `Open ${target.name}`,
  );
  expect(openSource).toBeDefined();
  openSource!.click();
  await expect.poll(() => document.activeElement?.getAttribute('aria-label')).toBe('JavaScript source');

  // The last accepted picture stays: the canvas is still there and the accepted state did not move.
  const kept = controller.committed.value!;
  expect(kept.time).toBeGreaterThan(0);
  expect(kept.time).toBeLessThanOrEqual(0.3 + 0.2);
  const canvas = host.querySelector<HTMLCanvasElement>('.explorer-stage canvas')!;
  expect(canvas.width).toBeGreaterThan(0);
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(controller.committed.value!.time).toBe(kept.time);
  expect(controller.workspace.value.playback.playing).toBe(false);

  // Fix the code in the editor, then Play resumes on a fresh evaluator.
  const editor = host.querySelector<HTMLTextAreaElement>('[aria-label="JavaScript source"]')!;
  editor.value = fixedCode;
  editor.dispatchEvent(new Event('input', { bubbles: true }));
  await expect.poll(() => controller.activatedCustomCode.value.get(target.id)).toBe(fixedCode);
  await applied(controller);
  transport().click();
  await expect.poll(() => controller.workspace.value.playback.playing).toBe(true);
  await expect.poll(() => controller.committed.value!.time, { timeout: 10000 }).toBeGreaterThan(kept.time);
  expect(controller.error.value).toBe('');
  expect(controller.customTimeoutSourceId.value).toBeNull();
});
