/**
 * The words on the call screens (/session/<id>, /live/<id>): lobby, device
 * check, the call, and the error and ended states. {brand} is the platform's
 * name (lib/video/brand.ts), so the same copy ports between sister platforms.
 *
 * AI Amplify's interface is in English, so there is one dictionary; an Arabic one
 * would be one more entry in CALL_COPY (the screens already handle RTL).
 */
export type Locale = 'en' | 'ar'

/** Replaces {name} placeholders. */
export function fill(text: string, values: Record<string, string | number>): string {
  return text.replace(/\{(\w+)\}/g, (all, key: string) => (key in values ? String(values[key]) : all))
}

export const callEn = {
  pageTitleSession: 'Mentoring session',
  pageTitleEvent: 'Live event',
  with: 'with {name}',
  back: 'Back',
  loading: 'Getting your call ready…',
  connecting: 'Connecting…',
  inBrowser: 'In {brand}, in your browser. No Zoom app needed.',
  recorded: 'This call is recorded',
  recordedBody: 'This call is recorded. Joining means the recording includes you.',
  notRecorded: 'Not recorded',
  // Lobby states
  readyTitle: 'Your call is open',
  readyBodyHost: 'When you’re ready, check your camera and microphone, then join. {name} can join at any time.',
  readyBodyGuest: 'Check your camera and microphone, then join. {name} will be there at the start time.',
  readyBodyEvent: 'Check your camera and microphone, then join.',
  hostHere: '{name} is in the call.',
  hostNotYet: '{name} hasn’t joined yet. You can still go in and wait there.',
  continue: 'Check my camera and microphone',
  tooEarlyTitle: 'It’s a little early',
  tooEarlyBody: 'The call opens a few minutes before it starts, at {time}.',
  opensIn: 'Opens in',
  endedTitle: 'This call has finished',
  endedBody: 'The call closed shortly after its end time.',
  cancelledTitle: 'This session was cancelled',
  cancelledBody: 'It won’t take place. You can book another time from your dashboard.',
  elsewhereTitle: 'This session isn’t held in {brand}',
  elsewhereBody: 'Use the meeting link on your dashboard.',
  unavailableTitle: 'Calls in {brand} aren’t switched on yet',
  unavailableBody: 'Please try again later, or use the link on your dashboard.',
  goToDashboard: 'Go to my dashboard',
  // Errors
  forbiddenTitle: 'This call isn’t yours',
  forbiddenBody: 'Only the people in this session can join. Check that you’re signed in with the right account.',
  notFoundTitle: 'We couldn’t find this call',
  notFoundBody: 'The link may be wrong, or the session was removed.',
  offlineTitle: 'You seem to be offline',
  offlineBody: 'Check your internet connection, then try again.',
  errorTitle: 'Something went wrong',
  errorBody: 'Please try again. If it keeps happening, try another browser.',
  tryAgain: 'Try again',
  joinFailed: {
    timeout: 'The call is taking too long to connect. Check your connection, then try again. On an iPhone, make sure Safari is up to date.',
    permission: 'Your browser blocked the camera or microphone. Allow them for this site (the icon next to the address), then try again.',
    network: 'We couldn’t reach the call. Check your connection (a work or school network may block video calls), then try again.',
    unsupported: 'This browser can’t join calls. Use the latest Chrome, Edge, Firefox or Safari.',
    token: 'Your join pass didn’t work. Try again; if it keeps happening, reload the page.',
    ended: 'The call has ended.',
    unknown: 'We couldn’t join the call. Please try again.',
  },
  helpTitle: 'If it still doesn’t work',
  helpItems: [
    'Use the latest Chrome, Edge, Firefox or Safari (not an app’s built-in browser).',
    'Allow the camera and microphone for this site, then reload.',
    'Close other apps that use the camera, such as Zoom or Teams.',
    'Try another network if your school or office blocks video calls.',
  ],
  // Device check
  prejoinTitle: 'Check your camera and microphone',
  prejoinBody: 'Nobody can see or hear you until you join.',
  toggleCamera: 'Camera',
  toggleMic: 'Microphone',
  micLevel: 'Microphone level',
  selectCamera: 'Camera',
  selectMic: 'Microphone',
  deniedTitle: 'Camera or microphone blocked',
  deniedBody: 'Allow them for this site in your browser (the icon next to the address), then try again. You can also join without them.',
  noDeviceTitle: 'No camera or microphone found',
  noDeviceBody: 'You can still join and listen. Plug one in and try again to be seen or heard.',
  unsupportedTitle: 'This browser can’t join calls',
  unsupportedBody: 'Use the latest Chrome, Edge, Firefox or Safari.',
  problems: {
    insecure: 'This page must be opened over https to use the camera.',
    no_media: 'This browser doesn’t give websites the camera and microphone.',
    no_webassembly: 'This browser is missing a feature calls need (WebAssembly). Update it.',
    no_webrtc: 'This browser is missing a feature calls need (WebRTC). Update it.',
    in_app_browser: 'You’re in an app’s built-in browser. Open this page in Chrome or Safari instead.',
    firefox_android: 'Firefox on Android can’t join calls. Use Chrome.',
  },
  join: 'Join now',
  joining: 'Joining…',
  cancel: 'Cancel',
  browserNote: 'Works best in the latest Chrome, Edge, Firefox or Safari.',
  // The call
  you: 'You',
  waitingFor: 'Waiting for {name} to join…',
  waitingForAnyone: 'Waiting for others to join…',
  otherLeft: '{name} has left the call.',
  cameraIsOff: 'Camera off',
  muted: 'Muted',
  reconnecting: 'Reconnecting…',
  soundBlocked: 'Your browser paused the sound.',
  soundOn: 'Turn sound on',
  dismiss: 'Dismiss',
  notice: {
    camera: 'The camera didn’t start. Check that no other app is using it.',
    mic: 'The microphone didn’t start. Check your browser’s permission for this site.',
    share: 'Screen sharing didn’t start. Please try again.',
    shareBlocked: 'Screen sharing was blocked. On a Mac, allow your browser under System Settings → Privacy & Security → Screen Recording, then restart the browser.',
  },
  theirScreen: '{name}’s screen',
  youAreSharing: 'You’re sharing your screen',
  stopSharing: 'Stop sharing',
  timeLeft: '{time} left',
  timeUp: 'Time’s up',
  lastMinutes: '5 minutes left. The call ends for everyone at {time}.',
  people: '{n} in the call',
  peopleShort: 'People',
  controls: 'Call controls',
  mic: 'Mic',
  camera: 'Camera',
  share: 'Share',
  devices: 'Devices',
  devicesTitle: 'Camera and sound',
  speaker: 'Speaker',
  cameraFront: 'Front',
  cameraBack: 'Back',
  leave: 'Leave',
  end: 'End',
  leaveTitle: 'Leave the call?',
  leaveBody: 'You can come back while the call is open.',
  endTitle: 'End the call?',
  endBody: 'End it for everyone, or just leave and let it carry on.',
  endForAll: 'End for everyone',
  leaveOnly: 'Just leave',
  // After
  postTitle: 'You’ve left the call',
  postBody: 'You can rejoin while the call is open.',
  rejoin: 'Rejoin',
  postTimeUpTitle: 'The session’s time is up',
  postTimeUpBody: 'The call ended for everyone at its end time.',
  support: 'Joining as {brand} support. Everyone in the call can see you.',
} as const

export type CallT = typeof callEn

const CALL_COPY: Partial<Record<Locale, CallT>> = { en: callEn }

/** The languages the call screens have words for. */
export const callLocales = (Object.keys(CALL_COPY) as Locale[])

export const hasCallCopy = (lang: string | null | undefined): lang is Locale => !!lang && lang in CALL_COPY

export const callT = (lang: Locale): CallT => CALL_COPY[lang] ?? callEn
