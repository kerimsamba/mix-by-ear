import { enterMix } from './audio-helpers'
import { test, expect } from '@playwright/test'

for (const width of [360, 412]) test(`${width}: channel buttons reach both ends without changing full-height faders`, async ({ page }) => {
  await page.setViewportSize({ width, height: 915 })
  await page.goto('/')
  await page.getByRole('button', { name: 'Mix demo', exact: true }).click()
  await enterMix(page)
  const sliders = page.getByRole('slider', { name: /level$/ })
  const values = () => sliders.evaluateAll(elements => elements.map(element => element.getAttribute('aria-valuenow')))
  const before = await values()
  const left = page.getByRole('button', { name: 'Scroll channels left' })
  const right = page.getByRole('button', { name: 'Scroll channels right' })
  await expect(left).toBeDisabled()
  await expect(right).toBeEnabled()
  for (const button of [left, right]) {
    const box = await button.boundingBox()
    expect(box!.y + box!.height).toBeLessThanOrEqual((await sliders.first().boundingBox())!.y)
    expect(box!.height).toBeGreaterThanOrEqual(60)
    expect(box!.width).toBeGreaterThan(140)
  }
  expect((await sliders.first().boundingBox())!.height).toBe(216)
  for (let i = 0; i < 5 && await right.isEnabled(); i++) {
    await right.click()
    await page.waitForTimeout(400)
  }
  await expect(right).toBeDisabled()
  await expect(left).toBeEnabled()
  await page.screenshot({ path: 'test-results/mixing-game-channel-navigation.png', fullPage: true })
  for (let i = 0; i < 5 && await left.isEnabled(); i++) {
    await left.click()
    await page.waitForTimeout(400)
  }
  await expect(left).toBeDisabled()
  expect(await values()).toEqual(before)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
})

for (const [width, height] of [[390, 844], [1280, 900]]) {
  test(`${width}: mute and solo clear the transport on opening the mix`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await page.goto('/')
    await page.getByRole('button', { name: 'Mix demo', exact: true }).click()
    await enterMix(page)
    const dock = await page.getByRole('region', { name: 'Playback controls' }).boundingBox()
    for (const name of ['Mute Drums', 'Solo Drums']) {
      const button = await page.getByRole('button', { name, exact: true }).boundingBox()
      expect(button!.y + button!.height).toBeLessThanOrEqual(dock!.y)
    }
  })
}
