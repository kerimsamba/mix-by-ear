import { expect, type Page } from '@playwright/test'
import { createHash } from 'node:crypto'
import { zipSync } from 'fflate'

export function wav(name: string, seconds = 8) {
  const sampleRate = 8000
  const samples = sampleRate * seconds
  const buffer = Buffer.alloc(44 + samples * 2)
  buffer.write('RIFF', 0)
  buffer.writeUInt32LE(buffer.length - 8, 4)
  buffer.write('WAVEfmt ', 8)
  buffer.writeUInt32LE(16, 16)
  buffer.writeUInt16LE(1, 20)
  buffer.writeUInt16LE(1, 22)
  buffer.writeUInt32LE(sampleRate, 24)
  buffer.writeUInt32LE(sampleRate * 2, 28)
  buffer.writeUInt16LE(2, 32)
  buffer.writeUInt16LE(16, 34)
  buffer.write('data', 36)
  buffer.writeUInt32LE(samples * 2, 40)
  for (let i = 0; i < samples; i++) buffer.writeInt16LE(Math.round(Math.sin(i * 0.2) * 2000), 44 + i * 2)
  return { name, mimeType: 'audio/wav', buffer }
}

const fileHash = (file: ReturnType<typeof wav>) => createHash('sha256').update(file.buffer).digest('hex')

export function preparedFiles(options: { includeSilent?: boolean; anchor?: string | null } = {}) {
  const reference = wav('reference.wav')
  const stems = [wav('drums.wav'), wav('bass.wav'), wav('other.wav')]
  if (options.includeSilent) stems.push(wav('silent.wav'))
  const specs = stems.map((file, index) => {
    const role = file.name.replace('.wav', '')
    const silent = role === 'silent'
    const targetGainDb = [-12, -6, -9, -18][index]
    return { id: role, name: role[0].toUpperCase() + role.slice(1), role, path: `stems/${file.name}`, sha256: fileHash(file), bytes: file.buffer.length, rmsDbfs: silent ? null : -24 + index * 3, silent, targetGainDb, playbackGainDb: -targetGainDb }
  })
  const metadata = {
    kind: 'mixing-game-prepared-song', schemaVersion: 1, songId: 'prepared-test', title: 'Prepared test', createdAt: '2026-09-11T10:00:00.000Z',
    source: { name: 'source.wav', sha256: 'a'.repeat(64) },
    measurement: { method: 'full-duration-rms-dbfs', implementation: 'test fixture', silentThresholdDbfs: -80 },
    calibration: { faderMinDb: -88, faderMaxDb: 12, sharedOutputAttenuationDb: -12 },
    reference: { path: 'reference/reference.wav', sha256: fileHash(reference), bytes: reference.buffer.length },
    stems: specs,
    defaultAnchorStemId: options.anchor === undefined ? 'other' : options.anchor,
  }
  return [
    ...stems,
    reference,
    { name: 'mixing-game-song.v1.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(metadata)) },
  ]
}

export function preparedZip(options: { includeSilent?: boolean; anchor?: string | null } = {}) {
  const files = preparedFiles(options)
  const entries: Record<string, Uint8Array> = {}
  for (const file of files) {
    const relative = file.name === 'reference.wav' ? 'prepared/reference/reference.wav' : file.name === 'mixing-game-song.v1.json' ? `prepared/${file.name}` : `prepared/stems/${file.name}`
    entries[relative] = new Uint8Array(file.buffer)
  }
  return { name: 'prepared.mixing-game.zip', mimeType: 'application/zip', buffer: Buffer.from(zipSync(entries, { level: 0 })) }
}

export async function openPrepared(page: Page, mode = 'Ear training', options: { includeSilent?: boolean; anchor?: string | null } = {}) {
  await page.addInitScript(() => { Math.random = () => 0.5 })
  await page.goto('/')
  await page.getByRole('button', { name: mode, exact: true }).click()
  await page.getByLabel('Open stems', { exact: true }).setInputFiles(preparedFiles(options))
  await expect(page.getByRole('heading', { name: 'Hear the original balance' })).toBeVisible()
}

type ObservedSource = {
  node: AudioBufferSourceNode
  gain?: GainNode
  started: boolean
  ended: boolean
  offset: number
}
export type AudioObservation = {
  sources: ObservedSource[]
  analysers: AnalyserNode[]
  contexts: AudioContext[]
  gains: { node: GainNode; destination?: AudioNode }[]
}
declare global { interface Window { __audio: AudioObservation } }

/** Observe the actual native audio graph, without replacing decoding or rendering. */
export async function observeAudio(page: Page) {
  await page.addInitScript(() => {
    const state: AudioObservation = { sources: [], analysers: [], contexts: [], gains: [] }
    window.__audio = state
    const NativeContext = window.AudioContext
    window.AudioContext = class extends NativeContext {
      constructor(options?: AudioContextOptions) {
        super(options)
        state.contexts.push(this)
      }
      createBufferSource() {
        const source = super.createBufferSource()
        const observed: ObservedSource = { node: source, started: false, ended: false, offset: 0 }
        state.sources.push(observed)
        const start = source.start.bind(source)
        source.start = (when = 0, offset = 0, duration?: number) => {
          observed.started = true
          observed.offset = offset
          if (duration === undefined) start(when, offset)
          else start(when, offset, duration)
        }
        const stop = source.stop.bind(source)
        source.stop = (when = 0) => { observed.ended = true; stop(when) }
        source.addEventListener('ended', () => { observed.ended = true })
        const connect = source.connect.bind(source)
        source.connect = ((destination: AudioNode) => {
          if (destination instanceof GainNode) observed.gain = destination
          return connect(destination)
        }) as typeof source.connect
        return source
      }
      createGain() {
        const gain = super.createGain()
        const observed: { node: GainNode; destination?: AudioNode } = { node: gain }
        state.gains.push(observed)
        const connect = gain.connect.bind(gain)
        gain.connect = ((destination: AudioNode) => {
          observed.destination = destination
          if (destination === this.destination) {
            const analyser = this.createAnalyser()
            analyser.fftSize = 2048
            connect(analyser)
            analyser.connect(destination)
            state.analysers.push(analyser)
            return destination
          }
          return connect(destination)
        }) as typeof gain.connect
        return gain
      }
    }
  })
}

export async function outputRms(page: Page) {
  return page.evaluate(() => Math.max(0, ...window.__audio.analysers.map((analyser) => {
    const values = new Float32Array(analyser.fftSize)
    analyser.getFloatTimeDomainData(values)
    return Math.sqrt(values.reduce((sum, value) => sum + value * value, 0) / values.length)
  })))
}

export async function openStems(page: Page, mode = 'Free mix') {
  await page.goto('/')
  await page.getByRole('button', { name: mode, exact: true }).click()
  await page.getByLabel('Open stems', { exact: true }).setInputFiles([wav('drums.wav'), wav('bass.wav')])
  await expect(page.getByRole('slider', { name: 'drums level' })).toBeVisible()
}

export async function activeSources(page: Page) {
  return page.evaluate(() => window.__audio.sources.filter((source) => source.started && !source.ended).map((source) => ({
    gain: source.gain?.gain.value, offset: source.offset, duration: source.node.buffer?.duration, loop: source.node.loop,
  })))
}

export async function pauseIfPlaying(page: Page) {
  const pause = page.getByRole('button', { name: 'Pause', exact: true })
  if (await pause.isVisible()) await pause.click()
}

export async function audibleSources(page: Page) {
  return page.evaluate(() => window.__audio.sources.filter((source) => {
    if (!source.started || source.ended) return false
    let gain = source.gain
    let level = 1
    while (gain) {
      level *= gain.gain.value
      const destination = window.__audio.gains.find((entry) => entry.node === gain)?.destination
      gain = destination instanceof GainNode ? destination : undefined
    }
    return level > 0.0001
  }).length)
}

/** Drive the actual keyboard controls, including exact tenth-dB targets. */
export async function setFaderDb(page: Page, name: string, db: number) {
  const slider = page.getByRole('slider', { name })
  await slider.press('End')
  const tenths = Math.round(Math.abs(db) * 10)
  for (let i = 0; i < Math.floor(tenths / 10); i++) await slider.press('Shift+ArrowDown')
  for (let i = 0; i < tenths % 10; i++) await slider.press('ArrowDown')
}

/** Enter Your mix, retaining the caller's paused/playing transport state. */
export async function enterMix(page: Page) {
  if (!await page.getByRole('button', { name: 'Check mix', exact: true }).isVisible()) {
    await page.getByRole('button', { name: 'Play', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Pause', exact: true }).click()
  }
  await page.getByRole('button', { name: 'Your mix', exact: true }).click()
}
