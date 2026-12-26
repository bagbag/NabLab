import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';

let host: HTMLDivElement | undefined;
let mounted: ReturnType<typeof mountMainExplorer> | undefined;
afterEach(() => {
  mounted?.dispose();
  host?.remove();
  mounted = undefined;
  host = undefined;
});

test('on a playing wave scene the line profile and space-time picture move and freeze on Pause', async () => {
  await page.viewport(1280, 900);
  const recipe = initialMainRecipe('waves');
  recipe.workspace = { ...recipe.workspace, playback: { playing: true, speed: 1 } };
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, recipe);
  const controller = mounted.controller;
  await controller.ready;
  await expect.poll(() => controller.committed.value !== null, { timeout: 20000 }).toBe(true);

  controller.setProbes({
    point: null,
    line: { view: 0, start: [0.1, 0.5], end: [0.9, 0.5] },
    recording: false,
  });
  controller.handle({ kind: 'tool', tool: 'inspect' } as never);
  const tab = Array.from(host.querySelectorAll<HTMLElement>('[role=tab]')).find(
    (candidate) => candidate.textContent === 'Measure',
  )!;
  tab.click();
  await expect.poll(() => controller.workspace.value.tool).toBe('inspect');

  await expect.poll(() => controller.lineReading.value?.ghosts.length, { timeout: 20000 }).toBeGreaterThan(1);
  await expect.poll(() => controller.lineHistory.value.length, { timeout: 20000 }).toBeGreaterThan(4);
  await expect
    .poll(() => host!.querySelector<HTMLCanvasElement>('#field-probe-kymograph')?.dataset.rows)
    .toBe(String(controller.lineHistory.value.length));
  const renderedPattern = () => {
    const canvas = host!.querySelector<HTMLCanvasElement>('#field-probe-kymograph')!,
      pixels = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data,
      colors = new Set<string>(),
      brightestPositions: number[] = [];
    for (let y = 0; y < canvas.height; y++) {
      let brightest = -1,
        brightestX = -1;
      for (let x = 0; x < canvas.width; x++) {
        const offset = (y * canvas.width + x) * 4,
          red = pixels[offset]!,
          green = pixels[offset + 1]!,
          blue = pixels[offset + 2]!;
        if (pixels[offset + 3]! > 0) {
          colors.add(`${red},${green},${blue}`);
          const brightness = red + green + blue;
          if (brightness > brightest) {
            brightest = brightness;
            brightestX = x;
          }
        }
      }
      if (brightestX >= 0) {
        brightestPositions.push(brightestX);
      }
    }
    return { colorCount: colors.size, brightestPositions };
  };
  await expect.poll(() => renderedPattern().colorCount).toBeGreaterThan(2);
  expect(new Set(renderedPattern().brightestPositions).size).toBeGreaterThan(1);
  const acceptedLine = controller.lineReading.value!.line,
    distance = Math.hypot(
      acceptedLine.end[0] - acceptedLine.start[0],
      acceptedLine.end[1] - acceptedLine.start[1],
    );
  await expect
    .poll(() => {
      const rows = controller.lineHistory.value,
        timeAxis = host!.querySelector<HTMLElement>('.kymograph-time-axis')?.textContent,
        distanceAxis = host!.querySelector<HTMLElement>('.kymograph-distance-axis')?.textContent;
      return (
        rows.length > 1 &&
        timeAxis?.includes(`Oldest · ${rows[0]!.time.toFixed(2)} s at top`) === true &&
        timeAxis.includes(`Newest · ${rows.at(-1)!.time.toFixed(2)} s at bottom`) &&
        distanceAxis?.includes(`Distance along line · ${distance.toFixed(2)} world units`) === true &&
        distanceAxis.includes(distance.toFixed(2))
      );
    })
    .toBe(true);
  await expect
    .poll(() => host!.querySelector('#field-probe-line-profile')?.getAttribute('data-ghosts'))
    .not.toBe('0');
  const first = controller.lineReading.value!.time;
  await expect.poll(() => controller.lineReading.value!.time, { timeout: 20000 }).toBeGreaterThan(first);
  expect(controller.lineReading.value!.ghosts.length).toBeLessThanOrEqual(4);
  const history = controller.lineHistory.value;
  expect(history.at(-1)!.time).toBeGreaterThan(history[0]!.time);
  expect(
    new Set(
      history.map(
        ({ values }) =>
          values.reduce(
            (best, value, index) =>
              value !== null && (best.index < 0 || value > best.value) ? { index, value } : best,
            { index: -1, value: -Infinity },
          ).index,
      ),
    ).size,
  ).toBeGreaterThan(1);

  Array.from(host.querySelectorAll('button'))
    .find((button) => button.textContent === 'Pause')!
    .click();
  await expect.poll(() => controller.acceptedView.workspace.playback.playing).toBe(false);
  await expect.poll(() => !controller.busy.value).toBe(true);
  await new Promise((resolve) => setTimeout(resolve, 500));
  const frozen = controller.lineReading.value!.time;
  await expect.poll(() => controller.lineHistory.value.at(-1)?.time).toBe(frozen);
  const pausedHistory = controller.lineHistory.value;
  await new Promise((resolve) => setTimeout(resolve, 700));
  expect(controller.lineReading.value!.time).toBe(frozen);
  expect(controller.lineHistory.value).toBe(pausedHistory);

  controller.setProbes({
    ...controller.workspace.value.probes,
    line: { view: 0, start: [0.1, 0.4], end: [0.9, 0.4] },
  });
  expect(controller.lineHistory.value).toEqual([]);
});
