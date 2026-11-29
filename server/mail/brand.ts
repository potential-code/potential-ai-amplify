import { CONTACT_EMAIL } from "../../shared/contact";

/**
 * The brand every email is drawn in: the one place for AI Amplify's name, domain,
 * footer, logo and colours. Templates read it as `brand` (`@root.brand` inside
 * partials) and never hard-code a colour or the programme's name.
 *
 * Potential email design (29 Nov 2026): one white card with a dark brand band
 * and the WHITE logo on top, a 3px accent strip, a dark code panel, hairline
 * info rows and a night footer band. It is built for Outlook dark mode, which
 * inverts light colours but leaves images and dark fills alone. Compact v2
 * spacing (29 Nov 2026): a code email fits one Outlook reading pane unscrolled.
 *
 * Colours come from client/app/globals.css (brand-primary #652d90, -dark
 * #4a2168, accent #9e77ff). Buttons use the site's own primary button (white
 * on #652d90, 9:1). The header used to show only the generic Potential logo;
 * it now shows the AI Amplify lockup (client/public/images/ai-amplify-logo.png
 * in white).
 */
export const BRAND = {
  name: "AI Amplify",
  /** What the programme is, under the name in the footer. */
  tagline: "Amplify your business with AI",
  /** First footer line. */
  programme: "AI Amplify · a Potential.org programme",
  domain: "aiamplify.potential.org",
  /** Copyright holder on the footer's last line. */
  copyright: "Potential.org",
  /** Shown in every footer; shared/contact.ts is the one source. */
  contactEmail: CONTACT_EMAIL,
  /**
   * White lockup for the dark band (client/public/images, a 2x+ PNG). width and
   * height are the DISPLAY size: about 29px tall (compact v2), the file's own
   * aspect ratio; the high-resolution file stays the same.
   */
  logo: {
    path: "/images/email-logo-white.png",
    width: 137,
    height: 29,
    alt: "AI Amplify – Amplify your business with AI, powered by potential.org",
  },
  colors: {
    /** Header band. */
    band: "#4a2168",
    /** Footer band and code panel. */
    night: "#1c0b2b",
    /** Strip under the band, code label, footer link (all on dark). */
    accent: "#9e77ff",
    /** Labels and links on the white body. */
    accentText: "#652d90",
    /** Headings and strong values. */
    ink: "#160c22",
    /** Paragraphs. */
    body: "#3a2f4a",
    /** Small print. */
    small: "#6a5f7a",
    /** Info-row rules. */
    hairline: "#e6e0ee",
    /** Secondary text on the footer band. */
    footerText: "#cfc4e0",
    button: "#652d90",
    buttonText: "#ffffff",
  },
  font: "'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, Helvetica, Arial, sans-serif",
} as const;

export type Brand = typeof BRAND;
