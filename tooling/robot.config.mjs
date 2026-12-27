import previews from './previews.config.mjs';

/** The robot (pnpm robot): three pages at once, its port from FX_BROWSER_PORT as in the previews' configuration. */
export default {
  ...previews,
  testMatch: 'robot.spec.mjs',
  timeout: 90_000,
  globalTeardown: './robot.mjs',
  use: { ...previews.use, viewport: { width: 1440, height: 900 }, locale: 'en-US' },
};
