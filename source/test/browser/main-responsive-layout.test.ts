import { h, render } from 'preact';
import { afterEach, expect, test, vi } from 'vite-plus/test';
import { page, userEvent } from 'vite-plus/test/browser';

import { ExplorerShell } from '../../app/explorer-shell';
import { FieldLookPanel, TopLevelToolbar } from '../../app/main-controls';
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

function mountLayout() {
  const look = createLook('color-field', createScene('droplets'));
  const workspace = defaultMainWorkspace(
    { painted: 'painted', living: 'living', scalarAggregate: 'field' },
    { painted: look, living: look },
  );
  host = document.createElement('div');
  host.style.cssText = 'position:fixed;inset:0;overflow:auto';
  document.body.append(host);
  render(
    h(ExplorerShell, {
      stage: h(
        'div',
        { class: 'explorer-view-grid' },
        h('div', { class: 'explorer-stage' }, h('canvas', { width: 64, height: 64 })),
      ),
      alerts: h('p', { role: 'alert', class: 'explorer-error' }, 'Stays visible'),
      children: [
        h(TopLevelToolbar, {
          workspace,
          onIntent() {},
          lookAvailability: () => null,
          paintPatterns: [],
          diagnostics: { fps: 60 },
        }),
        h(FieldLookPanel, {
          workspace,
          displayWorkspace: workspace,
          onIntent() {},
          outputs: [{ label: 'Field', output: workspace.modes.living.primary.output }],
          shadingAvailability: () => null,
          rangeAvailability: () => null,
        }),
      ],
    }),
    host,
  );
}

function namedButton(name: string) {
  return Array.from(host!.querySelectorAll('button')).find((button) => button.textContent === name)!;
}

for (const [width, height] of [
  [1366, 768],
  [1600, 900],
  [1920, 1080],
] as const) {
  test(`stage fills ${width}×${height} under a contained floating panel`, async () => {
    await page.viewport(width, height);
    mountLayout();
    const stage = host!.querySelector<HTMLElement>('.explorer-stage')!;
    await expect.poll(() => stage.getBoundingClientRect().width).toBe(width);
    const bounds = stage.getBoundingClientRect();
    expect([bounds.left, bounds.top, bounds.width, bounds.height]).toEqual([0, 0, width, height]);
    expect(host!.scrollHeight).toBeLessThanOrEqual(height);
    expect(host!.scrollWidth).toBeLessThanOrEqual(width);

    const shell = host!.querySelector<HTMLElement>('.explorer-floating-panel')!;
    const panel = shell.getBoundingClientRect();
    expect(panel.top).toBeGreaterThanOrEqual(0);
    expect(panel.bottom).toBeLessThanOrEqual(height);
    expect(panel.right).toBeLessThanOrEqual(width);
    const body = host!.querySelector<HTMLElement>('.explorer-floating-panel-body')!;
    expect(body.scrollHeight).toBeGreaterThan(body.clientHeight);

    const fields = host!.querySelector<HTMLElement>('.mc-field-panel')!;
    expect(getComputedStyle(fields).gridTemplateColumns.split(' ').length).toBe(1);
    const selectWidths = Array.from(
      fields.querySelectorAll('select'),
      (select) => select.getBoundingClientRect().width,
    );
    expect(Math.max(...selectWidths)).toBeLessThanOrEqual(290);
  });
}

test('the panel takes pointer input over its area and the stage keeps it everywhere else', async () => {
  await page.viewport(1600, 900);
  mountLayout();
  const stage = host!.querySelector<HTMLElement>('.explorer-stage')!;
  const shell = host!.querySelector<HTMLElement>('.explorer-floating-panel')!;
  await expect.poll(() => stage.getBoundingClientRect().width).toBe(1600);
  const panel = shell.getBoundingClientRect();
  expect(shell.contains(document.elementFromPoint(panel.left + 20, panel.top + 20))).toBe(true);
  expect(shell.contains(document.elementFromPoint(panel.right - 20, panel.bottom - 20))).toBe(true);
  expect(stage.contains(document.elementFromPoint(panel.left - 20, panel.top + 20))).toBe(true);
  expect(stage.contains(document.elementFromPoint(20, 880))).toBe(true);

  const received = vi.fn();
  for (const type of ['pointerdown', 'pointerup', 'click', 'wheel']) {
    stage.addEventListener(type, received);
  }
  await userEvent.click(namedButton('Hide panel'));
  await expect.poll(() => namedButton('Show panel')).toBeDefined();
  expect(received).not.toHaveBeenCalled();
});

test('collapse hides the controls without unmounting them and leaves the stage reachable', async () => {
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

  toggle.click();
  await expect.poll(() => toggle.textContent).toBe('Show panel');
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  expect(body.hidden).toBe(true);
  expect(body.getBoundingClientRect().height).toBe(0);
  expect(select.isConnected).toBe(true);
  expect(shell.querySelector('[role="alert"]')!.getBoundingClientRect().height).toBeGreaterThan(0);
  const collapsed = shell.getBoundingClientRect();
  expect(collapsed.height).toBeLessThan(expanded.height);
  expect(stage.contains(document.elementFromPoint(expanded.left + 5, expanded.bottom - 5))).toBe(true);

  toggle.click();
  await expect.poll(() => toggle.textContent).toBe('Hide panel');
  expect(body.hidden).toBe(false);
  expect(body.querySelector('select')).toBe(select);
});

test('mobile keeps a full-width square and settings in normal page flow', async () => {
  await page.viewport(390, 844);
  mountLayout();
  const stage = host!.querySelector<HTMLElement>('.explorer-stage')!;
  const bounds = stage.getBoundingClientRect();
  expect(bounds.width).toBeGreaterThan(300);
  expect(Math.abs(bounds.width - bounds.height)).toBeLessThan(1);
  expect(host!.scrollWidth).toBeLessThanOrEqual(390);
  expect(host!.scrollHeight).toBeGreaterThan(844);
  const shell = host!.querySelector<HTMLElement>('.explorer-floating-panel')!;
  expect(getComputedStyle(shell).position).toBe('static');
  expect(shell.getBoundingClientRect().top).toBeGreaterThanOrEqual(bounds.bottom);
  expect(namedButton('Hide panel')).toBeDefined();
});
