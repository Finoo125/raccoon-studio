'use client'

import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { tellSettled } from '@/lib/embed'
import { clipAtTime } from '@/lib/video-edit/timeline'
import { shotLabel } from '@/lib/video-edit/film-cut'
import { leaveToFilm, postToFilm, unsavedReason, type FilmEditorMessage } from '@/lib/video-edit/film-messages'
import ProgramMonitor from '../ProgramMonitor'
import ExportDialog from '../ExportDialog'
import SaveProblem from '../SaveProblem'
import { useEditorGetState, useEditorStore } from '../editor-store'
import { projectFromModel } from '../editor-state'
import FilmHeader from './FilmHeader'
import FilmTimeline from './FilmTimeline'
import FilmSide from './FilmSide'
import TrimView from './TrimView'
import { LeaveContext } from './film-ui'

/**
 * Raccoon Film Studio's light editor (spec §4.4): this project in Film Studio's frame, for reordering, cutting and
 * trimming a film's shots. One track, no music / voice / titles / colour (Open in Raccoon has them).
 */
export default function FilmLayout({ projectId, flush }: { projectId: string; flush: () => Promise<void> }) {
  const [exportOpen, setExportOpen] = useState(false)
  const [trim, setTrim] = useState<{ leftId: string; rightId: string } | null>(null)
  // "7 · The storm rolls in · take 2" in the monitor's bar, instead of the take's file name.
  const shot = useEditorStore((s) => {
    const c = clipAtTime(projectFromModel(s.editorModel), s.session.playheadSec)
    const a = c && s.editorModel.assets.find((x) => x.id === c.assetId)
    return a ? `${shotLabel(a)}${a.shot ? ` · take ${a.shot.take}` : ''}` : ''
  })
  useEffect(() => { tellSettled() }, [])
  const get = useEditorGetState()
  // Every way back to Film Studio saves first and stays when the cut is not saved (review findings 3 and 4).
  const leave = (m: FilmEditorMessage) => {
    void leaveToFilm(m, flush, () => unsavedReason(get().projectSync)).then((why) => { if (why) toast.error(why) })
  }
  return (
    // A clip's drag cancels the pointer's default (no focus move): in Film Studio's frame the first click on a clip would
    // leave the keys with Film Studio's page, so the frame takes the focus itself.
    <LeaveContext.Provider value={leave}>
    <div className="flex h-full flex-col overflow-hidden" onPointerDownCapture={() => { if (!document.hasFocus()) window.focus() }}>
      <FilmHeader projectId={projectId} onBack={() => leave({ film: 'done' })} onExport={() => setExportOpen(true)} />
      <SaveProblem />
      <div className="flex min-h-0 flex-1">
        <main className="relative min-w-0 flex-1">
          <ProgramMonitor label={shot || 'Nothing at the playhead'} />
        </main>
        <aside aria-label="Selected shot" className="w-[340px] shrink-0 overflow-hidden border-l border-border bg-card/40"><FilmSide /></aside>
      </div>
      <section aria-label="Timeline" className="h-[13rem] shrink-0 overflow-hidden border-t border-border bg-card/40">
        <FilmTimeline onOpenTrim={(leftId, rightId) => setTrim({ leftId, rightId })} />
      </section>
      {trim && <TrimView leftId={trim.leftId} rightId={trim.rightId} onClose={() => setTrim(null)} />}
      <ExportDialog projectId={projectId} open={exportOpen} onOpenChange={setExportOpen}
        onDone={(job) => { if (job.outputRel) postToFilm({ film: 'exported', path: job.outputRel, ...(job.durationSec ? { durationSec: job.durationSec } : {}) }) }} />
    </div>
    </LeaveContext.Provider>
  )
}
