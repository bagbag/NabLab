import { expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { colorScaleOf } from '../../looks';
import { fieldRefKey } from '../../model/field-output';
import { createFieldScene } from '../../model/field-scenes';
import { defaultScalarPolicy, viewQuantities } from '../../model/field-workspace';
import { reflectedBlastSceneId } from '../../model/gas-blast-scene';
import { gasGamma, gridLattice } from '../../model/grid-field';
import { FieldSession } from '../../runtime/field-session';
import { applied } from '../fixtures/frame-pump';
import { browserScreenshotPath } from './browser-artifact-path';

const resolvedGap = 3;
const ridgeReach = 3;
const branchRows = 4;

function compressionRidges(values: readonly number[], ambient: number) {
  // Two pressure samples span the centre. A positive jump is a rise into the gas behind a right-going front.
  const jumps = values.slice(2).map((right, i) => values[i] - right);
  const cutoff = Math.max(0.05 * ambient, 0.12 * Math.max(...jumps));
  const peaks = jumps.flatMap((jump, i) =>
    jump >= cutoff && jump >= (jumps[i - 1] ?? 0) && jump > (jumps[i + 1] ?? 0) ? [{ x: i + 1, jump }] : [],
  );
  const merged: number[] = [];
  for (const { x } of peaks.toSorted((a, b) => b.jump - a.jump)) {
    if (merged.every((peak) => Math.abs(x - peak) >= resolvedGap)) {
      merged.push(x);
    }
  }
  return merged.toSorted((a, b) => b - a);
}

function connected(path: readonly number[], reach: number) {
  return path.every((x, i) => i === 0 || Math.abs(path[i - 1] - x) <= reach);
}

/** From the reflecting wall outward: a single resolved stem splits into incident and reflected ridges. */
function resolvedTriplePoint(rows: readonly number[][], ambient: number, reflectedReach: number) {
  const fronts = rows.map((row) => {
    const [leading, ...others] = compressionRidges(row, ambient);
    const reflected = others.find((x) => leading - x <= reflectedReach);
    return { leading, reflected };
  });
  if (fronts[0].leading === undefined) {
    return undefined;
  }
  for (let split = branchRows; split + branchRows <= fronts.length; split++) {
    const stem = fronts.slice(0, split);
    const branches = fronts.slice(split, split + branchRows);
    if (
      stem.some(({ leading, reflected }) => leading === undefined || reflected !== undefined) ||
      branches.some(({ reflected }) => reflected === undefined)
    ) {
      continue;
    }
    const incident = [...stem, ...branches].map(({ leading }) => leading);
    const reflected = branches.map((front) => front.reflected!);
    const at = incident[split];
    if (
      connected(incident, ridgeReach) &&
      connected(reflected, ridgeReach) &&
      Math.abs(incident[split - 1] - incident[0]) <= Math.ceil(split / 2) &&
      at - reflected[0] <= 2 * ridgeReach
    ) {
      return { stemHeightCells: split, wallFrontColumn: incident[0], triplePointColumn: at, reflected };
    }
  }
  return undefined;
}

test('the reflected pressure disc produces a resolved Mach stem and two joined shock branches', async () => {
  await page.viewport(1280, 900);
  const canvas = document.createElement('canvas');
  canvas.width = 960;
  canvas.height = 600;
  document.body.append(canvas);
  const halted: string[] = [];
  const session = new FieldSession(canvas, {
    onEvent: (event) => {
      if (event.kind === 'grid-halted') {
        halted.push(event.id);
      }
    },
  });
  try {
    const recipe = createFieldScene(reflectedBlastSceneId);
    const [grid, pulse] = recipe.document.root.children;
    if (grid.kind !== 'grid' || pulse.kind !== 'field') {
      throw Error('The reflected blast needs its native Grid and initial pressure disc');
    }
    const pressure = { object: grid.id, kind: 'scalar', output: 'named', name: 'pressure' } as const;
    const { workspace } = recipe;
    const [pane] = workspace.viewState.views;
    const policy = {
      ...defaultScalarPolicy(),
      rangeMode: 'manual' as const,
      autoThreshold: false,
      bounds: { min: 0.001, max: 0.6 },
      threshold: 0.02,
    };
    const measuredWorkspace = {
      ...workspace,
      viewState: {
        ...workspace.viewState,
        views: [pane, { ...pane, ...viewQuantities(pressure, policy), id: 1 }],
      },
    };
    const { h, i0, j0, nx, ny } = gridLattice(grid.grid, grid.frame);
    const wallY = (j0 + ny - 0.5) * h;
    const height = wallY - pulse.frame.y;
    const crossSection = Math.PI * pulse.frame.size ** 2;
    const ambient = grid.grid.params.pressure;
    const pressureRise = grid.grid.inputs.pressure!.mapping.value - ambient;
    const excessEnergy = (crossSection * pressureRise) / (gasGamma - 1);
    // Cylindrical strong-shock scaling picks fixed observation windows. No curve or height is fitted to it.
    const timeScale = height ** 2 * Math.sqrt(grid.grid.params.density / excessEnergy);
    const left = Math.ceil((pulse.frame.x + height) / h);
    const right = Math.floor((pulse.frame.x + 4 * height) / h);
    const rowCount = Math.floor((1.3 * height) / h);
    expect(left).toBeGreaterThan(i0);
    expect(right).toBeLessThan(i0 + nx - 1);
    const width = right - left + 1;
    const points = Array.from(
      { length: width * rowCount },
      (_, i) => [(left + (i % width)) * h, (j0 + ny - 1 - Math.floor(i / width)) * h] as const,
    );

    await session.ready;
    let commit = await session.replace(recipe.document, measuredWorkspace, false);
    const target = 4.5 * timeScale;
    while (target - commit.time > 1e-12) {
      commit = await session.advance(Math.min(0.08, target - commit.time));
    }
    expect(commit.time).toBeCloseTo(0.28760159764133264, 10);
    const descriptor = commit.outputs.find(
      (entry) => fieldRefKey(entry.descriptor.ref) === fieldRefKey(pressure),
    )?.descriptor;
    if (!descriptor) {
      throw Error('No native pressure plane for the reflected blast');
    }
    const observed = await session.observe(
      {
        kind: 'samples',
        view: 1,
        output: pressure,
        latticeId: descriptor.lattice.id,
        points,
        policyRevision: 0,
        geometryRevision: 0,
      },
      commit.generation.document,
    );
    if (observed.kind !== 'samples') {
      throw Error('No native pressure observation');
    }
    expect(observed.time).toBe(commit.time);
    expect(observed.samples).toHaveLength(points.length);
    const values = observed.samples.map(({ nativeValid, components }) => {
      if (!nativeValid || !Number.isFinite(components[0]) || components[0] <= 0) {
        throw Error('Invalid native pressure in the reflection strip');
      }
      return components[0];
    });
    const rows = Array.from({ length: rowCount }, (_, i) => values.slice(i * width, (i + 1) * width));
    const stem = resolvedTriplePoint(rows, ambient, Math.floor(height / h));
    console.info(
      '[blast-reflection]',
      JSON.stringify({
        time: commit.time,
        native: [nx, ny],
        wallY,
        origin: [left * h, wallY - h / 2],
        stem,
      }),
    );
    expect((await session.draw())?.drawErrors).toEqual([]);
    await page.screenshot({ element: canvas, path: browserScreenshotPath('blast-reflection-native.png') });
    expect(halted).toEqual([]);
    expect(stem).toBeDefined();
  } finally {
    session.dispose();
    canvas.remove();
  }
}, 90_000);

test('Browse opens Reflected blast and plays the authored Schlieren scene', async () => {
  await page.viewport(1280, 900);
  const host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  const app = mountMainExplorer(host, initialMainRecipe(), { getItem: () => null, setItem: () => {} });
  const { controller } = app;
  try {
    await controller.ready;
    await applied(controller);
    await page.getByRole('button', { name: 'Browse scenes', exact: true }).click();
    const browser = page.getByRole('dialog', { name: 'Scene browser', exact: true });
    await browser.getByRole('searchbox', { name: 'Search scenes' }).fill('Reflected blast');
    const card = () => host.querySelector<HTMLButtonElement>(`[data-scene-card="${reflectedBlastSceneId}"]`);
    await expect.poll(() => card()?.getAttribute('aria-pressed')).toBe('true');
    await browser.getByRole('button', { name: 'Open', exact: true }).click();
    await expect
      .poll(() => controller.acceptedView.workspace.viewState.provenance)
      .toMatchObject({ id: reflectedBlastSceneId });
    await expect
      .poll(
        () => {
          const frame = controller.presentedScene(0);
          return frame?.workspace.viewState.provenance.kind === 'preset' &&
            frame.workspace.viewState.provenance.id === reflectedBlastSceneId
            ? frame.commit.time
            : 0;
        },
        { timeout: 20_000 },
      )
      .toBeGreaterThan(0.2876);
    expect(controller.acceptedView.workspace.playback).toMatchObject({ playing: true, speed: 0.2 });
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    await applied(controller);
    await expect.poll(() => host.querySelector('.explorer-morph[data-morph]')).toBeNull();
    const { document: acceptedDocument, workspace, commit } = controller.acceptedView;
    expect(workspace.playback.playing).toBe(false);
    expect(workspace.viewState.views[0].subject).toEqual({
      object: `${reflectedBlastSceneId}-grid`,
      kind: 'scalar',
      output: 'named',
      name: 'schlieren',
    });
    expect(colorScaleOf(workspace.viewState.views[0].look)).toMatchObject({
      palette: 'gray',
      mapping: 'log',
      reversed: true,
      fixedBounds: { min: 0.001, max: 0.6 },
    });
    await expect
      .poll(() => controller.presentedScene(0))
      .toMatchObject({ document: acceptedDocument, commit: { time: commit!.time } });
    expect(commit!.time).toBeLessThan(0.4);
    expect(controller.error.value).toBe('');
    expect(controller.haltedGrids.value.size).toBe(0);
    console.info(
      '[blast-desktop]',
      JSON.stringify({ accepted: commit!.time, speed: workspace.playback.speed }),
    );
    await page.screenshot({ element: host, path: browserScreenshotPath('blast-reflection-desktop.png') });
  } finally {
    app.dispose();
    host.remove();
  }
}, 45_000);
