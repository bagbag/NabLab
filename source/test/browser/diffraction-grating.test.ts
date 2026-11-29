import { afterEach, expect, test } from 'vite-plus/test';

import { identityCompositionFrame } from '../../composition';
import { patchLook } from '../../looks';
import type { FieldDocument, GridFieldObject } from '../../model/field-document';
import { createFieldScene } from '../../model/field-scenes';
import { viewQuantities } from '../../model/field-workspace';
import { gridCellAxes, gridLattice } from '../../model/grid-field';
import { FieldSession, type FieldSessionCommit } from '../../runtime/field-session';

const sceneId = 'grid-diffraction-grating',
  gridId = `${sceneId}-grid`,
  wallId = 'walls',
  wavelength = 0.08,
  pitch = 0.2,
  cutNear = 0.30078125,
  cutFar = 0.5;

const sessions: FieldSession[] = [];
afterEach(() => sessions.splice(0).forEach((session) => session.dispose()));

function authoredScene(includeWall: boolean) {
  const scene = createFieldScene(sceneId),
    grid = scene.document.root.children.find((node) => node.id === gridId) as GridFieldObject | undefined;
  if (!grid || grid.kind !== 'grid' || !grid.grid.inputs.walls) {
    throw Error('expected the diffraction-grating Wave grid with its bound wall');
  }
  const document: FieldDocument = {
      ...scene.document,
      root: {
        ...scene.document.root,
        children: scene.document.root.children.flatMap((node) => {
          if (node.id === wallId) {
            return includeWall ? [node] : [];
          }
          if (node.id === gridId && !includeWall) {
            return [
              {
                ...grid,
                grid: {
                  ...grid.grid,
                  inputs: Object.fromEntries(
                    Object.entries(grid.grid.inputs).filter(([role]) => role !== 'walls'),
                  ),
                },
              },
            ];
          }
          return [node];
        }),
      },
    },
    sourceView = scene.workspace.viewState.views[0],
    view = {
      ...sourceView,
      ...viewQuantities({ object: gridId, output: 'amplitude' }),
      look: patchLook(sourceView.look, { frame: { objects: undefined } }),
    };
  return {
    document,
    workspace: {
      ...scene.workspace,
      viewState: {
        ...scene.workspace.viewState,
        views: [view],
      },
    },
  };
}

type ComplexCut = Readonly<{ x: readonly number[]; value: readonly (readonly [number, number])[] }>;

async function captureCut(session: FieldSession, includeWall: boolean, y: number): Promise<ComplexCut> {
  const scene = authoredScene(includeWall);
  let commit: FieldSessionCommit = await session.replace(scene.document, scene.workspace, false);
  for (let elapsed = 0; elapsed < 8; elapsed += 0.5) {
    commit = await session.advance(0.5);
  }
  const output = commit.outputs.find(
      (item) => item.descriptor.ref.object === gridId && item.descriptor.ref.output === 'amplitude',
    )?.descriptor,
    grid = scene.document.root.children.find((node) => node.id === gridId) as GridFieldObject,
    lattice = gridLattice(grid.grid, grid.frame),
    axes = gridCellAxes(grid, identityCompositionFrame),
    x = Array.from({ length: lattice.nx }, (_, index) => axes.origin.x + axes.column.x * index),
    points = x.map((sampleX) => [sampleX, y] as const);
  if (!output) {
    throw Error('expected the Wave lock-in amplitude channel');
  }
  const value: Array<readonly [number, number]> = [];
  for (let start = 0; start < points.length; start += 256) {
    const observed = await session.observe(
      {
        view: 0,
        kind: 'samples',
        output: output.ref,
        latticeId: output.lattice.id,
        policyRevision: 0,
        geometryRevision: 0,
        points: points.slice(start, start + 256),
      },
      commit.generation.document,
    );
    if (
      observed.kind !== 'samples' ||
      observed.samples.some(
        (sample) => !sample.nativeValid || sample.components.some((component) => !Number.isFinite(component)),
      )
    ) {
      throw Error('expected valid complex samples across the downstream cut');
    }
    value.push(...observed.samples.map(({ components }) => [components[0], components[1]] as const));
  }
  return { x, value };
}

const scanAngles = Array.from({ length: 641 }, (_, index) => (-80 + index * 0.25) * (Math.PI / 180));

function spectrumAt(cut: ComplexCut, theta: number) {
  const start = cut.x[0],
    step = cut.x[1] - start,
    k = ((2 * Math.PI) / wavelength) * Math.sin(theta),
    taperFraction = 0.05;
  let re = 0,
    im = 0;
  cut.value.forEach(([a, b], index) => {
    const t = index / (cut.value.length - 1),
      taper =
        t < taperFraction
          ? 0.5 * (1 - Math.cos((Math.PI * t) / taperFraction))
          : t > 1 - taperFraction
            ? 0.5 * (1 - Math.cos((Math.PI * (1 - t)) / taperFraction))
            : 1,
      angle = k * (cut.x[index] - start);
    re += taper * (a * Math.cos(angle) + b * Math.sin(angle));
    im += taper * (b * Math.cos(angle) - a * Math.sin(angle));
  });
  return [re * step, im * step] as const;
}

function scan(cut: ComplexCut) {
  return {
    angles: scanAngles,
    magnitude: scanAngles.map((angle) => Math.hypot(...spectrumAt(cut, angle))),
  };
}

function scattered(aperture: ComplexCut, noWall: ComplexCut): ComplexCut {
  if (aperture.x.length !== noWall.x.length || aperture.value.length !== noWall.value.length) {
    throw Error('the aperture and no-wall cuts have different sample counts');
  }
  return {
    x: aperture.x,
    value: aperture.value.map(
      ([re, im], index) => [re - noWall.value[index][0], im - noWall.value[index][1]] as const,
    ),
  };
}

function peakInsideLobe(values: ReturnType<typeof scan>, low: number, high: number) {
  let bestIndex = -1,
    bestMagnitude = -Infinity;
  for (let index = 1; index < values.angles.length - 1; index++) {
    const angle = values.angles[index],
      magnitude = values.magnitude[index];
    if (
      angle > low &&
      angle < high &&
      magnitude >= values.magnitude[index - 1] &&
      magnitude >= values.magnitude[index + 1] &&
      magnitude > bestMagnitude
    ) {
      bestIndex = index;
      bestMagnitude = magnitude;
    }
  }
  return bestIndex < 0 ? undefined : { angle: values.angles[bestIndex], magnitude: bestMagnitude };
}

function firstOrder(
  scatteredCut: ComplexCut,
  scatteredScan: ReturnType<typeof scan>,
  noWallScan: ReturnType<typeof scan>,
  order: -1 | 1,
) {
  const s = (order * wavelength) / pitch,
    halfNullSpacing = wavelength / (8 * pitch),
    nullAngles = [Math.asin(s - halfNullSpacing), Math.asin(s + halfNullSpacing)],
    expected = Math.asin(s),
    low = Math.min(...nullAngles),
    high = Math.max(...nullAngles),
    peak = peakInsideLobe(scatteredScan, low, high),
    noWallPeak = peakInsideLobe(noWallScan, low, high),
    noWallBaseline = noWallPeak?.magnitude ?? 0,
    nullBaseline = Math.max(...nullAngles.map((angle) => Math.hypot(...spectrumAt(scatteredCut, angle)))),
    baseline = Math.max(noWallBaseline, nullBaseline);
  return {
    angleDegrees: peak ? (peak.angle * 180) / Math.PI : null,
    expectedDegrees: (expected * 180) / Math.PI,
    scatteredPeak: peak?.magnitude ?? 0,
    noWallLobePeak: noWallBaseline,
    firstNullBaseline: nullBaseline,
    prominent: !!peak && peak.magnitude > baseline,
    fullBandPeaks: scatteredScan.angles
      .map((angle, index) => ({
        angleDegrees: (angle * 180) / Math.PI,
        magnitude: scatteredScan.magnitude[index],
      }))
      .filter(
        ({ angleDegrees }, index, peaks) =>
          index > 0 &&
          index < peaks.length - 1 &&
          Math.abs(angleDegrees) < 80 &&
          peaks[index].magnitude >= peaks[index - 1].magnitude &&
          peaks[index].magnitude >= peaks[index + 1].magnitude,
      )
      .sort((a, b) => b.magnitude - a.magnitude)
      .slice(0, 8),
  };
}

test('the eight-slit grating has measurable first orders in its native lock-in angular spectrum', async () => {
  const canvas = window.document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  window.document.body.append(canvas);
  const session = new FieldSession(canvas, {});
  sessions.push(session);
  await session.ready;

  const apertureNear = await captureCut(session, true, cutNear),
    apertureFar = await captureCut(session, true, cutFar),
    noWallNear = await captureCut(session, false, cutNear),
    noWallFar = await captureCut(session, false, cutFar),
    scatteredNear = scattered(apertureNear, noWallNear),
    scatteredFar = scattered(apertureFar, noWallFar),
    measured = [-1, 1].map((order) => ({
      near: firstOrder(scatteredNear, scan(scatteredNear), scan(noWallNear), order as -1 | 1),
      far: firstOrder(scatteredFar, scan(scatteredFar), scan(noWallFar), order as -1 | 1),
    }));
  console.info(
    'GRATING_ANGULAR_SPECTRUM',
    JSON.stringify({ wavelength, pitch, cutNear, cutFar, scannedDegrees: [-80, 80], measured }),
  );

  for (const { near, far } of measured) {
    expect(near.angleDegrees).not.toBeNull();
    expect(far.angleDegrees).not.toBeNull();
    expect(near.prominent).toBe(true);
    expect(far.prominent).toBe(true);
    expect(Math.abs(near.angleDegrees! - near.expectedDegrees)).toBeLessThan(2);
    expect(Math.abs(far.angleDegrees! - far.expectedDegrees)).toBeLessThan(2);
    expect(Math.abs(near.angleDegrees! - far.angleDegrees!)).toBeLessThan(1);
  }
}, 60_000);
