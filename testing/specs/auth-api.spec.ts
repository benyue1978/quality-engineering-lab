import { expect, test, type APIRequestContext } from '@playwright/test';

test.use({ trace: 'off', screenshot: 'off', video: 'off' });

function requiredCredential(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required for authentication system tests`);
  return value;
}

async function getCsrfToken(request: APIRequestContext) {
  const response = await request.get('/api/auth/csrf');

  expect(response.status()).toBe(200);
  expect(response.headers()['cache-control']).toBe('no-store');
  const body = await response.json() as { token?: string };
  expect(body.token).toBeTruthy();
  return body.token as string;
}

test('exercises the public auth API with login, current user, refresh, and logout', async ({ request, playwright }, testInfo) => {
  const anonymous = await request.get('/api/auth/me');

  expect(anonymous.status()).toBe(401);
  expect(anonymous.headers()['cache-control']).toBe('no-store');

  const email = requiredCredential('DEMO_USER_ONE_EMAIL');
  const password = requiredCredential('DEMO_USER_ONE_PASSWORD');
  const preAuthToken = await getCsrfToken(request);

  const missingCsrf = await request.post('/api/auth/login', {
    data: { email, password },
  });
  expect(missingCsrf.status()).toBe(403);

  const unknownUser = await request.post('/api/auth/login', {
    headers: { 'X-CSRF-Token': preAuthToken },
    data: { email: 'unknown-auth-user@example.test', password },
  });
  const wrongPassword = await request.post('/api/auth/login', {
    headers: { 'X-CSRF-Token': preAuthToken },
    data: { email, password: `${password}-invalid` },
  });

  expect(unknownUser.status()).toBe(401);
  expect(wrongPassword.status()).toBe(401);
  expect(await unknownUser.json()).toEqual(await wrongPassword.json());

  const login = await request.post('/api/auth/login', {
    headers: { 'X-CSRF-Token': preAuthToken },
    data: { email, password },
  });

  expect(login.status()).toBe(200);
  expect(login.headers()['cache-control']).toBe('no-store');
  const loginBody = await login.json();
  expect(typeof loginBody.user?.email === 'string' && loginBody.user.email === email).toBe(true);
  expect(loginBody.user.id).toEqual(expect.any(String));

  const currentUser = await request.get('/api/auth/me');
  expect(currentUser.status()).toBe(200);
  const currentUserBody = await currentUser.json();
  expect(currentUserBody.user?.id === loginBody.user.id && currentUserBody.user?.email === email).toBe(true);

  const freshRequest = await playwright.request.newContext({
    baseURL: testInfo.project.use.baseURL as string,
    storageState: await request.storageState(),
  });
  try {
    const restoredUser = await freshRequest.get('/api/auth/me');
    expect(restoredUser.status()).toBe(200);
    const restoredBody = await restoredUser.json();
    expect(restoredBody.user?.id === loginBody.user.id && restoredBody.user?.email === email).toBe(true);
  } finally {
    await freshRequest.dispose();
  }

  const postLoginToken = await getCsrfToken(request);
  const missingLogoutCsrf = await request.post('/api/auth/logout');
  expect(missingLogoutCsrf.status()).toBe(403);

  const logout = await request.post('/api/auth/logout', {
    headers: { 'X-CSRF-Token': postLoginToken },
  });
  expect(logout.status()).toBe(204);

  const afterLogout = await request.get('/api/auth/me');
  expect(afterLogout.status()).toBe(401);

  const throttleToken = await getCsrfToken(request);
  let wasThrottled = false;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const response = await request.post('/api/auth/login', {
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
