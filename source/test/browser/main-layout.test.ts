import { h, render } from 'preact';
import { afterEach, expect, test } from 'vite-plus/test';

import { FieldLookPanel, TopLevelToolbar } from '../../app/main-controls';
import { createLook } from '../../looks';
import { defaultMainWorkspace } from '../../model/field-workspace';
import { createScene } from '../../scenes';

let host: HTMLDivElement | undefined;
afterEach(() => {
  if (host) {
    render(null, host);
    host.remove();
    host = undefined;
  }
});

test('numeric fields stay compact in column panels while toolbar inputs retain useful width', () => {
  const look = createLook('color-field', createScene('droplets'));
  const workspace = defaultMainWorkspace(
    { painted: 'painted', living: 'living', scalarAggregate: 'field' },
    { painted: look, living: look },
  );
  host = document.createElement('div');
  host.style.width = '400px';
  document.body.append(host);
  render(
    h(
      'div',
      {},
      h(TopLevelToolbar, {
        workspace,
        onIntent() {},
        lookAvailability: () => null,
        paintPatterns: [],
        diagnostics: { fps: null },
      }),
      h(FieldLookPanel, {
        workspace,
        displayWorkspace: workspace,
        onIntent() {},
        outputs: [{ label: 'Field', output: workspace.modes.living.primary.output }],
        shadingAvailability: () => null,
        rangeAvailability: () => null,
      }),
    ),
    host,
  );
  const threshold = host.querySelector<HTMLElement>('.mc-threshold .mc-number');
  expect(threshold).not.toBeNull();
  expect(threshold!.getBoundingClientRect().height).toBeLessThan(80);
  const toolbarInput = host.querySelector<HTMLElement>('.mc-action-row .mc-number input');
  expect(toolbarInput).not.toBeNull();
  expect(toolbarInput!.getBoundingClientRect().width).toBeGreaterThan(80);
});
