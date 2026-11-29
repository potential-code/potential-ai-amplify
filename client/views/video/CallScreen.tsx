'use client'

import { useCallback, useEffect, useRef } from 'react'
import { InCall } from './InCall'
import { joinErrorKind, type CallEngine, type EngineParams, type JoinErrorKind } from '@/lib/video/callEngine'
import { sendCallBeacon, sendCallDiag, type CallContext, type CallKind, type CallToken } from '@/lib/api/video'
import type { Locale } from '@/lib/video/copy'
import type { CallT } from './i18n'

/** How often the page tells the server the person is still in the call (attendance). */
const HEARTBEAT_MS = 30_000

export interface CallScreenProps {
  t: CallT
  lang: Locale
  kind: CallKind
  context: CallContext
  token: CallToken
  prefs: EngineParams['prefs']
  /** `time`: the page left because the call's time was up (its hard end). */
  onClosed: (reason?: 'time') => void
  onFailed: (kind: JoinErrorKind) => void
}

/**
 * Binds one engine hook to the call screen and reports attendance: "joined"
 * once the engine is in, a heartbeat every 30 s, "left" on leave or when the
 * tab closes. Each engine gets its own wrapper (engines/*.tsx) and its own
 * chunk, so the Zoom SDK never loads for the mock, nor a future Teams engine
 * for Zoom.
 */
export function CallScreen({ useEngine, ...p }: CallScreenProps & { useEngine: (params: EngineParams) => CallEngine }) {
  const { kind, context, token } = p
  const timeUp = useRef(false)
  const onHardEnd = useCallback(() => {
    timeUp.current = true
  }, [])
  const engine = useEngine({
    token: token.token,
    topic: token.topic,
    passcode: token.passcode,
    userName: token.userName,
    prefs: p.prefs,
    language: p.lang,
    multi: context.kind === 'event',
    ensureRecording: token.recorded && token.role === 'host',
    mockPeers: context.otherName ? [context.otherName] : undefined,
    mockHost: token.role === 'host',
    onJoined: () => sendCallBeacon(kind, context.id, 'joined'),
    onEnded: () => {
      sendCallBeacon(kind, context.id, 'left')
      p.onClosed(timeUp.current ? 'time' : undefined)
    },
    onFailed: (err) => p.onFailed(joinErrorKind(err)),
    onStage: (stage, code, detail) => sendCallDiag(kind, context.id, stage, code, detail),
  })

  useEffect(() => {
    if (!engine.ready) return
    const beat = window.setInterval(() => sendCallBeacon(kind, context.id, 'heartbeat'), HEARTBEAT_MS)
    const unload = () => sendCallBeacon(kind, context.id, 'left')
    window.addEventListener('pagehide', unload)
    return () => {
      window.clearInterval(beat)
      window.removeEventListener('pagehide', unload)
    }
  }, [engine.ready, kind, context.id])

  return <InCall t={p.t} lang={p.lang} context={context} recorded={token.recorded} engine={engine} onHardEnd={onHardEnd} />
}
