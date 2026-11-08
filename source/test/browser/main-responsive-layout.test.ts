import { h, render } from 'preact';
import { afterEach, expect, test, vi } from 'vite-plus/test';
import { page, userEvent } from 'vite-plus/test/browser';

import { ExplorerShell, SceneTitle } from '../../app/explorer-shell';
import { FieldPanel } from '../../app/field-panel';
import { LayersPanel } from '../../app/layers-panel';
import { LookPanel } from '../../app/look-panel';
import { ThresholdDock } from '../../app/threshold-dock';
import { ToolStrip } from '../../app/tool-strip';
import { createLook } from '../../looks';
import { defaultMainWorkspace } from '../../model/field-workspace';
import { createScene } from '../../scenes';

import '../../app/main-explorer.css';

let host: HTMLDivElement | undefined;
afterEach(() => {
  if (host) {
    render(null, host);
    host.remove();
    host = undefined;
  }
});

function mountLayout(initialTab = 'field', toast: string | null = null) {
  const look = createLook('color-field', createScene('droplets'));
  const workspace = defaultMainWorkspace(
    { painted: 'painted', living: 'living', scalarAggregate: 'field' },
    { painted: look, living: look },
  );
  const panelProps = {
    workspace,
    views: [0],
    displayWorkspace: workspace,
    onIntent() {},
    outputs: [{ label: 'Field', output: workspace.modes.living.views[0].binding.output }],
    shadingAvailability: () => null,
    rangeAvailability: () => null,
  };
  host = document.createElement('div');
  host.style.cssText = 'position:fixed;inset:0;overflow:auto';
  document.body.append(host);
  const paint = (tab: string) =>
    render(
      h(ExplorerShell, {
        stage: h(
          'div',
          { class: 'explorer-view-grid' },
          h('div', { class: 'explorer-stage' }, h('canvas', { width: 64, height: 64 })),
        ),
        alerts: h('p', { role: 'alert', class: 'explorer-error' }, 'Stays visible'),
        strip: [
          h(SceneTitle, { scene: 'Droplets', seed: 17 }),
          h(ToolStrip, { workspace, onIntent() {} }, h('button', { type: 'button' }, 'Undo')),
        ],
        dock: h(ThresholdDock, panelProps),
        tabs: [
          { id: 'look', label: 'Look', content: h(LookPanel, panelProps) },
          { id: 'layers', label: 'Layers', content: h(LayersPanel, panelProps) },
          { id: 'field', label: 'Field', content: h(FieldPanel, panelProps) },
        ],
        tab,
        onTab: paint,
        toast,
      }),
      host!,
    );
  paint(initialTab);
}

function namedButton(name: string) {
  return Array.from(host!.querySelectorAll('button')).find((button) => button.textContent === name)!;
}
const box = (selector: string) => host!.querySelector<HTMLElement>(selector)!.getBoundingClientRect();

for (const [width, height] of [
  [1366, 768],
  [1600, 900],
  [1920, 1080],
] as const) {
  test(`stage fills ${width}×${height} under a contained strip, dock and drawer`, async () => {
    await page.viewport(width, height);
    mountLayout();
    const stage = host!.querySelector<HTMLElement>('.explorer-stage')!;
    await expect.poll(() => stage.getBoundingClientRect().width).toBe(width);
    const bounds = stage.getBoundingClientRect();
    expect([bounds.left, bounds.top, bounds.width, bounds.height]).toEqual([0, 0, width, height]);
    expect(host!.scrollHeight).toBeLessThanOrEqual(height);
    expect(host!.scrollWidth).toBeLessThanOrEqual(width);

    const drawer = box('.explorer-floating-panel');
    expect(drawer.top).toBeGreaterThanOrEqual(0);
    expect(drawer.bottom).toBeLessThanOrEqual(height);
    expect(drawer.right).toBeLessThanOrEqual(width);
    const body = host!.querySelector<HTMLElement>('.explorer-floating-panel-body')!;
    expect(getComputedStyle(body).overflowY).toBe('auto');

    // The strip keeps clear of the open drawer; the dock sits at the bottom-left inside the window.
    const strip = box('.explorer-strip-slot');
    expect(strip.left).toBeGreaterThanOrEqual(0);
    expect(strip.right).toBeLessThanOrEqual(drawer.left);
    expect(strip.top).toBeGreaterThanOrEqual(0);
    const dock = box('.explorer-dock-slot');
    expect(dock.left).toBeGreaterThanOrEqual(0);
    expect(dock.bottom).toBeLessThanOrEqual(height);
    expect(dock.right).toBeLessThanOrEqual(drawer.left);

    const selectWidths = Array.from(
      host!.querySelectorAll<HTMLElement>('[role="tabpanel"]:not([hidden]) select'),
      (select) => select.getBoundingClientRect().width,
    );
    expect(selectWidths.length).toBeGreaterThan(0);
    expect(Math.max(...selectWidths)).toBeLessThanOrEqual(290);
    for (const tab of host!.querySelectorAll<HTMLElement>('[role="tab"]')) {
      expect(tab.getBoundingClientRect().right).toBeLessThanOrEqual(drawer.right);
    }
  });
}

test('the drawer, strip and dock take pointer input over their own area and the stage keeps it everywhere else', async () => {
  await page.viewport(1600, 900);
  mountLayout();
  const stage = host!.querySelector<HTMLElement>('.explorer-stage')!;
  const shell = host!.querySelector<HTMLElement>('.explorer-floating-panel')!;
  await expect.poll(() => stage.getBoundingClientRect().width).toBe(1600);
  const panel = shell.getBoundingClientRect();
  expect(shell.contains(document.elementFromPoint(panel.left + 20, panel.top + 20))).toBe(true);
  expect(shell.contains(document.elementFromPoint(panel.right - 20, panel.bottom - 20))).toBe(true);
  expect(stage.contains(document.elementFromPoint(panel.left - 20, panel.top + 20))).toBe(true);
  expect(stage.contains(document.elementFromPoint(700, 880))).toBe(true);

  const bar = box('.mc-strip-bar');
  expect(
    host!
      .querySelector('.mc-strip-bar')!
      .contains(document.elementFromPoint(bar.left + 4, bar.top + bar.height / 2)),
  ).toBe(true);
  // Empty strip-slot area right of its cards passes clicks through to the stage.
  const slot = box('.explorer-strip-slot');
  expect(stage.contains(document.elementFromPoint(slot.right - 4, slot.top + 4))).toBe(true);
  const dock = box('.explorer-dock-slot');
  expect(
    host!
      .querySelector('.explorer-dock-slot')!
      .contains(document.elementFromPoint(dock.left + 8, dock.top + 8)),
  ).toBe(true);

  const received = vi.fn();
  for (const type of ['pointerdown', 'pointerup', 'click', 'wheel']) {
    stage.addEventListener(type, received);
  }
  await userEvent.click(namedButton('Hide panel'));
  await expect.poll(() => namedButton('Show panel')).toBeDefined();
  expect(received).not.toHaveBeenCalled();
});

test('tabs show one panel at a time, keep the others mounted, and move with the arrow keys', async () => {
  await page.viewport(1600, 900);
  mountLayout('look');
  const tabs = () => Array.from(host!.querySelectorAll<HTMLElement>('[role="tab"]'));
  const panels = () => Array.from(host!.querySelectorAll<HTMLElement>('[role="tabpanel"]'));
  expect(tabs().map((tab) => tab.textContent)).toEqual(['Look', 'Layers', 'Field']);
  expect(panels().map((panel) => panel.hidden)).toEqual([false, true, true]);
  const field = panels()[2].querySelector('select')!;
  expect(field.isConnected).toBe(true);
  for (const tab of tabs()) {
    expect(host!.querySelector(`#${CSS.escape(tab.getAttribute('aria-controls')!)}`)).not.toBeNull();
  }

  await userEvent.click(tabs()[1]);
  await expect.poll(() => panels().map((panel) => panel.hidden)).toEqual([true, false, true]);
  expect(tabs().map((tab) => tab.getAttribute('aria-selected'))).toEqual(['false', 'true', 'false']);
  expect(tabs().map((tab) => tab.tabIndex)).toEqual([-1, 0, -1]);
  expect(panels()[1].getBoundingClientRect().height).toBeGreaterThan(0);
  expect(panels()[0].getBoundingClientRect().height).toBe(0);

  tabs()[1].focus();
  await userEvent.keyboard('{ArrowRight}');
  await expect.poll(() => panels().map((panel) => panel.hidden)).toEqual([true, true, false]);
  expect(document.activeElement).toBe(tabs()[2]);
  expect(panels()[2].querySelector('select')).toBe(field);
  await userEvent.keyboard('{ArrowRight}');
  await expect.poll(() => panels()[0].hidden).toBe(false);
  await userEvent.keyboard('{End}');
  await expect.poll(() => panels()[2].hidden).toBe(false);
});

test('collapse hides tabs and body without unmounting them and leaves the stage reachable', async () => {
  await page.viewport(1600, 900);
  mountLayout();
  const stage = host!.querySelector<HTMLElement>('.explorer-stage')!;
  const shell = host!.querySelector<HTMLElement>('.explorer-floating-panel')!;
  const body = shell.querySelector<HTMLElement>('.explorer-floating-panel-body')!;
  const select = body.querySelector('select')!;
  const toggle = namedButton('Hide panel');
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
  expect(toggle.getAttribute('aria-controls')).toBe(body.id);
  await expect.poll(() => stage.getBoundingClientRect().width).toBe(1600);
  const expanded = shell.getBoundingClientRect();
  const stripOpen = box('.explorer-strip-slot');

  toggle.click();
  await expect.poll(() => toggle.textContent).toBe('Show panel');
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  expect(body.hidden).toBe(true);
  expect(body.getBoundingClientRect().height).toBe(0);
  expect(shell.querySelector<HTMLElement>('[role="tablist"]')!.getBoundingClientRect().height).toBe(0);
  expect(select.isConnected).toBe(true);
  expect(shell.querySelector('[role="alert"]')!.getBoundingClientRect().height).toBeGreaterThan(0);
  const collapsed = shell.getBoundingClientRect();
  expect(collapsed.height).toBeLessThan(expanded.height);
  expect(stage.contains(document.elementFromPoint(expanded.left + 5, expanded.bottom - 5))).toBe(true);
  // The strip may use the room the drawer gave back.
  await expect.poll(() => box('.explorer-strip-slot').right).toBeGreaterThan(stripOpen.right);

  toggle.click();
  await expect.poll(() => toggle.textContent).toBe('Hide panel');
  expect(body.hidden).toBe(false);
  expect(body.querySelector('select')).toBe(select);
});

test('the toast shows over the stage without taking pointer input', async () => {
  await page.viewport(1600, 900);
  mountLayout('field', 'Paused');
  const toast = host!.querySelector<HTMLElement>('.explorer-toast')!;
  expect(toast.textContent).toBe('Paused');
  expect(toast.getAttribute('aria-live')).toBe('polite');
  expect(toast.getBoundingClientRect().height).toBeGreaterThan(0);
  expect(getComputedStyle(toast).pointerEvents).toBe('none');
});

test('an empty toast is not drawn', async () => {
  await page.viewport(1600, 900);
  mountLayout('field', null);
  expect(host!.querySelector<HTMLElement>('.explorer-toast')!.getBoundingClientRect().height).toBe(0);
});

test('mobile stacks strip, a full-width square stage, dock and drawer in normal page flow', async () => {
  await page.viewport(390, 844);
  mountLayout();
  const stage = host!.querySelector<HTMLElement>('.explorer-stage')!;
  const bounds = stage.getBoundingClientRect();
  expect(bounds.width).toBeGreaterThan(300);
  expect(Math.abs(bounds.width - bounds.height)).toBeLessThan(1);
  expect(host!.scrollWidth).toBeLessThanOrEqual(390);
  expect(host!.scrollHeight).toBeGreaterThan(844);
  const strip = box('.explorer-strip-slot');
  const dock = box('.explorer-dock-slot');
  const drawer = box('.explorer-floating-panel');
  expect(getComputedStyle(host!.querySelector('.explorer-floating-panel')!).position).toBe('static');
  expect(strip.bottom).toBeLessThanOrEqual(bounds.top);
  expect(dock.top).toBeGreaterThanOrEqual(bounds.bottom);
  expect(drawer.top).toBeGreaterThanOrEqual(dock.bottom);
  // Every tool and transport button is reachable inside the width, wrapped onto more rows.
  for (const button of host!.querySelectorAll<HTMLElement>('.mc-strip-bar button, [role="tab"]')) {
    const rect = button.getBoundingClientRect();
    expect(rect.left, button.textContent!).toBeGreaterThanOrEqual(0);
    expect(rect.right, button.textContent!).toBeLessThanOrEqual(390);
  }
  expect(box('.mc-strip-bar').height).toBeGreaterThan(80);
  expect(namedButton('Hide panel')).toBeDefined();
});
