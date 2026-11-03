import { afterEach, expect, test, vi } from 'vite-plus/test';

let frame: HTMLIFrameElement | undefined;
afterEach(() => {
  frame?.remove();
  frame = undefined;
  vi.restoreAllMocks();
});
async function openPreview(hash = '') {
  frame = document.createElement('iframe');
  frame.style.cssText = 'width:1100px;height:900px;border:0';
  const loaded = new Promise<void>((resolve) =>
    frame!.addEventListener('load', () => resolve(), { once: true }),
  );
  frame.src = '/gpu-preview.html' + hash;
  document.body.append(frame);
  await loaded;
  const app = frame.contentDocument!;
  const element = <T extends HTMLElement = HTMLElement>(id: string) => {
    const result = app.getElementById(id);
    if (!result) {
      throw Error(`Missing ${id}`);
    }
    return result as T;
  };
  await expect.poll(() => element('diagnostics').textContent, { timeout: 20000 }).toContain('GPU ready');
  const tick = () => Number(element('time').getAttribute('data-tick'));
  const change = (id: string, value: string, type = 'change') => {
    element<HTMLInputElement>(id).value = value;
    element(id).dispatchEvent(new Event(type, { bubbles: true }));
  };
  const pause = async () => {
    if (element('play').textContent === 'Pause') {
      element('play').click();
    }
    await expect.poll(() => element<HTMLButtonElement>('step').disabled).toBe(false);
  };
  return { app, element, tick, change, pause };
}

test('seeded Remix preserves time and motion, shares full precision and makes one undoable edit', async () => {
  const { decodeRecipeFragment } = await import('../../model/recipe-link');
  const { app, element, pause, tick } = await openPreview();
  await pause();
  element('step').click();
  await expect.poll(tick).toBeGreaterThan(0);
  await expect.poll(() => element<HTMLButtonElement>('step').disabled).toBe(false);
  const beforeTick = tick(),
    beforePose = app.querySelector('.stage > .toolbar:nth-of-type(3)')?.textContent;
  expect(beforePose).toContain('committed pose');
  const win = app.defaultView! as Window & typeof globalThis;
  vi.spyOn(win.crypto, 'getRandomValues').mockImplementation((array) => {
    if (array) {
      new Uint32Array(array.buffer, array.byteOffset, 1)[0] = 1000;
    }
    return array;
  });
  const factor = 0.8 + (0.4 * ((Math.imul(1000, 1664525) + 1013904223) >>> 0)) / 0x100000000;
  element('remix').click();
  await expect.poll(() => element<HTMLButtonElement>('step').disabled).toBe(false);
  await expect.poll(() => element('remix-status').textContent).toBe('Applied Remix · Seed 1000');
  expect(element<HTMLInputElement>('gain').valueAsNumber).toBeCloseTo(factor, 14);
  expect(tick()).toBe(beforeTick);
  expect(app.querySelector('.stage > .toolbar:nth-of-type(3)')?.textContent).toBe(beforePose);
  element('share').click();
  await expect.poll(() => element<HTMLInputElement>('share-link').value).toContain('#field=');
  const decoded = decodeRecipeFragment(new URL(element<HTMLInputElement>('share-link').value).hash)!;
  const group = decoded.document.root.children[0];
  if (group.kind !== 'group' || group.children[0].kind !== 'field') {
    throw Error('Bad fixture');
  }
  expect(group.children[0].gain).toBe(factor);
  expect(group.motion.mode).toBe('drift');
  expect(group.children[0].frame).toEqual({ x: 0.5, y: 0.5, size: 0.18, rotation: 0 });
  element('undo').click();
  await expect.poll(() => element<HTMLInputElement>('gain').valueAsNumber).toBe(1);
  await expect.poll(() => element<HTMLButtonElement>('step').disabled).toBe(false);
  expect(element<HTMLButtonElement>('undo').disabled).toBe(true);
  expect(tick()).toBe(beforeTick);
  element('redo').click();
  await expect.poll(() => element<HTMLInputElement>('gain').valueAsNumber).toBeCloseTo(factor, 14);
  await expect.poll(() => element<HTMLButtonElement>('step').disabled).toBe(false);
  expect(tick()).toBe(beforeTick);
}, 30000);

test('Remix is unavailable for painted or custom-only fields and staged custom imports', async () => {
  const { createGaussianDocument, encodeScalarRecipe, defaultScalarWorkspace } =
    await import('../../model/scalar-document');
  const { app, element, change, pause } = await openPreview();
  await pause();
  change('scene', 'saddle');
  await expect.poll(() => element<HTMLButtonElement>('step').disabled).toBe(false);
  expect(element<HTMLButtonElement>('remix').disabled).toBe(true);
  change('scene', 'gaussian');
  await expect.poll(() => element<HTMLButtonElement>('step').disabled).toBe(false);
  change('formula', 'custom');
  await expect.poll(() => element<HTMLButtonElement>('step').disabled).toBe(false);
  expect(element<HTMLButtonElement>('remix').disabled).toBe(true);
  change('scene', 'gaussian');
  await expect.poll(() => element<HTMLButtonElement>('step').disabled).toBe(false);
  expect(element<HTMLButtonElement>('remix').disabled).toBe(false);
  const document = createGaussianDocument(),
    group = document.root.children[0];
  if (group.kind !== 'group' || group.children[0].kind !== 'field') {
    throw Error('Bad fixture');
  }
  const custom = {
    ...document,
    root: {
      ...document.root,
      children: [
        {
          ...group,
          children: [
            {
              ...group.children[0],
              producer: {
                kind: 'influence' as const,
                formula: 'custom',
                code: '(()=>{ throw Error("staged code executed"); })()',
                softness: 0.12,
              },
            },
          ],
        },
      ],
    },
  };
  const file = new File(
    [encodeScalarRecipe(custom, { ...defaultScalarWorkspace(), playing: false })],
    'staged.json',
  );
  const transfer = new DataTransfer();
  transfer.items.add(file);
  element<HTMLInputElement>('open').files = transfer.files;
  element('open').dispatchEvent(new Event('change', { bubbles: true }));
  await expect.poll(() => !!app.getElementById('import-review')).toBe(true);
  expect(element<HTMLButtonElement>('remix').disabled).toBe(true);
  expect(app.getElementById('error')).toBeNull();
  element('cancel-import').click();
  await expect.poll(() => element<HTMLButtonElement>('remix').disabled).toBe(false);
}, 30000);

test('newer Remix supersedes a delayed file read', async () => {
  const { createPaintedSaddleDocument, encodeScalarRecipe } = await import('../../model/scalar-document');
  const { element, pause } = await openPreview();
  await pause();
  let finish!: (text: string) => void;
  const file = new File(['pending'], 'pending.json');
  Object.defineProperty(file, 'text', {
    value: () =>
      new Promise<string>((resolve) => {
        finish = resolve;
      }),
  });
  const transfer = new DataTransfer();
  transfer.items.add(file);
  element<HTMLInputElement>('open').files = transfer.files;
  element('open').dispatchEvent(new Event('change', { bubbles: true }));
  element('remix').click();
  await expect.poll(() => element('remix-status').textContent).toContain('Applied Remix · Seed');
  await expect.poll(() => element<HTMLButtonElement>('step').disabled).toBe(false);
  const gain = element<HTMLInputElement>('gain').valueAsNumber;
  finish(encodeScalarRecipe(createPaintedSaddleDocument()));
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(element<HTMLSelectElement>('formula').value).toBe('blob');
  expect(element<HTMLInputElement>('gain').valueAsNumber).toBe(gain);
}, 30000);

test('rejected Remix preserves the committed field, authored gains and edit history', async () => {
  const { createGaussianDocument, defaultScalarWorkspace } = await import('../../model/scalar-document');
  const { createRecipeLink, decodeRecipeFragment } = await import('../../model/recipe-link');
  const document = createGaussianDocument(),
    group = document.root.children[0];
  if (group.kind !== 'group' || group.children[0].kind !== 'field') {
    throw Error('Bad fixture');
  }
  const leaf = group.children[0];
  const signed = {
    ...document,
    samples: 17,
    root: {
      ...document.root,
      aggregate: { ...document.root.aggregate!, gain: 100 },
      children: Array.from({ length: 32 }, (_, index) => ({
        ...leaf,
        id: `leaf-${index}`,
        gain: index < 16 ? 1e5 : -1e5,
      })),
    },
  };
  const hash = new URL(
    createRecipeLink(location.href, signed, { ...defaultScalarWorkspace(), playing: false }),
  ).hash;
  const { app, element, tick } = await openPreview(hash);
  await expect.poll(() => element<HTMLButtonElement>('step').disabled).toBe(false);
  const before = element('diagnostics').textContent,
    beforeTick = tick(),
    win = app.defaultView! as Window & typeof globalThis;
  vi.spyOn(win.crypto, 'getRandomValues').mockImplementation((array) => {
    if (array) {
      new Uint32Array(array.buffer, array.byteOffset, 1)[0] = 1;
    }
    return array;
  });
  element('remix').click();
  await expect.poll(() => app.getElementById('error')?.textContent).toBeTruthy();
  await expect.poll(() => element<HTMLButtonElement>('step').disabled).toBe(false);
  expect(element('gain-value').textContent).toBe('100000.00');
  expect(tick()).toBe(beforeTick);
  expect(element('diagnostics').textContent).toBe(before);
  expect(element<HTMLButtonElement>('undo').disabled).toBe(true);
  expect(element('remix-status').textContent).not.toContain('Applied');
  element('share').click();
  await expect.poll(() => element<HTMLInputElement>('share-link').value).toContain('#field=');
  expect(decodeRecipeFragment(new URL(element<HTMLInputElement>('share-link').value).hash)!.document).toEqual(
    signed,
  );
}, 30000);

test('sample values read all 289 readable nodes in bounded batches with absolute clipped anchors', async () => {
  const { app, element, change, pause } = await openPreview();
  await pause();
  frame!.style.width = '1280px';
  change('scene', 'saddle');
  await expect.poll(() => element<HTMLButtonElement>('step').disabled).toBe(false);
  change('samples', '17');
  await expect.poll(() => element<HTMLButtonElement>('step').disabled).toBe(false);
  const canvas = element<HTMLCanvasElement>('values-overlay'),
    context = canvas.getContext('2d')!;
  await expect.poll(() => canvas.width).toBeGreaterThan(800);
  const baselines: string[] = [],
    textWidths: number[] = [],
    fill = context.fillText;
  const texts = vi.spyOn(context, 'fillText').mockImplementation((...args) => {
      baselines.push(context.textBaseline);
      textWidths.push(context.measureText(args[0]).width);
      Reflect.apply(fill, context, args);
    }),
    win = app.defaultView! as Window & typeof globalThis;
  const sends = vi.spyOn(win.Worker.prototype, 'postMessage');
  const gathers = () =>
    sends.mock.calls
      .map(([message]) => message)
      .filter((message) => message.kind === 'command' && message.command.kind === 'gather');
  element('sample-values').click();
  await expect.poll(() => texts.mock.calls.length).toBe(289);
  expect(gathers().map((message) => message.command.points.length)).toEqual([256, 33]);
  const top = texts.mock.calls.filter(([, , y]) => y === 0),
    width = canvas.getBoundingClientRect().width;
  expect(top).toHaveLength(17);
  expect(top[0][0]).toBe('1.00');
  expect(top[8][0]).toBe('0.50');
  expect(top.at(-1)![0]).toBe('0.00');
  expect(top[0][1]).toBeLessThan(0);
  expect(top.at(-1)![1] + textWidths[16]).toBeGreaterThan(width);
  expect(baselines.every((value) => value === 'middle')).toBe(true);
  expect(win.getComputedStyle(canvas).pointerEvents).toBe('none');
  const field = element('field'),
    rect = field.getBoundingClientRect();
  expect(canvas.getBoundingClientRect().x).toBe(rect.x);
  expect(canvas.getBoundingClientRect().width).toBe(rect.width);
  element('sample-values').click();
  sends.mockClear();
  texts.mockClear();
  element('step').click();
  await expect.poll(() => element<HTMLButtonElement>('step').disabled).toBe(false);
  expect(gathers()).toHaveLength(0);
  expect(texts).not.toHaveBeenCalled();
  expect(element('field')).toBe(field);
}, 30000);

test('sample values keep the same readable density for signs and show tiny values as zero', async () => {
  const { app, element, change, pause } = await openPreview();
  await pause();
  frame!.style.width = '1280px';
  change('samples', '17');
  await expect.poll(() => element<HTMLButtonElement>('step').disabled).toBe(false);
  change('formula', 'custom');
  await expect.poll(() => element<HTMLButtonElement>('step').disabled).toBe(false);
  change('custom-code', '()=>-0.123456', 'input');
  await expect.poll(() => element('diagnostics').textContent).toContain('field -0.12…-0.12');
  const context = element<HTMLCanvasElement>('values-overlay').getContext('2d')!,
    texts = vi.spyOn(context, 'fillText');
  element('sample-values').click();
  await expect.poll(() => texts.mock.calls.length).toBe(289);
  expect(texts.mock.calls.every(([text]) => text === '-0.12')).toBe(true);
  texts.mockClear();
  change('custom-code', '()=>0.123456', 'input');
  await expect.poll(() => texts.mock.calls.length).toBe(289);
  expect(texts.mock.calls.every(([text]) => text === '0.12')).toBe(true);
  texts.mockClear();
  change('custom-code', '()=>-0.000001', 'input');
  await expect.poll(() => texts.mock.calls.length).toBe(289);
  expect(texts.mock.calls.every(([text]) => text === '0.00')).toBe(true);
  change('canvas-tool', 'point');
  await expect
    .poll(() => Number(app.getElementById('point-measurement')?.getAttribute('data-value')))
    .toBeLessThan(0);
}, 30000);

test('sample values discard held batches after lattice and geometry edits without publishing partial labels', async () => {
  const { app, element, change, pause } = await openPreview();
  await pause();
  frame!.style.width = '1280px';
  change('samples', '17');
  await expect.poll(() => element<HTMLButtonElement>('step').disabled).toBe(false);
  const canvas = element<HTMLCanvasElement>('values-overlay'),
    context = canvas.getContext('2d')!;
  await expect.poll(() => canvas.width).toBeGreaterThan(800);
  const texts = vi.spyOn(context, 'fillText'),
    win = app.defaultView! as Window & typeof globalThis;
  const send = win.Worker.prototype.postMessage;
  let held = false,
    release: (() => void) | undefined;
  vi.spyOn(win.Worker.prototype, 'postMessage').mockImplementation(function (
    this: Worker,
    message: unknown,
    options?: StructuredSerializeOptions | Transferable[],
  ) {
    const request = message as { kind?: string; command?: { kind?: string } };
    const forward = () => Reflect.apply(send, this, options === undefined ? [message] : [message, options]);
    if (!held && request.kind === 'command' && request.command?.kind === 'gather') {
      held = true;
      release = forward;
      return;
    }
    forward();
  });
  try {
    element('sample-values').click();
    await expect.poll(() => !!release).toBe(true);
    expect(texts).not.toHaveBeenCalled();
    expect(element<HTMLButtonElement>('undo').disabled).toBe(true);
    change('samples', '2');
    frame!.style.width = '390px';
    await expect.poll(() => canvas.getBoundingClientRect().width).toBeLessThan(400);
    await expect
      .poll(() => canvas.width)
      .toBe(Math.round(canvas.getBoundingClientRect().width * Math.min(win.devicePixelRatio, 2)));
    const forward = release;
    release = undefined;
    forward!();
    await expect.poll(() => texts.mock.calls.length).toBe(4);
    expect(element<HTMLSelectElement>('samples').value).toBe('2');
  } finally {
    release?.();
  }
}, 30000);

test('sample values recover after a paused edit rejects before the first labels complete', async () => {
  const { createGaussianDocument, defaultScalarWorkspace } = await import('../../model/scalar-document');
  const { createRecipeLink } = await import('../../model/recipe-link');
  const document = createGaussianDocument(),
    group = document.root.children[0];
  if (group.kind !== 'group' || group.children[0].kind !== 'field') {
    throw Error('Bad fixture');
  }
  const custom = {
    ...document,
    samples: 2,
    root: {
      ...document.root,
      children: [
        {
          ...group,
          motion: { mode: 'still' as const },
          children: [
            {
              ...group.children[0],
              producer: {
                kind: 'influence' as const,
                formula: 'custom',
                code: '(x,y)=>1/(x*x+y*y)',
                softness: 0.12,
              },
            },
          ],
        },
      ],
    },
  };
  const hash = new URL(
    createRecipeLink(location.href, custom, { ...defaultScalarWorkspace(), playing: false }),
  ).hash;
  const { app, element, change } = await openPreview(hash);
  element('activate').click();
  await expect.poll(() => element<HTMLButtonElement>('step').disabled).toBe(false);
  const texts = vi.spyOn(element<HTMLCanvasElement>('values-overlay').getContext('2d')!, 'fillText');
  const win = app.defaultView! as Window & typeof globalThis,
    send = win.Worker.prototype.postMessage;
  let queries = 0,
    release: (() => void) | undefined;
  vi.spyOn(win.Worker.prototype, 'postMessage').mockImplementation(function (
    this: Worker,
    message: unknown,
    options?: StructuredSerializeOptions | Transferable[],
  ) {
    const request = message as { kind?: string; command?: { kind?: string } };
    const forward = () => Reflect.apply(send, this, options === undefined ? [message] : [message, options]);
    if (request.kind === 'command' && request.command?.kind === 'gather' && ++queries === 1) {
      release = forward;
      return;
    }
    forward();
  });
  try {
    element('sample-values').click();
    await expect.poll(() => !!release).toBe(true);
    change('samples', '17');
    const forward = release;
    release = undefined;
    forward!();
    await expect.poll(() => app.getElementById('error')?.textContent).toBeTruthy();
    await expect.poll(() => texts.mock.calls.length).toBe(4);
    expect(element<HTMLSelectElement>('samples').value).toBe('2');
    expect(queries).toBe(2);
  } finally {
    release?.();
  }
}, 30000);

test('sample values finish each frame while point recording keeps its priority', async () => {
  const { app, element, change, pause, tick } = await openPreview();
  await pause();
  frame!.style.width = '1280px';
  change('samples', '17');
  await expect.poll(() => element<HTMLButtonElement>('step').disabled).toBe(false);
  change('canvas-tool', 'point');
  await expect.poll(() => !!app.getElementById('point-measurement')).toBe(true);
  element('record-point').click();
  await expect.poll(() => element('point-history').getAttribute('data-count')).toBe('1');
  await expect.poll(() => element<HTMLButtonElement>('step').disabled).toBe(false);
  const texts = vi.spyOn(element<HTMLCanvasElement>('values-overlay').getContext('2d')!, 'fillText');
  const win = app.defaultView! as Window & typeof globalThis,
    sends = vi.spyOn(win.Worker.prototype, 'postMessage');
  element('sample-values').click();
  await expect.poll(() => texts.mock.calls.length).toBe(289);
  const before = tick();
  for (let i = 1; i <= 2; i++) {
    await expect.poll(() => element<HTMLButtonElement>('step').disabled).toBe(false);
    element('step').click();
    await expect.poll(tick).toBe(before + i);
    await expect.poll(() => element('point-history').getAttribute('data-count')).toBe(String(i + 1));
    await expect.poll(() => texts.mock.calls.length).toBe((i + 1) * 289);
  }
  const lengths = sends.mock.calls
    .map(([message]) => message)
    .filter((message) => message.kind === 'command' && message.command.kind === 'gather')
    .map((message) => message.command.points.length);
  expect(lengths).toHaveLength(8);
  expect(lengths.filter((length) => length > 4)).toEqual([256, 33, 256, 33, 256, 33]);
  expect(lengths[2]).toBeLessThanOrEqual(4);
  expect(lengths[5]).toBeLessThanOrEqual(4);
}, 30000);

test('sample values stop after a failed gather and recover on an explicit toggle', async () => {
  const { app, element, change, pause, tick } = await openPreview();
  await pause();
  frame!.style.width = '1280px';
  change('samples', '17');
  await expect.poll(() => element<HTMLButtonElement>('step').disabled).toBe(false);
  const texts = vi.spyOn(element<HTMLCanvasElement>('values-overlay').getContext('2d')!, 'fillText');
  const win = app.defaultView! as Window & typeof globalThis,
    send = win.Worker.prototype.postMessage,
    before = tick();
  let gathers = 0;
  vi.spyOn(win.Worker.prototype, 'postMessage').mockImplementation(function (
    this: Worker,
    message: unknown,
    options?: StructuredSerializeOptions | Transferable[],
  ) {
    const request = message as { kind?: string; command?: { kind?: string } };
    if (request.kind === 'command' && request.command?.kind === 'gather' && ++gathers === 1) {
      message = { ...request, command: { ...request.command, points: [[-1, 0]] } };
    }
    Reflect.apply(send, this, options === undefined ? [message] : [message, options]);
  });
  element('sample-values').click();
  await expect.poll(() => app.getElementById('error')?.textContent).toBeTruthy();
  await expect.poll(() => element<HTMLButtonElement>('step').disabled).toBe(false);
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(gathers).toBe(1);
  expect(texts).not.toHaveBeenCalled();
  expect(tick()).toBe(before);
  element('sample-values').click();
  element('sample-values').click();
  await expect.poll(() => texts.mock.calls.length).toBe(289);
  expect(gathers).toBe(3);
  expect(tick()).toBe(before);
}, 30000);

test('sample values restore through links while newer checkbox edits survive delayed imports', async () => {
  const { createGaussianDocument, defaultScalarWorkspace, encodeScalarRecipe } =
    await import('../../model/scalar-document');
  const { createRecipeLink } = await import('../../model/recipe-link');
  const { app, element, pause } = await openPreview();
  await pause();
  let finish!: (text: string) => void;
  const file = new File(['pending'], 'values.json');
  Object.defineProperty(file, 'text', {
    value: () =>
      new Promise<string>((resolve) => {
        finish = resolve;
      }),
  });
  const transfer = new DataTransfer();
  transfer.items.add(file);
  element<HTMLInputElement>('open').files = transfer.files;
  element('open').dispatchEvent(new Event('change', { bubbles: true }));
  element('sample-values').click();
  element('sample-values').click();
  const saved = { ...defaultScalarWorkspace(), values: true, palette: 'magma', playing: false };
  finish(encodeScalarRecipe(createGaussianDocument(), saved));
  await expect.poll(() => element<HTMLSelectElement>('palette').value).toBe('magma');
  expect(element<HTMLInputElement>('sample-values').checked).toBe(false);
  app.defaultView!.location.hash = new URL(
    createRecipeLink(location.href, createGaussianDocument(), saved),
  ).hash;
  await expect.poll(() => element<HTMLInputElement>('sample-values').checked).toBe(true);
  await expect.poll(() => element<HTMLButtonElement>('step').disabled).toBe(false);
}, 30000);

test('analysis grid follows the committed lattice, resizes and toggles without GPU commands', async () => {
  const { app, element, change, pause } = await openPreview();
  await pause();
  change('scene', 'saddle');
  await expect.poll(() => element<HTMLButtonElement>('step').disabled).toBe(false);
  element('contour').click();
  await expect.poll(() => element<HTMLButtonElement>('step').disabled).toBe(false);
  const field = element('field'),
    overlay = element<HTMLCanvasElement>('grid-overlay');
  const win = app.defaultView! as Window & typeof globalThis,
    sends = vi.spyOn(win.Worker.prototype, 'postMessage');
  const runs = (n: number) => {
    const y = Math.min(overlay.height - 1, Math.max(2, Math.floor(overlay.height / (n - 1) / 2)));
    const row = overlay.getContext('2d')!.getImageData(0, y, overlay.width, 1).data;
    let count = 0,
      previous = false;
    for (let x = 0; x < overlay.width; x++) {
      const visible = row[x * 4 + 3] > 0;
      if (visible && !previous) {
        count++;
      }
      previous = visible;
    }
    return count;
  };
  expect(element<HTMLInputElement>('grid').checked).toBe(false);
  expect(runs(2)).toBe(0);
  for (const n of [2, 17, 64, 1024]) {
    change('samples', String(n));
    await expect.poll(() => element<HTMLButtonElement>('step').disabled).toBe(false);
    sends.mockClear();
    element('grid').click();
    expect(runs(n)).toBe(n === 1024 ? 1 : n);
    element('grid').click();
    expect(runs(n)).toBe(0);
    expect(sends.mock.calls).toHaveLength(0);
    expect(element('field')).toBe(field);
  }
  change('samples', '17');
  await expect.poll(() => element<HTMLButtonElement>('step').disabled).toBe(false);
  element('grid').click();
  Object.defineProperty(win, 'devicePixelRatio', { configurable: true, value: 2 });
  frame!.style.width = '390px';
  await expect.poll(() => overlay.width).toBe(Math.round(field.getBoundingClientRect().width * 2));
  expect(runs(17)).toBe(17);
  const rect = field.getBoundingClientRect(),
    overlayRect = overlay.getBoundingClientRect();
  expect(overlayRect.x).toBe(rect.x);
  expect(overlayRect.y).toBe(rect.y);
  expect(overlayRect.width).toBe(rect.width);
  expect(win.getComputedStyle(overlay).pointerEvents).toBe('none');
  const context = overlay.getContext('2d')!,
    y = Math.floor(overlay.height / 32),
    x = Math.round(overlay.width / 2);
  const strip = context.getImageData(x - 2, y, 5, 1).data;
  expect(Array.from({ length: 5 }, (_, i) => strip[i * 4 + 3]).reduce((a, b) => a + b, 0) / 255).toBeCloseTo(
    2,
    1,
  );
}, 30000);

test('analysis grid stays cached during ticks and does not intercept probe clicks', async () => {
  const { app, element, change, pause, tick } = await openPreview();
  await pause();
  const win = app.defaultView! as Window & typeof globalThis;
  change('canvas-tool', 'point');
  await expect.poll(() => !!app.getElementById('point-measurement')?.getAttribute('data-value')).toBe(true);
  element('record-point').click();
  await expect.poll(() => element('point-history').getAttribute('data-count')).toBe('1');
  element('grid').click();
  const overlay = element<HTMLCanvasElement>('grid-overlay'),
    context = overlay.getContext('2d')!;
  const pixels = () => [...context.getImageData(0, Math.floor(overlay.height / 3), overlay.width, 1).data];
  const beforePixels = pixels();
  const strokes = vi.spyOn(win.CanvasRenderingContext2D.prototype, 'stroke'),
    before = tick();
  await expect.poll(() => element<HTMLButtonElement>('step').disabled).toBe(false);
  element('step').click();
  await expect.poll(tick).toBe(before + 1);
  await expect.poll(() => element('point-history').getAttribute('data-count')).toBe('2');
  expect(strokes).not.toHaveBeenCalled();
  expect(pixels()).toEqual(beforePixels);
  const rect = element('field').getBoundingClientRect(),
    x = rect.left + rect.width * 0.37,
    y = rect.top + rect.height * 0.43;
  const target = app.elementFromPoint(x, y)!;
  expect(target.id).toBe('field');
  const click = new MouseEvent('click', { bubbles: true, clientX: x, clientY: y });
  target.dispatchEvent(click);
  await expect
    .poll(() => element<HTMLInputElement>('probe-x').valueAsNumber)
    .toBeCloseTo((click.clientX - rect.left) / rect.width, 6);
}, 30000);

test('rejected sample changes retain the committed analysis grid', async () => {
  const { createGaussianDocument, defaultScalarWorkspace } = await import('../../model/scalar-document');
  const { createRecipeLink } = await import('../../model/recipe-link');
  const document = createGaussianDocument(),
    group = document.root.children[0];
  if (group.kind !== 'group' || group.children[0].kind !== 'field') {
    throw Error('Expected Gaussian fixture');
  }
  const field = group.children[0];
  const custom = {
    ...document,
    samples: 2,
    root: {
      ...document.root,
      children: [
        {
          ...group,
          motion: { mode: 'still' as const },
          children: [
            {
              ...field,
              producer: {
                kind: 'influence' as const,
                formula: 'custom',
                softness: 0.12,
                code: '(x,y)=>1/(x*x+y*y)',
              },
            },
          ],
        },
      ],
    },
  };
  const hash = new URL(
    createRecipeLink(location.href, custom, { ...defaultScalarWorkspace(), playing: false, grid: true }),
  ).hash;
  const { element, change } = await openPreview();
  const win = element('field').ownerDocument.defaultView!;
  win.location.hash = hash;
  await expect.poll(() => !!element('field').ownerDocument.getElementById('activate')).toBe(true);
  element('activate').click();
  await expect.poll(() => element<HTMLSelectElement>('samples').value).toBe('2');
  await expect.poll(() => element<HTMLButtonElement>('step').disabled).toBe(false);
  const overlay = element<HTMLCanvasElement>('grid-overlay'),
    context = overlay.getContext('2d')!;
  const before = [...context.getImageData(0, Math.floor(overlay.height / 3), overlay.width, 1).data];
  expect(before.some((value, index) => index % 4 === 3 && value > 0)).toBe(true);
  change('samples', '17');
  await expect.poll(() => element('error').textContent).toMatch(/finite|invalid|contribution/i);
  await expect.poll(() => element<HTMLSelectElement>('samples').value).toBe('2');
  expect([...context.getImageData(0, Math.floor(overlay.height / 3), overlay.width, 1).data]).toEqual(before);
}, 30000);

test('analysis grid recipes restore and later checkbox intent survives a delayed file import', async () => {
  const { createPaintedSaddleDocument, defaultScalarWorkspace, encodeScalarRecipe } =
    await import('../../model/scalar-document');
  const { createRecipeLink, decodeRecipeFragment } = await import('../../model/recipe-link');
  const document = { ...createPaintedSaddleDocument(), samples: 17 };
  const workspace = { ...defaultScalarWorkspace(), playing: false, grid: true };
  const hash = new URL(createRecipeLink(location.href, document, workspace)).hash;
  const { app, element } = await openPreview(hash);
  await expect.poll(() => element<HTMLInputElement>('grid').checked).toBe(true);
  Object.defineProperty(app.defaultView!.navigator, 'clipboard', { configurable: true, value: undefined });
  element('share').click();
  await expect.poll(() => element<HTMLInputElement>('share-link').value).toContain('#field=');
  expect(
    decodeRecipeFragment(new URL(element<HTMLInputElement>('share-link').value).hash)!.workspace.grid,
  ).toBe(true);
  const win = app.defaultView! as Window & typeof globalThis;
  let finish!: (value: string) => void;
  const pending = new Promise<string>((resolve) => {
      finish = resolve;
    }),
    read = vi.spyOn(win.File.prototype, 'text').mockReturnValue(pending);
  const transfer = new DataTransfer();
  transfer.items.add(new win.File(['delayed'], 'grid.json', { type: 'application/json' }));
  element<HTMLInputElement>('open').files = transfer.files;
  element('open').dispatchEvent(new Event('change', { bubbles: true }));
  await expect.poll(() => read.mock.calls.length).toBe(1);
  element('grid').click();
  element('grid').click();
  finish(encodeScalarRecipe(createPaintedSaddleDocument(), { ...workspace, grid: false }));
  await expect.poll(() => element<HTMLSelectElement>('samples').value).toBe('2');
  await expect.poll(() => element<HTMLButtonElement>('step').disabled).toBe(false);
  expect(element<HTMLInputElement>('grid').checked).toBe(true);
  const { grid: _omitted, ...legacy } = workspace;
  const legacyHash = new URL(createRecipeLink(location.href, document, legacy)).hash;
  win.location.hash = legacyHash;
  await expect.poll(() => element<HTMLInputElement>('grid').checked).toBe(false);
}, 30000);

test('point and line probes reconstruct the actual saddle, draw markers and make no idle queries', async () => {
  const { app, element, change, pause } = await openPreview();
  await pause();
  change('scene', 'saddle');
  await expect.poll(() => element<HTMLButtonElement>('step').disabled).toBe(false);
  const win = app.defaultView! as Window & typeof globalThis,
    sends = vi.spyOn(win.Worker.prototype, 'postMessage');
  const gathers = () =>
    sends.mock.calls
      .map((call) => (call[0] as { command?: { kind: string; points?: unknown[] } }).command)
      .filter((command) => command?.kind === 'gather');
  change('canvas-tool', 'point');
  await expect.poll(() => element('point-measurement').getAttribute('data-value')).toBe('0.5');
  change('probe-x', '.25', 'input');
  change('probe-y', '.75', 'input');
  await expect.poll(() => element('point-measurement').getAttribute('data-value')).toBe('0.375');
  change('canvas-tool', 'line');
  const canvas = element<HTMLCanvasElement>('field'),
    rect = canvas.getBoundingClientRect();
  for (const fraction of [0, 1]) {
    canvas.dispatchEvent(
      new MouseEvent('click', {
        bubbles: true,
        clientX: rect.left + rect.width * fraction,
        clientY: rect.top + rect.height * fraction,
      }),
    );
  }
  await expect.poll(() => Number(element('line-profile').getAttribute('data-max'))).toBe(1);
  expect(Number(element('line-profile').getAttribute('data-min'))).toBeCloseTo(
    1 - (2 * 31) / 63 + 2 * (31 / 63) ** 2,
    7,
  );
  expect(element('line-profile').getAttribute('data-count')).toBe('64');
  expect(app.querySelector('.probe-overlay line')?.getAttribute('x2')).toBe('1');
  expect(win.getComputedStyle(app.querySelector('.probe-overlay')!).pointerEvents).toBe('none');
  await expect.poll(() => element<HTMLButtonElement>('step').disabled).toBe(false);
  const count = gathers().length;
  change('palette', 'magma');
  await new Promise<void>((resolve) =>
    win.requestAnimationFrame(() => win.requestAnimationFrame(() => resolve())),
  );
  expect(gathers().length).toBe(count);
  expect(gathers().every((command) => command!.points!.length <= 256)).toBe(true);
}, 30000);

test('point recording follows committed simulation time, coalesces paused edits and stops when disabled', async () => {
  const { element, tick, change, pause } = await openPreview();
  await pause();
  change('custom-code', '(x,y,t)=>t', 'input');
  await expect.poll(() => element<HTMLSelectElement>('formula').value).toBe('custom');
  await expect.poll(() => element<HTMLButtonElement>('step').disabled).toBe(false);
  element('restart').click();
  await expect.poll(tick).toBe(0);
  await expect.poll(() => element<HTMLButtonElement>('step').disabled).toBe(false);
  change('canvas-tool', 'point');
  await expect.poll(() => element<HTMLInputElement>('record-point').disabled).toBe(false);
  element<HTMLInputElement>('record-point').click();
  await expect.poll(() => element('point-history').getAttribute('data-count')).toBe('1');
  for (let expected = 1; expected <= 2; expected++) {
    await expect.poll(() => element<HTMLButtonElement>('step').disabled).toBe(false);
    element('step').click();
    await expect.poll(tick).toBe(expected);
    await expect.poll(() => Number(element('point-measurement').getAttribute('data-tick'))).toBe(expected);
    expect(Number(element('point-measurement').getAttribute('data-value'))).toBeCloseTo(expected / 60, 6);
  }
  expect(element('point-history').getAttribute('data-count')).toBe('3');
  change('offset', '1', 'input');
  change('offset', '1');
  await expect
    .poll(() => Number(element('point-measurement').getAttribute('data-value')))
    .toBeCloseTo(1 + 2 / 60, 6);
  expect(element('point-history').getAttribute('data-count')).toBe('3');
  element<HTMLInputElement>('record-point').click();
  await expect.poll(() => element<HTMLButtonElement>('step').disabled).toBe(false);
  element('step').click();
  await expect.poll(tick).toBe(3);
  expect(element('point-history').getAttribute('data-count')).toBe('3');
  expect(element('point-measurement').textContent).toContain('earlier field');
  element('capture-probes').click();
  await expect
    .poll(() => Number(element('point-measurement').getAttribute('data-value')))
    .toBeCloseTo(1.05, 6);
  expect(element('point-history').getAttribute('data-count')).toBe('3');
}, 30000);

test('scalar readouts show tiny signed samples as 0.00 without rounding the sampled value', async () => {
  const { element, change, pause } = await openPreview();
  await pause();
  change('custom-code', '()=>-0.000001', 'input');
  await expect.poll(() => element<HTMLSelectElement>('formula').value).toBe('custom');
  await expect.poll(() => element<HTMLButtonElement>('step').disabled).toBe(false);
  change('canvas-tool', 'point');
  await expect
    .poll(() => Number(element('point-measurement').getAttribute('data-value')))
    .toBeCloseTo(-0.000001, 8);
  expect(Number(element('point-measurement').getAttribute('data-value'))).toBeLessThan(0);
  expect(element('point-measurement').textContent).toContain('Value 0.00');
  expect(element('diagnostics').textContent).toContain('field 0.00…0.00');
  element('inspect-first').click();
  await expect
    .poll(() => element('inspection').textContent)
    .toContain('values TL/TR/BR/BL 0.00, 0.00, 0.00, 0.00');
  change('canvas-tool', 'line');
  await expect.poll(() => !!element('field').ownerDocument.getElementById('line-profile')).toBe(true);
  expect(element('line-profile').parentElement!.textContent).toContain('0.00 … 0.00');
}, 30000);

test('shared probe geometry restores with fresh observations and no persisted recording history', async () => {
  const { createPaintedSaddleDocument, defaultScalarWorkspace } = await import('../../model/scalar-document');
  const { createRecipeLink, decodeRecipeFragment } = await import('../../model/recipe-link');
  const probes = {
    point: [0.25, 0.75] as const,
    line: [
      [0, 0],
      [1, 1],
    ] as const,
    recording: true,
  };
  const hash = new URL(
    createRecipeLink(location.href, createPaintedSaddleDocument(), {
      ...defaultScalarWorkspace(),
      playing: false,
      probes,
    }),
  ).hash;
  const initial = await openPreview(hash);
  await expect.poll(() => initial.element('point-history').getAttribute('data-count')).toBe('1');
  await expect.poll(() => initial.element<HTMLButtonElement>('step').disabled).toBe(false);
  initial.element('step').click();
  await expect.poll(() => initial.element('point-history').getAttribute('data-count')).toBe('2');
  Object.defineProperty(initial.app.defaultView!.navigator, 'clipboard', {
    configurable: true,
    value: undefined,
  });
  initial.element('share').click();
  await expect.poll(() => initial.element<HTMLInputElement>('share-link').value).toContain('#field=');
  const link = initial.element<HTMLInputElement>('share-link').value;
  expect(decodeRecipeFragment(new URL(link).hash)!.workspace.probes).toEqual(probes);
  frame!.remove();
  const restored = await openPreview(new URL(link).hash);
  await expect.poll(() => restored.element('point-history').getAttribute('data-count')).toBe('1');
  expect(restored.tick()).toBe(0);
  expect(restored.element('point-measurement').getAttribute('data-value')).toBe('0.375');
  const markerRadius = () =>
    Number(restored.app.querySelector('.probe-overlay circle[stroke="#f8bc70"]')!.getAttribute('r')) *
    restored.element('field').getBoundingClientRect().width;
  await expect.poll(markerRadius).toBeCloseTo(6, 6);
  frame!.style.width = '390px';
  await expect.poll(() => restored.app.documentElement.scrollWidth).toBeLessThanOrEqual(390);
  const painted = () =>
    new Promise<void>((resolve) =>
      restored.app.defaultView!.requestAnimationFrame(() =>
        restored.app.defaultView!.requestAnimationFrame(() => resolve()),
      ),
    );
  await painted();
  await expect.poll(() => restored.element<HTMLButtonElement>('step').disabled).toBe(false);
  expect(markerRadius()).toBeCloseTo(6, 6);
  frame!.style.width = '1100px';
  await expect.poll(() => restored.element('field').getBoundingClientRect().width).toBeGreaterThan(500);
  await painted();
  await expect.poll(() => restored.element<HTMLButtonElement>('step').disabled).toBe(false);
  expect(markerRadius()).toBeCloseTo(6, 6);
  expect(restored.element('point-history').getAttribute('data-count')).toBe('1');
  restored.element('clear-probes').click();
  await expect.poll(() => restored.app.getElementById('point-history')).toBeNull();
  expect(restored.element<HTMLInputElement>('record-point').checked).toBe(false);
}, 30000);

test('late probe responses cannot publish against newer scene or point geometry', async () => {
  const { app, element, change, pause } = await openPreview();
  await pause();
  const win = app.defaultView! as Window & typeof globalThis,
    original = win.Worker.prototype.postMessage;
  let held = false,
    release: (() => void) | undefined;
  vi.spyOn(win.Worker.prototype, 'postMessage').mockImplementation(function (
    this: Worker,
    ...args: Parameters<Worker['postMessage']>
  ) {
    if ((args[0] as { command?: { kind: string } })?.command?.kind === 'gather' && !held) {
      held = true;
      release = () => {
        Reflect.apply(original, this, args);
      };
      return;
    }
    Reflect.apply(original, this, args);
  });
  const seen: number[] = [];
  const observer = new MutationObserver(() => {
    const value = app.getElementById('point-measurement')?.getAttribute('data-value');
    if (value !== null && value !== undefined) {
      seen.push(Number(value));
    }
  });
  observer.observe(app.body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['data-value'],
  });
  try {
    change('canvas-tool', 'point');
    await expect.poll(() => typeof release).toBe('function');
    change('scene', 'saddle');
    release!();
    await expect.poll(() => element('point-measurement').getAttribute('data-value')).toBe('0.5');
    expect(seen.every((value) => value < 0.75)).toBe(true);
    seen.length = 0;
    held = false;
    release = undefined;
    change('probe-x', '.2', 'input');
    await expect.poll(() => typeof release).toBe('function');
    change('probe-y', '.25', 'input');
    await new Promise<void>((resolve) => win.requestAnimationFrame(() => resolve()));
    release!();
    await expect
      .poll(() => Number(element('point-measurement').getAttribute('data-value')))
      .toBeCloseTo(0.65, 7);
    expect(seen.every((value) => value > 0.64)).toBe(true);
  } finally {
    observer.disconnect();
  }
}, 30000);

test('pending recipe workspaces preserve newer scene and per-setting user intent', async () => {
  const { createGaussianDocument, defaultScalarWorkspace } = await import('../../model/scalar-document');
  const { createRecipeLink } = await import('../../model/recipe-link');
  const { app, element, change, pause } = await openPreview();
  await pause();
  const win = app.defaultView! as Window & typeof globalThis,
    original = win.Worker.prototype.postMessage;
  let held = false,
    release: (() => void) | undefined;
  vi.spyOn(win.Worker.prototype, 'postMessage').mockImplementation(function (
    this: Worker,
    ...args: Parameters<Worker['postMessage']>
  ) {
    if ((args[0] as { command?: { kind: string } })?.command?.kind === 'replace' && !held) {
      held = true;
      release = () => {
        Reflect.apply(original, this, args);
      };
      return;
    }
    Reflect.apply(original, this, args);
  });
  let document = createGaussianDocument();
  const saved = {
    ...defaultScalarWorkspace(),
    playing: true,
    palette: 'magma',
    shading: 'fill' as const,
    speed: 0.5,
    contour: false,
    probes: { point: [0.25, 0.75] as const, line: null, recording: true },
  };
  const hash = () => new URL(createRecipeLink(location.href, document, saved)).hash;
  win.location.hash = hash();
  await expect.poll(() => typeof release).toBe('function');
  change('scene', 'saddle');
  change('canvas-tool', 'point');
  await expect.poll(() => !!app.getElementById('probe-x')).toBe(true);
  change('probe-x', '.9', 'input');
  change('probe-y', '.2', 'input');
  change('palette', 'plasma');
  release!();
  await expect.poll(() => element<HTMLButtonElement>('step').disabled).toBe(false);
  expect(element<HTMLSelectElement>('scene').value).toBe('saddle');
  expect(element<HTMLInputElement>('probe-x').valueAsNumber).toBe(0.9);
  expect(element<HTMLInputElement>('probe-y').valueAsNumber).toBe(0.2);
  expect(Number(element('point-measurement').getAttribute('data-value'))).toBeCloseTo(0.26, 7);
  expect(element<HTMLSelectElement>('palette').value).toBe('plasma');
  held = false;
  release = undefined;
  document = { ...document, root: { ...document.root, name: 'Second import' } };
  win.location.hash = hash();
  await expect.poll(() => typeof release).toBe('function');
  change('probe-x', '.8', 'input');
  change('probe-x', '.9', 'input');
  change('palette', 'viridis');
  change('palette', 'plasma');
  change('canvas-tool', 'line');
  change('threshold', '.4', 'input');
  change('averaging', '3');
  change('ambiguity', 'low');
  element('contour').click();
  element('contour').click();
  element('record-point').click();
  element('record-point').click();
  element('play').click();
  element('play').click();
  const frozenBounds = element('threshold-bounds').textContent;
  release!();
  await expect.poll(() => element<HTMLButtonElement>('step').disabled).toBe(false);
  expect(element<HTMLSelectElement>('scene').value).toBe('gaussian');
  expect(element<HTMLInputElement>('probe-x').valueAsNumber).toBe(0.9);
  expect(element<HTMLInputElement>('probe-y').valueAsNumber).toBe(0.2);
  expect(element<HTMLSelectElement>('palette').value).toBe('plasma');
  expect(element<HTMLSelectElement>('shading').value).toBe('fill');
  expect(element<HTMLSelectElement>('speed').value).toBe('0.5');
  expect(element<HTMLInputElement>('auto').checked).toBe(false);
  expect(element<HTMLInputElement>('threshold').valueAsNumber).toBe(0.4);
  expect(element('threshold-bounds').textContent).toBe(frozenBounds);
  expect(element<HTMLSelectElement>('averaging').value).toBe('3');
  expect(element<HTMLSelectElement>('ambiguity').value).toBe('low');
  expect(element<HTMLInputElement>('contour').checked).toBe(true);
  expect(element<HTMLInputElement>('record-point').checked).toBe(false);
  expect(element('play').textContent).toBe('Play');
  expect(element<HTMLInputElement>('probe-line-1-1').valueAsNumber).toBe(0.5);
}, 30000);

test('file recipe reads preserve workspace edits made after choosing the file', async () => {
  const { createPaintedSaddleDocument, defaultScalarWorkspace, encodeScalarRecipe } =
    await import('../../model/scalar-document');
  const { app, element, change, pause } = await openPreview();
  await pause();
  const win = app.defaultView! as Window & typeof globalThis;
  let finish!: (text: string) => void;
  const pending = new Promise<string>((resolve) => {
    finish = resolve;
  });
  const read = vi.spyOn(win.File.prototype, 'text').mockReturnValue(pending);
  const transfer = new DataTransfer();
  transfer.items.add(new win.File(['delayed'], 'workspace.json', { type: 'application/json' }));
  element<HTMLInputElement>('open').files = transfer.files;
  element('open').dispatchEvent(new Event('change', { bubbles: true }));
  await expect.poll(() => read.mock.calls.length).toBe(1);
  change('canvas-tool', 'point');
  await expect.poll(() => !!app.getElementById('probe-x')).toBe(true);
  change('probe-x', '.9', 'input');
  change('probe-y', '.2', 'input');
  change('palette', 'plasma');
  const saved = {
    ...defaultScalarWorkspace(),
    playing: false,
    palette: 'magma',
    shading: 'none' as const,
    probes: { point: [0.25, 0.75] as const, line: null, recording: false },
  };
  finish(encodeScalarRecipe(createPaintedSaddleDocument(), saved));
  await expect.poll(() => element<HTMLSelectElement>('scene').value).toBe('saddle');
  await expect.poll(() => element<HTMLButtonElement>('step').disabled).toBe(false);
  expect(element<HTMLInputElement>('probe-x').valueAsNumber).toBe(0.9);
  expect(element<HTMLInputElement>('probe-y').valueAsNumber).toBe(0.2);
  expect(element<HTMLSelectElement>('palette').value).toBe('plasma');
  expect(element<HTMLSelectElement>('shading').value).toBe('none');
  expect(Number(element('point-measurement').getAttribute('data-value'))).toBeCloseTo(0.26, 7);
}, 30000);

test('delayed file imports preserve fixed-bound intent even when each edit is reverted', async () => {
  const { createPaintedSaddleDocument, defaultScalarWorkspace, encodeScalarRecipe } =
    await import('../../model/scalar-document');
  const { element, change, pause } = await openPreview();
  await pause();
  const win = element('field').ownerDocument.defaultView! as Window & typeof globalThis;
  let finish!: (text: string) => void;
  const pending = new Promise<string>((resolve) => {
    finish = resolve;
  });
  const read = vi.spyOn(win.File.prototype, 'text').mockReturnValue(pending);
  const transfer = new DataTransfer();
  transfer.items.add(new win.File(['delayed'], 'workspace.json', { type: 'application/json' }));
  element<HTMLInputElement>('open').files = transfer.files;
  element('open').dispatchEvent(new Event('change', { bubbles: true }));
  await expect.poll(() => read.mock.calls.length).toBe(1);
  change('color-min', '-2', 'input');
  change('color-min', '0', 'input');
  change('color-max', '2', 'input');
  change('color-max', '1', 'input');
  finish(
    encodeScalarRecipe(createPaintedSaddleDocument(), {
      ...defaultScalarWorkspace(),
      playing: false,
      fixedColorBounds: { min: -4, max: 4 },
    }),
  );
  await expect.poll(() => element<HTMLSelectElement>('scene').value).toBe('saddle');
  await expect.poll(() => element<HTMLButtonElement>('step').disabled).toBe(false);
  expect(element<HTMLInputElement>('color-min').value).toBe('0');
  expect(element<HTMLInputElement>('color-max').value).toBe('1');
}, 30000);

test('fixed palette bounds redraw actual pixels without changing field, time or probe history', async () => {
  const { element, change, tick, pause } = await openPreview();
  await pause();
  change('scene', 'saddle');
  await expect.poll(() => element<HTMLButtonElement>('step').disabled).toBe(false);
  change('canvas-tool', 'point');
  await expect.poll(() => element('point-measurement').getAttribute('data-value')).toBe('0.5');
  element<HTMLInputElement>('record-point').click();
  await expect.poll(() => element('point-history').getAttribute('data-count')).toBe('1');
  element<HTMLInputElement>('record-point').click();
  element<HTMLInputElement>('contour').click();
  const win = element('field').ownerDocument.defaultView! as Window & typeof globalThis;
  const sends = vi.spyOn(win.Worker.prototype, 'postMessage');
  const pixel = () => {
    const field = element<HTMLCanvasElement>('field'),
      copy = document.createElement('canvas');
    copy.width = copy.height = 1;
    const context = copy.getContext('2d')!;
    context.drawImage(field, Math.floor(field.width / 2), Math.floor(field.height / 2), 1, 1, 0, 0, 1, 1);
    return [...context.getImageData(0, 0, 1, 1).data.slice(0, 3)];
  };
  await expect.poll(() => element<HTMLButtonElement>('step').disabled).toBe(false);
  const before = pixel(),
    beforeTick = tick(),
    beforeTime = element('time').textContent;
  const beforeHistory = element('point-history').getAttribute('data-count');
  sends.mockClear();
  change('color-min', '-1', 'input');
  change('color-max', '1', 'input');
  await expect.poll(() => pixel().join(',')).not.toBe(before.join(','));
  const validPixel = pixel();
  expect(tick()).toBe(beforeTick);
  expect(element('time').textContent).toBe(beforeTime);
  expect(element('point-history').getAttribute('data-count')).toBe(beforeHistory);
  const commands = sends.mock.calls
    .map((call) => (call[0] as { command?: { kind: string } }).command?.kind)
    .filter(Boolean);
  expect(commands.length).toBeGreaterThan(0);
  expect(commands.every((kind) => kind === 'view')).toBe(true);
  change('color-min', '2', 'input');
  await expect.poll(() => element('color-bounds-error').textContent).toContain('min < max');
  expect(element<HTMLInputElement>('color-min').value).toBe('2');
  expect(pixel()).toEqual(validPixel);
  element('palette-defaults').click();
  await expect.poll(() => element<HTMLInputElement>('color-min').value).toBe('0');
  expect(element<HTMLInputElement>('color-max').value).toBe('1');
}, 30000);

test('pending recipe workspaces retain an incomplete color bound draft and its local error', async () => {
  const { createPaintedSaddleDocument, defaultScalarWorkspace, encodeScalarRecipe } =
    await import('../../model/scalar-document');
  const { element, change, pause } = await openPreview();
  await pause();
  const win = element('field').ownerDocument.defaultView! as Window & typeof globalThis;
  let finish!: (text: string) => void;
  const pending = new Promise<string>((resolve) => {
    finish = resolve;
  });
  const read = vi.spyOn(win.File.prototype, 'text').mockReturnValue(pending);
  const transfer = new DataTransfer();
  transfer.items.add(new win.File(['delayed'], 'workspace.json', { type: 'application/json' }));
  element<HTMLInputElement>('open').files = transfer.files;
  element('open').dispatchEvent(new Event('change', { bubbles: true }));
  await expect.poll(() => read.mock.calls.length).toBe(1);
  change('color-min', '', 'input');
  await expect.poll(() => element('color-bounds-error').textContent).toContain('min < max');
  finish(
    encodeScalarRecipe(createPaintedSaddleDocument(), {
      ...defaultScalarWorkspace(),
      playing: false,
      fixedColorBounds: { min: -4, max: 4 },
    }),
  );
  await expect.poll(() => element<HTMLSelectElement>('scene').value).toBe('saddle');
  await expect.poll(() => element<HTMLButtonElement>('step').disabled).toBe(false);
  expect(element<HTMLInputElement>('color-min').value).toBe('');
  expect(element<HTMLInputElement>('color-max').value).toBe('1');
  expect(element('color-bounds-error').textContent).toContain('min < max');
  change('color-min', '-1', 'input');
  await expect.poll(() => !!element('field').ownerDocument.getElementById('color-bounds-error')).toBe(false);
}, 30000);

test('share links restore the authored recipe and exact paused workspace on initial navigation', async () => {
  const { createRecipeLink, decodeRecipeFragment } = await import('../../model/recipe-link');
  const { createGaussianDocument, defaultScalarWorkspace } = await import('../../model/scalar-document');
  const document = createGaussianDocument(),
    originalGroup = document.root.children[0];
  if (originalGroup.kind !== 'group' || originalGroup.children[0].kind !== 'field') {
    throw Error('Bad fixture');
  }
  Object.assign(originalGroup.children[0], { gain: 1.1234567890123457 });
  const initialHash = new URL(
    createRecipeLink(location.href, document, { ...defaultScalarWorkspace(), playing: false }),
  ).hash;
  const initial = await openPreview(initialHash);
  await initial.pause();
  initial.change('threshold', '.4000000001', 'input');
  initial.change('palette', 'magma');
  await expect.poll(() => initial.element<HTMLButtonElement>('step').disabled).toBe(false);
  const win = initial.app.defaultView!,
    address = win.location.href;
  Object.defineProperty(win.navigator, 'clipboard', {
    configurable: true,
    value: { writeText: () => Promise.reject(new Error('denied')) },
  });
  initial.element('share').click();
  await expect.poll(() => initial.element<HTMLInputElement>('share-link').value).toContain('#field=');
  const link = initial.element<HTMLInputElement>('share-link').value;
  expect(win.location.href).toBe(address);
  expect(initial.element('share-status').textContent).toContain('Select and copy');
  const decoded = decodeRecipeFragment(new URL(link).hash)!;
  expect(decoded.workspace.palette).toBe('magma');
  expect(decoded.workspace.playing).toBe(false);
  expect(decoded.workspace.threshold.level).toBe(0.4000000001);
  const group = decoded.document.root.children[0];
  if (group.kind !== 'group' || group.children[0].kind !== 'field') {
    throw Error('Bad fixture');
  }
  expect(group.children[0].gain).toBe(1.1234567890123457);
  frame!.remove();
  const restored = await openPreview(new URL(link).hash);
  expect(restored.element<HTMLSelectElement>('palette').value).toBe('magma');
  expect(restored.element<HTMLInputElement>('threshold').valueAsNumber).toBe(0.4000000001);
  expect(restored.element('play').textContent).toBe('Play');
  expect(restored.tick()).toBe(0);
  let copied = '';
  Object.defineProperty(restored.app.defaultView!.navigator, 'clipboard', {
    configurable: true,
    value: {
      writeText: async (text: string) => {
        copied = text;
      },
    },
  });
  restored.element('share').click();
  await expect.poll(() => restored.element('share-status').textContent).toBe('Link copied.');
  expect(copied).toBe(link);
}, 30000);

test('shared JavaScript stays staged on initial navigation and hash changes until activation', async () => {
  const { createGaussianDocument, defaultScalarWorkspace } = await import('../../model/scalar-document');
  const { createRecipeLink } = await import('../../model/recipe-link');
  const document = createGaussianDocument(),
    group = document.root.children[0];
  if (group.kind !== 'group' || group.children[0].kind !== 'field') {
    throw Error('Bad fixture');
  }
  const field = group.children[0];
  const workspace = { ...defaultScalarWorkspace(), playing: false, palette: 'magma' };
  Object.assign(field, {
    producer: {
      kind: 'influence',
      formula: 'custom',
      code: '(()=>{throw Error("unapproved code ran")})()',
      softness: 0.12,
    },
  });
  const fragment = () => new URL(createRecipeLink(location.href, document, workspace)).hash;
  const { app, element, pause } = await openPreview(fragment());
  await pause();
  expect(element('import-review').textContent).toContain('unapproved code ran');
  expect(element<HTMLSelectElement>('formula').value).toBe('blob');
  expect(app.getElementById('error')).toBeNull();
  element('cancel-import').click();
  await expect.poll(() => app.getElementById('import-review')).toBeNull();
  Object.assign(field, {
    producer: { kind: 'influence', formula: 'custom', code: '()=>0.625', softness: 0.12 },
  });
  app.defaultView!.location.hash = fragment();
  await expect.poll(() => element('import-review').textContent).toContain('()=>0.625');
  expect(element<HTMLSelectElement>('formula').value).toBe('blob');
  expect(element<HTMLSelectElement>('palette').value).toBe('viridis');
  element('activate').click();
  await expect.poll(() => element('diagnostics').textContent).toContain('field 0.63…0.63');
  expect(element<HTMLSelectElement>('palette').value).toBe('magma');
  expect(element('play').textContent).toBe('Play');
}, 30000);

test('malformed shared recipes preserve the committed field and valid links recover without reload', async () => {
  const { createPaintedSaddleDocument, defaultScalarWorkspace } = await import('../../model/scalar-document');
  const { createRecipeLink } = await import('../../model/recipe-link');
  const { app, element, tick, pause } = await openPreview();
  await pause();
  const before = element('diagnostics').textContent,
    paused = tick();
  app.defaultView!.location.hash = '#field=invalid!';
  await expect.poll(() => element('error').textContent).toContain('Invalid recipe link');
  expect(element('diagnostics').textContent).toBe(before);
  expect(tick()).toBe(paused);
  app.defaultView!.location.hash = new URL(
    createRecipeLink(location.href, createPaintedSaddleDocument(), {
      ...defaultScalarWorkspace(),
      playing: false,
    }),
  ).hash;
  await expect.poll(() => element<HTMLSelectElement>('scene').value).toBe('saddle');
  await expect.poll(() => element<HTMLButtonElement>('step').disabled).toBe(false);
  expect(app.getElementById('error')).toBeNull();
  expect(tick()).toBe(0);
}, 30000);

test('a newer shared scene wins over an older file whose read finishes later', async () => {
  const { createGaussianDocument, createPaintedSaddleDocument, defaultScalarWorkspace, encodeScalarRecipe } =
    await import('../../model/scalar-document');
  const { createRecipeLink } = await import('../../model/recipe-link');
  const { app, element, pause } = await openPreview();
  await pause();
  const win = app.defaultView! as Window & typeof globalThis;
  let finishRead!: (text: string) => void;
  const pending = new Promise<string>((resolve) => {
    finishRead = resolve;
  });
  const read = vi.spyOn(win.File.prototype, 'text').mockReturnValue(pending);
  const transfer = new DataTransfer();
  transfer.items.add(new win.File(['delayed'], 'older.json', { type: 'application/json' }));
  element<HTMLInputElement>('open').files = transfer.files;
  element('open').dispatchEvent(new Event('change', { bubbles: true }));
  await expect.poll(() => read.mock.calls.length).toBe(1);
  expect(element<HTMLInputElement>('open').files?.length).toBe(0);
  win.location.hash = new URL(
    createRecipeLink(location.href, createPaintedSaddleDocument(), {
      ...defaultScalarWorkspace(),
      playing: false,
    }),
  ).hash;
  await expect.poll(() => element<HTMLSelectElement>('scene').value).toBe('saddle');
  finishRead(encodeScalarRecipe(createGaussianDocument(), { ...defaultScalarWorkspace(), playing: false }));
  await pending;
  await new Promise<void>((resolve) =>
    win.requestAnimationFrame(() => win.requestAnimationFrame(() => resolve())),
  );
  expect(element<HTMLSelectElement>('scene').value).toBe('saddle');
}, 30000);

test('actual GPU preview moves, pauses, steps exactly once and redraws without ticking', async () => {
  const { element, tick, change, pause } = await openPreview();
  await expect.poll(tick).toBeGreaterThan(0);
  await pause();
  const paused = tick();
  change('palette', 'magma');
  change('shading', 'none');
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(tick()).toBe(paused);
  await expect.poll(() => element<HTMLButtonElement>('step').disabled).toBe(false);
  element('step').click();
  await expect.poll(tick).toBe(paused + 1);
  await expect.poll(() => element<HTMLButtonElement>('step').disabled).toBe(false);
  element('restart').click();
  await expect.poll(tick).toBe(0);
  expect(element('diagnostics').textContent).toContain('field');
}, 30000);

test('accepted live gain gesture has one property undo and redo while preserving time', async () => {
  const { element, tick, change, pause } = await openPreview();
  await pause();
  const before = tick();
  const gain = element<HTMLInputElement>('gain');
  gain.focus();
  for (const id of ['gain', 'group-gain']) {
    const input = element<HTMLInputElement>(id);
    expect(input.type).toBe('range');
    expect(input.min).toBe('-3');
    expect(input.max).toBe('3');
    expect(input.step).toBe('any');
    expect(element(`${id}-value`).textContent).toBe('1.00');
  }
  change('gain', '0.7', 'input');
  change('gain', '0.4', 'input');
  change('gain', '0.25', 'input');
  gain.blur();
  await expect.poll(() => element<HTMLButtonElement>('undo').disabled).toBe(false);
  expect(tick()).toBe(before);
  element('undo').click();
  await expect.poll(() => element<HTMLInputElement>('gain').value).toBe('1');
  await expect.poll(() => element<HTMLButtonElement>('redo').disabled).toBe(false);
  expect(element<HTMLButtonElement>('undo').disabled).toBe(true);
  element('redo').click();
  await expect.poll(() => element<HTMLInputElement>('gain').value).toBe('0.25');
  await expect.poll(() => element('gain-value').textContent).toBe('0.25');
  expect(tick()).toBe(before);
}, 30000);

test('painted saddle inspection gathers the four actual corners and honors equality and ambiguity', async () => {
  const { element, change, pause } = await openPreview();
  await pause();
  change('scene', 'saddle');
  await expect.poll(() => element<HTMLInputElement>('samples').value).toBe('2');
  await expect.poll(() => element<HTMLButtonElement>('step').disabled).toBe(false);
  change('threshold', '0.5', 'input');
  element('inspect-first').click();
  await expect.poll(() => element('inspection').textContent).toContain('case 5');
  expect(element('inspection').textContent).toContain('1.00, 0.00, 1.00, 0.00');
  expect(element('inspection').textContent).toContain('2 segments');
  change('ambiguity', 'low');
  await expect.poll(() => element('inspection').textContent).toContain('Low corners connected');
  change('threshold', '1', 'input');
  await expect.poll(() => element('inspection').textContent).toContain('case 5');
}, 30000);

test('invalid custom code preserves field and time, and corrected code recovers through the worker', async () => {
  const { element, tick, change, pause } = await openPreview();
  await pause();
  element('inspect-first').click();
  await expect.poll(() => element('inspection').textContent).toContain('values');
  const before = tick();
  const gathered = element('inspection').textContent;
  expect(element('field').ownerDocument.getElementById('softness')).toBeNull();
  change('custom-code', 'not valid JavaScript!', 'input');
  await expect.poll(() => element('error').textContent, { timeout: 10000 }).toBeTruthy();
  expect(tick()).toBe(before);
  expect(element('inspection').textContent).toBe(gathered);
  expect(element<HTMLTextAreaElement>('custom-code').value).toBe('not valid JavaScript!');
  change('custom-code', '(x,y,t)=>0.75', 'input');
  await expect.poll(() => element<HTMLSelectElement>('formula').value, { timeout: 10000 }).toBe('custom');
  await expect.poll(() => element('diagnostics').textContent).toContain('field 0.75…0.75');
  expect(element<HTMLInputElement>('softness').type).toBe('number');
  element('inspect-first').click();
  await expect.poll(() => element('inspection').textContent).toContain('0.75, 0.75, 0.75, 0.75');
  expect(tick()).toBe(before);
}, 30000);

test('Auto uses commit observations, freezes manual bounds and the layout fits a narrow viewport', async () => {
  const { app, element, change, tick, pause } = await openPreview();
  await pause();
  const initialBounds = element('threshold-bounds').textContent;
  change('averaging', '0');
  change('offset', '5', 'input');
  change('offset', '5');
  await expect.poll(() => element('threshold-bounds').textContent).not.toBe(initialBounds);
  const activeBounds = element('threshold-bounds').textContent;
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(element('threshold-bounds').textContent).toBe(activeBounds);
  change('threshold', '5.2', 'input');
  change('offset', '10', 'input');
  change('offset', '10');
  await expect.poll(() => element('diagnostics').textContent).toContain('field 10.00');
  expect(element('threshold-bounds').textContent).toBe(activeBounds);
  expect(element<HTMLInputElement>('auto').checked).toBe(false);
  const pausedTick = tick();
  const sends = vi.spyOn((app.defaultView! as Window & typeof globalThis).Worker.prototype, 'postMessage');
  element('auto').click();
  await expect.poll(() => element('threshold-bounds').textContent).not.toBe(activeBounds);
  await expect.poll(() => element<HTMLButtonElement>('step').disabled).toBe(false);
  expect(tick()).toBe(pausedTick);
  const policyCommands = sends.mock.calls
    .map((call) => (call[0] as { command?: { kind: string } }).command?.kind)
    .filter(Boolean);
  expect(policyCommands.length).toBeGreaterThan(0);
  expect(policyCommands.every((kind) => kind === 'view')).toBe(true);
  const fittedBounds = element('threshold-bounds').textContent;
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(element('threshold-bounds').textContent).toBe(fittedBounds);
  frame!.style.width = '360px';
  await expect.poll(() => app.documentElement.scrollWidth).toBeLessThanOrEqual(360);
  expect(element<HTMLInputElement>('open').accept).toContain('application/json');
}, 30000);

test('painted edits and sample density changes commit actual GPU values', async () => {
  const { element, change, pause } = await openPreview();
  await pause();
  change('scene', 'saddle');
  await expect.poll(() => element<HTMLInputElement>('painted-0').value).toBe('1');
  change('painted-0', '0.3', 'input');
  change('painted-0', '0.3');
  await expect.poll(() => element<HTMLButtonElement>('step').disabled).toBe(false);
  element('inspect-first').click();
  await expect.poll(() => element('inspection').textContent).toContain('0.30, 0.00, 1.00, 0.00');
  change('samples', '17');
  await expect.poll(() => element<HTMLButtonElement>('step').disabled).toBe(false);
  expect(element<HTMLSelectElement>('samples').value).toBe('17');
  element('inspect-first').click();
  await expect.poll(() => element('inspection').textContent).toContain('Cell (0, 0)');
  expect(element<HTMLSelectElement>('samples').options.length).toBe(9);
}, 30000);

test('imported custom recipes remain staged until explicit activation and Cancel keeps the current field', async () => {
  const { createGaussianDocument, encodeScalarRecipe, decodeScalarRecipe } =
    await import('../../model/scalar-document');
  const { element, pause } = await openPreview();
  await pause();
  const base = createGaussianDocument();
  const custom = structuredClone(base);
  const group = custom.root.children[0];
  if (group.kind !== 'group' || group.children[0].kind !== 'field') {
    throw Error('Bad fixture');
  }
  Object.assign(group.children[0], {
    producer: { kind: 'influence', formula: 'custom', code: '()=>0.625', softness: 0.12 },
  });
  const savedWorkspace = {
    ...decodeScalarRecipe(encodeScalarRecipe(base)).workspace,
    palette: 'magma',
    playing: false,
  };
  const file = new File([encodeScalarRecipe(custom, savedWorkspace)], 'custom.json', {
    type: 'application/json',
  });
  const importFile = () => {
    const transfer = new DataTransfer();
    transfer.items.add(file);
    element<HTMLInputElement>('open').files = transfer.files;
    element('open').dispatchEvent(new Event('change', { bubbles: true }));
  };
  const before = element('diagnostics').textContent;
  importFile();
  await expect.poll(() => element('import-review').textContent).toContain('()=>0.625');
  expect(element('diagnostics').textContent).toBe(before);
  expect(element<HTMLSelectElement>('formula').value).toBe('blob');
  expect(element<HTMLSelectElement>('palette').value).toBe('viridis');
  element('cancel-import').click();
  expect(element('diagnostics').textContent).toBe(before);
  expect(element<HTMLSelectElement>('palette').value).toBe('viridis');
  importFile();
  await expect.poll(() => element('activate').textContent).toContain('Activate');
  element('activate').click();
  await expect.poll(() => element('diagnostics').textContent).toContain('field 0.63…0.63');
  expect(element<HTMLSelectElement>('palette').value).toBe('magma');
  expect(element('play').textContent).toBe('Play');
  element('inspect-first').click();
  await expect.poll(() => element('inspection').textContent).toContain('0.63, 0.63, 0.63, 0.63');
}, 30000);

test('custom timeout pauses execution, preserves the committed field and accepts recovery', async () => {
  const { element, tick, change, pause } = await openPreview();
  await pause();
  change('custom-code', '()=>0.4', 'input');
  await expect.poll(() => element('diagnostics').textContent).toContain('field 0.40…0.40');
  const before = tick();
  change('custom-code', '()=>{while(true){}}', 'input');
  await expect.poll(() => element('error').textContent, { timeout: 10000 }).toContain('timed out');
  expect(element('play').textContent).toBe('Play');
  expect(tick()).toBe(before);
  expect(element('diagnostics').textContent).toContain('field 0.40…0.40');
  change('custom-code', '()=>0.6', 'input');
  await expect
    .poll(() => element('diagnostics').textContent, { timeout: 10000 })
    .toContain('field 0.60…0.60');
  expect(tick()).toBe(before);
}, 30000);

test('Save emits a versioned JSON recipe with real download metadata', async () => {
  const { app, element, pause } = await openPreview();
  await pause();
  const win = app.defaultView! as Window & typeof globalThis;
  let saved: Blob | undefined,
    filename = '';
  vi.spyOn(win.URL, 'createObjectURL').mockImplementation((blob) => {
    saved = blob as Blob;
    return 'blob:preview-test';
  });
  vi.spyOn(win.HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    filename = this.download;
  });
  element('save').click();
  expect(filename).toBe('gpu-field-recipe-v1.json');
  expect(saved?.type).toBe('application/json');
  const document = JSON.parse(await saved!.text());
  expect(document.format).toBe('field-explorer');
  expect(document.version).toBe(1);
  expect(document.scene.selectedField.object).toBe('root');
  expect(document.scene.samples).toBe(64);
  expect(document.scene.format).toBeUndefined();
  expect(document.scene.version).toBeUndefined();
  expect(document.workspace.palette).toBe('viridis');
  expect(document.workspace.playing).toBe(false);
}, 30000);

test('catch-up cap reports accumulated dropped simulation seconds without replay', async () => {
  const { app, element, tick, change, pause } = await openPreview();
  await pause();
  await new Promise((resolve) => setTimeout(resolve, 50));
  const win = app.defaultView! as Window & typeof globalThis;
  let next: FrameRequestCallback | undefined;
  vi.spyOn(win, 'requestAnimationFrame').mockImplementation((callback) => {
    next = callback;
    return 987654;
  });
  change('speed', '2');
  const before = tick();
  const initialDropped = Number(element('dropped-time').textContent!.split(' ')[0]);
  element('play').click();
  expect(next).toBeTypeOf('function');
  next!(1000);
  next!(2000);
  element('play').click();
  await expect
    .poll(() => element('dropped-time').textContent)
    .toBe(`${(initialDropped + 1.9).toFixed(2)} s simulation catch-up dropped`);
  await expect.poll(tick).toBe(before + 6);
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(tick()).toBe(before + 6);
}, 30000);

test('GPU inspection uses the Float32 threshold representation near equality', async () => {
  const { element, change, pause } = await openPreview();
  await pause();
  change('averaging', '0');
  change('custom-code', '()=>0.5', 'input');
  await expect.poll(() => element('diagnostics').textContent).toContain('field 0.50…0.50');
  change('shading', 'fill');
  element('contour').click();
  change('threshold', '0.5000000001', 'input');
  await expect.poll(() => element<HTMLButtonElement>('step').disabled).toBe(false);
  expect(Number(element<HTMLInputElement>('threshold').value)).toBeGreaterThan(0.5);
  const copy = document.createElement('canvas');
  copy.width = copy.height = 1;
  const context = copy.getContext('2d')!;
  await expect
    .poll(() => {
      const field = element<HTMLCanvasElement>('field');
      context.drawImage(field, field.width / 2, field.height / 2, 1, 1, 0, 0, 1, 1);
      return context.getImageData(0, 0, 1, 1).data[2];
    })
    .toBeGreaterThan(80);
  element('inspect-first').click();
  await expect.poll(() => element('inspection').textContent).toContain('case 15');
  expect(element('inspection').textContent).toContain('0 segments');
  expect(Number(element<HTMLInputElement>('threshold').value)).toBeGreaterThan(0.5);
  change('threshold', '0.5000001', 'input');
  await expect.poll(() => element('inspection').textContent).toContain('case 0');
}, 30000);

test('Retina view keeps contour width in CSS pixels and borderless inspection coordinates', async () => {
  const { app, element, pause } = await openPreview();
  await pause();
  const win = app.defaultView! as Window & typeof globalThis;
  const sends = vi.spyOn(win.Worker.prototype, 'postMessage');
  Object.defineProperty(win, 'devicePixelRatio', { value: 2, configurable: true });
  frame!.style.width = '840px';
  const latestView = () =>
    sends.mock.calls
      .map(
        (call) => call[0] as { command?: { kind: string; view?: { width: number; contourWidth: number } } },
      )
      .filter((request) => request.command?.kind === 'view')
      .at(-1)?.command?.view;
  await expect
    .poll(() => latestView()?.width)
    .toBe(Math.round(element('field').getBoundingClientRect().width * 2));
  const field = element<HTMLCanvasElement>('field');
  const cssWidth = field.getBoundingClientRect().width;
  expect(latestView()!.contourWidth / (latestView()!.width / cssWidth)).toBeCloseTo(1.5, 8);
  expect(win.getComputedStyle(field).borderLeftWidth).toBe('0px');
  expect(win.getComputedStyle(field).borderTopWidth).toBe('0px');
  expect(win.getComputedStyle(field).boxShadow).not.toBe('none');
}, 30000);

test('Save/Open restores Magma and exact manual workspace while resetting motion time', async () => {
  const { app, element, change, tick, pause } = await openPreview();
  await pause();
  const win = app.defaultView! as Window & typeof globalThis;
  let saved: Blob | undefined;
  vi.spyOn(win.URL, 'createObjectURL').mockImplementation((blob) => {
    saved = blob as Blob;
    return 'blob:workspace-test';
  });
  vi.spyOn(win.HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  change('palette', 'magma');
  change('shading', 'fill');
  change('ambiguity', 'low');
  change('averaging', '3');
  change('speed', '0.5');
  element('contour').click();
  change('threshold', '0.5000000001', 'input');
  await expect.poll(() => element<HTMLButtonElement>('step').disabled).toBe(false);
  element('step').click();
  await expect.poll(tick).toBeGreaterThan(0);
  await expect.poll(() => element<HTMLButtonElement>('step').disabled).toBe(false);
  element('save').click();
  const snapshot = JSON.parse(await saved!.text());
  expect(snapshot.workspace.threshold.level).toBe(0.5000000001);
  expect(snapshot.workspace.threshold.automatic).toBe(false);
  const manualMin = element<HTMLInputElement>('threshold').min,
    manualMax = element<HTMLInputElement>('threshold').max;
  expect(snapshot.workspace.threshold.min).toBe(Number(manualMin));
  expect(snapshot.workspace.threshold.max).toBe(Number(manualMax));
  expect(snapshot.workspace.speed).toBe(0.5);
  expect(snapshot.workspace.threshold.averagingSeconds).toBe(3);
  snapshot.workspace.speed = 0.73;
  snapshot.workspace.threshold.averagingSeconds = 0.37;
  const text = JSON.stringify(snapshot);
  change('palette', 'gray');
  change('shading', 'none');
  change('ambiguity', 'high');
  change('averaging', '0');
  change('speed', '2');
  element('contour').click();
  change('threshold', '0.2', 'input');
  element('play').click();
  const transfer = new DataTransfer();
  transfer.items.add(new File([text], 'workspace.json', { type: 'application/json' }));
  element<HTMLInputElement>('open').files = transfer.files;
  element('open').dispatchEvent(new Event('change', { bubbles: true }));
  await expect.poll(() => element<HTMLSelectElement>('palette').value).toBe('magma');
  await expect.poll(tick).toBe(0);
  expect(element('play').textContent).toBe('Play');
  expect(element<HTMLSelectElement>('speed').value).toBe('0.73');
  expect(element<HTMLSelectElement>('speed').selectedOptions[0].textContent).toBe('0.73×');
  expect(element<HTMLSelectElement>('shading').value).toBe('fill');
  expect(element<HTMLSelectElement>('ambiguity').value).toBe('low');
  expect(element<HTMLSelectElement>('averaging').value).toBe('0.37');
  expect(element<HTMLSelectElement>('averaging').selectedOptions[0].textContent).toBe('0.37 seconds');
  expect(element<HTMLInputElement>('contour').checked).toBe(false);
  expect(element<HTMLInputElement>('auto').checked).toBe(false);
  expect(Number(element<HTMLInputElement>('threshold').value)).toBe(0.5000000001);
  expect(element<HTMLInputElement>('threshold').min).toBe(manualMin);
  expect(element<HTMLInputElement>('threshold').max).toBe(manualMax);
  element('save').click();
  expect(JSON.parse(await saved!.text()).workspace).toEqual(snapshot.workspace);
}, 30000);

test('healthy scene load and restart retire obsolete custom errors while new replacement failures remain visible', async () => {
  const { app, element, change, pause } = await openPreview();
  await pause();
  change('custom-code', 'not valid JavaScript!', 'input');
  await expect.poll(() => app.querySelector('[role="alert"]')?.textContent).toBeTruthy();
  change('scene', 'saddle');
  await expect.poll(() => element<HTMLInputElement>('painted-0').value).toBe('1');
  await expect.poll(() => element<HTMLButtonElement>('step').disabled).toBe(false);
  expect(element('diagnostics').textContent).toContain('GPU ready');
  expect(app.querySelector('[role="alert"]')).toBeNull();
  element('restart').click();
  await expect.poll(() => element<HTMLButtonElement>('step').disabled).toBe(false);
  expect(app.querySelector('[role="alert"]')).toBeNull();
  const { createGaussianDocument, encodeScalarRecipe, defaultScalarWorkspace } =
    await import('../../model/scalar-document');
  const invalid = structuredClone(createGaussianDocument());
  const group = invalid.root.children[0];
  if (group.kind !== 'group' || group.children[0].kind !== 'field') {
    throw Error('Bad fixture');
  }
  Object.assign(group.children[0], {
    producer: {
      kind: 'influence',
      formula: 'custom',
      code: '()=>{throw new Error("new replacement failure")}',
      softness: 0.12,
    },
  });
  const transfer = new DataTransfer();
  transfer.items.add(
    new File(
      [encodeScalarRecipe(invalid, { ...defaultScalarWorkspace(), playing: false })],
      'invalid-custom.json',
      { type: 'application/json' },
    ),
  );
  element<HTMLInputElement>('open').files = transfer.files;
  element('open').dispatchEvent(new Event('change', { bubbles: true }));
  await expect.poll(() => element('activate').textContent).toContain('Activate');
  element('activate').click();
  await expect
    .poll(() => app.querySelector('[role="alert"]')?.textContent)
    .toContain('new replacement failure');
  expect(element<HTMLInputElement>('painted-0').value).toBe('1');
}, 30000);

test('center inspection follows the actual shader branch under Float32 cancellation', async () => {
  const { app, element, change, pause } = await openPreview();
  await pause();
  change('scene', 'saddle');
  await expect.poll(() => element<HTMLInputElement>('painted-1').value).toBe('0');
  change('painted-1', '-0.00000001', 'input');
  change('painted-1', '-0.00000001');
  change('shading', 'none');
  change('threshold', '0.5', 'input');
  const win = app.defaultView! as Window & typeof globalThis;
  let dimensions: readonly [number, number] | undefined;
  const pixels = async (expectedHigh: boolean) => {
    const copy = document.createElement('canvas'),
      context = copy.getContext('2d')!;
    let captured: Uint8ClampedArray | undefined;
    await expect
      .poll(() => {
        if (element<HTMLButtonElement>('step').disabled) {
          return false;
        }
        const field = element<HTMLCanvasElement>('field'),
          rect = field.getBoundingClientRect();
        const width = field.width,
          height = field.height,
          scale = Math.min(win.devicePixelRatio, 2);
        if (
          width !== Math.max(1, Math.round(rect.width * scale)) ||
          height !== Math.max(1, Math.round(rect.height * scale)) ||
          (dimensions && (width !== dimensions[0] || height !== dimensions[1]))
        ) {
          return false;
        }
        copy.width = width;
        copy.height = height;
        context.drawImage(field, 0, 0);
        const data = context.getImageData(0, 0, width, height).data;
        // These independent case-5 segment midpoints distinguish the displayed
        // pairing; a DOM/worker acknowledgement alone cannot establish presentation.
        const probe = (u: number, v: number) => {
          let white = 0,
            dark = 0;
          const x = Math.floor(u * width),
            y = Math.floor(v * height);
          for (let dy = -2; dy <= 2; dy++) {
            for (let dx = -2; dx <= 2; dx++) {
              const offset = ((y + dy) * width + x + dx) * 4;
              if (data[offset + 3] !== 255) {
                continue;
              }
              if (data[offset] > 200 && data[offset + 1] > 200 && data[offset + 2] > 200) {
                white++;
              }
              if (data[offset] < 32 && data[offset + 1] < 32 && data[offset + 2] < 32) {
                dark++;
              }
            }
          }
          return { white, dark };
        };
        const high = [probe(0.75, 0.25), probe(0.25, 0.75)];
        const low = [probe(0.25, 0.25), probe(0.75, 0.75)];
        const connected = expectedHigh ? high : low,
          opposite = expectedHigh ? low : high;
        if (
          !connected.every((probe) => probe.white > 0) ||
          !opposite.every((probe) => probe.white === 0 && probe.dark === 25)
        ) {
          return false;
        }
        dimensions ??= [width, height];
        captured = data;
        return true;
      })
      .toBe(true);
    return captured!;
  };
  const centered = await pixels(true);
  const sends = vi.spyOn(win.Worker.prototype, 'postMessage');
  element('inspect-first').click();
  await expect.poll(() => element('inspection').textContent).toContain('case 5');
  const centerDescription = element('inspection').textContent;
  expect(centerDescription).toContain('GPU center 0.50');
  change('ambiguity', 'high');
  await expect.poll(() => element('inspection').textContent).toContain('High corners connected');
  const high = await pixels(true);
  change('ambiguity', 'low');
  await expect.poll(() => element('inspection').textContent).toContain('Low corners connected');
  const low = await pixels(false);
  const differences = (a: Uint8ClampedArray, b: Uint8ClampedArray) =>
    a.reduce((count, value, index) => count + Number(value !== b[index]), 0);
  expect(differences(centered, high)).toBe(0);
  expect(differences(centered, low)).toBeGreaterThan(0);
  expect(centerDescription).toContain('High corners connected');
  const commands = sends.mock.calls
    .map((call) => (call[0] as { command?: { kind: string } }).command?.kind)
    .filter(Boolean);
  expect(commands.filter((kind) => kind === 'inspect-cell')).toHaveLength(3);
  expect(commands.every((kind) => kind === 'inspect-cell' || kind === 'view')).toBe(true);
}, 30000);
