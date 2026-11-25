import { readFileSync } from 'node:fs';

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
