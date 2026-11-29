'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { AlertTriangle, ArrowLeft, CalendarClock, CircleDot, Clock, Loader2, Lock, Video, VideoOff, WifiOff } from 'lucide-react'
import { Button, Card, btn } from '@/components/kit'
import { fill } from '@/lib/video/copy'
import { cn } from '@/lib/utils'
import { callBrand } from '@/lib/video/brand'
import { isolate } from '@/lib/video/bidi'
import type { CallContext } from '@/lib/api/video'
import type { Locale } from '@/lib/video/copy'
import type { CallT } from './i18n'

/**
 * The frame and the cards around a call (FYA's Lobby.tsx, in this platform's
 * own theme: the kit and the ui-* tokens; brand bits from lib/video/brand.ts).
 *
 * Every way out is a full page load (<a>, not next/link; FYA 17f211c5): the
 * call pages run under their own headers (camera, microphone and the Zoom
 * script policy allowed), and the dashboards must get their stricter ones back.
 */

export function formatWhen(iso: string, lang: Locale): string {
  return new Intl.DateTimeFormat(lang === 'ar' ? 'ar-u-nu-latn' : 'en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(iso))
}

export function CallShell({ t, lang, context, children }: { t: CallT; lang: Locale; context?: CallContext | null; children: ReactNode }) {
  const back = context?.backPath ?? '/dashboard'
  return (
    <div dir={lang === 'ar' ? 'rtl' : 'ltr'} lang={lang} className="flex min-h-svh flex-col bg-ui-bg text-ui-text">
      <header className="flex items-center gap-3 border-b border-ui-line bg-ui-surface px-4 py-3 sm:px-6">
        <a href={back} className={cn(btn({ variant: 'ghost', size: 'sm' }), 'min-h-11 gap-1.5')} data-testid="link-back">
          <ArrowLeft className="h-4 w-4 rtl:-scale-x-100" aria-hidden />
          <span className="max-sm:sr-only">{t.back}</span>
        </a>
        <img src={callBrand.logo.src} alt={callBrand.logo.alt} className="h-6 w-auto dark:brightness-0 dark:invert" />
        {context && (
          <div className="ms-auto min-w-0 text-end">
            <p className="truncate text-sm font-semibold" dir="auto">
              {context.kind === 'session' ? t.pageTitleSession : context.title}
            </p>
            <p className="truncate text-xs text-ui-muted" dir="auto">
              {context.kind === 'session' && context.otherName ? fill(t.with, { name: isolate(context.otherName) }) : formatWhen(context.startsAt, lang)}
            </p>
          </div>
        )}
      </header>
      <main id="main-content" className="flex flex-1 items-start justify-center px-4 py-8 sm:items-center sm:py-12">
        {children}
      </main>
      {/* Recorded or not, from the server (the admin switch); nothing is promised until the call has loaded. */}
      {context && (
        <p className={cn('flex items-center justify-center gap-1.5 pb-4 text-xs', context.recorded ? 'font-medium text-ui-danger' : 'text-ui-muted')} data-testid="shell-recorded">
          {context.recorded ? <CircleDot className="h-3.5 w-3.5" aria-hidden /> : <Lock className="h-3.5 w-3.5" aria-hidden />}
          {context.recorded ? t.recorded : t.notRecorded}
        </p>
      )}
    </div>
  )
}

export function StateCard({
  icon,
  title,
  body,
  tone = 'neutral',
  children,
  testId,
}: {
  icon: ReactNode
  title: string
  body?: ReactNode
  tone?: 'neutral' | 'brand' | 'danger'
  children?: ReactNode
  testId?: string
}) {
  return (
    <Card className="w-full max-w-lg p-6 shadow-ui sm:p-8" data-testid={testId}>
      <div
        className={cn(
          'mb-4 grid h-12 w-12 place-items-center rounded-full',
          tone === 'brand' && 'bg-ui-brand-soft text-ui-brand-text',
          tone === 'danger' && 'bg-ui-danger-soft text-ui-danger',
          tone === 'neutral' && 'bg-ui-surface-2 text-ui-muted',
        )}
        aria-hidden
      >
        {icon}
      </div>
      <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
      {body && <div className="mt-2 text-sm leading-relaxed text-ui-muted">{body}</div>}
      {children && <div className="mt-6">{children}</div>}
    </Card>
  )
}

export function LoadingCard({ t }: { t: CallT }) {
  return (
    <div role="status" className="flex items-center gap-2 text-sm text-ui-muted">
      <Loader2 className="h-5 w-5 animate-spin" aria-hidden />
      {t.loading}
    </div>
  )
}

/** "This call is recorded": shown only when it is (the admin setting), before and during the call. */
export function RecordedNotice({ t, className }: { t: CallT; className?: string }) {
  return (
    <p role="note" data-testid="recorded-notice" className={cn('flex items-center gap-2 rounded-[10px] bg-ui-danger-soft px-3 py-2 text-[13px] font-medium text-ui-danger', className)}>
      <CircleDot className="h-4 w-4 shrink-0" aria-hidden />
      {t.recordedBody}
    </p>
  )
}

export function HelpList({ t }: { t: CallT }) {
  return (
    <details className="mt-4 rounded-[10px] border border-ui-line bg-ui-surface-2 px-4 py-3 text-sm">
      <summary className="cursor-pointer font-medium text-ui-text">{t.helpTitle}</summary>
      <ul className="mt-2 list-disc space-y-1 ps-5 text-ui-muted">
        {t.helpItems.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </details>
  )
}

export function ErrorCard({ t, status, code, onRetry, back }: { t: CallT; status?: number; code?: string; onRetry: () => void; back: string }) {
  const kind = status === 403 ? 'forbidden' : status === 404 ? 'notFound' : status === 0 ? 'offline' : 'error'
  const title = { forbidden: t.forbiddenTitle, notFound: t.notFoundTitle, offline: t.offlineTitle, error: t.errorTitle }[kind]
  const body = { forbidden: t.forbiddenBody, notFound: t.notFoundBody, offline: t.offlineBody, error: t.errorBody }[kind]
  return (
    <StateCard testId="card-call-error" tone="danger" icon={kind === 'offline' ? <WifiOff className="h-6 w-6" /> : kind === 'forbidden' ? <Lock className="h-6 w-6" /> : <AlertTriangle className="h-6 w-6" />} title={title} body={<p>{body}{code && kind === 'error' ? ` (${code})` : ''}</p>}>
      <div className="flex flex-wrap gap-2">
        {kind !== 'forbidden' && kind !== 'notFound' && <Button onClick={onRetry}>{t.tryAgain}</Button>}
        <a href={back} className={btn({ variant: 'secondary' })}>{t.goToDashboard}</a>
      </div>
      {kind !== 'notFound' && <HelpList t={t} />}
    </StateCard>
  )
}

function useCountdown(target: string) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [])
  const left = Math.max(0, new Date(target).getTime() - now)
  const s = Math.floor(left / 1000)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  return { left, clock: h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}` }
}

/** Too early: counts down to the moment the room opens, then asks the server again. */
export function CountdownCard({ t, lang, context, onOpen }: { t: CallT; lang: Locale; context: CallContext; onOpen: () => void }) {
  const { left, clock } = useCountdown(context.opensAt)
  useEffect(() => {
    if (left === 0) onOpen()
  }, [left, onOpen])
  return (
    <StateCard testId="card-too-early" tone="brand" icon={<CalendarClock className="h-6 w-6" />} title={t.tooEarlyTitle} body={<p>{fill(t.tooEarlyBody, { time: formatWhen(context.opensAt, lang) })}</p>}>
      <p className="text-xs font-semibold uppercase tracking-wide text-ui-muted">{t.opensIn}</p>
      <p className="mt-1 text-3xl font-semibold tabular-nums" dir="ltr">
        {clock}
      </p>
      {context.recorded && <RecordedNotice t={t} className="mt-4" />}
    </StateCard>
  )
}

export function ClosedCard({ t, context }: { t: CallT; context: CallContext }) {
  const brand = { brand: callBrand.name }
  const map = {
    ended: { title: t.endedTitle, body: t.endedBody, icon: <Clock className="h-6 w-6" /> },
    cancelled: { title: t.cancelledTitle, body: t.cancelledBody, icon: <VideoOff className="h-6 w-6" /> },
    elsewhere: { title: fill(t.elsewhereTitle, brand), body: t.elsewhereBody, icon: <Video className="h-6 w-6" /> },
    unavailable: { title: fill(t.unavailableTitle, brand), body: t.unavailableBody, icon: <VideoOff className="h-6 w-6" /> },
  } as const
  const m = map[context.state as keyof typeof map] ?? map.ended
  return (
    <StateCard testId={`card-${context.state}`} icon={m.icon} title={m.title} body={<p>{m.body}</p>}>
      <a href={context.backPath} className={btn({ variant: 'secondary' })}>{t.goToDashboard}</a>
    </StateCard>
  )
}

export function ReadyCard({ t, context, onContinue }: { t: CallT; context: CallContext; onContinue: () => void }) {
  const name = isolate(context.otherName)
  const body =
    context.kind === 'event' ? t.readyBodyEvent : context.role === 'host' ? fill(t.readyBodyHost, { name }) : fill(t.readyBodyGuest, { name })
  return (
    <StateCard testId="card-ready" tone="brand" icon={<Video className="h-6 w-6" />} title={t.readyTitle} body={<p>{body}</p>}>
      <div className="flex flex-col gap-3">
        {context.role === 'support' && <p className="rounded-[10px] bg-ui-surface-2 px-3 py-2 text-[13px] text-ui-text">{fill(t.support, { brand: callBrand.name })}</p>}
        {context.kind === 'session' && context.role === 'participant' && name && (
          // Informational only: Zoom lets a participant join before the host.
          <p className="text-[13px] text-ui-muted" role="status">
            {fill(context.hostPresent ? t.hostHere : t.hostNotYet, { name })}
          </p>
        )}
        {context.recorded && <RecordedNotice t={t} />}
        <Button size="lg" onClick={onContinue} className="w-full sm:w-auto">
          {t.continue}
        </Button>
        <p className="text-[13px] text-ui-muted">{fill(t.inBrowser, { brand: callBrand.name })}</p>
      </div>
    </StateCard>
  )
}

/** After the call. `timeUp`: the call ended for everyone at its hard end (lib/video/timing.ts). */
export function PostCallCard({ t, context, timeUp, onRejoin }: { t: CallT; context: CallContext; timeUp?: boolean; onRejoin?: () => void }) {
  return (
    <StateCard
      testId={timeUp ? 'card-post-call-time-up' : 'card-post-call'}
      icon={timeUp ? <Clock className="h-6 w-6" /> : <Video className="h-6 w-6" />}
      title={timeUp ? t.postTimeUpTitle : t.postTitle}
      body={timeUp ? <p>{t.postTimeUpBody}</p> : onRejoin ? <p>{t.postBody}</p> : undefined}
    >
      <div className="flex flex-wrap gap-2">
        {onRejoin && <Button onClick={onRejoin}>{t.rejoin}</Button>}
        <a href={context.backPath} className={btn({ variant: 'secondary' })}>{t.goToDashboard}</a>
      </div>
    </StateCard>
  )
}
