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
  const target = nodes(initial.document.root).find(
    (node) => node.kind === 'field' && node.producer.kind === 'influence',
  );
  if (target?.kind !== 'field' || target.producer.kind !== 'influence') {
    throw Error('Missing scalar influence fixture');
  }
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const controller = mounted.controller;
  await controller.ready;
  await applied(controller);
  const strip = () => host!.querySelector<HTMLElement>('[aria-label="Explorer controls"]')!;
  const transport = () => strip().querySelector<HTMLButtonElement>('[data-key="Space"]')!;

  // Make the source custom through the editor, which activates its code.
  Array.from(host.querySelectorAll('button'))
    .find((button) => button.textContent === 'Edit')!
    .click();
  await expect.poll(() => controller.workspace.value.tool).toBe('edit');
  Array.from(host.querySelectorAll('.explorer-source-row label'))
    .find((label) => label.textContent?.trim() === target.name)!
    .querySelector('input')!
    .click();
  await expect.poll(() => controller.workspace.value.selection).toEqual([target.id]);
  const shape = Array.from(host.querySelectorAll('label'))
    .find((label) => label.textContent?.startsWith('Shape function'))!
    .querySelector('select')!;
  shape.value = 'custom';
  shape.dispatchEvent(new Event('change', { bubbles: true }));
  await expect.poll(() => host!.querySelector('[aria-label="JavaScript source"]')).not.toBeNull();
  const editor = host.querySelector<HTMLTextAreaElement>('[aria-label="JavaScript source"]')!;
  editor.value = hangingCode;
  editor.dispatchEvent(new Event('input', { bubbles: true }));
  await expect.poll(() => controller.activatedCustomCode.value.get(target.id)).toBe(hangingCode);
  await applied(controller);
  transport().click();

  // Time passes while it plays, then the source hangs; the 2 s watchdog ends the evaluator.
  await expect.poll(() => controller.error.value, { timeout: 15000 }).toContain('timed out');
  await expect.poll(() => controller.workspace.value.playback.playing).toBe(false);
  expect(transport().textContent).toBe('Play');
  expect(host.textContent).toContain('timed out');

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
  editor.value = fixedCode;
  editor.dispatchEvent(new Event('input', { bubbles: true }));
  await expect.poll(() => controller.activatedCustomCode.value.get(target.id)).toBe(fixedCode);
  await applied(controller);
  transport().click();
  await expect.poll(() => controller.workspace.value.playback.playing).toBe(true);
  await expect.poll(() => controller.committed.value!.time, { timeout: 10000 }).toBeGreaterThan(kept.time);
  expect(controller.error.value).toBe('');
});
