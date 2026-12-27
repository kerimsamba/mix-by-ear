export type MixerSource = "mix" | "reference"
export type MixerLoop = { enabled: boolean; start: number; end: number }
export type MixerChannel = { audioBuffer: AudioBuffer; level: number; faderGain: number; playbackGain: number; isMuted: boolean; isSolo: boolean; anchored?: boolean }

export function effectiveLevel(channel: MixerChannel, channels: MixerChannel[]): number {
  if (channel.anchored) return channel.faderGain * channel.playbackGain
  return channel.isMuted || (channels.some((item) => item.isSolo) && !channel.isSolo) ? 0 : channel.faderGain * channel.playbackGain
}

/** Both buses share one clock and one master, including during an A/B switch. */
export class MixerAudio {
  readonly mixBus: GainNode
  readonly referenceBus: GainNode
  readonly masterGain: GainNode
  private sources: AudioBufferSourceNode[] = []
  private channelGains: GainNode[] = []
  private referenceGains: GainNode[] = []
  private channels: MixerChannel[] = []
  private targets: number[] | null = null
  private reference: AudioBuffer | null = null
  private outputCalibration = 1
  private padded = new WeakMap<AudioBuffer, AudioBuffer>()
  private clockStart = 0
  private offset = 0
  playing = false
  duration = 0
  loop: MixerLoop = { enabled: false, start: 0, end: 0 }

  constructor(readonly context: BaseAudioContext) {
    this.mixBus = context.createGain()
    this.referenceBus = context.createGain()
    this.masterGain = context.createGain()
    this.mixBus.connect(this.masterGain)
    this.referenceBus.connect(this.masterGain)
    this.masterGain.connect(context.destination)
    this.masterGain.gain.value = 0.7
    this.referenceBus.gain.value = 0
  }

  configure(channels: MixerChannel[], reference: AudioBuffer | null, targets: number[] | null, outputCalibration = 1) {
    this.pause()
    this.channels = channels
    this.reference = reference
    this.targets = targets
    this.outputCalibration = outputCalibration
    this.duration = Math.max(0, ...channels.map((item) => item.audioBuffer.duration), reference?.duration ?? 0)
    this.offset = 0
    this.loop = { enabled: true, start: 0, end: this.duration }
    this.padded = new WeakMap()
    this.selectSource("mix")
  }

  get position(): number {
    if (!this.playing) return this.offset
    const elapsed = Math.max(0, this.context.currentTime - this.clockStart)
    const raw = this.offset + elapsed
    if (this.loop.enabled && raw >= this.loop.end) {
      return this.loop.start + ((raw - this.loop.start) % (this.loop.end - this.loop.start))
    }
    return Math.min(this.duration, raw)
  }

  start() {
    if (this.playing || !this.duration) return
    if (this.offset >= this.duration || (this.loop.enabled && this.offset >= this.loop.end)) {
      this.offset = this.loop.enabled ? this.loop.start : 0
    }
    const when = this.context.currentTime + 0.015
    this.clockStart = when
    this.playing = true
    try {
      this.channels.forEach((channel) => {
        const gain = this.context.createGain()
        gain.gain.value = effectiveLevel(channel, this.channels)
        gain.connect(this.mixBus)
        this.channelGains.push(gain)
        this.addSource(channel.audioBuffer, gain, when)
      })
      if (this.reference) this.addSource(this.reference, this.referenceBus, when)
      else if (this.targets) {
        this.channels.forEach((channel, index) => {
          const gain = this.context.createGain()
          gain.gain.value = this.targets![index]
          gain.connect(this.referenceBus)
          this.referenceGains.push(gain)
          this.addSource(channel.audioBuffer, gain, when)
        })
      }
    } catch (error) {
      this.pause()
      throw error
    }
  }

  private addSource(buffer: AudioBuffer, output: AudioNode, when: number) {
    const source = this.context.createBufferSource()
    // Short stems must contain silence until the shared loop boundary, rather
    // than wrapping early and drifting out of sync with the other channels.
    if (this.loop.enabled && buffer.duration < this.loop.end) {
      let padded = this.padded.get(buffer)
      if (!padded || padded.duration < this.loop.end) {
        padded = this.context.createBuffer(buffer.numberOfChannels, Math.ceil(this.loop.end * buffer.sampleRate), buffer.sampleRate)
        for (let channel = 0; channel < buffer.numberOfChannels; channel++) padded.copyToChannel(buffer.getChannelData(channel), channel)
        this.padded.set(buffer, padded)
      }
      source.buffer = padded
    } else source.buffer = buffer
    source.loop = this.loop.enabled
    source.loopStart = this.loop.start
    source.loopEnd = this.loop.end
    source.connect(output)
    this.sources.push(source)
    if (this.offset < source.buffer.duration) source.start(when, this.offset)
  }

  pause() {
    this.offset = this.position
    this.playing = false
    for (const source of this.sources) {
      source.onended = null
      try { source.stop() } catch { /* A source can already have ended. */ }
      source.disconnect()
    }
    this.sources = []
    for (const gain of [...this.channelGains, ...this.referenceGains]) gain.disconnect()
    this.channelGains = []
    this.referenceGains = []
  }

  seek(seconds: number) {
    const wasPlaying = this.playing
    this.pause()
    this.offset = Math.max(0, Math.min(this.duration, Number.isFinite(seconds) ? seconds : 0))
    if (this.loop.enabled) this.offset = Math.max(this.loop.start, Math.min(this.offset, this.loop.end - 0.001))
    if (wasPlaying) this.start()
  }

  setLoop(loop: MixerLoop) {
    const wasPlaying = this.playing
    this.pause()
    const start = Math.max(0, Math.min(this.duration - 0.05, loop.start || 0))
    const end = Math.min(this.duration, Math.max(start + 0.05, loop.end || this.duration))
    this.loop = { enabled: loop.enabled && end > start, start, end }
    if (this.loop.enabled && (this.offset < start || this.offset >= end)) this.offset = start
    if (wasPlaying) this.start()
  }

  updateChannels(channels: MixerChannel[]) {
    this.channels = channels
    this.channelGains.forEach((gain, index) => {
      gain.gain.setTargetAtTime(effectiveLevel(channels[index], channels), this.context.currentTime, 0.008)
    })
  }

  selectSource(source: MixerSource) {
    this.mixBus.gain.setTargetAtTime(source === "mix" ? 1 : 0, this.context.currentTime, 0.008)
    this.referenceBus.gain.setTargetAtTime(source === "reference" ? 1 : 0, this.context.currentTime, 0.008)
  }

  setMaster(value: number) {
    const gain = Math.max(0, Math.min(1, value)) * this.outputCalibration
    if (this.playing) this.masterGain.gain.setTargetAtTime(gain, this.context.currentTime, 0.008)
    else {
      // Establish headroom before sources start, including immediately after import.
      this.masterGain.gain.cancelScheduledValues(this.context.currentTime)
      this.masterGain.gain.value = gain
    }
  }

  dispose() {
    this.pause()
    this.channels = []
    this.reference = null
    this.targets = null
    this.outputCalibration = 1
    this.padded = new WeakMap()
    this.mixBus.disconnect()
    this.referenceBus.disconnect()
    this.masterGain.disconnect()
  }
}
