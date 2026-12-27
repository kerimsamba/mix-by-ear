export type FaderRange = { faderMinDb: number; faderMaxDb: number }
export const GAME_FADER_RANGE: FaderRange = { faderMinDb: -30, faderMaxDb: 0 }
export const dbToGain = (db: number) => 10 ** (db / 20)

/** Bottom is digital silence; the remaining travel uses the game dB scale. */
export function positionToDb(position: number): number | null {
  if (position <= 0) return null
  return Math.round((-30 + Math.min(1, position) * 30) * 10) / 10
}

export const dbToPosition = (db: number) => Math.max(0, Math.min(1, (db + 30) / 30))

export function randomCalibration(random: () => number = Math.random) {
  const targetGainDb = (-150 + Math.min(120, Math.max(0, Math.floor(random() * 121)))) / 10
  return { targetGainDb, targetLevel: dbToPosition(targetGainDb), playbackGain: dbToGain(-targetGainDb) }
}

export function levelFeedback(gain: number): { errorDb: number | null; status: string } {
  if (gain <= 0) return { errorDb: null, status: "Silent" }
  const errorDb = 20 * Math.log10(gain)
  const rounded = Math.round(errorDb * 10) / 10
  return { errorDb, status: rounded === 0 ? "On target" : `${Math.abs(rounded).toFixed(1)} dB too ${rounded < 0 ? "low" : "high"}` }
}

/** One scan per decoded file; measurements do not alter its samples. */
export function measureBuffer(buffer: Pick<AudioBuffer, "numberOfChannels" | "length" | "getChannelData">) {
  let peak = 0
  let squares = 0
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const samples = buffer.getChannelData(channel)
    for (let index = 0; index < samples.length; index++) {
      const sample = samples[index]
      if (!Number.isFinite(sample)) throw new Error("Audio contains non-finite samples.")
      peak = Math.max(peak, Math.abs(sample))
      squares += sample * sample
    }
  }
  const rms = Math.sqrt(squares / (buffer.length * buffer.numberOfChannels))
  return { peak, silent: rms <= dbToGain(-80) }
}

/** A conservative peak-sum bound, fixed for the song rather than the attempt. */
export function songOutputGain(stemPeaks: number[], referencePeak: number) {
  const bound = Math.max(referencePeak, dbToGain(15) * stemPeaks.reduce((sum, peak) => sum + peak, 0))
  return Math.min(dbToGain(-12), bound > 0 ? dbToGain(-1) / bound : 1)
}

export type RelativeFeedback = { name: string; errorDb: number | null }

/** Remove the common dB offset while preserving every pairwise difference. */
export function relativeFeedback(stems: RelativeFeedback[]): RelativeFeedback[] {
  const audible = stems.filter((stem) => stem.errorDb !== null && Number.isFinite(stem.errorDb))
  const mean = audible.reduce((sum, stem) => sum + stem.errorDb!, 0) / audible.length
  return stems.map((stem) => ({
    name: stem.name,
    errorDb: audible.length < 2 || stem.errorDb === null || !Number.isFinite(stem.errorDb) ? null : stem.errorDb - mean,
  }))
}
