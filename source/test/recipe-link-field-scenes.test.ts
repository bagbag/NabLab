import { expect, test } from 'vite-plus/test';

import { decodeFieldRecipe, encodeFieldRecipe } from '../model/field-recipe';
import { createCoherentOrbitalScene, createFlowVortexScene } from '../model/field-scenes';
import { validateMainWorkspaceBindings } from '../model/field-workspace';
import {
  createFieldRecipeLink,
  decodeExplorerRecipeFragment,
  maxRecipeFragmentLength,
} from '../model/recipe-link';

const scenes = [
  ['Flow', () => createFlowVortexScene(987)],
  ['orbital', () => createCoherentOrbitalScene()],
] as const;

for (const [name, create] of scenes) {
  test(`${name} recipe survives a share link and a file, and fits the link limit`, () => {
    const scene = create();
    const link = new URL(createFieldRecipeLink('https://example.test/app/', scene.document, scene.workspace));
    expect(link.hash.length).toBeLessThanOrEqual(maxRecipeFragmentLength);
    const fromLink = decodeExplorerRecipeFragment(link.hash);
    if (fromLink?.kind !== 'field-v2') {
      throw Error('Link did not decode as a V2 recipe');
    }
    const fromFile = decodeFieldRecipe(encodeFieldRecipe(scene.document, scene.workspace));
    for (const decoded of [fromLink, fromFile]) {
      expect(decoded.document).toEqual(scene.document);
      expect(decoded.workspace).toEqual(scene.workspace);
      expect(decoded.customCode).toEqual([]);
      validateMainWorkspaceBindings(decoded.document, decoded.workspace);
    }
  });
}
