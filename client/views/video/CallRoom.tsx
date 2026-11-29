'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import dynamic from 'next/dynamic'
import { useSearchParams } from 'next/navigation'
import { Loader2 } from 'lucide-react'
import { callLocales, type Locale } from '@/lib/video/copy'
import { usingMockVideo } from '@/lib/video/device'
import type { JoinErrorKind, JoinPrefs } from '@/lib/video/callEngine'
import { CallApiError, getCallContext, getCallToken, type CallContext, type CallKind, type CallToken } from '@/lib/api/video'
import { CallShell, ClosedCard, CountdownCard, ErrorCard, LoadingCard, PostCallCard, ReadyCard } from './Lobby'
import { PreJoinCheck } from './PreJoinCheck'
import { callT } from './i18n'
import type { CallScreenProps } from './CallScreen'

/** While the engine's chunk loads (no words: the language isn't known to this loader). */
function Connecting() {
  return (
    <div role="status" aria-busy className="dark">
      <div className="flex h-svh items-center justify-center bg-ui-bg text-ui-muted">
        <Loader2 className="h-6 w-6 animate-spin" aria-hidden />
      </div>
    </div>
  )
}

/**
 * Each engine is its own client-only chunk: the Video SDK (several MB, and it
 * touches `window` when it loads) never runs during the server render, and
 * never loads for someone still in the lobby or on any other page.
 * A Teams/ACS engine would be one more entry here.
 */
const EngineScreen = usingMockVideo()
  ? dynamic<CallScreenProps>(() => import('./engines/MockCallScreen'), { ssr: false, loading: () => <Connecting /> })
  : dynamic<CallScreenProps>(() => import('./engines/ZoomCallScreen'), { ssr: false, loading: () => <Connecting /> })

type Phase = 'lobby' | 'prejoin' | 'in_call' | 'post_call'

/** How often the lobby re-reads the call (the host arriving, the window opening). */
const LOBBY_POLL_MS = 10_000

/**
 * The call page, /session/<id> and /live/<id>: FYA's MeetingRoom state machine
 * (itself from Goumbook's), in this platform's theme.
 *
 *   loading → context
 *     ├─ error (403 not yours / 404 / offline)      → ErrorCard (try again, help)
 *     ├─ cancelled / ended / elsewhere / unavailable → ClosedCard
 *     ├─ too early                                   → CountdownCard (re-checks at opensAt)
 *     └─ open                                        → ReadyCard
 *                                                       → PreJoinCheck → InCall → PostCall
 *
 * Unlike Goumbook's and FYA's, there is no "waiting for the mentor" gate:
 * Zoom's docs say participants can join before the host
 * (https://developers.zoom.us/docs/video-sdk/auth/), so the lobby only says
 * whether the mentor is there yet. The lobby is derived from the context each
 * time it is fetched, so a hard refresh lands in the right place.
 */
export function CallRoom({ kind, id }: { kind: CallKind; id: string }) {
  const params = useSearchParams()
  const q = params?.get('lang')
  const support = params?.get('support') === '1'
  const [context, setContext] = useState<CallContext | null>(null)
  const [loadError, setLoadError] = useState<{ status: number; code: string } | null>(null)
  const [phase, setPhase] = useState<Phase>('lobby')
  const [token, setToken] = useState<CallToken | null>(null)
  const [prefs, setPrefs] = useState<JoinPrefs | null>(null)
  const [joining, setJoining] = useState(false)
  const [joinError, setJoinError] = useState<string | null>(null)
  const [endedBy, setEndedBy] = useState<'time' | null>(null)
  const requestId = useRef(0)

  // ?lang=, else the account's language, when the call screens have words for it (this platform: English).
  const wanted = q === 'ar' || q === 'en' ? q : (context?.language ?? 'en')
  const lang: Locale = callLocales.includes(wanted) ? wanted : 'en'
  const t = callT(lang)

  const refresh = useCallback(async () => {
    requestId.current += 1
    const n = requestId.current
    try {
      const next = await getCallContext(kind, id, support)
      if (n !== requestId.current) return
      setContext(next)
      setLoadError(null)
    } catch (err) {
      if (n !== requestId.current) return
      setLoadError(err instanceof CallApiError ? { status: err.status, code: err.code } : { status: 500, code: 'ERROR' })
    }
  }, [kind, id, support])

  useEffect(() => {
    void refresh()
  }, [refresh])

  // While in the lobby, keep the state fresh (the host arriving, a cancellation).
  useEffect(() => {
    if (phase !== 'lobby' || !context || context.state !== 'open') return
    const timer = window.setInterval(() => void refresh(), LOBBY_POLL_MS)
    return () => window.clearInterval(timer)
  }, [phase, context, refresh])

  const join = async (release: () => void, chosen: JoinPrefs) => {
    setJoining(true)
    setJoinError(null)
    try {
      const minted = await getCallToken(kind, id, support)
      release()
      setPrefs(chosen)
      setToken(minted)
      setPhase('in_call')
    } catch (err) {
      if (err instanceof CallApiError && ['TOO_EARLY', 'CALL_ENDED', 'SESSION_CANCELLED', 'NOT_IN_PLATFORM', 'VIDEO_NOT_CONFIGURED'].includes(err.code)) {
        release()
        setPhase('lobby')
        await refresh()
      } else if (err instanceof CallApiError && err.status === 0) {
        setJoinError(t.joinFailed.network)
      } else if (err instanceof CallApiError && err.status === 429) {
        setJoinError(err.message)
      } else {
        setJoinError(err instanceof CallApiError && err.status < 500 ? err.message : t.joinFailed.unknown)
      }
    } finally {
      setJoining(false)
    }
  }

  const closed = useCallback((reason?: 'time') => {
    setToken(null)
    setEndedBy(reason ?? null)
    setPhase('post_call')
    void refresh()
  }, [refresh])

  const failed = (k: JoinErrorKind) => {
    setToken(null)
    setJoinError(t.joinFailed[k])
    setPhase('prejoin')
  }

  if (phase === 'in_call' && context && token && prefs) {
    return <EngineScreen t={t} lang={lang} kind={kind} context={context} token={token} prefs={prefs} onClosed={closed} onFailed={failed} />
  }

  if (loadError) {
    return (
      <CallShell t={t} lang={lang}>
        <ErrorCard t={t} status={loadError.status} code={loadError.code} onRetry={() => void refresh()} back={kind === 'events' ? '/dashboard/events' : '/dashboard'} />
      </CallShell>
    )
  }
  if (!context) {
    return (
      <CallShell t={t} lang={lang}>
        <LoadingCard t={t} />
      </CallShell>
    )
  }

  if (phase === 'prejoin' && context.state === 'open') {
    return (
      <CallShell t={t} lang={lang} context={context}>
        <PreJoinCheck t={t} recorded={context.recorded} joining={joining} joinError={joinError} onCancel={() => setPhase('lobby')} onJoin={(release, chosen) => void join(release, chosen)} />
      </CallShell>
    )
  }

  if (phase === 'post_call') {
    return (
      <CallShell t={t} lang={lang} context={context}>
        <PostCallCard t={t} context={context} timeUp={endedBy === 'time'} onRejoin={context.state === 'open' && endedBy !== 'time' ? () => setPhase('lobby') : undefined} />
      </CallShell>
    )
  }

  return (
    <CallShell t={t} lang={lang} context={context}>
      {context.state === 'too_early' ? (
        <CountdownCard t={t} lang={lang} context={context} onOpen={() => void refresh()} />
      ) : context.state === 'open' ? (
        <ReadyCard
          t={t}
          context={context}
          onContinue={() => {
            setJoinError(null)
            setPhase('prejoin')
          }}
        />
      ) : (
        <ClosedCard t={t} context={context} />
      )}
    </CallShell>
  )
}
