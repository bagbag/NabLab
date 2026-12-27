import { expect, test } from 'vite-plus/test';

import { buildingJoints, buildingLinks, buildingPieces } from '../model/building';
import { createFieldScene } from '../model/field-scenes';
import { tiltedView, tiltEye } from '../model/view-tilt';
import { createViewTransform, viewCssToWorld } from '../model/view-transform';
import { buildingEye } from '../runtime/field-building';

test('every piece holds on to others, none to more than the solver has room for, and no two share a place', () => {
  const pieces = buildingPieces(),
    joints = buildingJoints(pieces),
    holds = pieces.map(() => 0);
  joints.forEach(({ a, b }) => {
    holds[a]++;
    holds[b]++;
  });
  expect(pieces).toHaveLength(2282);
  expect(joints).toHaveLength(4232);
  // The ground floor's slab lies fixed.
  expect(Math.min(...holds.filter((_, i) => pieces[i].storey >= 0))).toBeGreaterThan(0);
  expect(Math.max(...holds)).toBeLessThanOrEqual(buildingLinks);
  const inside = pieces.some((a, i) =>
    pieces
      .slice(i + 1)
      .some((b) => a.at.every((x, k) => Math.abs(x - b.at[k]) < a.half[k] + b.half[k] - 0.16)),
  );
  expect(inside).toBe(false);
});

test('a click on what the picture shows of the house is a ray through that place, tilted and flat', () => {
  const { camera } = createFieldScene('building-fall').workspace,
    raster = { width: 1440, height: 900, cssWidth: 1440, cssHeight: 900 };
  for (const tilt of [camera.tilt, { ...camera.tilt!, turn: -2.1, pitch: 0.7 }, undefined]) {
    const view = createViewTransform({ ...camera, tilt }, raster),
      // A node to each metre of 90 by 54.
      node = 1 / 90,
      { matrix } = buildingEye(view, {
        origin: { x: 0.5 - 44.5 * node, y: 0.5 - 26.5 * node },
        column: { x: node, y: 0 },
        row: { x: 0, y: node },
        nodes: [90, 54],
      }),
      place = [2, 4.5, 13],
      [across, up] = [0, 1].map((k) =>
        place.reduce((sum, x, i) => sum + matrix[4 * i + k] * x, matrix[12 + k]),
      ),
      ground = viewCssToWorld(tiltedView(view), { x: 720 * (1 + across), y: 450 * (1 - up) }),
      eye = tilt ? tiltEye(tilt) : [0, 0, 1];
    expect(90 * (ground.x - 0.5) + (eye[0] / eye[2]) * place[2]).toBeCloseTo(place[0], 6);
    expect(90 * (ground.y - 0.5) + (eye[1] / eye[2]) * place[2]).toBeCloseTo(place[1], 6);
  }
});
