"use client"

import { useEffect, useId, useRef, useState, type ReactNode } from "react"
import { ArrowLeft, ArrowRight } from "lucide-react"

export function ChannelScroller({ children }: { children: ReactNode }) {
  const viewport = useRef<HTMLDivElement>(null)
  const id = useId()
  const [edges, setEdges] = useState({ left: false, right: false })

  useEffect(() => {
    const element = viewport.current
    if (!element) return
    const update = () => setEdges({
      left: element.scrollLeft > 1,
      right: element.scrollLeft + element.clientWidth < element.scrollWidth - 1,
    })
    const observer = new ResizeObserver(update)
    observer.observe(element)
    if (element.firstElementChild) observer.observe(element.firstElementChild)
    element.addEventListener("scroll", update, { passive: true })
    update()
    return () => { observer.disconnect(); element.removeEventListener("scroll", update) }
  }, [])

  const move = (direction: number) => {
    const element = viewport.current
    if (!element) return
    element.scrollBy({
      left: direction * element.clientWidth * 0.8,
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
    })
  }

  return <>
    <nav className="channel-navigation" aria-label="Channel navigation">
      <button type="button" aria-label="Scroll channels left" aria-controls={id} disabled={!edges.left} onClick={() => move(-1)}><ArrowLeft size={26} aria-hidden="true" />Left</button>
      <button type="button" aria-label="Scroll channels right" aria-controls={id} disabled={!edges.right} onClick={() => move(1)}>Right<ArrowRight size={26} aria-hidden="true" /></button>
    </nav>
    <div ref={viewport} id={id} className="channels-scroll" tabIndex={0} aria-label="Mixer channels"><div className="channels-grid">{children}</div></div>
  </>
}
