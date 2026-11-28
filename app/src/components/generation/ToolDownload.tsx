'use client'

import { useEffect } from 'react'
import { Download, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useFileDownloads } from '@/components/setup/hooks'
import { fmtGb, type StarterFile } from '@/lib/models/starter'

/**
 * An Edit Image tool's model, downloaded in place (SAM 3.1 for Click to select, BiRefNet for Cut out):
 * the engine restarts once it is in (ComfyUI lists model files at start), then `onReady`.
 */
export default function ToolDownload({ file, name, why, onReady }: { file: StarterFile; name: string; why: string; onReady(): void }) {
  const dl = useFileDownloads()
  const { resume, phase } = dl
  useEffect(() => { void resume([file]) }, [resume, file])
  useEffect(() => {
    if (phase === 'done') onReady()
  }, [phase, onReady])
  const busy = phase === 'downloading' || phase === 'waiting' || phase === 'restarting'
  const pct = dl.summary.totalBytes ? Math.round((dl.summary.receivedBytes / dl.summary.totalBytes) * 100) : 0
  const label = phase === 'downloading' ? `Downloading ${name} — ${pct}%`
    : phase === 'waiting' ? 'Waiting for your render to finish…'
    : phase === 'restarting' ? 'Restarting the engine…'
    : `Download ${name} (${fmtGb(file.sizeMb)} GB)`
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      <span>{dl.error ? `${dl.error} — try again:` : why}</span>
      <Button size="sm" className="h-8 gap-1.5 text-xs" disabled={busy} onClick={() => void (dl.restartFailed ? dl.restart() : dl.start([file]))}>
        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
        {label}
      </Button>
    </div>
  )
}
