import type { Metadata } from 'next'
import MentorSessionsAdmin from '@/views/admin/MentorSessions'

export const metadata: Metadata = { title: 'Mentor sessions' }

export default function Page() {
  return <MentorSessionsAdmin />
}
