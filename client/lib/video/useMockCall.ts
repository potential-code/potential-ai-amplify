'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { isMobileDevice } from './device'
import type { CallEngine, CallNotice, CallPeer, CallStatus, EngineParams, Facing, PeerId } from './callEngine'

/**
 * A call engine with no network, for screenshots and local checks
 * (NEXT_PUBLIC_VIDEO_SDK_MOCK=1). The other people are drawn on a canvas in
 * the theme's brand colour; this browser's own camera is real. Same contract
 * as useZoomCall, so the screen can't tell the difference.
 */
export function useMockCall(params: EngineParams): CallEngine {
  const { prefs } = params
  const [status, setStatus] = useState<CallStatus>('connecting')
  const [micOn, setMicOn] = useState(prefs.audioOn)
  const [camOn, setCamOn] = useState(prefs.videoOn)
  const [sharing, setSharing] = useState(false)
  const [notice, setNotice] = useState<CallNotice>(null)
  const [facing, setFacing] = useState<Facing>('user')
  const streamRef = useRef<MediaStream | null>(null)
  // An event fills the grid with sample people; a session has the one other person.
  const names = params.multi ? ['Maha Mentor', 'Omar S.', 'Lina K.', 'Yousef A.', 'Sara M.'] : params.mockPeers?.length ? params.mockPeers : ['Guest']
  const peers: CallPeer[] =
    status === 'connected' ? names.map((name, i) => ({ userId: 1000 + i, name, videoOn: i % 3 !== 2, muted: i % 2 === 1, isHost: i === 0 })) : []
  const self: CallPeer | null = status === 'connected' ? { userId: 1, name: params.userName, videoOn: camOn, muted: !micOn, isHost: false } : null

  const callbacks = useRef(params)
  useEffect(() => {
    callbacks.current = params
  })

  useEffect(() => {
    const t = setTimeout(() => {
      setStatus('connected')
      callbacks.current.onJoined()
    }, 400)
    return () => clearTimeout(t)
  }, [])

  // This browser's camera, while it is on.
  useEffect(() => {
    if (!camOn || status !== 'connected') return
    let stopped = false
    navigator.mediaDevices
      ?.getUserMedia({ video: prefs.cameraId ? { deviceId: { exact: prefs.cameraId } } : true, audio: false })
      .then((s) => {
        if (stopped) s.getTracks().forEach((t) => t.stop())
        else streamRef.current = s
      })
      .catch(() => setNotice('camera'))
    return () => {
      stopped = true
      streamRef.current?.getTracks().forEach((t) => t.stop())
      streamRef.current = null
    }
  }, [camOn, status, prefs.cameraId])

  const attachVideo = useCallback((userId: PeerId, into: HTMLElement) => {
    if (userId === 1) {
      const v = document.createElement('video')
      v.autoplay = true
      v.muted = true
      v.playsInline = true
      v.style.cssText = 'width:100%;height:100%;object-fit:cover;transform:scaleX(-1)'
      const tick = setInterval(() => {
        if (streamRef.current && v.srcObject !== streamRef.current) v.srcObject = streamRef.current
      }, 200)
      into.appendChild(v)
      return () => {
        clearInterval(tick)
        v.remove()
      }
    }
    return paint(into, String(userId))
  }, [])

  const attachShare = useCallback((_userId: PeerId, into: HTMLElement) => paint(into, 'share'), [])

  return {
    kind: 'mock',
    ready: status === 'connected',
    status,
    self,
    peers,
    peerSeen: status === 'connected',
    micOn,
    camOn,
    sharing,
    remoteShareId: null,
    speakingId: peers[0]?.userId ?? null,
    devices: { cameras: [], mics: [], speakers: [], activeCamera: '', activeMic: '', activeSpeaker: '' },
    notice,
    soundBlocked: false,
    aspects: {},
    facing,
    mobile: isMobileDevice(),
    canEndForAll: false,
    dismissNotice: () => setNotice(null),
    dismissSoundBlocked: () => {},
    toggleMic: async () => setMicOn((v) => !v),
    toggleCam: async () => setCamOn((v) => !v),
    toggleShare: async () => setSharing((v) => !v),
    shareWithVideoElement: () => true,
    switchDevice: async () => {},
    refreshDevices: () => {},
    flipCamera: async (f) => setFacing(f),
    leave: async () => {
      setStatus('ended')
      callbacks.current.onEnded()
    },
    attachVideo,
    attachShare,
  }
}

/** A moving gradient in the theme's own brand colour, standing in for someone's camera. */
function paint(into: HTMLElement, seed: string): () => void {
  const canvas = document.createElement('canvas')
  canvas.width = 640
  canvas.height = 360
  canvas.style.cssText = 'width:100%;height:100%;object-fit:cover;display:block'
  into.appendChild(canvas)
  const ctx = canvas.getContext('2d')
  const css = getComputedStyle(into)
  const brand = css.getPropertyValue('--ui-brand').trim() || 'currentColor'
  const surface = css.getPropertyValue('--ui-surface-2').trim() || 'gray'
  let frame = 0
  let raf = 0
  const offset = [...seed].reduce((n, ch) => n + ch.charCodeAt(0), 0)
  const draw = () => {
    if (!ctx) return
    frame++
    const t = (frame + offset * 7) / 90
    const g = ctx.createLinearGradient(0, 0, 640 * (0.5 + 0.5 * Math.sin(t)), 360)
    g.addColorStop(0, surface)
    g.addColorStop(1, brand)
    ctx.fillStyle = g
    ctx.fillRect(0, 0, 640, 360)
    ctx.globalAlpha = 0.35
    ctx.fillStyle = surface
    ctx.beginPath()
    ctx.arc(320 + 40 * Math.sin(t * 1.3), 150, 70, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillRect(210 + 30 * Math.sin(t * 1.3), 230, 220, 160)
    ctx.globalAlpha = 1
    raf = requestAnimationFrame(draw)
  }
  draw()
  return () => {
    cancelAnimationFrame(raf)
    canvas.remove()
  }
}
