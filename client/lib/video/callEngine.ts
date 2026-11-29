/**
 * The contract between the call screen (views/video/InCall.tsx) and the
 * engine underneath it. Adopted from FYA's staging call engine
 * (client/app/components/mentorship/session/callEngine.ts), widened from one
 * other person to many for live events. The screen imports no SDK: it draws
 * this state, calls these functions, and asks the engine to put a person's
 * video into an element it owns.
 *
 * Engines: useZoomCall (Zoom Video SDK, the default) and useMockCall (no
 * network; screenshots and local checks). A Teams (Azure Communication
 * Services) engine would be a third hook with this shape and its own screen
 * wrapper (see views/video/engines.tsx); none is built.
 */

/** What the person chose on the device check, carried into the call. */
export interface JoinPrefs {
  videoOn: boolean
  audioOn: boolean
  cameraId: string | null
  micId: string | null
}

export type CallStatus = 'connecting' | 'connected' | 'reconnecting' | 'ended'

/** The engine's own id for a person (a number on Zoom). */
export type PeerId = string | number

export interface CallPeer {
  userId: PeerId
  name: string
  videoOn: boolean
  muted: boolean
  isHost: boolean
}

export interface DeviceLists {
  cameras: { deviceId: string; label: string }[]
  mics: { deviceId: string; label: string }[]
  speakers: { deviceId: string; label: string }[]
  activeCamera: string
  activeMic: string
  activeSpeaker: string
}

/** A failure the screen names in a short notice; the call carries on. */
export type CallNotice = 'camera' | 'mic' | 'share' | 'shareBlocked' | null

export type Facing = 'user' | 'environment'

/** "high" for the main tile, "low" for small tiles. */
export type VideoSize = 'high' | 'low'

export interface CallEngine {
  kind: 'zoom' | 'mock'
  /** Joined and media ready: the controls are live. */
  ready: boolean
  status: CallStatus
  self: CallPeer | null
  /** Everyone else in the call. */
  peers: CallPeer[]
  /** Someone else has been in the call at least once (so "left", not "not here yet"). */
  peerSeen: boolean
  micOn: boolean
  camOn: boolean
  sharing: boolean
  remoteShareId: PeerId | null
  speakingId: PeerId | null
  devices: DeviceLists | null
  notice: CallNotice
  soundBlocked: boolean
  /** Each person's video shape (width / height), where the engine knows it. */
  aspects: Record<string, number>
  facing: Facing
  mobile: boolean
  /** The host can close the call for everyone, not only leave it. */
  canEndForAll: boolean
  dismissNotice: () => void
  dismissSoundBlocked: () => void
  toggleMic: () => Promise<void>
  toggleCam: () => Promise<void>
  /** `target` is the element the engine draws the outgoing share into. */
  toggleShare: (target: HTMLVideoElement | HTMLCanvasElement | null) => Promise<void>
  shareWithVideoElement: () => boolean
  switchDevice: (kind: 'camera' | 'mic' | 'speaker', deviceId: string) => Promise<void>
  refreshDevices: () => void
  flipCamera: (next: Facing) => Promise<void>
  leave: (endForAll?: boolean) => Promise<void>
  /** Draws a person's camera into `into`; returns the cleanup. */
  attachVideo: (userId: PeerId, into: HTMLElement, size: VideoSize) => () => void
  /** Draws a person's shared screen into `into`; returns the cleanup. */
  attachShare: (userId: PeerId, into: HTMLElement) => () => void
}

/** What an engine hook is given. */
export interface EngineParams {
  token: string
  topic: string
  passcode: string
  userName: string
  prefs: JoinPrefs
  language: 'en' | 'ar'
  /** Live events: render up to this many videos (the SDK's browser limits apply). */
  multi: boolean
  /** The host's page makes sure the call is recorded (only when recording is switched on). */
  ensureRecording: boolean
  onJoined: () => void
  onEnded: () => void
  onFailed: (detail: unknown) => void
  /** Reports join steps for diagnostics (init, join, timeout, failure). */
  onStage?: (stage: 'init_start' | 'init_ok' | 'join_start' | 'join_ok' | 'failed' | 'timeout', code?: string, detail?: string) => void
  /** The mock engine only: who else is "in" the call. */
  mockPeers?: string[]
  /** The mock engine only: this page is the host (may end the call for everyone). */
  mockHost?: boolean
}

/** Maps an SDK failure to what the error screen explains. */
export type JoinErrorKind = 'permission' | 'network' | 'unsupported' | 'token' | 'ended' | 'timeout' | 'unknown'

export function joinErrorKind(err: unknown): JoinErrorKind {
  const e = (err ?? {}) as { type?: string; reason?: string; errorCode?: number; name?: string; message?: string }
  const text = `${e.type ?? ''} ${e.reason ?? ''} ${e.name ?? ''} ${e.message ?? ''}`.toLowerCase()
  if (text.includes('join_timeout')) return 'timeout'
  if (e.errorCode === 4004 || text.includes('session has ended')) return 'ended'
  if (e.errorCode === 200 || e.errorCode === 3004 || text.includes('token') || text.includes('signature') || text.includes('passcode')) return 'token'
  if (text.includes('notallowed') || text.includes('permission') || text.includes('denied')) return 'permission'
  if (text.includes('not support') || text.includes('unsupported') || text.includes('incompatible')) return 'unsupported'
  if (text.includes('network') || text.includes('timeout') || text.includes('websocket') || text.includes('offline')) return 'network'
  return 'unknown'
}
