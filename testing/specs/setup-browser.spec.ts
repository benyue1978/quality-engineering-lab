import { expect } from '@playwright/test';

import {
  browserAction,
  enterFieldValue,
  expectBrowserCondition,
  expectPath,
  firstAdminCredentials,
  readJson,
  requestWithSafeErrors,
  test,
} from '../fixtures/auth.js';

test.use({ trace: 'off', screenshot: 'off', video: 'off' });

test('creates the first administrator from the browser and closes setup', { tag: ['@credential-sensitive', '@first-run'] }, async ({ page, browser, baseURL }) => {
  await browserAction(() => page.goto('/setup'), 'Could not open setup.');
  await expectBrowserCondition(
    () => page.getByRole('heading', { name: /create (the |your )?first administrator/i }).isVisible(),
    'The first-administrator setup heading is visible.',
  );

  const { email, password } = firstAdminCredentials();
  await enterFieldValue(page, 'Email', email);
  await enterFieldValue(page, 'Display name', 'First Administrator');
  await enterFieldValue(page, 'Password', password);
  await browserAction(
    () => page.getByRole('button', { name: /create administrator/i }).click(),
    'Could not submit the setup form.',
  );

  await expectPath(page, '/admin/users');
  await expectBrowserCondition(
    () => page.getByRole('heading', { name: 'Manage users' }).isVisible(),
    'The signed-in administrator workspace is visible.',
  );

  const status = await requestWithSafeErrors(page.request, '/api/setup/status');
  expect(status.status()).toBe(200);
  expect(status.headers()['cache-control'] === 'no-store', 'setup status is not cacheable').toBe(true);
  expect((await readJson(status))?.required === false, 'the public setup gate closes').toBe(true);

  const visitor = await browser.newContext({ baseURL });
  try {
    const visitorPage = await visitor.newPage();
    await browserAction(() => visitorPage.goto('/setup'), 'Could not revisit setup as a fresh visitor.');
    await expectPath(visitorPage, '/login');
    await expectBrowserCondition(
      () => visitorPage.getByRole('heading', { name: 'Sign in' }).isVisible(),
      'The fresh visitor sees the sign-in page.',
    );
  } finally {
    await visitor.close();
  }
});
