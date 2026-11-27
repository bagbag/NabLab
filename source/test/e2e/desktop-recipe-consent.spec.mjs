import { expect, test } from '@playwright/test';

test('recipes can open without enabling their code or run it with approval', async ({ page }, info) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (text) => (window.copiedRecipe = text) },
    });
  });
  await page.setViewportSize({ width: 1180, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  const sceneTab = page.getByRole('tab', { name: 'Scene', exact: true });
  const scenes = page.getByRole('tabpanel', { name: 'Scene', exact: true });
  await sceneTab.click();
  await scenes.getByRole('button', { name: 'Copy link', exact: true }).click();
  const link = new URL(await page.evaluate(() => window.copiedRecipe));
  const recipe = JSON.parse(Buffer.from(link.hash.slice('#field='.length), 'base64url').toString());
  const nodes = (node) => [node, ...(node.children?.flatMap(nodes) ?? [])];
  const target = nodes(recipe.scene.root).find(
    ({ kind, producer }) => kind === 'field' && producer.kind === 'influence',
  );
  const code = '(x, y, t, softness) => 0.375';
  target.name = 'Opt-in sample';
  target.producer = { ...target.producer, formula: 'custom', code };
  recipe.workspace.modes.living.views[0].subject = { object: target.id, output: 'value' };
  const stage = () =>
    scenes.getByLabel('Recipe JSON file').setInputFiles({
      name: 'code-sample.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(recipe)),
    });
  const run = scenes.getByRole('button', { name: 'Run it and open', exact: true });
  const openInert = scenes.getByRole('button', { name: 'Open without code', exact: true });
  const inspection = async () => {
    await page.getByRole('tab', { name: 'Objects', exact: true }).click();
    const tree = page.getByRole('tree', { name: 'Scene objects', exact: true });
    await expect(tree.getByRole('treeitem', { name: 'Source 2', exact: true })).toBeVisible();
    const source = tree.getByRole('treeitem', { name: 'Opt-in sample', exact: true });
    await source.click();
    await expect(page.getByRole('textbox', { name: 'JavaScript source' })).toHaveValue(code);
    return source.getByRole('switch', { name: 'Enable Opt-in sample' });
  };

  await stage();
  await expect(scenes.getByText(code, { exact: true })).toBeVisible();
  await expect(run).toBeDisabled();
  await page.screenshot({ path: info.outputPath('recipe-consent-1180.png') });
  await openInert.click();
  const inactive = await inspection();
  await expect(inactive).toHaveAttribute('aria-checked', 'false');
  await expect(page.getByText('This code needs your approval before it can run.')).toBeVisible();
  await expect(page.locator('canvas.explorer-morph')).toBeHidden();

  await page.setViewportSize({ width: 1440, height: 900 });
  await sceneTab.click();
  await stage();
  await expect(run).toBeDisabled();
  await scenes.getByRole('checkbox', { name: /reviewed this code/ }).check();
  await expect(run).toBeEnabled();
  await page.screenshot({ path: info.outputPath('recipe-consent-1440.png') });
  await run.click();
  const active = await inspection();
  await expect(active).toHaveAttribute('aria-checked', 'true', { timeout: 15_000 });
  await expect(page.getByText('This code needs your approval before it can run.')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Threshold', exact: true })).toContainText('0.38');
});
