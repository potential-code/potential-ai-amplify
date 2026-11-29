import { Router, type IRouter, type Request, type Response, type NextFunction } from "express";
import { z } from "zod";
import { authenticate } from "../middleware/authenticate";
import { validate } from "../middleware/validate";
import { capped, perUser, MINUTE, HOUR } from "../middleware/limits";
import { callContext, issueCallToken, recordBeacon, type CallKind } from "../services/videoSession.service";
import { logger } from "../config/logger";

/**
 * In-platform calls (Zoom Video SDK), for the call pages /session/<id> and
 * /live/<id>:
 *   GET  /api/video/:kind/:id         what the page shows (no token)
 *   POST /api/video/:kind/:id/token   a join token, for someone who belongs
 *                                     in the call, while it is open (audited)
 *   POST /api/video/:kind/:id/beacon  joined / heartbeat / left
 * :kind is "sessions" (mentor sessions) or "events" (live events).
 * Admins add ?support=1 to join a mentor session as support (only when
 * VIDEO_SUPPORT_JOIN=true).
 */
const router: IRouter = Router();

const KINDS: Record<string, CallKind> = { sessions: "session", events: "event" };

function target(req: Request, res: Response): { kind: CallKind; id: string } | null {
  const kind = KINDS[String(req.params["kind"] ?? "")];
  const id = String(req.params["id"] ?? "");
  if (!kind || !z.string().uuid().safeParse(id).success) {
    res.status(404).json({ success: false, error: { message: "Not found", code: "NOT_FOUND" } });
    return null;
  }
  return { kind, id };
}

const wantsSupport = (req: Request) => req.query["support"] === "1" || (req.body as { support?: unknown } | undefined)?.support === true;

router.get("/:kind/:id", authenticate, perUser("video-context", MINUTE, 60), async (req, res, next: NextFunction) => {
  const t = target(req, res);
  if (!t) return;
  try {
    res.setHeader("Cache-Control", "no-store");
    res.json({ success: true, data: await callContext(t.kind, t.id, req.user!, { support: wantsSupport(req) }) });
  } catch (err) {
    next(err);
  }
});

// A page reload or a reconnect asks again, so a few a minute; a person has no reason for more.
const tokenLimit = capped("video-token", 20, 10 * MINUTE, 120);

router.post("/:kind/:id/token", authenticate, ...tokenLimit, validate(z.object({ support: z.boolean().optional() }).strict()), async (req, res, next) => {
  const t = target(req, res);
  if (!t) return;
  try {
    res.setHeader("Cache-Control", "no-store");
    const data = await issueCallToken(t.kind, t.id, req.user!, { method: req.method, path: req.originalUrl.split("?")[0]!, ip: req.ip ?? null }, { support: wantsSupport(req) });
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

// The page beats every 30 seconds: 2 a minute, a little room for joins and leaves.
const beaconLimit = perUser("video-beacon", HOUR, 400);

router.post("/:kind/:id/beacon", authenticate, beaconLimit, validate(z.object({ type: z.enum(["joined", "heartbeat", "left"]) }).strict()), async (req, res, next) => {
  const t = target(req, res);
  if (!t) return;
  try {
    const { type } = req.body as { type: "joined" | "heartbeat" | "left" };
    res.json({ success: true, data: await recordBeacon(t.kind, t.id, req.user!, type) });
  } catch (err) {
    next(err);
  }
});

// Where a join stalls or fails on someone's device (an iPhone that sits on "Connecting"):
// the page reports the step and the SDK's error code, no personal data. Logs only.
const diagLimit = perUser("video-diag", HOUR, 60);
const DIAG = z.object({
  stage: z.enum(["init_start", "init_ok", "join_start", "join_ok", "failed", "timeout"]),
  code: z.string().max(60).optional(),
  detail: z.string().max(200).optional(),
}).strict();

router.post("/:kind/:id/diag", authenticate, diagLimit, validate(DIAG), (req, res) => {
  const t = target(req, res);
  if (!t) return;
  const { stage, code, detail } = req.body as z.infer<typeof DIAG>;
  logger.warn({ videoDiag: { kind: t.kind, id: t.id, user: req.user!.userId, stage, code, detail, ua: String(req.headers["user-agent"] ?? "").slice(0, 200) } }, "video join diagnostics");
  res.status(204).end();
});

export default router;
