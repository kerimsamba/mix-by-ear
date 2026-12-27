import { test, expect } from '@playwright/test'

test('unconfigured cloud does not obstruct choosing local audio', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByLabel('Open stems', { exact: true })).toBeAttached()
  await expect(page.getByRole('button', { name: 'Mix demo', exact: true })).toBeEnabled()
  await expect(page.getByText(/cloud saving is not configured/i)).not.toBeVisible()
  await expect(page.getByText(/instruction\.md/i)).not.toBeVisible()
})
