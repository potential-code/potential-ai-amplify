import type { CSSProperties } from 'react'

/**
 * How a person's video sits in its tile (FYA c32cce88 and 94eedb0d, staging).
 *
 * Zoom's player fills whatever box it is given and crops the overflow, and
 * the SDK crops every camera to 16:9 unless it starts with `originalRatio`.
 * Together they made a phone's portrait picture look zoomed in on a laptop,
 * and a laptop's landscape picture a narrow middle band on a phone. So the
 * camera starts with `originalRatio`, and big tiles (the stage, the event
 * grid) size the player to the video's real shape and centre it ("contain").
 * Small insets fill ("cover"), which reads better at that size.
 *
 * Kept free of React and the SDK so it can be tested on its own.
 */

/** Zoom's default shape, until `video-aspect-ratio-change` says otherwise. */
export const DEFAULT_ASPECT = 16 / 9
/** A phone held upright films portrait. */
export const PORTRAIT_PHONE_ASPECT = 3 / 4

export type Fit = 'contain' | 'cover' | 'auto'

/**
 * How each place shows video, the way Zoom and Teams do on a phone (Mamoon, 29 Nov):
 * the main picture fills the screen when its shape is close to the screen's,
 * and shows whole (thin bars) when it isn't, such as a laptop's landscape
 * picture on an upright phone. Small insets (your own picture) always fill.
 */
export function fitFor(where: 'stage' | 'grid' | 'inset'): Fit {
  return where === 'inset' ? 'cover' : 'auto'
}

/** Fill when filling crops little (shapes within 35% of each other); otherwise show the whole picture. */
export const FILL_TOLERANCE = 1.35
export function smartFit(videoAspect: number, boxAspect: number): 'contain' | 'cover' {
  if (!(videoAspect > 0) || !(boxAspect > 0) || !Number.isFinite(videoAspect) || !Number.isFinite(boxAspect)) return 'contain'
  const r = videoAspect > boxAspect ? videoAspect / boxAspect : boxAspect / videoAspect
  return r <= FILL_TOLERANCE ? 'cover' : 'contain'
}

/**
 * The shape to draw a video at: what Zoom reported for this person, else, for
 * your own camera on a phone held upright, portrait (Zoom reports your own
 * shape late, and a 16:9 guess crops an upright phone's picture), else 16:9.
 */
export function videoAspect(known: number | undefined, opts: { mine?: boolean; mobile?: boolean; portrait?: boolean } = {}): number {
  if (known && Number.isFinite(known) && known > 0) return known
  if (opts.mine && opts.mobile && opts.portrait) return PORTRAIT_PHONE_ASPECT
  return DEFAULT_ASPECT
}

/**
 * The player's box inside a "contain" tile: as wide as the tile allows, as
 * tall as the shape needs, never past either edge. Needs a size container
 * (`containerType: size`) around it for the cq units.
 */
export function containBox(aspect: number): CSSProperties {
  const ratio = aspect > 0 && Number.isFinite(aspect) ? aspect : DEFAULT_ASPECT
  return { width: `min(100cqw, calc(100cqh * ${ratio}))`, height: 'auto', aspectRatio: String(ratio) }
}

/**
 * The same box in pixels, for a tile of `w` x `h` (what `containBox` comes to
 * in the browser). Used by the tests and the screenshot checks.
 */
export function containSize(w: number, h: number, aspect: number): { width: number; height: number } {
  const ratio = aspect > 0 && Number.isFinite(aspect) ? aspect : DEFAULT_ASPECT
  const width = Math.min(w, h * ratio)
  return { width, height: width / ratio }
}

/**
 * Zoom's own stylesheet forces `position: relative` on <video-player-container>,
 * which beats a class such as `absolute inset-0`: the container is then only as
 * tall as its contents, and a centring wrapper inside it collapses it to 0px
 * (FYA 94eedb0d: the other person's video vanished). Inline styles outrank
 * the SDK's stylesheet, so the container is always sized with this.
 */
export const PLAYER_CONTAINER_STYLE: CSSProperties = { position: 'absolute', inset: 0, display: 'block' }

/**
 * Columns for the event grid. Phones stack two people (each gets a 16:9 tile,
 * as Zoom keeps on mobile; 942e917), and pair from three.
 */
export function gridColumns(count: number): string {
  if (count <= 1) return 'grid-cols-1'
  if (count === 2) return 'grid-cols-1 sm:grid-cols-2'
  if (count <= 4) return 'grid-cols-2'
  if (count <= 9) return 'grid-cols-2 sm:grid-cols-3'
  return 'grid-cols-3 sm:grid-cols-4'
}
