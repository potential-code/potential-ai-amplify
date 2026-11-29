'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import ZoomVideo, { ConnectionState, MobileVideoFacingMode, VideoQuality, type Participant, type VideoPlayer } from '@zoom/videosdk'
import { isMobileDevice } from './device'
import { crossOriginIsolatedNow } from './support'
import type { CallEngine, CallNotice, CallPeer, CallStatus, DeviceLists, EngineParams, Facing, PeerId } from './callEngine'

/**
 * The call on Zoom's Video SDK (@zoom/videosdk, pinned in client/package.json).
 * This hook owns the SDK; the screen only draws. Adapted from FYA's staging
 * useZoomCall.ts: one client per page (createClient() is a singleton, so a
 * join waits for the previous call's teardown, which React's development
 * double-mount needs), originalRatio so a phone's portrait camera isn't
 * cropped, front/back on phones, every share failure named.
 * The platforms add: the session passcode, many people (live events), and
 * enforceMultipleVideos when the page isn't cross-origin isolated (no
 * SharedArrayBuffer: Zoom's documented fallback for rendering several videos).
 *
 * Zoom docs: https://developers.zoom.us/docs/video-sdk/web/get-started/ ,
 * .../web/video/ , .../web/sharedarraybuffer/ , .../web/handle-events/
 */

export type ZoomClient = ReturnType<typeof ZoomVideo.createClient>

/** A stalled SDK step must never leave the page on "Connecting" forever. */
const INIT_TIMEOUT_MS = 20_000
const JOIN_TIMEOUT_MS = 25_000
function within<T>(p: Promise<T>, ms: number, step: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`join_timeout:${step}`)), ms)
    p.then((v) => { clearTimeout(t); resolve(v) }, (e) => { clearTimeout(t); reject(e) })
  })
}
function errCode(err: unknown): string {
  const e = (err ?? {}) as { errorCode?: number; type?: string; reason?: string; message?: string }
  return String(e.errorCode ?? e.type ?? (e.message ?? '').split(':')[0] ?? 'unknown').slice(0, 60)
}
function errDetail(err: unknown): string {
  const e = (err ?? {}) as { reason?: string; message?: string }
  return String(e.reason ?? e.message ?? '').slice(0, 200)
}
export type ZoomStream = ReturnType<ZoomClient['getMediaStream']>

let teardown: Promise<void> = Promise.resolve()

const RECORDING_CHECK_MS = 15_000
const RECORDING_ATTEMPTS = 3

/** Starts cloud recording from the host's page. Only when recording is switched on (MENTOR_RECORDING_ENABLED, off). */
async function ensureCloudRecording(c: ZoomClient, stopped: () => boolean): Promise<void> {
  for (let attempt = 1; attempt <= RECORDING_ATTEMPTS; attempt++) {
    if (stopped()) return
    const recording = c.getRecordingClient()
    if (String(recording.getCloudRecordingStatus()) === 'Recording') return
    if (!recording.canStartRecording()) {
      console.error('[call] cloud recording is not enabled for this session (Zoom account setting or plan)')
      return
    }
    try {
      const result = await recording.startCloudRecording()
      if (!(result instanceof Error)) {
        console.info('[call] cloud recording started from the host\'s page')
        return
      }
      console.error(`[call] cloud recording could not start (attempt ${attempt}):`, result)
    } catch (err) {
      console.error(`[call] cloud recording could not start (attempt ${attempt}):`, err)
    }
    await new Promise((resolve) => setTimeout(resolve, RECORDING_CHECK_MS))
  }
}

function toPeer(p: Participant): CallPeer {
  return { userId: p.userId, name: p.displayName, videoOn: p.bVideoOn, muted: p.muted !== false || p.audio === '', isHost: p.isHost }
}

function captureOptions(cameraId: string | null, facing: Facing) {
  const camera = isMobileDevice()
    ? { cameraId: facing === 'environment' ? MobileVideoFacingMode.Environment : MobileVideoFacingMode.User }
    : cameraId
      ? { cameraId }
      : {}
  return { ...camera, originalRatio: true, hd: false }
}

const isPlayer = (v: unknown): v is VideoPlayer => typeof v === 'object' && v !== null && 'nodeType' in v

export function useZoomCall(params: EngineParams): CallEngine {
  const { token, topic, passcode, userName, prefs, multi, ensureRecording } = params
  const clientRef = useRef<ZoomClient | null>(null)
  const [ready, setReady] = useState(false)
  const [status, setStatus] = useState<CallStatus>('connecting')
  const [self, setSelf] = useState<CallPeer | null>(null)
  const [peers, setPeers] = useState<CallPeer[]>([])
  const [peerSeen, setPeerSeen] = useState(false)
  const [micOn, setMicOn] = useState(prefs.audioOn)
  const [camOn, setCamOn] = useState(prefs.videoOn)
  const [sharing, setSharing] = useState(false)
  const [remoteShareId, setRemoteShareId] = useState<number | null>(null)
  const [speakingId, setSpeakingId] = useState<number | null>(null)
  const [devices, setDevices] = useState<DeviceLists | null>(null)
  const [notice, setNotice] = useState<CallNotice>(null)
  const [soundBlocked, setSoundBlocked] = useState(false)
  const [facing, setFacing] = useState<Facing>('user')
  const [aspects, setAspects] = useState<Record<string, number>>({})
  const [isHostNow, setIsHostNow] = useState(false)

  const callbacks = useRef({ onJoined: params.onJoined, onEnded: params.onEnded, onFailed: params.onFailed, onStage: params.onStage })
  useEffect(() => {
    callbacks.current = { onJoined: params.onJoined, onEnded: params.onEnded, onFailed: params.onFailed, onStage: params.onStage }
  })
  const endedRef = useRef(false)

  const refreshPeople = useCallback(() => {
    const client = clientRef.current
    if (!client) return
    const me = client.getCurrentUserInfo()
    if (!me) return
    setSelf(toPeer(me))
    setIsHostNow(me.isHost)
    const others = client.getAllUser().filter((u) => u.userId !== me.userId).map(toPeer)
    setPeers(others)
    if (others.length) setPeerSeen(true)
  }, [])

  const refreshDevices = useCallback(() => {
    const s = clientRef.current?.getMediaStream()
    if (!s) return
    const list = (items: { deviceId: string; label: string }[]) => items.map((d) => ({ deviceId: d.deviceId, label: d.label }))
    setDevices({
      cameras: list(s.getCameraList()),
      mics: list(s.getMicList()),
      speakers: list(s.getSpeakerList()),
      activeCamera: s.getActiveCamera(),
      activeMic: s.getActiveMicrophone(),
      activeSpeaker: s.getActiveSpeaker(),
    })
  }, [])

  useEffect(() => {
    let cancelled = false
    let joined = false
    let recordingTimer: ReturnType<typeof setTimeout> | null = null
    let client: ZoomClient | null = null

    const end = () => {
      if (endedRef.current) return
      endedRef.current = true
      setStatus('ended')
      callbacks.current.onEnded()
    }
    const onUsers = () => refreshPeople()
    const onConnection = (p: { state: ConnectionState }) => {
      if (p.state === ConnectionState.Reconnecting) setStatus('reconnecting')
      else if (p.state === ConnectionState.Connected) setStatus('connected')
      else if (p.state === ConnectionState.Closed && joined) end()
    }
    // Two events announce a share: `active-share-change` (Zoom's older canvas
    // rendering) and `peer-share-state-change` (documented with attachShareView,
    // which this screen uses). Both are honoured and logged, so a share that
    // never appears can be traced from the console (FYA f4a5dbb7).
    const onShare = (p: { state: 'Active' | 'Inactive'; userId: number }) => {
      console.info('[call] active-share-change', p)
      setRemoteShareId(p.state === 'Active' ? p.userId : null)
    }
    const onPeerShare = (p: { action: string; userId: number }) => {
      console.info('[call] peer-share-state-change', p)
      if (p.action === 'Start') setRemoteShareId(p.userId)
      else if (p.action === 'Stop') setRemoteShareId((current) => (current === p.userId ? null : current))
    }
    const onPassiveStop = () => setSharing(false)
    const onSpeaker = (list: { userId: number }[]) => setSpeakingId(list[0]?.userId ?? null)
    const onAudio = () => {
      if (client?.getCurrentUserInfo()) setMicOn(!client.getMediaStream().isAudioMuted())
      refreshPeople()
    }
    const onCapture = () => client && setCamOn(client.getMediaStream().isCapturingVideo())
    const onAutoplay = () => setSoundBlocked(true)
    const onAspect = (p: { userId: number; aspectRatio: number }) =>
      p.aspectRatio > 0 && setAspects((prev) => (prev[p.userId] === p.aspectRatio ? prev : { ...prev, [p.userId]: p.aspectRatio }))

    const listen = (c: ZoomClient, on: boolean) => {
      const m = (on ? c.on.bind(c) : c.off.bind(c)) as (event: string, cb: (...args: never[]) => void) => void
      m('user-added', onUsers)
      m('user-updated', onUsers)
      m('user-removed', onUsers)
      m('peer-video-state-change', onUsers)
      m('connection-change', onConnection)
      m('active-share-change', onShare)
      m('peer-share-state-change', onPeerShare)
      m('passively-stop-share', onPassiveStop)
      m('active-speaker', onSpeaker)
      m('current-audio-change', onAudio)
      m('video-capturing-change', onCapture)
      m('device-change', refreshDevices)
      m('auto-play-audio-failed', onAutoplay)
      m('video-aspect-ratio-change', onAspect)
    }

    const attempt = (async () => {
      await teardown
      if (cancelled) return
      const c = ZoomVideo.createClient()
      client = c
      clientRef.current = c
      listen(c, true)
      try {
        // No COOP/COEP by default (next.config.ts): without SharedArrayBuffer,
        // patchJsMedia and enforceMultipleVideos are Zoom's documented path.
        callbacks.current.onStage?.('init_start')
        await within(
          c.init('en-US', 'Global', {
            patchJsMedia: true,
            leaveOnPageUnload: true,
            stayAwake: true,
            ...(multi && !crossOriginIsolatedNow() ? { enforceMultipleVideos: true } : {}),
          }),
          INIT_TIMEOUT_MS,
          'init',
        )
        callbacks.current.onStage?.('init_ok')
        if (cancelled) return
        callbacks.current.onStage?.('join_start')
        await within(c.join(topic, token, userName, passcode), JOIN_TIMEOUT_MS, 'join')
        callbacks.current.onStage?.('join_ok')
        joined = true
        if (cancelled) return
        const s = c.getMediaStream()
        setStatus('connected')
        refreshPeople()
        callbacks.current.onJoined()
        try {
          await s.startAudio({ mute: !prefs.audioOn, ...(prefs.micId ? { microphoneId: prefs.micId } : {}) })
          setMicOn(prefs.audioOn)
        } catch (err) {
          console.error('[call] microphone could not start:', err)
          setMicOn(false)
          setNotice('mic')
        }
        if (prefs.videoOn) {
          try {
            await s.startVideo(captureOptions(prefs.cameraId, 'user'))
            setCamOn(true)
          } catch (err) {
            console.error('[call] camera could not start:', err)
            setCamOn(false)
            setNotice('camera')
          }
        }
        refreshDevices()
        refreshPeople()
        const share = s.getActiveShareUserId()
        if (share) setRemoteShareId(share)
        setReady(true)
        if (ensureRecording) recordingTimer = setTimeout(() => void ensureCloudRecording(c, () => cancelled || endedRef.current), RECORDING_CHECK_MS)
      } catch (err) {
        if (cancelled) return
        console.error('[call] could not join the video session:', err)
        const timedOut = errDetail(err).startsWith('join_timeout')
        callbacks.current.onStage?.(timedOut ? 'timeout' : 'failed', errCode(err), errDetail(err))
        callbacks.current.onFailed(err)
      }
    })()

    return () => {
      cancelled = true
      if (recordingTimer) clearTimeout(recordingTimer)
      // A leaked session keeps the camera and microphone on and keeps billing
      // participant-minutes: always leave and destroy.
      teardown = (async () => {
        await Promise.race([attempt.catch(() => {}), new Promise((r) => setTimeout(r, 3000))])
        const c = client
        if (!c) return
        listen(c, false)
        try {
          if (joined) await c.leave()
        } catch {
          /* already gone */
        }
        try {
          ZoomVideo.destroyClient()
        } catch {
          /* nothing to destroy */
        }
      })()
      clientRef.current = null
    }
    // Mounted once per token: the room renders the call only after a fresh token.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token])

  const toggleMic = useCallback(async () => {
    const s = clientRef.current?.getMediaStream()
    if (!s) return
    try {
      if (micOn) await s.muteAudio()
      else await s.unmuteAudio()
      setMicOn(!micOn)
      setNotice(null)
    } catch (err) {
      console.error('[call] microphone toggle failed:', err)
      setNotice('mic')
    }
  }, [micOn])

  const toggleCam = useCallback(async () => {
    const s = clientRef.current?.getMediaStream()
    if (!s) return
    try {
      if (camOn) await s.stopVideo()
      else await s.startVideo(captureOptions(devices?.activeCamera ?? null, facing))
      setCamOn(!camOn)
      setNotice(null)
    } catch (err) {
      console.error('[call] camera toggle failed:', err)
      setNotice('camera')
    }
  }, [camOn, devices, facing])

  const flipCamera = useCallback(
    async (next: Facing) => {
      setFacing(next)
      const s = clientRef.current?.getMediaStream()
      if (!s || !camOn) return
      try {
        await s.switchCamera(next === 'environment' ? MobileVideoFacingMode.Environment : MobileVideoFacingMode.User)
      } catch (err) {
        console.error('[call] could not switch camera:', err)
        setNotice('camera')
      }
    },
    [camOn],
  )

  const toggleShare = useCallback(
    async (target: HTMLVideoElement | HTMLCanvasElement | null) => {
      const s = clientRef.current?.getMediaStream()
      if (!s) return
      try {
        if (sharing) {
          await s.stopShareScreen()
          setSharing(false)
        } else if (target) {
          await s.startShareScreen(target)
          console.info('[call] screen share started into a', target.tagName.toLowerCase())
          setSharing(true)
        }
        setNotice(null)
      } catch (err) {
        // Zoom reports a closed picker and a browser/OS refusal alike (6200):
        // the notice covers both and says where the permission lives.
        const reason = (err as { reason?: string })?.reason ?? ''
        const code = (err as { errorCode?: number })?.errorCode
        const refused = code === 6200 || code === 6201 || /cancel|den(y|ied)|permission/i.test(reason)
        setNotice(refused ? 'shareBlocked' : 'share')
        console.warn('[call] screen share failed:', err)
        setSharing(false)
      }
    },
    [sharing],
  )

  const switchDevice = useCallback(
    async (kind: 'camera' | 'mic' | 'speaker', deviceId: string) => {
      const s = clientRef.current?.getMediaStream()
      if (!s) return
      try {
        if (kind === 'camera') await s.switchCamera(deviceId)
        else if (kind === 'mic') await s.switchMicrophone(deviceId)
        else await s.switchSpeaker(deviceId)
      } catch (err) {
        console.error(`[call] could not switch ${kind}:`, err)
        setNotice(kind === 'speaker' ? 'mic' : kind)
      }
      refreshDevices()
    },
    [refreshDevices],
  )

  const leave = useCallback(async (endForAll = false) => {
    endedRef.current = true
    try {
      await clientRef.current?.leave(endForAll)
    } catch {
      /* already gone */
    }
    setStatus('ended')
    callbacks.current.onEnded()
  }, [])

  const attachVideo = useCallback((userId: PeerId, into: HTMLElement, size: 'high' | 'low') => {
    const s = clientRef.current?.getMediaStream()
    if (!s) return () => {}
    let el: VideoPlayer | null = null
    let gone = false
    void s
      .attachVideo(Number(userId), size === 'high' ? VideoQuality.Video_720P : VideoQuality.Video_360P)
      .then((v) => {
        if (!isPlayer(v)) return
        if (gone) {
          void s.detachVideo(Number(userId), v).catch(() => {})
          return
        }
        el = v
        into.appendChild(v as unknown as Node)
      })
      .catch((err: unknown) => console.warn('[call] could not show a video:', err))
    return () => {
      gone = true
      if (el) {
        void s.detachVideo(Number(userId), el).catch(() => {})
        ;(el as unknown as HTMLElement).remove()
      }
    }
  }, [])

  const attachShare = useCallback((userId: PeerId, into: HTMLElement) => {
    const s = clientRef.current?.getMediaStream()
    if (!s) return () => {}
    let el: VideoPlayer | null = null
    let gone = false
    void s
      .attachShareView(Number(userId))
      .then((v) => {
        if (!isPlayer(v)) return
        if (gone) {
          void s.detachShareView(Number(userId), v).catch(() => {})
          return
        }
        el = v
        into.appendChild(v as unknown as Node)
        console.info('[call] showing the shared screen of', userId)
      })
      .catch((err: unknown) => console.warn('[call] could not show the shared screen:', err))
    return () => {
      gone = true
      if (el) {
        void s.detachShareView(Number(userId), el).catch(() => {})
        ;(el as unknown as HTMLElement).remove()
      }
    }
  }, [])

  return {
    kind: 'zoom',
    ready,
    status,
    self,
    peers,
    peerSeen,
    micOn,
    camOn,
    sharing,
    remoteShareId,
    speakingId,
    devices,
    notice,
    soundBlocked,
    aspects,
    facing,
    mobile: isMobileDevice(),
    canEndForAll: isHostNow,
    dismissNotice: () => setNotice(null),
    dismissSoundBlocked: () => setSoundBlocked(false),
    toggleMic,
    toggleCam,
    toggleShare,
    shareWithVideoElement: () => clientRef.current?.getMediaStream().isStartShareScreenWithVideoElement() ?? true,
    switchDevice,
    refreshDevices,
    flipCamera,
    leave,
    attachVideo,
    attachShare,
  }
}
