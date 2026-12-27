"use client"
import { useEffect, useState } from "react"
import { Cloud, Download, Loader2, Save, Trash2 } from "lucide-react"
import { listStemSets, saveStemSet, loadStemSet, deleteStemSet, type StemSetSummary } from "@/lib/stem-library"
import type { MixerFiles as SessionFiles } from "@/hooks/use-mixer-session"

export function CloudLibrary({ current, onOpen, disabled }: { current: SessionFiles | null; onOpen: (files: SessionFiles) => Promise<void>; disabled: boolean }) {
  const [sets, setSets] = useState<StemSetSummary[]>([])
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState("")
  const refresh = async () => setSets(await listStemSets())
  useEffect(() => { void listStemSets().then(setSets).catch(() => setMessage("Cloud library is unavailable. Your local sessions still work.")) }, [])
  const act = async (action: () => Promise<void>) => { setBusy(true); setMessage(""); try { await action() } catch { setMessage("Couldn't finish that cloud request. Please try again.") } finally { setBusy(false) } }
  return <section className="cloud-library panel">
    <div className="section-heading"><h2><Cloud size={18} /> Cloud library</h2>{busy && <Loader2 className="spin" size={18} />}</div>
    {message && <p role="status" className="muted">{message}</p>}
    {!sets.length && <p className="muted">No cloud sessions yet.</p>}
    {sets.map((set) => <div className="recent-row" key={set.id}>
      <button className="recent-open" disabled={busy || disabled} onClick={() => void act(async () => onOpen(await loadStemSet(set.id)))} aria-label={`Load ${set.name} from cloud`}><Download size={18} /><span><strong>{set.name}</strong><small>{set.stemNames.length} stems{set.prepared ? " · prepared" : " · audio files"}</small></span></button>
      <button className="icon-button" aria-label={`Delete ${set.name} from cloud`} disabled={busy || disabled} onClick={() => { if (window.confirm(`Delete “${set.name}” from your cloud library?`)) void act(async () => { await deleteStemSet(set.id); await refresh() }) }}><Trash2 size={17} /></button>
    </div>)}
    {current?.referenceFile && <button className="secondary-button" disabled={busy || disabled} onClick={() => void act(async () => { await saveStemSet(current.name, current.referenceFile!, current.stemFiles, current.metadataFile); await refresh(); setMessage("Saved to cloud.") })}><Save size={17} /> Save current session</button>}
  </section>
}
