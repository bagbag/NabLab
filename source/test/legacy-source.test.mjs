import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { runInNewContext } from 'node:vm';

import { expect, test, vi } from 'vite-plus/test';

import { readLegacySource } from './legacy-source.mjs';

vi.mock('node:fs', () => ({ readFileSync: vi.fn() }));

test('legacy private-binding fixture accepts formatted static imports without changing executable code', () => {
  const body =
    "const label = 'import stays in a string';\nconst load = () => import('./later.ts');\nexport const result = 7;\n";
  vi.mocked(readFileSync).mockReturnValue(
    "import {\n  one,\n  two,\n} from './dependency.ts';\n" +
      "import type {\n  Shape,\n} from './types.ts';\n" +
      "import Worker from './worker.ts?worker';\n" +
      body,
  );
  expect(readLegacySource(new URL('../composition.ts', import.meta.url))).toBe(
    body.replace('export const', 'const'),
  );
});

test('legacy fixture loader retains its restricted source inventory', () => {
  expect(() => readLegacySource(new URL('../other.ts', import.meta.url))).toThrow(
    'Unsupported legacy fixture source',
  );
});

test('legacy fixture loads actual formatted composition and colors into a shared VM scope', async () => {
  const actualFs = await vi.importActual('node:fs');
  vi.mocked(readFileSync).mockImplementation(actualFs.readFileSync);
  try {
    const source = ['field.ts', 'composition.ts', 'colors.ts']
      .map((name) => readLegacySource(new URL('../' + name, import.meta.url)))
      .join('\n');
    const sandbox = { Uint8ClampedArray };
    const model = runInNewContext(
      stripTypeScriptTypes(source) +
        '\n({kind: sourceNode(createSources()[0]).kind, pixels: mixSourceColors([], 2)})',
      sandbox,
    );
    expect(model.kind).toBe('source');
    expect(Array.from(model.pixels.slice(0, 4))).toEqual([16, 23, 37, 255]);
    expect(Object.hasOwn(sandbox, 'sourceColorPalette')).toBe(false);
    expect(runInNewContext('sourceColorPalette[0]', sandbox)).toBe('#ff8a65');
  } finally {
    vi.mocked(readFileSync).mockReset();
  }
});
