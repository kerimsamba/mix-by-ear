import { test, expect } from '@playwright/test'
import { observeAudio, outputRms } from './audio-helpers'

test('opens the prepared demo in reference-listening with silent playable faders', async ({ page }) => {
  await observeAudio(page)
  await page.goto('/')
  await expect(page.getByLabel('Open stems', { exact: true })).toBeAttached()
  await page.getByRole('button', { name: 'Mix demo', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Hear the original balance' })).toBeVisible()
  await expect(page.getByRole('slider', { name: /level$/ })).toHaveCount(6)
  await expect(page.getByRole('slider', { name: 'Drums level' })).toHaveAttribute('aria-valuenow', '0')
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await expect.poll(() => outputRms(page)).toBeGreaterThan(0.001)
  await page.getByRole('button', { name: 'Pause', exact: true }).click()
  await expect.poll(() => outputRms(page)).toBeLessThan(0.0001)
})

test('keyboard activation also starts the demo', async ({ page }) => {
  await page.goto('/')
  const demo = page.getByRole('button', { name: 'Mix demo', exact: true })
  await demo.focus()
  await demo.press('Enter')
  await expect(page.getByRole('heading', { name: 'Hear the original balance' })).toBeVisible()
})

test('Pixel 8 layout fits and provides large touch controls', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'pixel-8', 'Pixel 8 specific layout checks')
  await page.goto('/')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(412)
  await page.getByRole('button', { name: 'Mix demo', exact: true }).tap()
  const transport = page.getByRole('button', { name: 'Play', exact: true })
  await expect(transport).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(412)
  for (const name of ['Play', 'Your mix', 'Reference', 'Loop', 'Back to sessions']) {
    const box = await page.getByRole('button', { name, exact: true }).boundingBox()
    expect(box, name).not.toBeNull()
    expect(box!.width, `${name} width`).toBeGreaterThanOrEqual(44)
    expect(box!.height, `${name} height`).toBeGreaterThanOrEqual(44)
  }
  const transportBox = await transport.boundingBox()
  expect(transportBox!.y + transportBox!.height).toBeLessThanOrEqual(915)
})
