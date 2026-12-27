import { expect, test } from '@playwright/test'
import { relativeFeedback } from '../lib/attempt-calibration'
import { openStems, observeAudio, setFaderDb } from './audio-helpers'

test('relative chart removes shared offsets and preserves pair distances without rounding', () => {
  const values = (errors: (number | null)[]) => relativeFeedback(errors.map((errorDb, index) => ({ name: String(index), errorDb }))).map(stem => stem.errorDb)
  expect(values([2, 2.5])).toEqual([-0.25, 0.25])
  expect(values([4, 4])).toEqual([0, 0])
  expect(values([2, -2.5])).toEqual([2.25, -2.25])
  const close = values([2.04, 2.06])
  expect(close[1]! - close[0]!).toBeCloseTo(0.02, 10)
  expect(values([2, 2.5, null])).toEqual([-0.25, 0.25, null])
  expect(values([null, 2])).toEqual([null, null])
  expect(values([null, null])).toEqual([null, null])
  expect(values([0])).toEqual([null])
  const errors = [-2, 0, 0.5, 3]
  const shifted = values(errors.map(value => value + 5))
  expect(shifted).toEqual(values(errors))
})

test('results show relative errors independent of output, and handle mute and solo', async ({ page }, testInfo) => {
  await page.addInitScript(() => { Math.random = () => 0.5 })
  await openStems(page, 'Ear training')
  for (const state of ['balanced', 'mute', 'solo']) {
    await page.getByRole('button', { name: 'Play', exact: true }).click()
    await setFaderDb(page, 'bass level', -7)
    await setFaderDb(page, 'drums level', -6.5)
    await page.getByRole('slider', { name: 'Master volume' }).fill('0')
    if (state === 'mute') await page.getByRole('button', { name: 'Mute bass', exact: true }).click()
    if (state === 'solo') await page.getByRole('button', { name: 'Solo drums', exact: true }).click()
    await page.getByRole('button', { name: 'Check mix', exact: true }).click()
    const chart = page.getByRole('region', { name: 'Relative balance' })
    if (state === 'balanced') {
      await expect(chart.getByRole('img', { name: 'bass: -0.25 dB from the average stem error', exact: true })).toBeVisible()
      await expect(chart.getByRole('img', { name: 'drums: 0.25 dB from the average stem error', exact: true })).toBeVisible()
      await expect(page.locator('.result-stems')).toContainText('2.0 dB too high')
      await expect(page.locator('.result-stems')).toContainText('2.5 dB too high')
    } else {
      await expect(chart).toContainText('Relative comparison needs two audible, unpinned stems.')
      await expect(chart.locator('.balance-dot')).toHaveCount(0)
    }
    if (state === 'balanced') {
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width)
      await page.screenshot({ path: testInfo.outputPath('relative-balance.png'), fullPage: true })
    }
    await page.getByRole('button', { name: 'Try again', exact: true }).click()
  }
})

test('failed Play keeps pins editable; keyboard Play starts on reference and retry restores setup', async ({ page }) => {
  await observeAudio(page)
  await openStems(page, 'Ear training')
  await expect(page.getByRole('button', { name: 'Start mixing', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Your mix', exact: true })).toBeDisabled()
  await page.evaluate(() => {
    const context = window.__audio.contexts[0]
    const resume = context.resume.bind(context)
    context.resume = () => { context.resume = resume; return Promise.reject(new Error('test blocked resume')) }
  })
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await expect(page.getByText('Audio could not start. Tap play to try again.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Pin bass', exact: true })).toBeEnabled()
  await expect(page.getByRole('button', { name: 'Check mix', exact: true })).toHaveCount(0)
  await page.locator('body').click({ position: { x: 1, y: 1 } })
  await page.keyboard.press('Space')
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Reference', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('button', { name: 'Pin bass', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Check mix', exact: true }).click()
  await page.getByRole('button', { name: 'Try again', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Pin bass', exact: true })).toBeEnabled()
  await expect(page.getByRole('button', { name: 'Your mix', exact: true })).toBeDisabled()
})

test('switching to Your mix during playback starts the challenge timer only then', async ({ page }) => {
  await page.clock.install()
  await openStems(page, 'Challenge')
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await page.clock.fastForward(1_100)
  await expect(page.getByText('3:00 left', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Your mix', exact: true }).click()
  await page.clock.fastForward(1_100)
  await expect(page.getByText('2:59 left', { exact: true })).toBeVisible()
})

for (const width of [360, 412]) test(`${width}: relative chart stays compact with six stems and silence`, async ({ page }, testInfo) => {
  await page.setViewportSize({ width, height: 915 })
  await page.addInitScript(() => { Math.random = () => 0.5 })
  await page.goto('/')
  await page.getByRole('button', { name: 'Mix demo', exact: true }).click()
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  const sliders = page.getByRole('slider', { name: /level$/ })
  for (const slider of await sliders.all()) {
    if (await slider.getAttribute('aria-disabled') !== 'true') await slider.press('End')
  }
  await page.getByRole('button', { name: 'Mute Drums', exact: true }).click()
  await page.getByRole('button', { name: 'Check mix', exact: true }).click()
  const chart = page.getByRole('region', { name: 'Relative balance' })
  await expect(chart.locator('.balance-dot')).toHaveCount(5)
  await expect(chart).toContainText('Silent · not compared')
  expect(await chart.locator('.balance-dot').evaluateAll(nodes => nodes.every(node => (node as HTMLElement).style.left === '50%'))).toBe(true)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
  await page.screenshot({ path: testInfo.outputPath(`balance-chart-${width}.png`), fullPage: true })
})
