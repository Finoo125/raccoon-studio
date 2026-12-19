import MediaLayout from '@/components/MediaLayout'

export default function VideoEditingLayout({ children }: { children: React.ReactNode }) {
  return <MediaLayout current="video">{children}</MediaLayout>
}
