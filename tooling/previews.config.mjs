import base from '../playwright.config.ts';

/**
 * Takes the scene browser's pictures: started by tooling/previews.sh, not part of the e2e tests. Its port is that of
 * their configuration, from FX_BROWSER_PORT.
 */
export default {
  ...base,
  testDir: '.',
  testMatch: 'previews.spec.mjs',
  globalSetup: '../source/test/browser/gpu-lock.setup.mjs',
  webServer: { ...base.webServer, cwd: `${import.meta.dirname}/..` },
  fullyParallel: true,
  workers: 3,
};
