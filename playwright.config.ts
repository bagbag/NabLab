import { defineConfig } from '@playwright/test';

const artifactsRoot = (
  globalThis as typeof globalThis & {
    process?: { env?: Record<string, string | undefined> };
  }
).process?.env?.FX_BROWSER_ARTIFACTS_DIR;
if (!artifactsRoot) {
  throw new Error('Run Playwright through pnpm test:e2e to route artifacts to scratch.');
}

export default defineConfig({
  testDir: './source/test/e2e',
  outputDir: `${artifactsRoot}/playwright`,
  // The same GPU lock the vitest browser runs take; its teardown is the function it returns.
  globalSetup: './source/test/browser/gpu-lock.setup.mjs',
  workers: 2,
  webServer: {
    command: 'pnpm exec vp preview --host 127.0.0.1 --port 4173 --strictPort --base /NabLab/',
    url: 'http://127.0.0.1:4173/NabLab/',
    reuseExistingServer: false,
  },
  use: {
    headless: true,
    baseURL: 'http://127.0.0.1:4173/NabLab/',
    viewport: { width: 1280, height: 900 },
  },
  projects: [
    { name: 'chromium', use: { browserName: 'chromium', channel: 'chromium' } },
    { name: 'firefox', use: { browserName: 'firefox', headless: false } },
  ],
});
