import { defineConfig } from '@playwright/test';

const reportRoot = process.env.TEST_REPORT_ROOT ?? '../artifacts/playwright';
const artifacts = process.env.TEST_ARTIFACTS_DIR ?? reportRoot;

export default defineConfig({
  testDir: './specs',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  workers: 2,
  outputDir: `${artifacts}/test-results`,
  reporter: [
    ['list'],
    ['html', { outputFolder: `${artifacts}/html`, open: 'never' }],
    ['junit', { outputFile: `${artifacts}/junit.xml` }],
    ['allure-playwright', {
      resultsDir: `${reportRoot}/allure-results`,
      environmentInfo: {
        revision: process.env.GITHUB_SHA ?? 'local',
        environment: process.env.TEST_ENVIRONMENT ?? 'local'
      }
    }]
  ],
  use: {
    baseURL: process.env.BASE_URL ?? 'http://127.0.0.1:5173',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure'
  }
});
