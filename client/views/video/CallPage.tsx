'use client'

import { CallRoom } from './CallRoom'
import type { CallKind } from '@/lib/api/video'

export function CallPage({ kind, id }: { kind: CallKind; id: string }) {
  return <CallRoom kind={kind} id={id} />
}
