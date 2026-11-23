import { expect, test } from 'vite-plus/test';

import { descendants, outputChoices } from '../app/output-choices';
import { colorScaleOf, layerReason, type FieldDraw, type Layer } from '../looks';
import { fieldOutputUnits } from '../model/field-document';
import { pivotsAtZero, type FieldRef } from '../model/field-output';
import { decodeFieldRecipe, encodeFieldRecipe } from '../model/field-recipe';
import { createFieldScene } from '../model/field-scenes';
import { activeViews, withSelectedOutput } from '../model/field-workspace';

const velocity = (kind: 'magnitude' | 'divergence' | 'curl'): FieldRef => ({
  object: 'flow',
  output: 'velocity',
  derive: [{ op: kind }],
});

test('a Flow lists its divergence and curl beside speed', () => {
  const scene = createFieldScene('field-vortex');
  const labels = outputChoices(descendants(scene.document.root)).map((choice) => choice.label);
  expect(labels).toEqual(expect.arrayContaining([expect.stringMatching(/ · speed$/)]));
  expect(labels.filter((label) => / · (divergence|curl)$/.test(label))).toHaveLength(2);
});

test('outputs signed about zero pivot at zero; speed and density do not', () => {
  expect(pivotsAtZero(velocity('divergence'))).toBe(true);
  expect(pivotsAtZero(velocity('curl'))).toBe(true);
  expect(
    pivotsAtZero({
      object: 'wave',
      output: 'amplitude',
      derive: [{ op: 'signed-amplitude', referencePhase: 0 }],
    }),
  ).toBe(true);
  expect(pivotsAtZero(velocity('magnitude'))).toBe(false);
  expect(pivotsAtZero({ object: 'wave', output: 'density' })).toBe(false);
});

test('a curl view keeps its palette and its recipe round-trips', () => {
  const scene = createFieldScene('field-vortex');
  const curl = outputChoices(descendants(scene.document.root)).find((choice) =>
    choice.label.endsWith(' · curl'),
  )!.output;
  const [view] = activeViews(scene.workspace);
  const workspace = withSelectedOutput(scene.workspace, [view.id], curl);
  const [after] = activeViews(workspace);
  expect(after.subject).toEqual(curl);
  expect(colorScaleOf(view.look).palette).not.toBe('berlin');
  expect(colorScaleOf(after.look).palette).toBe(colorScaleOf(view.look).palette);
  expect(after.lookId).toBe(view.lookId);
  const decoded = decodeFieldRecipe(encodeFieldRecipe(scene.document, workspace));
  expect(decoded.workspace).toEqual(workspace);
  expect(activeViews(decoded.workspace)[0].subject).toEqual(curl);
});

test('a grid lists speed, divergence and curl for its Flow output only, and each has units', () => {
  const scene = createFieldScene('grid-lbm-wind-tunnel');
  const grid = descendants(scene.document.root).find((node) => node.kind === 'grid')!;
  const choices = outputChoices([grid]);
  expect(choices.slice(0, 4).map((choice) => choice.label.slice(grid.name.length))).toEqual([
    ' · Velocity',
    ' · Velocity · speed',
    ' · Velocity · divergence',
    ' · Velocity · curl',
  ]);
  // Readings come only with the Flow; the row's scalar outputs stay as they are.
  expect(choices.filter((choice) => / · (speed|divergence|curl)$/.test(choice.label))).toHaveLength(3);
  const nodes = new Map(descendants(scene.document.root).map((node) => [node.id, node]));
  expect(choices.slice(1, 4).map((choice) => fieldOutputUnits(nodes, choice.output))).toEqual([
    'world/scene-second',
    '1/scene-second',
    '1/scene-second',
  ]);
});

test('a Flow accepts only the direction drawing, and a scalar accepts every one', () => {
  const flow: FieldRef = { object: 'flow', output: 'velocity', meaning: 'velocity' };
  const draws = ['palette', 'threshold-fill', 'source-colors', 'wave-phase', 'cyclic'] as const;
  // A cycle draws an angle: a Flow's direction, a scalar's slope direction.
  const field = (draw: FieldDraw, derive: readonly { op: 'gradient' | 'direction' }[]): Layer => ({
    kind: 'field',
    draw,
    ...(draw === 'cyclic' ? { quantity: { from: 'view', derive } } : {}),
  });
  const drawn = (subject: FieldRef, derive: readonly { op: 'gradient' | 'direction' }[]) =>
    draws.filter((draw) => layerReason(field(draw, derive), subject) === undefined);
  expect(drawn(flow, [{ op: 'direction' }])).toEqual(['cyclic']);
  expect(layerReason(field('palette', []), flow)).toMatch(/speed, divergence or curl/);
  // A complex subject under a raw scalar Look names the reading that would draw (fitLook picks it on apply, Q4).
  expect(layerReason(field('palette', []), { object: 'orbital', output: 'amplitude' })).toMatch(
    /its density on the layer's quantity chip/,
  );
  expect(drawn(velocity('magnitude'), [{ op: 'gradient' }, { op: 'direction' }])).toEqual([...draws]);
});
