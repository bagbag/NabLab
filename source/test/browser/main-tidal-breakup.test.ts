import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import type { FieldGroupDefinition } from '../../model/field-document';
import { sameFieldGeneration } from '../../model/field-generation';
import { browserScreenshotPath } from './browser-artifact-path';

let host: HTMLDivElement | undefined;
let mounted: ReturnType<typeof mountMainExplorer> | undefined;
afterEach(() => {
  mounted?.dispose();
  host?.remove();
  mounted = undefined;
  host = undefined;
});

type Point = Readonly<{ x: number; y: number }>;

function clumpPositions(ids: readonly string[]): Point[] {
  const poses = mounted?.controller.committed.value?.poses;
  if (!poses) {
    throw new Error('The Tidal scene has no accepted body positions yet.');
  }
  return ids.map((id) => ({ x: poses[id]!.frame.x, y: poses[id]!.frame.y }));
}

function shape(points: readonly Point[]) {
  const mean = points.reduce(
      (sum, point) => ({ x: sum.x + point.x / points.length, y: sum.y + point.y / points.length }),
      {
        x: 0,
        y: 0,
      },
    ),
    xx = points.reduce((sum, point) => sum + (point.x - mean.x) ** 2, 0) / points.length,
    yy = points.reduce((sum, point) => sum + (point.y - mean.y) ** 2, 0) / points.length,
    xy = points.reduce((sum, point) => sum + (point.x - mean.x) * (point.y - mean.y), 0) / points.length,
    root = Math.sqrt((xx - yy) ** 2 + 4 * xy ** 2),
    major = (xx + yy + root) / 2,
    minor = (xx + yy - root) / 2;
  return {
    diameter: 2 * Math.sqrt(major),
    elongation: major / Math.max(minor, 1e-10),
  };
}

function center(points: readonly Point[]): Point {
  return points.reduce(
    (mean, point) => ({ x: mean.x + point.x / points.length, y: mean.y + point.y / points.length }),
    { x: 0, y: 0 },
  );
}

test('Tidal breakup shows the accepted clump stretch into a stream in the mounted scene', async () => {
  await page.viewport(1280, 900);
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  const initial = initialMainRecipe();
  initial.workspace = {
    ...initial.workspace,
    playback: { ...initial.workspace.playback, playing: false },
  };
  mounted = mountMainExplorer(host, initial);
  const controller = mounted.controller;
  await controller.ready;
  await expect.poll(() => controller.available.value).toBe(true);

  await page.getByRole('button', { name: 'Browse scenes', exact: true }).click();
  const browser = page.getByRole('dialog', { name: 'Scene browser' });
  await browser.getByRole('searchbox', { name: 'Search scenes' }).fill('Tidal breakup');
  const card = () => host!.querySelector<HTMLButtonElement>('[data-scene-card="gravity-tidal-breakup"]');
  await expect.poll(() => card() !== null).toBe(true);
  await page.elementLocator(card()!).click();
  await browser.getByRole('button', { name: 'Open', exact: true }).click();
  await expect
    .poll(() => controller.acceptedView.workspace.viewState.provenance)
    .toMatchObject({ kind: 'preset', id: 'gravity-tidal-breakup' });
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  const presentedIncoming = () => {
    const pane = controller.presentedScene(0),
      provenance = pane?.workspace.viewState.provenance;
    return pane &&
      provenance?.kind === 'preset' &&
      provenance.id === 'gravity-tidal-breakup' &&
      !host!.querySelector('[data-morph]') &&
      sameFieldGeneration(pane.commit.generation, pane.submitted.generation)
      ? pane
      : undefined;
  };
  await expect.poll(() => presentedIncoming()?.workspace.playback.playing).toBe(false);
  await expect.poll(() => host!.querySelector('[data-morph]')).toBeNull();
  await page.getByRole('button', { name: 'Restart time', exact: true }).click();
  await expect.poll(() => presentedIncoming()?.commit.time).toBe(0);

  const system = controller.acceptedView.document.root.children[0] as FieldGroupDefinition,
    ids = system.children.filter(({ id }) => id.startsWith('clump-')).map(({ id }) => id),
    settings = system.memberMotion?.settings;
  expect(system.memberMotion?.mode).toBe('gravity');
  expect(settings).toMatchObject({ collision: 'bounce', restitution: 0.5, damping: 0.1 });
  expect(ids).toHaveLength(6);
  const start = clumpPositions(ids),
    initialShape = shape(start);

  await page.screenshot({
    path: browserScreenshotPath('gravity-tidal-breakup-start.png'),
  });
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  let strongest:
      | Readonly<{ time: number; positions: readonly Point[]; shape: ReturnType<typeof shape> }>
      | undefined,
    closestApproach = Infinity;
  await expect
    .poll(
      () => {
        const time = controller.committed.value?.time ?? 0;
        if (time >= 0.3 && time <= 1.3) {
          const positions = clumpPositions(ids),
            current = shape(positions),
            star = controller.committed.value?.poses.star?.frame;
          if (star) {
            const mean = center(positions);
            closestApproach = Math.min(closestApproach, Math.hypot(mean.x - star.x, mean.y - star.y));
          }
          if (!strongest || current.diameter > strongest.shape.diameter) {
            strongest = { time, positions, shape: current };
          }
        }
        return time;
      },
      { timeout: 20_000 },
    )
    .toBeGreaterThan(1.3);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  const flyby = clumpPositions(ids);
  await page.screenshot({
    path: browserScreenshotPath('gravity-tidal-breakup-encounter.png'),
  });

  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(() => controller.committed.value?.time ?? 0, { timeout: 20_000 }).toBeGreaterThan(1.55);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  const stream = clumpPositions(ids),
    finalShape = shape(stream);
  await page.screenshot({
    path: browserScreenshotPath('gravity-tidal-breakup-stream.png'),
  });

  expect(closestApproach, 'the accepted clump passes close to the star').toBeLessThan(0.16);
  expect(strongest?.shape.diameter ?? 0, 'the accepted clump stretches during the flyby').toBeGreaterThan(
    initialShape.diameter * 1.6,
  );
  expect(finalShape.diameter).toBeGreaterThan(initialShape.diameter * 1.6);
  expect(finalShape.elongation, 'the departing bodies form a coherent tidal stream').toBeGreaterThan(4);
  expect(flyby.every(({ x, y }) => Number.isFinite(x) && Number.isFinite(y))).toBe(true);
  expect(controller.error.value).toBe('');
  console.info(
    'TIDAL_ACCEPTED_POSITIONS',
    JSON.stringify({
      closestApproach,
      initial: start,
      peak: strongest && {
        time: strongest.time,
        positions: ids.map((id, index) => ({ id, ...strongest!.positions[index] })),
        shape: strongest.shape,
      },
      final: { positions: ids.map((id, index) => ({ id, ...stream[index] })), shape: finalShape },
    }),
  );
}, 120_000);
