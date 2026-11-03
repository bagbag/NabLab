import { expect, test } from '@playwright/test';

import { createRecipeLink, decodeRecipeFragment } from '../../model/recipe-link.ts';
import { createGaussianDocument, defaultScalarWorkspace } from '../../model/scalar-document.ts';

function gainDocument(id, gain) {
  const document = createGaussianDocument();
  const visit = (node) =>
    node.kind === 'field'
      ? { ...node, gain: id === 'gain' ? gain : node.gain }
      : {
          ...node,
          children: node.children.map(visit),
          motion: { mode: 'still' },
          aggregate: node.aggregate && {
            ...node.aggregate,
            gain: id === 'group-gain' && node.id === document.root.id ? gain : node.aggregate.gain,
          },
        };
  return { ...document, samples: 17, root: visit(document.root) };
}
function firstGain(document, id) {
  if (id === 'group-gain') {
    return document.root.aggregate.gain;
  }
  const visit = (node) =>
    node.kind === 'field' ? node.gain : node.children.map(visit).find((value) => value !== undefined);
  return visit(document.root);
}
function hash(document) {
  return new URL(
    createRecipeLink('http://localhost/gpu-preview.html', document, {
      ...defaultScalarWorkspace(),
      playing: false,
    }),
  ).hash;
}
async function ready(page) {
  await expect(page.locator('#diagnostics')).toContainText('GPU ready');
  await expect(page.locator('#step')).toBeEnabled();
  await expect(page.locator('#error')).toHaveCount(0);
}
async function shared(page) {
  await page.locator('#share').click();
  await expect(page.locator('#share-link')).toHaveValue(/#field=/);
  return decodeRecipeFragment(new URL(await page.locator('#share-link').inputValue()).hash).document;
}
async function windowOf(input) {
  return input.evaluate((input) => ({
    min: Number(input.min),
    max: Number(input.max),
    value: input.valueAsNumber,
  }));
}
async function represented(input, value) {
  const view = await windowOf(input);
  expect(view.min).toBeLessThan(value);
  expect(view.max).toBeGreaterThan(value);
  // The range element serializes fewer digits than the authored recipe.
  expect(Math.abs(view.value - value)).toBeLessThan(Math.max(1, Math.abs(value)) * 1e-13);
  return { min: view.min, max: view.max };
}

for (const id of ['gain', 'group-gain']) {
  for (const gain of [-100000, 100000]) {
    test(`${id}: imported ${gain}, real pointer down/up movement, stable window and one Undo`, async ({
      page,
    }) => {
      const document = gainDocument(id, gain);
      await page.goto('gpu-preview.html' + hash(document));
      await ready(page);
      const input = page.locator(`#${id}`),
        bounds = await represented(input, gain);
      await expect(page.locator(`#${id}-value`)).toHaveText(gain.toFixed(2));
      expect(await shared(page)).toEqual(document);
      await input.focus();
      expect(await windowOf(input)).toEqual({ ...bounds, value: gain });
      await input.scrollIntoViewIfNeeded();
      const box = await input.boundingBox();
      const span = bounds.max - bounds.min,
        ratio = (gain - bounds.min) / span;
      const x = (fraction) => box.x + 8 + (box.width - 16) * fraction;
      await page.mouse.move(x(ratio), box.y + box.height / 2);
      await page.mouse.down();
      expect(Math.abs((await windowOf(input)).value - gain) / span).toBeLessThan(0.05);
      const fractions = gain > 0 ? [0.7, 0.4, 0.65] : [0.3, 0.6, 0.35];
      for (const fraction of fractions) {
        await page.mouse.move(x(fraction), box.y + box.height / 2, { steps: 5 });
        await expect
          .poll(async () => {
            const view = await windowOf(input);
            return Math.abs((view.value - bounds.min) / span - fraction);
          })
          .toBeLessThan(0.05);
        const view = await windowOf(input);
        expect({ min: view.min, max: view.max }).toEqual(bounds);
      }
      await page.mouse.up();
      const released = await windowOf(input);
      expect({ min: released.min, max: released.max }).toEqual(bounds);
      await input.blur();
      await ready(page);
      const final = await shared(page),
        edited = firstGain(final, id);
      expect(edited).not.toBe(gain);
      const finalView = await windowOf(input);
      expect(finalView.min).toBeLessThan(edited);
      expect(finalView.max).toBeGreaterThan(edited);
      if (gain > 0) {
        expect(finalView.max).toBeLessThan(bounds.max);
      } else {
        expect(finalView.min).toBeGreaterThan(bounds.min);
      }
      await expect(page.locator(`#${id}-value`)).toHaveText(edited.toFixed(2));
      await page.locator('#undo').click();
      await ready(page);
      expect(await shared(page)).toEqual(document);
      await expect(page.locator('#undo')).toBeDisabled();
      await page.locator('#redo').click();
      await ready(page);
      expect(await shared(page)).toEqual(final);
    });
  }
}

test('new imported contexts reset the window and focus; raw recipes stay exact', async ({ page }) => {
  const initial = gainDocument('gain', 1.1234567890123457);
  await page.goto('gpu-preview.html' + hash(initial));
  await ready(page);
  expect(await shared(page)).toEqual(initial);
  const input = page.locator('#gain');
  await input.focus();
  for (const gain of [-100000.123456789, 100000.123456789]) {
    const document = gainDocument('gain', gain);
    await page.evaluate((fragment) => {
      location.hash = fragment;
    }, hash(document));
    await expect(page.locator('#gain-value')).toHaveText(gain.toFixed(2));
    await ready(page);
    await represented(input, gain);
    // A new scene revision deliberately starts a fresh control context.
    await expect(input).not.toBeFocused();
    const view = await windowOf(input);
    if (gain > 0) {
      expect(view.min).toBe(-3);
    } else {
      expect(view.max).toBe(3);
    }
    expect(await shared(page)).toEqual(document);
    await input.focus();
  }
});

test('repeated native Remix can cross 3 without thumb clipping and is exactly undoable', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(crypto, 'getRandomValues', {
      value: (array) => {
        array[0] = 1000;
        return array;
      },
    });
  });
  await page.goto('gpu-preview.html' + hash(gainDocument('gain', 2.9)));
  await ready(page);
  let before = await shared(page);
  for (let index = 0; index < 5; index++) {
    await expect(page.locator('#remix')).toBeEnabled();
    await page.locator('#remix').click();
    await ready(page);
    await expect(page.locator('#remix-status')).toHaveText('Applied Remix · Seed 1000');
    const after = await shared(page),
      gain = firstGain(after, 'gain');
    await represented(page.locator('#gain'), gain);
    if (index === 4) {
      expect(gain).toBeGreaterThan(3);
      await page.locator('#undo').click();
      await ready(page);
      expect(await shared(page)).toEqual(before);
      await page.locator('#redo').click();
      await ready(page);
      expect(await shared(page)).toEqual(after);
    }
    before = after;
  }
});

test('keyboard range gestures and numeric controls retain existing history and validation', async ({
  page,
}) => {
  await page.goto('gpu-preview.html' + hash(gainDocument('gain', 1)));
  await ready(page);
  const before = await shared(page),
    gain = page.locator('#gain');
  const bounds = await windowOf(gain);
  await gain.focus();
  await gain.press('ArrowRight');
  await gain.blur();
  await ready(page);
  const view = await windowOf(gain);
  expect({ min: view.min, max: view.max }).toEqual({ min: bounds.min, max: bounds.max });
  expect(view.value).toBeGreaterThan(bounds.value);
  await page.locator('#undo').click();
  await ready(page);
  expect(await shared(page)).toEqual(before);
  await expect(page.locator('#undo')).toBeDisabled();
  await expect(page.locator('#offset')).toHaveAttribute('type', 'number');
  await page.locator('#offset').fill('-4.123456789');
  await page.locator('#offset').blur();
  await ready(page);
  const offset = await shared(page);
  expect(JSON.stringify(offset)).toContain('-4.123456789');
  await page.locator('#formula').selectOption('custom');
  await ready(page);
  const softness = page.locator('#softness');
  await expect(softness).toHaveAttribute('type', 'number');
  await expect(softness).toHaveAttribute('min', '0.000001');
  const custom = await shared(page);
  await softness.fill('0');
  await softness.blur();
  await ready(page);
  expect(await shared(page)).toEqual(custom);
});

test('release, Undo/Redo and a new small-gain scene restore a usable window', async ({ page }) => {
  await page.goto('gpu-preview.html' + hash(gainDocument('gain', 100000)));
  await ready(page);
  const input = page.locator('#gain'),
    initial = await windowOf(input);
  await input.focus();
  await input.evaluate((input) => {
    input.value = '1';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await expect(page.locator('#gain-value')).toHaveText('1.00');
  const focused = await windowOf(input);
  expect({ min: focused.min, max: focused.max }).toEqual({ min: initial.min, max: initial.max });
  await input.blur();
  await ready(page);
  await expect
    .poll(async () => {
      const view = await windowOf(input);
      return [view.min, view.max];
    })
    .toEqual([-3, 3]);
  await page.locator('#undo').click();
  await ready(page);
  await represented(input, 100000);
  await page.locator('#redo').click();
  await ready(page);
  expect(await windowOf(input)).toEqual({ min: -3, max: 3, value: 1 });
  await page.evaluate(
    (fragment) => {
      location.hash = fragment;
    },
    hash(gainDocument('gain', -100000)),
  );
  await expect(page.locator('#gain-value')).toHaveText('-100000.00');
  await ready(page);
  await input.focus();
  await page.evaluate(
    (fragment) => {
      location.hash = fragment;
    },
    hash(gainDocument('gain', 1)),
  );
  await expect(page.locator('#gain-value')).toHaveText('1.00');
  await ready(page);
  expect(await windowOf(input)).toEqual({ min: -3, max: 3, value: 1 });
});

test('keyboard change ends history without tightening the focused view window', async ({ page }) => {
  await page.goto('gpu-preview.html' + hash(gainDocument('gain', 100000)));
  await ready(page);
  const input = page.locator('#gain'),
    initial = await windowOf(input);
  await input.focus();
  await input.press('Home');
  await expect(page.locator('#gain-value')).toHaveText('-3.00');
  await input.press('ArrowRight');
  const view = await windowOf(input);
  expect(view.value).toBeGreaterThan(-3);
  expect({ min: view.min, max: view.max }).toEqual({ min: initial.min, max: initial.max });
  await input.blur();
  await ready(page);
  expect((await windowOf(input)).max).toBeLessThan(initial.max);
});
