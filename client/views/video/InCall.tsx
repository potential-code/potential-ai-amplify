'use client'

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { CircleDot, Clock, Loader2, Lock, Mic, MicOff, MonitorUp, PhoneOff, Settings2, Users, Video, VideoOff, Volume2, AlertTriangle, X } from 'lucide-react'
import { Avatar, Button, Field, inputClass } from '@/components/kit'
import { fill } from '@/lib/video/copy'
import { cn } from '@/lib/utils'
import { callBrand } from '@/lib/video/brand'
import { isolate } from '@/lib/video/bidi'
import { canShareScreen, isMobileDevice } from '@/lib/video/device'
import { PLAYER_CONTAINER_STYLE, containBox, fitFor, gridColumns, smartFit, videoAspect, type Fit } from '@/lib/video/fit'
import { clockText, countdownTarget, hardEndOf, msToNextPhase, timePhase, type TimePhase } from '@/lib/video/timing'
import type { CallEngine, CallPeer, PeerId, VideoSize } from '@/lib/video/callEngine'
import type { CallContext } from '@/lib/api/video'
import type { Locale } from '@/lib/video/copy'
import type { CallT } from './i18n'

/**
 * The call screen (FYA's InSession.tsx on staging, generalised): the other
 * person (or, at an event, a grid of people) fills the stage, the platform's
 * own controls sit beneath, and it reads right-to-left in Arabic. It imports
 * no SDK: it draws the engine's state and calls the engine
 * (lib/video/callEngine.ts). Colours come only from the platform's theme: the
 * whole screen sits under the theme's own `.dark` palette (app/globals.css),
 * brand bits from lib/video/brand.ts.
 *
 * On the dark stage the danger colour is light (a coral), so anything red
 * carries dark text (`text-ui-bg`, 6.8:1), never white (2.8:1).
 */

/** Most video tiles drawn at once (Zoom: 25 on desktop, 9 on phones). */
const MAX_TILES_DESKTOP = 16
const MAX_TILES_MOBILE = 6
/** Red controls on the dark stage: the theme's danger with dark text. */
const DANGER = 'bg-ui-danger text-ui-bg'

export function InCall({
  t,
  lang,
  context,
  recorded,
  engine,
  onHardEnd,
}: {
  t: CallT
  lang: Locale
  context: CallContext
  recorded: boolean
  engine: CallEngine
  /** Called just before the page leaves the call because its time is up. */
  onHardEnd?: () => void
}) {
  const [panel, setPanel] = useState<'devices' | 'leave' | 'people' | null>(null)
  const shareVideoRef = useRef<HTMLVideoElement>(null)
  const shareCanvasRef = useRef<HTMLCanvasElement>(null)
  const startShare = () => void engine.toggleShare(engine.shareWithVideoElement() ? shareVideoRef.current : shareCanvasRef.current)

  const isHost = context.role === 'host'
  const canEnd = isHost && engine.canEndForAll
  const otherName = context.otherName ?? ''
  const showingShare = engine.remoteShareId !== null && engine.remoteShareId !== engine.self?.userId
  const sharer = engine.peers.find((p) => p.userId === engine.remoteShareId)
  // Speaker view, as Zoom and Teams do (Mamoon, 29 Nov): a 1:1 session, any call on a phone, and any call
  // of two, put the other person (or whoever is talking) on the stage and you in a small picture in the
  // corner. Alone, your own picture fills the stage. Desktop events of three or more keep the grid.
  const speaker = context.kind === 'session' || engine.mobile || engine.peers.length <= 1
  const stagePeer =
    context.kind === 'session'
      ? engine.peers[0] ?? null
      : engine.peers.find((p) => p.userId === engine.speakingId) ?? engine.peers.find((p) => p.isHost) ?? engine.peers[0] ?? null
  const aloneOnStage = speaker && !stagePeer && context.kind === 'event'
  const one = speaker
  const maxTiles = engine.mobile ? MAX_TILES_MOBILE : MAX_TILES_DESKTOP
  const selfPeer = engine.self ? { ...engine.self, videoOn: engine.camOn, muted: !engine.micOn } : null

  // The hard end (a session: 5 minutes after its end): a notice 5 minutes
  // before, then the page leaves. The host's page ends it for everyone; anyone
  // still there leaves on their own page's clock too.
  const hardEnd = hardEndOf(context)
  const target = countdownTarget(context)
  const phase = usePhase(target)
  const [lastSeen, setLastSeen] = useState(false)
  const timeUp = useRef(false)
  const { leave, canEndForAll } = engine
  useEffect(() => {
    if (hardEnd === null || phase !== 'over' || timeUp.current) return
    timeUp.current = true
    onHardEnd?.()
    void leave(canEndForAll)
  }, [hardEnd, phase, leave, canEndForAll, onHardEnd])

  const recordedLabel = recorded ? t.recorded : t.notRecorded
  const recordedIcon = recorded ? <CircleDot className="h-3.5 w-3.5 shrink-0 text-ui-danger" aria-hidden /> : <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden />

  return (
    <div dir={lang === 'ar' ? 'rtl' : 'ltr'} lang={lang} className="dark">
      {/* Fixed to the viewport, not in the document flow: a focused control
          or panel must never scroll the call (header off-screen). */}
      <div className="fixed inset-0 z-40 flex flex-col overflow-clip bg-ui-bg text-ui-text" data-testid="in-call">
        <header className="flex items-center gap-2.5 px-4 pt-3 sm:gap-3 sm:px-6 sm:pt-4 [@media(max-height:500px)]:pt-2">
          <img src={callBrand.logoOnDark.src} alt={callBrand.logoOnDark.alt} className="h-5 w-auto shrink-0 opacity-90 sm:h-6" />
          <span className="hidden h-6 w-px bg-ui-line md:block" aria-hidden />
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-sm font-semibold sm:text-base" dir="auto">
              {context.kind === 'session' ? t.pageTitleSession : context.title}
            </h1>
            <p className="truncate text-xs text-ui-muted sm:text-sm" dir="auto">
              {context.kind === 'session' ? fill(t.with, { name: isolate(otherName) }) : fill(t.people, { n: engine.peers.length + 1 })}
            </p>
            {/* Recorded or not, said on every size: phones are where learners join (FYA aea7a55e). */}
            <p className="mt-0.5 flex min-w-0 items-center gap-1 text-[11px] text-ui-muted lg:hidden [@media(max-height:500px)]:hidden" data-testid={recorded ? 'recorded-badge' : 'not-recorded'}>
              {recordedIcon}
              <span className="truncate">{recordedLabel}</span>
            </p>
          </div>
          <span className={cn('hidden shrink-0 items-center gap-1.5 text-xs lg:flex [@media(max-height:500px)]:flex', recorded ? 'font-semibold text-ui-danger' : 'text-ui-muted')}>
            {recordedIcon}
            {recordedLabel}
          </span>
          <TimeLeft t={t} target={target} phase={phase} />
        </header>

        <div className="relative flex min-h-0 flex-1 gap-4 p-0 pt-2 sm:p-5 [@media(max-height:500px)]:p-2">
          <main id="main-content" className="relative min-h-0 flex-1">
            {showingShare ? (
              <div className="absolute inset-0 overflow-hidden rounded-[20px] bg-ui-surface shadow-ui">
                <ShareSlot engine={engine} userId={engine.remoteShareId!} />
                <span className="absolute start-4 top-4 rounded-full bg-ui-bg/80 px-3 py-1.5 text-xs font-semibold backdrop-blur-sm" dir="auto">
                  {fill(t.theirScreen, { name: isolate(sharer?.name ?? otherName) })}
                </span>
              </div>
            ) : one ? (
              <div className="absolute inset-0 overflow-hidden bg-ui-surface sm:rounded-[20px] sm:shadow-ui" data-testid="stage">
                {aloneOnStage ? (
                  <>
                    <PersonTile t={t} engine={engine} peer={selfPeer} name={t.you} initialsOf={context.displayName} size="high" where="stage" mine />
                    <span className="pointer-events-none absolute inset-x-0 top-4 mx-auto flex w-max max-w-[90%] items-center gap-2 rounded-full bg-ui-bg/80 px-3 py-1.5 text-xs font-semibold backdrop-blur-sm" role="status">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                      {t.waitingForAnyone}
                    </span>
                  </>
                ) : (
                  <PersonTile
                    t={t}
                    engine={engine}
                    peer={stagePeer}
                    name={stagePeer?.name ?? otherName}
                    size="high"
                    where="stage"
                    empty={
                      engine.status === 'connecting' ? (
                        <StageMessage spinner>{t.connecting}</StageMessage>
                      ) : !stagePeer ? (
                        <StageMessage spinner={!engine.peerSeen}>{fill(engine.peerSeen ? t.otherLeft : t.waitingFor, { name: isolate(otherName) })}</StageMessage>
                      ) : null
                    }
                  />
                )}
              </div>
            ) : (
              <Grid t={t} engine={engine} max={maxTiles} />
            )}

            {/* Inset tiles, bottom inline-end: the sharer's camera while a screen is shared, then you. */}
            <div className="pointer-events-none absolute bottom-3 end-3 flex flex-col items-end gap-2 sm:bottom-4 sm:end-4 [@media(max-height:500px)]:bottom-2 [@media(max-height:500px)]:end-2">
              {showingShare && sharer && (
                <InsetTile>
                  <PersonTile t={t} engine={engine} peer={sharer} name={sharer.name} size="low" where="inset" />
                </InsetTile>
              )}
              {((one && !aloneOnStage) || showingShare) && (
                <InsetTile testId="self-view">
                  <PersonTile t={t} engine={engine} peer={selfPeer} name={t.you} initialsOf={context.displayName} size="low" where="inset" mine />
                </InsetTile>
              )}
            </div>

            {/* Notices stack at the top of the stage, never on top of each other. */}
            <div className="pointer-events-none absolute inset-x-3 top-3 z-10 mx-auto flex max-w-lg flex-col items-stretch gap-2">
              <SharingCard t={t} sharing={engine.sharing} onStop={startShare} videoRef={shareVideoRef} canvasRef={shareCanvasRef} />
              {engine.status === 'reconnecting' && <Banner icon={<Loader2 className="h-4 w-4 animate-spin" aria-hidden />}>{t.reconnecting}</Banner>}
              {hardEnd !== null && phase === 'last' && !lastSeen && (
                <Banner tone="brand" icon={<Clock className="h-4 w-4" aria-hidden />} onAction={() => setLastSeen(true)} actionLabel={t.dismiss} testId="banner-last-minutes">
                  <TextWithTime template={t.lastMinutes} time={formatClockTime(hardEnd, lang)} />
                </Banner>
              )}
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
            </div>
          </main>
          {panel === 'people' && <PeoplePanel t={t} engine={engine} selfName={context.displayName} onClose={() => setPanel(null)} />}
        </div>

        <footer className="relative z-20 flex justify-center px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:pb-5 [@media(max-height:500px)]:pb-[max(0.5rem,env(safe-area-inset-bottom))]">
          {panel === 'devices' && engine.devices && (
            <Popover title={t.devicesTitle} onClose={() => setPanel(null)} closeLabel={t.dismiss}>
              <div className="grid gap-3">
                {engine.mobile ? (
                  // Phones list every lens as a camera: front or back instead (FYA c32cce88).
                  <div role="radiogroup" aria-label={t.selectCamera} className="grid gap-1.5">
                    <span className="text-xs font-semibold uppercase tracking-wide text-ui-muted">{t.selectCamera}</span>
                    <div className="grid grid-cols-2 gap-2">
                      {(['user', 'environment'] as const).map((f) => (
                        <Button key={f} role="radio" aria-checked={engine.facing === f} variant={engine.facing === f ? 'primary' : 'secondary'} className="min-h-11" onClick={() => void engine.flipCamera(f)}>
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
            <Popover title={canEnd ? t.endTitle : t.leaveTitle} onClose={() => setPanel(null)} closeLabel={t.dismiss}>
              <p className="text-sm text-ui-muted">{canEnd ? t.endBody : t.leaveBody}</p>
              <div className="mt-4 grid gap-2">
                {canEnd ? (
                  <>
                    <Button variant="danger" className={cn('min-h-11', DANGER)} data-testid="button-end-for-all" onClick={() => void engine.leave(true)}>
                      {t.endForAll}
                    </Button>
                    <Button variant="secondary" className="min-h-11" onClick={() => void engine.leave(false)}>
                      {t.leaveOnly}
                    </Button>
                  </>
                ) : (
                  <Button variant="danger" className={cn('min-h-11', DANGER)} data-testid="button-leave-confirm" onClick={() => void engine.leave(false)}>
                    {t.leave}
                  </Button>
                )}
                {/* Focus lands on the safe choice, never on ending the call. */}
                <Button variant="ghost" className="min-h-11" data-autofocus onClick={() => setPanel(null)}>
                  {t.cancel}
                </Button>
              </div>
            </Popover>
          )}
          <nav aria-label={t.controls} className="flex max-w-full items-end gap-0.5 rounded-[22px] border border-ui-line bg-ui-surface p-1.5 shadow-ui sm:gap-2 sm:p-2 sm:px-3 [@media(max-height:500px)]:p-1">
            <Control label={t.mic} state={engine.micOn ? 'on' : 'off'} disabled={!engine.ready} onClick={() => void engine.toggleMic()} icon={engine.micOn ? <Mic className="h-[22px] w-[22px]" /> : <MicOff className="h-[22px] w-[22px]" />} testId="control-mic" />
            <Control label={t.camera} state={engine.camOn ? 'on' : 'off'} disabled={!engine.ready} onClick={() => void engine.toggleCam()} icon={engine.camOn ? <Video className="h-[22px] w-[22px]" /> : <VideoOff className="h-[22px] w-[22px]" />} testId="control-camera" />
            {canShareScreen() && (
              <Control label={t.share} state={engine.sharing ? 'active' : 'idle'} disabled={!engine.ready || (showingShare && !engine.sharing)} onClick={startShare} icon={<MonitorUp className="h-[22px] w-[22px]" />} testId="control-share" />
            )}
            {context.kind === 'event' && (
              <Control
                label={t.peopleShort}
                ariaLabel={fill(t.people, { n: engine.peers.length + 1 })}
                state={panel === 'people' ? 'active' : 'idle'}
                expanded={panel === 'people'}
                badge={engine.peers.length + 1}
                onClick={() => setPanel(panel === 'people' ? null : 'people')}
                icon={<Users className="h-[22px] w-[22px]" />}
                testId="control-people"
              />
            )}
            <Control
              label={t.devices}
              state={panel === 'devices' ? 'active' : 'idle'}
              expanded={panel === 'devices'}
              disabled={!engine.ready}
              onClick={() => {
                engine.refreshDevices()
                setPanel(panel === 'devices' ? null : 'devices')
              }}
              icon={<Settings2 className="h-[22px] w-[22px]" />}
              testId="control-devices"
            />
            <span className="mx-1 hidden h-10 w-px self-center bg-ui-line sm:block" aria-hidden />
            <button
              type="button"
              onClick={() => setPanel(panel === 'leave' ? null : 'leave')}
              aria-expanded={panel === 'leave'}
              data-testid="control-leave"
              className={cn(
                'ms-1 flex h-11 w-14 items-center justify-center gap-2 self-center rounded-full text-sm font-semibold transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ui-brand sm:ms-0 sm:h-12 sm:w-auto sm:px-5 [@media(max-height:500px)]:h-11 [@media(max-height:500px)]:w-14 [@media(max-height:500px)]:px-0',
                DANGER,
              )}
            >
              <PhoneOff className="h-5 w-5" aria-hidden />
              <span className="max-sm:sr-only [@media(max-height:500px)]:sr-only">{canEnd ? t.end : t.leave}</span>
            </button>
          </nav>
        </footer>
      </div>
    </div>
  )
}

export default InCall

// ── Time ──────────────────────────────────────────────────────────────────────

/**
 * The call's phase against its target, re-read only at the moments it can
 * change (the last 5 minutes, the end) and when the tab comes back to the
 * front: a background tab's timers can run late.
 */
function usePhase(target: number): TimePhase {
  const [phase, setPhase] = useState<TimePhase>(() => timePhase(Date.now(), target))
  useEffect(() => {
    let id: number | undefined
    const arm = () => {
      window.clearTimeout(id)
      const next = msToNextPhase(Date.now(), target)
      if (next === null) return
      id = window.setTimeout(() => {
        setPhase(timePhase(Date.now(), target))
        arm()
      }, Math.min(next + 50, 2 ** 31 - 1))
    }
    const wake = () => {
      setPhase(timePhase(Date.now(), target))
      arm()
    }
    arm()
    document.addEventListener('visibilitychange', wake)
    return () => {
      window.clearTimeout(id)
      document.removeEventListener('visibilitychange', wake)
    }
  }, [target])
  return phase
}

function formatClockTime(at: number, lang: Locale): string {
  return new Intl.DateTimeFormat(lang === 'ar' ? 'ar-u-nu-latn' : 'en-GB', { hour: 'numeric', minute: '2-digit' }).format(new Date(at))
}

/** Puts a time or clock into a sentence as an isolated LTR run, so "12:04" never flips in Arabic. */
function TextWithTime({ template, time, token = '{time}' }: { template: string; time: string; token?: string }) {
  const [before, after] = template.split(token)
  return (
    <>
      {before}
      <bdi dir="ltr" className="tabular-nums">
        {time}
      </bdi>
      {after}
    </>
  )
}

/** Time left to the call's end (a session: its hard end); brand-coloured in the last 5 minutes. */
function TimeLeft({ t, target, phase }: { t: CallT; target: number; phase: TimePhase }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [])
  // The clock ticks every second; the colour follows the phase, which also
  // turns at once when the tab returns.
  const over = phase === 'over' || target - now <= 0
  return (
    <div
      role="timer"
      aria-live="off"
      data-testid="time-left"
      className={cn(
        'flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-semibold sm:px-4',
        over ? DANGER : phase === 'last' ? 'bg-ui-brand text-white' : 'bg-ui-surface-2 text-ui-text',
      )}
    >
      <Clock className="h-4 w-4" aria-hidden />
      <span>{over ? t.timeUp : <TextWithTime template={t.timeLeft} time={clockText(target - now)} />}</span>
    </div>
  )
}

// ── Tiles ─────────────────────────────────────────────────────────────────────

/** Re-renders when a phone turns, so your own tile's guessed shape follows it. */
function usePortrait(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      window.addEventListener('resize', onChange)
      window.addEventListener('orientationchange', onChange)
      return () => {
        window.removeEventListener('resize', onChange)
        window.removeEventListener('orientationchange', onChange)
      }
    },
    () => window.innerHeight > window.innerWidth,
    () => false,
  )
}

function Grid({ t, engine, max }: { t: CallT; engine: CallEngine; max: number }) {
  const self = engine.self ? { ...engine.self, videoOn: engine.camOn, muted: !engine.micOn } : null
  // The host and whoever speaks first, then the rest: the people drawn with video are the first `max`.
  const ordered = [...engine.peers].sort((a, b) => Number(b.isHost) - Number(a.isHost) || Number(b.userId === engine.speakingId) - Number(a.userId === engine.speakingId))
  const tiles = [...(self ? [{ peer: self, self: true }] : []), ...ordered.map((p) => ({ peer: p, self: false }))]
  const shown = tiles.slice(0, max)
  const hidden = tiles.length - shown.length
  if (engine.status === 'connecting') {
    return (
      <div className="absolute inset-0 grid place-items-center rounded-[20px] bg-ui-surface">
        <StageMessage spinner>{t.connecting}</StageMessage>
      </div>
    )
  }
  return (
    <div className={cn('absolute inset-0 grid content-center gap-2 overflow-y-auto sm:content-stretch sm:auto-rows-fr sm:gap-3 sm:overflow-visible', gridColumns(shown.length + (tiles.length <= 1 ? 1 : 0)))} data-testid="grid">
      {shown.map(({ peer, self: mine }) => (
        <div key={String(peer.userId)} className="relative aspect-video min-h-0 overflow-hidden rounded-[14px] bg-ui-surface sm:aspect-auto" data-testid="grid-tile">
          <PersonTile t={t} engine={engine} peer={peer} name={mine ? t.you : peer.name} initialsOf={mine ? peer.name : undefined} size="low" where="grid" mine={mine} />
        </div>
      ))}
      {tiles.length <= 1 && (
        <div className="grid aspect-video place-items-center rounded-[14px] border border-dashed border-ui-line sm:aspect-auto">
          <StageMessage spinner>{t.waitingForAnyone}</StageMessage>
        </div>
      )}
      {hidden > 0 && <p className="absolute bottom-2 start-2 rounded-full bg-ui-bg/80 px-3 py-1 text-xs font-semibold">+{hidden}</p>}
    </div>
  )
}

function InsetTile({ children, testId }: { children: ReactNode; testId?: string }) {
  return (
    <div
      data-testid={testId}
      className="pointer-events-auto relative aspect-[3/4] w-24 overflow-hidden rounded-[14px] bg-ui-surface-2 shadow-ui ring-2 ring-ui-line sm:aspect-video sm:w-56 [@media(max-height:500px)]:w-36"
    >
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

/**
 * One person: their video while their camera is on, else their portrait in a
 * circle (initials). A brand ring while they speak, set off from the circle;
 * a muted mark on the big tile even with the camera off.
 */
function PersonTile({
  t,
  engine,
  peer,
  name,
  size,
  where,
  empty,
  initialsOf,
  mine,
}: {
  t: CallT
  engine: CallEngine
  peer: CallPeer | null
  name: string
  size: VideoSize
  /** The stage and the grid show the whole picture; insets fill (lib/video/fit.ts). */
  where: 'stage' | 'grid' | 'inset'
  empty?: ReactNode
  initialsOf?: string
  /** Your own tile: before Zoom reports your shape, a phone held upright films portrait. */
  mine?: boolean
}) {
  const large = where === 'stage'
  const portrait = usePortrait()
  const videoOn = !!peer?.videoOn
  const aspect = videoAspect(peer ? engine.aspects[String(peer.userId)] : undefined, { mine, mobile: isMobileDevice(), portrait })
  const speaking = !!peer && engine.speakingId === peer.userId
  return (
    <div className="relative h-full w-full">
      {peer && videoOn && <VideoSlot engine={engine} userId={peer.userId} size={size} fit={fitFor(where)} aspect={aspect} />}
      {!videoOn && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-ui-surface p-3">
          <div className={cn('rounded-full transition-shadow duration-300', speaking && 'ring-[3px] ring-ui-brand ring-offset-4 ring-offset-ui-surface', !peer && 'opacity-50')}>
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
      {large && peer && !videoOn && peer.muted && (
        <span className="absolute bottom-3 start-3 grid h-8 w-8 place-items-center rounded-full bg-ui-bg/75" role="img" aria-label={t.muted}>
          <MicOff className="h-4 w-4 text-ui-danger" />
        </span>
      )}
    </div>
  )
}

/**
 * Where the engine draws a person's camera. Zoom needs its players inside a
 * <video-player-container>, which is sized inline (its stylesheet would
 * otherwise collapse it; fit.ts). "contain": the player takes the video's real
 * shape, centred, so nothing is cropped or zoomed; "cover": it fills the tile.
 */
function VideoSlot({ engine, userId, size, fit: wanted, aspect }: { engine: CallEngine; userId: PeerId; size: VideoSize; fit: Fit; aspect: number }) {
  const slot = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLElement>(null)
  const [boxAspect, setBoxAspect] = useState(0)
  useEffect(() => {
    const el = box.current
    if (wanted !== 'auto' || !el || typeof ResizeObserver === 'undefined') return
    const measure = () => { const r = el.getBoundingClientRect(); if (r.width > 0 && r.height > 0) setBoxAspect(r.width / r.height) }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [wanted])
  const fit = wanted === 'auto' ? smartFit(aspect, boxAspect) : wanted
  const { attachVideo } = engine
  useEffect(() => {
    if (!slot.current) return
    return attachVideo(userId, slot.current, size)
  }, [attachVideo, userId, size])
  const player = '[&_video-player]:block [&_video-player]:!h-full [&_video-player]:!w-full [&_video-player]:!aspect-auto [&_video]:!h-full [&_video]:!w-full'
  return (
    <video-player-container ref={box as never} style={PLAYER_CONTAINER_STYLE}>
      {/* One slot element whatever the fit: re-creating it on a fit change would leave Zoom drawing into the old one. */}
      <div className="absolute inset-0 grid place-items-center" style={{ containerType: 'size' }}>
        <div
          ref={slot}
          data-testid="video-slot"
          data-aspect={fit === 'contain' ? aspect.toFixed(3) : 'cover'}
          className={cn(player, fit === 'contain' ? '[&_video]:object-contain' : '[&_video]:object-cover')}
          style={fit === 'contain' ? containBox(aspect) : { width: '100%', height: '100%' }}
        />
      </div>
    </video-player-container>
  )
}

/** The other person's shared screen, fitted to the stage (container sized inline, as above). */
function ShareSlot({ engine, userId }: { engine: CallEngine; userId: PeerId }) {
  const slot = useRef<HTMLDivElement>(null)
  const { attachShare } = engine
  useEffect(() => {
    if (!slot.current) return
    return attachShare(userId, slot.current)
  }, [attachShare, userId])
  return (
    <video-player-container className="bg-black" style={PLAYER_CONTAINER_STYLE}>
      <div ref={slot} data-testid="share-slot" className="h-full w-full [&_canvas]:!object-contain [&_video-player]:block [&_video-player]:!h-full [&_video-player]:!w-full [&_video-player]:!aspect-auto [&_video]:!h-full [&_video]:!w-full [&_video]:object-contain" />
    </video-player-container>
  )
}

/**
 * What the engine draws your outgoing share into. Always mounted (the SDK
 * needs the element before sharing starts); off-screen until you share, then
 * a small preview with Stop at the top of the stage (FYA's SharingCard). The
 * canvas has a real size: the SDK draws into it when it asks for a canvas.
 */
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
    <div
      className={cn(
        sharing
          ? 'pointer-events-auto mx-auto flex w-fit max-w-full items-center gap-3 rounded-[16px] border border-ui-line bg-ui-surface p-2 pe-3 shadow-ui'
          : 'pointer-events-none fixed -start-[200vw] top-0 opacity-0',
      )}
      aria-hidden={!sharing}
      data-testid="sharing-card"
    >
      <div className="relative h-[54px] w-24 shrink-0 overflow-hidden rounded-[8px] bg-ui-surface-2">
        <video ref={videoRef} muted playsInline className="absolute inset-0 h-full w-full object-contain" />
        <canvas ref={canvasRef} width={1280} height={720} className="absolute inset-0 h-full w-full" />
      </div>
      {sharing && (
        <>
          <span className="text-sm font-semibold">{t.youAreSharing}</span>
          <Button size="sm" variant="danger" className={cn('min-h-9', DANGER)} onClick={onStop}>
            {t.stopSharing}
          </Button>
        </>
      )}
    </div>
  )
}

function Banner({
  children,
  icon,
  tone,
  onAction,
  actionLabel,
  testId,
}: {
  children: ReactNode
  icon: ReactNode
  tone?: 'danger' | 'brand'
  onAction?: () => void
  actionLabel?: string
  testId?: string
}) {
  return (
    <div
      role={tone === 'danger' ? 'alert' : 'status'}
      data-testid={testId}
      className={cn(
        'pointer-events-auto flex items-center gap-2 rounded-[12px] border px-3 py-1.5 text-sm shadow-ui',
        tone === 'danger' ? 'border-ui-danger/30 bg-ui-danger-soft text-ui-danger' : tone === 'brand' ? 'border-ui-brand/40 bg-ui-brand-soft text-ui-text' : 'border-ui-line bg-ui-surface text-ui-text',
      )}
    >
      {icon}
      <span className="flex-1 py-1">{children}</span>
      {onAction && actionLabel && (
        // 44px: a notice's action is often pressed on a phone (FYA aea7a55e).
        <button type="button" onClick={onAction} className="min-h-11 shrink-0 rounded-full px-3 text-xs font-semibold underline underline-offset-2 hover:bg-ui-surface-2 focus-visible:outline-2 focus-visible:outline-ui-brand">
          {actionLabel}
        </button>
      )}
    </div>
  )
}

function Control({
  label,
  ariaLabel,
  state,
  expanded,
  disabled,
  onClick,
  icon,
  badge,
  testId,
}: {
  label: string
  ariaLabel?: string
  /** on/off: a device (off is the danger colour); idle/active: a panel or share. */
  state: 'on' | 'off' | 'idle' | 'active'
  expanded?: boolean
  disabled?: boolean
  onClick: () => void
  icon: ReactNode
  badge?: number
  testId?: string
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={ariaLabel ?? label}
      // Pressed = on: a microphone that is live, a panel that is open (FYA aea7a55e).
      aria-pressed={state === 'on' || state === 'active'}
      aria-expanded={expanded}
      data-testid={testId}
      className="group flex w-12 flex-col items-center gap-1 rounded-[14px] py-0.5 text-[11px] font-medium text-ui-muted transition-colors hover:text-ui-text focus-visible:outline-none disabled:opacity-50 sm:w-16"
    >
      <span
        className={cn(
          'relative grid h-11 w-11 place-items-center rounded-full transition-colors group-focus-visible:outline-2 group-focus-visible:outline-offset-2 group-focus-visible:outline-ui-brand sm:h-12 sm:w-12',
          state === 'off' ? DANGER : state === 'active' ? 'bg-ui-brand text-white' : 'bg-ui-surface-2 text-ui-text group-hover:bg-ui-line',
        )}
      >
        {icon}
        {badge !== undefined && (
          <span className="absolute -end-1 -top-1 grid h-5 min-w-5 place-items-center rounded-full bg-ui-brand px-1 text-[11px] font-bold tabular-nums text-white ring-2 ring-ui-surface" aria-hidden>
            {badge > 99 ? '99+' : badge}
          </span>
        )}
      </span>
      {/* Labels from sm: up (six 48px buttons fit a 360px phone), and not on a phone turned sideways, where height is short. */}
      <span className="hidden max-w-full truncate sm:block [@media(max-height:500px)]:hidden" aria-hidden>
        {label}
      </span>
    </button>
  )
}

/**
 * A panel above the dock: devices, or the leave choice. Focus goes in on open
 * (the element marked data-autofocus, else the first control after the close
 * button) and back to whatever opened it on close: the panel sits before the
 * dock in the DOM, so a keyboard user could not otherwise reach it (FYA).
 */
function Popover({ title, children, onClose, closeLabel }: { title: string; children: ReactNode; onClose: () => void; closeLabel: string }) {
  const box = useRef<HTMLElement>(null)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    const preferred = box.current?.querySelector<HTMLElement>('[data-autofocus]')
    const focusable = box.current?.querySelectorAll<HTMLElement>('select, button, input')
    ;(preferred ?? (focusable && focusable.length > 1 ? focusable[1] : focusable?.[0]))?.focus()
    return () => opener?.focus?.()
  }, [])
  return (
    <section ref={box} role="dialog" aria-label={title} className="absolute bottom-[calc(100%+0.25rem)] z-30 w-[min(22rem,calc(100vw-1.5rem))] rounded-[16px] border border-ui-line bg-ui-surface p-4 text-ui-text shadow-ui">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-base font-semibold">{title}</h2>
        <button type="button" onClick={onClose} aria-label={closeLabel} className="grid h-11 w-11 place-items-center rounded-full text-ui-muted hover:bg-ui-surface-2">
          <X className="h-4 w-4" aria-hidden />
        </button>
      </div>
      {children}
    </section>
  )
}

function PeoplePanel({ t, engine, selfName, onClose }: { t: CallT; engine: CallEngine; selfName: string; onClose: () => void }) {
  const list = [...(engine.self ? [{ ...engine.self, name: `${selfName} (${t.you})`, muted: !engine.micOn }] : []), ...engine.peers]
  return (
    <aside aria-label={fill(t.people, { n: list.length })} className="absolute inset-x-3 bottom-3 top-auto z-20 flex max-h-[62%] flex-col rounded-[16px] border border-ui-line bg-ui-surface p-4 shadow-ui sm:inset-x-auto sm:inset-y-3 sm:end-3 sm:max-h-none sm:w-72 lg:static lg:inset-auto">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-base font-semibold">{fill(t.people, { n: list.length })}</h2>
        <button type="button" onClick={onClose} aria-label={t.dismiss} className="grid h-11 w-11 place-items-center rounded-full text-ui-muted hover:bg-ui-surface-2">
          <X className="h-4 w-4" aria-hidden />
        </button>
      </div>
      <ul className="flex-1 space-y-2 overflow-y-auto">
        {list.map((p) => (
          <li key={String(p.userId)} className="flex items-center gap-2 text-sm">
            <Avatar name={p.name} size={28} />
            <span className="min-w-0 flex-1 truncate" dir="auto">{p.name}</span>
            {p.muted ? <MicOff className="h-4 w-4 text-ui-danger" role="img" aria-label={t.muted} /> : <Mic className="h-4 w-4 text-ui-muted" aria-hidden />}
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
