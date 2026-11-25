import { inject } from 'vite-plus/test';

declare module 'vitest' {
  interface ProvidedContext {
    browserArtifactScreenshots: string;
  }
}

export function browserScreenshotPath(relativePath: string): string {
  return `${inject('browserArtifactScreenshots')}/${relativePath}`;
}
