"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { ArrowLeft, ArrowRight, AudioLines, Check, FolderOpen, Headphones, Lightbulb, Loader2, Pause, Pin, PinOff, Play, Plus, Repeat2, RotateCcw, Settings2, Upload, Volume2, X } from "lucide-react"
import { useMixerSession, type MixerMode, type MixerFiles as SessionFiles } from "@/hooks/use-mixer-session"
import { createDemoSession } from "@/lib/demo-session"
import { isFirebaseConfigured } from "@/lib/firebase"
import { RelativeBalanceChart } from "@/components/mixer/relative-balance-chart"
import { ChannelScroller } from "@/components/mixer/channel-scroller"
import { ChannelStrip } from "@/components/mixer/channel-strip"
import { Waveform, formatTime } from "@/components/mixer/waveform"
import { CloudLibrary } from "@/components/mixer/cloud-library"
import { importPreparedSelection } from "@/lib/prepared-package"

const modes: { id: MixerMode; label: string; description: string }[] = [
  { id: "free", label: "Free mix", description: "Find your own balance. No timer or score." },
  { id: "training", label: "Ear training", description: "Match the original stem levels. Unlimited reference listens." },
  { id: "challenge", label: "Challenge", description: "Restore the original balance in 3 minutes. 2 reference listens." },
]

export default function MixerPage() {
  const session = useMixerSession()
  const [view, setView] = useState<"sessions" | "mixer">("sessions")
  const [currentFiles, setCurrentFiles] = useState<SessionFiles | null>(null)
  const [pendingReference, setPendingReference] = useState<File | undefined>()
  const [opening, setOpening] = useState(false)
  const [autoPlay, setAutoPlay] = useState(false)
  const [optionsOpen, setOptionsOpen] = useState(false)
  const [editingName, setEditingName] = useState("")
  const stemInput = useRef<HTMLInputElement>(null)
  const referenceInput = useRef<HTMLInputElement>(null)
  const openRequest = useRef(0)
  const busy = opening || session.isLoading
  const { ready, isLoading, play, suspendSession } = session

  useEffect(() => {
    if (autoPlay && ready && !isLoading) {
      setAutoPlay(false)
      void play()
    }
  }, [autoPlay, ready, isLoading, play])

  const openSession = async (files: SessionFiles) => {
    const request = ++openRequest.current
    setOpening(true)
    try {
      const loaded = await session.loadSession(files)
      if (!loaded || request !== openRequest.current) return
      setCurrentFiles(files)
      setEditingName(files.name)
      setPendingReference(undefined)
      setView("mixer")
      setOptionsOpen(false)
      setAutoPlay(session.mode === "free")
    } finally { if (request === openRequest.current) setOpening(false) }
  }

  const openDemo = async () => {
    const request = ++openRequest.current
    setOpening(true)
    try {
      const files = await createDemoSession()
      if (request !== openRequest.current) return
      await openSession(files)
    } catch {
      if (request === openRequest.current) { session.setError("Couldn't open the demo. Please try again."); setOpening(false) }
    }
  }
  const handleStems = async (files: File[]) => {
    if (!files.length) return
    try {
      const prepared = await importPreparedSelection(files)
      if (prepared) { await openSession(prepared); return }
    } catch (error) {
      session.setError(error instanceof Error ? error.message : "The prepared package could not be opened.")
      return
    }
    const audioFiles = files.filter((file) => file.type.startsWith("audio/") || /\.(wav|mp3|m4a|flac|ogg|aac|aiff?|webm)$/i.test(file.name))
    if (audioFiles.length !== files.length) { session.setError("Audio-only imports may contain audio files only. Select audio files, or one complete prepared-song ZIP."); return }
    const base = audioFiles[0].name.replace(/\.[^.]+$/, "").replace(/[_-]/g, " ")
    const common = audioFiles.length > 1 ? audioFiles.map((f) => f.name).reduce((prefix, name) => {
      let length = 0
      while (length < prefix.length && prefix[length] === name[length]) length++
      return prefix.slice(0, length)
    }).replace(/[\s_\-.]+$/, "") : ""
    await openSession({ name: common || (audioFiles.length === 1 ? base : "Untitled session"), stemFiles: audioFiles, referenceFile: pendingReference })
  }
  const back = useCallback(() => {
    openRequest.current++
    suspendSession()
    setAutoPlay(false)
    setOpening(false)
    setView("sessions")
    setOptionsOpen(false)
  }, [suspendSession])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (view !== "mixer" || session.results || event.repeat || (event.target instanceof Element && event.target.closest("input,button,textarea,select,[role='slider'],[contenteditable]"))) return
      if (event.code === "Space") { event.preventDefault(); if (session.playing) session.pause(); else void session.play() }
      if (event.key.toLowerCase() === "a") session.selectSource(session.listeningTo === "mix" ? "reference" : "mix")
      if (event.key.toLowerCase() === "l") session.setLoop({ ...session.loop, enabled: !session.loop.enabled })
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [session, view])

  const isMixer = view === "mixer" && session.ready
  return (
    <main className={`studio ${isMixer ? "studio-mixing" : "studio-sessions"}`}>
      <input ref={stemInput} className="visually-hidden" tabIndex={-1} type="file" multiple accept="audio/*,.wav,.mp3,.m4a,.flac,.ogg,.aac,.aiff,.aif,.webm,.json,.zip,application/zip" aria-label="Open stems" disabled={busy} onChange={(event) => { const files = Array.from(event.target.files || []); event.target.value = ""; void handleStems(files) }} />
      <input ref={referenceInput} className="visually-hidden" tabIndex={-1} type="file" accept="audio/*,.wav,.mp3,.m4a,.flac,.ogg,.aac,.aiff,.aif,.webm" aria-label="Reference track" disabled={busy} onChange={(event) => {
        const file = event.target.files?.[0]; event.target.value = ""
        if (!file) return
        if (isMixer && currentFiles) void openSession({ ...currentFiles, referenceFile: file })
        else setPendingReference(file)
      }} />

      <header className="studio-header">
        <div className="header-identity">
          {isMixer ? <button className="icon-button back-button" onClick={back} aria-label="Back to sessions"><ArrowLeft size={21} /></button> : <div className="studio-mark" aria-hidden="true"><AudioLines size={23} /></div>}
          <div>{isMixer ? <><span className="eyebrow">{modes.find((m) => m.id === session.mode)?.label}</span><h1>{currentFiles?.name || session.name}</h1></> : <h1>Sessions<span className="title-dot">.</span></h1>}</div>
        </div>
        {isMixer ? <button className="icon-button" aria-label="Session settings" aria-expanded={optionsOpen} onClick={() => setOptionsOpen(!optionsOpen)}><Settings2 size={21} /></button> : <span className="device-label"><span /> Web mixer</span>}
      </header>

      {(busy || session.error) && <div className="status-stack" aria-live="polite">
        {busy && <p className="status-note"><Loader2 className="spin" size={17} />{session.loadingMessage || "Opening session…"}</p>}
        {session.error && <p className="status-note error-note" role="alert">{session.error}<button className="icon-button" aria-label="Dismiss error" onClick={() => session.setError(null)}><X size={16} /></button></p>}

      </div>}

      {!isMixer && <div className="session-home">
        <div className="mode-selector" aria-label="Session mode">{modes.map((mode) => <button key={mode.id} onClick={() => session.setMode(mode.id)} aria-pressed={session.mode === mode.id} disabled={busy}>{mode.label}</button>)}</div>
        <p className="mode-description">{modes.find((mode) => mode.id === session.mode)?.description}</p>
        <div className="home-columns">
          <div className="session-library">
            {session.ready && currentFiles && <button className="resume-session" disabled={busy} onClick={() => { setView("mixer"); setAutoPlay(session.attemptStarted) }}><Play size={18} /><span><small>BACK TO YOUR FADERS</small><strong>{currentFiles.name}</strong></span><ArrowRight size={18} /></button>}
            <section className="import-panel panel">
              <div className="section-heading"><h2>Your audio</h2><FolderOpen size={19} /></div>
              <button className="import-button" disabled={busy} onClick={() => stemInput.current?.click()}><span className="import-icon"><Plus size={25} /></span><span><strong>Open stems</strong><small>Select audio files together</small></span><ArrowRight size={20} /></button>
              <button className="import-button reference-import" disabled={busy} onClick={() => referenceInput.current?.click()}><span className="import-icon"><Plus size={25} /></span><span><strong>Open reference mix</strong><small>Optional · compare with a finished track</small></span><ArrowRight size={20} /></button>
              {pendingReference && <p className="file-label"><Check size={14} />{pendingReference.name}</p>}
            </section>
            {isFirebaseConfigured() && <CloudLibrary current={currentFiles} onOpen={openSession} disabled={busy} />}
            <p className="storage-note">Audio is loaded for this visit. Choose your files again next time.</p>
          </div>
          <section className="demo-card" aria-label="Demo session">
            <div className="demo-art" aria-hidden="true">
              <span className="art-corner">SIDE A / 001</span><div className="art-orbit orbit-one" /><div className="art-orbit orbit-two" />
              <div className="vinyl"><div className="vinyl-label"><span>AFTER<br />HOURS</span><i /></div></div>
              <div className="art-caption">96<br /><small>BPM</small></div><span className="art-bottom">LATE NIGHT / POCKET GROOVE</span>
            </div>
            <div className="demo-info"><div className="demo-title"><div><span className="eyebrow">READY TO PLAY</span><h2>After hours</h2></div><Headphones size={24} /></div>
              <p>Warm keys, deep bass, a little space.</p><div className="demo-tags"><span>6 stems</span><span>20 sec loop</span><span>Built in</span></div>
              <button className="primary-button demo-play" onClick={() => void openDemo()} disabled={busy}><Play size={18} fill="currentColor" />Mix demo<ArrowRight className="push-right" size={20} /></button>
            </div>
          </section>
        </div>
        <footer className="home-footer"><Headphones size={15} /><span>WAV · MP3 · FLAC · M4A</span></footer>
      </div>}

      {isMixer && <>
        {optionsOpen && <section className="session-options panel">
          <div className="section-heading"><h2>Session settings</h2><button className="icon-button" aria-label="Close settings" onClick={() => setOptionsOpen(false)}><X size={19} /></button></div>
          <label className="field-label" htmlFor="session-name">Session name</label><form className="rename-form" onSubmit={(event) => { event.preventDefault(); if (currentFiles && editingName.trim()) { const updated = { ...currentFiles, name: editingName.trim() }; setCurrentFiles(updated); session.renameSession(updated.name); } }}><input id="session-name" value={editingName} onChange={(event) => setEditingName(event.target.value)} maxLength={100} /><button className="secondary-button" type="submit">Rename</button></form>
          <div className="option-actions"><button className="secondary-button" disabled={busy} onClick={() => stemInput.current?.click()}><FolderOpen size={16} />Change stems</button>{!session.prepared && <button className="secondary-button" disabled={busy} onClick={() => referenceInput.current?.click()}><Upload size={16} />{currentFiles?.referenceFile ? "Change reference" : "Add reference"}</button>}<button className="secondary-button" onClick={session.resetFaders}><RotateCcw size={16} />Reset faders</button></div>
          {currentFiles?.referenceFile && <p className="muted">Reference: {currentFiles.referenceFile.name}.{session.prepared ? " Package audio verified; each attempt has fresh fader targets." : " Match the original stem levels by ear."}</p>}
          <p className="desktop-tip">Space: play / pause · A: compare · L: loop</p>
        </section>}

          {session.results ? <section className="results-panel panel">
          <div className="result-icon"><Check size={28} /></div><span className="eyebrow">SESSION COMPLETE</span><h2>Mix checked</h2><p className="muted">How close each playable stem is to its original level.</p>
          <div className="result-stems">{session.results.stemScores.map((stem, index) => <div key={index}><strong>{stem.name}</strong><span>{stem.status}</span></div>)}</div>
          <RelativeBalanceChart stems={session.results.relativeScores} />
          <button className="primary-button" onClick={() => { session.retry(); setAutoPlay(session.mode === "free") }}><RotateCcw size={17} />Try again</button><button className="secondary-button" onClick={back}>Back to sessions</button>
        </section> : <>
          {session.canScore && !session.attemptStarted && <section className="reference-phase panel">
            <span className="eyebrow">REFERENCE LISTENING</span><h2>Hear the original balance</h2><p className="muted">Play and seek as much as your mode allows. Press Play to begin with the reference, then switch to Your mix when ready. Every unpinned fader begins at silence.</p>
            <fieldset className="pin-picker">
              <legend>Choose tracks to practise</legend>
              <p className="muted" id="pin-help">Pinned tracks stay at the correct volume and are not scored. Unpin all to practise the whole mix. Leave at least one track unpinned.</p>
              <div className="pin-tracks" aria-describedby="pin-help">{session.stems.filter((stem) => !stem.silent).map((stem) => <button key={stem.id} className="pin-track" aria-label={`${stem.anchored ? "Unpin" : "Pin"} ${stem.name}`} aria-pressed={stem.anchored} disabled={busy || (!stem.anchored && session.stems.filter((item) => !item.silent && !item.anchored).length <= 1)} onClick={() => session.togglePin(stem.id)}>
                {stem.anchored ? <Pin size={19} /> : <PinOff size={19} />}<strong>{stem.name}</strong><span>{stem.anchored ? "Pinned" : "Practise"}</span>
              </button>)}</div>
            </fieldset>
          </section>}
          {session.mode !== "free" && !session.canScore && <p className="status-note" role="status">These stems contain no audible material to score. Open audible stems or choose Free mix.</p>}
          <section className="console-panel">
            <div className="console-heading"><div><span className={`signal-dot ${session.playing ? "signal-on" : ""}`} /><span>{session.stems.length} CHANNELS</span></div><span>{session.mode === "challenge" && session.canScore ? <span className={session.timeLeft <= 30 ? "timer-urgent" : ""}>{formatTime(session.timeLeft)} left</span> : session.listeningTo === "reference" ? "LISTENING TO REFERENCE" : "YOUR MIX"}</span></div>
            <Waveform buffer={session.stems[0]?.audioBuffer ?? null} position={session.position} duration={session.duration} seek={session.seek} loop={session.loop} onLoopChange={session.setLoop} />
            <div className="mixer-tools"><button className={`tool-button ${session.loop.enabled ? "tool-active" : ""}`} aria-label="Loop" aria-pressed={session.loop.enabled} onClick={() => session.setLoop({ ...session.loop, enabled: !session.loop.enabled })}><Repeat2 size={17} />Loop</button><span className="mixer-tools-spacer" />{session.canScore && session.mode === "training" && <button className={`tool-button ${session.showHints ? "tool-active" : ""}`} onClick={() => session.setShowHints(!session.showHints)}><Lightbulb size={16} />{session.showHints ? "Hide hints" : "Show hints"}</button>}<button className="tool-button reset-tool" aria-label="Reset faders" onClick={session.resetFaders}><RotateCcw size={16} /><span>Reset</span></button></div>
            <ChannelScroller>{session.stems.map((stem, index) => <ChannelStrip key={`${index}-${stem.name}`} stem={stem} index={index} onChange={(value) => session.updateStemLevel(index, value)} onMute={() => session.toggleMute(index)} onSolo={() => session.toggleSolo(index)} showHint={session.showHints && session.canScore} dimmed={stem.isMuted || (session.stems.some((s) => s.isSolo) && !stem.isSolo)} dbForPosition={session.faderPositionToDb} faderRange={session.faderRange} />)}</ChannelScroller>
            <div className="console-footnote"><span>M <span>mute</span> / S <span>solo</span></span></div>
          </section>
          {session.listeningTo === "reference" && <p className="listening-note">Reference playing. Switch to Your mix to hear fader changes.</p>}
          <section className="transport-dock" aria-label="Playback controls">
            <div className="transport-inner">
              <div className="transport-main"><button className={`transport-play ${session.playing ? "is-playing" : ""}`} aria-label={session.playing ? "Pause" : "Play"} disabled={busy} onClick={() => { if (session.playing) session.pause(); else void session.play() }}>{session.playing ? <Pause size={23} fill="currentColor" /> : <Play size={23} fill="currentColor" />}</button><div className="source-switch" aria-label="Listen to"><button aria-pressed={session.listeningTo === "mix"} disabled={session.canScore && !session.attemptStarted} onClick={() => session.selectSource("mix")}>Your mix</button><button aria-pressed={session.listeningTo === "reference"} disabled={!session.hasReference || (session.listeningTo !== "reference" && session.referenceListens >= session.maxListens)} onClick={() => session.selectSource("reference")}>Reference{Number.isFinite(session.maxListens) && session.canScore && <small>{Math.max(0, session.maxListens - session.referenceListens)} left</small>}</button></div>{session.canScore && session.attemptStarted && <button className="check-mix" disabled={busy} onClick={session.submitMix} aria-label="Check mix"><Check size={20} /><span>Check mix</span></button>}</div>
              <div className="master-row"><Volume2 size={17} /><label htmlFor="master-volume">Output</label><input id="master-volume" type="range" min={0} max={1} step={0.01} value={session.master} onChange={(event) => session.setMaster(Number(event.target.value))} aria-label="Master volume" /><output>{Math.round(session.master * 100)}%</output></div>
            </div>
          </section>
        </>}
      </>}
    </main>
  )
}
