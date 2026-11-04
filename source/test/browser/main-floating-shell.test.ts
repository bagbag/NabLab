import { afterEach, expect, test, vi } from 'vite-plus/test';
import { page, userEvent } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';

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
  await expect.poll(() => mounted!.controller.busy.value).toBe(false);
  await expect.poll(() => mounted!.controller.presentedScene('primary')?.view.raster.cssWidth).toBe(1600);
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
  return Array.from(host!.querySelectorAll('button')).find((button) => button.textContent === name)!;
}

test('real pointer pans on the uncovered stage and a drag over the panel does not', async () => {
  const { controller, stage, panel } = await mount();
  namedButton('Pan').click();
  await expect.poll(() => controller.workspace.value.tool).toBe('pan');
  const start = controller.workspace.value.camera;

  const received = spyOnStage(stage);
  await userEvent.dragAndDrop(panel.querySelector('h1')!, panel, {
    sourcePosition: { x: 5, y: 5 },
    targetPosition: { x: 40, y: 200 },
  });
  expect(received).not.toHaveBeenCalled();
  expect(controller.workspace.value.camera).toEqual(start);

  await userEvent.dragAndDrop(stage, stage, {
    sourcePosition: { x: 300, y: 300 },
    targetPosition: { x: 500, y: 450 },
  });
  await expect.poll(() => controller.workspace.value.camera).not.toEqual(start);
});

test('real pointer places a probe through the stage after collapse exposes the covered area', async () => {
  const { controller, stage, panel } = await mount();
  namedButton('Point probe').click();
  await expect.poll(() => controller.workspace.value.tool).toBe('point');
  const placed = controller.workspace.value.probes.point!.position;

  const bounds = panel.getBoundingClientRect();
  const covered = { x: Math.round(bounds.left + 40), y: Math.round(bounds.bottom - 40) };
  const received = spyOnStage(stage);
  await page.elementLocator(panel).click({ position: { x: 40, y: Math.round(bounds.height - 40) } });
  expect(received).not.toHaveBeenCalled();
  expect(controller.workspace.value.probes.point!.position).toEqual(placed);

  namedButton('Hide panel').click();
  await expect.poll(() => namedButton('Show panel')).toBeDefined();
  expect(host!.querySelector<HTMLElement>('.explorer-floating-panel-body')!.hidden).toBe(true);
  await page.elementLocator(stage).click({ position: covered });
  expect(received).toHaveBeenCalled();
  await expect.poll(() => controller.workspace.value.probes.point!.position).not.toEqual(placed);
  expect(controller.workspace.value.tool).toBe('point');

  namedButton('Pan').click();
  await expect.poll(() => controller.workspace.value.tool).toBe('pan');
  expect(host!.querySelector<HTMLElement>('.explorer-floating-panel-body')!.hidden).toBe(true);
  namedButton('Point probe').click();
  await expect.poll(() => controller.workspace.value.tool).toBe('point');

  namedButton('Show panel').click();
  await expect.poll(() => namedButton('Point probe').getBoundingClientRect().height).toBeGreaterThan(0);
  expect(namedButton('Point probe').getAttribute('aria-pressed')).toBe('true');
});

test('tool panels still swap by tool inside the floating panel, with engine internals in X-ray', async () => {
  const { controller } = await mount();
  const engine = host!.querySelector<HTMLElement>('[aria-label="X-ray"] [aria-label="Engine"]')!;
  expect(engine.querySelector('.runtime-diagnostics')).not.toBeNull();
  expect(host!.querySelector('[aria-label="Diagnostics"] .runtime-diagnostics')).toBeNull();

  namedButton('Edit').click();
  await expect.poll(() => host!.querySelector('[aria-label="Sources"]')).not.toBeNull();
  namedButton('Inspect').click();
  await expect.poll(() => host!.querySelector('[aria-label="Cell inspector"]')).not.toBeNull();
  expect(host!.querySelector('[aria-label="Sources"]')).toBeNull();
  expect(controller.error.value).toBe('');
});

test('the shell leaves the Cell diagram and Probe panel headings to their own styles', async () => {
  const { controller } = await mount({ diagram: true });
  namedButton('Point probe').click();
  await expect.poll(() => controller.workspace.value.probes.point).not.toBeNull();
  namedButton('Inspect').click();
  await expect
    .poll(() => host!.querySelector('.cell-diagram-heading') && host!.querySelector('.field-probe-panel h3'))
    .toBeTruthy();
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
