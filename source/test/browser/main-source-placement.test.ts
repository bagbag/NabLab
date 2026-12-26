import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import type { FieldGroupDefinition, FieldObjectDefinition } from '../../model/field-document';
import { decodeFieldRecipe, encodeFieldRecipe } from '../../model/field-recipe';
import { withViewLookChanges } from '../../model/field-workspace';
import { createViewTransform, viewWorldToCss } from '../../model/view-transform';
import { openPanel, pickTool } from '../fixtures/explorer-shell';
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
    (candidate) => candidate.getAttribute('aria-label') === name || candidate.textContent?.trim() === name,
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
  if (entry === 'Edit') {
    pickTool('e');
  }
  openPanel('Objects');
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

test('Charge Dance adds an orbital through its density-as-influence read, samples it and round-trips v3', async () => {
  await page.viewport(1280, 900);
  const initial = initialMainRecipe('charge-dance', 17);
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const controller = mounted.controller;
  await controller.ready;
  await expect.poll(() => controller.available.value).toBe(true);

  const shownObject = controller.workspace.value.viewState.views[0].subject.object;
  const scalarGroup = all(controller.acceptedView.document.root).find(
    (node): node is FieldGroupDefinition =>
      node.id === shownObject &&
      node.kind === 'group' &&
      node.aggregate?.kind === 'scalar' &&
      node.aggregate.units === 'dimensionless',
  );
  expect(scalarGroup).toBeDefined();
  controller.setWorkspace({ ...controller.workspace.value, selection: [scalarGroup!.id] });
  const view = controller.workspace.value.viewState.views[0].id,
    point = [0.5, 0.5] as const,
    before = await controller.readValueAt(view, point, 'threshold');
  expect(before).not.toBeNull();

  await controller.addSource('orbital-1s');
  await expect
    .poll(() =>
      controller.acceptedView.document.root.children
        .flatMap(all)
        .find((node) => node.kind === 'complex-field' && node.producer.kind === 'orbital'),
    )
    .toBeDefined();
  const orbital = all(controller.acceptedView.document.root).find(
      (node) => node.kind === 'complex-field' && node.producer.kind === 'orbital',
    )!,
    currentGroup = all(controller.acceptedView.document.root).find((node) => node.id === scalarGroup!.id);
  if (currentGroup?.kind !== 'group' || currentGroup.aggregate?.kind !== 'scalar') {
    throw Error('The selected dimensionless reducer was not retained');
  }
  const read = currentGroup.aggregate.childOutputs?.[orbital.id];
  expect(read).toEqual({ output: 'amplitude', derive: [{ op: 'density-influence' }] });

  const after = await controller.readValueAt(view, point, 'threshold');
  const densityInfluence = {
    object: orbital.id,
    output: 'amplitude',
    derive: [{ op: 'density-influence' }],
  } as const;
  expect(controller.outputUnits(densityInfluence)).toBe('dimensionless');
  controller.startSolo(densityInfluence, 'density as influence');
  await expect
    .poll(() => controller.acceptedView.workspace.viewState.views[0].subject)
    .toEqual(densityInfluence);
  const direct = await controller.readValueAt(view, point, 'threshold');
  controller.endSolo();
  expect(after).not.toBeNull();
  expect(direct).not.toBeNull();
  expect(direct!).toBeGreaterThan(0);
  expect(Math.abs(after! - before! - direct!)).toBeLessThan(1e-4);

  await controller.edit([{ kind: 'set-enabled', targets: [orbital.id], enabled: false }]);
  const disabled = await controller.readValueAt(view, point, 'threshold');
  expect(disabled).not.toBeNull();
  expect(Math.abs(after! - disabled! - direct!)).toBeLessThan(1e-4);
  const disabledGroup = all(controller.acceptedView.document.root).find(
    (node) => node.id === scalarGroup!.id,
  );
  expect(
    disabledGroup?.kind === 'group' &&
      disabledGroup.aggregate?.kind === 'scalar' &&
      disabledGroup.aggregate.childOutputs?.[orbital.id],
  ).toEqual(read);

  await controller.edit([{ kind: 'set-enabled', targets: [orbital.id], enabled: true }]);
  const reenabled = await controller.readValueAt(view, point, 'threshold');
  expect(reenabled).not.toBeNull();
  expect(Math.abs(reenabled! - after!)).toBeLessThan(1e-4);

  const encoded = encodeFieldRecipe(controller.acceptedView.document, controller.workspace.value),
    decoded = decodeFieldRecipe(encoded);
  expect(decoded.document.root).toEqual(controller.acceptedView.document.root);
  expect(encoded).toContain('density-influence');

  controller.setWorkspace(
    withViewLookChanges(controller.workspace.value, [view], {
      layers: { field: { draw: 'source-colors' } },
    }),
  );
  await expect
    .poll(() => {
      const scene = controller.presentedScene(view),
        bounds = host!.querySelector<HTMLElement>('.explorer-stage')!.getBoundingClientRect(),
        presentedView = scene?.workspace.viewState.views.find((item) => item.id === view),
        draw = presentedView?.look.layers.find((layer) => layer.kind === 'field')?.draw;
      return (
        draw === 'source-colors' &&
        Math.abs(scene!.submitted.raster.cssWidth - bounds.width) < 0.5 &&
        Math.abs(scene!.submitted.raster.cssHeight - bounds.height) < 0.5
      );
    })
    .toBe(true);
  expect(controller.error.value).toBe('');

  controller.undo();
  await expect
    .poll(() => all(controller.acceptedView.document.root).find((node) => node.id === orbital.id)?.enabled)
    .toBe(false);
  controller.undo();
  await expect
    .poll(() => all(controller.acceptedView.document.root).find((node) => node.id === orbital.id)?.enabled)
    .toBe(true);
  controller.undo();
  await expect
    .poll(() => all(controller.acceptedView.document.root).some((node) => node.id === orbital.id))
    .toBe(false);
  expect(controller.acceptedView.document.root).toEqual(initial.document.root);

  await controller.replace(decoded.document, decoded.workspace);
  await expect.poll(() => controller.replacementPending.value).toBe(false);
  await expect
    .poll(() => all(controller.acceptedView.document.root).some((node) => node.id === orbital.id))
    .toBe(true);
  const reopened = await controller.readValueAt(view, point, 'threshold');
  expect(reopened).not.toBeNull();
  expect(Math.abs(reopened! - after!)).toBeLessThan(1e-4);
  expect(controller.error.value).toBe('');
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
  const box = host!.querySelector<HTMLInputElement>('input[role="spinbutton"]')!;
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
