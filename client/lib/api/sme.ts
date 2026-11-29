import { apiFetch } from '@/lib/api'

/** A mentor as GET /api/mentors lists them: no email or meeting link (those come with a booked session). */
export interface MentorUser {
  id: string
  fullName: string
  bio: string | null
  timezone: string | null
  avatarUrl: string | null
  linkedinUrl: string | null
  expertise: string[] | null
}

export interface Slot {
  id: string
  startsAt: string
  endsAt: string
  isAvailable: boolean
}

/** platform: the call page in AI Amplify (Zoom Video SDK), same tab; fallback: the mentor's own link. */
export type SessionLinkKind = 'platform' | 'fallback' | 'none'

export interface SmeSession {
  id: string
  status: 'confirmed' | 'cancelled' | 'completed'
  /** Where to join: the call page in AI Amplify (linkKind 'platform', same tab) or the mentor's own link. */
  meetingLink: string | null
  linkKind?: SessionLinkKind
  slot: { startsAt: string; endsAt: string }
  mentorUser: { fullName: string; email: string; avatarUrl: string | null }
}

export const getMentors = () => apiFetch<MentorUser[]>('/api/mentors')

export const getMentorAvailability = (mentorId: string) =>
  apiFetch<Record<string, Slot[]>>(`/api/mentors/${mentorId}/availability`)

export const bookSession = (slotId: string) =>
  apiFetch<{ session: SmeSession; slot: Slot; mentorName: string; smeName: string }>('/api/sessions', {
    method: 'POST',
    body: JSON.stringify({ slotId }),
  })

export const getSmeSessions = () =>
  apiFetch<{ upcoming: SmeSession[]; past: SmeSession[] }>('/api/sessions')

export const cancelSmeSession = (id: string) =>
  apiFetch<{ ok: boolean }>(`/api/sessions/${id}/cancel`, { method: 'PATCH' })
