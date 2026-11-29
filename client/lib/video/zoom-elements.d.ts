import type { DetailedHTMLProps, HTMLAttributes } from 'react'

/**
 * Zoom's Video SDK draws every video into a `<video-player>` custom element,
 * which must sit inside a `<video-player-container>` (the SDK registers both
 * when it loads). Declared so the call screen can render the container.
 */
declare module 'react' {
  namespace JSX {
    interface IntrinsicElements {
      'video-player-container': DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement>
    }
  }
}
