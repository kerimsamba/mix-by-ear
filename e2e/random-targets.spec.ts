import { enterMix } from './audio-helpers'
import { expect, test } from '@playwright/test'
import { activeSources, observeAudio, openStems, openPrepared, outputRms, preparedFiles, setFaderDb, wav } from './audio-helpers'
import fs from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { songOutputGain } from '../lib/attempt-calibration'

for (const input of ['plain', 'prepared', 'demo']) {
  test(`${input}: maximum faders overshoot every scored stem`, async ({ page }) => {
    await page.addInitScript(() => { Math.random = () => 0.5 })
    if (input === 'prepared') await openPrepared(page)
    else if (input === 'plain') await openStems(page, 'Ear training')
    else {
      await page.goto('/')
      await page.getByRole('button', { name: 'Mix demo', exact: true }).click()
    }
    await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible()
    await expect(page.locator('.fader-target')).toHaveCount(0)
    await enterMix(page)
    for (const slider of await page.getByRole('slider', { name: /level$/ }).all()) {
      if (await slider.getAttribute('aria-disabled') !== 'true') await slider.press('End')
    }
    await page.getByRole('button', { name: 'Check mix', exact: true }).click()
    const statuses = await page.locator('.result-stems > div > span').allTextContents()
    expect(statuses.length).toBeGreaterThan(0)
    expect(statuses.every((status) => status === '9.0 dB too high')).toBe(true)
  })
}

test('plain target positions restore audible unity and match the synthesized reference', async ({ page }) => {
  await observeAudio(page)
  await page.addInitScript(() => { Math.random = () => 0.5 })
  await openStems(page, 'Ear training')
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await expect.poll(() => outputRms(page)).toBeGreaterThan(0.005)
  // The first audible frame can still be mostly pre-roll. Wait on the audio
  // clock for the 8 ms gain ramp and a complete analyser window before
  // comparing the steady mix against this constant sine-wave reference.
  const settledAt = await page.evaluate(() => {
    const analyser = window.__audio.analysers[0]
    return analyser.context.currentTime + 8 * 0.008 + analyser.fftSize / analyser.context.sampleRate
  })
  await page.waitForFunction(time => window.__audio.analysers[0].context.currentTime >= time, settledAt)
  const referenceRms = await outputRms(page)
  expect(referenceRms).toBeGreaterThan(0.005)
  await enterMix(page)
  await setFaderDb(page, 'drums level', -9)
  await setFaderDb(page, 'bass level', -9)
  await expect.poll(async () => (await activeSources(page))[0].gain).toBeCloseTo(1, 5)
  await expect.poll(async () => (await activeSources(page))[1].gain).toBeCloseTo(1, 5)
  await expect.poll(async () => (await outputRms(page)) / referenceRms).toBeCloseTo(1, 1)
  await page.getByRole('button', { name: 'Show hints', exact: true }).click()
  await expect(page.locator('.channel-hint').filter({ hasText: /^On target$/ })).toHaveCount(2)
  await setFaderDb(page, 'bass level', -8.9)
  await expect(page.locator('.channel-hint').filter({ hasText: /^0.1 dB too high$/ })).toHaveCount(1)
  await page.getByRole('slider', { name: 'Master volume' }).fill('0')
  await page.getByRole('button', { name: 'Check mix', exact: true }).click()
  await expect(page.locator('.result-stems')).toContainText('On target')
  await expect(page.locator('.result-stems')).toContainText('0.1 dB too high')
})

test('reset, transport and resume keep targets; retry changes targets but preserves the loop and headroom', async ({ page }) => {
  await observeAudio(page)
  await page.addInitScript(() => { Math.random = () => 0.5 })
  await openStems(page, 'Ear training')
  await enterMix(page)
  await page.getByRole('button', { name: 'Show hints', exact: true }).click()
  const targetStyles = () => page.locator('.fader-target').evaluateAll((elements) => elements.map((element) => element.getAttribute('style')))
  const before = await targetStyles()
  await page.evaluate(() => { Math.random = () => 0.25 })
  await setFaderDb(page, 'drums level', -9)
  await page.getByRole('slider', { name: 'Loop start', exact: true }).press('ArrowRight')
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  const outputBefore = await page.evaluate(() => window.__audio.gains[2].node.gain.value)
  await page.getByRole('button', { name: 'Reference', exact: true }).click()
  await page.getByRole('button', { name: 'Your mix', exact: true }).click()
  await page.getByRole('button', { name: 'Mute bass', exact: true }).click()
  await page.getByRole('button', { name: 'Reset faders', exact: true }).first().click()
  expect(await targetStyles()).toEqual(before)
  await expect(page.getByRole('button', { name: 'Mute bass', exact: true })).toHaveAttribute('aria-pressed', 'false')
  await expect(page.getByRole('slider', { name: 'drums level' })).toHaveAttribute('aria-valuenow', '0')
  await page.getByRole('button', { name: 'Back to sessions', exact: true }).first().click()
  await page.getByRole('button', { name: /BACK TO YOUR FADERS/ }).click()
  expect(await targetStyles()).toEqual(before)
  await page.getByRole('button', { name: 'Check mix', exact: true }).click()
  await page.getByRole('button', { name: 'Try again', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Hear the original balance' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible()
  await expect(page.getByRole('slider', { name: 'Loop start', exact: true })).toHaveAttribute('aria-valuenow', '0.1')
  expect(await page.evaluate(() => window.__audio.gains[2].node.gain.value)).toBeCloseTo(outputBefore, 8)
  await enterMix(page)
  await page.getByRole('button', { name: 'Show hints', exact: true }).click()
  expect(await targetStyles()).not.toEqual(before)
  await setFaderDb(page, 'drums level', -12)
  await setFaderDb(page, 'bass level', -12)
  await page.getByRole('button', { name: 'Check mix', exact: true }).click()
  await expect(page.getByText('On target', { exact: true })).toHaveCount(2)
})

test('plain imports honour supplied reference and optional Other anchor without randomising on anchor selection', async ({ page }) => {
  await observeAudio(page)
  await page.addInitScript(() => { Math.random = () => 0.5 })
  await page.goto('/')
  await page.getByLabel('Reference track', { exact: true }).setInputFiles(wav('reference.wav', 9))
  await page.getByLabel('Open stems', { exact: true }).setInputFiles([wav('drums.wav'), wav('Other.wav')])
  await expect(page.getByRole('slider', { name: 'Other level' })).toHaveAttribute('aria-disabled', 'true')
  await page.evaluate(() => { Math.random = () => 0.25 })
  await page.getByRole('button', { name: 'Unpin Other', exact: true }).click()
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await expect.poll(async () => (await activeSources(page)).length).toBe(3)
  expect((await activeSources(page))[2].duration).toBe(9)
  await enterMix(page)
  await setFaderDb(page, 'drums level', -9)
  await setFaderDb(page, 'Other level', -9)
  await page.getByRole('button', { name: 'Check mix', exact: true }).click()
  await expect(page.getByText('On target', { exact: true })).toHaveCount(2)
})

test('silent imports cannot produce an empty successful result, and a lone audible stem cannot be anchored', async ({ page }) => {
  const silent = wav('silent.wav')
  silent.buffer.fill(0, 44)
  await page.goto('/')
  await page.getByLabel('Open stems', { exact: true }).setInputFiles(silent)
  await expect(page.getByText(/These stems contain no audible material/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Check mix', exact: true })).toHaveCount(0)
  await page.getByLabel('Open stems', { exact: true }).setInputFiles([silent, wav('Other.wav')])
  await expect(page.getByRole('slider', { name: 'Other level' })).toHaveAttribute('aria-disabled', 'false')
  await expect(page.getByRole('button', { name: 'Pin Other', exact: true })).toBeDisabled()
  await enterMix(page)
  await page.getByRole('button', { name: 'Check mix', exact: true }).click()
  await expect(page.locator('.result-stems > div')).toHaveCount(1)
})

test('free mode uses raw gain; entering either scored mode creates a fresh calibration', async ({ page }) => {
  await observeAudio(page)
  await openStems(page)
  await page.getByRole('slider', { name: 'drums level' }).press('End')
  await expect.poll(async () => (await activeSources(page))[0].gain).toBeCloseTo(1, 5)
  await page.evaluate(() => { Math.random = () => 0.5 })
  await page.getByRole('button', { name: 'Back to sessions', exact: true }).first().click()
  await page.getByRole('button', { name: 'Ear training', exact: true }).click()
  await page.getByRole('button', { name: /BACK TO YOUR FADERS/ }).click()
  await enterMix(page)
  await setFaderDb(page, 'drums level', -9)
  await page.getByRole('button', { name: 'Check mix', exact: true }).click()
  await expect(page.locator('.result-stems')).toContainText('On target')
  await page.evaluate(() => { Math.random = () => 0.25 })
  await page.getByRole('button', { name: 'Back to sessions', exact: true }).first().click()
  await page.getByRole('button', { name: 'Challenge', exact: true }).click()
  await page.getByRole('button', { name: /BACK TO YOUR FADERS/ }).click()
  await enterMix(page)
  await setFaderDb(page, 'drums level', -12)
  await page.getByRole('button', { name: 'Check mix', exact: true }).click()
  await expect(page.locator('.result-stems')).toContainText('On target')
})

test('invalid replacement metadata preserves the current random targets', async ({ page }) => {
  await openPrepared(page, 'Ear training', { anchor: null })
  const corrupt = preparedFiles()
  corrupt[0].buffer.fill(0, 44)
  await page.getByLabel('Open stems', { exact: true }).setInputFiles(corrupt)
  await expect(page.locator('.status-note[role="alert"]')).toContainText('metadata')
  await enterMix(page)
  await setFaderDb(page, 'drums level', -9)
  await page.getByRole('button', { name: 'Check mix', exact: true }).click()
  await expect(page.locator('.result-stems')).toContainText('On target')
})

test('a touch drag reaches the randomized target and changes actual scored playback', async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== 'pixel-8', 'Android touch input')
  await observeAudio(page)
  await page.addInitScript(() => { Math.random = () => 0.5 })
  await openStems(page, 'Ear training')
  await enterMix(page)
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  const slider = page.getByRole('slider', { name: 'drums level' })
  await slider.scrollIntoViewIfNeeded()
  const box = (await slider.boundingBox())!
  const session = await context.newCDPSession(page)
  await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height * 0.9 }] })
  await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height * 0.3 }] })
  await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await expect(slider).toHaveAttribute('aria-valuetext', '-9.0 decibels on the game scale')
  await expect.poll(async () => (await activeSources(page))[0].gain).toBeCloseTo(1, 5)
  await session.detach()
  await page.getByRole('button', { name: 'Show hints', exact: true }).click()
  await page.screenshot({ path: testInfo.outputPath('random-targets-mobile.png'), fullPage: true })
})

test('offline rendered target audio equals the original, including immediate-start headroom', async ({ page }) => {
  // Compile the production engine for execution inside a real browser AudioContext.
  const source = ts.transpileModule(fs.readFileSync(path.resolve(__dirname, '../lib/mixer-audio.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText
  await page.goto('/')
  const output = songOutputGain([0.8, 0.7], 1.5)
  const rendered = await page.evaluate(async ({ source, output }) => {
    const exports = {} as typeof import('../lib/mixer-audio')
    new Function('exports', source)(exports)
    const render = async (kind: 'target' | 'maximum' | 'reference') => {
      const context = new OfflineAudioContext(1, 8000, 8000)
      const buffers = [0.8, 0.7].map((value) => {
        const buffer = context.createBuffer(1, 8000, 8000)
        buffer.getChannelData(0).fill(value)
        return buffer
      })
      const engine = new exports.MixerAudio(context)
      const boost = 10 ** (15 / 20)
      engine.configure(buffers.map((audioBuffer) => ({ audioBuffer, level: kind === 'maximum' ? 1 : 0.5, faderGain: kind === 'maximum' ? 1 : 1 / boost, playbackGain: boost, isMuted: false, isSolo: false })), null, [1, 1], output)
      engine.setMaster(1)
      engine.selectSource(kind === 'reference' ? 'reference' : 'mix')
      engine.start()
      const samples = (await context.startRendering()).getChannelData(0)
      return { settled: samples[4000], peak: Math.max(...samples) }
    }
    return { target: await render('target'), maximum: await render('maximum'), reference: await render('reference') }
  }, { source, output })
  expect(rendered.target.settled).toBeCloseTo(1.5 * output, 6)
  expect(rendered.target.settled).toBeCloseTo(rendered.reference.settled, 6)
  expect(rendered.maximum.settled / rendered.target.settled).toBeCloseTo(10 ** (15 / 20), 5)
  expect(rendered.maximum.peak).toBeLessThanOrEqual(10 ** (-1 / 20) + 1e-6)
})
