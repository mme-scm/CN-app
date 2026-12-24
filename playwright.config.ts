import { defineConfig } from '@playwright/test'

/** Runs against the built app (npm run build first). WebKit, the engine of iPad Safari, is installed only in CI. */
const ci = !!process.env.CI
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  fullyParallel: true,
  forbidOnly: ci,
  retries: ci ? 1 : 0,
  workers: ci ? 2 : 3,
  reporter: 'list',
  use: { baseURL: 'http://localhost:4173', viewport: { width: 1180, height: 820 }, hasTouch: true, trace: 'off' },
  projects: [
    { name: 'chromium', use: { browserName: 'chromium', launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] } } },
    ...(ci ? [{ name: 'webkit', use: { browserName: 'webkit' as const } }] : []),
  ],
  webServer: [
    { command: 'npm run preview', url: 'http://localhost:4173', reuseExistingServer: !ci },
    // The address GitHub Pages uses has a folder in it; core.spec.ts checks that too.
    { command: 'node tests/e2e/pages-server.mjs', url: 'http://localhost:4174/CN-app/', reuseExistingServer: !ci },
  ],
})
