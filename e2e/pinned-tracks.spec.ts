import { enterMix } from './audio-helpers'
import { test, expect } from '@playwright/test'
import { wav, setFaderDb, observeAudio, activeSources, audibleSources } from './audio-helpers'

for (const count of [4, 6]) {
  test(`${count} stems support multiple pins, retries, and practising every stem`, async ({ page }) => {
    await observeAudio(page)
    await page.addInitScript(() => { Math.random = () => 0.5 })
    await page.goto('/')
    const names = ['Other', 'Drums', 'Bass', 'Vocals', 'Guitar', 'Piano'].slice(0, count)
    await page.getByLabel('Open stems', { exact: true }).setInputFiles(names.map(name => wav(`${name}.wav`)))
    await expect(page.getByRole('button', { name: 'Unpin Other', exact: true })).toHaveAttribute('aria-pressed', 'true')
    for (const name of names.slice(1, -1)) await page.getByRole('button', { name: `Pin ${name}`, exact: true }).click()
    await expect(page.getByRole('button', { name: `Pin ${names.at(-1)}`, exact: true })).toBeDisabled()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width)
    if (count === 6) await page.screenshot({ path: 'test-results/mixing-game-pins.png', fullPage: true })
    await enterMix(page)
    await page.getByRole('button', { name: 'Show hints', exact: true }).click()
    await expect(page.getByText('On target', { exact: true })).toHaveCount(count - 1)
    await page.getByRole('button', { name: 'Reset faders', exact: true }).click()
    await expect(page.getByText('On target', { exact: true })).toHaveCount(count - 1)
    await page.getByRole('button', { name: 'Play', exact: true }).click()
    await expect.poll(async () => (await activeSources(page)).slice(0, count).filter(source => (source.gain ?? 0) > 0.99).length).toBe(count - 1)
    await expect.poll(() => audibleSources(page)).toBe(count - 1)
    await page.getByRole('button', { name: 'Check mix', exact: true }).click()
    await expect(page.locator('.result-stems > div')).toHaveCount(1)
    await page.getByRole('button', { name: 'Try again', exact: true }).click()
    for (const name of names.slice(0, -1)) await page.getByRole('button', { name: `Unpin ${name}`, exact: true }).click()
    await expect(page.getByRole('slider', { name: /level$/ }).and(page.locator('[aria-disabled="true"]'))).toHaveCount(0)
    await enterMix(page)
    for (const name of names) await setFaderDb(page, `${name} level`, -9)
    await page.getByRole('button', { name: 'Check mix', exact: true }).click()
    await expect(page.getByText('On target', { exact: true })).toHaveCount(count)
  })
}
