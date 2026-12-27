import { enterMix } from './audio-helpers'
import { test, expect } from '@playwright/test'
import { activeSources, observeAudio, openPrepared, openStems, wav } from './audio-helpers'

test('challenge counts reference starts and waits to start the timer until mixing', async ({ page }) => {
  await page.clock.install()
  await openPrepared(page, 'Challenge')
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await expect(page.locator('.source-switch').getByRole('button', { name: /^Reference/ })).toContainText('1 left')
  await page.clock.fastForward(5_000)
  await expect(page.getByText('3:00 left', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Pause', exact: true }).click()
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await expect(page.locator('.source-switch').getByRole('button', { name: /^Reference/ })).toContainText('0 left')
  await page.getByRole('button', { name: 'Pause', exact: true }).click()
  await enterMix(page)
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await page.clock.fastForward(1_100)
  await expect(page.getByText('2:59 left', { exact: true })).toBeVisible()
})

test('challenge expiry scores the final-second fader state once', async ({ page }) => {
  await page.addInitScript(() => { Math.random = () => 0.5 })
  await page.clock.install()
  await openPrepared(page, 'Challenge')
  await enterMix(page)
  if (await page.getByRole('button', { name: 'Play', exact: true }).isVisible()) await page.getByRole('button', { name: 'Play', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible()
  await page.clock.fastForward(179_000)
  await page.getByRole('slider', { name: 'drums level' }).press('Home')
  await page.getByRole('slider', { name: 'bass level' }).press('Home')
  await page.clock.fastForward(1_100)
  await expect(page.getByText('Mix checked', { exact: true })).toBeVisible()
  await expect(page.getByText('Silent', { exact: true })).toHaveCount(2)
  await page.clock.fastForward(10_000)
  await expect(page.getByText('Mix checked', { exact: true })).toHaveCount(1)
  const scores = await page.evaluate(() => JSON.parse(localStorage.getItem('mixing-game-high-scores') || '[]'))
  expect(scores).toHaveLength(0)
})

test('back cancels challenge expiry', async ({ page }) => {
  await page.clock.install()
  await openPrepared(page, 'Challenge')
  await enterMix(page)
  if (await page.getByRole('button', { name: 'Play', exact: true }).isVisible()) await page.getByRole('button', { name: 'Play', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Back to sessions', exact: true }).click()
  await page.clock.fastForward(181_000)
  await expect(page.getByRole('button', { name: 'Mix demo', exact: true })).toBeVisible()
  await expect(page.getByText('Mix checked', { exact: true })).not.toBeVisible()
  const scores = await page.evaluate(() => JSON.parse(localStorage.getItem('mixing-game-high-scores') || '[]'))
  expect(scores).toHaveLength(0)
})

test('blocked browser storage does not stop mixing or results', async ({ page }) => {
  await page.addInitScript(() => {
    Storage.prototype.setItem = () => { throw new Error('blocked') }
    Object.defineProperty(window, 'indexedDB', { get() { throw new Error('blocked') } })
  })
  await openPrepared(page, 'Ear training')
  await enterMix(page)
  await page.getByRole('button', { name: 'Check mix', exact: true }).click()
  await expect(page.getByText('Mix checked', { exact: true })).toBeVisible()
})

test('a delayed audio resume cannot start after leaving the session', async ({ page }) => {
  await observeAudio(page)
  await openStems(page)
  if (await page.getByRole('button', { name: 'Pause', exact: true }).isVisible()) await page.getByRole('button', { name: 'Pause', exact: true }).click()
  await page.evaluate(() => {
    const context = window.__audio.contexts[0]
    context.resume = () => new Promise<void>((resolve) => {
      ;(window as unknown as { releaseResume: () => void }).releaseResume = resolve
    })
  })
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await page.getByRole('button', { name: 'Back to sessions', exact: true }).click()
  await page.evaluate(() => (window as unknown as { releaseResume: () => void }).releaseResume())
  await expect.poll(async () => (await activeSources(page)).length).toBe(0)
  await expect(page.getByRole('button', { name: 'Mix demo', exact: true })).toBeVisible()
})

test('malformed saved scores do not stop the session screen', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('mixing-game-high-scores', JSON.stringify({ malformed: true })))
  await page.goto('/')
  await expect(page.getByRole('button', { name: 'Mix demo', exact: true })).toBeEnabled()
})

test('leaving during a pending file read preserves the previous session', async ({ page }) => {
  await observeAudio(page)
  await openStems(page)
  await page.evaluate(() => {
    const context = window.__audio.contexts[0]
    const decode = context.decodeAudioData.bind(context)
    context.decodeAudioData = ((buffer: ArrayBuffer) => decode(buffer).then((audio) => {
      ;(window as unknown as { replacementDecoded: boolean }).replacementDecoded = true
      return audio
    })) as typeof context.decodeAudioData
    const read = File.prototype.arrayBuffer
    File.prototype.arrayBuffer = function () {
      if (this.name !== 'replacement.wav') return read.call(this)
      return new Promise<ArrayBuffer>((resolve, reject) => {
        ;(window as unknown as { releaseFileRead: () => Promise<void> }).releaseFileRead = () => read.call(this).then(resolve, reject)
      })
    }
  })
  await page.getByLabel('Open stems', { exact: true }).setInputFiles(wav('replacement.wav'))
  await expect.poll(() => page.evaluate(() => typeof (window as unknown as { releaseFileRead?: () => void }).releaseFileRead)).toBe('function')
  await page.getByRole('button', { name: 'Back to sessions', exact: true }).click()
  await page.evaluate(() => (window as unknown as { releaseFileRead: () => Promise<void> }).releaseFileRead())
  expect(await page.evaluate(() => (window as unknown as { replacementDecoded?: boolean }).replacementDecoded)).toBeUndefined()
  await expect(page.getByRole('button', { name: 'Mix demo', exact: true })).toBeEnabled()
  await expect.poll(async () => (await activeSources(page)).length).toBe(0)
  await page.getByRole('button', { name: /BACK TO YOUR FADERS/ }).click()
  await expect(page.getByRole('slider', { name: 'drums level' })).toBeVisible()
  await expect(page.getByRole('slider', { name: 'bass level' })).toBeVisible()
  await expect(page.getByRole('slider', { name: 'replacement level' })).not.toBeVisible()
  await expect(page.getByRole('main').getByRole('alert')).not.toBeVisible()
})
