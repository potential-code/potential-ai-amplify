import { Suspense } from 'react'
import type { Metadata } from 'next'
import { CallPage } from '@/views/video/CallPage'

export const metadata: Metadata = { title: 'Mentoring session', robots: { index: false, follow: false } }

/** A mentor session's call, in the platform (Zoom Video SDK). Who may join is checked by the API. */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return (
    <Suspense>
      <CallPage kind="sessions" id={id} />
    </Suspense>
  )
}
