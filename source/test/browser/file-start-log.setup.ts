// A stalled run prints finished files only; this names the file that started last. The line after each test tells
// tooling/browser-run.sh, which stops a run that prints nothing, that a long file goes on.
import { afterEach, beforeAll, expect } from 'vitest';

beforeAll(() => {
  console.log(`[file-start] ${new Date().toISOString()} ${expect.getState().testPath}`);
});
afterEach(() => {
  console.log(`[test-end] ${new Date().toISOString()} ${expect.getState().currentTestName}`);
});
