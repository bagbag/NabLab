import { afterEach, expect, test } from 'vite-plus/test';
import { page, userEvent } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { moonStart, tidalSystem } from '../../model/tide';
import { openingTilt } from '../../model/view-tilt';
import { createViewTransform, viewWorldToCss, type ViewPoint } from '../../model/view-transform';
import { applied } from '../fixtures/frame-pump';

let host: HTMLDivElement | undefined;
let mounted: ReturnType<typeof mountMainExplorer> | undefined;
afterEach(() => {
  mounted?.dispose();
  host?.remove();
  mounted = undefined;
  host = undefined;
});

test('a click in the tilted view lands on the surface under it, and a double click goes back to flat', async () => {
  await page.viewport(1280, 900);
  const initial = initialMainRecipe('gravity-tidal-breakup');
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const { controller } = mounted;
  await controller.ready;
  await applied(controller);

  const button = page.getByRole('button', { name: 'Tilt', exact: true }),
    camera = () => controller.workspace.value.camera;
  await button.click();
  await expect.poll(() => camera().tilt?.pitch).toBeCloseTo(openingTilt.pitch, 5);
  await expect.poll(() => controller.presentedScene(0)?.view.tilt).toBeTruthy();
  await applied(controller);

  const stage = host.querySelector<HTMLElement>('[aria-label^="Field canvas"]')!,
    start = () => moonStart(tidalSystem(controller.acceptedView.document.root)!),
    { planet } = tidalSystem(controller.acceptedView.document.root)!,
    target = { x: planet.frame.x - 0.25, y: planet.frame.y + 0.2 },
    { view } = controller.presentedScene(0)!,
    position = viewWorldToCss(view, target),
    { tilt: _, ...level } = camera(),
    flat = viewWorldToCss(createViewTransform(level, view.raster), target);
  expect(Math.hypot(position.x - flat.x, position.y - flat.y), 'the tilt moves the spot').toBeGreaterThan(15);
  await userEvent.click(stage, { position });
  await expect.poll(() => start().distance).toBeCloseTo(Math.hypot(0.25, 0.2), 2);
  expect(start().angle).toBeCloseTo(Math.atan2(0.2, -0.25), 1);

  const { left, top } = stage.getBoundingClientRect(),
    right = (type: string, { x, y }: ViewPoint) =>
      stage.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          pointerId: 7,
          button: 2,
          buttons: 2,
          clientX: left + x,
          clientY: top + y,
        }),
      ),
    { turn } = camera().tilt!;
  right('pointerdown', position);
  right('pointermove', { x: position.x + 60, y: position.y });
  right('pointerup', { x: position.x + 60, y: position.y });
  expect(Math.abs(camera().tilt!.turn - turn), 'the right button turns it').toBeGreaterThan(0.2);

  await userEvent.dblClick(stage, { position });
  await applied(controller);
  expect(camera().tilt, 'two quick clicks that place a moon do not flatten the picture').toBeTruthy();
  await button.click();
  await expect.poll(() => camera().tilt).toBeUndefined();
  await expect.element(button).toHaveAttribute('aria-pressed', 'false');

  controller.handle({ kind: 'scene', id: 'wave-two-slits' });
  await expect
    .poll(() => controller.acceptedView.workspace.viewState.provenance)
    .toMatchObject({ id: 'wave-two-slits' });
  await applied(controller);
  await button.click();
  await expect.poll(() => camera().tilt?.pitch).toBeCloseTo(openingTilt.pitch, 5);
  await userEvent.dblClick(stage, { position: { x: 640, y: 640 } });
  await expect.poll(() => camera().tilt).toBeUndefined();
  expect(controller.error.value).toBe('');
}, 60_000);
