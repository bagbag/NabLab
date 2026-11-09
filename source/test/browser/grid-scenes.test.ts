// The wave-grid scenes in a real session: the double slit's wall blocks and its two slits interfere, and the glass
// lens focuses, which shows the lens group's gain reaches the unscaled index role (fx-rm0ag R2).
import { afterEach, expect, test } from 'vite-plus/test';

import type { GridFieldObject } from '../../model/field-document';
import { createFieldScene } from '../../model/field-scenes';
import { FieldSession, type FieldSessionCommit } from '../../runtime/field-session';

const sessions: FieldSession[] = [];
afterEach(() => sessions.splice(0).forEach((session) => session.dispose()));

/**
 * Opens `id` showing its grid's mean-square strength, with a short averaging time so the strength settles soon after
 * the front, and runs `seconds` of scene time.
 */
async function settled(id: Parameters<typeof createFieldScene>[0], seconds: number) {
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
            binding: {
              ...view.binding,
              output: { object: gridId, kind: 'scalar', output: 'density' },
            } as typeof view.binding,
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
  return async (points: readonly (readonly [number, number])[]) => {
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
}

test('the double slit: the wall blocks the front and the slits leave a bright centre fringe beside dark ones', async () => {
  // The front leaves x = 0.08 and reaches x = 0.85 after about 3 s at c0 = 0.25, plus its 0.8 s switch-on.
  const strength = await settled('grid-double-slit', 6);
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

test('the glass lens focuses the plane front well beyond its strength in open space', async () => {
  const strength = await settled('grid-glass-lens', 6);
  const axis = await strength(Array.from({ length: 21 }, (_, k) => [0.5 + 0.025 * k, 0.5] as const)),
    [open] = await strength([[0.15, 0.5]]);
  const peak = Math.max(...axis.map((sample) => sample.components[0]));
  // Without the group's gain the index stays below 1.12 and no focus forms inside the view.
  expect(peak).toBeGreaterThan(2.5 * open.components[0]);
});

test('the lensing mass well bends the plane front into a focus on the axis behind it', async () => {
  const strength = await settled('grid-lensing', 6);
  const axis = await strength(Array.from({ length: 21 }, (_, k) => [0.55 + 0.02 * k, 0.5] as const)),
    [open] = await strength([[0.2, 0.5]]);
  // Negative group gain reaches Index (n = 1 + value); the peak is about 5 times the open front's strength.
  expect(Math.max(...axis.map((sample) => sample.components[0]))).toBeGreaterThan(2 * open.components[0]);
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
  const strength = await settled('grid-talbot-carpet', 8),
    // The middle two periods, away from the grating's ends.
    ys = Array.from({ length: 41 }, (_, k) => 0.4 + 0.005 * k),
    row = async (x: number) => (await strength(ys.map((y) => [x, y] as const))).map((s) => s.components[0]);
  const [behind, half, talbot] = [await row(0.13), await row(0.506), await row(0.906)];
  expect(correlation(behind, talbot)).toBeGreaterThan(0.7);
  // At half the length the image sits half a period over, so it no longer matches the slits' image.
  expect(correlation(behind, half)).toBeLessThan(0.1);
}, 60_000);
