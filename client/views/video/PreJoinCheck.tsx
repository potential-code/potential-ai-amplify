'use client'

import { useEffect, useMemo, useRef } from 'react'
import { AlertTriangle, Loader2, Mic, MicOff, Video, VideoOff } from 'lucide-react'
import { Button, Card, Field, inputClass } from '@/components/kit'
import { cn } from '@/lib/utils'
import { useMediaPreflight } from '@/lib/video/useMediaPreflight'
import { browserProblems, readBrowserEnv } from '@/lib/video/support'
import { isMobileDevice } from '@/lib/video/device'
import type { JoinPrefs } from '@/lib/video/callEngine'
import type { CallT } from './i18n'
import { HelpList, RecordedNotice } from './Lobby'

/**
 * The device check before joining (FYA's PreJoinCheck.tsx, in this
 * platform's theme): camera and microphone preview with a level meter, pick
 * devices (front/back only on phones, under Devices in the call), permission
 * help with a retry, and the browser check. Nothing is sent anywhere until
 * Join. `onJoin` receives `release`, which stops this preview first so the
 * call isn't competing with it for the camera.
 */
export function PreJoinCheck({
  t,
  recorded,
  joining,
  joinError,
  onJoin,
  onCancel,
}: {
  t: CallT
  recorded: boolean
  joining: boolean
  joinError: string | null
  onJoin: (release: () => void, prefs: JoinPrefs) => void
  onCancel: () => void
}) {
  const preflight = useMediaPreflight()
  const videoRef = useRef<HTMLVideoElement>(null)
  const problems = useMemo(() => browserProblems(readBrowserEnv()), [])
  const mobile = useMemo(() => isMobileDevice(), [])

  useEffect(() => {
    if (videoRef.current) videoRef.current.srcObject = preflight.stream
  }, [preflight.stream])

  const hasStream = preflight.status === 'granted' && !!preflight.stream
  const blocking = preflight.status === 'unsupported' || problems.includes('no_webrtc') || problems.includes('no_webassembly') || problems.includes('insecure')

  return (
    <Card className="w-full max-w-xl p-5 shadow-ui sm:p-6" data-testid="card-prejoin">
      <h1 className="text-xl font-semibold tracking-tight">{t.prejoinTitle}</h1>
      <p className="mt-1 text-sm text-ui-muted">{t.prejoinBody}</p>

      {/* The preview sits on the theme's dark palette, like the call itself. */}
      <div className="dark mt-4">
        <div className="relative flex aspect-video items-center justify-center overflow-hidden rounded-[14px] bg-ui-surface text-ui-muted">
          {hasStream ? (
            // Mirrored, as a self-view should be.
            <video ref={videoRef} autoPlay playsInline muted className={cn('h-full w-full -scale-x-100 object-cover', !preflight.videoEnabled && 'hidden')} />
          ) : preflight.status === 'checking' ? (
            <Loader2 className="h-7 w-7 animate-spin" aria-hidden />
          ) : (
            <VideoOff className="h-7 w-7" aria-hidden />
          )}
          {hasStream && !preflight.videoEnabled && <VideoOff className="h-7 w-7" aria-hidden />}
          {preflight.status === 'granted' && (
            <div className="absolute inset-x-3 bottom-3 flex items-center gap-2" dir="ltr">
              <DeviceToggle on={preflight.videoEnabled} label={t.toggleCamera} onClick={preflight.toggleVideo} icon={preflight.videoEnabled ? <Video className="h-[18px] w-[18px]" /> : <VideoOff className="h-[18px] w-[18px]" />} />
              <DeviceToggle on={preflight.audioEnabled} label={t.toggleMic} onClick={preflight.toggleAudio} icon={preflight.audioEnabled ? <Mic className="h-[18px] w-[18px]" /> : <MicOff className="h-[18px] w-[18px]" />} />
              <div className="h-2 flex-1 overflow-hidden rounded-full bg-ui-surface-2" role="meter" aria-label={t.micLevel} aria-valuenow={preflight.micLevel} aria-valuemin={0} aria-valuemax={100}>
                <div className="h-full bg-ui-ok transition-[width]" style={{ width: `${preflight.audioEnabled ? preflight.micLevel : 0}%` }} />
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="mt-4 flex flex-col gap-3">
        {problems.map((p) => (
          <Problem key={p} title={t.unsupportedTitle} body={t.problems[p]} />
        ))}
        {preflight.status === 'denied' && (
          <Problem title={t.deniedTitle} body={t.deniedBody} action={<Button size="sm" variant="secondary" onClick={preflight.retry}>{t.tryAgain}</Button>} />
        )}
        {preflight.status === 'partial' && <Problem title={t.noDeviceTitle} body={t.noDeviceBody} action={<Button size="sm" variant="secondary" onClick={preflight.retry}>{t.tryAgain}</Button>} />}
        {preflight.status === 'unsupported' && <Problem title={t.unsupportedTitle} body={t.unsupportedBody} />}

        {preflight.status === 'granted' && (preflight.cameras.length > 0 || preflight.microphones.length > 0) && (
          <div className="grid gap-3 sm:grid-cols-2">
            {/* Phones list every lens: the call offers front / back instead. */}
            {preflight.cameras.length > 0 && !mobile && (
              <Field label={t.selectCamera} htmlFor="prejoin-camera">
                <select id="prejoin-camera" className={cn(inputClass, 'appearance-auto')} value={preflight.selectedCameraId ?? ''} onChange={(e) => preflight.selectCamera(e.target.value)}>
                  {preflight.cameras.map((c) => (
                    <option key={c.deviceId} value={c.deviceId}>{c.label}</option>
                  ))}
                </select>
              </Field>
            )}
            {preflight.microphones.length > 0 && (
              <Field label={t.selectMic} htmlFor="prejoin-mic">
                <select id="prejoin-mic" className={cn(inputClass, 'appearance-auto')} value={preflight.selectedMicId ?? ''} onChange={(e) => preflight.selectMic(e.target.value)}>
                  {preflight.microphones.map((m) => (
                    <option key={m.deviceId} value={m.deviceId}>{m.label}</option>
                  ))}
                </select>
              </Field>
            )}
          </div>
        )}
        {recorded && <RecordedNotice t={t} />}
        {joinError && (
          <div role="alert" className="rounded-[10px] border border-ui-danger/30 bg-ui-danger-soft px-4 py-3 text-sm text-ui-danger">
            {joinError}
          </div>
        )}
        {joinError && <HelpList t={t} />}
      </div>

      <div className="mt-5 flex gap-2">
        <Button variant="ghost" onClick={onCancel} disabled={joining}>
          {t.cancel}
        </Button>
        <Button
          size="lg"
          className="flex-1"
          data-testid="button-join"
          disabled={joining || blocking}
          onClick={() =>
            onJoin(preflight.release, {
              // Nothing granted means nothing chosen: start with both on and let the call ask.
              videoOn: preflight.status === 'granted' ? preflight.videoEnabled : true,
              audioOn: preflight.status === 'granted' ? preflight.audioEnabled : true,
              cameraId: preflight.selectedCameraId,
              micId: preflight.selectedMicId,
            })
          }
        >
          {joining && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
          {joining ? t.joining : t.join}
        </Button>
      </div>
      <p className="mt-3 text-center text-xs text-ui-muted">{t.browserNote}</p>
    </Card>
  )
}

function DeviceToggle({ on, label, onClick, icon }: { on: boolean; label: string; onClick: () => void; icon: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-pressed={!on}
      // The preview is on the dark palette, where the danger colour is light: dark text (6.8:1), not white.
      className={cn('grid h-11 w-11 place-items-center rounded-full transition-colors', on ? 'bg-ui-surface-2 text-ui-text' : 'bg-ui-danger text-ui-bg')}
    >
      {icon}
    </button>
  )
}

function Problem({ title, body, action }: { title: string; body: string; action?: React.ReactNode }) {
  return (
    <div role="alert" className="flex items-start gap-3 rounded-[10px] border border-ui-danger/25 bg-ui-danger-soft px-4 py-3 text-sm">
      <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-ui-danger" aria-hidden />
      <div className="flex-1">
        <p className="font-semibold text-ui-text">{title}</p>
        <p className="mt-0.5 text-ui-muted">{body}</p>
        {action && <div className="mt-2">{action}</div>}
      </div>
    </div>
  )
}
