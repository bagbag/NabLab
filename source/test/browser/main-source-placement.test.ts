import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import type { FieldObjectDefinition } from '../../model/field-document';
import { createViewTransform, viewWorldToCss } from '../../model/view-transform';
import { viewRaster } from '../fixtures/view-raster';

let host: HTMLDivElement | undefined;
let mounted: ReturnType<typeof mountMainExplorer> | undefined;
afterEach(() => {
  mounted?.dispose();
  host?.remove();
  mounted = undefined;
  host = undefined;
});

const button = (name: string) => {
  const found = Array.from(host!.querySelectorAll('button')).find(
    (candidate) => candidate.textContent?.trim() === name,
  );
  if (!found) {
    throw Error(`Missing button '${name}'`);
  }
  return found;
};
const all = (node: FieldObjectDefinition): FieldObjectDefinition[] => [
  node,
  ...(node.kind === 'group' ? node.children.flatMap(all) : []),
];
const press = (key: string, init: KeyboardEventInit = {}) =>
  window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));

async function mount(entry: 'Edit' | 'Objects' = 'Edit') {
  await page.viewport(1280, 900);
  const initial = initialMainRecipe();
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const controller = mounted.controller;
  await controller.ready;
  await expect.poll(() => controller.available.value).toBe(true);
  await expect.poll(() => viewRaster(controller).cssWidth).toBeGreaterThan(0);
  button(entry).click();
  await expect.poll(() => controller.workspace.value.tool).toBe(entry === 'Edit' ? 'edit' : 'pan');
  await expect
    .poll(() => host!.querySelector('[role="tab"][aria-selected="true"]')?.textContent)
    .toBe('Objects');
  const nodes = () => all(controller.acceptedView.document.root);
  const stage = host.querySelector<HTMLElement>('.explorer-stage')!;
  const pointerAt = (x: number, y: number) => {
    const bounds = stage.getBoundingClientRect();
    const transform = createViewTransform(controller.workspace.value.camera, {
      ...viewRaster(controller),
      cssWidth: bounds.width,
      cssHeight: bounds.height,
    });
    const css = viewWorldToCss(transform, { x, y });
    return { clientX: bounds.left + css.x, clientY: bounds.top + css.y };
  };
  const fire = (type: string, x: number, y: number) =>
    stage.dispatchEvent(
      new PointerEvent(type, { bubbles: true, pointerId: 5, button: 0, ...pointerAt(x, y) }),
    );
  return { controller, nodes, stage, fire, pointerAt };
}

test('adding from Objects in Pan shows a placement ghost, places at the click, and undoes in one step', async () => {
  const { controller, nodes, stage, fire, pointerAt } = await mount('Objects');
  const before = new Set(nodes().map(({ id }) => id));
  host!.querySelector<HTMLElement>('.explorer-object-add')!.click();
  button('Charge').click();
  expect(controller.placement.value).toBe('blob');
  expect(stage.querySelector('.explorer-placement-ghost')).toBeNull();
  expect(controller.workspace.value.tool).toBe('pan');
  fire('pointermove', 0.4, 0.4);
  await expect.poll(() => stage.querySelector('.explorer-placement-ghost')?.textContent).toBe('Charge');
  fire('pointermove', 0.2, 0.7);
  const ghost = stage.querySelector<HTMLElement>('.explorer-placement-ghost')!;
  const expected = pointerAt(0.2, 0.7);
  await expect
    .poll(() =>
      Math.abs(
        ghost.getBoundingClientRect().left + ghost.getBoundingClientRect().width / 2 - expected.clientX,
      ),
    )
    .toBeLessThan(1);
  expect(nodes().length).toBe(before.size);

  fire('pointerdown', 0.2, 0.7);
  await expect.poll(() => nodes().find((node) => !before.has(node.id))).toBeDefined();
  const added = nodes().find((node) => !before.has(node.id))!;
  expect(added.frame.x).toBeCloseTo(0.2, 3);
  expect(added.frame.y).toBeCloseTo(0.7, 3);
  expect(controller.placement.value).toBeNull();
  expect(stage.querySelector('.explorer-placement-ghost')).toBeNull();

  button('Undo').click();
  await expect.poll(() => host!.querySelector('.explorer-toast')?.textContent).toBe('Undo: Add Source');
  await expect.poll(() => nodes().some(({ id }) => id === added.id)).toBe(false);
  expect(controller.error.value).toBe('');
});

test('Escape and another tool cancel an armed placement without adding anything', async () => {
  const { controller, nodes, fire } = await mount();
  const count = nodes().length;
  host!.querySelector<HTMLElement>('.explorer-object-add')!.click();
  button('Charge').click();
  press('Escape');
  expect(controller.placement.value).toBeNull();
  fire('pointerdown', 0.3, 0.3);
  host!.querySelector<HTMLElement>('.explorer-object-add')!.click();
  button('Wall').click();
  expect(controller.placement.value).toBe('wall');
  press('h');
  await expect.poll(() => controller.workspace.value.tool).toBe('pan');
  expect(controller.placement.value).toBeNull();
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(nodes().length).toBe(count);
});

test('Delete removes and D duplicates the selection, each one Undo step; typing fields keep their keys', async () => {
  const { controller, nodes } = await mount();
  const existing = new Set(nodes().map(({ id }) => id));
  host!.querySelector<HTMLElement>('.explorer-object-add')!.click();
  button('Add source at centre').click();
  await expect.poll(() => nodes().find((node) => !existing.has(node.id))).toBeDefined();
  const source = nodes().find((node) => !existing.has(node.id))!;
  controller.selectObject(source.id, { extend: false });
  const total = nodes().length;

  press('d');
  await expect.poll(() => nodes().length).toBe(total + 1);
  const copy = nodes().find((node) => node.id === controller.workspace.value.selection[0])!;
  expect(copy.id).not.toBe(source.id);
  expect(copy.frame.x).toBeCloseTo(source.frame.x + 0.03, 6);
  expect(copy.frame.y).toBeCloseTo(source.frame.y + 0.03, 6);
  expect(controller.workspace.value.selection).toEqual([copy.id]);
  button('Undo').click();
  await expect.poll(() => host!.querySelector('.explorer-toast')?.textContent).toBe('Undo: Duplicate');
  await expect.poll(() => nodes().length).toBe(total);

  // Ctrl/Cmd+D stays the browser's.
  press('d', { ctrlKey: true });
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(nodes().length).toBe(total);

  // A number box keeps Delete and D.
  const box = host!.querySelector<HTMLInputElement>('input[type="number"]')!;
  box.focus();
  box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true }));
  box.dispatchEvent(new KeyboardEvent('keydown', { key: 'd', bubbles: true, cancelable: true }));
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(nodes().length).toBe(total);
  box.blur();

  controller.selectObject(source.id, { extend: false });
  press('Delete');
  await expect.poll(() => nodes().some(({ id }) => id === source.id)).toBe(false);
  button('Undo').click();
  await expect.poll(() => nodes().some(({ id }) => id === source.id)).toBe(true);
  expect(controller.error.value).toBe('');
});
