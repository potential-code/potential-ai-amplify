import handlebars from "handlebars";
import { readFile } from "node:fs/promises";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { BRAND } from "./brand";

// import.meta.url cannot be used here: esbuild bundles everything into a single
// dist/index.mjs, so import.meta.url always resolves to the bundle file rather
// than the original source file location. process.cwd() is reliable because the
// server's start script always runs from the server/ directory.
/** Directory where all .hbs email templates live. */
export const TEMPLATES_DIR = path.resolve(process.cwd(), "mail", "templates");

// Register every shared partial (layout, p, small, hi, button, codebox, info,
// inforow, link) once at load. readFileSync is intentional: this runs once at
// startup, not per request.
for (const file of readdirSync(path.join(TEMPLATES_DIR, "partials"))) {
  if (file.endsWith(".hbs")) {
    handlebars.registerPartial(file.slice(0, -4), readFileSync(path.join(TEMPLATES_DIR, "partials", file), "utf-8"));
  }
}

const str = (x: unknown) => (x === null || x === undefined ? "" : String(x));
/** `(concat a b c)`: joins its arguments into one string (escaped later like any value). */
handlebars.registerHelper("concat", (...args: unknown[]) => args.slice(0, -1).map(str).join(""));
/** `(lines a b c)`: the non-empty arguments, one per line (shown with white-space:pre-line). */
handlebars.registerHelper("lines", (...args: unknown[]) =>
  args.slice(0, -1).map(str).filter((s) => s.trim()).join("\n"),
);

const compiled = new Map<string, HandlebarsTemplateDelegate>();

async function compiledTemplate(templateName: string): Promise<HandlebarsTemplateDelegate> {
  // Guard against path-traversal: only allow safe filename characters.
  if (!/^[a-zA-Z0-9_-]+$/.test(templateName)) {
    throw new Error(`Invalid template name: "${templateName}"`);
  }
  const hit = compiled.get(templateName);
  if (hit) return hit;
  const templatePath = path.join(TEMPLATES_DIR, `${templateName}.hbs`);
  let source: string;
  try {
    source = await readFile(templatePath, "utf-8");
  } catch {
    throw new Error(
      `Email template "${templateName}" not found at ${templatePath}. ` +
        `Ensure server/mail/templates/${templateName}.hbs exists.`,
    );
  }
  const fn = handlebars.compile(source);
  compiled.set(templateName, fn);
  return fn;
}

export interface RenderedMail {
  html: string;
  text: string;
}

/**
 * Renders a template in the brand shell. `{{ }}` escapes every value, so
 * caller-, user- and model-supplied text can never inject HTML. The subject is
 * the email's heading and hidden preheader unless the template sets `heading`.
 */
export async function renderMail(
  templateName: string,
  context: Record<string, unknown>,
  subject: string,
): Promise<RenderedMail> {
  const fn = await compiledTemplate(templateName);
  const siteUrl = (process.env["FRONTEND_URL"] ?? "http://localhost:3000").replace(/\/$/, "");
  const html = fn({ siteUrl, year: new Date().getFullYear(), ...context, subject, brand: BRAND });
  return { html, text: htmlToText(html) };
}

/**
 * Plain-text part: the readable text with each link written out after its
 * label. Drops the <head>/<style> blocks, the hidden preheader and the logo,
 * decodes the entities the templates and Handlebars produce, squeezes blank runs.
 */
export function htmlToText(html: string): string {
  return html
    .replace(/<(head|style|script|title)\b[\s\S]*?<\/\1>/gi, "")
    .replace(/<div class="preheader"[\s\S]*?<\/div>/gi, "")
    .replace(/<img[^>]*>/gi, "")
    .replace(/<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (_m, href: string, label: string) => {
      const l = label.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
      // A link around the logo alone has no text: leave it out of the text version.
      if (!l) return "";
      if (href.startsWith("mailto:")) return l;
      const bare = href.replace(/^https?:\/\//, "").replace(/\/$/, "");
      return l === href || l === bare ? href : `${l} (${href})`;
    })
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|h[1-6]|li|tr|table)>/gi, "$&\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&mdash;/g, "—")
    .replace(/&ndash;/g, "–")
    .replace(/&middot;/g, "·")
    .replace(/&copy;/g, "©")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#x3D;/g, "=")
    .replace(/&#x60;/g, "`")
    .replace(/&#0?39;|&#x27;|&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/^[ \t]+|[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
