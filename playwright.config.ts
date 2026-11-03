import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './source/test/e2e',
  // Targets the retired GPU preview page, which is no longer built; removed along with it.
  testIgnore: 'property-controls.spec.mjs',
  workers: 2,
  webServer: {
    command: 'pnpm exec vp preview --host 127.0.0.1 --port 4173 --strictPort --base /field-explorer/',
    url: 'http://127.0.0.1:4173/field-explorer/',
    reuseExistingServer: false,
  },
  use: {
    headless: true,
    baseURL: 'http://127.0.0.1:4173/field-explorer/',
    viewport: { width: 1280, height: 900 },
  },
  projects: [
    { name: 'chromium', use: { browserName: 'chromium', channel: 'chromium' } },
    { name: 'firefox', use: { browserName: 'firefox', headless: false } },
  ],
});
