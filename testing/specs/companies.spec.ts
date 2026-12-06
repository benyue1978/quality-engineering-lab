import { randomUUID } from 'node:crypto'

import { expect } from '@playwright/test'

import {
  enterFieldValue,
  firstAdminCredentials,
  test,
} from '../fixtures/auth.js'

test.use({ trace: 'off', screenshot: 'off', video: 'off' })

test('creates a company and contact then restores them after reload', {
  tag: ['@credential-sensitive', '@crm-stateful'],
}, async ({ page }) => {
  const credentials = firstAdminCredentials()
  const suffix = randomUUID().slice(0, 8)
  const companyName = `Redwood Research Group ${suffix}`
  const contactName = 'Maya Chen'
  const contactEmail = `maya-chen-${suffix}@example.test`

  await page.goto('/login')
  await enterFieldValue(page, 'Email', credentials.email)
  await enterFieldValue(page, 'Password', credentials.password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('link', { name: 'Open companies' })).toBeVisible()
  await page.getByRole('link', { name: 'Open companies' }).click()

  await expect(page.getByRole('heading', { name: 'Companies' })).toBeVisible()
  await enterFieldValue(page, 'Company name', companyName)
  await page.getByRole('button', { name: 'Create company' }).click()
  const companyLink = page.getByRole('link', { name: new RegExp(companyName) })
  await expect(companyLink).toBeVisible()
  await companyLink.click()

  await expect(page.getByRole('heading', { name: companyName })).toBeVisible()
  await enterFieldValue(page, 'Contact name', contactName)
  await enterFieldValue(page, 'Email', contactEmail)
  await page.getByRole('button', { name: 'Add contact' }).click()
  await expect(page.getByText(contactName, { exact: true })).toBeVisible()
  await expect(page.getByText(contactEmail, { exact: true })).toBeVisible()

  await page.reload()
  await expect(page.getByRole('heading', { name: companyName })).toBeVisible()
  await expect(page.getByText(contactName, { exact: true })).toBeVisible()
  await expect(page.getByText(contactEmail, { exact: true })).toBeVisible()

  await page.getByRole('link', { name: 'All companies' }).click()
  await page.reload()
  await expect(page.getByRole('link', { name: new RegExp(companyName) })).toBeVisible()
})
