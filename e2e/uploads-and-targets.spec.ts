import { enterMix } from './audio-helpers'
import { test, expect, type Page } from '@playwright/test'
import { openPrepared, openStems, preparedFiles, preparedZip, wav, setFaderDb } from './audio-helpers'

async function startPrepared(page: Page) {
  await enterMix(page)
  await expect(page.getByRole('button', { name: 'Your mix', exact: true })).toHaveAttribute('aria-pressed', 'true')
}

test('plain audio imports support training and same-visit resume', async ({ page }) => {
  await openStems(page, 'Ear training')
  await expect(page.getByRole('slider', { name: 'drums level' })).toHaveAttribute('aria-valuenow', '0')
  await startPrepared(page)
  await expect(page.getByRole('button', { name: 'Check mix', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Back to sessions', exact: true }).click()
  await page.getByRole('button', { name: /BACK TO YOUR FADERS/ }).click()
  await expect(page.getByRole('slider', { name: 'drums level' })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('slider', { name: /level$/ })).toHaveCount(0)
})

test('invalid prepared metadata is actionable and does not fall back to unity scoring', async ({ page }) => {
  await openStems(page)
  const invalid = { name: 'mixing-game-song.v1.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ kind: 'mixing-game-prepared-song', schemaVersion: 1 })) }
  await page.getByLabel('Open stems', { exact: true }).setInputFiles([wav('replacement.wav'), invalid])
  await expect(page.locator('.status-note[role="alert"]')).toContainText('Invalid prepared-song metadata: songId is missing')
  await expect(page.getByRole('slider', { name: 'drums level' })).toBeVisible()
  await expect(page.getByRole('slider', { name: 'replacement level' })).toHaveCount(0)
})

test('prepared sessions open on reference, start explicitly, and reset playable faders to silence', async ({ page }) => {
  await openPrepared(page)
  await expect(page.getByRole('button', { name: 'Reference', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('slider', { name: 'drums level' })).toHaveAttribute('aria-valuenow', '0')
  await expect(page.getByRole('slider', { name: 'bass level' })).toHaveAttribute('aria-valuenow', '0')
  await expect(page.getByRole('slider', { name: 'other level' })).toHaveAttribute('aria-disabled', 'true')
  await expect(page.locator('.fader-target')).toHaveCount(0)
  await startPrepared(page)
  await page.getByRole('button', { name: 'Show hints', exact: true }).click()
  await expect(page.locator('.fader-target')).toHaveCount(3)
  await page.getByRole('slider', { name: 'drums level' }).press('End')
  await page.getByRole('button', { name: 'Reset faders', exact: true }).first().click()
  await expect(page.getByRole('slider', { name: 'drums level' })).toHaveAttribute('aria-valuenow', '0')
  await page.getByRole('button', { name: 'Check mix', exact: true }).click()
  await page.getByRole('button', { name: 'Try again', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Hear the original balance' })).toBeVisible()
  await expect(page.getByRole('slider', { name: 'drums level' })).toHaveAttribute('aria-valuenow', '0')
  await expect(page.getByRole('button', { name: 'Reference', exact: true })).toHaveAttribute('aria-pressed', 'true')
})

test('signed dB feedback is symmetric, exact matches round on target, and silence is explicit', async ({ page }) => {
  await openPrepared(page, 'Ear training', { anchor: null })
  await startPrepared(page)
  await setFaderDb(page, 'drums level', -8)
  await setFaderDb(page, 'bass level', -10)
  await setFaderDb(page, 'other level', -9)
  await page.getByRole('slider', { name: 'Master volume' }).fill('0')
  await page.getByRole('button', { name: 'Check mix', exact: true }).click()
  await expect(page.getByText('1.0 dB too high', { exact: true })).toBeVisible()
  await expect(page.getByText('1.0 dB too low', { exact: true })).toBeVisible()
  await expect(page.getByText('On target', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Try again', exact: true }).click()
  await startPrepared(page)
  await page.getByRole('button', { name: 'Check mix', exact: true }).click()
  await expect(page.getByText('Silent', { exact: true })).toHaveCount(3)
})

test('mute and solo affect results while anchor and prepared-silent stems are excluded', async ({ page }) => {
  await openPrepared(page, 'Ear training', { includeSilent: true })
  await startPrepared(page)
  await setFaderDb(page, 'drums level', -9)
  await setFaderDb(page, 'bass level', -9)
  await page.getByRole('button', { name: 'Mute Drums', exact: true }).click()
  await page.getByRole('button', { name: 'Solo Bass', exact: true }).click()
  await page.getByRole('button', { name: 'Check mix', exact: true }).click()
  await expect(page.locator('.result-stems').getByText('Drums', { exact: true }).locator('..')).toContainText('Silent')
  await expect(page.locator('.result-stems').getByText('Bass', { exact: true }).locator('..')).toContainText('On target')
  await expect(page.getByText('Other', { exact: true })).toHaveCount(0)
  await expect(page.getByText('Silent', { exact: true })).toHaveCount(1)
})

test('changing the anchor starts a fresh reference-listening attempt', async ({ page }) => {
  await openPrepared(page)
  await page.getByRole('button', { name: 'Unpin Other', exact: true }).click()
  await page.getByRole('button', { name: 'Pin Drums', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Reference', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('slider', { name: 'bass level' })).toHaveAttribute('aria-valuenow', '0')
  await expect(page.getByRole('slider', { name: 'drums level' })).toHaveAttribute('aria-disabled', 'true')
})

test('historical percentage scores are preserved but prepared results do not update them', async ({ page }) => {
  const historical = [{ score: 88, gameMode: 'training', timestamp: 1, trackName: 'Old song' }]
  await page.addInitScript((scores) => localStorage.setItem('mixing-game-high-scores', JSON.stringify(scores)), historical)
  await openPrepared(page)
  await startPrepared(page)
  await page.getByRole('button', { name: 'Check mix', exact: true }).click()
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('mixing-game-high-scores') || '[]'))).toEqual(historical)
  await expect(page.getByText('PERSONAL BEST', { exact: true })).toHaveCount(0)
})

test('prepared metadata file is accepted alongside its audio files', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Open stems', { exact: true }).setInputFiles(preparedFiles())
  await expect(page.getByRole('heading', { name: 'Prepared test' })).toBeVisible()
})

test('a single complete ZIP imports the prepared package', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Open stems', { exact: true }).setInputFiles(preparedZip())
  await expect(page.getByRole('heading', { name: 'Hear the original balance' })).toBeVisible()
})
