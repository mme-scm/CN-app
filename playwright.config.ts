import { defineConfig } from '@playwright/test'

/** Runs against the built app (npm run build first). WebKit, the engine of iPad Safari, is installed only in CI. */
const ci = !!process.env.CI
/** E2E_PORT and the one after it; set it when another copy of the repository is being tested at the same time. */
const port = Number(process.env.E2E_PORT ?? 4173)
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  fullyParallel: true,
  forbidOnly: ci,
  retries: ci ? 1 : 0,
  workers: ci ? 2 : 3,
  reporter: 'list',
  use: { baseURL: `http://localhost:${port}`, viewport: { width: 1180, height: 820 }, hasTouch: true, trace: 'off' },
  // While a service worker is active, WebKit sends the requests of a page past the test's fake GitHub, to the real one.
  // So it runs there without one, and the tests that are about the service worker (@offline) run in Chromium and on the iPad.
  projects: [
    { name: 'chromium', use: { browserName: 'chromium', launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] } } },
    ...(ci ? [{ name: 'webkit', use: { browserName: 'webkit' as const, serviceWorkers: 'block' as const }, grepInvert: /@offline/ }] : []),
  ],
  webServer: [
    { command: `npx vite preview --port ${port} --strictPort`, url: `http://localhost:${port}`, reuseExistingServer: !ci },
    // The address GitHub Pages uses has a folder in it; core.spec.ts checks that too.
    { command: `node tests/e2e/pages-server.mjs ${port + 1}`, url: `http://localhost:${port + 1}/CN-app/`, reuseExistingServer: !ci },
  ],
})
