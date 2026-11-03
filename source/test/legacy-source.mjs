import { readFileSync } from 'node:fs';

// Controller/private-binding instrumentation still needs a shared VM lexical scope.
// Keep this adapter restricted to the existing fixtures while that controller migrates.
const fixtureModules = new Set([
  'field.ts',
  'composition.ts',
  'sampler.ts',
  'field-worker.ts',
  'palettes.ts',
  'visuals.ts',
  'ranges.ts',
  'auto-threshold.ts',
  'colors.ts',
  'scenes.ts',
  'looks.ts',
  'main.ts',
]);
export function readLegacySource(url) {
  if (!(url instanceof URL) || !fixtureModules.has(url.pathname.split('/').at(-1))) {
    throw new Error('Unsupported legacy fixture source');
  }
  return readFileSync(url, 'utf8')
    .replace(/^import\s+(?:type\s+)?[^;]*?\s+from\s+(['"])[^'"\r\n]+\1;[ \t]*(?:\r?\n|$)/gm, '')
    .replace(/^export (?=(?:type|interface|const|let|function|class)\b)/gm, '');
}
