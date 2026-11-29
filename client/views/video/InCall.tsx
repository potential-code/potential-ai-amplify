'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { CircleDot, Clock, Loader2, Mic, MicOff, MonitorUp, PhoneOff, Settings2, Users, Video, VideoOff, Volume2, AlertTriangle, X } from 'lucide-react'
import { Avatar, Button, Field, inputClass } from '@/components/kit'
import { fill } from '@/lib/video/copy'
import { cn } from '@/lib/utils'
import { callBrand } from '@/lib/video/brand'
import { canShareScreen } from '@/lib/video/device'
import type { CallEngine, CallPeer, PeerId, VideoSize } from '@/lib/video/callEngine'
import type { CallContext } from '@/lib/api/video'
import type { Locale } from '@/lib/video/copy'
import type { CallT } from './i18n'

/**
 * The call screen (FYA's InSession.tsx, generalised): the other person (or,
 * at an event, a grid of people) fills the stage, the platform's own controls
 * sit beneath, and it reads right-to-left in Arabic. It imports no SDK: it
 * draws the engine's state and calls the engine (lib/video/callEngine.ts).
 * Colours come only from the platform's theme: the whole screen sits under
 * the theme's own `.dark` palette (app/globals.css), brand bits from
 * lib/video/brand.ts.
 */

const LAST_MINUTES = 5
/** Most video tiles drawn at once (Zoom: 25 on desktop, 9 on phones). */
const MAX_TILES_DESKTOP = 16
const MAX_TILES_MOBILE = 6

export function InCall({ t, lang, context, recorded, engine }: { t: CallT; lang: Locale; context: CallContext; recorded: boolean; engine: CallEngine }) {
  const [panel, setPanel] = useState<'devices' | 'leave' | 'people' | null>(null)
  const shareVideoRef = useRef<HTMLVideoElement>(null)
  const shareCanvasRef = useRef<HTMLCanvasElement>(null)
  const startShare = () => void engine.toggleShare(engine.shareWithVideoElement() ? shareVideoRef.current : shareCanvasRef.current)

  const isHost = context.role === 'host'
  const otherName = context.otherName ?? ''
  const showingShare = engine.remoteShareId !== null && engine.remoteShareId !== engine.self?.userId
  const sharer = engine.peers.find((p) => p.userId === engine.remoteShareId)
  const one = context.kind === 'session' && engine.peers.length <= 1
  const maxTiles = engine.mobile ? MAX_TILES_MOBILE : MAX_TILES_DESKTOP
  const selfPeer = engine.self ? { ...engine.self, videoOn: engine.camOn, muted: !engine.micOn } : null

  return (
    <div dir={lang === 'ar' ? 'rtl' : 'ltr'} lang={lang} className="dark">
      <div className="fixed inset-0 z-40 flex flex-col overflow-clip bg-ui-bg text-ui-text" data-testid="in-call">
        <header className="flex items-center gap-2.5 px-4 pt-3 sm:gap-3 sm:px-6 sm:pt-4">
          <img src={callBrand.logoOnDark.src} alt={callBrand.logoOnDark.alt} className="h-5 w-auto shrink-0 opacity-90 sm:h-6" />
          <span className="hidden h-6 w-px bg-ui-line md:block" aria-hidden />
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-sm font-semibold sm:text-base" dir="auto">
              {context.kind === 'session' ? t.pageTitleSession : context.title}
            </h1>
            <p className="truncate text-xs text-ui-muted sm:text-sm" dir="auto">
              {context.kind === 'session' ? fill(t.with, { name: otherName }) : fill(t.people, { n: engine.peers.length + 1 })}
            </p>
          </div>
          {recorded && (
            <span className="flex shrink-0 items-center gap-1.5 rounded-full bg-ui-danger-soft px-2.5 py-1 text-xs font-semibold text-ui-danger" data-testid="recorded-badge">
              <CircleDot className="h-3.5 w-3.5" aria-hidden />
              <span className="max-sm:sr-only">{t.recorded}</span>
            </span>
          )}
          <TimeLeft t={t} endsAt={context.endsAt} />
        </header>

        <div className="relative flex min-h-0 flex-1 gap-4 p-3 sm:p-5">
          <main id="main-content" className="relative min-h-0 flex-1">
            {showingShare ? (
              <div className="absolute inset-0 overflow-hidden rounded-[20px] bg-ui-surface shadow-ui">
                <ShareSlot engine={engine} userId={engine.remoteShareId!} />
                <span className="absolute start-4 top-4 rounded-full bg-ui-bg/80 px-3 py-1.5 text-xs font-semibold backdrop-blur-sm" dir="auto">
                  {fill(t.theirScreen, { name: sharer?.name ?? otherName })}
                </span>
              </div>
            ) : one ? (
              <div className="absolute inset-0 overflow-hidden rounded-[20px] bg-ui-surface shadow-ui">
                <PersonTile
                  t={t}
                  engine={engine}
                  peer={engine.peers[0] ?? null}
                  name={engine.peers[0]?.name ?? otherName}
                  size="high"
                  large
                  empty={
                    engine.status === 'connecting' ? (
                      <StageMessage spinner>{t.connecting}</StageMessage>
                    ) : !engine.peers[0] ? (
                      <StageMessage spinner={!engine.peerSeen}>{fill(engine.peerSeen ? t.otherLeft : t.waitingFor, { name: otherName })}</StageMessage>
                    ) : null
                  }
                />
              </div>
            ) : (
              <Grid t={t} engine={engine} max={maxTiles} />
            )}

            {/* Inset tiles, bottom inline-end: the speaker while a screen is shared, then you. */}
            <div className="pointer-events-none absolute bottom-3 end-3 flex flex-col items-end gap-2 sm:bottom-4 sm:end-4">
              {showingShare && sharer && (
                <InsetTile>
                  <PersonTile t={t} engine={engine} peer={sharer} name={sharer.name} size="low" />
                </InsetTile>
              )}
              {(one || showingShare) && (
                <InsetTile>
                  <PersonTile t={t} engine={engine} peer={selfPeer} name={t.you} initialsOf={context.displayName} size="low" />
                </InsetTile>
              )}
            </div>

            {engine.status === 'reconnecting' && <Banner icon={<Loader2 className="h-4 w-4 animate-spin" aria-hidden />}>{t.reconnecting}</Banner>}
            {engine.soundBlocked && (
              <Banner icon={<Volume2 className="h-4 w-4" aria-hidden />} onAction={engine.dismissSoundBlocked} actionLabel={t.soundOn}>
                {t.soundBlocked}
              </Banner>
            )}
            {engine.notice && (
              <Banner tone="danger" icon={<AlertTriangle className="h-4 w-4" aria-hidden />} onAction={engine.dismissNotice} actionLabel={t.dismiss}>
                {t.notice[engine.notice]}
              </Banner>
            )}
            <SharingCard t={t} sharing={engine.sharing} onStop={startShare} videoRef={shareVideoRef} canvasRef={shareCanvasRef} />
          </main>
          {panel === 'people' && <PeoplePanel t={t} engine={engine} selfName={context.displayName} onClose={() => setPanel(null)} />}
        </div>

        <footer className="relative z-20 flex justify-center px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:pb-5">
          {panel === 'devices' && engine.devices && (
            <Popover title={t.devicesTitle} onClose={() => setPanel(null)} closeLabel={t.dismiss}>
              <div className="grid gap-3">
                {engine.mobile ? (
                  <div role="radiogroup" aria-label={t.selectCamera} className="grid gap-1.5">
                    <span className="text-xs font-semibold uppercase tracking-wide text-ui-muted">{t.selectCamera}</span>
                    <div className="grid grid-cols-2 gap-2">
                      {(['user', 'environment'] as const).map((f) => (
                        <Button key={f} role="radio" aria-checked={engine.facing === f} variant={engine.facing === f ? 'primary' : 'secondary'} onClick={() => void engine.flipCamera(f)}>
                          {f === 'user' ? t.cameraFront : t.cameraBack}
                        </Button>
                      ))}
                    </div>
                  </div>
                ) : (
                  engine.devices.cameras.length > 0 && (
                    <DeviceSelect id="call-camera" label={t.selectCamera} value={engine.devices.activeCamera} options={engine.devices.cameras} onChange={(id) => void engine.switchDevice('camera', id)} />
                  )
                )}
                {engine.devices.mics.length > 0 && (
                  <DeviceSelect id="call-mic" label={t.selectMic} value={engine.devices.activeMic} options={engine.devices.mics} onChange={(id) => void engine.switchDevice('mic', id)} />
                )}
                {engine.devices.speakers.length > 0 && (
                  <DeviceSelect id="call-speaker" label={t.speaker} value={engine.devices.activeSpeaker} options={engine.devices.speakers} onChange={(id) => void engine.switchDevice('speaker', id)} />
                )}
              </div>
            </Popover>
          )}
          {panel === 'leave' && (
            <Popover title={isHost && engine.canEndForAll ? t.endTitle : t.leaveTitle} onClose={() => setPanel(null)} closeLabel={t.dismiss}>
              <p className="text-sm text-ui-muted">{isHost && engine.canEndForAll ? t.endBody : t.leaveBody}</p>
              <div className="mt-4 grid gap-2">
                {isHost && engine.canEndForAll ? (
                  <>
                    <Button variant="danger" onClick={() => void engine.leave(true)}>{t.endForAll}</Button>
                    <Button variant="secondary" onClick={() => void engine.leave(false)}>{t.leaveOnly}</Button>
                  </>
                ) : (
                  <Button variant="danger" data-testid="button-leave-confirm" onClick={() => void engine.leave(false)}>{t.leave}</Button>
                )}
                {/* Focus lands on the safe choice, never on ending the call. */}
                <Button variant="ghost" autoFocus onClick={() => setPanel(null)}>{t.cancel}</Button>
              </div>
            </Popover>
          )}
          <nav aria-label={t.controls} className="flex max-w-full items-end gap-0.5 rounded-[22px] border border-ui-line bg-ui-surface p-1.5 shadow-ui sm:gap-2 sm:p-2 sm:px-3">
            <Control label={t.mic} on={engine.micOn} disabled={!engine.ready} onClick={() => void engine.toggleMic()} icon={engine.micOn ? <Mic className="h-[22px] w-[22px]" /> : <MicOff className="h-[22px] w-[22px]" />} testId="control-mic" />
            <Control label={t.camera} on={engine.camOn} disabled={!engine.ready} onClick={() => void engine.toggleCam()} icon={engine.camOn ? <Video className="h-[22px] w-[22px]" /> : <VideoOff className="h-[22px] w-[22px]" />} testId="control-camera" />
            {canShareScreen() && (
              <Control label={t.share} active={engine.sharing} disabled={!engine.ready || (showingShare && !engine.sharing)} onClick={startShare} icon={<MonitorUp className="h-[22px] w-[22px]" />} testId="control-share" />
            )}
            {context.kind === 'event' && (
              <Control label={String(engine.peers.length + 1)} active={panel === 'people'} expanded={panel === 'people'} onClick={() => setPanel(panel === 'people' ? null : 'people')} icon={<Users className="h-[22px] w-[22px]" />} ariaLabel={fill(t.people, { n: engine.peers.length + 1 })} />
            )}
            <Control
              label={t.devices}
              active={panel === 'devices'}
              expanded={panel === 'devices'}
              disabled={!engine.ready}
              onClick={() => {
                engine.refreshDevices()
                setPanel(panel === 'devices' ? null : 'devices')
              }}
              icon={<Settings2 className="h-[22px] w-[22px]" />}
            />
            <span className="mx-1 hidden h-10 w-px self-center bg-ui-line sm:block" aria-hidden />
            <button
              type="button"
              onClick={() => setPanel(panel === 'leave' ? null : 'leave')}
              aria-expanded={panel === 'leave'}
              data-testid="control-leave"
              className="ms-1 flex h-11 w-14 items-center justify-center gap-2 self-center rounded-full bg-ui-danger text-sm font-semibold text-ui-bg transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ui-brand sm:ms-0 sm:h-12 sm:w-auto sm:px-5"
            >
              <PhoneOff className="h-5 w-5" aria-hidden />
              <span className="max-sm:sr-only">{isHost && engine.canEndForAll ? t.end : t.leave}</span>
            </button>
          </nav>
        </footer>
      </div>
    </div>
  )
}

export default InCall

// ── Pieces ────────────────────────────────────────────────────────────────────

function TimeLeft({ t, endsAt }: { t: CallT; endsAt: string }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [])
  const left = new Date(endsAt).getTime() - now
  const over = left <= 0
  const short = !over && left <= LAST_MINUTES * 60_000
  const total = Math.max(0, Math.ceil(left / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const clock = h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}` : `${m}:${String(total % 60).padStart(2, '0')}`
  const [before, after] = t.timeLeft.split('{time}')
  return (
    <div
      role="timer"
      aria-live="off"
      className={cn(
        'flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-semibold sm:px-4',
        over ? 'bg-ui-danger text-ui-bg' : short ? 'bg-ui-brand text-white' : 'bg-ui-surface-2 text-ui-text',
      )}
    >
      <Clock className="h-4 w-4" aria-hidden />
      {over ? (
        <span>{t.timeUp}</span>
      ) : (
        <span>
          {before}
          <bdi dir="ltr" className="tabular-nums">{clock}</bdi>
          {after}
        </span>
      )}
    </div>
  )
}

function Grid({ t, engine, max }: { t: CallT; engine: CallEngine; max: number }) {
  const self = engine.self ? { ...engine.self, videoOn: engine.camOn, muted: !engine.micOn } : null
  // The host and whoever speaks first, then the rest: the people drawn with video are the first `max`.
  const ordered = [...engine.peers].sort((a, b) => Number(b.isHost) - Number(a.isHost) || Number(b.userId === engine.speakingId) - Number(a.userId === engine.speakingId))
  const tiles = [...(self ? [{ peer: self, self: true }] : []), ...ordered.map((p) => ({ peer: p, self: false }))]
  const shown = tiles.slice(0, max)
  const hidden = tiles.length - shown.length
  const cols = shown.length <= 1 ? 'grid-cols-1' : shown.length === 2 ? 'grid-cols-1 sm:grid-cols-2' : shown.length <= 4 ? 'grid-cols-2' : shown.length <= 9 ? 'grid-cols-2 sm:grid-cols-3' : 'grid-cols-3 sm:grid-cols-4'
  if (engine.status === 'connecting') {
    return (
      <div className="absolute inset-0 grid place-items-center rounded-[20px] bg-ui-surface">
        <StageMessage spinner>{t.connecting}</StageMessage>
      </div>
    )
  }
  return (
    <div className={cn('absolute inset-0 grid content-center gap-2 overflow-y-auto sm:content-stretch sm:auto-rows-fr sm:gap-3 sm:overflow-visible', cols)}>
      {shown.map(({ peer, self: mine }) => (
        <div key={String(peer.userId)} className="relative aspect-video min-h-0 overflow-hidden rounded-[14px] bg-ui-surface sm:aspect-auto">
          <PersonTile t={t} engine={engine} peer={peer} name={mine ? t.you : peer.name} initialsOf={mine ? peer.name : undefined} size="low" />
        </div>
      ))}
      {tiles.length <= 1 && (
        <div className="grid place-items-center rounded-[14px] border border-dashed border-ui-line">
          <StageMessage spinner>{t.waitingForAnyone}</StageMessage>
        </div>
      )}
      {hidden > 0 && <p className="absolute bottom-2 start-2 rounded-full bg-ui-bg/80 px-3 py-1 text-xs font-semibold">+{hidden}</p>}
    </div>
  )
}

function InsetTile({ children }: { children: ReactNode }) {
  return (
    <div className="pointer-events-auto relative aspect-[3/4] w-24 overflow-hidden rounded-[14px] bg-ui-surface-2 shadow-ui ring-2 ring-ui-line sm:aspect-video sm:w-56">
      {children}
    </div>
  )
}

function StageMessage({ children, spinner }: { children: ReactNode; spinner?: boolean }) {
  return (
    <p role="status" className="mt-5 flex items-center justify-center gap-2 text-center text-sm text-ui-muted">
      {spinner && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
      {children}
    </p>
  )
}

/** One person: their video while their camera is on, else their initials. A brand ring while they speak. */
function PersonTile({
  t,
  engine,
  peer,
  name,
  size,
  large,
  empty,
  initialsOf,
}: {
  t: CallT
  engine: CallEngine
  peer: CallPeer | null
  name: string
  size: VideoSize
  large?: boolean
  empty?: ReactNode
  initialsOf?: string
}) {
  const videoOn = !!peer?.videoOn
  const speaking = !!peer && engine.speakingId === peer.userId
  return (
    <div className="relative h-full w-full">
      {peer && videoOn && <VideoSlot engine={engine} userId={peer.userId} size={size} contain={large} />}
      {!videoOn && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-ui-surface p-3">
          <div className={cn('rounded-full', speaking && 'ring-4 ring-ui-brand', !peer && 'opacity-50')}>
            <Avatar name={initialsOf ?? name} size={large ? 112 : 48} />
          </div>
          {large && peer && <p className="mt-4 text-base font-semibold sm:text-lg" dir="auto">{name}</p>}
          {large && peer && <p className="mt-1 text-xs text-ui-muted">{t.cameraIsOff}</p>}
          {empty}
        </div>
      )}
      {videoOn && speaking && <span className="pointer-events-none absolute inset-0 rounded-[inherit] ring-[3px] ring-inset ring-ui-brand" aria-hidden />}
      {peer && (videoOn || !large) && (
        <span className={cn('absolute bottom-2 start-2 flex max-w-[85%] items-center gap-1.5 rounded-full bg-ui-bg/75 px-2.5 py-1 font-semibold backdrop-blur-sm', large ? 'text-sm' : 'text-[11px]')}>
          {peer.muted && <MicOff className="h-3 w-3 shrink-0 text-ui-danger" role="img" aria-label={t.muted} />}
          <span className="truncate" dir="auto">{name}</span>
        </span>
      )}
    </div>
  )
}

/** Where the engine draws a person's camera. Zoom needs its players inside a <video-player-container>. */
function VideoSlot({ engine, userId, size, contain }: { engine: CallEngine; userId: PeerId; size: VideoSize; contain?: boolean }) {
  const slot = useRef<HTMLDivElement>(null)
  const { attachVideo } = engine
  useEffect(() => {
    if (!slot.current) return
    return attachVideo(userId, slot.current, size)
  }, [attachVideo, userId, size])
  return (
    <video-player-container className="absolute inset-0 block">
      <div
        ref={slot}
        className={cn('h-full w-full [&_video-player]:block [&_video-player]:!h-full [&_video-player]:!w-full [&_video-player]:!aspect-auto [&_video]:!h-full [&_video]:!w-full', contain ? '[&_video]:object-contain' : '[&_video]:object-cover')}
      />
    </video-player-container>
  )
}

function ShareSlot({ engine, userId }: { engine: CallEngine; userId: PeerId }) {
  const slot = useRef<HTMLDivElement>(null)
  const { attachShare } = engine
  useEffect(() => {
    if (!slot.current) return
    return attachShare(userId, slot.current)
  }, [attachShare, userId])
  return (
    <video-player-container className="absolute inset-0 block">
      <div ref={slot} className="h-full w-full [&_video-player]:block [&_video-player]:!h-full [&_video-player]:!w-full [&_video-player]:!aspect-auto [&_video]:!h-full [&_video]:!w-full [&_video]:object-contain" />
    </video-player-container>
  )
}

/** While you share: a small card with stop, holding the element the engine draws the outgoing share into. */
function SharingCard({
  t,
  sharing,
  onStop,
  videoRef,
  canvasRef,
}: {
  t: CallT
  sharing: boolean
  onStop: () => void
  videoRef: React.RefObject<HTMLVideoElement | null>
  canvasRef: React.RefObject<HTMLCanvasElement | null>
}) {
  return (
    <div className={cn('absolute start-3 top-3 w-56 overflow-hidden rounded-[14px] border border-ui-line bg-ui-surface shadow-ui', !sharing && 'pointer-events-none invisible')} aria-hidden={!sharing}>
      <video ref={videoRef} className="aspect-video w-full bg-ui-surface-2" muted playsInline />
      <canvas ref={canvasRef} className="hidden" />
      <div className="flex items-center justify-between gap-2 p-2">
        <span className="text-xs font-semibold">{t.youAreSharing}</span>
        <Button size="sm" variant="danger" onClick={onStop}>{t.stopSharing}</Button>
      </div>
    </div>
  )
}

function Banner({ children, icon, tone, onAction, actionLabel }: { children: ReactNode; icon: ReactNode; tone?: 'danger'; onAction?: () => void; actionLabel?: string }) {
  return (
    <div role="status" className={cn('absolute inset-x-3 top-3 z-10 mx-auto flex max-w-lg items-center gap-2 rounded-[12px] border px-3 py-2 text-sm shadow-ui', tone === 'danger' ? 'border-ui-danger/30 bg-ui-danger-soft text-ui-danger' : 'border-ui-line bg-ui-surface text-ui-text')}>
      {icon}
      <span className="flex-1">{children}</span>
      {onAction && actionLabel && (
        <Button size="sm" variant="secondary" onClick={onAction}>
          {actionLabel}
        </Button>
      )}
    </div>
  )
}

function Control({
  label,
  ariaLabel,
  on,
  active,
  expanded,
  disabled,
  onClick,
  icon,
  testId,
}: {
  label: string
  ariaLabel?: string
  /** A device: on, or off (shown in the danger colour). */
  on?: boolean
  /** A panel or share: open/running. */
  active?: boolean
  expanded?: boolean
  disabled?: boolean
  onClick: () => void
  icon: ReactNode
  testId?: string
}) {
  const off = on === false
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={ariaLabel ?? label}
      aria-pressed={on === undefined ? active : !on}
      aria-expanded={expanded}
      data-testid={testId}
      className="group flex w-14 flex-col items-center gap-1 rounded-[14px] px-1 py-1.5 text-[11px] font-medium text-ui-muted transition-colors hover:text-ui-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ui-brand disabled:opacity-50 sm:w-16"
    >
      <span
        className={cn(
          'grid h-11 w-11 place-items-center rounded-full transition-colors sm:h-12 sm:w-12',
          off ? 'bg-ui-danger text-ui-bg' : active ? 'bg-ui-brand text-white' : 'bg-ui-surface-2 text-ui-text group-hover:bg-ui-line',
        )}
      >
        {icon}
      </span>
      <span className="max-w-full truncate">{label}</span>
    </button>
  )
}

function Popover({ title, children, onClose, closeLabel }: { title: string; children: ReactNode; onClose: () => void; closeLabel: string }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div role="dialog" aria-label={title} className="absolute bottom-full mb-3 w-[min(22rem,calc(100vw-1.5rem))] rounded-[16px] border border-ui-line bg-ui-surface p-4 text-ui-text shadow-ui">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-base font-semibold">{title}</h2>
        <button type="button" onClick={onClose} aria-label={closeLabel} className="grid h-8 w-8 place-items-center rounded-full text-ui-muted hover:bg-ui-surface-2">
          <X className="h-4 w-4" aria-hidden />
        </button>
      </div>
      {children}
    </div>
  )
}

function PeoplePanel({ t, engine, selfName, onClose }: { t: CallT; engine: CallEngine; selfName: string; onClose: () => void }) {
  const list = [...(engine.self ? [{ ...engine.self, name: `${selfName} (${t.you})` }] : []), ...engine.peers]
  return (
    <aside aria-label={fill(t.people, { n: list.length })} className="absolute inset-y-3 end-3 z-20 flex w-72 flex-col rounded-[16px] border border-ui-line bg-ui-surface p-4 shadow-ui sm:static sm:inset-auto">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-base font-semibold">{fill(t.people, { n: list.length })}</h2>
        <button type="button" onClick={onClose} aria-label={t.dismiss} className="grid h-8 w-8 place-items-center rounded-full text-ui-muted hover:bg-ui-surface-2">
          <X className="h-4 w-4" aria-hidden />
        </button>
      </div>
      <ul className="flex-1 space-y-2 overflow-y-auto">
        {list.map((p) => (
          <li key={String(p.userId)} className="flex items-center gap-2 text-sm">
            <Avatar name={p.name} size={28} />
            <span className="min-w-0 flex-1 truncate" dir="auto">{p.name}</span>
            {p.muted ? <MicOff className="h-4 w-4 text-ui-danger" aria-label={t.muted} /> : <Mic className="h-4 w-4 text-ui-muted" aria-hidden />}
          </li>
        ))}
      </ul>
    </aside>
  )
}

function DeviceSelect({ id, label, value, options, onChange }: { id: string; label: string; value: string; options: { deviceId: string; label: string }[]; onChange: (id: string) => void }) {
  return (
    <Field label={label} htmlFor={id}>
      <select id={id} className={cn(inputClass, 'appearance-auto')} value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => (
          <option key={o.deviceId} value={o.deviceId}>{o.label || label}</option>
        ))}
      </select>
    </Field>
  )
}
