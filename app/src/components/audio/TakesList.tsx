'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { AlertTriangle, AudioLines, Check, Download, Loader2, MessageSquareQuote } from 'lucide-react'
import { toast } from 'sonner'
import { Button, buttonVariants } from '@/components/ui/button'
import Waveform from './Waveform'
import { useAudioForm, useVoices } from '@/lib/audio/audio-form'
import { earlierLines, latestTakes, outputFileOf } from '@/lib/audio/takes'
import { linePrefill, MAX_LINE_S, voicePrefill } from '@/lib/audio/h3-handoff'
import { useStudioStore, type StudioPrefill } from '@/lib/generation/studio-store'
import { DELIVERIES, looksRunaway, type AudioJobParams } from '@/lib/audio/voxcpm'
import { useQueueStore, type GenerationJob } from '@/lib/comfyui/queue'
import { cancelVideoJobs } from '@/lib/comfyui/cancel-video'

const paramsOf = (j: GenerationJob) => j.generationParams as AudioJobParams
const fmt = (s?: number) => (s === undefined ? '' : `${s.toFixed(1)} s`)

/**
 * The kept take into Generate Video's H3 reference mode (mockup board "ToH3"): as the character's voice (the saved
 * voice's sample, or this take when no voice was picked), or as the exact line, lip-synced.
 */
function H3Actions({ take, seconds }: { take: GenerationJob; seconds: number | undefined }) {
  const router = useRouter()
  const setPrefill = useStudioStore((s) => s.setPrefill)
  const voice = useVoices((s) => s.voices)?.find((v) => v.id === paramsOf(take).voiceId)
  const [busy, setBusy] = useState<'voice' | 'line' | null>(null)
  const tooLong = seconds !== undefined && seconds > MAX_LINE_S
    ? `H3 makes clips up to 15 s, and the line needs 1.5 s more: keep it under ${MAX_LINE_S} s.` : null

  const send = async (kind: 'voice' | 'line') => {
    setBusy(kind)
    try {
      let prefill: StudioPrefill
      if (kind === 'voice' && voice) {
        prefill = voicePrefill(voice)
      } else {
        const res = await fetch('/api/audio/for-h3', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ file: outputFileOf(take.outputImages[0]) }),
        })
        const h3 = (await res.json()) as { input: string; seconds: number; error?: string }
        if (!res.ok) throw new Error(h3.error ?? `Could not prepare the take (${res.status})`)
        const p = paramsOf(take)
        const line = kind === 'voice' ? voicePrefill({ h3Sample: h3.input }) : linePrefill({ ...h3, words: p.text, language: p.language })
        if ('problem' in line) throw new Error(line.problem)
        prefill = line
      }
      setPrefill(prefill)
      router.push('/generate-videos')
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
      setBusy(null)
    }
  }

  return (
    <>
      <Button size="sm" className="h-8 gap-1.5 text-xs" disabled={busy !== null} onClick={() => void send('voice')}
        title="Generate Video in reference mode: H3 writes its own words and speaks them in this voice">
        {busy === 'voice' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <AudioLines className="h-3.5 w-3.5" />} Use as H3 voice
      </Button>
      <span title={tooLong ?? 'H3 makes the character say this exact take, lips matched to it'}>
        <Button size="sm" variant="outline" className="h-8 gap-1.5 text-xs" disabled={busy !== null || !!tooLong} onClick={() => void send('line')}>
          {busy === 'line' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <MessageSquareQuote className="h-3.5 w-3.5" />} Exact line → H3
        </Button>
      </span>
    </>
  )
}

/**
 * The middle column (mockup board "Main"): the newest Generate's takes with Keep, what the kept take can do
 * (the two H3 buttons, Download), and Earlier lines.
 */
export default function TakesList() {
  const jobs = useQueueStore((s) => s.jobs)
  const voices = useVoices((s) => s.voices) ?? []
  const keptJob = useAudioForm((s) => s.keptJob)
  const setForm = useAudioForm((s) => s.set)
  const [seconds, setSeconds] = useState<Record<string, number>>({})
  const lengthOf = (id: string) => (s: number) => setSeconds((m) => (m[id] === s ? m : { ...m, [id]: s }))

  const takes = latestTakes(jobs)
  const earlier = earlierLines(jobs)
  const head = takes[0] ? paramsOf(takes[0]) : null
  const voiceName = (id?: string) => voices.find((v) => v.id === id)?.name ?? 'VoxCPM2 voice'
  const deliveryName = (p: AudioJobParams) => p.deliveryWords || DELIVERIES.find((d) => d.id === p.delivery)?.label || 'As is'
  const cancel = (t: GenerationJob) => void cancelVideoJobs([t]).catch((e) =>
    toast.error(`Cancel failed: ${e instanceof Error ? e.message : String(e)}`))
  const kept = takes.find((t) => t.id === keptJob && t.status === 'done')

  return (
    <div className="flex h-full flex-col overflow-y-auto p-6">
      <div className="mb-3 flex items-baseline gap-3">
        <h3 className="font-heading text-lg font-bold">Takes</h3>
        {head && (
          <p className="truncate text-xs text-muted-foreground">
            {voiceName(head.voiceId)} · {deliveryName(head)} · {head.language} · 48 kHz
          </p>
        )}
      </div>

      {!takes.length && (
        <p className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
          Pick a voice, write a line and press Generate. Each take is a new try at the same line.
        </p>
      )}

      <div className="space-y-2">
        {takes.map((t, i) => {
          const p = paramsOf(t)
          const url = t.outputImages[0]
          const s = seconds[t.id]
          const isKept = t.id === keptJob
          return (
            <div key={t.id} className={`flex items-center gap-3 rounded-xl border p-3 ${isKept ? 'border-primary bg-primary/5' : 'border-border bg-card'}`}>
              <span className="w-14 shrink-0 text-xs font-semibold text-muted-foreground">Take {i + 1}</span>
              {t.status === 'done' && url ? (
                <Waveform url={url} onSeconds={lengthOf(t.id)} />
              ) : (
                <span className="flex flex-1 items-center gap-2 text-xs text-muted-foreground">
                  {t.status === 'error' ? t.error ?? 'Failed' : t.status === 'cancelled' ? 'Cancelled' : <><Loader2 className="h-3.5 w-3.5 animate-spin" />{t.status === 'running' ? 'Speaking…' : 'Waiting…'}</>}
                </span>
              )}
              <span className="w-12 shrink-0 text-right font-mono text-xs text-muted-foreground">{fmt(s)}</span>
              {s !== undefined && looksRunaway(s, p.text) && (
                <span title="Far longer than its words: it may have run away. Try another take." className="text-amber-400">
                  <AlertTriangle className="h-4 w-4" />
                </span>
              )}
              {t.status === 'pending' || t.status === 'running' ? (
                <Button size="sm" variant="outline" className="h-8 w-20 shrink-0 text-xs" onClick={() => cancel(t)}>Cancel</Button>
              ) : (
                <Button
                  size="sm"
                  variant={isKept ? 'default' : 'outline'}
                  className="h-8 w-20 shrink-0 text-xs"
                  disabled={t.status !== 'done'}
                  onClick={() => setForm({ keptJob: isKept ? undefined : t.id })}
                >
                  {isKept ? <><Check className="h-3.5 w-3.5" /> Kept</> : 'Keep'}
                </Button>
              )}
            </div>
          )
        })}
      </div>

      {kept && (
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-border bg-muted/20 p-3">
          <span className="mr-1 text-xs font-semibold">Take {takes.indexOf(kept) + 1}:</span>
          <H3Actions take={kept} seconds={seconds[kept.id]} />
          <a href={kept.outputImages[0]} download className={buttonVariants({ variant: 'outline', size: 'sm', className: 'h-8 gap-1.5 text-xs' })}>
            <Download className="h-3.5 w-3.5" /> Download
          </a>
        </div>
      )}

      {earlier.length > 0 && (
        <div className="mt-8 space-y-2">
          <h4 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Earlier lines</h4>
          {earlier.map((t) => {
            const p = paramsOf(t)
            return (
              <div key={t.id} className="flex items-center gap-3 rounded-lg border border-border bg-card p-2.5">
                <div className="w-40 shrink-0">
                  <p className="truncate text-xs font-semibold">{voiceName(p.voiceId)}</p>
                  <p className="truncate text-[11px] text-muted-foreground" title={p.text}>{p.text}</p>
                  <p className="text-[10px] text-muted-foreground">{p.language}{seconds[t.id] !== undefined ? ` · ${fmt(seconds[t.id])}` : ''}</p>
                </div>
                {t.outputImages[0] && <Waveform url={t.outputImages[0]} bars={48} height={28} onSeconds={lengthOf(t.id)} />}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
