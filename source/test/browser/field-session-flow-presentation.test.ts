import { afterEach, expect, test } from 'vite-plus/test';

import { createFlowVortexScene } from '../../model/field-scenes';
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

// The tracer's opaque inner disc is exactly magenta; the fixed vortex backdrop has no such pixels.
function tracerMask(pixels: Uint8ClampedArray): Uint8Array {
  const mask = new Uint8Array(pixels.length / 4);
  for (let pixel = 0; pixel < mask.length; pixel++) {
    const offset = pixel * 4;
    mask[pixel] = pixels[offset] === 255 && pixels[offset + 1] === 0 && pixels[offset + 2] === 255 ? 1 : 0;
  }
  return mask;
}

test('field session presents GPU tracers on first activation and advances their visible positions', async () => {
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
      primary = living.primary;
    if (primary.kind !== 'velocity') {
      throw Error('Flow vortex fixture must use a velocity binding');
    }
    const workspace = {
      ...source.workspace,
      modes: {
        ...source.workspace.modes,
        living: {
          ...living,
          look: { ...living.look, shading: 'shadingNone' as const },
          primary: {
            ...primary,
            appearance: {
              ...primary.appearance,
              arrows: false,
              tracers: true,
              tracerColor: '#ff00ff',
              tracerRadiusCss: 3,
            },
          },
        },
      },
    };
    const paintedWorkspace = {
      ...workspace,
      experiments: { ...workspace.experiments, active: 'painted' as const },
      selection: [],
    };
    const initial = await session.replace(source.document, paintedWorkspace, false);
    expect(initial.drawErrors).toEqual([]);
    const activated = await session.setWorkspace(workspace);
    expect(activated.drawErrors).toEqual([]);
    const before = {
      generation: activated.generation,
      mask: tracerMask(await canvasPixels(canvas, width, height)),
    };
    expect(before.mask.reduce((sum, pixel) => sum + pixel, 0)).toBeGreaterThan(0);

    let advanced: Awaited<ReturnType<typeof session.advance>> | undefined;
    for (let tickGroup = 0; tickGroup < 5; tickGroup++) {
      advanced = await session.advance(6);
      expect(advanced.drawErrors).toEqual([]);
    }
    if (!advanced) {
      throw Error('Flow fixture did not advance');
    }
    const moved = {
      generation: advanced.generation,
      mask: tracerMask(await canvasPixels(canvas, width, height)),
    };
    expect(moved.generation.tick).toBe(before.generation.tick + 30);
    expect(moved.mask.reduce((sum, pixel) => sum + pixel, 0)).toBeGreaterThan(0);
    expect(moved.mask).not.toEqual(before.mask);
  } finally {
    canvas.remove();
  }
});
