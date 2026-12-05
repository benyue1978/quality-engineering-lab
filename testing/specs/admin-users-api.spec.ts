import { randomUUID } from 'node:crypto';

import { expect, type APIRequestContext } from '@playwright/test';

import {
  createRegularUser,
  firstAdminCredentials,
  getCsrfToken,
  readJson,
  requestWithSafeErrors,
  signInWithCredentials,
  test,
} from '../fixtures/auth.js';

test.use({ trace: 'off', screenshot: 'off', video: 'off' });

async function postWithCsrf(request: APIRequestContext, path: string, data?: unknown) {
  return requestWithSafeErrors(request, path, {
    method: 'POST',
    headers: { 'X-CSRF-Token': await getCsrfToken(request) },
    ...(data !== undefined && { data }),
  });
}

async function patchWithCsrf(request: APIRequestContext, path: string, data: unknown) {
  return requestWithSafeErrors(request, path, {
    method: 'PATCH',
    headers: { 'X-CSRF-Token': await getCsrfToken(request) },
    data,
  });
}

const publicUserFields = [
  'createdAt', 'deactivatedAt', 'displayName', 'email', 'id', 'role', 'status', 'updatedAt',
];

function expectPublicUser(user: Record<string, unknown> | undefined) {
  expect(
    Object.keys(user ?? {}).sort().join(',') === publicUserFields.join(','),
    'the exported account contains only public fields',
  ).toBe(true);
  expect(
    typeof user?.id === 'string' && typeof user.email === 'string' && typeof user.displayName === 'string',
    'the exported account identity has the expected types',
  ).toBe(true);
  expect(user?.role === 'user' || user?.role === 'admin', 'the exported role is valid').toBe(true);
  expect(user?.status === 'active' || user?.status === 'deactivated', 'the exported status is valid').toBe(true);
  expect(
    typeof user?.createdAt === 'string' && Number.isFinite(Date.parse(user.createdAt)) &&
    typeof user.updatedAt === 'string' && Number.isFinite(Date.parse(user.updatedAt)),
    'the account timestamps are valid dates',
  ).toBe(true);
  expect(user?.deactivatedAt === null || typeof user?.deactivatedAt === 'string').toBe(true);
}

test('enforces admin authorization and user lifecycle through the public API', { tag: ['@credential-sensitive', '@admin-stateful'] }, async ({ request, playwright, baseURL }) => {
  if (!baseURL) throw new Error('A base URL is required for user-management system tests');

  const anonymousId = randomUUID();
  const anonymousCsrf = await getCsrfToken(request);
  expect((await requestWithSafeErrors(request, '/api/admin/users')).status()).toBe(401);
  expect((await requestWithSafeErrors(request, `/api/admin/users/${anonymousId}`)).status()).toBe(401);
  expect((await requestWithSafeErrors(request, '/api/admin/users', {
    method: 'POST',
    headers: { 'X-CSRF-Token': anonymousCsrf },
    data: { email: 'anonymous@example.test', displayName: 'Anonymous', password: 'a-long-test-password' },
  })).status()).toBe(401);
  expect((await requestWithSafeErrors(request, `/api/admin/users/${anonymousId}`, {
    method: 'PATCH',
    headers: { 'X-CSRF-Token': anonymousCsrf },
    data: { displayName: 'Anonymous' },
  })).status()).toBe(401);
  expect((await requestWithSafeErrors(request, `/api/admin/users/${anonymousId}/deactivate`, {
    method: 'POST',
    headers: { 'X-CSRF-Token': anonymousCsrf },
  })).status()).toBe(401);
  expect((await requestWithSafeErrors(request, `/api/admin/users/${anonymousId}/reactivate`, {
    method: 'POST',
    headers: { 'X-CSRF-Token': anonymousCsrf },
  })).status()).toBe(401);

  const adminContext = await playwright.request.newContext({ baseURL });
  const regularContext = await playwright.request.newContext({ baseURL });
  const managedUserContext = await playwright.request.newContext({ baseURL });
  const reauthenticatedContext = await playwright.request.newContext({ baseURL });

  try {
    const admin = await signInWithCredentials(adminContext, firstAdminCredentials());
    expect(admin.role === 'admin', 'the initial administrator has the admin role').toBe(true);

    const regularCredentials = await createRegularUser(adminContext);
    const regular = await signInWithCredentials(regularContext, regularCredentials);
    expect(regular.role === 'user', 'the fixture account has the regular role').toBe(true);
    expect((await requestWithSafeErrors(regularContext, '/api/admin/users')).status()).toBe(403);
    expect((await requestWithSafeErrors(regularContext, `/api/admin/users/${admin.id}`)).status()).toBe(403);
    expect((await postWithCsrf(regularContext, '/api/admin/users', {
      email: `denied-${randomUUID()}@example.test`,
      displayName: 'Denied User',
      password: 'a-long-test-password',
    })).status()).toBe(403);
    expect((await patchWithCsrf(regularContext, `/api/admin/users/${admin.id}`, {
      displayName: 'Unauthorized Update',
    })).status()).toBe(403);
    expect((await postWithCsrf(regularContext, `/api/admin/users/${admin.id}/deactivate`)).status()).toBe(403);
    expect((await postWithCsrf(regularContext, `/api/admin/users/${admin.id}/reactivate`)).status()).toBe(403);

    const missingCsrf = await requestWithSafeErrors(adminContext, '/api/admin/users', {
      method: 'POST',
      data: { email: `csrf-${randomUUID()}@example.test`, displayName: 'Missing CSRF', password: 'a-long-test-password' },
    });
    expect(missingCsrf.status()).toBe(403);

    const initialPassword = randomUUID() + randomUUID();
    const originalEmail = `managed-${randomUUID()}@Example.Test`;
    const create = await postWithCsrf(adminContext, '/api/admin/users', {
      email: ` ${originalEmail} `,
      displayName: 'Managed Account',
      password: initialPassword,
    });
    expect(create.status()).toBe(201);
    const created = (await readJson(create)).user as Record<string, unknown>;
    expectPublicUser(created);
    expect(created.email === originalEmail.toLowerCase(), 'account creation normalizes the email').toBe(true);
    expect(created.role === 'user', 'account creation defaults to the regular role').toBe(true);
    expect(created.status === 'active', 'the new account is active').toBe(true);
    const responseBody = JSON.stringify(created);
    expect(
      !responseBody.includes(initialPassword) && !responseBody.includes('$argon2'),
      'account creation excludes the password and hash',
    ).toBe(true);
    const userId = created.id as string;

    const duplicate = await postWithCsrf(adminContext, '/api/admin/users', {
      email: ` ${originalEmail.toUpperCase()} `,
      displayName: 'Duplicate Account',
      password: initialPassword,
    });
    expect(duplicate.status()).toBe(409);

    const detail = await requestWithSafeErrors(adminContext, `/api/admin/users/${userId}`);
    expect(detail.status()).toBe(200);
    expectPublicUser((await readJson(detail)).user as Record<string, unknown>);

    const list = await requestWithSafeErrors(adminContext, '/api/admin/users');
    expect(list.status()).toBe(200);
    const listed = (await readJson(list)).users as Array<Record<string, unknown>>;
    expect(listed.some((user) => user.id === userId)).toBe(true);
    for (const user of listed) expectPublicUser(user);

    const updatedEmail = `renamed-${randomUUID()}@example.test`;
    const update = await patchWithCsrf(adminContext, `/api/admin/users/${userId}`, {
      email: updatedEmail,
      displayName: 'Updated Account',
      role: 'admin',
    });
    expect(update.status()).toBe(200);
    const updated = (await readJson(update)).user as Record<string, unknown>;
    expectPublicUser(updated);
    expect(updated.id === userId, 'editing preserves the account ID').toBe(true);
    expect(updated.email === updatedEmail, 'editing changes the email').toBe(true);
    expect(updated.displayName === 'Updated Account', 'editing changes the display name').toBe(true);
    expect(updated.role === 'admin', 'editing changes the role to administrator').toBe(true);

    const managedUser = await signInWithCredentials(managedUserContext, { email: updatedEmail, password: initialPassword });
    expect(managedUser.id === userId, 'the edited account can sign in with its new email').toBe(true);
    expect(managedUser.role === 'admin', 'the edited account signs in as an administrator').toBe(true);

    const deactivation = await postWithCsrf(adminContext, `/api/admin/users/${userId}/deactivate`);
    expect(deactivation.status()).toBe(200);
    const deactivated = (await readJson(deactivation)).user as Record<string, unknown>;
    expectPublicUser(deactivated);
    expect(deactivated.id === userId, 'deactivation preserves the account ID').toBe(true);
    expect(deactivated.status === 'deactivated', 'deactivation changes account status').toBe(true);
    expect(typeof deactivated.deactivatedAt).toBe('string');
    expect((await requestWithSafeErrors(managedUserContext, '/api/auth/me')).status()).toBe(401);

    const reactivation = await postWithCsrf(adminContext, `/api/admin/users/${userId}/reactivate`);
    expect(reactivation.status()).toBe(200);
    const reactivated = (await readJson(reactivation)).user as Record<string, unknown>;
    expectPublicUser(reactivated);
    expect(reactivated.id === userId, 'reactivation preserves the account ID').toBe(true);
    expect(reactivated.status === 'active', 'reactivation restores active status').toBe(true);
    expect(reactivated.deactivatedAt === null, 'reactivation clears the deactivation timestamp').toBe(true);
    expect((await requestWithSafeErrors(managedUserContext, '/api/auth/me')).status()).toBe(401);
    const reauthenticated = await signInWithCredentials(reauthenticatedContext, {
      email: updatedEmail, password: initialPassword,
    });
    expect(reauthenticated.id === userId, 'the reactivated account can sign in again').toBe(true);

    expect((await postWithCsrf(adminContext, `/api/admin/users/${userId}/deactivate`)).status()).toBe(200);
    expect((await postWithCsrf(adminContext, `/api/admin/users/${admin.id}/deactivate`)).status()).toBe(409);
    const finalAdminDemotion = await patchWithCsrf(adminContext, `/api/admin/users/${admin.id}`, { role: 'user' });
    expect(finalAdminDemotion.status()).toBe(409);

    const noDelete = await requestWithSafeErrors(adminContext, `/api/admin/users/${userId}`, { method: 'DELETE' });
    expect(noDelete.status()).toBe(404);
  } finally {
    await adminContext.dispose();
    await regularContext.dispose();
    await managedUserContext.dispose();
    await reauthenticatedContext.dispose();
  }
});
