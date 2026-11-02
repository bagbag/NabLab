import { defineConfig } from 'vitest/config';
import { playwright } from '@vitest/browser-playwright';

export default defineConfig({
  server: { host: '127.0.0.1' },
  test: {
    maxWorkers: 4,
    attachmentsDir: '.scratch/explorer/test-results/attachments',
    projects: [
      {
        test: {
          name: 'unit',
          environment: 'node',
          include: ['source/test/*.test.mjs'],
        },
      },
      {
        // GUI integration uses the delivered HTML and worker assets without dev transforms.
        publicDir: 'dist',
        test: {
          name: 'browser',
          include: ['source/test/browser/*.test.ts'],
          browser: {
            enabled: true,
            headless: true,
            provider: playwright(),
            instances: [
              // The shell uses SwiftShader on this host; full Chromium exercises the real GPU.
              { browser: 'chromium', provider: playwright({ launchOptions: { channel: 'chromium' } }) },
              { browser: 'firefox' },
            ],
          },
        },
      },
    ],
  },
});
