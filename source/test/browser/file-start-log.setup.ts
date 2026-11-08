// A stalled run prints finished files only; this names the file that started last.
import { beforeAll, expect } from 'vitest';

beforeAll(() => {
  console.log(`[file-start] ${new Date().toISOString()} ${expect.getState().testPath}`);
});
