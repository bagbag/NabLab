import type { FieldDocument } from './field-document';
import { decodeFieldRecipe, encodeFieldRecipe, type DecodedFieldRecipe } from './field-recipe';
import type { MainWorkspace } from './field-workspace';

const prefix = '#field=';
// Larger authored grids remain portable as JSON files rather than unwieldy URLs.
export const maxRecipeFragmentLength = 64 * 1024;
const tooLarge = () => new Error('Recipe is too large for a share link; use Save JSON instead.');

export async function createFieldRecipeLink(
  base: string,
  document: FieldDocument,
  workspace: MainWorkspace,
): Promise<string> {
  const url = new URL(base);
  url.hash = await createRecipeFragment(document, workspace);
  return url.href;
}

/** `#field=` and the deflated recipe in base64url. */
export async function createRecipeFragment(document: FieldDocument, workspace: MainWorkspace) {
  const bytes = await transform(
    new TextEncoder().encode(encodeFieldRecipe(document, workspace)),
    new CompressionStream('deflate-raw'),
  );
  if (prefix.length + Math.ceil((bytes.length * 4) / 3) > maxRecipeFragmentLength) {
    throw tooLarge();
  }
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return prefix + btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function decodeExplorerRecipeFragment(hash: string): Promise<DecodedFieldRecipe | null> {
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
  let inflated: Uint8Array;
  try {
    inflated = await transform(bytes, new DecompressionStream('deflate-raw'));
  } catch {
    throw new Error('Invalid recipe link encoding.');
  }
  return decodeFieldRecipe(new TextDecoder('utf-8', { fatal: true }).decode(inflated));
}

async function transform(bytes: Uint8Array<ArrayBuffer>, stream: CompressionStream | DecompressionStream) {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
}
