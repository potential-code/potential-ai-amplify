'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

export type PreflightStatus = 'checking' | 'granted' | 'partial' | 'denied' | 'unsupported'

interface DeviceOption {
  deviceId: string
  label: string
}

interface MediaPreflightState {
  status: PreflightStatus
  stream: MediaStream | null
  cameras: DeviceOption[]
  microphones: DeviceOption[]
  selectedCameraId: string | null
  selectedMicId: string | null
  videoEnabled: boolean
  audioEnabled: boolean
  /** 0–100 */
  micLevel: number
  errorName: string | null
}

/**
 * Camera and microphone permission and preview, in the browser only, before
 * the Video SDK is touched: a denied microphone found here, with a retry, is
 * far better than one found mid-join. Ported from FYA's staging
 * useMediaPreflight.ts (itself from Goumbook). The stream is released before
 * the call joins, so the two never hold the camera at once.
 */
export function useMediaPreflight() {
  const [state, setState] = useState<MediaPreflightState>({
    status: 'checking',
    stream: null,
    cameras: [],
    microphones: [],
    selectedCameraId: null,
    selectedMicId: null,
    videoEnabled: true,
    audioEnabled: true,
    micLevel: 0,
    errorName: null,
  })
  const streamRef = useRef<MediaStream | null>(null)
  const audioCtxRef = useRef<AudioContext | null>(null)
  const rafRef = useRef<number | null>(null)

  const stopMeter = useCallback(() => {
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
    rafRef.current = null
    audioCtxRef.current?.close().catch(() => {})
    audioCtxRef.current = null
  }, [])

  const stopStream = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop())
    streamRef.current = null
    stopMeter()
  }, [stopMeter])

  const startMeter = useCallback((stream: MediaStream) => {
    const audioTrack = stream.getAudioTracks()[0]
    if (!audioTrack) return
    const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Ctor) return
    const ctx = new Ctor()
    const analyser = ctx.createAnalyser()
    analyser.fftSize = 512
    ctx.createMediaStreamSource(stream).connect(analyser)
    audioCtxRef.current = ctx
    const data = new Uint8Array(analyser.frequencyBinCount)
    const tick = () => {
      analyser.getByteTimeDomainData(data)
      let sum = 0
      for (let i = 0; i < data.length; i++) {
        const v = (data[i]! - 128) / 128
        sum += v * v
      }
      const level = Math.min(100, Math.round(Math.sqrt(sum / data.length) * 400))
      setState((prev) => (prev.micLevel === level ? prev : { ...prev, micLevel: level }))
      rafRef.current = requestAnimationFrame(tick)
    }
    rafRef.current = requestAnimationFrame(tick)
  }, [])

  const acquire = useCallback(
    async (c: { videoId?: string | null; micId?: string | null }) => {
      stopStream()
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { deviceId: c.videoId ? { exact: c.videoId } : undefined },
          audio: { deviceId: c.micId ? { exact: c.micId } : undefined },
        })
        streamRef.current = stream
        startMeter(stream)
        const devices = await navigator.mediaDevices.enumerateDevices()
        const cameras = devices.filter((d) => d.kind === 'videoinput').map((d, i) => ({ deviceId: d.deviceId, label: d.label || `Camera ${i + 1}` }))
        const microphones = devices.filter((d) => d.kind === 'audioinput').map((d, i) => ({ deviceId: d.deviceId, label: d.label || `Microphone ${i + 1}` }))
        setState((prev) => ({
          ...prev,
          status: 'granted',
          stream,
          cameras,
          microphones,
          selectedCameraId: stream.getVideoTracks()[0]?.getSettings().deviceId ?? prev.selectedCameraId,
          selectedMicId: stream.getAudioTracks()[0]?.getSettings().deviceId ?? prev.selectedMicId,
          errorName: null,
        }))
      } catch (err) {
        const name = err instanceof DOMException ? err.name : 'Error'
        if (name === 'NotAllowedError' || name === 'SecurityError') setState((prev) => ({ ...prev, status: 'denied', stream: null, errorName: name }))
        else setState((prev) => ({ ...prev, status: 'partial', stream: null, errorName: name }))
      }
    },
    [startMeter, stopStream],
  )

  useEffect(() => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setState((prev) => ({ ...prev, status: 'unsupported' }))
      return
    }
    void acquire({})
    return () => stopStream()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const selectCamera = useCallback(
    (deviceId: string) => {
      setState((prev) => ({ ...prev, selectedCameraId: deviceId }))
      void acquire({ videoId: deviceId, micId: state.selectedMicId })
    },
    [acquire, state.selectedMicId],
  )
  const selectMic = useCallback(
    (deviceId: string) => {
      setState((prev) => ({ ...prev, selectedMicId: deviceId }))
      void acquire({ videoId: state.selectedCameraId, micId: deviceId })
    },
    [acquire, state.selectedCameraId],
  )
  const toggleVideo = useCallback(() => {
    setState((prev) => {
      const next = !prev.videoEnabled
      streamRef.current?.getVideoTracks().forEach((t) => (t.enabled = next))
      return { ...prev, videoEnabled: next }
    })
  }, [])
  const toggleAudio = useCallback(() => {
    setState((prev) => {
      const next = !prev.audioEnabled
      streamRef.current?.getAudioTracks().forEach((t) => (t.enabled = next))
      return { ...prev, audioEnabled: next }
    })
  }, [])

  return { ...state, selectCamera, selectMic, toggleVideo, toggleAudio, retry: () => void acquire({}), release: stopStream }
}
