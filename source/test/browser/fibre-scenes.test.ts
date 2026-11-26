import { expect, test } from 'vite-plus/test';
import { page, userEvent } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import type { FieldObjectDefinition } from '../../model/field-document';
import { createFieldScene } from '../../model/field-scenes';
import { createViewTransform, viewCssToWorld } from '../../model/view-transform';
import { FieldSession, type FieldSessionCommit } from '../../runtime/field-session';
import { applied } from '../fixtures/frame-pump';

const size = 320;
const step = 0.125;
const finish = 10;
const captureTime = 5.75;
const halfWidth = 0.03;
const outletY = 0.68;
const variants = [
  { id: 'grid-fibre-gentle', radius: 0.25, target: 0.8 },
  { id: 'grid-fibre-tight', radius: 0.055, target: 0.5 },
] as const;

async function visibleFrame(session: FieldSession, canvas: HTMLCanvasElement, pulse: boolean) {
  const overlay = document.createElement('canvas');
  overlay.style.cssText = canvas.style.cssText;
  document.body.append(overlay);
  try {
    expect(await session.captureNextDraw(overlay)).toBe(true);
    const pixels = overlay.getContext('2d')!.getImageData(0, 0, overlay.width, overlay.height).data;
    let outline = 0;
    let wave = 0;
    for (let pixel = 0; pixel < pixels.length; pixel += 4) {
      const red = pixels[pixel];
      const green = pixels[pixel + 1];
      const blue = pixels[pixel + 2];
      if (blue > 70 && green > red + 20 && blue > red + 35) {
        outline++;
      }
      if (red > 60 && red > green + 20) {
        wave++;
      }
    }
    expect(outline, 'the whole fibre outline is visible').toBeGreaterThan(500);
    if (pulse) {
      expect(wave, 'the live pulse is visible').toBeGreaterThan(500);
    } else {
      expect(wave, 'the resting wave is dark').toBe(0);
    }
  } finally {
    overlay.remove();
  }
}

test.each(variants)(
  '$id is visible and keeps its measured core share in the mounted scene',
  async ({ id, radius, target }) => {
    await page.viewport(1280, 810);
    const browser = navigator.userAgent.includes('Firefox') ? 'firefox' : 'chromium';
    const canvas = document.createElement('canvas');
    canvas.width = 1280;
    canvas.height = 810;
    canvas.style.cssText = 'position:fixed;inset:0;display:block;width:1280px;height:810px';
    document.body.append(canvas);
    const session = new FieldSession(canvas, {});
    try {
      await session.ready;
      const scene = createFieldScene(id);
      let commit: FieldSessionCommit = await session.replace(scene.document, scene.workspace, false);
      expect((await session.draw())?.drawErrors).toEqual([]);
      await visibleFrame(session, canvas, false);

      const gridId = `${id}-grid`;
      const centerX = 0.5 + radius;
      const samples = Array.from({ length: 189 }, (_, i) => {
        const x = 0.03 + 0.005 * i;
        return { point: [x, outletY] as const, core: Math.abs(x - centerX) < halfWidth - 1e-9 };
      });
      const points = samples.map(({ point }) => point);
      let coreSignal = 0;
      let totalSignal = 0;
      while (commit.time < finish) {
        commit = await session.advance(step);
        if (commit.time === captureTime) {
          await visibleFrame(session, canvas, true);
        }
        if (commit.time < 3.25 || commit.time > 8.75) {
          continue;
        }
        const outputDescriptor = commit.outputs.find(
          ({ descriptor: candidate }) =>
            candidate.ref.object === gridId && candidate.ref.output === 'density',
        )?.descriptor;
        if (!outputDescriptor) {
          throw Error('Missing native wave-grid density output');
        }
        const reading = await session.observe(
          {
            kind: 'samples',
            view: 0,
            output: outputDescriptor.ref,
            latticeId: outputDescriptor.lattice.id,
            policyRevision: 0,
            geometryRevision: 0,
            points,
          },
          commit.generation.document,
        );
        if (reading.kind !== 'samples' || reading.samples.length !== samples.length) {
          throw Error('Missing fibre cut samples');
        }
        reading.samples.forEach((sample, i) => {
          const value = sample.components[0];
          if (!sample.nativeValid || !Number.isFinite(value)) {
            throw Error('Invalid native fibre cut sample');
          }
          totalSignal += value;
          if (samples[i].core) {
            coreSignal += value;
          }
        });
      }
      const coreShare = coreSignal / totalSignal;
      if (target === 0.8) {
        expect(coreShare).toBeGreaterThan(0.8);
      } else {
        expect(coreShare).toBeLessThan(0.5);
      }
      console.info('FIBRE_SCENE', JSON.stringify({ browser, id, size, coreShare }));
    } finally {
      session.dispose();
      canvas.remove();
    }
  },
  120_000,
);

test.each(variants)(
  '$id fits the default camera and restarts through the scene picker',
  async ({ id }) => {
    await page.viewport(1280, 900);
    const initial = initialMainRecipe();
    initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
    const host = document.createElement('div');
    host.style.width = '100%';
    document.body.append(host);
    const mounted = mountMainExplorer(host, initial);
    const { controller } = mounted;
    try {
      await controller.ready;
      await applied(controller);
      const scene = Array.from(host.querySelectorAll('label'))
        .find((label) => label.textContent?.startsWith('Scene'))
        ?.querySelector('select');
      if (!scene) {
        throw Error('Missing scene picker');
      }
      scene.value = id;
      scene.dispatchEvent(new Event('change', { bubbles: true }));
      await expect
        .poll(() => {
          const accepted = controller.acceptedView;
          return (
            !controller.replacementPending.value &&
            accepted.workspace.modes.living.provenance.kind === 'preset' &&
            accepted.workspace.modes.living.provenance.id === id &&
            accepted.commit !== null
          );
        })
        .toBe(true);

      const camera = controller.workspace.value.camera;
      expect(camera).toEqual(initial.workspace.camera);
      const canvas = host.querySelector<HTMLCanvasElement>('canvas[aria-label="Rendered field"]');
      if (!canvas) {
        throw Error('Missing mounted scene canvas');
      }
      const rect = canvas.getBoundingClientRect();
      const transform = createViewTransform(camera, {
        width: canvas.width,
        height: canvas.height,
        cssWidth: rect.width,
        cssHeight: rect.height,
      });
      const visibleTop = viewCssToWorld(transform, { x: transform.center.x, y: 0 }).y;
      const visibleBottom = viewCssToWorld(transform, { x: transform.center.x, y: rect.height }).y;
      const visibleLeft = viewCssToWorld(transform, { x: 0, y: transform.center.y }).x;
      const visibleRight = viewCssToWorld(transform, { x: rect.width, y: transform.center.y }).x;
      const fibre = (node: FieldObjectDefinition): FieldObjectDefinition | undefined =>
        node.id === 'fibre-index'
          ? node
          : node.kind === 'group'
            ? node.children.map(fibre).find((child) => child !== undefined)
            : undefined;
      const index = fibre(controller.acceptedView.document.root);
      if (index?.kind !== 'field' || index.producer.kind !== 'painted') {
        throw Error('Mounted fibre scene has no painted guide');
      }
      const { samples, values } = index.producer;
      const occupiedRows = values.flatMap((value, i) => (value > 0 ? [Math.floor(i / samples)] : []));
      const occupiedColumns = values.flatMap((value, i) => (value > 0 ? [i % samples] : []));
      const minimumY = index.frame.y + index.frame.size * (Math.min(...occupiedRows) / (samples - 1) - 0.5);
      const maximumY = index.frame.y + index.frame.size * (Math.max(...occupiedRows) / (samples - 1) - 0.5);
      const minimumX =
        index.frame.x + index.frame.size * (Math.min(...occupiedColumns) / (samples - 1) - 0.5);
      const maximumX =
        index.frame.x + index.frame.size * (Math.max(...occupiedColumns) / (samples - 1) - 0.5);
      expect(minimumY).toBeGreaterThan(visibleTop);
      expect(maximumY).toBeLessThan(visibleBottom);
      expect(minimumX).toBeGreaterThan(visibleLeft);
      expect(maximumX).toBeLessThan(visibleRight);

      const playbackButton = (label: 'Play' | 'Pause') =>
        host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
      if (!playbackButton('Play')) {
        await userEvent.click(playbackButton('Pause')!);
      }
      await expect.poll(() => controller.workspace.value.playback.playing).toBe(false);
      await userEvent.click(playbackButton('Play')!);
      await expect.poll(() => controller.committed.value?.time ?? -1, { timeout: 10_000 }).toBeGreaterThan(1);
      await userEvent.click(playbackButton('Pause')!);
      await expect.poll(() => controller.workspace.value.playback.playing).toBe(false);
      await userEvent.click(
        Array.from(host.querySelectorAll('button')).find((button) => button.textContent === 'Restart time')!,
      );
      await expect.poll(() => controller.committed.value?.time ?? -1).toBe(0);
      await userEvent.click(playbackButton('Play')!);
      await expect.poll(() => controller.committed.value?.time ?? -1, { timeout: 10_000 }).toBeGreaterThan(1);
      await userEvent.click(playbackButton('Pause')!);
    } finally {
      mounted.dispose();
      host.remove();
    }
  },
  120_000,
);
