import { expect, test } from '@playwright/test'
import { dbToGain, dbToPosition, positionToDb, randomCalibration, levelFeedback, measureBuffer, songOutputGain } from '../lib/attempt-calibration'

test('every random target is reachable and restores unity, with room on both sides', () => {
  for (let bucket = 0; bucket < 121; bucket++) {
    const target = randomCalibration(() => (bucket + 0.5) / 121)
    expect(target.targetGainDb).toBeCloseTo(-15 + bucket / 10, 8)
    expect(positionToDb(target.targetLevel)).toBe(target.targetGainDb)
    const restored = target.playbackGain * dbToGain(target.targetGainDb)
    expect(restored).toBeCloseTo(1, 12)
    expect(levelFeedback(restored).status).toBe('On target')
    expect(levelFeedback(target.playbackGain).errorDb).toBeGreaterThanOrEqual(3 - 1e-10)
    expect(levelFeedback(target.playbackGain).errorDb).toBeLessThanOrEqual(15 + 1e-10)
    expect(levelFeedback(restored * dbToGain(-1)).status).toBe('1.0 dB too low')
    expect(levelFeedback(restored * dbToGain(1)).status).toBe('1.0 dB too high')
  }
  expect(positionToDb(0)).toBeNull()
  expect(positionToDb(dbToPosition(-9.1))).toBe(-9.1)
  expect(levelFeedback(0)).toEqual({ errorDb: null, status: 'Silent' })
})

test('measurements include all channels, identify silence and preserve sample data', () => {
  const left = new Float32Array([0, 0, 0, 0])
  const right = new Float32Array([0, 0.5, -0.25, 0])
  const buffer = { numberOfChannels: 2, length: 4, getChannelData: (index: number) => index ? right : left }
  expect(measureBuffer(buffer)).toEqual({ peak: 0.5, silent: false })
  expect(Array.from(right)).toEqual([0, 0.5, -0.25, 0])
  expect(measureBuffer({ ...buffer, getChannelData: () => left }).silent).toBe(true)
  expect(measureBuffer({ ...buffer, getChannelData: () => new Float32Array(4).fill(0.00001) }).silent).toBe(true)
})

test('song headroom bounds a worst-case boosted sum and a louder supplied reference', () => {
  for (const [peaks, reference] of [[Array(6).fill(1), 1], [[0.01, 0.02], 4], [[0, 0], 0]] as [number[], number][]) {
    const output = songOutputGain(peaks, reference)
    expect(output).toBeLessThanOrEqual(dbToGain(-12))
    expect(output * peaks.reduce((sum, peak) => sum + peak, 0) * dbToGain(15)).toBeLessThanOrEqual(dbToGain(-1) + 1e-10)
    expect(output * reference).toBeLessThanOrEqual(dbToGain(-1) + 1e-10)
  }
})
