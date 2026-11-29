/**
 * Admin → Mentor sessions (GET /api/admin/mentor-sessions): how each session
 * is held, the call's state and who joined when; never anyone's join link.
 * Admin → "Record video sessions" (GET/PUT /api/admin/video-settings).
 */

/** How a session is held: in the platform (Zoom Video SDK) or on the mentor's own link. */
export type VideoProvider = 'videosdk' | 'meetings' | 'link'
export type CallStatus = 'scheduled' | 'open' | 'live' | 'ended' | 'cancelled' | 'not_in_platform'

/** One person in an in-platform call: from the join token, the call page's beacons and the Video SDK webhooks. */
export type CallAttendance = {
  userId: string | null
  name: string
  role: 'host' | 'participant' | 'support'
  joinedAt: string | null
  leftAt: string | null
  lastSeenAt: string | null
  minutes: number
  joins: number
  online: boolean
  tokenAt: string | null
}

export type AdminMentorSession = {
  id: string
  status: 'confirmed' | 'completed' | 'cancelled' | string
  cancelledBy: string | null
  startsAt: string
  endsAt: string
  bookedAt: string
  mentor: { id: string; name: string }
  learner: { id: string; name: string }
  provider: VideoProvider
  linkKind: 'platform' | 'fallback' | 'none'
  video: { status: CallStatus; startedAt: string | null; endedAt: string | null; attendance: CallAttendance[] }
}

export type AdminMentorSessionsData = {
  sessions: AdminMentorSession[]
  videoSdk: { configured: boolean; provider: VideoProvider; supportJoin: boolean }
}

/** "Record video sessions" (platform_settings, default off). */
export type RecordingSetting = {
  enabled: boolean
  available: boolean
  unavailableReason: string | null
  effective: boolean
  updatedAt: string | null
  updatedBy: string | null
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
  })
  if (!res.ok) {
    let body: unknown
    try {
      body = await res.json()
    } catch {
      body = { error: { message: 'Request failed' } }
    }
    throw body
  }
  return ((await res.json()) as { data: T }).data
}

export const fetchAdminMentorSessions = () => call<AdminMentorSessionsData>('/api/admin/mentor-sessions')
export const fetchVideoSettings = () => call<{ recording: RecordingSetting }>('/api/admin/video-settings')
export const apiSetVideoRecording = (recording: boolean) =>
  call<{ recording: RecordingSetting }>('/api/admin/video-settings', { method: 'PUT', body: JSON.stringify({ recording }) })
export const sessionErrorMessage = (e: unknown, fallback: string) => (e as { error?: { message?: string } } | null)?.error?.message ?? fallback
