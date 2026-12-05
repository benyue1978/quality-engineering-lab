import { defineConfig } from '@playwright/test';

const reportRoot = process.env.TEST_REPORT_ROOT ?? '../artifacts/playwright';
const artifacts = process.env.TEST_ARTIFACTS_DIR ?? reportRoot;
const vercelProtectionBypassSecret = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;

export default defineConfig({
  testDir: './specs',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  workers: 2,
  outputDir: `${artifacts}/test-results`,
  reporter: [
    ['./fixtures/credential-safe-reporter.ts'],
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
    ...(vercelProtectionBypassSecret && {
      extraHTTPHeaders: {
        'x-vercel-protection-bypass': vercelProtectionBypassSecret,
        'x-vercel-set-bypass-cookie': 'true'
      }
    }),
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure'
  }
});
