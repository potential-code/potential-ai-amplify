import express, { Router, type IRouter, type Request, type Response } from "express";
import { urlValidationResponse, verifyWebhookSignature } from "../services/zoom";
import { applyVideoWebhook, type VideoWebhookBody } from "../services/videoWebhook.service";
import { logger } from "../config/logger";

/**
 * POST /api/webhooks/zoom-videosdk — the Zoom Video SDK's event
 * subscription (session.started, session.ended, session.user_joined,
 * session.user_left). Trusted on its signature alone, with the Video SDK
 * app's own secret token (ZOOM_VIDEO_SDK_WEBHOOK_SECRET_TOKEN), never the
 * Meetings app's. Mounted with the raw body, before express.json(), because
 * the signature covers the exact bytes. Same scheme as the Meetings webhook:
 * x-zm-signature = v0=HMAC-SHA256(secret, "v0:{x-zm-request-timestamp}:{body}"),
 * at most 5 minutes old; endpoint.url_validation answered with
 * { plainToken, encryptedToken: HMAC-SHA256(secret, plainToken) }.
 */
const router: IRouter = Router();

router.post("/", express.raw({ type: "application/json", limit: "256kb" }), async (req: Request, res: Response) => {
  const secret = process.env["ZOOM_VIDEO_SDK_WEBHOOK_SECRET_TOKEN"] ?? "";
  const rawBody = Buffer.isBuffer(req.body) ? req.body.toString("utf8") : "";
  const ok = verifyWebhookSignature({
    secret,
    rawBody,
    signature: req.header("x-zm-signature") ?? undefined,
    timestamp: req.header("x-zm-request-timestamp") ?? undefined,
  });
  if (!ok) {
    res.status(401).json({ success: false, error: { message: "Unauthorized", code: "UNAUTHORIZED" } });
    return;
  }
  let body: VideoWebhookBody;
  try {
    body = JSON.parse(rawBody) as VideoWebhookBody;
  } catch {
    res.status(400).json({ success: false, error: { message: "Bad request", code: "BAD_REQUEST" } });
    return;
  }
  if (body.event === "endpoint.url_validation" && typeof body.payload?.plainToken === "string") {
    res.json(urlValidationResponse(secret, body.payload.plainToken));
    return;
  }
  try {
    const outcome = await applyVideoWebhook(body);
    if (outcome === "unknown_session") logger.info({ event: body.event }, "[video] webhook for a session this platform doesn't know");
  } catch (err) {
    logger.error({ err, event: body.event }, "[video] webhook handling failed");
    // Zoom retries a non-2xx; a delivery that failed half-way is safe to retry (its key was not kept).
    res.status(500).json({ success: false, error: { message: "Try again", code: "RETRY" } });
    return;
  }
  res.json({ success: true });
});

export default router;
