import { expect } from '@playwright/test';

import { getCsrfToken, readJson, requestWithSafeErrors, requiredCredential, test } from '../fixtures/auth.js';

test.use({ trace: 'off', screenshot: 'off', video: 'off' });

test('creates exactly one first administrator across concurrent public requests', { tag: ['@credential-sensitive', '@first-run'] }, async ({ request, playwright, baseURL }) => {
  if (!baseURL) throw new Error('A base URL is required for the first-administrator API test.');
  const email = requiredCredential('SETUP_API_ADMIN_EMAIL');
  const password = requiredCredential('SETUP_API_ADMIN_PASSWORD');
  const otherRequest = await playwright.request.newContext({ baseURL });

  try {
    const initialStatus = await requestWithSafeErrors(request, '/api/setup/status');
    const contenders = [
      { context: request, email, displayName: 'First Administrator' },
      { context: otherRequest, email: `other-${email}`, displayName: 'Other Administrator' },
    ];
    const tokens = await Promise.all(contenders.map(({ context }) => getCsrfToken(context)));
    const [firstState, secondState] = await Promise.all(contenders.map(({ context }) => context.storageState()));
    expect(tokens[0] !== tokens[1], 'each contender receives its own CSRF token').toBe(true);
    expect(
      firstState.cookies.length > 0 && secondState.cookies.length > 0 &&
      firstState.cookies.every((first) => secondState.cookies.every((second) => first.value !== second.value)),
      'each contender receives its own CSRF cookie',
    ).toBe(true);

    const responses = await Promise.all(contenders.map(({ context, email, displayName }, index) =>
      requestWithSafeErrors(context, '/api/setup/admin', {
        method: 'POST',
        headers: { 'X-CSRF-Token': tokens[index] },
        data: { email, displayName, password },
      }),
    ));
    expect(responses.map((response) => response.status()).sort(), 'first-admin setup race status codes').toEqual([201, 409]);
    expect(initialStatus.status()).toBe(200);
    expect(initialStatus.headers()['cache-control'] === 'no-store', 'initial setup status is not cacheable').toBe(true);
    const initial = await readJson(initialStatus);
    expect(Object.keys(initial ?? {}).length === 1 && initial?.required === true, 'setup is required before the race').toBe(true);
    expect(responses.every((response) => response.headers()['cache-control'] === 'no-store')).toBe(true);

    const winnerIndex = responses.findIndex((response) => response.status() === 201);
    const winner = contenders[winnerIndex];
    const created = responses[winnerIndex];
    const conflict = responses[winnerIndex === 0 ? 1 : 0];
    const current = await requestWithSafeErrors(winner.context, '/api/auth/me');
    expect(current.status()).toBe(200);

    const cookieStates = await Promise.all(contenders.map(({ context }) => context.storageState()));
    const cookieValues = [...cookieStates, firstState, secondState].flatMap((state) =>
      state.cookies.map((cookie) => cookie.value),
    );
    const credentials = [password, ...tokens, ...cookieValues].filter(Boolean);
    for (const response of [created, conflict, current]) {
      const body = await response.text();
      expect(
        credentials.every((value) => !body.includes(value)) && !body.includes('$argon2'),
        'response bodies exclude credential values',
      ).toBe(true);
    }

    const createdBody = await readJson(created);
    const user = createdBody?.user;
    expect(
      JSON.stringify(Object.keys(createdBody ?? {})) === '["user"]' &&
      JSON.stringify(Object.keys(user ?? {}).sort()) === '["displayName","email","id","role"]' &&
      typeof user.id === 'string' && user.id.length > 0 && user.email === winner.email &&
      user.displayName === winner.displayName && user.role === 'admin',
      'setup returns exactly the public administrator fields',
    ).toBe(true);

    const session = (await readJson(current))?.user;
    expect(
      ['id', 'email', 'displayName', 'role'].every((field) => session?.[field] === user[field]),
      'the winning session resolves as the created administrator',
    ).toBe(true);

    const conflictBody = await readJson(conflict);
    const accountDetails = [user.id, ...contenders.flatMap(({ email, displayName }) => [email, displayName])];
    expect(
      JSON.stringify(Object.keys(conflictBody ?? {})) === '["error"]' &&
      typeof conflictBody.error === 'string' && conflictBody.error.length > 0 &&
      accountDetails.every((value) => !conflictBody.error.includes(value)),
      'the conflict contains a generic error without account details',
    ).toBe(true);

    const finalStatus = await requestWithSafeErrors(otherRequest, '/api/setup/status');
    expect(finalStatus.status()).toBe(200);
    expect(finalStatus.headers()['cache-control'] === 'no-store', 'closed setup status is not cacheable').toBe(true);
    const final = await readJson(finalStatus);
    expect(Object.keys(final ?? {}).length === 1 && final?.required === false, 'setup closes after the winner commits').toBe(true);
  } finally {
    await otherRequest.dispose();
  }
});
