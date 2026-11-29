'use client'

import { useMockCall } from '@/lib/video/useMockCall'
import { CallScreen, type CallScreenProps } from '../CallScreen'

/** The call on the mock engine (NEXT_PUBLIC_VIDEO_SDK_MOCK=1): no network, no Zoom. */
export default function MockCallScreen(props: CallScreenProps) {
  return <CallScreen {...props} useEngine={useMockCall} />
}
