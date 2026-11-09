import { expect, test } from 'vite-plus/test';

import { descendants, outputChoices } from '../app/output-choices';
import { pivotsAtZero, type FieldRef } from '../model/field-output';
import { decodeFieldRecipe, encodeFieldRecipe } from '../model/field-recipe';
import { createFieldScene } from '../model/field-scenes';
import { activeViews, withSelectedOutput } from '../model/field-workspace';

const velocity = (kind: 'magnitude' | 'divergence' | 'curl'): FieldRef => ({
  object: 'flow',
  kind: 'scalar',
  output: 'velocity',
  projection: { kind },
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
      kind: 'scalar',
      output: 'amplitude',
      projection: { kind: 'signed-amplitude', referencePhase: 0 },
    }),
  ).toBe(true);
  expect(pivotsAtZero(velocity('magnitude'))).toBe(false);
  expect(pivotsAtZero({ object: 'wave', kind: 'scalar', output: 'density' })).toBe(false);
});

test('a curl view keeps its palette and its recipe round-trips', () => {
  const scene = createFieldScene('field-vortex');
  const curl = outputChoices(descendants(scene.document.root)).find((choice) =>
    choice.label.endsWith(' · curl'),
  )!.output;
  const [view] = activeViews(scene.workspace);
  const workspace = withSelectedOutput(scene.workspace, [view.id], curl);
  const [after] = activeViews(workspace);
  expect(after.binding.output).toEqual(curl);
  expect(view.look.palette).not.toBe('berlin');
  expect(after.look.palette).toBe(view.look.palette);
  expect(after.lookId).toBe(view.lookId);
  const decoded = decodeFieldRecipe(encodeFieldRecipe(scene.document, workspace));
  expect(decoded.workspace).toEqual(workspace);
  expect(activeViews(decoded.workspace)[0].binding.output).toEqual(curl);
});
