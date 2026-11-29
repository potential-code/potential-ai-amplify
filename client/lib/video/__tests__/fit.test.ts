import { describe, it, expect } from 'bun:test'
import { DEFAULT_ASPECT, PLAYER_CONTAINER_STYLE, PORTRAIT_PHONE_ASPECT, containBox, containSize, fitFor, gridColumns, smartFit, videoAspect } from '../fit'
import { LAST_MINUTES_MS, SESSION_GRACE_MS, clockText, countdownTarget, hardEndOf, msToNextPhase, timePhase } from '../timing'
import { callT, callLocales } from '../copy'
import { isolate } from '../bidi'

describe('video fit: no zoomed-in or cropped pictures (FYA c32cce88 / 94eedb0d)', () => {
  it('shows the whole picture on the stage and in the grid, and fills small insets', () => {
    expect(fitFor('stage')).toBe('auto')
    expect(fitFor('grid')).toBe('auto')
    expect(fitFor('inset')).toBe('cover')
  })

  it('uses the shape Zoom reported, else portrait for your own upright phone, else 16:9', () => {
    expect(videoAspect(4 / 3)).toBe(4 / 3)
    expect(videoAspect(0.5625, { mine: true, mobile: true, portrait: true })).toBe(0.5625)
    expect(videoAspect(undefined, { mine: true, mobile: true, portrait: true })).toBe(PORTRAIT_PHONE_ASPECT)
    // A phone turned sideways, a laptop, someone else's phone: 16:9 until Zoom says.
    expect(videoAspect(undefined, { mine: true, mobile: true, portrait: false })).toBe(DEFAULT_ASPECT)
    expect(videoAspect(undefined, { mine: true, mobile: false, portrait: true })).toBe(DEFAULT_ASPECT)
    expect(videoAspect(undefined, { mine: false, mobile: true, portrait: true })).toBe(DEFAULT_ASPECT)
    // Nonsense from the SDK never reaches the layout.
    for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) expect(videoAspect(bad)).toBe(DEFAULT_ASPECT)
  })

  it('fits a laptop picture on a phone and a phone picture on a laptop without cropping', () => {
    // A laptop's 16:9 in a portrait phone's stage (351 x 560): full width, letterboxed.
    const onPhone = containSize(351, 560, 16 / 9)
    expect(onPhone.width).toBe(351)
    expect(onPhone.height).toBeCloseTo(197.4, 1)
    // A phone's 3:4 portrait in a laptop's stage (1240 x 594): full height, pillarboxed.
    const onLaptop = containSize(1240, 594, 3 / 4)
    expect(onLaptop.height).toBe(594)
    expect(onLaptop.width).toBeCloseTo(445.5, 1)
    // FYA's measured case: a 16:9 picture in a 1240 x 594 tile is 1056 x 594.
    const fya = containSize(1240, 594, 16 / 9)
    expect(Math.round(fya.width)).toBe(1056)
    expect(fya.height).toBe(594)
    // Never larger than the tile, whatever the shape.
    for (const a of [0.5, 0.75, 1, 4 / 3, 16 / 9, 2.4]) {
      const s = containSize(800, 450, a)
      expect(s.width).toBeLessThanOrEqual(800)
      expect(s.height).toBeLessThanOrEqual(450.0001)
      expect(s.width / s.height).toBeCloseTo(a, 6)
    }
  })

  it('sizes the player box with container units at the real shape', () => {
    expect(containBox(3 / 4)).toEqual({ width: 'min(100cqw, calc(100cqh * 0.75))', height: 'auto', aspectRatio: '0.75' })
    expect(containBox(-2).aspectRatio).toBe(String(DEFAULT_ASPECT))
  })

  it("sizes Zoom's container inline, so the SDK's position:relative can't collapse it", () => {
    expect(PLAYER_CONTAINER_STYLE).toEqual({ position: 'absolute', inset: 0, display: 'block' })
  })

  it('stacks two people on phones and pairs them from three (942e917)', () => {
    expect(gridColumns(1)).toBe('grid-cols-1')
    expect(gridColumns(2)).toBe('grid-cols-1 sm:grid-cols-2')
    expect(gridColumns(4)).toBe('grid-cols-2')
    expect(gridColumns(6)).toBe('grid-cols-2 sm:grid-cols-3')
    expect(gridColumns(16)).toBe('grid-cols-3 sm:grid-cols-4')
  })
})

describe('call timing: 5 minutes left, then the call ends for everyone', () => {
  const endsAt = '2026-12-01T10:30:00.000Z'
  const end = Date.parse(endsAt)

  it("ends a session 5 minutes after its end unless the server says when", () => {
    expect(SESSION_GRACE_MS).toBe(5 * 60_000)
    expect(hardEndOf({ kind: 'session', endsAt })).toBe(end + SESSION_GRACE_MS)
    expect(hardEndOf({ kind: 'session', endsAt, hardEndsAt: '2026-12-01T10:33:00.000Z' })).toBe(end + 3 * 60_000)
    expect(hardEndOf({ kind: 'session', endsAt, hardEndsAt: null })).toBe(end + SESSION_GRACE_MS)
    expect(hardEndOf({ kind: 'session', endsAt, hardEndsAt: 'not a date' })).toBe(end + SESSION_GRACE_MS)
  })

  it('gives live events no hard end unless the server sends one', () => {
    expect(hardEndOf({ kind: 'event', endsAt })).toBeNull()
    expect(countdownTarget({ kind: 'event', endsAt })).toBe(end)
    expect(hardEndOf({ kind: 'event', endsAt, hardEndsAt: '2026-12-01T10:40:00.000Z' })).toBe(end + 10 * 60_000)
  })

  it('counts the pill down to the hard end', () => {
    const target = countdownTarget({ kind: 'session', endsAt })
    expect(target).toBe(end + SESSION_GRACE_MS)
    expect(clockText(target - (end - 25 * 60_000))).toBe('30:00')
    expect(clockText(5 * 60_000)).toBe('5:00')
    expect(clockText(1)).toBe('0:01')
    expect(clockText(0)).toBe('0:00')
    expect(clockText(-5000)).toBe('0:00')
    expect(clockText(3_723_000)).toBe('1:02:03')
  })

  it('turns to the last 5 minutes at the scheduled end, and over at the hard end', () => {
    const target = end + SESSION_GRACE_MS
    expect(LAST_MINUTES_MS).toBe(5 * 60_000)
    expect(timePhase(end - 1000, target)).toBe('normal')
    expect(timePhase(end, target)).toBe('last')
    expect(timePhase(target - 1, target)).toBe('last')
    expect(timePhase(target, target)).toBe('over')
    expect(timePhase(target + 60_000, target)).toBe('over')
  })

  it('wakes exactly when the phase changes, and not after the end', () => {
    const target = end + SESSION_GRACE_MS
    expect(msToNextPhase(end - 60_000, target)).toBe(60_000)
    expect(msToNextPhase(end + 60_000, target)).toBe(4 * 60_000)
    expect(msToNextPhase(target, target)).toBeNull()
  })

  it('says it in every language the call screens have, with {time} kept for the bidi-isolated clock', () => {
    for (const lang of callLocales) {
      const t = callT(lang)
      for (const s of [t.lastMinutes, t.timeLeft]) expect(s).toContain('{time}')
      expect(t.lastMinutes).toContain('5')
      expect(t.postTimeUpTitle.length).toBeGreaterThan(0)
      expect(t.notRecorded.length).toBeGreaterThan(0)
    }
  })
})

describe('names inside sentences', () => {
  it('isolates a name so its trailing full stop stays with it in Arabic', () => {
    expect(isolate('Layla H.')).toBe('\u2068Layla H.\u2069')
    expect(isolate(null)).toBe('')
    expect(isolate('')).toBe('')
  })
})

describe('smartFit (Zoom/Teams style)', () => {
  it('an upright phone picture fills an upright phone stage', () => {
    expect(smartFit(3 / 4, 390 / 640)).toBe('cover')
  })
  it('a laptop picture fills a laptop stage', () => {
    expect(smartFit(16 / 9, 1400 / 760)).toBe('cover')
  })
  it("a laptop's landscape picture on an upright phone shows whole, not cropped to a sliver", () => {
    expect(smartFit(16 / 9, 390 / 640)).toBe('contain')
  })
  it("a phone's portrait picture on a laptop shows whole", () => {
    expect(smartFit(3 / 4, 16 / 9)).toBe('contain')
  })
  it('unknown sizes never crop', () => {
    expect(smartFit(0, 1)).toBe('contain')
    expect(smartFit(1, 0)).toBe('contain')
  })
})
