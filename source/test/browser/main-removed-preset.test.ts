import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { withViewLook } from '../../model/field-workspace';

let host: HTMLDivElement | undefined;
let mounted: ReturnType<typeof mountMainExplorer> | undefined;
afterEach(() => {
  mounted?.dispose();
  host?.remove();
  mounted = undefined;
  host = undefined;
});

test('a saved scene naming a removed preset mounts with a Custom look and its settings', async () => {
  await page.viewport(1366, 768);
  const initial = initialMainRecipe();
  const look = { ...initial.workspace.modes.living.views[0].look, bloom: true, bloomLine: 22 };
  initial.workspace = withViewLook(initial.workspace, [0], look, 'art-neon');
  host = document.createElement('div');
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  await mounted.controller.ready;
  const select = [...host.querySelectorAll<HTMLSelectElement>('select')].find((item) =>
    [...item.options].some((option) => option.value === 'art-neon'),
  )!;
  expect(select.selectedOptions[0]!.textContent).toBe('Custom look');
  expect(mounted.controller.workspace.value.modes.living.views[0].look).toMatchObject({
    bloom: true,
    bloomLine: 22,
  });
});
