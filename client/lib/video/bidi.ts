/**
 * A person's name inside a sentence, isolated from the text around it
 * (FSI … PDI), so a Latin name in an Arabic sentence keeps its own order:
 * "مع Layla H." and not ".Layla H مع" (FYA isolates names the same way).
 * Only for text: avatars take the bare name.
 */
export const isolate = (name: string | null | undefined): string => (name ? `⁨${name}⁩` : '')
