import { enterMix } from './audio-helpers'
import { expect, test } from '@playwright/test'
import { observeAudio, outputRms } from './audio-helpers'

test('real prepared package decodes, opens on reference, and A/B uses calibrated output', async ({ page }) => {
  const packagePath = process.env.REAL_PREPARED_PACKAGE
  test.skip(!packagePath, 'Set REAL_PREPARED_PACKAGE for the physical package acceptance run')
  test.setTimeout(180_000)
  await observeAudio(page)
  await page.goto('/')
  await page.getByLabel('Open stems', { exact: true }).setInputFiles(packagePath!)
  await expect(page.getByRole('heading', { name: 'Sweet Emotion', exact: true })).toBeVisible({ timeout: 120_000 })
  await expect(page.getByRole('heading', { name: 'Hear the original balance' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Reference', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('slider', { name: 'Vocals level' })).toHaveAttribute('aria-valuenow', '0')
  await expect(page.getByRole('slider', { name: 'Other level' })).toHaveAttribute('aria-disabled', 'true')
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await expect.poll(() => outputRms(page), { timeout: 15_000 }).toBeGreaterThan(0.0001)
  const position = page.getByRole('slider', { name: 'Playback position' })
  await position.fill('30')
  const before = Number(await position.inputValue())
  await enterMix(page)
  await expect(page.getByRole('button', { name: 'Your mix', exact: true })).toHaveAttribute('aria-pressed', 'true')
  expect(Number(await position.inputValue())).toBeGreaterThanOrEqual(before)
  await expect.poll(() => outputRms(page)).toBeGreaterThan(0.00001)
})
