import { v4 as uuid } from 'uuid'
import { useMemo } from 'react'
import {
  DEFAULT_IMAGE_CLIP_SEC, SHAPE_SIZES,
  type ClipFrame, type ClipGrade, type ClipSpeed, type FacePoint, type MovieAsset, type MovieClip, type MovieProject, type ProjectShape, type ProjectSound, type Transition, type VolumePoint,
} from '@/types/movie'
import { defaultGrade, gradeKeepingMatch, isNeutralGrade } from '@/lib/video-edit/grade'
import {
  clipLength, detachSound, duplicateClip, insertClips, moveClipToIndex, rippleDelete, rollCut, setTransition, setTransitionEverywhere,
  fitToVideo, replaceSound, restoreOwnSound, slipClip, snapToFrame, splitAt, trimEdge, withSoundTrack,
  setSpeed, addFreeze, removeFreeze, setFreezeLength, addTitle, placeTitle, setTitle, setStartTitle,
} from '@/lib/video-edit/timeline'
import type { TitleSpec } from '@/types/movie'
import { outputToMedia } from '@/lib/video-edit/timing'
import { putBack } from '@/lib/video-edit/put-back'
import { putBackIn, putBackIndex, putBackLength, swapTake, trayShots, wholeTake } from '@/lib/video-edit/film-cut'
import { clampZoom } from '@/lib/video-edit/timeline'
import { centredCrop } from '@/lib/video-edit/frame-box'
import { scaleLine } from '@/lib/video-edit/sound'
import { setMusic, withSimpleSoundMode, type SimpleSoundMode } from '@/lib/video-edit/simple-sound'
import { MAX_UNDO, projectFromModel, type EditorModel, type EditorSnapshot, type EditorState } from './editor-state'
import { useEditorStoreApi, type EditorStore } from './editor-store'

/**
 * Every change to the document goes through here: the pure timeline functions (`lib/video-edit/timeline.ts`) do the
 * work, this file adds undo history, the dirty flag and the locked-track rule.
 */
export function createEditorActions(api: EditorStore) {
  const set = api.setState
  const get = api.getState

  const snapshot = (): EditorSnapshot => {
    const { settings, assets, tracks, sound } = get().editorModel
    return { settings, assets, tracks, sound }
  }

  /**
   * Apply a document change as one undo step. A `gesture` (a slider drag) folds every commit that carries it into the
   * step its first commit made, until `endGesture`, an undo or another change.
   */
  const commit = (patch: Partial<EditorModel> | null, gesture: string | null = null): boolean => {
    if (!patch) return false
    const s = get()
    const extend = gesture !== null && s.history.gesture === gesture
    set({
      editorModel: { ...s.editorModel, ...patch },
      history: {
        undoStack: extend ? s.history.undoStack : [...s.history.undoStack.slice(-(MAX_UNDO - 1)), snapshot()],
        redoStack: [],
        gesture,
      },
      projectSync: { ...s.projectSync, dirty: true },
    })
    return true
  }

  /**
   * A change the editor makes by measuring (ducking points, the measured loudness): it is saved, but it is no step of
   * its own in the undo history. Undo returns to the state before the user's edit, and the measurement of that state
   * is made again.
   */
  const commitDerived = (patch: Partial<EditorModel>): boolean => {
    const s = get()
    set({ editorModel: { ...s.editorModel, ...patch }, projectSync: { ...s.projectSync, dirty: true } })
    return true
  }

  /**
   * A locked track as a lock sees it: its clips in any order (a dragged sound clip leaves its track out of time order
   * until the next layout sorts it), and a clip linked to a picture (a title, a detached sound) without its place, which
   * follows that picture.
   */
  const lockedView = (clips: MovieClip[] | undefined) => JSON.stringify((clips ?? [])
    .map((c) => (c.linkedTo ? { ...c, startSec: 0, inSec: 0, outSec: 0, linkedTo: '' } : c))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)))
  /** Whether the last `edit` was refused because of a lock (for its message). */
  let lockRefused = false

  /**
   * Run a pure project → project edit. Refused (document and history left alone): null, a result that changes nothing
   * (no undo step, nothing to save), and one that changes a track that was locked: the one place every edit passes, so a
   * lock holds for split, insert, transitions and detach as for a drag.
   */
  const edit = (fn: (p: MovieProject) => MovieProject | null, gesture: string | null = null): boolean => {
    lockRefused = false
    const before = projectFromModel(get().editorModel)
    const out = fn(before)
    if (!out) return false
    const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
    lockRefused = before.tracks.some((t) => t.locked && lockedView(t.clips) !== lockedView(out.tracks.find((x) => x.id === t.id)?.clips))
    if (lockRefused || same([before.settings, before.assets, before.tracks], [out.settings, out.assets, out.tracks])) return false
    return commit({ settings: out.settings, assets: out.assets, tracks: out.tracks }, gesture)
  }

  const trackOf = (clipId: string) => get().editorModel.tracks.find((t) => t.clips.some((c) => c.id === clipId))
  const clipOf = (clipId: string) => trackOf(clipId)?.clips.find((c) => c.id === clipId)
  const assetSec = (assetId: string) => {
    const a = get().editorModel.assets.find((x) => x.id === assetId)
    return !a || a.kind === 'image' ? Infinity : a.durationSec
  }
  const videoClips = () => get().editorModel.tracks.find((t) => t.kind === 'video')?.clips ?? []
  /** The joint a drop at this time lands on: after every clip whose middle is before it. */
  const indexAt = (sec: number, without?: string) =>
    videoClips().filter((c) => c.id !== without && c.startSec + clipLength(c, fps()) / 2 < sec).length
  const fps = () => get().editorModel.settings.fps
  /** The largest centred window of the project's shape in a clip's (turned) picture. */
  const centredCropOf = (c: MovieClip, f: ClipFrame) => {
    const { width: W, height: H } = get().editorModel.settings
    const a = get().editorModel.assets.find((x) => x.id === c.assetId)
    const [w, h] = [a?.width ?? W, a?.height ?? H]
    return (f.turn ?? 0) % 2 ? centredCrop(h, w, W, H) : centredCrop(w, h, W, H)
  }

  /**
   * Change a clip on any track in place (sound, frame…); video changes are laid out again by the next edit. A field
   * patched to undefined is removed.
   */
  const patchClip = (clipId: string, patch: Partial<MovieClip>, gesture: string | null = null): boolean => {
    const track = trackOf(clipId)
    if (!track || track.locked) return false
    const apply = (c: MovieClip) => {
      const out = { ...c, ...patch }
      for (const k of Object.keys(patch) as (keyof MovieClip)[]) if (patch[k] === undefined) delete out[k]
      return out
    }
    return commit({
      tracks: get().editorModel.tracks.map((t) => (t !== track ? t : { ...t, clips: t.clips.map((c) => (c.id === clipId ? apply(c) : c)) })),
    }, gesture)
  }

  const actions = {
    commitDerived,
    /** The last refused edit was refused by a locked track (split's message says so). */
    refusedByLock: (): boolean => lockRefused,
    // ---- document (undoable)
    addAsset: (asset: MovieAsset) =>
      commit(get().editorModel.assets.some((a) => a.path === asset.path) ? null : { assets: [...get().editorModel.assets, asset] }),

    insertAssets: (assetIds: string[], atIndex: number): boolean => {
      const assets = get().editorModel.assets
      const usable = assetIds.filter((id) => { const a = assets.find((x) => x.id === id); return a && !a.offline && a.kind !== 'audio' })
      if (usable.length === 0) return false
      const durations = Object.fromEntries(usable.map((id) => {
        const a = assets.find((x) => x.id === id)!
        return [id, a.kind === 'image' ? DEFAULT_IMAGE_CLIP_SEC : a.durationSec]
      }))
      return edit((p) => insertClips(p, usable, atIndex, durations))
    },

    /** Put back in Video Editing (Edit with AI): the clip plays the edited file, its settings kept; one undo step. */
    putBack: (clipId: string, asset: MovieAsset): boolean => edit((p) => putBack(p, clipId, asset)),

    /** The film layout's Other takes: the clip plays another take of its shot; one undo step. */
    swapTake: (clipId: string, assetId: string): boolean => edit((p) => swapTake(p, clipId, assetId)),

    /** The film layout's Use the whole take; one undo step. */
    useWholeTake: (clipId: string): boolean => edit((p) => wholeTake(p, clipId)),

    /** The film layout's tray: a shot not in the cut goes back after its path neighbour (or at `atIndex`, dropped there). */
    putBackShot: (node: string, atIndex?: number): boolean => {
      const p = projectFromModel(get().editorModel)
      const asset = trayShots(p).find((a) => a.shot?.node === node)
      if (!asset || asset.offline) return false
      return edit((q) => insertClips(q, [asset.id], atIndex ?? putBackIndex(q, node), { [asset.id]: putBackLength(asset) }, { [asset.id]: putBackIn(asset) }))
    },

    /**
     * Clips a way in handed over (Gallery, Generate Video, Edit Video): their assets (a file already here keeps its
     * asset) and the clips at the end of the timeline, in order, as one undo step.
     */
    addClips: (incoming: MovieAsset[]): boolean =>
      edit((p) => {
        const assets = [...p.assets]
        const ids = incoming.map((a) => {
          const have = assets.find((x) => x.path === a.path)
          if (have) return have.id
          assets.push(a)
          return a.id
        })
        const usable = ids.filter((id) => { const a = assets.find((x) => x.id === id)!; return !a.offline && a.kind !== 'audio' })
        if (usable.length === 0) return null
        const durations = Object.fromEntries(usable.map((id) => { const a = assets.find((x) => x.id === id)!; return [id, a.kind === 'image' ? DEFAULT_IMAGE_CLIP_SEC : a.durationSec] }))
        const at = p.tracks.find((t) => t.kind === 'video')?.clips.length ?? 0
        return insertClips({ ...p, assets }, usable, at, durations)
      }),

    /**
     * Drop an asset at a time: on the video track it goes in at the nearest joint (a sound file goes to Music instead),
     * on a sound track where dropped.
     */
    insertAssetAt: (assetId: string, trackId: string, sec: number): boolean => {
      const track = get().editorModel.tracks.find((t) => t.id === trackId)
      const asset = get().editorModel.assets.find((a) => a.id === assetId)
      if (!track || track.locked || !asset || asset.offline) return false
      if (track.kind === 'video' && asset.kind === 'audio') return actions.addSound(assetId, 'music', sec) !== null
      if (track.kind === 'video') return actions.insertAssets([assetId], indexAt(sec))
      if (track.kind !== 'audio' || asset.kind === 'image' || (asset.kind === 'video' && !asset.hasAudio)) return false
      const clip: MovieClip = { id: uuid(), assetId, startSec: Math.max(0, snapToFrame(sec, fps())), inSec: 0, outSec: asset.durationSec, volume: 1 }
      return commit({ tracks: get().editorModel.tracks.map((t) => (t === track ? { ...t, clips: [...t.clips, clip].sort((a, b) => a.startSec - b.startSec) } : t)) })
    },

    /**
     * A sound file on Music or Voice at a time, from `inSec` into the file (the track is made if the project has none).
     * The new clip's id, or null.
     */
    addSound: (assetId: string, role: 'music' | 'voice', sec: number, inSec = 0): string | null => {
      const m = get().editorModel
      const asset = m.assets.find((a) => a.id === assetId)
      if (!asset || asset.offline || asset.kind === 'image' || (asset.kind === 'video' && !asset.hasAudio)) return null
      const { project, trackId } = withSoundTrack(projectFromModel(m), role, uuid)
      if (project.tracks.find((t) => t.id === trackId)?.locked) return null
      const from = Math.min(Math.max(0, snapToFrame(inSec, fps())), Math.max(0, asset.durationSec - 1 / fps()))
      const clip: MovieClip = { id: uuid(), assetId, startSec: Math.max(0, snapToFrame(sec, fps())), inSec: from, outSec: asset.durationSec, volume: 1 }
      const tracks = project.tracks.map((t) => (t.id === trackId ? { ...t, clips: [...t.clips, clip].sort((a, b) => a.startSec - b.startSec) } : t))
      return commit({ tracks }) ? clip.id : null
    },

    moveToIndex: (clipId: string, index: number): boolean =>
      !trackOf(clipId)?.locked && edit((p) => moveClipToIndex(p, clipId, index)),

    /** Drag a clip to a time: a video clip takes the joint there, a sound or text clip moves freely. */
    moveClipTo: (clipId: string, sec: number): boolean => {
      const track = trackOf(clipId)
      if (!track || track.locked) return false
      if (track.kind === 'video') return actions.moveToIndex(clipId, indexAt(sec, clipId))
      if (track.kind === 'text') return edit((p) => placeTitle(p, clipId, sec))
      return patchClip(clipId, { startSec: Math.max(0, snapToFrame(sec, fps())) })
    },

    trim: (clipId: string, edge: 'start' | 'end', deltaSec: number): boolean => {
      const track = trackOf(clipId)
      const c = clipOf(clipId)
      if (!track || track.locked || !c) return false
      if (track.kind === 'video') return edit((p) => trimEdge(p, clipId, edge, deltaSec, assetSec(c.assetId)))
      const min = 1 / fps()
      if (track.kind === 'text') {
        // A title has no media: its start moves freely (it keeps its end) and its end moves freely.
        const len = c.outSec - c.inSec
        if (edge === 'end') return edit((p) => placeTitle(p, clipId, c.startSec, Math.max(min, len + deltaSec)))
        const d = Math.min(Math.max(deltaSec, -c.startSec), len - min)
        return edit((p) => placeTitle(p, clipId, c.startSec + d, len - d))
      }
      if (edge === 'end') return patchClip(clipId, { outSec: Math.min(assetSec(c.assetId), Math.max(c.inSec + min, snapToFrame(c.outSec + deltaSec, fps()))) })
      const d = Math.min(Math.max(deltaSec, -c.inSec, -c.startSec), clipLength(c, fps()) - min)
      return patchClip(clipId, { inSec: snapToFrame(c.inSec + d, fps()), startSec: snapToFrame(c.startSec + d, fps()) })
    },

    /** Move one edge of a clip to a timeline time. */
    trimTo: (clipId: string, edge: 'start' | 'end', sec: number): boolean => {
      const c = clipOf(clipId)
      if (!c) return false
      const edgeSec = edge === 'start' ? c.startSec : c.startSec + clipLength(c, fps())
      return actions.trim(clipId, edge, sec - edgeSec)
    },

    roll: (leftClipId: string, deltaSec: number): boolean =>
      !trackOf(leftClipId)?.locked && edit((p) => rollCut(p, leftClipId, deltaSec, assetSec)),

    slip: (clipId: string, deltaSec: number): boolean => {
      const c = clipOf(clipId)
      return !!c && !trackOf(clipId)?.locked && edit((p) => slipClip(p, clipId, deltaSec, assetSec(c.assetId)))
    },

    split: (): boolean => {
      const { playheadSec, selectedClipIds } = get().session
      // A selected clip on a locked track stays whole; the rest of the selection splits.
      const ids = selectedClipIds.filter((id) => !trackOf(id)?.locked)
      return edit((p) => splitAt(p, playheadSec, uuid, selectedClipIds.length > 0 ? ids : undefined))
    },

    rippleDeleteSelection: (): boolean => {
      const ids = get().session.selectedClipIds.filter((id) => !trackOf(id)?.locked)
      if (ids.length === 0) return false
      const done = edit((p) => rippleDelete(p, ids))
      if (done) set((s) => ({ session: { ...s.session, selectedClipIds: [] } }))
      return done
    },

    /** A copy of a video clip (same media, trim, look and sound) right after it. */
    duplicate: (clipId: string): boolean => {
      const track = trackOf(clipId)
      const i = track?.kind === 'video' ? track.clips.findIndex((c) => c.id === clipId) : -1
      if (!track || track.locked || i < 0) return false
      return edit((p) => duplicateClip(p, clipId, uuid))
    },

    /** Ctrl+T: a half-second crossfade on the cut nearest the playhead. */
    crossfadeNearestCut: (): boolean => {
      const { playheadSec } = get().session
      const clips = videoClips()
      let best = -1
      let bestDist = Infinity
      clips.forEach((c, i) => {
        if (i === 0) return
        const d = Math.abs(c.startSec + (c.transitionIn?.durationSec ?? 0) / 2 - playheadSec)
        if (d < bestDist) { best = i; bestDist = d }
      })
      return best > 0 && edit((p) => setTransition(p, clips[best].id, { kind: 'fade', durationSec: 0.5 }))
    },

    setTransition: (clipId: string, t: Transition | null): boolean => edit((p) => setTransition(p, clipId, t)),
    setTransitionEverywhere: (t: Transition | null): boolean => edit((p) => setTransitionEverywhere(p, t)),
    detachSound: (clipId: string): boolean => edit((p) => detachSound(p, clipId, uuid)),

    setClipSound: (clipId: string, patch: Partial<Pick<MovieClip, 'volume' | 'fadeInSec' | 'fadeOutSec' | 'muted'>>): boolean =>
      patchClip(clipId, patch),

    setFrameMode: (clipId: string, mode: 'fit' | 'fill'): boolean => actions.setFrame(clipId, { mode }),

    /** A clip's framing (spec §4.5); Crop by hand starts at the largest centred window. `gesture`: one undo step a drag. */
    setFrame: (clipId: string, patch: Partial<ClipFrame>, gesture?: string): boolean => {
      const c = clipOf(clipId)
      if (!c) return false
      const next: ClipFrame = { ...(c.frame ?? { mode: 'fit' }), ...patch }
      if (next.mode === 'crop' && !next.crop) next.crop = centredCropOf(c, next)
      return patchClip(clipId, { frame: next }, gesture ?? null)
    },

    /** A quarter turn either way; a hand crop starts again centred (the picture's shape changed). */
    turnClip: (clipId: string, by: 1 | -1): boolean => {
      const c = clipOf(clipId)
      if (!c) return false
      const { turn, crop: _crop, ...rest } = c.frame ?? { mode: 'fit' as const } // eslint-disable-line @typescript-eslint/no-unused-vars
      const t = (((turn ?? 0) + by + 4) % 4) as 0 | 1 | 2 | 3
      const next: ClipFrame = { ...rest, ...(t ? { turn: t } : {}) }
      if (next.mode === 'crop') next.crop = centredCropOf(c, next)
      return patchClip(clipId, { frame: next })
    },

    mirrorClip: (clipId: string): boolean => {
      const c = clipOf(clipId)
      if (!c) return false
      const { mirror, ...rest } = c.frame ?? { mode: 'fit' as const }
      return patchClip(clipId, { frame: mirror ? rest : { ...rest, mirror: true } })
    },

    /**
     * Simple's shape (board "Simple": "A clip of another shape is filled and kept centred on the face"): the shape, and
     * every video clip whose picture is of another shape filled and following its face, as one undo step; a hand crop
     * stays. Returns the clips whose face is still to find (`findFace`).
     */
    setShapeSimple: (shape: ProjectShape): string[] => {
      const { settings, tracks, assets } = get().editorModel
      if (settings.shape === shape) return []
      const size = SHAPE_SIZES[shape]
      const find: string[] = []
      const next = tracks.map((t) => (t.kind !== 'video' ? t : {
        ...t,
        clips: t.clips.map((c) => {
          const a = assets.find((x) => x.id === c.assetId)
          if (!a?.width || !a.height || c.frame?.mode === 'crop') return c
          const [w, h] = (c.frame?.turn ?? 0) % 2 ? [a.height, a.width] : [a.width, a.height]
          if (Math.abs((w / h) / (size.width / size.height) - 1) < 0.02) return c
          const video = a.kind === 'video'
          if (video && !c.frame?.followFace?.path) find.push(c.id)
          return { ...c, frame: { ...(c.frame ?? {}), mode: 'fill' as const, ...(video ? { followFace: c.frame?.followFace ?? {} } : {}) } }
        }),
      }))
      commit({ settings: { ...size, fps: settings.fps, shape }, tracks: next })
      return find
    },

    /** Show a clip's crop window over its whole picture on the monitor (null: done). */
    setCropping: (clipId: string | null) => set((s) => ({ session: { ...s.session, cropping: clipId } })),

    /** A video clip's speed (null = as recorded). `gesture` makes a slider drag one undo step. */
    setSpeed: (clipId: string, speed: ClipSpeed | null, gesture?: string): boolean =>
      !trackOf(clipId)?.locked && edit((p) => setSpeed(p, clipId, speed), gesture ?? null),

    /** Freeze the frame under the playhead for 2 s. */
    addFreeze: (clipId: string): boolean => {
      const c = clipOf(clipId)
      if (!c || trackOf(clipId)?.locked) return false
      const at = outputToMedia(c, get().session.playheadSec - c.startSec, fps())
      return edit((p) => addFreeze(p, clipId, at))
    },

    /**
     * Follow the face (spec §4.6): on makes the clip a fill that follows a face (one undo step), asks the server to find
     * it, and stores the path it answers without an undo step. Off removes it. Resolves to why it could not (`missing`
     * 'sam' when SAM 3.1 is not downloaded), or null. A hand crop is refused: a fill follows, a crop is placed by hand.
     */
    followFace: async (clipId: string, on: boolean): Promise<{ error: string; missing?: 'sam' } | null> => {
      const c = clipOf(clipId)
      const a = c && get().editorModel.assets.find((x) => x.id === c.assetId)
      if (!c || a?.kind !== 'video' || trackOf(clipId)?.kind !== 'video' || trackOf(clipId)?.locked) return { error: 'This clip cannot follow a face' }
      const frame = c.frame ?? { mode: 'fit' as const }
      if (!on) {
        if (!frame.followFace) return null
        const { followFace: _f, ...rest } = frame // eslint-disable-line @typescript-eslint/no-unused-vars
        patchClip(clipId, { frame: rest })
        return null
      }
      if (frame.mode === 'crop') return { error: 'Follow the face moves a filled picture: choose Fill first' }
      patchClip(clipId, { frame: { ...frame, mode: 'fill', followFace: {} } })
      return actions.findFace(clipId)
    },

    /**
     * Find the face of a clip that follows one (`frame.followFace` set, no path yet) and store its path without an undo
     * step; a failure takes Follow the face off again and says why (without SAM 3.1 it stays on, waiting).
     */
    findFace: async (clipId: string): Promise<{ error: string; missing?: 'sam' } | null> => {
      const c = clipOf(clipId)
      const a = c && get().editorModel.assets.find((x) => x.id === c.assetId)
      if (!c?.frame?.followFace || !a) return null
      const res = await fetch(`/api/movies/${get().editorModel.projectId}/face`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path: a.path, fromSec: c.inSec, toSec: c.outSec }),
      }).catch(() => null)
      const body = (await res?.json().catch(() => null)) as { path?: FacePoint[]; error?: string; missing?: 'sam' } | null
      const now = clipOf(clipId)
      if (!now?.frame?.followFace) return null // turned off, or undone, meanwhile
      const withFollow = (followFace: ClipFrame['followFace'] | undefined) => {
        const { followFace: _f, ...rest } = now.frame! // eslint-disable-line @typescript-eslint/no-unused-vars
        const next: ClipFrame = followFace ? { ...rest, followFace } : rest
        return get().editorModel.tracks.map((t) => ({ ...t, clips: t.clips.map((x) => (x.id === clipId ? { ...x, frame: next } : x)) }))
      }
      if (res?.ok && body?.path) { commitDerived({ tracks: withFollow({ path: body.path }) }); return null }
      // Without SAM 3.1 the clip keeps waiting for its face (a centred fill meanwhile): once it is downloaded, findFace
      // finds it. Any other failure takes Follow the face off.
      if (body?.missing === 'sam') return { error: body.error ?? 'Follow the face needs SAM 3.1', missing: 'sam' }
      // Looked for again (the clip was trimmed past its path): the path it had stays.
      if (!now.frame.followFace.path) commitDerived({ tracks: withFollow(undefined) })
      return { error: body?.error ?? 'Finding the face failed' }
    },

    removeFreeze: (clipId: string, index: number): boolean =>
      !trackOf(clipId)?.locked && edit((p) => removeFreeze(p, clipId, index)),
    setFreezeLength: (clipId: string, index: number, sec: number): boolean =>
      !trackOf(clipId)?.locked && edit((p) => setFreezeLength(p, clipId, index, sec)),

    /**
     * Where a clip's sound comes from: its own again, or a file / another clip's sound / a recording (`assetId`). A
     * sound clip linked to its picture counts as that picture for "its own".
     */
    /** `id`: a sound file's asset, or for 'clip' the other clip, whose sound plays from its own trim. */
    setSoundSource: (clipId: string, source: 'own' | 'file' | 'clip', id?: string, fromSec = 0): boolean => {
      const c = clipOf(clipId)
      const track = trackOf(clipId)
      if (!c || !track || track.locked) return false
      if (source === 'own') return edit((p) => restoreOwnSound(p, track.kind === 'video' ? clipId : c.linkedTo ?? ''))
      const other = source === 'clip' ? (id ? clipOf(id) : undefined) : undefined
      const assetId = source === 'clip' ? other?.assetId : id
      const from = source === 'clip' ? other?.inSec ?? 0 : fromSec
      return !!assetId && edit((p) => replaceSound(p, clipId, assetId, uuid, from))
    },

    /** Simple's sound: the clips' own, music under them, or only music (track mutes). */
    setSimpleSoundMode: (mode: SimpleSoundMode): boolean => edit((p) => withSimpleSoundMode(p, mode)),
    /** Simple's Choose music / Change: this file as the one music clip, fitted to the video. */
    setSimpleMusic: (assetId: string): boolean => edit((p) => setMusic(p, assetId, uuid)),

    /** A music clip's "Quieter when people talk" settings (its dips follow from useDucking). */
    setDucking: (clipId: string, ducking: NonNullable<MovieClip['ducking']>, gesture?: string): boolean =>
      JSON.stringify(clipOf(clipId)?.ducking) !== JSON.stringify(ducking) && patchClip(clipId, { ducking }, gesture ?? null),

    /** "Fit to the video": cut at the video's end and fade out. */
    fitToVideo: (clipId: string): boolean => !trackOf(clipId)?.locked && edit((p) => fitToVideo(p, clipId)),

    /** A clip's level; its volume line moves with it. `gesture` makes a slider drag one undo step. */
    setLevel: (clipId: string, volume: number, gesture?: string): boolean => {
      const c = clipOf(clipId)
      if (!c || c.volume === volume) return false
      return patchClip(clipId, { volume, ...(c.volumePoints ? { volumePoints: scaleLine(c.volumePoints, c.volume, volume) } : {}) }, gesture ?? null)
    },

    /** A clip's volume line (media time, absolute gain); undefined or [] removes it. `gesture` makes a drag one step. */
    setVolumePoints: (clipId: string, points: VolumePoint[] | undefined, gesture?: string): boolean =>
      patchClip(clipId, { volumePoints: points && points.length > 0 ? [...points].sort((a, b) => a.atSec - b.atSec) : undefined }, gesture ?? null),

    setShape: (shape: ProjectShape): boolean => {
      const { settings } = get().editorModel
      if (settings.shape === shape) return false
      return commit({ settings: { ...SHAPE_SIZES[shape], fps: settings.fps, shape } })
    },

    /** The whole video's sound (spec §4.7): even loudness, remove hiss and hum. An undefined value removes the setting. */
    setProjectSound: (patch: Partial<ProjectSound>): boolean => {
      const sound = { ...get().editorModel.sound, ...patch }
      for (const k of Object.keys(sound) as (keyof ProjectSound)[]) if (sound[k] === undefined) delete sound[k]
      return JSON.stringify(sound) !== JSON.stringify(get().editorModel.sound) && commit({ sound })
    },

    /**
     * "Quieter when people talk" measured: these music clips' new dips (clip id → duck points; [] takes them away),
     * merged onto the hand-made points each clip has NOW, so a point added while the measuring ran is kept. Made by
     * measuring, so no undo step; unchanged clips are left alone. False when nothing changed.
     */
    applyDucking: (dips: Record<string, VolumePoint[]>): boolean => {
      let changed = false
      const tracks = get().editorModel.tracks.map((t) => (t.kind !== 'audio' ? t : {
        ...t,
        clips: t.clips.map((c) => {
          if (!(c.id in dips)) return c
          const points = [...(c.volumePoints ?? []).filter((p) => !p.duck), ...dips[c.id]].sort((a, b) => a.atSec - b.atSec)
          if (JSON.stringify(points.length ? points : undefined) === JSON.stringify(c.volumePoints)) return c
          changed = true
          const { volumePoints: _old, ...rest } = c // eslint-disable-line @typescript-eslint/no-unused-vars
          return points.length ? { ...rest, volumePoints: points } : rest
        }),
      }))
      return changed && commitDerived({ tracks })
    },

    /** What the last export reached (the meter shows it); no undo step. */
    setMeasuredLoudness: (measured: ProjectSound['measured']): boolean => {
      const { measured: _old, ...rest } = get().editorModel.sound // eslint-disable-line @typescript-eslint/no-unused-vars
      return commitDerived({ sound: measured ? { ...rest, measured } : rest })
    },

    setTrackFlag: (trackId: string, flag: 'hidden' | 'muted' | 'locked', on: boolean): boolean =>
      commit({ tracks: get().editorModel.tracks.map((t) => (t.id === trackId ? { ...t, [flag]: on } : t)) }),

    // ---- session (not undoable)
    selectClips: (ids: string[]) => set((s) => ({ session: { ...s.session, selectedClipIds: ids } })),

    /** Text (T): a title at the playhead, selected; one undo step. */
    addTitle: (text?: string): boolean => {
      let id = ''
      const done = edit((p) => {
        const out = addTitle(p, get().session.playheadSec, fps(), uuid, text)
        if (!out) return null
        id = out.clipId
        return out.project
      })
      if (done) actions.selectClips([id])
      return done
    },

    /** Simple's "Title at the start": typing is one undo step until the box loses focus (`endGesture`). */
    setStartTitle: (text: string): boolean => edit((p) => setStartTitle(p, text, uuid), 'start-title'),

    /** Change a title's words or look (a typing run or slider drag is one undo step by its gesture key). */
    setTitle: (clipId: string, patch: Partial<TitleSpec>, gesture: string | null = null): boolean =>
      !trackOf(clipId)?.locked && edit((p) => setTitle(p, clipId, patch), gesture),
    setPlayhead: (sec: number) => set((s) => ({ session: { ...s.session, playheadSec: Math.max(0, sec) } })),
    setIsPlaying: (playing: boolean) => set((s) => ({ session: { ...s.session, isPlaying: playing } })),
    setZoom: (zoom: number) => set((s) => ({ session: { ...s.session, zoom: clampZoom(zoom) } })),
    toggleSnapping: () => set((s) => ({ session: { ...s.session, snapping: !s.session.snapping } })),
    toggleBeats: () => set((s) => ({ session: { ...s.session, showBeats: !s.session.showBeats } })),
    setPreviewQuality: (q: 'full' | 'half') => set((s) => ({ session: { ...s.session, previewQuality: q } })),
    toggleSafeArea: () => set((s) => ({ session: { ...s.session, showSafeArea: !s.session.showSafeArea } })),
    setTool: (tool: 'select' | 'blade') => set((s) => ({ session: { ...s.session, tool } })),
    setMark: (which: 'in' | 'out') =>
      set((s) => ({ session: { ...s.session, [which === 'in' ? 'markIn' : 'markOut']: s.session.playheadSec } })),

    // ---- colour (part 2)
    /**
     * Change the grade of these video clips (skipping locked tracks); `fn` gets the clip's grade or the default. A
     * result that changes nothing is stored as no grade at all. `gesture` makes a slider drag one undo step.
     */
    setGrade: (clipIds: string[], fn: (g: ClipGrade) => ClipGrade, gesture?: string): boolean => {
      const ids = new Set(clipIds)
      let changed = false
      const tracks = get().editorModel.tracks.map((t) => {
        if (t.kind !== 'video' || t.locked) return t
        return {
          ...t,
          clips: t.clips.map((c) => {
            if (!ids.has(c.id)) return c
            const next = fn(c.grade ? structuredClone(c.grade) : defaultGrade())
            const { grade: _old, ...rest } = c // eslint-disable-line @typescript-eslint/no-unused-vars
            const out: MovieClip = isNeutralGrade(next) ? rest : { ...rest, grade: next }
            if (JSON.stringify(out.grade) === JSON.stringify(c.grade)) return c
            changed = true
            return out
          }),
        }
      })
      return changed && commit({ tracks }, gesture ?? null)
    },
    resetGrade: (clipIds: string[]): boolean => actions.setGrade(clipIds, () => defaultGrade()),
    copyGrade: (clipId: string) => {
      const g = clipOf(clipId)?.grade ?? defaultGrade()
      set((s) => ({ session: { ...s.session, gradeClipboard: structuredClone(g) } }))
    },
    pasteGrade: (clipIds: string[]): boolean => {
      const g = get().session.gradeClipboard
      return !!g && actions.setGrade(clipIds, (to) => gradeKeepingMatch(g, to))
    },
    /** "Use this grade on all": every video clip gets this clip's grade (each keeping its own colour match). */
    gradeAll: (fromClipId: string): boolean => {
      const g = clipOf(fromClipId)?.grade ?? defaultGrade()
      return actions.setGrade(videoClips().map((c) => c.id).filter((id) => id !== fromClipId), (to) => gradeKeepingMatch(g, to))
    },
    endGesture: () => set((s) => ({ history: { ...s.history, gesture: null } })),
    setView: (view: 'edit' | 'colour') => set((s) => ({ session: { ...s.session, view } })),
    setSplit: (split: number | null) => set((s) => ({ session: { ...s.session, split: split === null ? null : Math.min(1, Math.max(0, split)) } })),
    /** The made files' state (`useDerived`): no undo step, nothing to save. */
    setDerived: (derived: EditorState['session']['derived']) => set((s) => ({ session: { ...s.session, derived } })),
    /** The exported frame shown left of the split; the one it replaces gives its blob URL back. */
    setCheckFrame: (checkFrame: { frame: number; url: string } | null) => set((s) => {
      const old = s.session.checkFrame
      if (old && old.url !== checkFrame?.url) URL.revokeObjectURL(old.url)
      return { session: { ...s.session, checkFrame } }
    }),

    // ---- history
    undo: () => {
      const s = get()
      const prev = s.history.undoStack[s.history.undoStack.length - 1]
      if (!prev) return
      set({
        editorModel: { ...s.editorModel, ...prev },
        history: { undoStack: s.history.undoStack.slice(0, -1), redoStack: [...s.history.redoStack, snapshot()], gesture: null },
        projectSync: { ...s.projectSync, dirty: true },
        session: { ...s.session, selectedClipIds: [] },
      })
    },
    redo: () => {
      const s = get()
      const next = s.history.redoStack[s.history.redoStack.length - 1]
      if (!next) return
      set({
        editorModel: { ...s.editorModel, ...next },
        history: { undoStack: [...s.history.undoStack, snapshot()], redoStack: s.history.redoStack.slice(0, -1), gesture: null },
        projectSync: { ...s.projectSync, dirty: true },
        session: { ...s.session, selectedClipIds: [] },
      })
    },

    // ---- sync bookkeeping
    /** `model` reached the file, now at `modifiedAt`: dirty only clears when no edit came after it. */
    markSaved: (model: EditorModel, modifiedAt: string) => set((s) => ({
      projectSync: { ...s.projectSync, dirty: s.editorModel !== model, base: modifiedAt, lastSavedAt: new Date().toISOString() },
    })),
    setSaveState: (st: { saving: boolean; failed: boolean; conflict: boolean; gone?: boolean }) => set((s) => ({ projectSync: { ...s.projectSync, ...st } })),
  }
  return actions
}

export type EditorActions = ReturnType<typeof createEditorActions>

export function useEditorActions(): EditorActions {
  const api = useEditorStoreApi()
  return useMemo(() => createEditorActions(api), [api])
}
