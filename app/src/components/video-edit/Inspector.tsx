'use client'

import { clipLength } from '@/lib/video-edit/timeline'
import { useEditorStore } from './editor-store'
import { selectSelectedClip } from './editor-selectors'
import { assetThumbUrl, formatSec } from './media'
import LookSection from './colour/LookSection'
import LightColourSection from './colour/LightColourSection'
import SoundSection from './sound/SoundSection'
import WholeVideoSection from './sound/WholeVideoSection'
import SpeedSection from './speed/SpeedSection'
import FrameSection from './frame/FrameSection'
import TextSection from './text/TextSection'
import { EditInPhotoButton, EditWithAiButton } from './EditWithAi'

/**
 * The selected clip's settings (board "Advanced", right column): Speed (part 4; a picture has none), Look and Light &
 * colour (part 2), Frame (part 4), its sound and the whole video's sound (part 3; board "Sound").
 */
export default function Inspector() {
  const selected = useEditorStore(selectSelectedClip)
  const fps = useEditorStore((s) => s.editorModel.settings.fps)

  if (!selected) {
    return (
      <div className="flex h-full flex-col gap-4 overflow-y-auto p-3.5">
        <div className="flex flex-1 items-center justify-center px-6 text-center text-xs text-muted-foreground">Select a clip on the timeline to change it here.</div>
        <WholeVideoSection />
      </div>
    )
  }
  const { clip, track, asset } = selected
  const thumb = asset ? assetThumbUrl(asset) : null
  const isVideo = track.kind === 'video'
  const isText = track.kind === 'text'
  const hasSound = track.kind === 'audio' || (asset?.kind === 'video' && asset.hasAudio)

  return (
    <div className="flex h-full flex-col gap-4 overflow-y-auto p-3.5">
      <div className="flex items-center gap-2.5">
        {thumb ? <img src={thumb} alt="" className="h-[38px] w-[58px] rounded-md border border-border object-cover" /> : <span className="h-[38px] w-[58px] rounded-md border border-border bg-muted" />}
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13px] font-bold">{isText ? 'Title' : asset?.filename.replace(/\.[^.]+$/, '') ?? 'Missing file'}</div>
          <div className="truncate font-mono text-[10.5px] text-muted-foreground">{formatSec(clip.inSec)} → {formatSec(clip.outSec)} · {formatSec(clipLength(clip, fps))}</div>
        </div>
        {track.locked && <span className="rounded-md border border-border px-1.5 text-[10.5px] font-bold text-muted-foreground">LOCKED</span>}
      </div>
      {/* The clip in the other editors: Edit Video for a video clip (and back), Photo Editing for a Gallery picture. */}
      {isVideo && asset && (asset.kind === 'video' || asset.kind === 'image') && (
        <div className="flex flex-wrap gap-1.5">
          {asset.kind === 'video' && <EditWithAiButton clip={clip} />}
          {asset.kind === 'image' && <EditInPhotoButton asset={asset} />}
        </div>
      )}

      {isVideo && asset?.kind === 'video' && <SpeedSection clip={clip} asset={asset} locked={!!track.locked} />}
      {isVideo && <LookSection clip={clip} asset={asset} locked={!!track.locked} />}
      {isVideo && <LightColourSection clip={clip} locked={!!track.locked} />}

      {isVideo && <FrameSection clip={clip} asset={asset ?? undefined} locked={!!track.locked} />}
      {isText && <TextSection clip={clip} locked={!!track.locked} />}

      {hasSound && <SoundSection clip={clip} track={track} />}
      {hasSound && <WholeVideoSection />}
    </div>
  )
}
