'use client'

import { useState, type ComponentProps } from 'react'

/** Video Editing's ProRes export (the Gallery's only `.mov`), when the browser has sound for it but no picture. */
export const isProResFile = (filename: string, videoWidth: number): boolean => /\.mov$/i.test(filename) && videoWidth === 0

/**
 * A Gallery clip's player. No browser but Safari shows ProRes: it played as a black picture with sound and nothing said
 * why (B-44). `onOpenFolder`: the way to the file, where there is one.
 */
export default function GalleryVideo({ filename, onOpenFolder, ...video }: ComponentProps<'video'> & { filename: string; onOpenFolder?: () => void }) {
  const [black, setBlack] = useState(false)
  const check = (e: React.SyntheticEvent<HTMLVideoElement>) => setBlack(isProResFile(filename, e.currentTarget.videoWidth))
  return (
    <>
      <video {...video} onLoadedMetadata={check} onError={check} />
      {black && (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 px-6 text-center text-sm text-white">
          The browser can&apos;t play ProRes. Open the file in a video editor.
          {onOpenFolder && (
            <button type="button" onClick={onOpenFolder} className="pointer-events-auto text-xs font-semibold text-primary underline">Open folder</button>
          )}
        </div>
      )}
    </>
  )
}
