import { expect } from '@playwright/test';

import { getCsrfToken, readJson, requestWithSafeErrors, test } from '../fixtures/auth.js';

test.use({ trace: 'off', screenshot: 'off', video: 'off' });

test('exercises the public auth API with login, current user, refresh, and logout', { tag: '@credential-sensitive' }, async ({ request, playwright, baseURL, regularCredentials }) => {
  const anonymous = await requestWithSafeErrors(request, '/api/auth/me');

  expect(anonymous.status()).toBe(401);
  expect(anonymous.headers()['cache-control'] === 'no-store').toBe(true);

  const { email, password } = regularCredentials;
  const preAuthToken = await getCsrfToken(request);

  const missingCsrf = await requestWithSafeErrors(request, '/api/auth/login', {
    method: 'POST',
    data: { email, password },
  });
  expect(missingCsrf.status()).toBe(403);

  const unknownUser = await requestWithSafeErrors(request, '/api/auth/login', {
    method: 'POST',
    headers: { 'X-CSRF-Token': preAuthToken },
    data: { email: 'unknown-auth-user@example.test', password },
  });
  const wrongPassword = await requestWithSafeErrors(request, '/api/auth/login', {
    method: 'POST',
    headers: { 'X-CSRF-Token': preAuthToken },
    data: { email, password: `${password}-invalid` },
  });

  expect(unknownUser.status()).toBe(401);
  expect(wrongPassword.status()).toBe(401);
  for (const rejected of [unknownUser, wrongPassword]) {
    const body = await readJson(rejected);
    expect(
      Object.keys(body ?? {}).length === 1 && body?.error === 'Invalid email or password',
      'both failures return only the generic credential error',
    ).toBe(true);
  }

  const login = await requestWithSafeErrors(request, '/api/auth/login', {
    method: 'POST',
    headers: { 'X-CSRF-Token': preAuthToken },
    data: { email, password },
  });

  expect(login.status()).toBe(200);
  expect(login.headers()['cache-control'] === 'no-store').toBe(true);
  const loginBody = await readJson(login);
  expect(typeof loginBody.user?.email === 'string' && loginBody.user.email === email).toBe(true);
  expect(typeof loginBody.user?.id === 'string' && loginBody.user.role === 'user').toBe(true);

  const currentUser = await requestWithSafeErrors(request, '/api/auth/me');
  expect(currentUser.status()).toBe(200);
  const currentUserBody = await readJson(currentUser);
  expect(currentUserBody.user?.id === loginBody.user.id && currentUserBody.user?.email === email).toBe(true);

  const freshRequest = await playwright.request.newContext({
    baseURL,
    storageState: await request.storageState(),
  });
  try {
    const restoredUser = await requestWithSafeErrors(freshRequest, '/api/auth/me');
    expect(restoredUser.status()).toBe(200);
    const restoredBody = await readJson(restoredUser);
    expect(restoredBody.user?.id === loginBody.user.id && restoredBody.user?.email === email).toBe(true);
  } finally {
    await freshRequest.dispose();
  }

  const postLoginToken = await getCsrfToken(request);
  const missingLogoutCsrf = await requestWithSafeErrors(request, '/api/auth/logout', {
    method: 'POST',
  });
  expect(missingLogoutCsrf.status()).toBe(403);

  const logout = await requestWithSafeErrors(request, '/api/auth/logout', {
    method: 'POST',
    headers: { 'X-CSRF-Token': postLoginToken },
  });
  expect(logout.status()).toBe(204);

  const afterLogout = await requestWithSafeErrors(request, '/api/auth/me');
  expect(afterLogout.status()).toBe(401);

  const throttleToken = await getCsrfToken(request);
  let wasThrottled = false;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const response = await requestWithSafeErrors(request, '/api/auth/login', {
      method: 'POST',
      headers: { 'X-CSRF-Token': throttleToken },
      data: { email, password: `${password}-invalid` },
    });
    if (response.status() === 429) {
      wasThrottled = true;
      break;
    }
    expect(response.status()).toBe(401);
  }
  expect(wasThrottled).toBe(true);
});
