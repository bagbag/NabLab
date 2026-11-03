import type { FieldDocument } from './field-document';
import { decodeExplorerRecipe, encodeFieldRecipe } from './field-recipe';
import type { MainWorkspace } from './field-workspace';
import {
  decodeScalarRecipe,
  encodeScalarRecipe,
  type ScalarDocument,
  type ScalarWorkspace,
} from './scalar-document';

const prefix = '#field=';
// Larger authored grids/code remain portable as JSON files rather than unwieldy URLs.
export const maxRecipeFragmentLength = 64 * 1024;
const tooLarge = () => new Error('Recipe is too large for a share link; use Save JSON instead.');

export function createRecipeLink(
  base: string,
  document: ScalarDocument,
  workspace?: ScalarWorkspace,
): string {
  return createLink(base, encodeScalarRecipe(document, workspace));
}

export function createFieldRecipeLink(
  base: string,
  document: FieldDocument,
  workspace: MainWorkspace,
): string {
  return createLink(base, encodeFieldRecipe(document, workspace));
}

function createLink(base: string, text: string): string {
  const bytes = new TextEncoder().encode(text);
  if (prefix.length + Math.ceil((bytes.length * 4) / 3) > maxRecipeFragmentLength) {
    throw tooLarge();
  }
  const binary = Array.from(bytes, (byte) => String.fromCharCode(byte)).join('');
  const encoded = btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const url = new URL(base);
  url.hash = prefix + encoded;
  return url.href;
}

export function decodeRecipeFragment(hash: string): ReturnType<typeof decodeScalarRecipe> | null {
  const text = decodeFragmentText(hash);
  return text === null ? null : decodeScalarRecipe(text);
}

export function decodeExplorerRecipeFragment(hash: string): ReturnType<typeof decodeExplorerRecipe> | null {
  const text = decodeFragmentText(hash);
  return text === null ? null : decodeExplorerRecipe(text);
}

function decodeFragmentText(hash: string): string | null {
  if (!hash.startsWith(prefix)) {
    return null;
  }
  if (hash.length > maxRecipeFragmentLength) {
    throw tooLarge();
  }
  const encoded = hash.slice(prefix.length);
  if (!/^[A-Za-z0-9_-]+$/.test(encoded) || encoded.length % 4 === 1) {
    throw new Error('Invalid recipe link encoding.');
  }
  const binary = atob(encoded.replace(/-/g, '+').replace(/_/g, '/'));
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}
