'use client'

import { useState } from 'react'
import { ImagePlus, Pencil, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import ConfirmDialog from '@/components/ui/ConfirmDialog'
import PickImageDialog from '@/components/generation/PickImageDialog'
import NewVoiceDialog from './NewVoiceDialog'
import Waveform from './Waveform'
import { HOW_LABEL, VoicePortrait } from './AudioPanel'
import { useAudioForm, useVoices } from '@/lib/audio/audio-form'
import { inputViewUrl, type Voice } from '@/lib/audio/voices'
import { clipOutputPath } from '@/lib/generation/useContinueVideo'

async function patchVoice(id: string, body: object) {
  const res = await fetch(`/api/voices/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `Failed (${res.status})`)
  await useVoices.getState().load()
}

/** The right rail (mockup board "Main"): saved voices, newest first; pick, play, rename, portrait, delete, New voice. */
export default function VoicesRail() {
  const voices = useVoices((s) => s.voices)
  const newOpen = useVoices((s) => s.newOpen)
  const voiceId = useAudioForm((s) => s.voiceId)
  const setForm = useAudioForm((s) => s.set)
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null)
  const [deleting, setDeleting] = useState<Voice | null>(null)
  const [portraitFor, setPortraitFor] = useState<string | null>(null)

  const rename = async () => {
    if (!renaming?.name.trim()) return setRenaming(null)
    try { await patchVoice(renaming.id, { name: renaming.name.trim() }) } catch (e) { toast.error(String((e as Error).message)) }
    setRenaming(null)
  }
  const remove = async (v: Voice) => {
    const res = await fetch(`/api/voices/${v.id}`, { method: 'DELETE' })
    if (!res.ok) return toast.error(`Could not delete ${v.name}`)
    if (voiceId === v.id) setForm({ voiceId: undefined })
    await useVoices.getState().load()
  }

  return (
    <aside className="flex w-[24rem] shrink-0 flex-col border-l border-border bg-card">
      <div className="flex items-center gap-2 border-b border-border px-4 py-3">
        <span className="text-[11px] font-bold uppercase tracking-wider">Voices</span>
        <span className="text-[11px] text-muted-foreground">{voices?.length ?? 0} saved</span>
        <Button size="sm" className="ml-auto h-8 gap-1.5 text-xs" onClick={() => useVoices.setState({ newOpen: true })}>
          <Plus className="h-3.5 w-3.5" /> New voice
        </Button>
      </div>
      <div className="flex-1 space-y-2 overflow-y-auto p-3">
        {voices?.length === 0 && (
          <p className="p-4 text-center text-xs text-muted-foreground">No voices yet. Describe one, upload or record one, or take one from a clip.</p>
        )}
        {voices?.map((v) => (
          <div
            key={v.id}
            className={`space-y-2 rounded-xl p-2.5 ${v.id === voiceId ? 'bg-primary/10 ring-2 ring-primary' : 'border border-border bg-muted/10'}`}
          >
            <div className="flex items-center gap-2.5">
              <button type="button" onClick={() => setForm({ voiceId: v.id })} aria-pressed={v.id === voiceId} aria-label={`Use ${v.name}`}>
                <VoicePortrait voice={v} size={40} />
              </button>
              <div className="min-w-0 flex-1">
                {renaming?.id === v.id ? (
                  <Input autoFocus className="h-7 text-sm" value={renaming.name} aria-label="Voice name"
                    onChange={(e) => setRenaming({ id: v.id, name: e.target.value })}
                    onBlur={() => void rename()} onKeyDown={(e) => { if (e.key === 'Enter') void rename(); if (e.key === 'Escape') setRenaming(null) }} />
                ) : (
                  <button type="button" className="block w-full truncate text-left text-sm font-semibold" onClick={() => setForm({ voiceId: v.id })}>{v.name}</button>
                )}
                <p className="truncate text-[11px] text-muted-foreground" title={v.description ?? v.transcript}>
                  {HOW_LABEL[v.how]}{v.description || v.transcript ? ` · ${v.description || v.transcript}` : ''}
                </p>
              </div>
              <div className="flex shrink-0">
                <Button variant="ghost" size="icon" className="h-7 w-7" title="Rename" onClick={() => setRenaming({ id: v.id, name: v.name })}><Pencil className="h-3.5 w-3.5" /></Button>
                <Button variant="ghost" size="icon" className="h-7 w-7" title="Portrait from the Gallery" onClick={() => setPortraitFor(v.id)}><ImagePlus className="h-3.5 w-3.5" /></Button>
                <Button variant="ghost" size="icon" className="h-7 w-7" title="Delete" onClick={() => setDeleting(v)}><Trash2 className="h-3.5 w-3.5" /></Button>
              </div>
            </div>
            <Waveform url={inputViewUrl(v.sample)} bars={44} height={22} />
          </div>
        ))}
      </div>
      <p className="border-t border-border px-4 py-2.5 text-[11px] text-muted-foreground">
        Voices are saved on this PC. Each keeps a clean 8–15 s sample and its words.
      </p>

      <NewVoiceDialog open={newOpen} onOpenChange={(o) => useVoices.setState({ newOpen: o })} />
      <PickImageDialog
        open={portraitFor !== null}
        onOpenChange={(o) => { if (!o) setPortraitFor(null) }}
        onPick={(img) => {
          const id = portraitFor!
          setPortraitFor(null)
          patchVoice(id, { portraitFrom: { file: clipOutputPath(img) } }).catch((e) => toast.error(String((e as Error).message)))
        }}
      />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => { if (!o) setDeleting(null) }}
        title={`Delete ${deleting?.name ?? 'this voice'}?`}
        description="Clips already made keep their sound."
        confirmLabel="Delete"
        destructive
        onConfirm={() => { if (deleting) void remove(deleting) }}
      />
    </aside>
  )
}
