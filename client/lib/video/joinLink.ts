/**
 * Where a session's or event's join button goes. The call page in this
 * platform (linkKind 'platform', /session/<id> or /live/<id>) opens in the
 * same tab; any other meeting link (a Zoom link, the mentor's own link)
 * opens in a new tab. The server sends absolute URLs (emails need them):
 * the platform's own are cut to their path here.
 */
export function isPlatformLink(kind: string | null | undefined): boolean {
  return kind === 'platform'
}

export function joinLinkProps(url: string, kind?: string | null): { href: string; target?: '_blank'; rel?: string } {
  if (isPlatformLink(kind)) {
    try {
      const u = new URL(url, 'http://local.invalid')
      return { href: `${u.pathname}${u.search}` }
    } catch {
      return { href: url }
    }
  }
  return { href: url, target: '_blank', rel: 'noopener noreferrer' }
}
