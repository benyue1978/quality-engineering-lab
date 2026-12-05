import type { Reporter, TestCase, TestStep } from '@playwright/test/reporter';

function isSensitivePlaywrightStep(test: Pick<TestCase, 'tags'>, step: Pick<TestStep, 'category'>) {
  return test.tags.includes('@credential-sensitive') && step.category === 'pw:api';
}

export default class CredentialSafeReporter implements Reporter {
  printsToStdio() {
    return false;
  }

  onStepBegin(test: Pick<TestCase, 'tags'>, _result: unknown, step: Pick<TestStep, 'category' | 'title' | 'params' | 'subtitle'>) {
    if (!isSensitivePlaywrightStep(test, step)) return;

    // Playwright includes values from calls such as fill in the step title as well.
    step.title = 'Playwright operation';
    step.params = undefined;
    step.subtitle = undefined;
  }

  onStepEnd(test: Pick<TestCase, 'tags'>, _result: unknown, step: Pick<TestStep, 'category' | 'error'>) {
    if (!isSensitivePlaywrightStep(test, step) || !step.error) return;

    // A request can fail before the app responds, with cookies and CSRF headers in the nested step error.
    step.error = { message: 'Playwright operation failed in a credential-sensitive test.' };
  }
}
