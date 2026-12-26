import { afterEach, expect, test, vi } from 'vite-plus/test';
import { page, userEvent } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import type { FieldObjectDefinition } from '../../model/field-document';
import {
  createViewTransform,
  viewCssToWorld,
  viewWorldToCss,
  viewZoomRange,
} from '../../model/view-transform';
import { openPanel, pickTool } from '../fixtures/explorer-shell';
import { applied, stillView } from '../fixtures/frame-pump';

let host: HTMLDivElement | undefined;
let mounted: ReturnType<typeof mountMainExplorer> | undefined;
afterEach(() => {
  mounted?.dispose();
  mounted = undefined;
  host?.remove();
  host = undefined;
});

async function mount(workspace: Partial<ReturnType<typeof initialMainRecipe>['workspace']> = {}) {
  await page.viewport(1600, 900);
  const initial = initialMainRecipe();
  initial.workspace = {
    ...initial.workspace,
    playback: { playing: false, speed: 1 },
    ...workspace,
  };
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  await mounted.controller.ready;
  await applied(mounted!.controller);
  await expect.poll(() => mounted!.controller.presentedScene(0)?.view.raster.cssWidth).toBe(1600);
  openPanel('Look');
  await expect.poll(() => selectedTab()).toBe('Look');
  return {
    controller: mounted.controller,
    stage: host.querySelector<HTMLElement>('.explorer-stage')!,
    panel: host.querySelector<HTMLElement>('.explorer-floating-panel')!,
  };
}

function spyOnStage(stage: HTMLElement) {
  const received = vi.fn();
  for (const type of ['pointerdown', 'pointermove', 'pointerup', 'click']) {
    stage.addEventListener(type, received);
  }
  return received;
}

function namedButton(name: string) {
  return Array.from(host!.querySelectorAll('button')).find(
    (button) => button.getAttribute('aria-label') === name || button.textContent === name,
  )!;
}

test('real pointer pans on the uncovered stage and a drag over the panel does not', async () => {
  const { controller, stage, panel } = await mount();
  namedButton('Hand').click();
  await expect.poll(() => controller.workspace.value.tool).toBe('pan');
  const start = controller.workspace.value.camera;

  const received = spyOnStage(stage);
  await userEvent.dragAndDrop(panel.querySelector('.explorer-floating-panel-body')!, panel, {
    sourcePosition: { x: 5, y: 5 },
    targetPosition: { x: 40, y: 200 },
  });
  expect(received).not.toHaveBeenCalled();
  expect(controller.workspace.value.camera).toEqual(start);

  await userEvent.dragAndDrop(stage, stage, {
    sourcePosition: { x: 700, y: 300 },
    targetPosition: { x: 850, y: 450 },
  });
  await expect.poll(() => controller.workspace.value.camera).not.toEqual(start);
});

test('wheel and pinch zoom about the cursor and a wheel over the panel does nothing', async () => {
  const { controller, stage, panel } = await mount();
  const bounds = stage.getBoundingClientRect(),
    at = { clientX: 300, clientY: 250 },
    worldUnder = (camera: typeof controller.workspace.value.camera) =>
      viewCssToWorld(createViewTransform(camera, controller.presentedScene(0)!.view.raster), {
        x: at.clientX - bounds.left,
        y: at.clientY - bounds.top,
      });
  const wheel = (target: HTMLElement, init: WheelEventInit) => {
    const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, ...at, ...init });
    target.dispatchEvent(event);
    return event;
  };
  const start = controller.workspace.value.camera,
    anchor = worldUnder(start);

  expect(wheel(stage, { deltaY: -300 }).defaultPrevented).toBe(true);
  const zoomed = controller.workspace.value.camera;
  expect(zoomed.zoom).toBeCloseTo(start.zoom * Math.exp(0.45), 6);
  expect(worldUnder(zoomed).x).toBeCloseTo(anchor.x, 6);
  expect(worldUnder(zoomed).y).toBeCloseTo(anchor.y, 6);

  // A trackpad pinch arrives as ctrl plus wheel.
  wheel(stage, { deltaY: 200, ctrlKey: true });
  const pinched = controller.workspace.value.camera;
  expect(pinched.zoom).toBeLessThan(zoomed.zoom);
  expect(worldUnder(pinched).x).toBeCloseTo(anchor.x, 6);

  wheel(stage, { deltaY: -100000 });
  expect(controller.workspace.value.camera.zoom).toBe(viewZoomRange.max);
  wheel(stage, { deltaY: 100000 });
  expect(controller.workspace.value.camera.zoom).toBe(viewZoomRange.min);
  // Zoom is not a document edit, as with the Zoom input: no Undo step.
  expect(controller.canUndo).toBe(false);

  const before = controller.workspace.value.camera;
  wheel(panel, { deltaY: -300, clientX: panel.getBoundingClientRect().left + 40, clientY: 60 });
  expect(controller.workspace.value.camera).toEqual(before);
});

test('real pointer places a probe through the stage once the panel over it is closed', async () => {
  const { controller, stage, panel } = await mount();
  namedButton('Probe').click();
  await expect.poll(() => controller.workspace.value.tool).toBe('point');
  await expect.poll(selectedTab).toBe('Measure');
  const placed = controller.workspace.value.probes.point!.position;

  const bounds = panel.getBoundingClientRect();
  const covered = { x: Math.round(bounds.left + 5), y: Math.round(bounds.top + 200) };
  const received = spyOnStage(stage);
  await page.elementLocator(panel).click({ position: { x: 5, y: 200 } });
  expect(received).not.toHaveBeenCalled();
  expect(controller.workspace.value.probes.point!.position).toEqual(placed);

  namedButton('Hide panel').click();
  await expect.poll(() => panel.hidden).toBe(true);
  await page.elementLocator(stage).click({ position: covered });
  expect(received).toHaveBeenCalled();
  await expect.poll(() => controller.workspace.value.probes.point!.position).not.toEqual(placed);
  // Picking a tool never opens a closed panel.
  namedButton('Hand').click();
  namedButton('Probe').click();
  await expect.poll(() => controller.workspace.value.tool).toBe('point');
  expect(panel.hidden).toBe(true);
});

test('the scene stays clear of the card and an open panel, with the saved camera unchanged', async () => {
  const { controller, stage, panel } = await mount();
  const camera = controller.workspace.value.camera;
  const view = () => controller.presentedScene(0)!.view;
  const card = host!.querySelector<HTMLElement>('.explorer-card')!;
  const edge = (x: number) => viewWorldToCss(view(), { x, y: 0.5 }).x;
  await expect.poll(() => edge(1)).toBeLessThan(panel.getBoundingClientRect().left);
  expect(edge(0)).toBeGreaterThan(card.getBoundingClientRect().right);

  // A real click at the centre of the picture lands on the camera centre, so pointer and picture agree.
  namedButton('Probe').click();
  await expect.poll(() => controller.workspace.value.tool).toBe('point');
  await stillView(controller);
  const { x, y } = view().center;
  await page.elementLocator(stage).click({ position: { x: Math.round(x), y: Math.round(y) } });
  await expect.poll(() => controller.workspace.value.probes.point!.position[0]).toBeCloseTo(camera.x, 2);
  expect(controller.workspace.value.probes.point!.position[1]).toBeCloseTo(camera.y, 2);

  namedButton('Hide panel').click();
  await expect.poll(() => view().center.x).toBe(800);
  expect(controller.workspace.value.camera).toEqual(camera);
});

test('Back to full view shows only while the camera is away from the opening view', async () => {
  const { controller, stage } = await mount();
  const back = () => host!.querySelector<HTMLElement>('.explorer-full-view');
  const camera = controller.workspace.value.camera;
  expect(back()).toBeNull();
  stage.dispatchEvent(
    new WheelEvent('wheel', { bubbles: true, cancelable: true, clientX: 700, clientY: 400, deltaY: -300 }),
  );
  await expect.poll(back).not.toBeNull();
  back()!.click();
  await expect.poll(() => controller.workspace.value.camera).toEqual(camera);
  await expect.poll(back).toBeNull();
});

test('with Hand a click selects the thing under it, an empty click clears, and neither edits the scene', async () => {
  const { controller, stage } = await mount();
  namedButton('Hide panel').click();
  await expect.poll(() => controller.presentedScene(0)!.view.center.x).toBe(800);
  const view = controller.presentedScene(0)!.view;
  const source = Object.values(controller.acceptedView.commit!.poses).at(-1)!.frame;
  const at = viewWorldToCss(view, source);
  const click = (point: { x: number; y: number }) =>
    page.elementLocator(stage).click({ position: { x: Math.round(point.x), y: Math.round(point.y) } });
  await click(at);
  await expect.poll(() => controller.workspace.value.selection.length).toBe(1);
  await click(viewWorldToCss(view, { x: 0.98, y: 0.02 }));
  await expect.poll(() => controller.workspace.value.selection).toEqual([]);
  expect(controller.canUndo).toBe(false);
});

test('below 901 px nothing floats over the stage, so the scene has all of it', async () => {
  const { controller } = await mount();
  await page.viewport(800, 900);
  await expect.poll(() => controller.presentedScene(0)?.view.raster.cssWidth).toBeLessThan(901);
  await expect.poll(() => controller.presentedScene(0)!.view.raster.cover).toBeUndefined();
  await page.viewport(1600, 900);
  await expect.poll(() => controller.presentedScene(0)?.view.raster.cover?.right).toBeGreaterThan(300);
});

function selectedTab() {
  return host!.querySelector('[role="tab"][aria-selected="true"]')?.getAttribute('aria-label');
}
function visiblePanel() {
  return host!.querySelector<HTMLElement>('[role="tabpanel"]:not([hidden])')!;
}
async function press(keys: string) {
  (document.activeElement as HTMLElement | null)?.blur();
  await userEvent.keyboard(keys);
}

test('object editing is available with Hand, and Edit and Inspect bring their tabs forward', async () => {
  const { controller } = await mount();
  expect(host!.querySelector('[aria-label="Engine diagnostics"] .runtime-diagnostics')).not.toBeNull();
  expect(host!.querySelector('[aria-label="Diagnostics"] .runtime-diagnostics')).toBeNull();
  expect(host!.querySelector('[data-drawer-tab="engine"] [aria-label="Diagnostics"]')).not.toBeNull();
  expect(selectedTab()).toBe('Look');

  const tabButton = (name: string) =>
    Array.from(host!.querySelectorAll<HTMLElement>('[role="tab"]')).find(
      (tab) => tab.getAttribute('aria-label') === name,
    )!;
  tabButton('Objects').click();
  await expect.poll(selectedTab).toBe('Objects');
  expect(controller.workspace.value.tool).toBe('pan');
  const sources = visiblePanel().querySelector('[aria-label="Sources"]');
  expect(sources).not.toBeNull();
  tabButton('Measure').click();
  await expect.poll(selectedTab).toBe('Measure');
  expect(visiblePanel().querySelector('[aria-label="Cell inspector"]')).not.toBeNull();

  pickTool('e');
  await expect.poll(selectedTab).toBe('Objects');
  expect(visiblePanel().contains(sources)).toBe(true);
  namedButton('Inspect').click();
  await expect.poll(selectedTab).toBe('Measure');
  expect(visiblePanel().querySelector('[aria-label="Cell inspector"]')).not.toBeNull();
  expect(controller.error.value).toBe('');
});

test('every drawer tab holds its controls and none is left empty', async () => {
  await mount();
  const tabs = Array.from(host!.querySelectorAll<HTMLElement>('[role="tab"]'));
  expect(tabs.map((tab) => tab.getAttribute('aria-label'))).toEqual([
    'Objects',
    'Look',
    'Physics',
    'Measure',
    'Engine',
  ]);
  namedButton('Hide panel').click();
  for (const tab of tabs) {
    tab.click();
    await expect.poll(() => selectedTab()).toBe(tab.getAttribute('aria-label'));
    expect(visiblePanel().getBoundingClientRect().height, tab.textContent!).toBeGreaterThan(40);
  }
  const owned = (name: string) =>
    Array.from(
      host!
        .querySelector(
          `#${CSS.escape(tabs.find((tab) => tab.getAttribute('aria-label') === name)!.getAttribute('aria-controls')!)}`,
        )!
        .querySelectorAll('label'),
      (label) => label.textContent ?? '',
    );
  for (const [tab, label] of [
    ['Physics', 'Scene'],
    ['Look', 'Shading'],
    ['Look', 'Relief'],
    ['Look', 'Bloom'],
    ['Look', 'Analysis'],
    ['Objects', 'Mirror lines'],
    ['Objects', 'Combine'],
    ['Measure', 'Grid density'],
    ['Measure', 'Threshold range'],
  ]) {
    expect(
      owned(tab).some((text) => text.startsWith(label)),
      `${tab}: ${label}`,
    ).toBe(true);
  }
  openPanel('Look');
  await expect.poll(() => selectedTab()).toBe('Look');
  expect(
    visiblePanel().querySelector('[aria-label="Preset"] [role="group"][aria-label="Show presets"] button'),
  ).not.toBeNull();
  expect(namedButton('Choose recipe')).toBeDefined();
  expect(namedButton('Copy link')).toBeDefined();
});

test('hotkeys pick tools, Space plays and pauses, and the toast names what happened', async () => {
  const { controller } = await mount();
  const toast = () => host!.querySelector('.explorer-toast')!.textContent;
  await press('e');
  await expect.poll(() => controller.workspace.value.tool).toBe('edit');
  expect(selectedTab()).toBe('Objects');
  await press('i');
  await expect.poll(() => controller.workspace.value.tool).toBe('inspect');
  await press('h');
  await expect.poll(() => controller.workspace.value.tool).toBe('pan');
  await press('p');
  await expect.poll(() => controller.workspace.value.tool).toBe('point');
  await press('l');
  await expect.poll(() => controller.workspace.value.tool).toBe('line');

  expect(controller.workspace.value.playback.playing).toBe(false);
  await press(' ');
  await expect.poll(() => controller.workspace.value.playback.playing).toBe(true);
  await expect.poll(toast).toBe('Playing');
  expect(namedButton('Pause')).toBeDefined();
  await press(' ');
  await expect.poll(() => controller.workspace.value.playback.playing).toBe(false);
  await expect.poll(toast).toBe('Paused');
  await expect.poll(toast, { timeout: 4000 }).toBe('');
});

test('hotkeys leave typing, buttons and modified keys alone', async () => {
  const { controller } = await mount();
  namedButton('Hand').click();
  await expect.poll(() => controller.workspace.value.tool).toBe('pan');
  const typing = document.createElement('input');
  typing.type = 'text';
  host!.append(typing);
  typing.focus();
  await userEvent.keyboard('eip ');
  expect(controller.workspace.value.tool).toBe('pan');
  expect(controller.workspace.value.playback.playing).toBe(false);
  expect(typing.value).toBe('eip ');
  typing.remove();

  // Space on a focused button is that button's own activation, not Play.
  namedButton('Inspect').focus();
  await userEvent.keyboard(' ');
  expect(controller.workspace.value.playback.playing).toBe(false);
  // Space on a focused checkbox toggles that box, not playback.
  openPanel('Look');
  await expect.poll(() => selectedTab()).toBe('Look');
  const bloom = Array.from(visiblePanel().querySelectorAll('[aria-label="Effects"] label'))
    .find((label) => label.textContent?.trim() === 'Bloom')!
    .querySelector<HTMLInputElement>('input[type="checkbox"]')!;
  const bloomBefore = bloom.checked;
  bloom.focus();
  expect(document.activeElement).toBe(bloom);
  await userEvent.keyboard(' ');
  await expect.poll(() => bloom.checked).toBe(!bloomBefore);
  expect(controller.workspace.value.playback.playing).toBe(false);
  await press('{Control>}e{/Control}');
  expect(controller.workspace.value.tool).toBe('inspect');
});

test('hotkeys leave a focused select and number input alone', async () => {
  const { controller } = await mount();
  namedButton('Hand').click();
  await expect.poll(() => controller.workspace.value.tool).toBe('pan');
  const select = visiblePanel().querySelector<HTMLSelectElement>('select')!;
  const number = Array.from(
    visiblePanel().querySelectorAll<HTMLInputElement>('input[role="spinbutton"]'),
  ).find((input) => input.checkVisibility())!;
  for (const field of [select, number]) {
    field.focus();
    expect(document.activeElement).toBe(field);
    await userEvent.keyboard('eipl ');
    expect(controller.workspace.value.tool).toBe('pan');
    expect(controller.workspace.value.playback.playing).toBe(false);
  }
});

test('a held Space toggles playback once, not on every key repeat', async () => {
  const { controller } = await mount();
  (document.activeElement as HTMLElement | null)?.blur();
  const press = (repeat: boolean) =>
    document.body.dispatchEvent(
      new KeyboardEvent('keydown', { key: ' ', repeat, bubbles: true, cancelable: true }),
    );
  press(false);
  await expect.poll(() => controller.workspace.value.playback.playing).toBe(true);
  press(true);
  press(true);
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  expect(controller.workspace.value.playback.playing).toBe(true);
});

test('tools restore the originating tab and its scroll position unless a tab is chosen explicitly', async () => {
  const { controller } = await mount();
  const body = host!.querySelector<HTMLElement>('.explorer-floating-panel-body')!;
  const returnChip = () => host!.querySelector<HTMLButtonElement>('.explorer-drawer-return');
  body.scrollTop = 140;
  const lookScroll = body.scrollTop;
  expect(lookScroll).toBeGreaterThan(0);

  await press('e');
  await expect.poll(selectedTab).toBe('Objects');
  expect(returnChip()?.getAttribute('aria-label')).toBe('Return to Look');
  await press('h');
  await expect.poll(selectedTab).toBe('Look');
  expect(body.scrollTop).toBe(lookScroll);
  expect(returnChip()).toBeNull();

  await press('p');
  await expect.poll(selectedTab).toBe('Measure');
  await userEvent.click(returnChip()!);
  await expect.poll(selectedTab).toBe('Look');
  expect(controller.workspace.value.tool).toBe('point');
  expect(body.scrollTop).toBe(lookScroll);

  await press('i');
  await expect.poll(selectedTab).toBe('Measure');
  namedButton('Engine').click();
  await expect.poll(selectedTab).toBe('Engine');
  expect(returnChip()).toBeNull();
  await press('h');
  expect(controller.workspace.value.tool).toBe('pan');
  expect(selectedTab()).toBe('Engine');
});

test('a tool hotkey brings its tab forward after a tab click and leaves focus on the clicked tab', async () => {
  const { controller } = await mount();
  const tabButton = (name: string) =>
    Array.from(host!.querySelectorAll<HTMLElement>('[role="tab"]')).find(
      (tab) => tab.getAttribute('aria-label') === name,
    )!;
  tabButton('Engine').click();
  await expect.poll(() => selectedTab()).toBe('Engine');
  tabButton('Engine').focus();
  await userEvent.keyboard('e');
  await expect.poll(() => controller.workspace.value.tool).toBe('edit');
  await expect.poll(() => selectedTab()).toBe('Objects');
  expect(visiblePanel().contains(host!.querySelector('[aria-label="Sources"]'))).toBe(true);
  expect(document.activeElement).toBe(tabButton('Engine'));

  openPanel('Look');
  await expect.poll(() => selectedTab()).toBe('Look');
  tabButton('Look').focus();
  await userEvent.keyboard('i');
  await expect.poll(() => controller.workspace.value.tool).toBe('inspect');
  await expect.poll(() => selectedTab()).toBe('Measure');
  expect(visiblePanel().contains(host!.querySelector('[aria-label="Cell inspector"]'))).toBe(true);
});

test('a tool hotkey from a control in a tab that it hides moves focus to the new tab button', async () => {
  const { controller } = await mount();
  openPanel('Look');
  await expect.poll(() => selectedTab()).toBe('Look');
  visiblePanel().querySelector<HTMLInputElement>('input[type="checkbox"]')!.focus();
  await userEvent.keyboard('i');
  await expect.poll(() => controller.workspace.value.tool).toBe('inspect');
  await expect.poll(() => selectedTab()).toBe('Measure');
  expect(document.activeElement).toBe(host!.querySelector('[role="tab"][aria-selected="true"]'));
});

test('Ctrl+Z and Ctrl+Shift+Z undo and redo an added source, with the toast and buttons in step', async () => {
  const { controller } = await mount();
  const count = () => {
    const leaves = (node: FieldObjectDefinition): number =>
      node.kind === 'group' ? node.children.reduce((sum, child) => sum + leaves(child), 0) : 1;
    return leaves(controller.acceptedView.document.root);
  };
  const initialCount = count();
  pickTool('e');
  host!.querySelector<HTMLElement>('.explorer-object-add')!.click();
  await expect.poll(() => namedButton('Add source at centre').disabled).toBe(false);
  namedButton('Add source at centre').click();
  await expect.poll(count).toBe(initialCount + 1);
  await expect.poll(() => controller.canUndo).toBe(true);
  await press('{Control>}z{/Control}');
  await expect.poll(count).toBe(initialCount);
  // The message names the step it reverses (fx-2c44).
  await expect.poll(() => host!.querySelector('.explorer-toast')!.textContent).toBe('Undo: Add Source');
  await expect.poll(() => namedButton('Redo').disabled).toBe(false);
  await press('{Control>}{Shift>}z{/Shift}{/Control}');
  await expect.poll(count).toBe(initialCount + 1);
  await expect.poll(() => host!.querySelector('.explorer-toast')!.textContent).toBe('Redo: Add Source');
});

test('at 390 px the tools, playback and tabs stay reachable and the page does not scroll sideways', async () => {
  const { controller } = await mount();
  await page.viewport(390, 844);
  await expect.poll(() => controller.presentedScene(0)?.view.raster.cssWidth).toBeLessThan(400);
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
  for (const name of [
    'Hand',
    'Probe',
    'Line',
    'Loop',
    'Inspect',
    'More tools',
    'Play',
    'Replay',
    'More playback',
  ]) {
    const rect = namedButton(name).getBoundingClientRect();
    expect(rect.left, name).toBeGreaterThanOrEqual(0);
    expect(rect.right, name).toBeLessThanOrEqual(390);
  }
  for (const tab of host!.querySelectorAll<HTMLElement>('[role="tab"]')) {
    expect(tab.getBoundingClientRect().right, tab.textContent!).toBeLessThanOrEqual(390);
  }
  pickTool('e');
  await expect.poll(() => controller.workspace.value.tool).toBe('edit');
  expect(selectedTab()).toBe('Objects');
  expect(
    host!.querySelector<HTMLElement>('.explorer-object-add')!.getBoundingClientRect().right,
  ).toBeLessThanOrEqual(390);
});

test('the Cell inspector owns the diagram control and preserves the diagram and Probe heading styles', async () => {
  const { controller } = await mount({ diagram: true });
  namedButton('Probe').click();
  await expect.poll(() => controller.workspace.value.probes.point).not.toBeNull();
  namedButton('Inspect').click();
  await expect
    .poll(() => host!.querySelector('.cell-diagram-heading') && host!.querySelector('.field-probe-panel h3'))
    .toBeTruthy();
  const diagramControls = Array.from(host!.querySelectorAll('label')).filter(
    (label) => label.textContent === 'Cell diagram',
  );
  expect(diagramControls).toHaveLength(1);
  expect(diagramControls[0].closest('[aria-label="Cell inspector"]')).not.toBeNull();
  const rootFont = parseFloat(getComputedStyle(document.documentElement).fontSize);
  const diagram = host!.querySelector<HTMLElement>('.cell-diagram-heading');
  const probe = host!.querySelector<HTMLElement>('.field-probe-panel h3');
  expect(diagram, 'Cell diagram heading is mounted').not.toBeNull();
  expect(probe, 'Probe panel heading is mounted').not.toBeNull();

  const diagramStyle = getComputedStyle(diagram!);
  expect(diagramStyle.color).toBe('rgb(255, 255, 255)');
  expect(parseFloat(diagramStyle.fontSize) / rootFont).toBeCloseTo(0.85, 2);

  const probeStyle = getComputedStyle(probe!);
  expect(probeStyle.marginBottom).toBe('0px');
  expect(parseFloat(probeStyle.fontSize) / rootFont).toBeCloseTo(0.9, 2);
  expect(probeStyle.color).not.toBe('rgb(170, 184, 202)');
});
