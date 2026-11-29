/**
 * In-platform calls (Zoom Video SDK): GET /api/video/:kind/:id (what the
 * page shows), POST .../token (a join token, only for someone who belongs
 * in the call while it is open), POST .../beacon (joined / heartbeat / left).
 */

export type CallKind = 'sessions' | 'events'
export type CallRole = 'host' | 'participant' | 'support'
export type CallState = 'open' | 'too_early' | 'ended' | 'cancelled' | 'elsewhere' | 'unavailable'

export interface CallContext {
  kind: 'session' | 'event'
  id: string
  title: string
  otherName: string | null
  startsAt: string
  endsAt: string
  opensAt: string
  closesAt: string
  /**
   * When the call ends for everyone (a session: 5 minutes after `endsAt`).
   * Optional until the server sends it; lib/video/timing.ts falls back.
   */
  hardEndsAt?: string | null
  state: CallState
  provider: 'videosdk' | 'meetings' | 'link' | null
  role: CallRole
  displayName: string
  backPath: string
  language: 'en' | 'ar'
  recorded: boolean
  hostPresent: boolean
}

export interface CallToken {
  token: string
  topic: string
  passcode: string
  userName: string
  role: CallRole
  expiresAt: string
  recorded: boolean
}

export class CallApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message)
  }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await fetch(path, { ...init, credentials: 'same-origin', headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) } })
  } catch {
    throw new CallApiError(0, 'OFFLINE', 'No connection')
  }
  const body = (await res.json().catch(() => null)) as { data?: T; error?: { code?: string; message?: string } } | null
  if (!res.ok) throw new CallApiError(res.status, body?.error?.code ?? 'ERROR', body?.error?.message ?? res.statusText)
  return body!.data as T
}

const base = (kind: CallKind, id: string) => `/api/video/${kind}/${encodeURIComponent(id)}`

export const getCallContext = (kind: CallKind, id: string, support = false) => call<CallContext>(`${base(kind, id)}${support ? '?support=1' : ''}`)

export const getCallToken = (kind: CallKind, id: string, support = false) =>
  call<CallToken>(`${base(kind, id)}/token`, { method: 'POST', body: JSON.stringify(support ? { support: true } : {}) })

/** Best effort; `keepalive` lets "left" go out while the page closes. */
export function sendCallBeacon(kind: CallKind, id: string, type: 'joined' | 'heartbeat' | 'left'): void {
  void fetch(`${base(kind, id)}/beacon`, {
    method: 'POST',
    credentials: 'same-origin',
    keepalive: true,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type }),
  }).catch(() => {})
}

export type CallDiagStage = 'init_start' | 'init_ok' | 'join_start' | 'join_ok' | 'failed' | 'timeout'

/** Best effort: which join step stalled or failed on this device (SDK error code, no personal data). */
export function sendCallDiag(kind: CallKind, id: string, stage: CallDiagStage, code?: string, detail?: string): void {
  void fetch(`${base(kind, id)}/diag`, {
    method: 'POST',
    credentials: 'same-origin',
    keepalive: true,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ stage, ...(code ? { code: code.slice(0, 60) } : {}), ...(detail ? { detail: detail.slice(0, 200) } : {}) }),
  }).catch(() => {})
}
