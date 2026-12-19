'use client'

import { useEffect, useRef, useState } from 'react'
import { Film, Loader2, Mic, Play, Square, Upload } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import PickImageDialog from '@/components/generation/PickImageDialog'
import Waveform from './Waveform'
import { useMicRecorder } from './useMicRecorder'
import { useAudioForm, useVoices } from '@/lib/audio/audio-form'
import { dialogueLines, wordsForStretch } from '@/lib/audio/dialogue'
import { outputFileOf } from '@/lib/audio/takes'
import { CONSENT_TEXT, MAX_SAMPLE_S, MAX_UPLOAD_BYTES, MIN_SAMPLE_S, UPLOAD_TOO_BIG, type Voice } from '@/lib/audio/voices'
import { audioPrefix, buildVoiceGraph, guessLanguage, type AudioJobParams } from '@/lib/audio/voxcpm'
import { useQueueStore } from '@/lib/comfyui/queue'
import { submitPrompt } from '@/lib/comfyui/submit'
import { versionSeeds } from '@/lib/generation/edit-versions'
import { clipOutputPath, sourceParamsFor } from '@/lib/generation/useContinueVideo'
import type { GalleryImage } from '@/types/gallery'

type Way = 'described' | 'upload' | 'video'
const WAYS: { id: Way; label: string }[] = [
  { id: 'described', label: 'Describe it' }, { id: 'upload', label: 'Upload or record' }, { id: 'video', label: 'From a video' },
]
const SAMPLE_LINE = 'Hello there. This is my voice, the way I sound when I tell you a story, slowly and clearly, from the very beginning.'

const tab = (on: boolean) =>
  `rounded-lg px-3 py-1.5 text-xs font-semibold ${on ? 'bg-gradient-to-br from-primary to-[#ffa64d] text-primary-foreground' : 'text-muted-foreground hover:text-foreground'}`

/** POST /api/voices; the saved voice becomes the picked one. */
async function saveVoice(fields: Record<string, string | Blob>): Promise<Voice> {
  const form = new FormData()
  for (const [k, v] of Object.entries(fields)) form.append(k, v)
  const res = await fetch('/api/voices', { method: 'POST', body: form })
  const body = (await res.json().catch(() => ({}))) as Voice & { error?: string }
  if (!res.ok) throw new Error(body.error ?? `Could not save the voice (${res.status})`)
  await useVoices.getState().load()
  useAudioForm.getState().set({ voiceId: body.id })
  return body
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-xs font-semibold">{label}{hint && <span className="ml-1.5 font-normal text-muted-foreground">{hint}</span>}</span>
      {children}
    </label>
  )
}

function Consent({ value, onChange }: { value: boolean; onChange(v: boolean): void }) {
  return (
    <label className="flex items-start gap-2 rounded-lg border border-border bg-muted/20 p-2.5 text-xs">
      <input type="checkbox" className="mt-0.5 accent-primary" checked={value} onChange={(e) => onChange(e.target.checked)} />
      <span>{CONSENT_TEXT} to copy it.</span>
    </label>
  )
}

/** A sound with its kept stretch: bars, two handles (from / to, at most 30 s), and Play the kept stretch. */
function KeptStretch({ url, range, onRange }: { url: string; range: [number, number]; onRange(r: [number, number]): void }) {
  const [length, setLength] = useState<number | null>(null)
  const [unreadable, setUnreadable] = useState(false)
  const audio = useRef<HTMLAudioElement | null>(null)
  useEffect(() => () => audio.current?.pause(), [])
  const [from, to] = range
  const play = () => {
    audio.current?.pause()
    const a = new Audio(url)
    a.currentTime = from
    a.ontimeupdate = () => { if (a.currentTime >= to) a.pause() }
    audio.current = a
    void a.play()
  }
  const set = (f: number, t: number) => onRange([Math.max(0, f), Math.min(length ?? t, t, f + MAX_SAMPLE_S)])
  const kept = to - from
  return (
    <div className="space-y-2 rounded-lg border border-border bg-muted/10 p-2.5">
      <Waveform url={url} bars={72} height={32} onError={() => setUnreadable(true)} onSeconds={(s) => {
        setLength(s)
        if (to <= 0 || to > s) onRange([0, Math.min(s, MAX_SAMPLE_S)])
      }} />
      {unreadable && <p className="text-xs text-amber-400">Can&apos;t read a sound in this file: try a WAV, MP3 or M4A.</p>}
      {length !== null && (
        <>
          <div className="grid grid-cols-2 gap-3 text-[11px]">
            <label className="space-y-0.5"><span>Keep from {from.toFixed(1)} s</span>
              <input type="range" min={0} max={length} step={0.1} value={from} className="w-full accent-primary" onChange={(e) => set(Math.min(Number(e.target.value), to - 0.5), to)} />
            </label>
            <label className="space-y-0.5"><span>to {to.toFixed(1)} s</span>
              <input type="range" min={0} max={length} step={0.1} value={to} className="w-full accent-primary" onChange={(e) => set(from, Math.max(Number(e.target.value), from + 0.5))} />
            </label>
          </div>
          <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
            <Button variant="outline" size="sm" className="h-7 gap-1 text-xs" onClick={play}><Play className="h-3 w-3" /> Play the kept stretch</Button>
            <span className={kept < MIN_SAMPLE_S ? 'text-amber-400' : ''}>{kept.toFixed(1)} s kept · 8–15 s of clear speech works best</span>
          </div>
        </>
      )}
    </div>
  )
}

/** Describe it: three designed voices on the same sample line, pick one, name it. */
function DescribeWay({ onSaved }: { onSaved(): void }) {
  // Film Studio's link fills it in once (lib/audio/audio-form.ts `newVoiceWith`).
  const [with_] = useState(() => { const w = useVoices.getState().newWith; useVoices.setState({ newWith: null }); return w })
  const [description, setDescription] = useState(with_?.description ?? '')
  const [line, setLine] = useState(with_?.line ?? SAMPLE_LINE)
  const [ids, setIds] = useState<string[]>([])
  const [pick, setPick] = useState<string | null>(null)
  const [name, setName] = useState(with_?.name ?? '')
  const [busy, setBusy] = useState(false)
  const jobs = useQueueStore((s) => s.jobs)
  const addJob = useQueueStore((s) => s.addJob)
  const candidates = ids.map((id) => jobs.find((j) => j.promptId === id)).filter((j) => !!j)
  const picked = candidates.find((j) => j.id === pick && j.status === 'done')

  const make = async () => {
    setBusy(true)
    const audioGroup = crypto.randomUUID()
    const made: string[] = []
    try {
      for (const seed of versionSeeds(Math.floor(Math.random() * 2 ** 32), 3)) {
        const promptId = await submitPrompt({
          prompt: buildVoiceGraph({ text: line.trim(), seed, description: description.trim(), prefix: audioPrefix('new-voice') }),
          client_id: useQueueStore.getState().clientId,
        })
        const params: AudioJobParams = {
          audioGroup, text: line.trim(), language: guessLanguage(line), delivery: 'as-is', seed, cfg: 2, steps: 10, design: true,
        }
        addJob(promptId, 'voxcpm2', 'VoxCPM2', line.trim(), params, 'audio')
        made.push(promptId)
      }
    } catch (e) {
      toast.error(`Could not make the voices: ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setIds(made)
      setPick(null)
      setBusy(false)
    }
  }

  const save = async () => {
    setBusy(true)
    try {
      await saveVoice({
        how: 'described', name: name.trim(), description: description.trim(), transcript: line.trim(),
        fromTake: JSON.stringify({ file: outputFileOf(picked!.outputImages[0]) }),
      })
      onSaved()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-3">
      <Field label="What the voice sounds like">
        <Textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)}
          placeholder="A young woman in her twenties with a bright, playful, slightly breathy voice." />
      </Field>
      <Field label="Sample line" hint="what each voice says; it becomes the voice's words">
        <Textarea rows={2} value={line} onChange={(e) => setLine(e.target.value)} />
      </Field>
      <Button variant="outline" className="gap-1.5" disabled={busy || !description.trim() || !line.trim()} onClick={() => void make()}>
        {busy && !candidates.length ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Make 3 voices
      </Button>
      {candidates.map((j, i) => (
        <div key={j.id} className={`flex items-center gap-2 rounded-lg border p-2 ${pick === j.id ? 'border-primary bg-primary/5' : 'border-border'}`}>
          <input type="radio" name="voice-pick" className="accent-primary" disabled={j.status !== 'done'} checked={pick === j.id} onChange={() => setPick(j.id)} aria-label={`Voice ${i + 1}`} />
          <span className="w-14 text-xs font-semibold">Voice {i + 1}</span>
          {j.status === 'done' && j.outputImages[0] ? <Waveform url={j.outputImages[0]} bars={48} height={26} />
            : <span className="flex items-center gap-1.5 text-xs text-muted-foreground">{j.status === 'error' ? j.error ?? 'Failed' : <><Loader2 className="h-3 w-3 animate-spin" /> Speaking…</>}</span>}
        </div>
      ))}
      {picked && (
        <div className="flex gap-2">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name, e.g. Astrid" aria-label="Voice name" />
          <Button disabled={busy || !name.trim()} onClick={() => void save()}>Save voice</Button>
        </div>
      )}
    </div>
  )
}

/** Upload or record: a speech clip from this computer or the microphone. */
function UploadWay({ onSaved }: { onSaved(): void }) {
  const [file, setFile] = useState<{ blob: Blob; name: string; url: string; recorded: boolean } | null>(null)
  const [range, setRange] = useState<[number, number]>([0, 0])
  const [transcript, setTranscript] = useState('')
  const [consent, setConsent] = useState(false)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const mic = useMicRecorder()
  useEffect(() => () => { if (file) URL.revokeObjectURL(file.url) }, [file])

  const take = (blob: Blob, fileName: string, recorded: boolean) => {
    if (blob.size > MAX_UPLOAD_BYTES) return void toast.error(UPLOAD_TOO_BIG)
    setRange([0, 0])
    setFile({ blob, name: fileName, url: URL.createObjectURL(blob), recorded })
  }
  const record = async () => {
    try {
      const blob = await mic.start()
      if (blob) take(blob, 'recording.webm', true)
    } catch (e) {
      toast.error(`Could not record: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  const save = async () => {
    setBusy(true)
    try {
      await saveVoice({
        how: file!.recorded ? 'recorded' : 'uploaded', name: name.trim(), transcript: transcript.trim(), consent: String(consent),
        file: new File([file!.blob], file!.name), start: String(range[0]), end: String(range[1]),
      })
      onSaved()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        <Button variant="outline" className="flex-1 gap-1.5" onClick={() => input.current?.click()} disabled={mic.recording}>
          <Upload className="h-4 w-4" /> Choose a speech clip
        </Button>
        <input ref={input} type="file" hidden accept="audio/*,.wav,.mp3,.m4a,.flac,.ogg"
          onChange={(e) => { const f = e.target.files?.[0]; if (f) take(f, f.name, false); e.target.value = '' }} />
        <span title={mic.blocked ?? undefined} className="flex-1">
          <Button variant="outline" className="w-full gap-1.5" disabled={!!mic.blocked} onClick={() => (mic.recording ? mic.stop() : void record())}>
            {mic.recording ? <><Square className="h-4 w-4 text-red-400" /> Stop</> : <><Mic className="h-4 w-4" /> Record</>}
          </Button>
        </span>
      </div>
      <p className="text-[11px] text-muted-foreground">WAV, MP3, M4A · 5–30 s of one person speaking, nothing under the voice.</p>
      {file && (
        <>
          <p className="truncate text-xs font-medium">{file.name}</p>
          <KeptStretch key={file.url} url={file.url} range={range} onRange={setRange} />
          <Field label="What is said in it" hint="(optional: exactly the words of the kept part makes the copy closer; leave it empty when unsure)">
            <Textarea rows={2} value={transcript} onChange={(e) => setTranscript(e.target.value)} />
          </Field>
          <Consent value={consent} onChange={setConsent} />
          <div className="flex gap-2">
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name" aria-label="Voice name" />
            <Button disabled={busy || !consent || !name.trim() || range[1] - range[0] < MIN_SAMPLE_S} onClick={() => void save()}>
              {busy && <Loader2 className="h-4 w-4 animate-spin" />} Save voice
            </Button>
          </div>
        </>
      )}
    </div>
  )
}

/** From a video: the stretch of a Gallery clip where one person speaks; its words come from the clip's prompt. */
function VideoWay({ onSaved }: { onSaved(): void }) {
  const [picking, setPicking] = useState(false)
  const [clip, setClip] = useState<GalleryImage | null>(null)
  const [range, setRange] = useState<[number, number]>([0, 0])
  const [transcript, setTranscript] = useState('')
  const [consent, setConsent] = useState(false)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  // The clip's own words fit only the whole clip: narrowed, the box empties, unless the user typed in it.
  const clipWords = useRef('')
  const whole = useRef<[number, number] | null>(null)
  const [typed, setTyped] = useState(false)

  const pick = (img: GalleryImage) => {
    setPicking(false)
    setClip(img)
    setRange([0, 0])
    whole.current = null
    setTyped(false)
    const prompt = sourceParamsFor(img, useQueueStore.getState().jobs)?.prompt ?? img.metadata.prompt
    clipWords.current = dialogueLines(prompt)
    setTranscript(clipWords.current)
  }
  const keep = (r: [number, number]) => {
    setRange(r)
    whole.current ??= r
    if (!typed) setTranscript(wordsForStretch(clipWords.current, whole.current, r))
  }
  const save = async () => {
    setBusy(true)
    try {
      await saveVoice({
        how: 'video', name: name.trim(), transcript: transcript.trim(), consent: String(consent),
        fromClip: JSON.stringify({ file: clipOutputPath(clip!), start: range[0], end: range[1] }),
      })
      onSaved()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-3">
      <Button variant="outline" className="w-full gap-1.5" onClick={() => setPicking(true)}>
        <Film className="h-4 w-4" /> {clip ? 'Pick another clip from the Gallery' : 'Pick a clip from the Gallery'}
      </Button>
      <PickImageDialog open={picking} onOpenChange={setPicking} onPick={pick} media="video" />
      {clip && (
        <>
          <p className="truncate text-xs font-medium">{clip.filename}</p>
          <KeptStretch key={clip.url} url={clip.url} range={range} onRange={keep} />
          <p className="text-[11px] text-muted-foreground">
            Works best on clips where only the voice is heard: music or loud sounds under the voice get copied too.
          </p>
          <Field label="What is said in it" hint="(from the clip's prompt while the whole clip is kept; exactly the kept words, or empty)">
            <Textarea rows={2} value={transcript} onChange={(e) => { setTyped(true); setTranscript(e.target.value) }} />
          </Field>
          <Consent value={consent} onChange={setConsent} />
          <div className="flex gap-2">
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name" aria-label="Voice name" />
            <Button disabled={busy || !consent || !name.trim() || range[1] - range[0] < MIN_SAMPLE_S} onClick={() => void save()}>
              {busy && <Loader2 className="h-4 w-4 animate-spin" />} Save voice
            </Button>
          </div>
        </>
      )}
    </div>
  )
}

/** New voice (mockup board "Ways"): Describe it, Upload or record, From a video. */
export default function NewVoiceDialog({ open, onOpenChange }: { open: boolean; onOpenChange(v: boolean): void }) {
  const [way, setWay] = useState<Way>('described')
  const done = () => {
    toast.success('Voice saved')
    onOpenChange(false)
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>New voice</DialogTitle>
          <DialogDescription>A voice is made once and used for every line of that character.</DialogDescription>
        </DialogHeader>
        <div role="group" aria-label="How to make the voice" className="inline-flex rounded-lg border border-border bg-muted/30 p-0.5">
          {WAYS.map((w) => (
            <button key={w.id} type="button" className={tab(way === w.id)} aria-pressed={way === w.id} onClick={() => setWay(w.id)}>{w.label}</button>
          ))}
        </div>
        {way === 'described' && <DescribeWay onSaved={done} />}
        {way === 'upload' && <UploadWay onSaved={done} />}
        {way === 'video' && <VideoWay onSaved={done} />}
      </DialogContent>
    </Dialog>
  )
}
