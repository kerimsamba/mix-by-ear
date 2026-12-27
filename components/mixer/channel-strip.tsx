"use client"

import { useRef, type CSSProperties, type PointerEvent } from "react"
import type { AudioStem } from "@/hooks/use-mixer-session"
import { dbToPosition, levelFeedback } from "@/lib/attempt-calibration"

export const channelColors = ["#d8ed8a", "#efac8a", "#b6afe5", "#85c8c3", "#e5cc7f", "#a9bdd8"]

export function ChannelStrip({ stem, index, onChange, onMute, onSolo, showHint, dimmed, dbForPosition, faderRange }: {
  stem: AudioStem
  index: number
  onChange: (value: number) => void
  onMute: () => void
  onSolo: () => void
  showHint: boolean
  dimmed: boolean
  dbForPosition: (position: number) => number | null
  faderRange: { faderMinDb: number; faderMaxDb: number } | null
}) {
  const track = useRef<HTMLDivElement>(null)
  const dragging = useRef(false)
  const setFromPointer = (event: PointerEvent) => {
    const rect = track.current?.getBoundingClientRect()
    if (rect) onChange(Math.max(0, Math.min(1, 1 - (event.clientY - rect.top) / rect.height)))
  }
  const levelDb = dbForPosition(stem.level)
  const db = levelDb === null ? "SILENT" : levelDb.toFixed(1)
  const scaleMarks = faderRange ? [0, -15, -30] : [0, -6, -24]
  const hint = levelFeedback(dimmed && !stem.anchored ? 0 : stem.faderGain * stem.playbackGain).status
  const scalePosition = (mark: number) => faderRange
    ? Math.max(mark === faderRange.faderMinDb ? 4 : 0, ((mark - faderRange.faderMinDb) / (faderRange.faderMaxDb - faderRange.faderMinDb)) * 100)
    : Math.pow(10, mark / 20) * 100
  return (
    <article className={`channel-strip ${dimmed ? "channel-dimmed" : ""}`} style={{ "--channel": channelColors[index % channelColors.length] } as CSSProperties}>
      <div className="channel-heading"><span className="channel-number">{String(index + 1).padStart(2, "0")}</span><span className="channel-light" /></div>
      <h3 title={stem.name}>{stem.name}</h3>
      <div className="channel-readout"><span>{db}</span>{levelDb !== null && <small>dB</small>}</div>
      <div className="fader-well">
        <div className="fader-scale" aria-hidden="true">{scaleMarks.map((mark) => <span key={mark} style={{ bottom: `${scalePosition(mark)}%` }}>{mark > 0 ? `+${mark}` : mark}</span>)}<span style={{ bottom: "0%" }}>SIL</span></div>
        <div ref={track} className="channel-fader" role="slider" tabIndex={stem.anchored ? -1 : 0} aria-disabled={stem.anchored} aria-label={`${stem.name} level`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(stem.level * 100)} aria-valuetext={levelDb === null ? "Silence" : `${db} decibels on the game scale`} aria-orientation="vertical"
          onPointerDown={(event) => { if (stem.anchored) return; event.preventDefault(); dragging.current = true; event.currentTarget.setPointerCapture(event.pointerId); setFromPointer(event) }}
          onPointerMove={(event) => { if (dragging.current) setFromPointer(event) }}
          onPointerUp={() => { dragging.current = false }} onPointerCancel={() => { dragging.current = false }}
          onLostPointerCapture={() => { dragging.current = false }}
          onKeyDown={(event) => {
            const step = event.shiftKey ? 0.1 : 0.01
            const stepDb = event.shiftKey ? 1 : 0.1
            const up = faderRange ? dbToPosition((levelDb ?? -30) + stepDb) : stem.level + step
            const down = faderRange ? dbToPosition((levelDb ?? -30) - stepDb) : stem.level - step
            const values: Record<string, number> = { ArrowUp: up, ArrowRight: up, ArrowDown: down, ArrowLeft: down, Home: 0, End: 1 }
            if (!stem.anchored && event.key in values) { event.preventDefault(); onChange(Math.max(0, Math.min(1, values[event.key]))) }
          }}>
          <div className="fader-rail" />
          <div className="fader-fill" style={{ height: `${stem.level * 100}%` }} />
          {showHint && stem.targetLevel !== null && <div className="fader-target" style={{ bottom: `${stem.targetLevel * 100}%` }} />}
          <div className="fader-cap" style={{ bottom: `${stem.level * 100}%` }}><i /><i /><i /></div>
        </div>
      </div>
      <div className="channel-buttons">
        <button className="mute-button" aria-label={`Mute ${stem.name}`} aria-pressed={stem.isMuted} disabled={stem.anchored} onClick={onMute}>M</button>
        <button className="solo-button" aria-label={`Solo ${stem.name}`} aria-pressed={stem.isSolo} disabled={stem.anchored} onClick={onSolo}>S</button>
      </div>
      {stem.anchored && <span className="channel-hint">Pinned · correct volume</span>}
      {showHint && stem.targetLevel !== null && <span className="channel-hint">{hint}</span>}
    </article>
  )
}
