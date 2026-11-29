import { BRAND } from "./brand";

/**
 * The From header. Inboxes show the sender's name rather than the bare address:
 * FROM_EMAIL may carry its own ("Name <addr>"); otherwise FROM_NAME, and the
 * brand when neither names one (so "<addr>" alone never goes out nameless).
 */
export function senderFrom(fromEmail: string, fromName?: string): { name: string; address: string } {
  const m = /^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/.exec(fromEmail);
  const address = (m ? m[2]! : fromEmail).trim();
  const name = (m ? m[1]!.trim() : "") || fromName?.trim() || BRAND.name;
  return { name, address };
}
