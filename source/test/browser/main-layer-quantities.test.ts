import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { descendants, outputChoices } from '../../app/output-choices';
import { fieldRefKey } from '../../model/field-output';
import { drawnScalars } from '../../model/field-workspace';
import { kindOf } from '../../model/quantity';

let host: HTMLDivElement | undefined;
let mounted: ReturnType<typeof mountMainExplorer> | undefined;
afterEach(() => {
  mounted?.dispose();
  host?.remove();
  mounted = undefined;
  host = undefined;
});

test('each layer on another output is evaluated with its own Auto range, the art reading two roots', async () => {
  await page.viewport(900, 700);
  const initial = initialMainRecipe('droplets', 17);
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  host = document.createElement('div');
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const c = mounted.controller;
  await c.ready;
  await expect.poll(() => c.presentedScene(0) !== undefined).toBe(true);
  const view = c.workspace.value.modes.living.views[0];
  const branch = c.document.value.root.children.find(
    (node) => node.id === c.workspace.value.experiments.living,
  )!;
  // Two droplets other than the shown sum: the levels read one, the point classes the other.
  const [lines, points] = outputChoices(descendants(branch))
    .map((choice) => choice.output)
    .filter((ref) => kindOf(ref) === 'scalar' && ref.object !== view.subject.object);
  c.handle({
    kind: 'look-settings',
    views: [view.id],
    changes: {
      layers: {
        field: { draw: 'palette' },
        contours: { quantity: lines, levels: { count: 6 } },
        analysis: { quantity: points, points: true },
      },
    },
  });
  const shown = () => c.workspace.value.modes.living.views[0];
  await expect.poll(() => Object.keys(drawnScalars(shown())).sort()).toEqual(['analysis', 'field', 'lines']);
  // Every quantity reports controls from its own channel: three evaluations, three Auto ranges.
  const refs = [view.subject, lines, points];
  await expect
    .poll(() => refs.every((ref) => c.getQuantityControls(view.id, ref) !== undefined), { timeout: 20_000 })
    .toBe(true);
  const ranges = refs.map((ref) => JSON.stringify(c.getQuantityControls(view.id, ref)!.statistics.max));
  expect(new Set(ranges).size).toBeGreaterThan(1);
  expect(new Set(refs.map(fieldRefKey)).size).toBe(3);
  expect(c.error.value).toBe('');
});
