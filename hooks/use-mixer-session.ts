"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { effectiveLevel, MixerAudio, type MixerLoop, type MixerSource } from "@/lib/mixer-audio"
import { isFirebaseConfigured } from "@/lib/firebase"
import { fetchRemoteHighScores, type RemoteHighScore } from "@/lib/high-scores"
import { type PreparedSongMetadata } from "@/lib/prepared-package"
import { GAME_FADER_RANGE, dbToGain, dbToPosition, positionToDb, randomCalibration, measureBuffer, songOutputGain, levelFeedback, relativeFeedback, type RelativeFeedback } from "@/lib/attempt-calibration"

export type MixerMode = "free" | "training" | "challenge"
export type MixerFiles = { name: string; stemFiles: File[]; referenceFile?: File; metadataFile?: File; metadata?: PreparedSongMetadata }
export type AudioStem = {
  id: string
  name: string
  file: File
  audioBuffer: AudioBuffer
  peak: number
  level: number
  faderGain: number
  playbackGain: number
  isMuted: boolean
  isSolo: boolean
  targetLevel: number | null
  targetGainDb: number | null
  silent: boolean
  anchored: boolean
}
export type MixerResults = {
  relativeScores: RelativeFeedback[]
  stemScores: { name: string; errorDb: number | null; status: string }[]
}

const clamp = (value: number) => Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0))
const startingLevel = () => 0
function validScore(value: unknown): value is RemoteHighScore {
  if (!value || typeof value !== "object") return false
  const score = value as Partial<RemoteHighScore>
  return typeof score.score === "number" && Number.isFinite(score.score) && score.score >= 0 && score.score <= 100 &&
    typeof score.timestamp === "number" && Number.isFinite(score.timestamp) &&
    typeof score.gameMode === "string" && ["basic", "training", "challenge"].includes(score.gameMode) && typeof score.trackName === "string"
}
function mergeScores(entries: RemoteHighScore[]): RemoteHighScore[] {
  const seen = new Set<string>()
  return entries.filter((score) => {
    const key = `${score.timestamp}|${score.gameMode}|${score.score}|${score.trackName}`
    if (!validScore(score) || seen.has(key)) return false
    seen.add(key)
    return true
  }).sort((a, b) => b.score - a.score).slice(0, 50)
}

export function useMixerSession() {
  const [stems, setStems] = useState<AudioStem[]>([])
  const stemsRef = useRef<AudioStem[]>([])
  const [name, setName] = useState("")
  const nameRef = useRef("")
  const [mode, setModeState] = useState<MixerMode>("training")
  const modeRef = useRef<MixerMode>("training")
  const [isLoading, setIsLoading] = useState(false)
  const loadingRef = useRef(false)
  const [loadingMessage, setLoadingMessage] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [playing, setPlaying] = useState(false)
  const [listeningTo, setListeningTo] = useState<MixerSource>("mix")
  const sourceRef = useRef<MixerSource>("mix")
  const [position, setPosition] = useState(0)
  const [duration, setDuration] = useState(0)
  const [loop, setLoopState] = useState<MixerLoop>({ enabled: false, start: 0, end: 0 })
  const [master, setMasterState] = useState(0.7)
  const masterRef = useRef(0.7)
  const [hasReference, setHasReference] = useState(false)
  const [canScore, setCanScore] = useState(false)
  const [referenceListens, setReferenceListens] = useState(0)
  const listensRef = useRef(0)
  const [timeLeft, setTimeLeft] = useState(0)
  const remainingRef = useRef(180)
  const deadlineRef = useRef<number | null>(null)
  const [results, setResults] = useState<MixerResults | null>(null)
  const resultsRef = useRef<MixerResults | null>(null)
  const [highScores, setHighScores] = useState<RemoteHighScore[]>([])
  const scoresRef = useRef<RemoteHighScore[]>([])
  const [isNewHighScore, setIsNewHighScore] = useState(false)
  const [attemptStarted, setAttemptStarted] = useState(true)
  const [showHints, setShowHints] = useState(false)
  const contextRef = useRef<AudioContext | null>(null)
  const engineRef = useRef<MixerAudio | null>(null)
  const referenceRef = useRef<AudioBuffer | null>(null)
  const targetsRef = useRef<number[] | null>(null)
  const metadataRef = useRef<PreparedSongMetadata | null>(null)
  const outputCalibrationRef = useRef(1)
  const pinnedIdsRef = useRef<Set<string>>(new Set())
  const attemptStartedRef = useRef(true)
  const generation = useRef(0)
  const playbackRequest = useRef(0)
  const mounted = useRef(true)
  const cancelPending = useCallback(() => {
    generation.current++
    playbackRequest.current++
  }, [])

  const commitStems = useCallback((next: AudioStem[]) => {
    stemsRef.current = next
    setStems(next)
    engineRef.current?.updateChannels(next)
  }, [])

  const pause = useCallback(() => {
    playbackRequest.current++
    engineRef.current?.pause()
    setPlaying(false)
    setPosition(engineRef.current?.position ?? 0)
  }, [])

  const freezeCountdown = useCallback(() => {
    if (deadlineRef.current) {
      remainingRef.current = Math.max(0, (deadlineRef.current - Date.now()) / 1000)
      setTimeLeft(Math.ceil(remainingRef.current))
      deadlineRef.current = null
    }
  }, [])

  const resetProgress = useCallback(() => {
    deadlineRef.current = null
    resultsRef.current = null
    setResults(null)
    setIsNewHighScore(false)
    listensRef.current = 0
    setReferenceListens(0)
    setTimeLeft(modeRef.current === "challenge" ? 180 : 0)
    remainingRef.current = 180
    setShowHints(false)
    const scored = Boolean(targetsRef.current)
    attemptStartedRef.current = !scored
    setAttemptStarted(!scored)
    sourceRef.current = scored ? "reference" : "mix"
    setListeningTo(sourceRef.current)
    engineRef.current?.selectSource(sourceRef.current)
    setPosition(0)
  }, [])

  const configure = useCallback((next: AudioStem[], reference: AudioBuffer | null, preserveLoop = false) => {
    const scoredMode = modeRef.current !== "free"
    const audibleCount = next.filter((stem) => !stem.silent).length
    const scoreable = scoredMode && audibleCount > 0
    const targets = scoreable ? next.map(() => 1) : null
    targetsRef.current = targets
    referenceRef.current = reference
    const configured = next.map((stem) => {
      const anchored = scoreable && audibleCount > 1 && pinnedIdsRef.current.has(stem.id) && !stem.silent
      const calibration = scoreable && !stem.silent ? randomCalibration() : { targetGainDb: null, targetLevel: null, playbackGain: 1 }
      return { ...stem, ...calibration, anchored, level: anchored ? calibration.targetLevel! : 0, faderGain: anchored ? dbToGain(calibration.targetGainDb!) : 0, isMuted: false, isSolo: false }
    })
    const previousLoop = engineRef.current!.loop
    commitStems(configured)
    engineRef.current!.configure(configured, reference, targets, scoredMode ? outputCalibrationRef.current : 1)
    if (preserveLoop) engineRef.current!.setLoop(previousLoop)
    engineRef.current!.setMaster(masterRef.current)
    setDuration(engineRef.current!.duration)
    setLoopState(engineRef.current!.loop)
    setHasReference(Boolean(reference || targets))
    setCanScore(scoreable)
    resetProgress()
    setPosition(engineRef.current!.position)
  }, [commitStems, resetProgress])

  const loadSession = useCallback(async (files: MixerFiles): Promise<boolean> => {
    const request = ++generation.current
    pause()
    freezeCountdown()
    setError(null)
    if (!files.stemFiles.length) {
      setError("Choose at least one audio stem.")
      loadingRef.current = false
      setIsLoading(false)
      return false
    }
    loadingRef.current = true
    setIsLoading(true)
    try {
      if (!contextRef.current || contextRef.current.state === "closed") {
        const AudioContextClass = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
        if (!AudioContextClass) throw new Error("This browser does not support Web Audio.")
        contextRef.current = new AudioContextClass()
        engineRef.current = new MixerAudio(contextRef.current)
      }
      const context = contextRef.current
      // Request the mobile audio unlock while still inside the file/demo gesture.
      void context.resume().catch(() => {})
      const metadata = files.metadata ?? null
      const decoded: AudioStem[] = []
      for (const [index, file] of files.stemFiles.entries()) {
        if (request !== generation.current || !mounted.current) return false
        setLoadingMessage(`Opening ${file.name}…`)
        let buffer: AudioBuffer
        try {
          const bytes = await file.arrayBuffer()
          if (request !== generation.current || !mounted.current) return false
          buffer = await context.decodeAudioData(bytes)
        }
        catch { throw new Error(`Could not read ${file.name}. Try a WAV, MP3, FLAC or M4A audio file.`) }
        if (!buffer.length || !Number.isFinite(buffer.duration) || buffer.duration <= 0) throw new Error(`${file.name} contains no playable audio.`)
        const prepared = metadata?.stems[index]
        const measurement = measureBuffer(buffer)
        decoded.push({
          id: prepared?.id ?? `${index}-${file.name}`,
          name: prepared?.name ?? file.name.replace(/\.[^.]+$/, ""),
          file,
          audioBuffer: buffer,
          peak: measurement.peak,
          level: startingLevel(),
          faderGain: 0,
          playbackGain: 1,
          isMuted: false,
          isSolo: false,
          targetLevel: null,
          targetGainDb: null,
          silent: Boolean(prepared?.silent || measurement.silent),
          anchored: false,
        })
      }
      let reference: AudioBuffer | null = null
      if (files.referenceFile) {
        if (request !== generation.current || !mounted.current) return false
        setLoadingMessage("Opening reference…")
        try {
          const bytes = await files.referenceFile.arrayBuffer()
          if (request !== generation.current || !mounted.current) return false
          reference = await context.decodeAudioData(bytes)
        }
        catch { throw new Error(`Could not read reference ${files.referenceFile.name}. Try a WAV or MP3 file.`) }
        if (!reference.length || !Number.isFinite(reference.duration) || reference.duration <= 0) throw new Error("The reference contains no playable audio.")
      }
      if (request !== generation.current || !mounted.current) return false
      const referencePeak = reference ? measureBuffer(reference).peak : 0
      const audible = decoded.filter((stem) => !stem.silent)
      const candidateAnchor = metadata ? metadata.defaultAnchorStemId : audible.find((stem) => stem.name.toLowerCase() === "other")?.id ?? null
      const nextAnchor = audible.length > 1 && audible.some((stem) => stem.id === candidateAnchor) ? candidateAnchor : null
      metadataRef.current = metadata
      outputCalibrationRef.current = songOutputGain(decoded.map((stem) => stem.peak), referencePeak)
      pinnedIdsRef.current = new Set(nextAnchor ? [nextAnchor] : [])
      configure(decoded, reference)
      nameRef.current = files.name.trim() || "Untitled session"
      setName(nameRef.current)
      return true
    } catch (cause) {
      if (request === generation.current && mounted.current) setError(cause instanceof Error ? cause.message : "Unable to open these audio files.")
      return false
    } finally {
      if (request === generation.current && mounted.current) {
        loadingRef.current = false
        setIsLoading(false)
        setLoadingMessage("")
      }
    }
  }, [configure, pause, freezeCountdown])

  const setMode = useCallback((next: MixerMode) => {
    if (next === modeRef.current) return
    pause()
    modeRef.current = next
    setModeState(next)
    if (stemsRef.current.length) configure(stemsRef.current, referenceRef.current, true)
  }, [configure, pause])

  const renameSession = useCallback((next: string) => {
    if (!next.trim()) return
    nameRef.current = next.trim()
    setName(nameRef.current)
  }, [])

  const play = useCallback(async () => {
    const engine = engineRef.current
    const context = contextRef.current
    if (!engine || !context || !stemsRef.current.length || engine.playing || resultsRef.current || loadingRef.current) return
    const request = ++playbackRequest.current
    try {
      await context.resume()
      if (!mounted.current || request !== playbackRequest.current || engine !== engineRef.current) return
      if (sourceRef.current === "reference" && modeRef.current === "challenge" && listensRef.current >= 2) {
        setError("Both reference listens are used. Switch to your mix to keep going.")
        return
      }
      engine.start()
      if (targetsRef.current && !attemptStartedRef.current) {
        attemptStartedRef.current = true
        setAttemptStarted(true)
      }
      if (sourceRef.current === "reference") setReferenceListens(++listensRef.current)
      if (modeRef.current === "challenge" && attemptStartedRef.current && sourceRef.current === "mix" && !deadlineRef.current) deadlineRef.current = Date.now() + remainingRef.current * 1000
      setPlaying(true)
      setError(null)
    } catch {
      if (mounted.current && request === playbackRequest.current) setError("Audio could not start. Tap play to try again.")
    }
  }, [])

  const suspendSession = useCallback(() => {
    cancelPending()
    pause()
    freezeCountdown()
    loadingRef.current = false
    setIsLoading(false)
    setLoadingMessage("")
  }, [pause, freezeCountdown, cancelPending])

  const selectSource = useCallback((next: MixerSource) => {
    if (next === sourceRef.current || (next === "mix" && targetsRef.current && !attemptStartedRef.current)) return
    if (next === "reference") {
      if (!referenceRef.current && !targetsRef.current) return
      if (modeRef.current === "challenge" && listensRef.current >= 2) {
        setError("Both reference listens are used.")
        return
      }
      if (engineRef.current?.playing) setReferenceListens(++listensRef.current)
    }
    sourceRef.current = next
    setListeningTo(next)
    engineRef.current?.selectSource(next)
    if (next === "mix" && modeRef.current === "challenge" && attemptStartedRef.current && engineRef.current?.playing && !deadlineRef.current) deadlineRef.current = Date.now() + remainingRef.current * 1000
    setError(null)
  }, [])

  const seek = useCallback((seconds: number) => {
    engineRef.current?.seek(seconds)
    setPosition(engineRef.current?.position ?? 0)
  }, [])
  const setLoop = useCallback((next: MixerLoop) => {
    engineRef.current?.setLoop(next)
    if (engineRef.current) {
      setLoopState({ ...engineRef.current.loop })
      setPosition(engineRef.current.position)
    }
  }, [])
  const setMaster = useCallback((value: number) => {
    masterRef.current = clamp(value)
    setMasterState(masterRef.current)
    engineRef.current?.setMaster(masterRef.current)
  }, [])
  const updateStemLevel = useCallback((index: number, value: number) => {
    const rawLevel = clamp(value)
    const levelDb = modeRef.current !== "free" ? positionToDb(rawLevel) : null
    const level = levelDb !== null ? dbToPosition(levelDb) : rawLevel
    commitStems(stemsRef.current.map((stem, i) => i === index && !stem.anchored ? { ...stem, level, faderGain: level <= 0 ? 0 : levelDb !== null ? dbToGain(levelDb) : level } : stem))
  }, [commitStems])
  const toggleMute = useCallback((index: number) => {
    commitStems(stemsRef.current.map((stem, i) => i === index && !stem.anchored ? { ...stem, isMuted: !stem.isMuted } : stem))
  }, [commitStems])
  const toggleSolo = useCallback((index: number) => {
    commitStems(stemsRef.current.map((stem, i) => i === index && !stem.anchored ? { ...stem, isSolo: !stem.isSolo } : stem))
  }, [commitStems])
  const resetFaders = useCallback(() => {
    commitStems(stemsRef.current.map((stem) => ({ ...stem, level: stem.anchored && stem.targetLevel !== null ? stem.targetLevel : startingLevel(), faderGain: stem.anchored && stem.targetGainDb !== null ? dbToGain(stem.targetGainDb) : 0, isMuted: false, isSolo: false })))
  }, [commitStems])

  const submitMix = useCallback(() => {
    if (!targetsRef.current || modeRef.current === "free" || !stemsRef.current.length || resultsRef.current || loadingRef.current) return
    pause()
    deadlineRef.current = null
    const stemScores: MixerResults["stemScores"] = []
    stemsRef.current.forEach((stem) => {
      if (stem.anchored || stem.silent) return
      const playerGain = effectiveLevel(stem, stemsRef.current)
      stemScores.push({ name: stem.name, ...levelFeedback(playerGain) })
    })
    const next = { stemScores, relativeScores: relativeFeedback(stemScores) }
    resultsRef.current = next
    setResults(next)
  }, [pause])
  const submitRef = useRef(submitMix)
  submitRef.current = submitMix

  const retry = useCallback(() => {
    pause()
    configure(stemsRef.current, referenceRef.current, true)
    setError(null)
  }, [pause, configure])

  const unload = useCallback(() => {
    generation.current++
    pause()
    engineRef.current?.dispose()
    engineRef.current = contextRef.current && contextRef.current.state !== "closed" ? new MixerAudio(contextRef.current) : null
    stemsRef.current = []
    setStems([])
    referenceRef.current = null
    targetsRef.current = null
    metadataRef.current = null
    pinnedIdsRef.current = new Set()
    setName("")
    nameRef.current = ""
    setDuration(0)
    setHasReference(false)
    setCanScore(false)
    setLoopState({ enabled: false, start: 0, end: 0 })
    loadingRef.current = false
    setIsLoading(false)
    setLoadingMessage("")
    setError(null)
    resetProgress()
  }, [pause, resetProgress])

  useEffect(() => {
    mounted.current = true
    try {
      const saved: unknown = JSON.parse(localStorage.getItem("mixing-game-high-scores") || "[]")
      scoresRef.current = Array.isArray(saved) ? mergeScores(saved.filter(validScore)) : []
      setHighScores(scoresRef.current)
    } catch { /* A corrupt saved score must not prevent opening the mixer. */ }
    if (isFirebaseConfigured()) {
      void fetchRemoteHighScores().then((remote) => {
        if (!mounted.current) return
        scoresRef.current = mergeScores([...scoresRef.current, ...remote])
        setHighScores(scoresRef.current)
        try { localStorage.setItem("mixing-game-high-scores", JSON.stringify(scoresRef.current)) } catch { /* Offline scores remain in memory. */ }
      }).catch((cause) => console.warn("Could not read cloud scores", cause))
    }
    const interval = window.setInterval(() => {
      const engine = engineRef.current
      if (engine?.playing) {
        setPosition(engine.position)
        if (!engine.loop.enabled && engine.position >= engine.duration) {
          engine.pause()
          setPlaying(false)
        }
      }
      if (deadlineRef.current) {
        const remaining = Math.max(0, Math.ceil((deadlineRef.current - Date.now()) / 1000))
        remainingRef.current = remaining
        setTimeLeft(remaining)
        if (remaining === 0) {
          deadlineRef.current = null
          if (targetsRef.current) submitRef.current()
        }
      }
    }, 100)
    return () => {
      mounted.current = false
      cancelPending()
      window.clearInterval(interval)
      engineRef.current?.dispose()
      engineRef.current = null
      void contextRef.current?.close().catch(() => {})
      contextRef.current = null
    }
  }, [cancelPending])

  const togglePin = useCallback((id: string) => {
    const audible = stemsRef.current.filter((stem) => !stem.silent)
    const selected = audible.find((stem) => stem.id === id)
    if (!targetsRef.current || attemptStartedRef.current || !selected || loadingRef.current) return
    const pins = new Set(pinnedIdsRef.current)
    if (pins.has(id)) pins.delete(id)
    else {
      if (audible.filter((stem) => !pins.has(stem.id)).length <= 1) return
      pins.add(id)
    }
    pause()
    pinnedIdsRef.current = pins
    commitStems(stemsRef.current.map((stem) => {
      if (stem.id !== id) return stem
      const anchored = pins.has(id)
      return { ...stem, anchored, level: anchored ? stem.targetLevel! : 0, faderGain: anchored ? dbToGain(stem.targetGainDb!) : 0, isMuted: false, isSolo: false }
    }))
  }, [commitStems, pause])

  return { stems, name, renameSession, mode, setMode, ready: stems.length > 0, isLoading, loadingMessage, error, setError, loadSession, unload, playing, listeningTo, play, pause, suspendSession, selectSource, position, duration, seek, loop, setLoop, master, setMaster, updateStemLevel, toggleMute, toggleSolo, resetFaders, hasReference, canScore, referenceListens, maxListens: mode === "challenge" ? 2 : Number.POSITIVE_INFINITY, timeLeft, results, submitMix, retry, showHints, setShowHints, highScores, isNewHighScore, attemptStarted, togglePin, prepared: Boolean(metadataRef.current), faderRange: mode !== "free" ? GAME_FADER_RANGE : null, faderPositionToDb: (position: number) => mode !== "free" ? positionToDb(position) : (position > 0 ? 20 * Math.log10(position) : null) }
}
