'use client'

import { useState } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { Clapperboard, FolderOpen, Image as ImageIcon, Zap } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { mediaSwitchShown, VIDEO_EDITING_UNLOCK } from '@/lib/features/registry'
import { useAddonLock } from '@/lib/addons/useAddonLock'
import { usePhotoEditStore } from '@/lib/photo-edit/store'
import { cn } from '@/lib/utils'
import { setStartMode, useOpenVideoMode, useStartMode, type MediaEditor, type StartMode } from './media-mode'

const EDITORS = [
  { id: 'photo', label: 'Photo Editor', short: 'Photo', href: '/photo-editing', Icon: ImageIcon },
  { id: 'video', label: 'Video Editor', short: 'Video', href: '/video-editing', Icon: Clapperboard },
] as const

const MODES: { id: StartMode; label: string; Icon: typeof Zap; hint: Record<MediaEditor, string> }[] = [
  { id: 'quick', label: 'Quick edit', Icon: Zap, hint: {
    photo: 'Open a picture and edit it; save the result to the Gallery. The edit itself is not kept.',
    video: 'Open one video and edit it; export the result. Not kept unless you choose “Keep as project”.',
  } },
  { id: 'projects', label: 'Projects', Icon: FolderOpen, hint: {
    photo: 'Each project keeps its picture and every edit, saved as you go, to reopen and change later.',
    video: 'Projects keep all your clips and edits, saved as you go. Reopen one any time.',
  } },
]

/**
 * The start pages' bar (owner 2026-12-02): the controls below, centred, with their captions. An open editor has no bar
 * (owner: it cost the editors too much room); its own header carries `MediaControls compact`.
 */
export default function MediaBar({ current }: { current: MediaEditor }) {
  const pathname = usePathname()
  const photoOpen = usePhotoEditStore((s) => !!s.source)
  if (current === 'photo' ? photoOpen : pathname.startsWith('/video-editing/')) return null
  return (
    <div className="flex min-h-[58px] shrink-0 items-end justify-center border-b border-border bg-card/40 px-3 pb-2 pt-1.5">
      <MediaControls current={current} />
    </div>
  )
}

/**
 * Media Editing's two choices: WHICH editor (Photo | Video, the app's orange gradient) and HOW to work (Quick edit |
 * Projects, an orange outline). In the bar each sits under a caption like the top menu's groups; `compact` (an editor's
 * header) drops the captions and shortens the names, and below 1800 px shows icons only, the names as tooltips (at
 * 1600 px the video header's long project names and "1280×720 · 24 fps" ran out of room). Inside an
 * open editor the second group shows what is open; picking the other leaves for that start page (a quick photo edit
 * with changes asks first: it is not kept).
 */
export function MediaControls({ current, compact = false }: { current: MediaEditor; compact?: boolean }) {
  const router = useRouter()
  const pathname = usePathname()
  const photoLock = useAddonLock('photo-editor')
  const videoLock = useAddonLock(VIDEO_EDITING_UNLOCK)
  const start = useStartMode(current)
  const photoOpen = usePhotoEditStore((s) => (s.source ? (s.project ? 'projects' : 'quick') : null))
  const photoEdited = usePhotoEditStore((s) => s.historyIndex > 0)
  const videoOpen = useOpenVideoMode()
  const [confirm, setConfirm] = useState<StartMode | null>(null)

  const open: StartMode | null = current === 'photo' ? photoOpen : pathname.startsWith('/video-editing/') ? videoOpen : null
  const shown = open ?? start

  const go = (m: StartMode) => {
    setStartMode(current, m)
    if (!open) return
    if (current === 'photo') usePhotoEditStore.getState().closeEditor()
    router.push(current === 'photo' ? '/photo-editing' : '/video-editing')
  }
  const pick = (m: StartMode) => {
    if (m === shown) return
    if (current === 'photo' && open === 'quick' && photoEdited) setConfirm(m)
    else go(m)
  }

  if (!photoLock.loaded || !videoLock.loaded) return null
  const unlocked = new Set([...(photoLock.locked ? [] : ['photo-editor']), ...(videoLock.locked ? [] : [VIDEO_EDITING_UNLOCK])])
  const Group = compact ? Plain : Captioned
  const seg = cn('flex items-center gap-1.5 rounded-md font-semibold transition-colors', compact ? 'px-2.5 py-1 text-xs' : 'px-3 py-1 text-sm')
  const name = (full: string, short: string) => (compact ? <span className="hidden min-[1800px]:inline">{short}</span> : full)

  return (
    <div className={cn('flex shrink-0 items-end justify-center', compact ? 'items-center gap-2' : 'gap-4')}>
      {mediaSwitchShown(unlocked) && (
        <>
          <Group caption="Editor">
            <div role="group" aria-label="Photo Editor or Video Editor" className="inline-flex rounded-lg border border-border bg-muted/30 p-0.5">
              {EDITORS.map(({ id, label, short, href, Icon }) => {
                const on = current === id
                return (
                  <Link key={id} href={href} aria-current={on ? 'page' : undefined}
                    title={on ? `You are in the ${label}` : `Switch to the ${label}`} aria-label={label}
                    className={cn(seg, on ? 'bg-gradient-to-br from-primary to-[#ffa64d] text-primary-foreground shadow-sm' : 'text-muted-foreground hover:bg-muted hover:text-foreground')}>
                    <Icon className="h-4 w-4" />{name(label, short)}
                  </Link>
                )
              })}
            </div>
          </Group>
          <span aria-hidden className={cn('h-6 w-px rounded-full bg-border', !compact && 'mb-1.5')} />
        </>
      )}
      <Group caption="How to work">
        <div role="tablist" aria-label="How to work" className="inline-flex rounded-lg border border-border bg-muted/30 p-0.5">
          {MODES.map(({ id, label, Icon, hint }) => {
            const on = shown === id
            return (
              <button key={id} type="button" role="tab" aria-selected={on} title={`${label}: ${hint[current]}`} aria-label={label} onClick={() => pick(id)}
                className={cn(seg, on ? 'bg-primary/15 text-primary ring-1 ring-inset ring-primary/50' : 'text-muted-foreground hover:bg-muted hover:text-foreground')}>
                <Icon className="h-4 w-4" />{name(label, label)}
              </button>
            )
          })}
        </div>
      </Group>

      <Dialog open={confirm !== null} onOpenChange={(o) => { if (!o) setConfirm(null) }}>
        <DialogContent showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>Close this picture?</DialogTitle>
            <DialogDescription>It is a quick edit, so your changes are not kept. Save it to the Gallery first if you want the result.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirm(null)}>Cancel</Button>
            <Button variant="destructive" onClick={() => { const m = confirm!; setConfirm(null); go(m) }}>Close picture</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function Plain({ children }: { caption: string; children: React.ReactNode }) {
  return <>{children}</>
}

/** A captioned group, the top menu's look (BarGroup in the studio layout): small capitals in a bracket over its control. */
function Captioned({ caption, children }: { caption: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col items-stretch gap-1">
      <div aria-hidden className="flex h-2.5 items-start gap-1.5 px-2">
        <span className="mt-[5px] h-[5px] min-w-2 flex-1 rounded-tl-[3px] border-l border-t border-muted-foreground/35" />
        <span className="text-[9.5px] font-semibold uppercase leading-none tracking-[0.2em] text-muted-foreground/80">{caption}</span>
        <span className="mt-[5px] h-[5px] min-w-2 flex-1 rounded-tr-[3px] border-r border-t border-muted-foreground/35" />
      </div>
      {children}
    </div>
  )
}
