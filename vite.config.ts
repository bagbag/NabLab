import { defineConfig, searchForWorkspaceRoot } from 'vite-plus';
import { playwright } from 'vite-plus/test/browser-playwright';

import { validateDesktopPresetCatalogue } from './source/model/desktop-preset-catalogue';

const runtime = (
  globalThis as typeof globalThis & {
    process?: { cwd?: () => string; env?: Record<string, string | undefined> };
  }
).process;
const artifactsRoot = runtime?.env?.FX_BROWSER_ARTIFACTS_DIR;

const preactJsx = { runtime: 'automatic', importSource: 'preact' } as const;
// Cross-origin isolation sharpens performance.now(): Firefox 1 ms to 0.02 ms, Chromium 0.1 ms to 0.005 ms.
// It holds because the page loads nothing from another origin.
const isolation = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

const frameGapTests = 'test/browser/main-live-edit-compile.test.ts';
// Built afresh for each project: Vitest writes the project's name into the instances.
const browserTest = () => ({
  include: ['test/browser/*.test.ts'],
  // A poll waits for the condition itself; a compiling GPU on a shared machine can take seconds to get there.
  expect: { poll: { timeout: 10_000 } },
  // Runs share the GPU (tooling/browser-run.sh), so a test can take several times as long as alone.
  testTimeout: 60_000,
  globalSetup: ['test/browser/gpu-lock.setup.mjs'],
  setupFiles: ['test/browser/file-start-log.setup.ts'],
  browser: {
    enabled: true,
    headless: true,
    provider: playwright(),
    instances: [
      // The shell uses SwiftShader on this host; full Chromium exercises the real GPU.
      {
        browser: 'chromium' as const,
        provider: playwright({ launchOptions: { channel: 'chromium' } }),
        ...(artifactsRoot
          ? {
              screenshotDirectory: `${artifactsRoot}/chromium/screenshots`,
              attachmentsDir: `${artifactsRoot}/chromium/attachments`,
              provide: { browserArtifactScreenshots: `${artifactsRoot}/chromium/screenshots` },
            }
          : {}),
      },
    ],
  },
});

export default defineConfig({
  plugins: [{ name: 'desktop-preset-catalogue', apply: 'build', buildStart: validateDesktopPresetCatalogue }],
  oxc: { jsx: preactJsx },
  root: 'source',
  base: './',
  server: {
    host: '127.0.0.1',
    headers: isolation,
    ...(artifactsRoot
      ? { fs: { allow: [searchForWorkspaceRoot(runtime?.cwd?.() ?? '.'), artifactsRoot] } }
      : {}),
  },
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
      'node_modules/**',
      '.claude/worktrees/**',
      '**/test-results/**',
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
    ignorePatterns: ['dist/**', 'versions/**', 'node_modules/**', '.claude/worktrees/**'],
    rules: {
      curly: ['error', 'all'],
      // That import alone makes onChange run before onInput in the whole app, and then no slider takes a click.
      'no-restricted-imports': ['error', { paths: ['preact/compat'] }],
    },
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
    attachmentsDir: artifactsRoot ? `${artifactsRoot}/attachments` : '../.vitest/attachments',
    projects: [
      {
        test: {
          name: 'unit',
          environment: 'node',
          // Some models take seconds, and several times that while other work fills the CPU.
          testTimeout: 30_000,
          include: ['test/*.test.mjs', 'test/*.test.ts'],
        },
      },
      // Code that runs on the graphics chip, without a browser.
      {
        test: {
          name: 'chip',
          environment: 'node',
          testTimeout: 60_000,
          include: ['test/chip/*.test.ts'],
          setupFiles: ['test/chip/chip.setup.mjs'],
        },
      },
      // GUI integration uses the delivered HTML and assets without dev transforms.
      {
        publicDir: '../dist',
        test: { ...browserTest(), name: 'browser', exclude: [frameGapTests] },
      },
      // Bounds the gap between drawn frames, which other files running beside it would stretch: runs alone, after them.
      {
        publicDir: '../dist',
        test: {
          ...browserTest(),
          name: 'browser-frames',
          include: [frameGapTests],
          sequence: { groupOrder: 1 },
        },
      },
    ],
  },
});
