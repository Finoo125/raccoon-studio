'use client'

import { useCallback, useEffect, useState } from 'react'
import { AudioLines, Dices, Loader2, Plus, Sparkles, UserRound } from 'lucide-react'
import { toast } from 'sonner'
import { useEngineReady } from '@/lib/comfyui/engine-ready'
import SimpleAdvancedSwitch from '@/components/SimpleAdvancedSwitch'
import { GuideChip } from '@/components/GuideLink'
import ToolDownload from '@/components/generation/ToolDownload'
import { SectionLabel } from '@/components/generation/VideoFormPanels'
import { useHardware } from '@/components/setup/hooks'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { useAudioForm, useVoices } from '@/lib/audio/audio-form'
import { VOXCPM2_FILES, voiceEngineState, type VoiceEngineState } from '@/lib/audio/engine'
import { audioPrefix, buildVoiceGraph, DELIVERIES, guessLanguage, MAX_SPOKEN_CHARS, speakable, type AudioJobParams } from '@/lib/audio/voxcpm'
import type { Voice } from '@/lib/audio/voices'
import { useQueueStore } from '@/lib/comfyui/queue'
import { submitPrompt } from '@/lib/comfyui/submit'
import { versionSeeds } from '@/lib/generation/edit-versions'
import { useUiMode } from '@/lib/ui-mode'

const pill = (on: boolean) =>
  `rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
    on ? 'bg-gradient-to-br from-primary to-[#ffa64d] text-primary-foreground' : 'border border-border bg-muted/30 text-muted-foreground hover:text-foreground'
  }`

/** ComfyUI's word on the voice nodes and VoxCPM2 (re-read after a download). */
function useEngineState(): [VoiceEngineState, () => void] {
  const [state, setState] = useState<VoiceEngineState>('unknown')
  const read = useCallback(() => {
    fetch('/api/comfyui/object_info/RaccoonVoxCPMLoader')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setState(voiceEngineState(d)), () => setState('unknown'))
  }, [])
  const engineReady = useEngineReady()
  useEffect(() => { if (engineReady) read() }, [read, engineReady])
  return [state, read]
}

export function VoicePortrait({ voice, size = 40 }: { voice?: Voice; size?: number }) {
  const stamp = useVoices((s) => s.stamp)
  return voice?.portrait ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={`/api/voices/${voice.id}/portrait?v=${stamp}`} alt="" width={size} height={size} className="shrink-0 rounded-full object-cover ring-1 ring-border" style={{ width: size, height: size }} />
  ) : (
    <span className="flex shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground ring-1 ring-border" style={{ width: size, height: size }}>
      <UserRound className="h-1/2 w-1/2" />
    </span>
  )
}

export const HOW_LABEL: Record<Voice['how'], string> = {
  described: 'Described', uploaded: 'Uploaded', recorded: 'Recorded', video: 'From a video',
}

/**
 * Generate Audio's left panel (mockup boards "Main" and "Simple"): who speaks, what they say, how; Advanced adds
 * language, free delivery words, Closeness to voice, Steps, Takes and Seed. One Generate = N takes on seeds base…base+N−1.
 */
export default function AudioPanel() {
  const simple = useUiMode() === 'simple'
  const form = useAudioForm()
  const voices = useVoices((s) => s.voices) ?? []
  const voice = voices.find((v) => v.id === form.voiceId)
  const [engine, recheck] = useEngineState()
  const { hw } = useHardware()
  const [busy, setBusy] = useState(false)
  const addJob = useQueueStore((s) => s.addJob)

  const text = form.text.trim()
  const takes = simple ? 3 : form.takes
  const guessed = guessLanguage(text)
  const deliveries = DELIVERIES.filter((d) => !simple || d.simple)
  const tooLong = text.length > MAX_SPOKEN_CHARS
  // Simple always speaks with a saved voice; without one every take is another made-up voice. Advanced offers that by name.
  const noVoice = simple && !voice ? (voices.length ? 'Pick a voice first' : 'Make a voice first: press New voice') : null
  const blocked = noVoice ? noVoice : !speakable(`${text}`) ? 'Write what they say first'
    : tooLong ? `Too long for one take: keep it under ${MAX_SPOKEN_CHARS} characters, or split it`
      : engine === 'no-pack' || engine === 'no-model' ? 'VoxCPM2 is not ready' : null

  const generate = useCallback(async () => {
    if (blocked || busy) return
    setBusy(true)
    const cfg = simple ? 2.0 : form.cfg
    const steps = simple ? 10 : form.steps
    const base = !simple && form.seed !== undefined ? form.seed : Math.floor(Math.random() * 2 ** 32)
    const language = form.language === 'auto' || simple ? guessLanguage(text) : form.language
    const delivery = simple && !DELIVERIES.find((d) => d.id === form.delivery)?.simple ? 'as-is' : form.delivery
    const deliveryWords = simple ? '' : form.deliveryWords.trim()
    const audioGroup = crypto.randomUUID()
    try {
      for (const seed of versionSeeds(base, takes)) {
        const graph = buildVoiceGraph({
          text, seed, cfg, steps, delivery, deliveryWords, sample: voice?.sample, transcript: voice?.transcript,
          prefix: audioPrefix(voice?.name ?? 'voice'),
        })
        const promptId = await submitPrompt({ prompt: graph, client_id: useQueueStore.getState().clientId })
        const params: AudioJobParams = { audioGroup, voiceId: voice?.id, text, language, delivery, deliveryWords, seed, cfg, steps }
        addJob(promptId, 'voxcpm2', 'VoxCPM2', text, params, 'audio')
      }
      form.set({ keptJob: undefined })
    } catch (e) {
      toast.error(`Could not start the takes: ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setBusy(false)
    }
  }, [blocked, busy, simple, form, text, takes, voice, addJob])

  // Ctrl Enter (Cmd on a Mac) generates from anywhere on the page, the line included; never over a dialog.
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey)) return
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return
      e.preventDefault()
      void generate()
    }
    document.addEventListener('keydown', down)
    return () => document.removeEventListener('keydown', down)
  }, [generate])

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary/15 ring-1 ring-primary/25">
          <AudioLines className="h-5 w-5 text-primary" />
        </div>
        <div>
          <h2 className="font-heading text-xl font-bold tracking-tight leading-none">Generate audio</h2>
          <p className="text-xs text-muted-foreground mt-1">Voices for your characters</p>
        </div>
        <GuideChip slug="generate-audio" className="ml-auto" />
        <SimpleAdvancedSwitch />
      </div>

      <div className="space-y-2">
        <SectionLabel>{simple ? '1 · Who speaks' : 'Voice'}</SectionLabel>
        {simple ? (
          <div className="flex flex-wrap gap-2">
            {voices.map((v) => (
              <button
                key={v.id}
                type="button"
                onClick={() => form.set({ voiceId: v.id })}
                aria-pressed={v.id === form.voiceId}
                className={`flex w-20 flex-col items-center gap-1 rounded-xl p-2 text-xs ${v.id === form.voiceId ? 'bg-primary/10 ring-2 ring-primary' : 'border border-border bg-muted/20'}`}
              >
                <VoicePortrait voice={v} size={44} />
                <span className="w-full truncate text-center font-medium">{v.name}</span>
              </button>
            ))}
            <button
              type="button"
              onClick={() => useVoices.setState({ newOpen: true })}
              className="flex w-20 flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-border p-2 text-xs text-muted-foreground hover:text-foreground"
            >
              <Plus className="h-5 w-5" />
              New voice
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-3 rounded-xl border border-border bg-muted/20 p-3">
            <VoicePortrait voice={voice} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold">{voice?.name ?? 'VoxCPM2’s own voice'}</p>
              <p className="truncate text-xs text-muted-foreground">
                {voice ? [HOW_LABEL[voice.how], voice.description].filter(Boolean).join(' · ') : 'Pick a saved voice on the right'}
              </p>
            </div>
            {voice && <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => form.set({ voiceId: undefined })}>Clear</Button>}
          </div>
        )}
      </div>

      <div className="space-y-2">
        <SectionLabel>{simple ? '2 · What they say' : 'What they say'}</SectionLabel>
        <Textarea
          value={form.text}
          onChange={(e) => form.set({ text: e.target.value })}
          rows={4}
          placeholder="I've been waiting for you. Come closer…"
          aria-label="What they say"
        />
        {text.length > MAX_SPOKEN_CHARS * 0.8 && (
          <p className={`text-right text-[11px] tabular-nums ${tooLong ? 'text-destructive' : 'text-muted-foreground'}`}>
            {text.length} / {MAX_SPOKEN_CHARS}{tooLong ? ' · too long for one take: split it' : ''}
          </p>
        )}
        {simple && <p className="text-xs text-muted-foreground">English or German: write it the way it should be spoken.</p>}
      </div>

      {!simple && (
        <div className="space-y-2">
          <SectionLabel>Language</SectionLabel>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Language">
            {(['auto', 'English', 'German'] as const).map((l) => (
              <button key={l} type="button" className={pill(form.language === l)} aria-pressed={form.language === l} onClick={() => form.set({ language: l })}>
                {l === 'auto' ? `Auto${text ? ` (${guessed})` : ''}` : l}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="space-y-2">
        <SectionLabel>{simple ? '3 · How they say it' : 'How they say it'}</SectionLabel>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Delivery">
          {deliveries.map((d) => (
            <button key={d.id} type="button" className={pill(form.delivery === d.id && (simple || !form.deliveryWords.trim()))} aria-pressed={form.delivery === d.id}
              onClick={() => form.set({ delivery: d.id, deliveryWords: '' })}>
              {d.label}
            </button>
          ))}
        </div>
        {!simple && (
          <Input
            value={form.deliveryWords}
            onChange={(e) => form.set({ deliveryWords: e.target.value })}
            placeholder="Or your own words: slowly, tired, a little amused"
            aria-label="Delivery in your own words"
          />
        )}
        {voice && voice.transcript && (form.delivery !== 'as-is' || (!simple && form.deliveryWords.trim())) && (
          <p className="text-[11px] text-muted-foreground">A delivery other than As is follows the voice a little less closely.</p>
        )}
      </div>

      {!simple && (
        <div className="space-y-3 rounded-xl border border-border bg-muted/10 p-3">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-primary">VoxCPM2</span>
            <span className="text-[11px] text-muted-foreground">48 kHz · 30 languages</span>
          </div>
          <label className="block space-y-1 text-xs">
            <span className="flex justify-between"><span className="font-medium">Closeness to voice</span><span className="font-mono text-muted-foreground">{form.cfg.toFixed(1)}</span></span>
            <input type="range" min={1} max={3} step={0.1} value={form.cfg} onChange={(e) => form.set({ cfg: Number(e.target.value) })} className="w-full accent-primary" />
          </label>
          <label className="block space-y-1 text-xs">
            <span className="flex justify-between"><span className="font-medium">Steps</span><span className="font-mono text-muted-foreground">{form.steps}</span></span>
            <input type="range" min={4} max={30} step={1} value={form.steps} onChange={(e) => form.set({ steps: Number(e.target.value) })} className="w-full accent-primary" />
          </label>
        </div>
      )}

      {engine === 'no-model' && (
        <ToolDownload files={VOXCPM2_FILES} name="VoxCPM2" why="Generate Audio needs VoxCPM2:" onReady={recheck} />
      )}
      {engine === 'no-pack' && (
        <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-2 text-xs text-amber-200">
          The voice nodes are missing from the engine: run Update (or the installer) once.
        </p>
      )}
      {/AMD|Radeon/i.test(hw?.gpuName ?? '') && <p className="text-xs text-muted-foreground">Not tested on AMD cards yet.</p>}

      {/* Pinned to the bottom of the scroll container (no bottom padding on the scroller). */}
      <div className="sticky bottom-0 -mx-5 space-y-2 border-t border-border bg-card/95 px-5 pb-5 pt-3 backdrop-blur">
        {!simple && (
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2" role="group" aria-label="Takes">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Takes</span>
              {[1, 2, 3, 4].map((n) => (
                <Button key={n} variant={form.takes === n ? 'default' : 'outline'} className="h-8 w-8 p-0 text-xs font-semibold"
                  aria-pressed={form.takes === n} onClick={() => form.set({ takes: n })}>{n}</Button>
              ))}
            </div>
            <div className="ml-auto flex items-center gap-1.5">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Seed</span>
              <Input
                className="h-8 w-32 font-mono text-xs"
                inputMode="numeric"
                placeholder="Random"
                value={form.seed ?? ''}
                onChange={(e) => {
                  const n = Number(e.target.value)
                  form.set({ seed: e.target.value.trim() && Number.isInteger(n) && n >= 0 ? n : undefined })
                }}
                aria-label="Seed"
              />
              <Button variant="ghost" size="icon" className="h-8 w-8" title="Random seed" onClick={() => form.set({ seed: undefined })}>
                <Dices className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        )}
        {simple && <p className="text-xs text-muted-foreground">{noVoice ?? 'Makes 3 takes. Keep the one you like.'}</p>}
        <Button className="h-11 w-full gap-2 text-sm font-semibold" disabled={!!blocked || busy} title={blocked ?? 'Ctrl Enter'} onClick={() => void generate()}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
          {simple ? 'Generate' : `Generate ${takes} take${takes > 1 ? 's' : ''}`}
          {!simple && <span className="ml-1 rounded bg-black/20 px-1.5 py-0.5 font-mono text-[10px]">Ctrl ↵</span>}
        </Button>
      </div>
    </div>
  )
}
