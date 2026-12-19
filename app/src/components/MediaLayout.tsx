import MediaBar from '@/components/MediaBar'

/** Both Media Editing editors (and their start pages) sit under the centred bar: which editor, and how to work. */
export default function MediaLayout({ current, children }: { current: 'photo' | 'video'; children: React.ReactNode }) {
  return (
    <div className="flex h-full flex-col">
      <MediaBar current={current} />
      <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
    </div>
  )
}
