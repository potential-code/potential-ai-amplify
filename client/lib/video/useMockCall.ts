'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { isMobileDevice } from './device'
import { DEFAULT_ASPECT, PORTRAIT_PHONE_ASPECT } from './fit'
import type { CallEngine, CallNotice, CallPeer, CallStatus, EngineParams, Facing, PeerId } from './callEngine'

/**
 * A call engine with no network, for screenshots and local checks
 * (NEXT_PUBLIC_VIDEO_SDK_MOCK=1). The other people are drawn on a canvas in
 * the theme's brand colour, each at a real camera shape (a laptop's 16:9, a
 * phone's portrait 3:4) reported the way Zoom reports it; this browser's own
 * camera is real. Same contract as useZoomCall, so the screen can't tell the
 * difference. It also carries Zoom's own container rule (see fit.ts), so a
 * tile that would collapse under Zoom collapses here too.
 *
 * Scenarios, from the page's query string (mock only):
 *   mockPeople=N    how many others are in the call (events default 5, sessions 1)
 *   mockShare=1     the first other person is sharing their screen
 *   mockAway=1      nobody else has joined yet
 */
const SAMPLE_NAMES = ['Maha Mentor', 'Omar S.', 'Lina K.', 'Yousef A.', 'Sara M.', 'Huda R.', 'Karim T.', 'Noor B.']
/** The others' camera shapes, in turn: a laptop, a phone held upright, a webcam, a laptop. */
const SAMPLE_ASPECTS = [16 / 9, PORTRAIT_PHONE_ASPECT, 4 / 3, 16 / 9]
const SELF_ID = 1

function scenario(): { people: number | null; share: boolean; away: boolean } {
  const q = typeof window === 'undefined' ? new URLSearchParams() : new URLSearchParams(window.location.search)
  const raw = q.get('mockPeople')
  const n = raw === null || raw === '' ? NaN : Number(raw)
  return { people: Number.isInteger(n) && n >= 0 ? Math.min(n, SAMPLE_NAMES.length) : null, share: q.get('mockShare') === '1', away: q.get('mockAway') === '1' }
}

/** Zoom's stylesheet rule that collapsed FYA's tiles (FYA 94eedb0d), so the mock is as strict as the SDK. */
function zoomContainerRule(): void {
  if (typeof document === 'undefined' || document.getElementById('mock-zoom-rule')) return
  const style = document.createElement('style')
  style.id = 'mock-zoom-rule'
  style.textContent = 'video-player-container{position:relative}'
  document.head.appendChild(style)
}

export function useMockCall(params: EngineParams): CallEngine {
  const { prefs } = params
  const [sc] = useState(scenario)
  const [status, setStatus] = useState<CallStatus>('connecting')
  const [micOn, setMicOn] = useState(prefs.audioOn)
  const [camOn, setCamOn] = useState(prefs.videoOn)
  const [sharing, setSharing] = useState(false)
  const [notice, setNotice] = useState<CallNotice>(null)
  const [facing, setFacing] = useState<Facing>('user')
  const [selfAspect, setSelfAspect] = useState<number | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  // An event fills the grid with sample people; a session has the one other person.
  const count = sc.away ? 0 : (sc.people ?? (params.multi ? 5 : 1))
  const names = params.multi || !params.mockPeers?.length ? SAMPLE_NAMES.slice(0, count) : params.mockPeers.slice(0, count)
  const peers: CallPeer[] =
    status === 'connected' ? names.map((name, i) => ({ userId: 1000 + i, name, videoOn: i % 3 !== 2, muted: i % 2 === 1, isHost: !params.mockHost && i === 0 })) : []
  const self: CallPeer | null = status === 'connected' ? { userId: SELF_ID, name: params.userName, videoOn: camOn, muted: !micOn, isHost: !!params.mockHost } : null
  const aspects: Record<string, number> = {}
  peers.forEach((p, i) => (aspects[String(p.userId)] = SAMPLE_ASPECTS[i % SAMPLE_ASPECTS.length]!))
  if (selfAspect) aspects[String(SELF_ID)] = selfAspect

  const callbacks = useRef(params)
  useEffect(() => {
    callbacks.current = params
  })

  useEffect(() => {
    zoomContainerRule()
    const t = setTimeout(() => {
      setStatus('connected')
      callbacks.current.onJoined()
    }, 400)
    return () => clearTimeout(t)
  }, [])

  // This browser's camera, while it is on. Its real shape is reported as Zoom
  // reports yours (originalRatio), a little after the camera starts.
  useEffect(() => {
    if (!camOn || status !== 'connected') return
    let stopped = false
    navigator.mediaDevices
      ?.getUserMedia({ video: prefs.cameraId ? { deviceId: { exact: prefs.cameraId } } : { facingMode: facing }, audio: false })
      .then((s) => {
        if (stopped) {
          s.getTracks().forEach((t) => t.stop())
          return
        }
        streamRef.current = s
        const { width, height } = s.getVideoTracks()[0]?.getSettings() ?? {}
        if (width && height) setTimeout(() => !stopped && setSelfAspect(width / height), 600)
      })
      .catch(() => setNotice('camera'))
    return () => {
      stopped = true
      streamRef.current?.getTracks().forEach((t) => t.stop())
      streamRef.current = null
    }
  }, [camOn, status, prefs.cameraId, facing])

  const attachVideo = useCallback((userId: PeerId, into: HTMLElement) => {
    if (userId === SELF_ID) {
      const v = document.createElement('video')
      v.autoplay = true
      v.muted = true
      v.playsInline = true
      v.style.cssText = 'width:100%;height:100%;object-fit:cover;transform:scaleX(-1);display:block'
      const tick = setInterval(() => {
        if (streamRef.current && v.srcObject !== streamRef.current) v.srcObject = streamRef.current
      }, 200)
      into.appendChild(v)
      return () => {
        clearInterval(tick)
        v.remove()
      }
    }
    const i = Number(userId) - 1000
    return paint(into, String(userId), SAMPLE_ASPECTS[((i % SAMPLE_ASPECTS.length) + SAMPLE_ASPECTS.length) % SAMPLE_ASPECTS.length] ?? DEFAULT_ASPECT)
  }, [])

  const attachShare = useCallback((_userId: PeerId, into: HTMLElement) => paint(into, 'share', 16 / 10, 'Shared screen'), [])

  const shareStop = useRef<(() => void) | null>(null)
  const toggleShare = useCallback(async (target: HTMLVideoElement | HTMLCanvasElement | null) => {
    if (shareStop.current) {
      shareStop.current()
      shareStop.current = null
      setSharing(false)
      return
    }
    // Your outgoing share, drawn into the element the screen hands over.
    if (target instanceof HTMLVideoElement) {
      const host = document.createElement('div')
      host.style.cssText = 'position:fixed;left:-9999px;top:0;width:320px;height:200px'
      document.body.appendChild(host)
      const stopPaint = paint(host, 'mine', 16 / 10, 'Your screen')
      const canvas = host.querySelector('canvas')
      const stream = (canvas as HTMLCanvasElement & { captureStream?: (fps?: number) => MediaStream })?.captureStream?.(10) ?? null
      target.srcObject = stream
      void target.play().catch(() => {})
      shareStop.current = () => {
        target.srcObject = null
        stream?.getTracks().forEach((t) => t.stop())
        stopPaint()
        host.remove()
      }
    } else {
      shareStop.current = () => {}
    }
    setSharing(true)
  }, [])

  return {
    kind: 'mock',
    ready: status === 'connected',
    status,
    self,
    peers,
    peerSeen: status === 'connected' && peers.length > 0,
    micOn,
    camOn,
    sharing,
    remoteShareId: sc.share && peers[0] ? peers[0].userId : null,
    speakingId: peers[0]?.userId ?? null,
    devices: {
      cameras: [
        { deviceId: 'cam-1', label: 'FaceTime HD Camera' },
        { deviceId: 'cam-2', label: 'USB Camera' },
      ],
      mics: [{ deviceId: 'mic-1', label: 'MacBook Microphone' }],
      speakers: [{ deviceId: 'spk-1', label: 'MacBook Speakers' }],
      activeCamera: 'cam-1',
      activeMic: 'mic-1',
      activeSpeaker: 'spk-1',
    },
    notice,
    soundBlocked: false,
    aspects,
    facing,
    mobile: isMobileDevice(),
    canEndForAll: !!params.mockHost,
    dismissNotice: () => setNotice(null),
    dismissSoundBlocked: () => {},
    toggleMic: async () => setMicOn((v) => !v),
    toggleCam: async () => setCamOn((v) => !v),
    toggleShare,
    shareWithVideoElement: () => true,
    switchDevice: async () => {},
    refreshDevices: () => {},
    flipCamera: async (f) => setFacing(f),
    leave: async () => {
      shareStop.current?.()
      setStatus('ended')
      callbacks.current.onEnded()
    },
    attachVideo,
    attachShare,
  }
}

/** A moving gradient in the theme's own brand colour, standing in for a camera of the given shape. */
function paint(into: HTMLElement, seed: string, aspect: number, label?: string): () => void {
  const canvas = document.createElement('canvas')
  const w = aspect >= 1 ? 640 : Math.round(480 * aspect)
  const h = aspect >= 1 ? Math.round(640 / aspect) : 480
  canvas.width = w
  canvas.height = h
  canvas.style.cssText = 'width:100%;height:100%;object-fit:cover;display:block'
  canvas.dataset.mockAspect = String(aspect)
  into.appendChild(canvas)
  const ctx = canvas.getContext('2d')
  const css = getComputedStyle(into)
  const brand = css.getPropertyValue('--ui-brand').trim() || '#5b54a6'
  const surface = css.getPropertyValue('--ui-surface-2').trim() || '#222228'
  let frame = 0
  let raf = 0
  const offset = [...seed].reduce((n, ch) => n + ch.charCodeAt(0), 0)
  const draw = () => {
    if (!ctx) return
    frame++
    const t = (frame + offset * 7) / 90
    const g = ctx.createLinearGradient(0, 0, w * (0.5 + 0.5 * Math.sin(t)), h)
    g.addColorStop(0, surface)
    g.addColorStop(1, brand)
    ctx.fillStyle = g
    ctx.fillRect(0, 0, w, h)
    // A head and shoulders, so a squashed or cropped picture is obvious.
    const r = Math.min(w, h) * 0.18
    ctx.globalAlpha = 0.4
    ctx.fillStyle = surface
    ctx.beginPath()
    ctx.arc(w / 2 + r * 0.4 * Math.sin(t * 1.3), h * 0.42, r, 0, Math.PI * 2)
    ctx.fill()
    ctx.beginPath()
    ctx.ellipse(w / 2 + r * 0.4 * Math.sin(t * 1.3), h * 0.42 + r * 2.6, r * 1.7, r * 1.3, 0, 0, Math.PI * 2)
    ctx.fill()
    ctx.globalAlpha = 1
    // The frame's edge: if any of it is cut off, the tile is cropping.
    ctx.strokeStyle = 'rgba(255,255,255,0.55)'
    ctx.lineWidth = 6
    ctx.strokeRect(3, 3, w - 6, h - 6)
    if (label) {
      ctx.fillStyle = 'rgba(255,255,255,0.85)'
      ctx.font = `600 ${Math.round(h / 12)}px system-ui, sans-serif`
      ctx.fillText(label, 24, h / 8)
    }
    raf = requestAnimationFrame(draw)
  }
  draw()
  return () => {
    cancelAnimationFrame(raf)
    canvas.remove()
  }
}
