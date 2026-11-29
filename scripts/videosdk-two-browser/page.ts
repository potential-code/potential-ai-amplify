import ZoomVideo, { VideoQuality, type VideoPlayer } from '@zoom/videosdk'

const params = new URLSearchParams(location.search)
const host = params.get('host') === '1'
const name = params.get('name') ?? (host ? 'Host' : 'Guest')
const $ = (id: string) => document.getElementById(id)!
const log = (m: string) => {
  $('log').textContent = `${new Date().toLocaleTimeString()}  ${m}\n${$('log').textContent}`
}

const client = ZoomVideo.createClient()
const req = ZoomVideo.checkSystemRequirements()
log(`browser support: audio ${req.audio}, video ${req.video}, screen ${req.screen}; crossOriginIsolated ${window.crossOriginIsolated}`)

async function render() {
  const stream = client.getMediaStream()
  const grid = $('grid')
  for (const u of client.getAllUser()) {
    let tile = document.getElementById(`u${u.userId}`)
    if (!tile) {
      tile = document.createElement('div')
      tile.id = `u${u.userId}`
      tile.className = 'tile'
      tile.innerHTML = '<span></span>'
      grid.appendChild(tile)
    }
    tile.querySelector('span')!.textContent = `${u.displayName}${u.isHost ? ' (host)' : ''}${u.muted ? ' · muted' : ''}`
    const has = tile.querySelector('video-player')
    if (u.bVideoOn && !has) {
      const el = await stream.attachVideo(u.userId, VideoQuality.Video_360P)
      if ('nodeType' in (el as object)) tile.prepend(el as unknown as Node)
    } else if (!u.bVideoOn && has) {
      await stream.detachVideo(u.userId)
      has.remove()
    }
  }
  for (const tile of [...grid.querySelectorAll('.tile')]) if (!client.getAllUser().some((u) => `u${u.userId}` === tile.id)) tile.remove()
}

$('join').addEventListener('click', async () => {
  try {
    const res = await fetch('/token', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ host, name }) })
    const t = (await res.json()) as { token: string; topic: string; passcode: string; userName: string }
    await client.init('en-US', 'Global', { patchJsMedia: true, leaveOnPageUnload: true, enforceMultipleVideos: !window.crossOriginIsolated })
    for (const e of ['user-added', 'user-removed', 'user-updated', 'peer-video-state-change']) client.on(e as 'user-added', () => void render())
    client.on('connection-change', (p) => log(`connection: ${p.state}`))
    client.on('active-share-change', async (p) => {
      log(`share ${p.state} by ${p.userId}`)
      const slot = $('share')
      slot.innerHTML = ''
      if (p.state === 'Active') {
        const el = (await client.getMediaStream().attachShareView(p.userId)) as VideoPlayer
        slot.appendChild(el as unknown as Node)
      }
    })
    await client.join(t.topic, t.token, t.userName, t.passcode)
    log(`joined ${t.topic} as ${t.userName} (${host ? 'host, role_type 1' : 'participant, role_type 0'})`)
    const s = client.getMediaStream()
    await s.startAudio()
    await s.startVideo({ originalRatio: true })
    await render()
  } catch (err) {
    log(`join failed: ${JSON.stringify(err)}`)
  }
})
$('mute').addEventListener('click', async () => {
  const s = client.getMediaStream()
  if (s.isAudioMuted()) await s.unmuteAudio()
  else await s.muteAudio()
  log(`muted: ${s.isAudioMuted()}`)
})
$('cam').addEventListener('click', async () => {
  const s = client.getMediaStream()
  if (s.isCapturingVideo()) await s.stopVideo()
  else await s.startVideo({ originalRatio: true })
  await render()
})
$('sharebtn').addEventListener('click', async () => {
  const s = client.getMediaStream()
  const target = s.isStartShareScreenWithVideoElement() ? ($('sharevideo') as HTMLVideoElement) : ($('sharecanvas') as HTMLCanvasElement)
  try {
    await s.startShareScreen(target)
    log('sharing')
  } catch (err) {
    log(`share failed: ${JSON.stringify(err)}`)
  }
})
$('leave').addEventListener('click', async () => {
  await client.leave(host && confirm('End for everyone?'))
  log('left')
})
