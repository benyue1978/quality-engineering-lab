import { expect, test, type Page } from '@playwright/test';

test.use({ trace: 'off', screenshot: 'off', video: 'off' });

function requiredCredential(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required for authentication browser tests`);
  return value;
}

async function enterFieldValue(page: Page, label: string, value: string) {
  await page.getByLabel(label).evaluate((element, nextValue) => {
    const input = element as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    if (!setter) throw new Error('Could not enter the authentication form value.');
    setter.call(input, nextValue);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }, value);
}

test('signs in through the same-origin API and restores the session after reload', async ({ page }) => {
  await page.goto('/login');
  await expect(page.getByLabel('Email')).toBeVisible();
  await expect(page.getByLabel('Password')).toBeVisible();

  const email = requiredCredential('DEMO_USER_ONE_EMAIL');
  const password = requiredCredential('DEMO_USER_ONE_PASSWORD');
  await enterFieldValue(page, 'Email', email);
  await enterFieldValue(page, 'Password', password);
  await page.getByRole('button', { name: 'Sign in' }).click();

  async function expectSignedInEmail() {
    const displayedEmail = await page.locator('.signed-in-email').textContent();
    expect(displayedEmail === email).toBe(true);
  }

  await expectSignedInEmail();
  await page.reload();
  await expectSignedInEmail();

  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByLabel('Email')).toBeVisible();
});
