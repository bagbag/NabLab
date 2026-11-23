import { afterEach, expect, test } from 'vite-plus/test';

import { layerOf, on, patchLook } from '../../looks';
import { createFlowVortexScene } from '../../model/field-scenes';
import { kindOf } from '../../model/quantity';
import { FieldSession } from '../../runtime/field-session';

const sessions: FieldSession[] = [];
afterEach(() => {
  sessions.splice(0).forEach((session) => session.dispose());
});

async function canvasPixels(
  source: HTMLCanvasElement,
  width: number,
  height: number,
): Promise<Uint8ClampedArray> {
  await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  const image = new Image();
  image.src = source.toDataURL();
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) {
    throw Error('2D canvas is unavailable for reading the captured browser frame');
  }
  context.drawImage(image, 0, 0, width, height);
  return context.getImageData(0, 0, width, height).data;
}

// The vortex picture is still and its arrows are off, so pixels that differ from the ribbon-free frame are ribbons.
function ribbonMask(pixels: Uint8ClampedArray, plain: Uint8ClampedArray): Uint8Array {
  const mask = new Uint8Array(pixels.length / 4);
  for (let pixel = 0; pixel < mask.length; pixel++) {
    let difference = 0;
    for (let channel = 0; channel < 3; channel++) {
      difference += Math.abs(pixels[pixel * 4 + channel] - plain[pixel * 4 + channel]);
    }
    mask[pixel] = difference > 24 ? 1 : 0;
  }
  return mask;
}

// The session acknowledges after submit; the OffscreenCanvas frame reaches the main canvas through the
// compositor later, so a readback can still show the previous frame. Poll until the presented frame matches.
async function presented(
  canvas: HTMLCanvasElement,
  width: number,
  height: number,
  accept: (pixels: Uint8ClampedArray) => boolean,
): Promise<Uint8ClampedArray> {
  let latest: Uint8ClampedArray = new Uint8ClampedArray(0);
  await expect
    .poll(async () => {
      latest = await canvasPixels(canvas, width, height);
      return accept(latest);
    })
    .toBe(true);
  return latest;
}

const count = (mask: Uint8Array) => mask.reduce((sum, pixel) => sum + pixel, 0);

test('a Flow scene presents ribbons across the window at zoom 0.25, 1 and 32, and they move', async () => {
  const width = 192,
    height = 192,
    canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  document.body.append(canvas);

  const session = new FieldSession(canvas);
  sessions.push(session);
  try {
    await session.ready;
    const source = createFlowVortexScene(71),
      living = source.workspace.modes.living,
      view = living.views[0];
    if (kindOf(view.subject) !== 'vector') {
      throw Error('Flow vortex fixture must show a velocity output');
    }
    expect(on(layerOf(view.look, 'ribbons'))).toBe(true);
    const at = (zoom: number, particles: boolean) => ({
      ...source.workspace,
      camera: { ...source.workspace.camera, zoom },
      modes: {
        ...source.workspace.modes,
        living: {
          ...living,
          views: [
            {
              ...view,
              look: patchLook(view.look, {
                layers: { ribbons: { hidden: particles ? undefined : true }, arrows: { hidden: true } },
                effects: { bloom: null },
              }),
            },
          ],
        },
      },
    });
    await session.replace(source.document, at(1, false), false);
    expect((await session.draw())?.drawErrors).toEqual([]);
    for (const zoom of [0.25, 1, 32]) {
      await session.setWorkspace(at(zoom, false));
      expect((await session.draw())?.drawErrors).toEqual([]);
      let plain = await canvasPixels(canvas, width, height);
      // The presented frame lags the draw; wait until two reads agree.
      plain = await presented(canvas, width, height, (pixels) => {
        const same = pixels.every((value, index) => value === plain[index]);
        plain = pixels;
        return same;
      });
      await session.setWorkspace(at(zoom, true));
      // Past the 12-step fade-in, so ribbons have their full brightness.
      for (let tickGroup = 0; tickGroup < 4; tickGroup++) {
        await session.advance(6 / 60);
        expect((await session.draw())?.drawErrors).toEqual([]);
      }
      const before = ribbonMask(
        await presented(canvas, width, height, (pixels) => count(ribbonMask(pixels, plain)) > 500),
        plain,
      );
      // Every quarter of the window has some: ribbons fill it, with no box.
      for (const [x0, y0] of [
        [0, 0],
        [width / 2, 0],
        [0, height / 2],
        [width / 2, height / 2],
      ]) {
        let lit = 0;
        for (let y = y0; y < y0 + height / 2; y++) {
          for (let x = x0; x < x0 + width / 2; x++) {
            lit += before[y * width + x];
          }
        }
        expect(lit, `zoom ${zoom}, quarter ${x0},${y0}`).toBeGreaterThan(50);
      }
      await session.advance(6 / 60);
      expect((await session.draw())?.drawErrors).toEqual([]);
      await presented(canvas, width, height, (pixels) =>
        ribbonMask(pixels, plain).some((pixel, index) => pixel !== before[index]),
      );
    }
  } finally {
    canvas.remove();
  }
});

test('a Flow velocity output draws under Topographic or Slope flags instead of keeping the old picture', async () => {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  document.body.append(canvas);
  const session = new FieldSession(canvas);
  sessions.push(session);
  try {
    await session.ready;
    const source = createFlowVortexScene(71),
      living = source.workspace.modes.living,
      view = living.views[0];
    const workspace = {
      ...source.workspace,
      modes: {
        ...source.workspace.modes,
        living: {
          ...living,
          views: [
            {
              ...view,
              look: patchLook(view.look, {
                layers: {
                  contours: { threshold: {}, levels: {} },
                  arrows: { quantity: { from: 'view', derive: [{ op: 'gradient' }] } },
                  analysis: { points: true },
                },
              }),
            },
          ],
        },
      },
    };
    await session.replace(source.document, workspace, false);
    expect((await session.draw())?.drawErrors).toEqual([]);
    await session.setWorkspace(workspace);
    expect((await session.draw())?.drawErrors).toEqual([]);
  } finally {
    canvas.remove();
  }
});
