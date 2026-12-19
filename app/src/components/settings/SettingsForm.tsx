'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Compass, Copy, FolderOpen, Loader2, Rocket } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { TOUR_EVENT } from '@/lib/tour'
import type { AppSettings } from '@/lib/settings/settings'
import { useKiosk } from '@/app/providers'

interface PathsBlock { modelsDir: string | null; outputDir: string | null; logsDir: string | null; projectsDir: string | null }

export default function SettingsForm() {
  const kiosk = useKiosk()
  const router = useRouter()
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [paths, setPaths] = useState<PathsBlock | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    void (async () => {
      const res = await fetch('/api/settings')
      const json = await res.json()
      setSettings(json.settings)
      setPaths(json.paths)
    })()
  }, [])

  if (!settings) return <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />

  const set = <K extends keyof AppSettings>(k: K, v: AppSettings[K]) =>
    setSettings((s) => (s ? { ...s, [k]: v } : s))

  const save = async () => {
    setSaving(true)
    try {
      const res = await fetch('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(settings),
      })
      if (!res.ok) throw new Error((await res.json()).error ?? 'Save failed')
      setSettings((await res.json()).settings)
      toast.success('Settings saved')
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Save failed')
    } finally {
      setSaving(false)
    }
  }

  const openFolder = async (p: string) => {
    const res = await fetch('/api/system/open-folder', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: p }),
    })
    if (!res.ok) toast.error('Could not open folder')
  }

  return (
    <div className="space-y-8">
      <section className="space-y-4">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">Connection</h2>
        <Field label="Ollama base URL">
          <Input value={settings.ollamaBaseUrl} onChange={(e) => set('ollamaBaseUrl', e.target.value)} className="font-mono text-sm" />
        </Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Ollama timeout (ms)">
            <Input type="number" value={settings.ollamaTimeoutMs} onChange={(e) => set('ollamaTimeoutMs', Number(e.target.value))} className="font-mono text-sm" />
          </Field>
          <Field label="Ollama num_ctx">
            <Input type="number" value={settings.ollamaNumCtx} onChange={(e) => set('ollamaNumCtx', Number(e.target.value))} className="font-mono text-sm" />
          </Field>
        </div>
        <Field label="ComfyUI base URL">
          <Input value={settings.comfyuiBaseUrl} onChange={(e) => set('comfyuiBaseUrl', e.target.value)} className="font-mono text-sm" />
        </Field>
        <Field label="ffmpeg path (optional)">
          <Input
            value={settings.ffmpegPath}
            onChange={(e) => set('ffmpegPath', e.target.value)}
            placeholder="Leave empty to use ffmpeg from PATH"
            className="font-mono text-sm"
          />
          <span className="block text-xs text-muted-foreground">
            Used to join clips and to read video files. ffprobe is expected next to it.
          </span>
        </Field>
        <Field label="Shared models folder (optional)">
          <Input
            value={settings.sharedModelsDir}
            onChange={(e) => set('sharedModelsDir', e.target.value)}
            placeholder="e.g. D:\ComfyUI\models — leave empty to use only this install's models"
            className="font-mono text-sm"
          />
          <span className="block text-xs text-muted-foreground">
            Point this at another ComfyUI install (or its <code>models</code> folder) to reuse the
            models already downloaded there instead of downloading them again. Restart ComfyUI to
            apply. New downloads still land in this install&apos;s models folder.
          </span>
        </Field>
        <label className="flex items-start gap-3 text-sm">
          <input
            type="checkbox" className="mt-0.5 h-4 w-4 accent-primary" checked={settings.gpuTurns}
            onChange={(e) => set('gpuTurns', e.target.checked)}
          />
          <span>
            <span className="font-medium">GPU turns</span>
            <span className="block text-xs text-muted-foreground">
              Free ComfyUI before a writer loads, unload the writer before a render. A writer on this PC (Ollama, LM
              Studio, KoboldCpp, llama.cpp) and ComfyUI then never fill the graphics card together. Recommended with one GPU.
            </span>
          </span>
        </label>
        <Button onClick={save} disabled={saving} className="h-10">
          {saving ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Saving…</> : 'Save'}
        </Button>
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">Paths (read-only)</h2>
        <p className="text-xs text-muted-foreground">Paths are set at launch; editing them requires restarting ComfyUI.</p>
        {paths && (Object.entries(paths) as [string, string | null][]).map(([key, val]) => (
          <div key={key} className="flex items-center gap-2 rounded-lg border border-border bg-card p-2.5">
            <span className="w-24 shrink-0 text-xs text-muted-foreground">{key.replace('Dir', '')}</span>
            <span className="flex-1 truncate font-mono text-xs">{val ?? '— not set —'}</span>
            {val && (
              <>
                <Button size="icon" variant="ghost" className="h-7 w-7" title="Copy" onClick={() => { void navigator.clipboard.writeText(val); toast.success('Copied') }}>
                  <Copy className="h-3.5 w-3.5" />
                </Button>
                {/* Copy stays useful on a hosted pod — the path is real, it is
                    just on the container. Opening it there is not. */}
                {!kiosk && (
                  <Button size="icon" variant="ghost" className="h-7 w-7" title="Open folder" onClick={() => void openFolder(val)}>
                    <FolderOpen className="h-3.5 w-3.5" />
                  </Button>
                )}
              </>
            )}
          </div>
        ))}
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">Getting started</h2>
        <p className="text-xs text-muted-foreground">The first-start setup picks models for your computer; the tour walks through the menus. Both can be run again.</p>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" className="h-10" onClick={() => router.push('/setup')}>
            <Rocket className="mr-2 h-4 w-4" /> Run first-start setup again
          </Button>
          <Button variant="outline" className="h-10" onClick={() => window.dispatchEvent(new Event(TOUR_EVENT))}>
            <Compass className="mr-2 h-4 w-4" /> Replay tour
          </Button>
        </div>
      </section>
    </div>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1.5">
      <span className="text-sm font-medium">{label}</span>
      {children}
    </label>
  )
}
