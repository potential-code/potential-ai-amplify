import { Suspense } from 'react'
import type { Metadata } from 'next'
import { CallPage } from '@/views/video/CallPage'

export const metadata: Metadata = { title: 'Live event', robots: { index: false, follow: false } }

/** A live event's call, in the platform (Zoom Video SDK). Booked learners and admins only (checked by the API). */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return (
    <Suspense>
      <CallPage kind="events" id={id} />
    </Suspense>
  )
}
