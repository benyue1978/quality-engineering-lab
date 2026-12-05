import {
  browserAction,
  enterFieldValue,
  expectBrowserCondition,
  expectPath,
  test,
} from '../fixtures/auth.js';

test.use({ trace: 'off', screenshot: 'off', video: 'off' });

test('signs in through the same-origin API and restores the session after reload', { tag: '@credential-sensitive' }, async ({ page, regularCredentials }) => {
  await browserAction(() => page.goto('/login'), 'Could not open the sign-in page.');
  await expectBrowserCondition(() => page.getByLabel('Email').isVisible(), 'The email field is visible.');
  await expectBrowserCondition(() => page.getByLabel('Password').isVisible(), 'The password field is visible.');

  const { email, password } = regularCredentials;
  await enterFieldValue(page, 'Email', email);
  await enterFieldValue(page, 'Password', password);
  await browserAction(() => page.getByRole('button', { name: 'Sign in' }).click(), 'Could not submit sign-in.');

  async function expectSignedInEmail() {
    await expectBrowserCondition(async () => {
      const [displayedEmail] = await page.locator('.signed-in-email').allTextContents();
      return displayedEmail === email;
    }, 'The signed-in email matches the test account.');
  }

  await expectSignedInEmail();
  await browserAction(() => page.reload(), 'Could not reload the signed-in page.');
  await expectSignedInEmail();

  await browserAction(() => page.getByRole('button', { name: 'Sign out' }).click(), 'Could not sign out.');
  await expectPath(page, '/login');
  await expectBrowserCondition(() => page.getByLabel('Email').isVisible(), 'The sign-in form is visible after signing out.');
});
