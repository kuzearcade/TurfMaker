import { defineConfig, devices } from '@playwright/test';

// Headless and muted only. Serves the built single-file dist/ with vite preview.
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 120_000,
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  outputDir: 'local/test-results',
  use: {
    baseURL: 'http://127.0.0.1:4173',
    headless: true,
    viewport: { width: 1600, height: 1000 },
    acceptDownloads: true,
  },
  // Both browsers headless and muted: Chromium via --mute-audio, Firefox via a zero volume scale.
  // Run one with --project=chromium / --project=firefox.
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1600, height: 1000 }, launchOptions: { args: ['--mute-audio'] } } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'], viewport: { width: 1600, height: 1000 }, launchOptions: { firefoxUserPrefs: { 'media.volume_scale': '0.0' } } } },
  ],
  webServer: {
    command: 'npx vite preview --port 4173 --strictPort --host 127.0.0.1',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: true,
    timeout: 60_000,
  },
});
