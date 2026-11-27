// The wave-grid scenes in a real session: the double slit's wall blocks and its two slits interfere, and the glass
// lens and the lensing scenes focus, which shows the lens group's gain reaches the unscaled index role (fx-rm0ag R2).
import { afterEach, expect, test } from 'vite-plus/test';

import { identityCompositionFrame } from '../../composition';
import type { GridFieldObject } from '../../model/field-document';
import { createFieldScene } from '../../model/field-scenes';
import { subjectPolicy, viewQuantities, withSelectedOutput } from '../../model/field-workspace';
import { FieldSession, type FieldSessionCommit } from '../../runtime/field-session';

const sessions: FieldSession[] = [];
afterEach(() => sessions.splice(0).forEach((session) => session.dispose()));

/**
 * Opens `id` showing its grid's mean-square strength, with a short averaging time so the strength settles soon after
 * the front, and runs `seconds` of scene time. `massY` moves a lensing scene's mass there.
 */
async function settled(id: Parameters<typeof createFieldScene>[0], seconds: number, massY?: number) {
  const scene = createFieldScene(id),
    gridId = `${id}-grid`;
  const document = {
    ...scene.document,
    root: {
      ...scene.document.root,
      children: scene.document.root.children.map((branch) =>
        branch.kind === 'group'
          ? {
              ...branch,
              children: branch.children.map((node) =>
                node.id === gridId
                  ? {
                      ...node,
                      grid: {
                        ...(node as GridFieldObject).grid,
                        params: { ...(node as GridFieldObject).grid.params, averaging: 0.5 },
                      },
                    }
                  : node.kind === 'group' && massY !== undefined
                    ? {
                        ...node,
                        children: node.children.map((member) =>
                          member.id === 'lens-mass'
                            ? { ...member, frame: { ...member.frame, y: massY } }
                            : member,
                        ),
                      }
                    : node,
              ),
            }
          : branch,
      ),
    },
  };
  const view = scene.workspace.modes.living.views[0];
  const workspace = {
    ...scene.workspace,
    modes: {
      ...scene.workspace.modes,
      living: {
        ...scene.workspace.modes.living,
        views: [
          {
            ...view,
            ...viewQuantities({ object: gridId, output: 'density' }, subjectPolicy(view)),
          },
        ],
      },
    },
  };
  const canvas = window.document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  window.document.body.append(canvas);
  const session = new FieldSession(canvas, {});
  sessions.push(session);
  await session.ready;
  let commit: FieldSessionCommit = await session.replace(document, workspace, false);
  for (let t = 0; t < seconds; t += 0.5) {
    commit = await session.advance(0.5);
  }
  /** Mean-square strength at world points; a wall reads as no value. */
  const strength = async (points: readonly (readonly [number, number])[]) => {
    const descriptor = commit.outputs.find((item) => item.descriptor.ref.object === gridId)!.descriptor;
    const observed = await session.observe(
      {
        view: 0,
        kind: 'samples',
        output: descriptor.ref,
        latticeId: descriptor.lattice.id,
        policyRevision: 0,
        geometryRevision: 0,
        points,
      },
      commit.generation.document,
    );
    if (observed.kind !== 'samples') {
      throw Error('Missing samples');
    }
    return observed.samples;
  };
  return { strength, session, workspace, commit };
}

test('the double slit: the wall blocks the front and the slits leave a bright centre fringe beside dark ones', async () => {
  // The front leaves x = 0.08 and reaches x = 0.85 after about 3 s at c0 = 0.25, plus its 0.8 s switch-on.
  const { strength } = await settled('grid-double-slit', 6);
  const [front, wall, centre, dark, shadow] = await strength([
    [0.2, 0.5],
    [0.35, 0.5],
    [0.8, 0.5],
    // The first dark fringe: d·sinθ = λ/2 with d = 0.32 and λ = 0.08, 0.45 behind the wall.
    [0.8, 0.5 + 0.45 * Math.tan(Math.asin(0.125))],
    // Right behind the middle wall, between the slits' beams.
    [0.37, 0.5],
  ]);
  // In front of the wall the plane front and its echo: about |A|² = 0.1 and more.
  expect(front.components[0]).toBeGreaterThan(0.03);
  // Inside the wall the value is masked: no value.
  expect(wall.nativeValid).toBe(false);
  expect(centre.components[0]).toBeGreaterThan(4 * dark.components[0]);
  expect(shadow.components[0]).toBeLessThan(0.25 * front.components[0]);
});

test('the glass lens measures the native focus even when the view shows the moving wave', async () => {
  const { strength, session, workspace, commit } = await settled('grid-glass-lens', 6);
  const [open] = await strength([[0.15, 0.5]]);
  // The independent 2D reference scan at 0.02 spacing found (0.63, 0.50), far stronger than open space.
  await session.setWorkspace(
    withSelectedOutput(workspace, [0], { object: 'grid-glass-lens-grid', output: 'value' }),
  );
  const focus = await session.observeLensFocus(0, commit.generation.document);
  expect(focus?.grid).toBe('grid-glass-lens-grid');
  expect(focus?.medium).toBe('lens');
  expect(focus?.value).toBeGreaterThan(2.5 * open.components[0]);
  expect(Math.abs(focus!.point.x - 0.63)).toBeLessThan(0.035);
  expect(Math.abs(focus!.point.y - 0.5)).toBeLessThan(0.025);

  const moved = await session.edit([
    {
      kind: 'patch-spatial-transform',
      target: 'lens',
      patch: { frame: { y: identityCompositionFrame.y + 0.11 } },
    },
  ]);
  await expect(session.observeLensFocus(0, commit.generation.document)).rejects.toMatchObject({
    code: 'stale-basis',
  });
  await session.restartTime();
  expect(await session.observeLensFocus(0, moved.generation.document)).toBeNull();
  for (let step = 0; step < 12; step++) {
    await session.advance(0.5);
  }
  const shifted = await session.observeLensFocus(0, moved.generation.document);
  expect(shifted?.region).not.toBe(focus?.region);
  expect(shifted!.point.y - focus!.point.y).toBeGreaterThan(0.07);

  // Independently scan the same post-edit frame using the usual reconstructed mean-square sampler.
  const updated = await session.setWorkspace(workspace);
  const descriptor = updated.outputs.find(
    ({ descriptor: { ref } }) => ref.object === focus!.grid,
  )!.descriptor;
  const points = Array.from(
    { length: 33 * 9 },
    (_, index) => [0.5 + (index % 33) * 0.01, 0.57 + Math.floor(index / 33) * 0.01] as const,
  );
  let reference: { point: readonly [number, number]; value: number } | undefined;
  for (let start = 0; start < points.length; start += 128) {
    const batch = points.slice(start, start + 128);
    const captured = await session.observe(
      {
        kind: 'samples',
        view: 0,
        output: descriptor.ref,
        latticeId: descriptor.lattice.id,
        policyRevision: 0,
        geometryRevision: 0,
        points: batch,
      },
      updated.generation.document,
    );
    if (captured.kind !== 'samples') {
      throw Error('Expected a reference density scan');
    }
    captured.samples.forEach((sample, index) => {
      if (sample.nativeValid && sample.components[0] > (reference?.value ?? 0)) {
        reference = { point: batch[index], value: sample.components[0] };
      }
    });
  }
  expect(reference).toBeDefined();
  expect(Math.abs(shifted!.point.x - reference!.point[0])).toBeLessThan(0.017);
  expect(Math.abs(shifted!.point.y - reference!.point[1])).toBeLessThan(0.017);
  expect(shifted!.value).toBeGreaterThan(reference!.value * 0.98);
});

test('the lensing mass well bends the plane front into a focal line on the axis well inside the picture', async () => {
  const { strength } = await settled('grid-lensing', 6);
  const xs = Array.from({ length: 13 }, (_, k) => 0.4 + 0.05 * k),
    axis = (await strength(xs.map((x) => [x, 0.5] as const))).map((sample) => sample.components[0]),
    [open] = await strength([[0.2, 0.5]]);
  const peak = Math.max(...axis);
  // Negative group gain reaches Index (n = 1 + value). Measured: the focal line runs x 0.5 to 0.7 at about 13 times
  // the open front's mean-square strength, and the shadow behind it is dark.
  expect(peak).toBeGreaterThan(8 * open.components[0]);
  expect(xs[axis.indexOf(peak)]).toBeGreaterThan(0.45);
  expect(xs[axis.indexOf(peak)]).toBeLessThan(0.75);
  expect(axis[axis.length - 1]).toBeLessThan(0.5 * peak);
});

/** The point-source scene's strength at the probe behind the mass, with the mass at height `massY`. */
const pointProbe = async (massY: number) =>
  (await (await settled('grid-lensing-point', 6, massY)).strength([[0.85, 0.5]]))[0];

test('the lensing point source: the probe behind the mass brightens as the mass crosses the line to the source', async () => {
  // The focus follows the mass, so the probe sees it only when the mass is on the line. Sweeps at mass x 0.45 and 0.35
  // (the scene's is 0.4): 0.060 on the line, 0.018 to 0.023 at 0.05 off, 0.012 to 0.015 at 0.1 off.
  const [far, near, on] = [await pointProbe(0.6), await pointProbe(0.55), await pointProbe(0.5)];
  expect(on.components[0]).toBeGreaterThan(2.5 * near.components[0]);
  expect(near.components[0]).toBeGreaterThan(far.components[0]);
});

/** Pearson correlation of two equally long series. */
function correlation(a: readonly number[], b: readonly number[]) {
  const mean = (v: readonly number[]) => v.reduce((sum, x) => sum + x, 0) / v.length,
    [ma, mb] = [mean(a), mean(b)];
  const cov = a.reduce((sum, x, i) => sum + (x - ma) * (b[i] - mb), 0),
    va = a.reduce((sum, x) => sum + (x - ma) ** 2, 0),
    vb = b.reduce((sum, x) => sum + (x - mb) ** 2, 0);
  return cov / Math.sqrt(va * vb);
}

test('the Talbot carpet: the slits image repeats one Talbot length behind the wall and has shifted half a period at half of it', async () => {
  // d = 0.1, λ = 0.025, so the length 2d²/λ = 0.8, measured from the wall's far face at x = 0.106. The front needs
  // 3.4 s to reach it and 0.8 s to switch on. Measured: 0.93 at the full length, -0.44 at half.
  const { strength } = await settled('grid-talbot-carpet', 8),
    // The middle two periods, away from the grating's ends.
    ys = Array.from({ length: 41 }, (_, k) => 0.4 + 0.005 * k),
    row = async (x: number) => (await strength(ys.map((y) => [x, y] as const))).map((s) => s.components[0]);
  const [behind, half, talbot] = [await row(0.13), await row(0.506), await row(0.906)];
  expect(correlation(behind, talbot)).toBeGreaterThan(0.7);
  // At half the length the image sits half a period over, so it no longer matches the slits' image.
  expect(correlation(behind, half)).toBeLessThan(0.1);
}, 60_000);

const mean = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

test('stadium scars: after 30 s the average density along the bouncing-ball orbit is over 1.5 times the stadium mean', async () => {
  const scene = createFieldScene('quantum-scars'),
    canvas = window.document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  window.document.body.append(canvas);
  const session = new FieldSession(canvas, {});
  sessions.push(session);
  await session.ready;
  let commit: FieldSessionCommit = await session.replace(scene.document, scene.workspace, false);
  for (let t = 0; t < 30; t += 0.5) {
    commit = await session.advance(0.5);
  }
  const descriptor = commit.outputs.find(
    (item) => item.descriptor.ref.object === 'quantum-scars-grid' && item.descriptor.ref.output === 'density',
  )!.descriptor;
  const average = async (points: readonly (readonly [number, number])[]) => {
    const observed = await session.observe(
      {
        view: 0,
        kind: 'samples',
        output: descriptor.ref,
        latticeId: descriptor.lattice.id,
        policyRevision: 0,
        geometryRevision: 0,
        points,
      },
      commit.generation.document,
    );
    if (observed.kind !== 'samples') {
      throw Error('Missing samples');
    }
    return observed.samples.map(({ components }) => components[0]);
  };
  // The orbit: x = 0.5, down the straight section; the mean: a grid of points through the stadium's inside.
  const orbit = Array.from({ length: 9 }, (_, k) => [0.5, 0.3 + 0.05 * k] as const),
    inside = [] as (readonly [number, number])[];
  for (let x = 0.1; x < 0.9; x += 0.04) {
    for (let y = 0.26; y < 0.75; y += 0.04) {
      if (Math.hypot(x - Math.min(Math.max(x, 0.3), 0.7), y - 0.5) < 0.24) {
        inside.push([x, y]);
      }
    }
  }
  const onOrbit = mean(await average(orbit)),
    overall = mean(await average(inside));
  console.info(
    `stadium scars: ${inside.length} points, orbit ${onOrbit.toExponential(3)}, mean ${overall.toExponential(3)}, ratio ${(onOrbit / overall).toFixed(2)}`,
  );
  expect(onOrbit / overall).toBeGreaterThan(1.5);
  // Along the whole orbit, from wall to wall: a packet that stayed in the middle would not light its ends.
  const along = await average(orbit);
  expect(Math.min(...along) / Math.max(...along)).toBeGreaterThan(0.6);
}, 120_000);

test('Aharonov-Bohm double slit: half a flux quantum changes the pattern behind the slits, the disc alone only a little', async () => {
  const column = async (id: 'quantum-double-slit' | 'quantum-flux-slit', flux: number) => {
    const scene = createFieldScene(id),
      canvas = window.document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    window.document.body.append(canvas);
    const session = new FieldSession(canvas, {});
    sessions.push(session);
    await session.ready;
    const grid = scene.document.root.children
        .flatMap((branch) => (branch.kind === 'group' ? branch.children : [branch]))
        .find((node) => node.id === `${id}-grid`) as GridFieldObject,
      document = JSON.parse(
        JSON.stringify(scene.document).replaceAll(`"flux":${grid.grid.params.flux}`, `"flux":${flux}`),
      ),
      commit = await session.replace(document, scene.workspace, false);
    let latest = commit;
    for (let t = 0; t < 4.5; t += 0.5) {
      latest = await session.advance(0.5);
    }
    const descriptor = latest.outputs.find(
      (item) => item.descriptor.ref.object === `${id}-grid` && item.descriptor.ref.output === 'amplitude',
    )!.descriptor;
    const observed = await session.observe(
      {
        view: 0,
        kind: 'samples',
        output: descriptor.ref,
        latticeId: descriptor.lattice.id,
        policyRevision: 0,
        geometryRevision: 0,
        points: [
          ...Array.from({ length: 160 }, (_, k) => [0.75, 0.3 + 0.4 * (k / 159)] as const),
          // Two points a cell and a half either side of the cut.
          [0.75, 0.494],
          [0.75, 0.506],
        ],
      },
      latest.generation.document,
    );
    if (observed.kind !== 'samples') {
      throw Error('Missing samples');
    }
    const psi = observed.samples.map(({ components }) => components),
      [above, below] = psi.slice(160);
    return Object.assign(
      psi.slice(0, 160).map((c) => c[0] ** 2 + c[1] ** 2),
      // The phase of ψ above the cut against ψ below it, as (cos, sin): (1, 0) for a smooth ψ.
      {
        seam: [
          (above[0] * below[0] + above[1] * below[1]) / Math.hypot(...above) / Math.hypot(...below),
          (above[1] * below[0] - above[0] * below[1]) / Math.hypot(...above) / Math.hypot(...below),
        ],
      },
    );
  };
  const [plain, turned, back, quarter] = [
    await column('quantum-double-slit', 0),
    await column('quantum-flux-slit', 0.5),
    await column('quantum-flux-slit', 0),
    await column('quantum-flux-slit', 0.25),
  ];
  const difference = (a: number[], b: number[]) =>
    Math.sqrt(mean(a.map((value, k) => (value - b[k]) ** 2))) / Math.sqrt(mean(a.map((value) => value ** 2)));
  console.info(
    `flux slit: half-quantum vs plain ${difference(turned, plain).toFixed(3)}, flux 0 vs plain ${difference(back, plain).toFixed(3)}`,
  );
  console.info(
    `psi above against below the cut (cos, sin): flux 0 ${back.seam.map((v) => v.toFixed(2))}, flux 0.25 ${quarter.seam.map((v) => v.toFixed(2))}, flux 0.5 ${turned.seam.map((v) => v.toFixed(2))}`,
  );
  expect(difference(turned, back)).toBeGreaterThan(0.3);
  // The gauge's seam: ψ above the cut leads ψ below it by θ = π/2 at a quarter quantum (the tap above reading below gets
  // e^(+iθ)); at half a quantum the midline is a node, so only the quarter quantum is read.
  expect(back.seam[0]).toBeGreaterThan(0.9);
  expect(quarter.seam[1]).toBeGreaterThan(0.7);
  // With the flux off the scene is the double slit's but for the solenoid disc in the pier (0.15 measured).
  expect(difference(back, plain)).toBeLessThan(0.3);
}, 300_000);
