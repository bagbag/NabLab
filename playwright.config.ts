import { defineConfig } from '@playwright/test';

const env = (
  globalThis as typeof globalThis & {
    process?: { env?: Record<string, string | undefined> };
  }
).process?.env;
const artifactsRoot = env?.FX_BROWSER_ARTIFACTS_DIR;
if (!artifactsRoot) {
  throw new Error('Run Playwright through pnpm test:e2e to route artifacts to scratch.');
}

/** Each run at the same time has its own port (tooling/browser-run.sh). */
const site = `http://127.0.0.1:${env?.FX_BROWSER_PORT}/NabLab/`;

export default defineConfig({
  testDir: './source/test/e2e',
  outputDir: `${artifactsRoot}/playwright`,
  // The same GPU lock the vitest browser runs take; its teardown is the function it returns.
  globalSetup: './source/test/browser/gpu-lock.setup.mjs',
  workers: 2,
  webServer: {
    command: `pnpm exec vp preview --host 127.0.0.1 --port ${env?.FX_BROWSER_PORT} --strictPort --base /NabLab/`,
    url: site,
    reuseExistingServer: false,
  },
  use: {
    headless: true,
    baseURL: site,
    viewport: { width: 1280, height: 900 },
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium', channel: 'chromium' } }],
});
