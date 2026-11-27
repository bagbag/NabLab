import { afterEach, expect, test, vi } from 'vite-plus/test';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { patchLook } from '../../looks';
import { viewWorldToCss } from '../../model/view-transform';
import { FieldSession } from '../../runtime/field-session';
import { applied } from '../fixtures/frame-pump';
import { viewRaster } from '../fixtures/view-raster';

let host: HTMLDivElement | undefined;
let mounted: ReturnType<typeof mountMainExplorer> | undefined;
let release: (() => void) | undefined;
afterEach(() => {
  release?.();
  release = undefined;
  mounted?.dispose();
  mounted = undefined;
  host?.remove();
  host = undefined;
  vi.restoreAllMocks();
});

async function setup() {
  const initial = initialMainRecipe();
  const living = initial.workspace.modes.living,
    view = living.views[0];
  initial.workspace = {
    ...initial.workspace,
    playback: { ...initial.workspace.playback, playing: false },
    modes: {
      ...initial.workspace.modes,
      living: {
        ...living,
        views: [
          {
            ...view,
            samples: 17,
            look: patchLook(view.look, {
              layers: { arrows: null, analysis: null },
              frame: { objects: 'markers' },
            }),
          },
        ],
      },
    },
  };
  host = document.createElement('div');
  host.style.width = '700px';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  await mounted.controller.ready;
  const stage = host.querySelector<HTMLElement>('.explorer-stage')!;
  const field = stage.querySelector<HTMLCanvasElement>('canvas[aria-label="Rendered field"]')!;
  await expect.poll(() => viewRaster(mounted!.controller).cssWidth).toBeGreaterThan(0);
  await expect.poll(() => field.width).toBe(viewRaster(mounted.controller).width);
  await expect.poll(() => stage.querySelectorAll('canvas').length).toBeGreaterThan(1);
  const marker = Array.from(stage.querySelectorAll('canvas')).at(-1)!;
  return { stage, field, marker, controller: mounted.controller };
}

test('fractional resize keeps overlay raster aligned with the currently presented field while resize delivery is pending', async () => {
  const { stage, field, marker, controller } = await setup();
  const old = { width: field.width, height: field.height };
  controller.handle({ kind: 'tool', tool: 'point' });
  await applied(controller);
  const original = FieldSession.prototype.resizeView;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const resize = vi.spyOn(FieldSession.prototype, 'resizeView').mockImplementation(async function (
    this: FieldSession,
    surface,
    raster,
  ) {
    await gate;
    return original.call(this, surface, raster);
  });
  stage.style.width = '307.4px';
  stage.style.height = '229.6px';
  await expect.poll(() => stage.getBoundingClientRect().width).toBeCloseTo(307.4, 1);
  await expect.poll(() => resize.mock.calls.length).toBeGreaterThan(0);
  await expect.poll(() => marker.width).toBe(viewRaster(controller).width);
  expect({ width: field.width, height: field.height }).toEqual(old);
  const fieldBounds = field.getBoundingClientRect(),
    markerBounds = marker.getBoundingClientRect();
  expect(markerBounds.width).toBe(fieldBounds.width);
  expect(markerBounds.height).toBe(fieldBounds.height);
  console.info(
    'VIEWPORT_PENDING_RESIZE',
    JSON.stringify({
      dpr: devicePixelRatio,
      css: viewRaster(controller),
      field: old,
      marker: { width: marker.width, height: marker.height },
    }),
  );
  // Visible overlays must stay with the presented raster, rather than the not-yet-delivered intent.
  expect({ width: marker.width, height: marker.height }).toEqual(old);
  const confirmed = controller.presentedScene(0)!.view;
  const logical = viewWorldToCss(confirmed, { x: 0.25, y: 0.75 }),
    bounds = stage.getBoundingClientRect();
  stage.dispatchEvent(
    new PointerEvent('pointerdown', {
      bubbles: true,
      button: 0,
      pointerId: 7,
      clientX: bounds.left + (logical.x * bounds.width) / confirmed.raster.cssWidth,
      clientY: bounds.top + (logical.y * bounds.height) / confirmed.raster.cssHeight,
    }),
  );
  expect(controller.workspace.value.probes.point?.position[0]).toBeCloseTo(0.25, 6);
  expect(controller.workspace.value.probes.point?.position[1]).toBeCloseTo(0.75, 6);
});

test('browser-reported device pixel sizes are compared with the new main canvas allocation', async () => {
  const { stage, field, controller } = await setup();
  const samples: { css: number; dpr: number; reported?: number; allocated: number }[] = [];
  for (const width of [307.4, 307.6]) {
    const entry = await new Promise<ResizeObserverEntry>((resolve) => {
      const observer = new ResizeObserver((entries) => {
        observer.disconnect();
        resolve(entries[0]);
      });
      observer.observe(stage);
      stage.style.width = `${width}px`;
      stage.style.height = '229.6px';
    });
    await expect.poll(() => viewRaster(controller).cssWidth).toBeCloseTo(entry.contentRect.width, 3);
    const reported = entry.devicePixelContentBoxSize?.[0]?.inlineSize;
    samples.push({ css: entry.contentRect.width, dpr: devicePixelRatio, reported, allocated: field.width });
  }
  console.info('VIEWPORT_DEVICE_BOX', JSON.stringify(samples));
  for (const sample of samples) {
    if (sample.reported !== undefined) {
      expect(sample.allocated).toBe(sample.reported);
    }
  }
});
