import { h, render } from 'preact';
import { afterEach, expect, test } from 'vite-plus/test';

import { FieldPanel } from '../../app/field-panel';
import { PlaybackBar } from '../../app/playback-bar';
import { ThresholdDock } from '../../app/threshold-dock';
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

test('numeric fields stay compact in the dock and readable in playback', () => {
  const look = createLook('color-field', createScene('droplets'));
  const workspace = defaultMainWorkspace(
    { painted: 'painted', living: 'living', scalarAggregate: 'field' },
    { painted: look, living: look },
  );
  host = document.createElement('div');
  host.style.width = '400px';
  host.className = 'main-explorer';
  document.body.append(host);
  render(
    h(
      'div',
      {},
      h(PlaybackBar, {
        workspace,
        time: undefined,
        reachedSpeed: null,
        boost: { speed: null, press() {}, release() {}, cancel() {} },
        busy: false,
        onIntent() {},
      }),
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
  const toolbarInput = host.querySelector<HTMLElement>('.explorer-playback .mc-number input');
  expect(toolbarInput).not.toBeNull();
  expect(toolbarInput!.getBoundingClientRect().width).toBeGreaterThan(60);
});
