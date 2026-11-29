'use client'

/**
 * Admin → Mentor sessions: every upcoming session and the last 30 days, how
 * each is held (in the platform on the Zoom Video SDK, or the mentor's own
 * link), the call's state, who joined when, "Join as support" (only with
 * VIDEO_SUPPORT_JOIN on the server) and the "Record video sessions" switch
 * (off by default, audited, unavailable until the server can record). Join
 * links are personal and never shown here. Ported from Tatawwar's view,
 * without its Zoom Meetings host pool.
 */
import { useMemo, useState } from 'react'
import Link from 'next/link'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CircleDot, Headset, Users, Video, X } from 'lucide-react'
import { toast } from 'sonner'
import { AdminLayout } from '@/components/admin/AdminLayout'
import { btn, Card, EmptyState, FilterChips, PageHeader, Skeleton } from '@/components/kit'
import { adminTableClass, IconButton, Pill, TableCard } from '@/components/admin/ui'
import { Switch } from '@/components/ui/switch'
import { callBrand } from '@/lib/video/brand'
import {
  apiSetVideoRecording,
  fetchAdminMentorSessions,
  fetchVideoSettings,
  sessionErrorMessage,
  type AdminMentorSession,
  type CallAttendance,
  type CallStatus,
} from '@/lib/api/adminMentorSessions'
import { cn } from '@/lib/utils'

type Tab = 'upcoming' | 'past'

const when = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Dubai', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso))
const time = (iso: string) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Dubai', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso))

const isUpcoming = (s: AdminMentorSession, now: number) => s.status === 'confirmed' && Date.parse(s.endsAt) > now

const CALL_LABEL: Record<CallStatus, string> = {
  scheduled: 'Scheduled',
  open: 'Room open',
  live: 'Live now',
  ended: 'Ended',
  cancelled: 'Cancelled',
  not_in_platform: 'Not in the platform',
}

function StatusPill({ s }: { s: AdminMentorSession }) {
  if (s.status === 'cancelled') return <Pill tone="line">Cancelled</Pill>
  if (s.provider !== 'videosdk') return <Pill tone="neutral">{s.linkKind === 'none' ? 'No link' : 'Mentor’s link'}</Pill>
  const c = s.video.status
  return (
    <Pill tone={c === 'live' ? 'ok' : c === 'open' ? 'brand' : c === 'ended' ? 'line' : 'neutral'} dot={c === 'live'}>
      {CALL_LABEL[c]}
    </Pill>
  )
}

function Joined({ a }: { a: CallAttendance }) {
  return (
    <li className="flex items-center justify-between gap-3 text-[13px]">
      <span className="min-w-0 truncate">
        <span className="font-medium text-ui-text">{a.name}</span>{' '}
        <span className="text-ui-muted">{a.role === 'host' ? '(mentor)' : a.role === 'support' ? '(support)' : '(learner)'}</span>
      </span>
      <span className="shrink-0 text-ui-muted tabular-nums">
        {a.online ? (
          <span className="inline-flex items-center gap-1 font-semibold text-ui-ok">
            <CircleDot className="h-3.5 w-3.5" aria-hidden /> in the call
          </span>
        ) : a.joinedAt ? (
          `${time(a.joinedAt)}–${a.leftAt ? time(a.leftAt) : '…'} · ${a.minutes} min`
        ) : (
          'Got a pass, didn’t join'
        )}
      </span>
    </li>
  )
}

function SessionPanel({ s, supportJoin, onClose }: { s: AdminMentorSession; supportJoin: boolean; onClose: () => void }) {
  const inPlatform = s.provider === 'videosdk'
  const open = inPlatform && (s.video.status === 'open' || s.video.status === 'live')
  return (
    <Card className="flex flex-col gap-4 p-5 shadow-ui" data-testid="session-panel">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-ui-text">
            {s.mentor.name} · {s.learner.name}
          </h2>
          <p className="text-[13px] text-ui-muted">{when(s.startsAt)} – {time(s.endsAt)} (UAE)</p>
        </div>
        <IconButton label="Close" icon={X} onClick={onClose} />
      </div>
      <dl className="flex flex-col gap-2 text-[13px]">
        <div className="flex justify-between gap-3">
          <dt className="text-ui-muted">Held</dt>
          <dd className="font-medium text-ui-text">{inPlatform ? `In ${callBrand.name}, in the browser` : 'On the mentor’s own link'}</dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt className="text-ui-muted">Status</dt>
          <dd>
            <StatusPill s={s} />
          </dd>
        </div>
      </dl>
      {inPlatform && (
        <section aria-label="Who joined" className="flex flex-col gap-2 border-t border-ui-line pt-4">
          <h3 className="flex items-center gap-1.5 text-sm font-semibold text-ui-text">
            <Users className="h-4 w-4" aria-hidden /> Who joined
          </h3>
          {s.video.attendance.length ? (
            <ul className="flex flex-col gap-1.5">
              {s.video.attendance.map((a) => (
                <Joined key={`${a.userId}-${a.role}`} a={a} />
              ))}
            </ul>
          ) : (
            <p className="text-[13px] text-ui-muted">Nobody has joined yet.</p>
          )}
        </section>
      )}
      {inPlatform && supportJoin && open && (
        <div className="flex flex-col gap-2 border-t border-ui-line pt-4">
          <Link href={`/session/${s.id}?support=1`} className={cn(btn({ variant: 'secondary' }), 'w-full')}>
            <Headset className="h-4 w-4" aria-hidden />
            Join as support
          </Link>
          <p className="text-xs text-ui-muted">You join visibly, as “{callBrand.name} support”. Everyone in the call sees you, and the join is in the audit log.</p>
        </div>
      )}
    </Card>
  )
}

function RecordingCard() {
  const qc = useQueryClient()
  const { data, isLoading } = useQuery({ queryKey: ['admin', 'video-settings'], queryFn: fetchVideoSettings })
  const set = useMutation({
    mutationFn: apiSetVideoRecording,
    onSuccess: (next) => {
      qc.setQueryData(['admin', 'video-settings'], next)
      toast.success(next.recording.enabled ? 'New calls will be recorded' : 'New calls won’t be recorded')
    },
    onError: (e) => toast.error(sessionErrorMessage(e, 'Couldn’t change recording')),
  })
  const r = data?.recording
  return (
    <Card className="mb-6 flex flex-col gap-3 p-5 shadow-ui sm:flex-row sm:items-center sm:justify-between" data-testid="recording-card">
      <div className="min-w-0">
        <h2 className="text-[15px] font-semibold text-ui-text">Record video sessions</h2>
        <p className="mt-0.5 text-[13px] text-ui-muted">
          Off by default. When on, calls that start from now on are recorded, and everyone sees “This call is recorded” before and during the call. A call
          already under way keeps its setting. Every change is in the audit log.
        </p>
        {r && !r.available && <p className="mt-1.5 text-[13px] font-medium text-ui-danger">{r.unavailableReason}</p>}
      </div>
      {isLoading || !r ? (
        <Skeleton className="h-6 w-11" />
      ) : (
        <label className="flex shrink-0 items-center gap-2 text-sm font-medium text-ui-text">
          <Switch
            checked={r.enabled}
            disabled={set.isPending || (!r.available && !r.enabled)}
            onCheckedChange={(v) => set.mutate(v)}
            aria-label="Record video sessions"
            className="data-[state=checked]:bg-ui-brand"
          />
          {r.enabled ? 'On' : 'Off'}
        </label>
      )}
    </Card>
  )
}

export default function MentorSessionsAdmin() {
  const { data, isLoading, error } = useQuery({ queryKey: ['admin', 'mentor-sessions'], queryFn: fetchAdminMentorSessions, refetchInterval: 30_000 })
  const [tab, setTab] = useState<Tab>('upcoming')
  const [selected, setSelected] = useState<string | null>(null)
  const [now] = useState(() => Date.now())
  const sessions = useMemo(() => data?.sessions ?? [], [data])
  const upcoming = useMemo(() => sessions.filter((s) => isUpcoming(s, now)).sort((a, b) => a.startsAt.localeCompare(b.startsAt)), [sessions, now])
  const past = useMemo(() => sessions.filter((s) => !isUpcoming(s, now)), [sessions, now])
  const rows = tab === 'upcoming' ? upcoming : past
  const picked = sessions.find((s) => s.id === selected) ?? null
  const v = data?.videoSdk

  return (
    <AdminLayout>
      <PageHeader
        title="Mentor sessions"
        subtitle={`Upcoming sessions and the last 30 days: how each is held, the call’s status and who joined. Calls in ${callBrand.name} run in the browser, with no Zoom app.`}
      />
      {v && !v.configured && (
        <p className="mb-4 rounded-[10px] bg-ui-surface-2 px-4 py-3 text-[13px] text-ui-muted" role="note">
          Calls in {callBrand.name} aren’t switched on: the server has no Zoom Video SDK keys (ZOOM_VIDEO_SDK_KEY, ZOOM_VIDEO_SDK_SECRET), so new sessions use the
          mentor’s own link.
        </p>
      )}
      <RecordingCard />
      <FilterChips<Tab>
        label="Sessions"
        className="mb-4"
        active={tab}
        onChange={setTab}
        options={[
          { value: 'upcoming', label: 'Upcoming', count: upcoming.length },
          { value: 'past', label: 'Past and cancelled', count: past.length },
        ]}
      />
      <div className={cn('grid gap-4', picked && 'lg:grid-cols-[minmax(0,1fr)_360px]')}>
        <TableCard>
          {isLoading ? (
            <div className="flex flex-col gap-2 p-5">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-10 w-full" />
              ))}
            </div>
          ) : error ? (
            <EmptyState title="Couldn’t load the sessions" body={sessionErrorMessage(error, 'Please try again.')} />
          ) : rows.length === 0 ? (
            <EmptyState icon={Video} title={tab === 'upcoming' ? 'No upcoming sessions' : 'No past sessions in the last 30 days'} />
          ) : (
            <table className={adminTableClass}>
              <thead>
                <tr>
                  <th>When (UAE)</th>
                  <th>Mentor</th>
                  <th>Learner</th>
                  <th>Call</th>
                  <th>Joined</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((s) => (
                  <tr key={s.id} className={cn('cursor-pointer', selected === s.id && 'bg-ui-brand-soft')} onClick={() => setSelected(s.id)} data-testid="session-row">
                    <td className="whitespace-nowrap">
                      <button type="button" className="text-left font-medium text-ui-text hover:underline" onClick={() => setSelected(s.id)}>
                        {when(s.startsAt)}
                      </button>
                    </td>
                    <td>{s.mentor.name}</td>
                    <td>{s.learner.name}</td>
                    <td>
                      <StatusPill s={s} />
                    </td>
                    <td className="text-ui-muted tabular-nums">
                      {s.provider === 'videosdk' ? `${s.video.attendance.filter((a) => a.joinedAt).length} of 2` : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </TableCard>
        {picked && <SessionPanel s={picked} supportJoin={!!v?.supportJoin} onClose={() => setSelected(null)} />}
      </div>
    </AdminLayout>
  )
}
