import { expect, test } from 'vite-plus/test';

import { initialMainRecipe } from '../app/main-controller';
import { defaultSliceRate, sliceRateOf } from '../model/field-document';
import { applyFieldEdits } from '../model/field-edits';
import { decodeFieldRecipe, encodeFieldRecipe } from '../model/field-recipe';

test('a recipe keeps the slice rate, and one without it opens at the default', () => {
  const { document, workspace } = initialMainRecipe('droplets');
  expect(sliceRateOf(document)).toBe(defaultSliceRate);
  const text = encodeFieldRecipe({ ...document, sliceRate: 960 }, workspace);
  expect(sliceRateOf(decodeFieldRecipe(text).document)).toBe(960);
  const plain = encodeFieldRecipe(document, workspace);
  expect(JSON.parse(plain).scene).not.toHaveProperty('sliceRate');
  expect(sliceRateOf(decodeFieldRecipe(plain).document)).toBe(defaultSliceRate);
  for (const sliceRate of [0, 2.5, 10_001]) {
    expect(() =>
      decodeFieldRecipe(
        JSON.stringify({ ...JSON.parse(plain), scene: { ...JSON.parse(plain).scene, sliceRate } }),
      ),
    ).toThrow();
  }
});

test('set-slice-rate stores the default as absent and its inverse restores the document', () => {
  const { document } = initialMainRecipe('droplets');
  const set = applyFieldEdits(document, [{ kind: 'set-slice-rate', rate: 60 }]);
  expect(set.document.sliceRate).toBe(60);
  expect(set.document.root).toBe(document.root);
  expect(set.inverse).toEqual([{ kind: 'set-slice-rate', rate: defaultSliceRate }]);
  const back = applyFieldEdits(set.document, set.inverse).document;
  expect(back).not.toHaveProperty('sliceRate');
  expect(back).toEqual(document);
  expect(applyFieldEdits(set.document, [{ kind: 'set-slice-rate', rate: 60 }]).document).toBe(set.document);
  expect(() => applyFieldEdits(document, [{ kind: 'set-slice-rate', rate: 0.5 }])).toThrow();
});

test('a recipe keeps Bz and Mass, defaults absent values and refuses invalid Coulomb and Gravity settings', () => {
  const { document, workspace } = initialMainRecipe('cyclotron');
  // The scene sits in a wrapper group beside the workspace's own members.
  const settingsOf = (json: any): { bz?: number; mass?: number } =>
    json.scene.root.children[1].children[0].memberMotion.settings;
  const bzOf = (text: string) => settingsOf(JSON.parse(text)).bz;
  const text = encodeFieldRecipe(document, workspace);
  expect(bzOf(text)).toBe(2.1213203435596424);
  expect(bzOf(encodeFieldRecipe(decodeFieldRecipe(text).document, workspace))).toBe(2.1213203435596424);
  const withMass = JSON.parse(text);
  settingsOf(withMass).mass = 0.2;
  const massText = JSON.stringify(withMass);
  expect(
    settingsOf(JSON.parse(encodeFieldRecipe(decodeFieldRecipe(massText).document, workspace))).mass,
  ).toBe(0.2);
  const withBz = (bz: number | undefined) => {
    const json = JSON.parse(text);
    const settings = settingsOf(json);
    if (bz === undefined) {
      delete settings.bz;
    } else {
      settings.bz = bz;
    }
    return JSON.stringify(json);
  };
  expect(bzOf(encodeFieldRecipe(decodeFieldRecipe(withBz(undefined)).document, workspace))).toBeUndefined();
  for (const bz of [3.5, -4, Number.NaN]) {
    expect(() => decodeFieldRecipe(withBz(bz))).toThrow();
  }
  const invalidGravity = JSON.parse(text),
    gravityMember = invalidGravity.scene.root.children[1].children[0].memberMotion;
  gravityMember.mode = 'gravity';
  const gravitySettings = gravityMember.settings;
  gravitySettings.bz = 0;
  expect(() => decodeFieldRecipe(JSON.stringify(invalidGravity))).toThrow(/Bz/);
});
