import { h, render } from 'preact';
import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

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
    h(
      'main',
      { class: 'main-explorer' },
      h('header', {}, h('h1', {}, 'Field Explorer')),
      h(TopLevelToolbar, {
        workspace,
        onIntent() {},
        lookAvailability: () => null,
        paintPatterns: [],
        diagnostics: { fps: 60 },
      }),
      h(
        'div',
        { class: 'explorer-layout' },
        h(
          'section',
          { class: 'explorer-render-panel' },
          h(
            'div',
            { class: 'explorer-view-grid' },
            h('div', { class: 'explorer-stage' }, h('canvas', { width: 64, height: 64 })),
          ),
        ),
        h(
          'aside',
          {},
          h(FieldLookPanel, {
            workspace,
            displayWorkspace: workspace,
            onIntent() {},
            outputs: [{ label: 'Field', output: workspace.modes.living.primary.output }],
            shadingAvailability: () => null,
            rangeAvailability: () => null,
          }),
        ),
      ),
    ),
    host,
  );
}

for (const [width, height, columns] of [
  [1366, 768, 1],
  [1920, 1080, 2],
] as const) {
  test(`canvas fits ${width}×${height} and settings use ${columns} columns`, async () => {
    await page.viewport(width, height);
    mountLayout();
    const stage = host!.querySelector<HTMLElement>('.explorer-stage')!;
    await expect.poll(() => stage.getBoundingClientRect().width).toBeGreaterThan(200);
    const bounds = stage.getBoundingClientRect();
    expect(bounds.bottom).toBeLessThanOrEqual(height + 1);
    const cell = stage.parentElement!.getBoundingClientRect();
    expect(Math.abs(bounds.width - cell.width)).toBeLessThan(1);
    expect(Math.abs(bounds.height - cell.height)).toBeLessThan(1);
    expect(host!.scrollHeight).toBeLessThanOrEqual(height + 1);
    const panel = host!.querySelector<HTMLElement>('.mc-field-panel')!;
    expect(getComputedStyle(panel).gridTemplateColumns.split(' ').length).toBe(columns);
    const selectWidths = Array.from(
      panel.querySelectorAll('select'),
      (select) => select.getBoundingClientRect().width,
    );
    expect(Math.max(...selectWidths)).toBeLessThanOrEqual(290);
  });
}

test('mobile keeps a full-width square and settings in normal page flow', async () => {
  await page.viewport(390, 844);
  mountLayout();
  const stage = host!.querySelector<HTMLElement>('.explorer-stage')!;
  const bounds = stage.getBoundingClientRect();
  expect(bounds.width).toBeGreaterThan(300);
  expect(Math.abs(bounds.width - bounds.height)).toBeLessThan(1);
  expect(host!.scrollWidth).toBeLessThanOrEqual(390);
  expect(host!.scrollHeight).toBeGreaterThan(844);
});
