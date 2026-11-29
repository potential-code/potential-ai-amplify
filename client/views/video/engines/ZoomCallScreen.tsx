'use client'

import { useZoomCall } from '@/lib/video/useZoomCall'
import { CallScreen, type CallScreenProps } from '../CallScreen'

/** The call on Zoom's Video SDK: its own chunk (loaded with ssr: false from CallRoom). */
export default function ZoomCallScreen(props: CallScreenProps) {
  return <CallScreen {...props} useEngine={useZoomCall} />
}
