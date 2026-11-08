import { defineConfig } from 'vite-plus';
import { playwright } from 'vite-plus/test/browser-playwright';

const preactJsx = { runtime: 'automatic', importSource: 'preact' } as const;
// Cross-origin isolation sharpens performance.now(): Firefox 1 ms to 0.02 ms, Chromium 0.1 ms to 0.005 ms.
// It holds because the page loads nothing from another origin.
const isolation = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

export default defineConfig({
  oxc: { jsx: preactJsx },
  root: 'source',
  base: './',
  server: { host: '127.0.0.1', headers: isolation },
  preview: { headers: isolation },
  optimizeDeps: { rolldownOptions: { transform: { jsx: preactJsx } } },
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    rolldownOptions: { input: ['source/index.html'] },
  },
  fmt: {
    ignorePatterns: [
      'dist/**',
      'versions/**',
      '.scratch/**',
      'node_modules/**',
      '.claude/worktrees/**',
      'pnpm-lock.yaml',
      'support.js',
      'Field Explorer v2.dc.html',
    ],
    printWidth: 110,
    tabWidth: 2,
    useTabs: false,
    endOfLine: 'lf',
    singleQuote: true,
    jsxSingleQuote: true,
    semi: true,
    arrowParens: 'always',
    proseWrap: 'always',
    sortImports: true,
    sortPackageJson: false,
  },
  lint: {
    ignorePatterns: ['dist/**', 'versions/**', '.scratch/**', 'node_modules/**', '.claude/worktrees/**'],
    rules: { curly: ['error', 'all'] },
    categories: {
      correctness: 'error',
      suspicious: 'warn',
      pedantic: 'off',
      perf: 'off',
      style: 'off',
      restriction: 'off',
      nursery: 'off',
    },
  },
  test: {
    maxWorkers: 4,
    attachmentsDir: '.scratch/explorer/test-results/attachments',
    projects: [
      {
        test: {
          name: 'unit',
          environment: 'node',
          include: ['test/*.test.mjs', 'test/*.test.ts'],
        },
      },
      {
        // GUI integration uses the delivered HTML and worker assets without dev transforms.
        publicDir: '../dist',
        test: {
          name: 'browser',
          include: ['test/browser/*.test.ts'],
          globalSetup: ['test/browser/gpu-lock.setup.mjs'],
          setupFiles: ['test/browser/file-start-log.setup.ts'],
          browser: {
            enabled: true,
            headless: true,
            provider: playwright(),
            instances: [
              // The shell uses SwiftShader on this host; full Chromium exercises the real GPU.
              { browser: 'chromium', provider: playwright({ launchOptions: { channel: 'chromium' } }) },
              // Headless Firefox's WebGPU blocklist hides the native adapter; test its desktop GPU profile.
              { browser: 'firefox', headless: false },
            ],
          },
        },
      },
    ],
  },
});
