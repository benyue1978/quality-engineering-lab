import { expect, test } from '@playwright/test';
import type { TestStep } from '@playwright/test/reporter';

import CredentialSafeReporter from '../fixtures/credential-safe-reporter.js';

function step(category: string): Pick<TestStep, 'category' | 'title' | 'params' | 'subtitle' | 'error'> {
  return {
    category,
    title: 'Fill synthetic-password',
    params: { value: 'synthetic-password' },
    subtitle: 'synthetic-credential-in-url',
    error: { message: 'X-CSRF-Token: synthetic-csrf-token', stack: 'Cookie: synthetic-cookie' },
  };
}

test('the reporter removes credentials from sensitive Playwright steps', () => {
  const reporter = new CredentialSafeReporter();
  const sensitiveTest = { tags: ['@credential-sensitive'] };
  const apiStep = step('pw:api');

  reporter.onStepBegin(sensitiveTest, undefined, apiStep);
  expect(apiStep.title).toBe('Playwright operation');
  expect(apiStep.params).toBeUndefined();
  expect(apiStep.subtitle).toBeUndefined();

  reporter.onStepEnd(sensitiveTest, undefined, apiStep);
  expect(apiStep.error).toEqual({ message: 'Playwright operation failed in a credential-sensitive test.' });
});

test('the reporter retains diagnostics for other tests and assertion steps', () => {
  const reporter = new CredentialSafeReporter();

  for (const [tags, category] of [[[], 'pw:api'], [['@credential-sensitive'], 'expect']] as const) {
    const testCase = { tags: [...tags] };
    const reported = step(category);
    reporter.onStepBegin(testCase, undefined, reported);
    reporter.onStepEnd(testCase, undefined, reported);
    expect(reported).toEqual(step(category));
  }
});
