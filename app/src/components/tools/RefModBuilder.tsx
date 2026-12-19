'use client'

import { useEffect, useRef, useState } from 'react'
import { Upload, Loader2, X, Fingerprint, RefreshCw, Sparkles } from 'lucide-react'
import { toast } from 'sonner'
import { useQueueStore } from '@/lib/comfyui/queue'
import { submitPrompt } from '@/lib/comfyui/submit'
import { useFileDrop } from '@/lib/generation/useFileDrop'
import { useImagePicker } from '@/components/generation/PickImageDialog'
import { uploadImageBlob } from '@/lib/generation/upload'
import { listRefMods, type RefModEntry } from '@/lib/generation/refmods'
import { buildRefModPrompt, REFMOD_MAX_PHOTOS } from '@/lib/workflows/build-refmod'
import { waitForCompletion } from './FaceModelBuilder'

interface Pic { id: string; file: File; preview: string }

// The node's own rule (h3_refmod.NAME_RE): it names a file and a folder.
const cleanName = (raw: string) => raw.trim().replace(/[^a-zA-Z0-9 _-]/g, '').replace(/\s+/g, ' ').slice(0, 64).trim()

/**
 * Tools-tab panel (spec 2026-12-05): a RefMod is 1–4 photos of one person, VAE-encoded once and added to MiniMax
 * H3's reference tokens on every render that picks it. Saved with its photos, so Rebuild re-encodes it after an H3
 * VAE change.
 */
export default function RefModBuilder() {
  const clientId = useQueueStore((s) => s.clientId)
  const [name, setName] = useState('')
  const [pics, setPics] = useState<Pic[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const [saved, setSaved] = useState<RefModEntry[] | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const { isDragging, dragProps } = useFileDrop((file) => addFiles([file]))
  const { openPicker, pickerDialog } = useImagePicker(inputRef, (file) => addFiles([file]))

  const refresh = () => void listRefMods().then(setSaved)
  useEffect(refresh, [])

  function addFiles(files: File[]) {
    const images = files.filter((f) => f.type.startsWith('image/'))
    setPics((prev) => [
      ...prev,
      ...images.map((file) => ({ id: `${Date.now()}-${Math.random().toString(36).slice(2)}`, file, preview: URL.createObjectURL(file) })),
    ].slice(0, REFMOD_MAX_PHOTOS))
  }

  function removePic(id: string) {
    setPics((prev) => {
      const hit = prev.find((p) => p.id === id)
      if (hit) URL.revokeObjectURL(hit.preview)
      return prev.filter((p) => p.id !== id)
    })
  }

  /** Create from the photos here, or (none) rebuild `target` from the photos it stored. */
  async function run(target: string, files: File[]) {
    setBusy(target)
    try {
      const photos: string[] = []
      for (const f of files) photos.push(await uploadImageBlob(f, f.name || 'face.png'))
      const prompt_id = await submitPrompt({ prompt: buildRefModPrompt({ name: target, photos }), client_id: clientId })
      await waitForCompletion(prompt_id, 300_000, 'RefMod')
      toast.success(files.length ? `RefMod "${target}" created — pick it under Render → RefMod in any H3 mode.` : `RefMod "${target}" rebuilt.`)
      if (files.length) {
        pics.forEach((p) => URL.revokeObjectURL(p.preview))
        setPics([])
        setName('')
      }
      refresh()
    } catch (e) {
      toast.error(`RefMod failed: ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setBusy(null)
    }
  }

  const clean = cleanName(name)
  const taken = saved?.some((m) => m.name === clean)

  return (
    <div className="rounded-2xl border border-border bg-card p-5 space-y-4">
      <div className="flex items-center gap-2.5">
        <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary/15 ring-1 ring-primary/25">
          <Fingerprint className="h-5 w-5 text-primary" />
        </div>
        <div>
          <h2 className="font-heading text-lg font-bold tracking-tight leading-none">Create RefMod</h2>
          <p className="text-xs text-muted-foreground mt-1">
            Encode a person&rsquo;s face once, then add it to any MiniMax H3 video as an extra reference
          </p>
        </div>
      </div>

      <div className="space-y-1.5">
        <label className="text-sm font-semibold" htmlFor="refmod-name">RefMod name</label>
        <input
          id="refmod-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. Anna"
          disabled={!!busy}
          className="h-9 w-full rounded-lg border border-border bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
        />
        {taken && <p className="text-xs text-muted-foreground">A RefMod with this name exists: creating replaces it.</p>}
      </div>

      <div
        {...dragProps}
        className={`rounded-xl border border-dashed p-4 transition-colors ${isDragging ? 'border-primary bg-primary/5 ring-2 ring-primary/30' : 'border-border bg-muted/20'}`}
      >
        <input
          ref={inputRef}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          onChange={(e) => {
            addFiles(Array.from(e.target.files ?? []))
            e.target.value = ''
          }}
        />
        {pickerDialog}
        {pics.length > 0 && (
          <div className="mb-3 grid grid-cols-4 gap-2">
            {pics.map((p) => (
              <div key={p.id} className="group relative aspect-square">
                {/* eslint-disable-next-line @next/next/no-img-element -- local object-URL preview */}
                <img src={p.preview} alt="Reference face" className="h-full w-full rounded-lg object-cover ring-1 ring-border" />
                <button
                  type="button"
                  onClick={() => removePic(p.id)}
                  disabled={!!busy}
                  className="absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-background text-muted-foreground ring-1 ring-border transition-colors hover:text-foreground disabled:opacity-60"
                  title="Remove"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        )}
        <button
          type="button"
          onClick={openPicker}
          disabled={!!busy || pics.length >= REFMOD_MAX_PHOTOS}
          className="inline-flex items-center gap-2 rounded-lg border border-border bg-background px-3 py-1.5 text-sm font-medium hover:bg-muted disabled:opacity-60"
        >
          <Upload className="h-4 w-4" /> Add photos
        </button>
        <p className="mt-2 text-xs text-muted-foreground">
          {`1–${REFMOD_MAX_PHOTOS} photos of the same person. A sharp face close-up plus a three-quarter close-up worked `
            + 'best when measured; each photo adds about 1k tokens to every render. Drag & drop supported.'}
        </p>
      </div>

      <button
        type="button"
        onClick={() => void run(clean, pics.map((p) => p.file))}
        disabled={!!busy || pics.length === 0 || !clean}
        className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-b from-[#ffa64d] to-[#f5811e] px-4 py-2.5 text-sm font-bold text-primary-foreground shadow-lg shadow-primary/25 transition-shadow hover:shadow-primary/40 disabled:opacity-50 disabled:shadow-none"
      >
        {busy && busy === clean && pics.length ? <><Loader2 className="h-4 w-4 animate-spin" /> Creating…</> : <><Fingerprint className="h-4 w-4" /> Create RefMod</>}
      </button>

      {saved === null ? (
        <p className="text-xs text-muted-foreground">Saved RefMods show here once ComfyUI is running.</p>
      ) : saved.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-sm font-semibold">Saved</p>
          <ul className="divide-y divide-border rounded-lg border border-border">
            {saved.map((m) => (
              <li key={m.name} className="flex items-center gap-2 px-3 py-1.5 text-sm">
                <span className="min-w-0 flex-1 truncate">{m.name}</span>
                <span className="font-mono text-xs text-muted-foreground">{Math.round(m.tokens / 100) / 10}k tokens</span>
                <button
                  type="button"
                  onClick={() => void run(m.name, [])}
                  disabled={!!busy}
                  title="Encode it again from its stored photos (after an H3 VAE update)"
                  className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-2 py-0.5 text-xs hover:bg-muted disabled:opacity-60"
                >
                  {busy === m.name && !pics.length ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />} Rebuild
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
        <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
        {/* one span: as direct children of the flex row, each text run became its own column */}
        <span>
          Pick it under <span className="font-medium text-foreground">Render → RefMod</span> on Generate Video or Edit
          Video (Advanced, MiniMax H3). It needs a checkpoint that takes references: PRISM, Hybrid, 10Eros, SparseRef or
          ref2va.
        </span>
      </p>
    </div>
  )
}
