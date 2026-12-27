import { signal } from '@preact/signals';
import { h, render } from 'preact';
import { afterEach, expect, test } from 'vite-plus/test';

import { FieldPanel } from '../../app/field-panel';
import { PlaybackStrip } from '../../app/playback-bar';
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

test('numeric fields stay compact in Measure and readable under More playback', async () => {
  const look = createLook('color-field', createScene('droplets'));
  const workspace = defaultMainWorkspace('field', look);
  host = document.createElement('div');
  host.style.width = '400px';
  host.className = 'main-explorer';
  document.body.append(host);
  render(
    h(
      'div',
      {},
      h(PlaybackStrip, {
        workspace,
        time: signal(undefined),
        fps: signal(null),
        reachedSpeed: signal(null),
        slowedTo: signal(null),
        boost: { speed: null, press() {}, release() {}, cancel() {} },
        busy: false,
        onIntent() {},
      }),
      ...[ThresholdDock, FieldPanel].map((Panel) =>
        h(Panel, {
          workspace,
          views: [0],
          onIntent() {},
          outputs: [{ label: 'Field', output: workspace.viewState.views[0].subject }],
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
  host.querySelector<HTMLElement>('[aria-label="More playback"]')!.click();
  await expect.poll(() => host!.querySelector('.explorer-more-playback .mc-number input')).not.toBeNull();
  const toolbarInput = host.querySelector<HTMLElement>('.explorer-more-playback .mc-number input');
  expect(toolbarInput!.getBoundingClientRect().width).toBeGreaterThan(60);
});
