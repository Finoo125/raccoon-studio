'use client'

import { v4 as uuidv4 } from 'uuid'
import { coverCrop } from './edit-marks'
import { uploadImageBlob } from '@/lib/generation/upload'

/**
 * A frame of the player as a still of the render size, cropped as VideoHelperSuite crops the render, uploaded to
 * ComfyUI's input folder; returns its file name. Mark an area's keys and Follow an edited frame's "Edit the first frame".
 */
export async function grabFrame(video: HTMLVideoElement, frame: number, width: number, height: number): Promise<string> {
  video.pause()
  const t = (frame + 0.5) / 24
  if (Math.abs(video.currentTime - t) > 0.005) {
    await new Promise<void>((resolve) => {
      const done = () => { video.removeEventListener('seeked', done); resolve() }
      video.addEventListener('seeked', done)
      video.currentTime = t
    })
  }
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const { sx, sy, sw, sh } = coverCrop(video.videoWidth, video.videoHeight, width, height)
  canvas.getContext('2d')!.drawImage(video, sx, sy, sw, sh, 0, 0, width, height)
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('no frame'))), 'image/png'))
  return uploadImageBlob(blob, `edit-frame-${uuidv4()}.png`)
}
