"use client"
import { useEffect, useRef, useState, type KeyboardEvent } from "react"

const MIN_LOOP_LENGTH = 0.05
type LoopHandle = "start" | "end"
type LoopRange = { enabled: boolean; start: number; end: number }

export function formatTime(seconds: number) {
  if (!Number.isFinite(seconds)) return "0:00"
  return `${Math.floor(seconds / 60)}:${Math.floor(seconds % 60).toString().padStart(2, "0")}`
}

export function Waveform({ buffer, position, duration, seek, loop, onLoopChange }: { buffer: AudioBuffer | null; position: number; duration: number; seek: (position: number) => void; loop: LoopRange; onLoopChange: (loop: LoopRange) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const waveform = useRef<HTMLDivElement>(null)
  const pointerId = useRef<number | null>(null)
  const [dragging, setDragging] = useState<LoopHandle | null>(null)
  const [draftLoop, setDraftLoop] = useState(loop)
  useEffect(() => {
    const ctx = canvas.current?.getContext("2d")
    if (!ctx || !buffer) return
    ctx.clearRect(0, 0, 1000, 96)
    const data = buffer.getChannelData(0)
    const count = 250
    const bucket = Math.max(1, Math.floor(data.length / count))
    const peaks: number[] = []
    for (let i = 0; i < count; i++) {
      let peak = 0
      for (let j = i * bucket; j < Math.min(data.length, (i + 1) * bucket); j += Math.max(1, Math.floor(bucket / 64))) peak = Math.max(peak, Math.abs(data[j]))
      peaks.push(peak)
    }
    const max = Math.max(...peaks, 0.01)
    ctx.fillStyle = "#8c947b"
    peaks.forEach((peak, i) => {
      const height = Math.max(3, (peak / max) * 78)
      ctx.fillRect(i * 4, (96 - height) / 2, 2, height)
    })
  }, [buffer])

  useEffect(() => {
    if (!dragging) setDraftLoop(loop)
  }, [dragging, loop])

  const clampLoop = (handle: LoopHandle, value: number, source: LoopRange): LoopRange => {
    if (!duration) return source
    const next = Number.isFinite(value) ? value : source[handle]
    if (handle === "start") return { ...source, start: Math.max(0, Math.min(next, source.end - MIN_LOOP_LENGTH)) }
    return { ...source, end: Math.min(duration, Math.max(next, source.start + MIN_LOOP_LENGTH)) }
  }

  const valueFromPointer = (clientX: number) => {
    const bounds = waveform.current?.getBoundingClientRect()
    if (!bounds || !duration) return 0
    return Math.max(0, Math.min(duration, ((clientX - bounds.left) / bounds.width) * duration))
  }

  const updateDraftFromPointer = (handle: LoopHandle, clientX: number) => {
    setDraftLoop((current) => clampLoop(handle, valueFromPointer(clientX), current))
  }

  const commitDraft = (next: LoopRange = draftLoop) => {
    onLoopChange(next)
    setDragging(null)
    pointerId.current = null
  }

  const adjustHandle = (handle: LoopHandle, value: number) => {
    const next = clampLoop(handle, value, loop)
    setDraftLoop(next)
    onLoopChange(next)
  }

  const handleKeyDown = (handle: LoopHandle, event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 1 : 0.1
    let value = loop[handle]
    if (event.key === "ArrowLeft" || event.key === "ArrowDown") value -= step
    else if (event.key === "ArrowRight" || event.key === "ArrowUp") value += step
    else if (event.key === "Home") value = handle === "start" ? 0 : loop.start + MIN_LOOP_LENGTH
    else if (event.key === "End") value = handle === "start" ? loop.end - MIN_LOOP_LENGTH : duration
    else return
    event.preventDefault()
    adjustHandle(handle, value)
  }

  const displayLoop = dragging ? draftLoop : loop
  const marker = (handle: LoopHandle) => {
    const value = displayLoop[handle]
    return <div
      className={`loop-handle loop-handle-${handle}`}
      style={{ left: `${duration ? (value / duration) * 100 : 0}%` }}
      role="slider"
      tabIndex={duration ? 0 : -1}
      aria-label={`Loop ${handle}`}
      aria-valuemin={handle === "start" ? 0 : displayLoop.start + MIN_LOOP_LENGTH}
      aria-valuemax={handle === "start" ? Math.max(0, displayLoop.end - MIN_LOOP_LENGTH) : duration}
      aria-valuenow={value}
      aria-valuetext={formatTime(value)}
      onKeyDown={(event) => handleKeyDown(handle, event)}
      onPointerDown={(event) => {
        if (!duration) return
        event.preventDefault()
        event.stopPropagation()
        pointerId.current = event.pointerId
        event.currentTarget.setPointerCapture(event.pointerId)
        setDraftLoop(loop)
        setDragging(handle)
      }}
      onPointerMove={(event) => {
        if (dragging === handle && pointerId.current === event.pointerId) updateDraftFromPointer(handle, event.clientX)
      }}
      onPointerUp={(event) => {
        if (dragging !== handle || pointerId.current !== event.pointerId) return
        event.preventDefault()
        const next = clampLoop(handle, valueFromPointer(event.clientX), draftLoop)
        setDraftLoop(next)
        commitDraft(next)
      }}
      onPointerCancel={() => { setDragging(null); pointerId.current = null }}
    />
  }

  return <div className="timeline">
    <div className="waveform" ref={waveform}>
      <canvas ref={canvas} width={1000} height={96} aria-hidden="true" />
      {duration > 0 && <div className={`waveform-loop ${loop.enabled ? "" : "waveform-loop-inactive"}`} style={{ left: `${displayLoop.start / duration * 100}%`, width: `${(displayLoop.end - displayLoop.start) / duration * 100}%` }} />}
      <div className="waveform-progress" style={{ width: `${duration ? position / duration * 100 : 0}%` }} />
      <input type="range" min={0} max={duration || 1} step={0.01} value={Math.min(position, duration)} onChange={(e) => seek(Number(e.target.value))} aria-label="Playback position" aria-valuetext={formatTime(position)} />
      {duration > 0 && <>{marker("start")}{marker("end")}</>}
    </div>
    <div className="timeline-labels"><span>{formatTime(position)}</span><span>{`${formatTime(displayLoop.start)} — ${formatTime(displayLoop.end)} loop range${loop.enabled ? "" : " · off"}`}</span><span>{formatTime(Math.round(duration))}</span></div>
  </div>
}
