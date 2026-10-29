import { expect, test } from '@playwright/test'

test('CRM smoke flow: /people search & facets, /people/$id provenance & interaction log, /events/$id grouping, and /ask', async ({
  page,
}) => {
  await page.goto('/people')
  await expect(
    page.getByRole('heading', { name: 'People in your orbit' }),
  ).toBeVisible()

  // Cards lead with what-they-do headline
  await expect(
    page.getByText(
      /Head of AI Platform, Flo Health — coding-agent memory & evaluation pipelines at scale/,
    ),
  ).toBeVisible()

  // Search by what-they-do
  const searchBox = page.getByRole('searchbox')
  await searchBox.fill('coding-agent memory')
  await expect(page.getByText('Eugene Sergueev')).toBeVisible()
  await searchBox.fill('')

  // Open Eugene Sergueev's card
  await page.getByText('Eugene Sergueev').first().click()
  await expect(
    page.getByRole('heading', {
      name: /Head of AI Platform, Flo Health/,
    }),
  ).toBeVisible()
  await expect(
    page.getByRole('heading', { name: 'Field provenance' }),
  ).toBeVisible()
  await expect(page.getByText('LOW / INFERRED').first()).toBeVisible()

  // Log an interaction from the card
  const form = page.getByRole('form', { name: 'Log an interaction' })
  await form
    .getByLabel('One-line summary')
    .fill('Caught up in the speaker lounge about Durable Objects')
  await form.getByRole('button', { name: 'Log interaction' }).click()
  await expect(
    page
      .getByText('Caught up in the speaker lounge about Durable Objects')
      .first(),
  ).toBeVisible()

  // Navigate to Summit 2026 event target map
  await page.getByRole('link', { name: 'Summit 2026', exact: true }).click()
  await expect(
    page.getByRole('heading', { name: 'AI Coding Summit 2026' }),
  ).toBeVisible()
  await expect(
    page.getByRole('heading', {
      name: /High-priority targets/,
    }),
  ).toBeVisible()

  // Navigate to /ask Q&A
  await page.getByRole('link', { name: 'Ask CRM' }).click()
  await expect(
    page.getByRole('heading', { name: 'Ask the CRM' }),
  ).toBeVisible()
  await page
    .getByRole('button', { name: 'Have I talked with Ada Lovelace?' })
    .click()
  await expect(page.getByText(/Not in CRM \(Ada Lovelace\)/)).toBeVisible()
  await expect(
    page.getByRole('button', { name: 'Snoop the web for this' }),
  ).toBeVisible()
})
