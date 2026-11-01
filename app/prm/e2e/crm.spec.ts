import { expect, test } from '@playwright/test'

test('PRM end-to-end flow: first-run /setup, /people search & AKAs, /people/$id provenance & interaction log, /groups & events, theme toggle, and /ask', async ({
  page,
}) => {
  await page.goto('/people')

  // If this is a fresh test database with no users yet, complete first-run setup
  if (page.url().includes('/setup')) {
    await expect(
      page.getByRole('heading', { name: 'Set up your PRM.' }),
    ).toBeVisible()
    const submitBtn = page.getByRole('button', { name: 'Create owner account' })
    await expect(submitBtn).toBeEnabled()
    await page.getByLabel('Instance name').fill("Jack Herrington's PRM")
    await page.getByLabel('Your name').fill('Jack Herrington')
    await page.getByLabel('Email').fill('jack@example.com')
    await page.getByLabel('Password (8+ characters)').fill('password1234')
    await submitBtn.click()
    await page.waitForURL((url) => !url.pathname.includes('/setup'))
  }

  await page.goto('/people')
  await expect(
    page.getByRole('heading', { name: 'People in your orbit.' }),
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
  await expect(page.getByText(/Eugene Sergueev/).first()).toBeVisible()
  await searchBox.fill('')

  // Open Eugene Sergueev's card
  await page
    .getByRole('link', {
      name: /Head of AI Platform, Flo Health/,
    })
    .first()
    .click()
  await expect(
    page.getByRole('heading', {
      name: /Head of AI Platform, Flo Health/,
    }),
  ).toBeVisible()
  // Pronouns & AKAs render on the profile card
  await expect(page.getByText('he/him').first()).toBeVisible()
  await expect(page.getByText(/aka Evgeny Sergueev/).first()).toBeVisible()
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

  // Navigate to Groups & Events
  await page.getByRole('link', { name: 'Groups & Events' }).click()
  await expect(
    page.getByRole('heading', { name: 'Groups & events.' }),
  ).toBeVisible()
  await expect(page.getByText('AI Coding Summit 2026').first()).toBeVisible()
  await expect(page.getByText("Timmy's Birthday Party").first()).toBeVisible()

  await page.getByText('AI Coding Summit 2026').first().click()
  await expect(
    page.getByRole('heading', { name: 'AI Coding Summit 2026' }),
  ).toBeVisible()
  await expect(
    page.getByRole('heading', {
      name: /High-priority targets/,
    }),
  ).toBeVisible()

  // Toggle dark/light theme from the header
  const themeBtn = page.getByRole('button', {
    name: /Switch to (dark|light) theme/,
  })
  await themeBtn.click()

  // Navigate to /ask Q&A
  await page.getByRole('link', { name: 'Ask PRM' }).click()
  await expect(
    page.getByRole('heading', { name: 'Ask the PRM.' }),
  ).toBeVisible()
  await page
    .getByRole('button', { name: 'Have I talked with Ada Lovelace?' })
    .click()
  await expect(
    page
      .getByText(
        /Not in (?:PRM|CRM) \(Ada Lovelace\)|not in the (?:PRM|CRM) yet/i,
      )
      .first(),
  ).toBeVisible()
})
