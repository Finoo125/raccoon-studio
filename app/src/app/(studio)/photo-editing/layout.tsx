import MediaLayout from '@/components/MediaLayout'

export default function PhotoEditingLayout({ children }: { children: React.ReactNode }) {
  return <MediaLayout current="photo">{children}</MediaLayout>
}
