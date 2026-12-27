import type { RelativeFeedback } from "@/lib/attempt-calibration"

export function RelativeBalanceChart({ stems }: { stems: RelativeFeedback[] }) {
  const comparable = stems.filter((stem) => stem.errorDb !== null)
  const extent = Math.max(1, Math.ceil(Math.max(0, ...comparable.map((stem) => Math.abs(stem.errorDb!)))))
  return <section className="relative-results" aria-label="Relative balance">
    <h3>Relative balance</h3>
    <p className="muted">Shared volume offset removed. Aligned dots mean the stems are balanced with each other.</p>
    {comparable.length < 2 ? <p className="muted">Relative comparison needs two audible, unpinned stems.</p> : <div className="balance-plot">
      <div className="balance-row balance-axis-row" aria-hidden="true"><span /><div className="balance-axis"><span>Low</span><span>Balanced</span><span>High</span></div></div>
      {stems.map((stem, index) => <div className="balance-row" key={index}>
        <span className="balance-name">{stem.name}</span>
        {stem.errorDb === null ? <span className="balance-silent">Silent · not compared</span> : <div className="balance-lane" role="img" aria-label={`${stem.name}: ${stem.errorDb.toFixed(2)} dB from the average stem error`}>
          <span className="balance-dot" style={{ left: `${50 + stem.errorDb / extent * 50}%` }} />
        </div>}
      </div>)}
      <div className="balance-row balance-axis-row" aria-hidden="true"><span>dB</span><div className="balance-axis"><span>−{extent}</span><span>0</span><span>+{extent}</span></div></div>
    </div>}
  </section>
}
