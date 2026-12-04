import { expect, test } from '@playwright/test';

const apiURL = new URL('/api/health', process.env.API_URL ?? 'http://127.0.0.1:3000');

test('direct API reports database readiness @smoke', async ({ request }) => {
  const response = await request.get(apiURL.href);

  expect(response.status()).toBe(200);
  expect(response.headers()['cache-control']).toBe('no-store');
  expect(await response.json()).toEqual({ status: 'healthy' });
});

test('the health page uses the same-origin API @smoke', async ({ page, baseURL }) => {
  const healthResponse = page.waitForResponse(response => {
    return response.url() === new URL('/api/health', baseURL).href;
  });

  await page.goto('/health');

  expect((await healthResponse).status()).toBe(200);
  await expect(page.getByText('Healthy', { exact: true })).toBeVisible();
});

test('the running API and browser report a database outage @unavailable', async ({ page, request }) => {
  const response = await request.get(apiURL.href);

  expect(response.status()).toBe(503);
  expect(await response.json()).toEqual({ status: 'unavailable' });

  await page.goto('/health');
  await expect(page.getByText('Unavailable', { exact: true })).toBeVisible();
});
