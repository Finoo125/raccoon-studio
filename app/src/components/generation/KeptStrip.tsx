import type { EditSwapFace } from '@/types/video-workflow'
import { keptBands, swapRowNumbers, type SwapReport } from '@/lib/workflows/video-face-swap'

const COLOUR = { covered: 'bg-[#ffa64d]', turned: 'bg-[#38bdf8]', absent: 'bg-destructive/70' } as const
const LEGEND = [
  ['covered', 'something in front'],
  ['turned', 'turned away'],
  ['absent', 'not found'],
] as const

/** Under the player's bar: per face, where the swap left the original face in place and why. Styled like MarkStrip. */
export default function KeptStrip({ report, faces: rows }: { report: SwapReport; faces?: EditSwapFace[] }) {
  const faces = keptBands(report, swapRowNumbers(rows))
  if (faces.length === 0) return null
  return (
    <div className="flex w-full max-w-3xl shrink-0 flex-col gap-1.5 rounded-xl border border-border bg-card/90 px-3 py-2" role="group" aria-label="Where the original face was kept">
      {faces.map((f) => (
        <div key={f.slot} className="flex flex-col gap-0.5">
          <div className="relative h-3 w-full overflow-hidden rounded-sm bg-muted">
            {f.bands.map((b, i) => (
              <span key={i} title={b.title} className={`absolute top-0 h-full ${COLOUR[b.reason as keyof typeof COLOUR]}`} style={{ left: `${b.left}%`, width: `${b.width}%` }} />
            ))}
          </div>
          <p className="text-[11px] text-muted-foreground">{f.line}</p>
        </div>
      ))}
      <p className="flex flex-wrap gap-x-3 text-[11px] text-muted-foreground">
        {LEGEND.map(([reason, word]) => (
          <span key={reason} className="inline-flex items-center gap-1">
            <span className={`h-2 w-2 rounded-sm ${COLOUR[reason]}`} />
            {word}
          </span>
        ))}
      </p>
    </div>
  )
}
