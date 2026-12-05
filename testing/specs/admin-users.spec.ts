import { randomUUID } from 'node:crypto';

import { expect, type Locator, type Page } from '@playwright/test';

import {
  browserAction,
  createRegularUser,
  enterFieldValue,
  expectBrowserCondition,
  expectPath,
  firstAdminCredentials,
  test,
} from '../fixtures/auth.js';

test.use({ trace: 'off', screenshot: 'off', video: 'off' });

async function signIn(page: Page, email: string, password: string) {
  await browserAction(() => page.goto('/login'), 'Could not open sign-in.');
  await expectBrowserCondition(() => page.getByLabel('Email').isVisible(), 'The sign-in form is visible.');
  await enterFieldValue(page, 'Email', email);
  await enterFieldValue(page, 'Password', password);
  await browserAction(() => page.getByRole('button', { name: 'Sign in' }).click(), 'Could not submit sign-in.');
}

async function expectRowValues(row: Locator, values: string[], description: string) {
  await expectBrowserCondition(async () => {
    const rows = await row.allTextContents();
    return rows.length === 1 && values.every((value) => rows[0].includes(value));
  }, description);
}

test('manages user accounts from the same-origin admin UI', { tag: ['@credential-sensitive', '@admin-stateful'] }, async ({ page }) => {
  const admin = firstAdminCredentials();
  const email = `browser-managed-${randomUUID()}@example.test`;
  const updatedEmail = `browser-updated-${randomUUID()}@example.test`;
  const initialPassword = randomUUID() + randomUUID();
  const displayName = `Browser Managed User ${randomUUID()}`;
  const updatedDisplayName = `Browser Updated User ${randomUUID()}`;

  await signIn(page, admin.email, admin.password);
  const manageUsersLink = page.getByRole('link', { name: 'Manage users' });
  await expectBrowserCondition(() => manageUsersLink.isVisible(), 'The administrator can open user management.');
  await browserAction(() => manageUsersLink.click(), 'Could not open user management.');
  await expectPath(page, '/admin/users');
  await expectBrowserCondition(() => page.getByRole('heading', { name: 'Manage users' }).isVisible(), 'The user management heading is visible.');
  await expectBrowserCondition(() => page.getByRole('columnheader', { name: 'Created' }).isVisible(), 'The creation date column is visible.');
  await expectBrowserCondition(() => page.getByRole('columnheader', { name: 'Updated' }).isVisible(), 'The update date column is visible.');

  await browserAction(() => page.getByRole('button', { name: 'Create user' }).click(), 'Could not open the new account form.');
  await enterFieldValue(page, 'Display name', displayName);
  await enterFieldValue(page, 'Email', email);
  await enterFieldValue(page, 'Initial password', initialPassword);
  await browserAction(() => page.getByRole('button', { name: 'Create account' }).click(), 'Could not submit the new account form.');

  const createdRow = page.getByRole('row').filter({ hasText: displayName });
  await expectRowValues(createdRow, [email, 'user', 'active'], 'The new regular account is active.');
  const mainText = await page.locator('main').allTextContents();
  expect(mainText.length === 1 && !mainText[0].includes(initialPassword), 'The created password does not appear in the workspace.').toBe(true);
  await browserAction(() => createdRow.getByRole('button', { name: 'Edit' }).click(), 'Could not edit the created account.');
  await enterFieldValue(page, 'Display name', updatedDisplayName);
  await enterFieldValue(page, 'Email', updatedEmail);
  await browserAction(() => page.getByLabel('Role').selectOption('admin'), 'Could not select the administrator role.');
  await browserAction(() => page.getByRole('button', { name: 'Save changes' }).click(), 'Could not save the account changes.');

  const updatedRow = page.getByRole('row').filter({ hasText: updatedDisplayName });
  await expectRowValues(updatedRow, [updatedEmail, 'admin'], 'The updated account has the administrator role.');
  await browserAction(() => updatedRow.getByRole('button', { name: 'Deactivate' }).click(), 'Could not deactivate the updated account.');
  await expectRowValues(updatedRow, ['deactivated'], 'The updated account is deactivated.');
  await browserAction(() => updatedRow.getByRole('button', { name: 'Reactivate' }).click(), 'Could not reactivate the updated account.');
  await expectRowValues(updatedRow, ['active'], 'The updated account is active again.');

  const regular = await createRegularUser(page.request);
  await browserAction(() => page.goto('/login'), 'Could not open the account page.');
  await browserAction(() => page.getByRole('button', { name: 'Sign out' }).click(), 'Could not sign out the administrator.');
  await expectBrowserCondition(() => page.getByLabel('Email').isVisible(), 'The sign-in form is visible after signing out.');
  await signIn(page, regular.email, regular.password);
  await expectBrowserCondition(
    () => page.getByRole('heading', { name: 'You are signed in' }).isVisible(),
    'The regular user is signed in.',
  );
  await expectBrowserCondition(async () => (await manageUsersLink.count()) === 0, 'The regular user has no management link.');
  await browserAction(() => page.goto('/admin/users'), 'Could not request the administrator route.');
  await expectBrowserCondition(
    () => page.getByRole('heading', { name: 'Access denied' }).isVisible(),
    'The regular user is denied access to the administrator route.',
  );
});
