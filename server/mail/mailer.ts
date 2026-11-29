import nodemailer, { type Transporter } from "nodemailer";
import { BRAND } from "./brand";
import { renderMail } from "./render";

export { htmlToText, renderMail } from "./render";

/**
 * Parameters for sending a templated email.
 */
export interface SendMailOptions {
  /** Recipient email address. */
  to: string;
  /** Email subject line. */
  subject: string;
  /** Template name (filename without .hbs extension) inside server/mail/templates/. */
  template: string;
  /** Data passed to the Handlebars template during rendering. */
  context: Record<string, unknown>;
  /** Optional file attachments (Nodemailer attachment format). */
  attachments?: Array<{
    filename: string;
    content: Buffer;
    contentType: string;
  }>;
}

/**
 * Builds the Nodemailer transporter appropriate for the current environment.
 *
 * In development: SMTP transport pointed at Mailpit (localhost:1025 by default).
 * In production: AWS SESv2 transport via @aws-sdk/client-sesv2.
 */
async function buildTransporter(): Promise<Transporter> {
  if (process.env["NODE_ENV"] !== "production") {
    // Development: use Mailpit (or any local SMTP sink).
    const host = process.env["SMTP_HOST"] ?? "localhost";
    const port = Number(process.env["SMTP_PORT"] ?? 1025);
    const user = process.env["SMTP_USER"];
    const pass = process.env["SMTP_PASS"];

    return nodemailer.createTransport({
      host,
      port,
      secure: false, // Mailpit does not use TLS
      ...(user && pass ? { auth: { user, pass } } : {}),
    });
  }

  // Production: send via Amazon SES v2.
  // Lazily import so the SES SDK is not bundled in dev builds.
  const { SESv2Client, SendEmailCommand } = await import(
    "@aws-sdk/client-sesv2"
  );

  const region = process.env["AWS_REGION"];
  if (!region) {
    throw new Error(
      "AWS_REGION environment variable is required in production.",
    );
  }

  const sesClient = new SESv2Client({ region });

  return nodemailer.createTransport({
    SES: { sesClient, SendEmailCommand },
  });
}

/**
 * Promise-based transporter singleton.
 * Storing a Promise (rather than the resolved value) eliminates the
 * double-null-check race: concurrent callers all await the same promise
 * and never enter `buildTransporter` twice.
 */
let _transporterPromise: Promise<Transporter> | null = null;

/**
 * Returns the shared Nodemailer transporter, creating it on the first call.
 * Subsequent concurrent calls receive the same in-flight promise, so
 * `buildTransporter` is guaranteed to run at most once.
 */
function getTransporter(): Promise<Transporter> {
  if (!_transporterPromise) _transporterPromise = buildTransporter();
  return _transporterPromise;
}

/**
 * Sends a templated email.
 *
 * Loads the Handlebars template identified by `options.template`, renders it
 * with `options.context`, and dispatches the message via the environment-
 * appropriate transport (Mailpit in dev, Amazon SESv2 in prod).
 *
 * @param options - Recipient, subject, template name, and template context.
 * @throws If FROM_EMAIL is not set, the template is missing, or the send fails.
 */
export async function sendMail(options: SendMailOptions): Promise<void> {
  const { to, subject, template, context } = options;

  const fromEmail = process.env["FROM_EMAIL"];
  if (!fromEmail) {
    throw new Error(
      "FROM_EMAIL environment variable is required to send email.",
    );
  }

  const { html, text } = await renderMail(template, context, subject);
  const transporter = await getTransporter();

  // Inboxes show the sender's name rather than the bare address. FROM_EMAIL may
  // already carry one ("Name <addr>"); otherwise FROM_NAME, default the brand.
  const from = fromEmail.includes("<")
    ? fromEmail
    : { name: process.env["FROM_NAME"]?.trim() || BRAND.name, address: fromEmail.trim() };

  await transporter.sendMail({
    from,
    to,
    subject,
    html,
    // Plain-text part, matching the HTML (links written out).
    text,
    ...(options.attachments?.length ? { attachments: options.attachments } : {}),
  });
}
