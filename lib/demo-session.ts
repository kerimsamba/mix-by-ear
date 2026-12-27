import type { MixerFiles as SessionFiles } from "@/hooks/use-mixer-session"

// Original, deterministic eight-bar sketch. Mono 24 kHz / 16-bit WAV keeps all
// six stems below 6 MB and avoids a network or AudioContext permission step.
const SAMPLE_RATE = 24000
const BEAT = 60 / 96
const LENGTH = SAMPLE_RATE * BEAT * 32
const TABLE_SIZE = 2048
const sine = Float32Array.from({ length: TABLE_SIZE }, (_, i) => Math.sin(i * Math.PI * 2 / TABLE_SIZE))

function wave(phase: number): number {
  return sine[(phase * TABLE_SIZE) & (TABLE_SIZE - 1)]
}

function frequency(midi: number): number {
  return 440 * 2 ** ((midi - 69) / 12)
}

function makeWav(samples: Float32Array, name: string, gain: number): File {
  const bytes = new ArrayBuffer(44 + samples.length * 2)
  const view = new DataView(bytes)
  const text = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i))
  }
  text(0, "RIFF")
  view.setUint32(4, bytes.byteLength - 8, true)
  text(8, "WAVE")
  text(12, "fmt ")
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, SAMPLE_RATE, true)
  view.setUint32(28, SAMPLE_RATE * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  text(36, "data")
  view.setUint32(40, samples.length * 2, true)
  for (let i = 0; i < samples.length; i++) view.setInt16(44 + i * 2, Math.round(samples[i] * gain * 32767), true)
  return new File([bytes], `${name}.wav`, { type: "audio/wav", lastModified: 0 })
}

export async function createDemoSession(): Promise<SessionFiles> {
  const stems = Array.from({ length: 6 }, () => new Float32Array(LENGTH))
  const [drums, bass, keys, pluck, pad, percussion] = stems
  let seed = 73021
  const noise = () => {
    seed ^= seed << 13
    seed ^= seed >>> 17
    seed ^= seed << 5
    return (seed >>> 0) / 2147483648 - 1
  }
  const add = (target: Float32Array, start: number, duration: number, sample: (time: number, index: number) => number) => {
    const offset = Math.round(start * SAMPLE_RATE)
    const count = Math.round(duration * SAMPLE_RATE)
    for (let i = 0; i < count; i++) target[(offset + i) % LENGTH] += sample(i / SAMPLE_RATE, i)
  }
  const note = (target: Float32Array, beat: number, midi: number, duration: number, gain: number, timbre: "bass" | "keys" | "pluck" | "pad") => {
    const hz = frequency(midi)
    const seconds = duration * BEAT
    const attack = timbre === "pad" ? 0.12 : 0.008
    const release = timbre === "pad" ? 0.3 : 0.055
    const decay = Math.exp(-(timbre === "pluck" ? 7 : timbre === "keys" ? 2.6 : 0.25) / SAMPLE_RATE)
    let level = gain
    add(target, beat * BEAT, seconds, (time) => {
      const phase = time * hz
      const envelope = Math.min(1, time / attack, (seconds - time) / release)
      level *= decay
      let tone: number
      if (timbre === "bass") tone = wave(phase) + 0.3 * wave(phase * 2) + 0.1 * wave(phase * 3)
      else if (timbre === "keys") tone = wave(phase) + 0.35 * wave(phase * 2) + 0.16 * wave(phase * 4)
      else if (timbre === "pluck") tone = wave(phase) + 0.38 * wave(phase * 3) + 0.15 * wave(phase * 5)
      else tone = 0.55 * wave(phase) + 0.3 * wave(phase * 1.004) + 0.15 * wave(phase * 2)
      return tone * envelope * level
    })
  }

  // Am9 – Fmaj7 – Cmaj9 – G6, twice, with a restrained offbeat groove.
  const chords = [[57, 60, 64, 67, 71], [53, 57, 60, 64], [48, 55, 59, 62, 64], [55, 59, 62, 64]]
  const roots = [33, 29, 36, 31]
  const hook = [[76, 79, 83, 79], [76, 72, 69, 72], [79, 76, 74, 71], [74, 71, 69, 67]]
  for (let bar = 0; bar < 8; bar++) {
    const beat = bar * 4
    for (const position of [0, 1.75, 2.5]) {
      let phase = 0
      let pitch = 110
      let level = 0.24
      const pitchDecay = Math.exp(-35 / SAMPLE_RATE)
      const amplitudeDecay = Math.exp(-12 / SAMPLE_RATE)
      add(drums, (beat + position) * BEAT, 0.42, (time) => {
        phase += (44 + pitch) / SAMPLE_RATE
        pitch *= pitchDecay
        level *= amplitudeDecay
        return wave(phase) * level * Math.min(1, time / 0.003)
      })
    }
    for (const position of [1, 3]) {
      let level = 0.095
      const decay = Math.exp(-22 / SAMPLE_RATE)
      add(drums, (beat + position) * BEAT, 0.24, (time) => {
        level *= decay
        return (noise() * 0.8 + wave(time * 185) * 0.65) * level * Math.min(1, time / 0.002)
      })
    }
    for (let step = 0; step < 8; step++) {
      const swing = step % 2 ? 0.055 : 0
      let lastNoise = 0
      let level = step % 2 ? 0.038 : 0.021
      const decay = Math.exp(-(step === 7 ? 32 : 75) / SAMPLE_RATE)
      add(percussion, (beat + step / 2 + swing) * BEAT, 0.13, () => {
        const current = noise()
        const high = current - lastNoise
        lastNoise = current
        level *= decay
        return high * level
      })
    }
    // A quiet rim on the last upbeat gives the percussion its own identity.
    add(percussion, (beat + 3.5) * BEAT, 0.06, (time) =>
      (wave(time * 1250) + 0.5 * wave(time * 1730)) * 0.018 * Math.exp(-time * 95))

    const root = roots[bar % 4]
    for (const [position, pitch, duration] of [[0, root, 0.7], [0.875, root, 0.32], [1.75, root + 12, 0.5], [2.5, root, 0.8], [3.5, root + 7, 0.38]]) {
      note(bass, beat + position, pitch, duration, 0.09, "bass")
    }
    for (const pitch of chords[bar % 4]) {
      note(keys, beat + 0.5, pitch + 12, 1.3, 0.045, "keys")
      note(keys, beat + 2.5, pitch + 12, 1.35, 0.039, "keys")
      note(pad, beat, pitch, 4.15, 0.018, "pad")
    }
    for (let step = 0; step < 4; step++) {
      const position = [0.25, 1.5, 2.25, 3.5][step]
      const pitch = hook[bar % 4][step]
      note(pluck, beat + position, pitch, 0.75, step === 0 ? 0.09 : 0.072, "pluck")
      note(pluck, beat + position + 0.75, pitch, 0.65, 0.016, "pluck")
    }
  }

  // Absolute summed samples retain at least 3 dB peak headroom even when
  // opposite-polarity stems are muted. Fader boosts can still exceed unity.
  let peak = 0
  for (let i = 0; i < LENGTH; i++) {
    let sum = 0
    for (const stem of stems) {
      sum += Math.abs(stem[i])
    }
    peak = Math.max(peak, sum)
  }
  const gain = Math.min(1, 0.7 / peak)
  const names = ["Drums", "Bass", "Keys", "Pluck", "Pad", "Percussion"]
  const stemFiles = stems.map((samples, index) => makeWav(samples, names[index], gain))
  const referenceSamples = new Float32Array(LENGTH)
  for (let sample = 0; sample < LENGTH; sample++) for (const stem of stems) referenceSamples[sample] += stem[sample]
  const referenceFile = makeWav(referenceSamples, "reference", gain)
  const hash = async (file: File) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", await file.arrayBuffer())), (byte) => byte.toString(16).padStart(2, "0")).join("")
  const rmsDbfs = (samples: Float32Array) => 20 * Math.log10(Math.sqrt(samples.reduce((sum, sample) => sum + (sample * gain) ** 2, 0) / samples.length))
  const targetDbs = [-8, -12, -16, -20, -24, -10]
  const metadata = {
    kind: "mixing-game-prepared-song" as const,
    schemaVersion: 1 as const,
    songId: "after-hours-demo-v1",
    title: "After hours",
    createdAt: "2026-09-11T00:00:00.000Z",
    source: { name: "generated-demo.wav", sha256: await hash(referenceFile) },
    measurement: { method: "full-duration-rms-dbfs" as const, implementation: "deterministic generated demo RMS", silentThresholdDbfs: -80 },
    calibration: { faderMinDb: -60, faderMaxDb: 12, sharedOutputAttenuationDb: -12 },
    reference: { path: "reference/reference.wav", sha256: await hash(referenceFile), bytes: referenceFile.size },
    stems: await Promise.all(stemFiles.map(async (file, index) => ({ id: names[index].toLowerCase(), name: names[index], role: names[index].toLowerCase(), path: `stems/${file.name}`, sha256: await hash(file), bytes: file.size, rmsDbfs: rmsDbfs(stems[index]), silent: false, targetGainDb: targetDbs[index], playbackGainDb: -targetDbs[index] }))),
    defaultAnchorStemId: null,
  }
  const metadataFile = new File([JSON.stringify(metadata)], "mixing-game-song.v1.json", { type: "application/json" })
  return { name: "After hours", stemFiles, referenceFile, metadata, metadataFile }
}
