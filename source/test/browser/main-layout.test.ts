import { h, render } from 'preact';
import { afterEach, expect, test } from 'vite-plus/test';

import { FieldPanel } from '../../app/field-panel';
import { ThresholdDock } from '../../app/threshold-dock';
import { ToolStrip } from '../../app/tool-strip';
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

test('numeric fields stay compact in the dock while strip inputs retain useful width', () => {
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
      h(ToolStrip, { workspace, onIntent() {} }),
      ...[ThresholdDock, FieldPanel].map((Panel) =>
        h(Panel, {
          workspace,
          views: [0],
          displayWorkspace: workspace,
          onIntent() {},
          outputs: [{ label: 'Field', output: workspace.modes.living.views[0].subject }],
          appearanceAvailability: () => null,
          lookAvailability: () => null,
          rangeAvailability: () => null,
        }),
      ),
    ),
    host,
  );
  const threshold = host.querySelector<HTMLElement>('.mc-dock-threshold .mc-number');
  expect(threshold).not.toBeNull();
  expect(threshold!.getBoundingClientRect().height).toBeLessThan(80);
  const toolbarInput = host.querySelector<HTMLElement>('.mc-strip .mc-number input');
  expect(toolbarInput).not.toBeNull();
  // Chrome sizes a number box by the digits of its min, max and step (the explorer pins 4.2rem), so a bare strip only guarantees a few characters.
  expect(toolbarInput!.getBoundingClientRect().width).toBeGreaterThan(60);
});
