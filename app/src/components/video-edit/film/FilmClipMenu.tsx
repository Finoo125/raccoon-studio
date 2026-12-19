'use client'

import { useState, type ReactElement } from 'react'
import { ContextMenu } from '@base-ui/react/context-menu'
import type { MovieAsset, MovieClip } from '@/types/movie'
import { otherTakes } from '@/lib/video-edit/film-cut'
import { useLeave } from './film-ui'
import { useEditorGetState } from '../editor-store'
import { useEditorActions } from '../editor-actions'
import { projectFromModel } from '../editor-state'
import { splitsHere } from '../timeline/clip-menu'

const ITEM = 'flex cursor-default items-center justify-between gap-6 rounded-md px-2.5 py-1.5 text-xs outline-none data-highlighted:bg-muted data-disabled:opacity-40'

/** A shot's right-click menu in the light editor (spec §4.4): only cutting, trimming, takes and removing. */
export default function FilmClipMenu({ clip, asset, children }: { clip: MovieClip; asset?: MovieAsset; children: ReactElement }) {
  const actions = useEditorActions()
  const leave = useLeave()
  const getState = useEditorGetState()
  const [here, setHere] = useState(true)
  const [takes, setTakes] = useState<MovieAsset[]>([])
  const trimTo = (edge: 'start' | 'end') => actions.trimTo(clip.id, edge, getState().session.playheadSec)
  return (
    <ContextMenu.Root onOpenChange={(open) => {
      if (!open) return
      const { session, editorModel } = getState()
      actions.selectClips([clip.id])
      setHere(splitsHere(clip, session.playheadSec, editorModel.settings.fps))
      setTakes(otherTakes(projectFromModel(editorModel), clip.id))
    }}>
      <ContextMenu.Trigger render={children} />
      <ContextMenu.Portal>
        <ContextMenu.Positioner className="isolate z-50">
          <ContextMenu.Popup className="min-w-52 rounded-lg bg-popover p-1 text-sm text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-hidden">
            <ContextMenu.Item disabled={!here} onClick={() => actions.split()} className={ITEM}>
              {here ? 'Cut here' : 'Cut here · move the playhead onto the shot'}<span className="font-mono text-[10.5px] text-muted-foreground">S</span>
            </ContextMenu.Item>
            <ContextMenu.Item disabled={!here} onClick={() => trimTo('start')} className={ITEM}>Trim start to here<span className="font-mono text-[10.5px] text-muted-foreground">[</span></ContextMenu.Item>
            <ContextMenu.Item disabled={!here} onClick={() => trimTo('end')} className={ITEM}>Trim end to here<span className="font-mono text-[10.5px] text-muted-foreground">]</span></ContextMenu.Item>
            {takes.length > 1 && (
              <>
                <div className="mx-2 my-1 h-px bg-border" />
                <div className="px-2.5 py-1 text-[10.5px] font-semibold uppercase tracking-wide text-muted-foreground">Other takes</div>
                {takes.map((t) => (
                  <ContextMenu.Item key={t.id} disabled={t.id === clip.assetId || t.offline} onClick={() => actions.swapTake(clip.id, t.id)} className={ITEM}>
                    take {t.shot!.take} · {t.durationSec.toFixed(2)} s{t.id === clip.assetId && <span className="text-[10.5px] text-primary">in the cut</span>}
                  </ContextMenu.Item>
                ))}
              </>
            )}
            <div className="mx-2 my-1 h-px bg-border" />
            <ContextMenu.Item disabled={!asset || (clip.inSec <= 0 && clip.outSec >= asset.durationSec)} onClick={() => actions.useWholeTake(clip.id)} className={ITEM}>Use the whole take</ContextMenu.Item>
            {asset?.shot && (
              <ContextMenu.Item onClick={() => leave({ film: 'shot', node: asset.shot!.node, map: true })} className={ITEM}>Show on the story map</ContextMenu.Item>
            )}
            <ContextMenu.Item onClick={() => actions.rippleDeleteSelection()} className={ITEM}>Remove from the cut<span className="font-mono text-[10.5px] text-muted-foreground">Del</span></ContextMenu.Item>
          </ContextMenu.Popup>
        </ContextMenu.Positioner>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  )
}
