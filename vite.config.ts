import { defineConfig } from 'vite';

export default defineConfig({
  root: 'source', base: './',
  build: {
    outDir: '../dist', emptyOutDir: true,
    rolldownOptions: { input: ['source/index.html', 'source/gpu-preview.html'] },
  },
});
