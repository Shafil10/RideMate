import { Router } from "express";
import { prisma } from "../prisma.js";
import { requireAuth } from "../middleware/auth.js";
import { getConnection } from "../lib/connections.js";
import { notify } from "../lib/push.js";

// Signalling for free in-app voice calls (WebRTC). The audio is peer-to-peer;
// this only carries the SDP offer/answer between the two phones and tracks the
// call's state. Both ICE-gathering-complete SDPs are exchanged in one shot
// ("non-trickle"), so there's no per-candidate traffic — one offer, one answer.
const router = Router();

const RING_TIMEOUT_MS = 45_000;
// A complete SDP with ICE candidates is a few KB; this just stops junk.
const MAX_SDP_LENGTH = 20_000;

const TERMINAL = ["declined", "cancelled", "missed", "ended"];

// Ringing calls the callee never picked up (or the caller never cancelled, e.g.
// their app was killed) age into "missed" so they stop ringing forever.
async function expireStaleRinging() {
  const now = new Date();
  await prisma.call.updateMany({
    where: { status: "ringing", createdAt: { lt: new Date(now.getTime() - RING_TIMEOUT_MS) } },
    data: { status: "missed", endedAt: now },
  });
}

// STUN alone lets most calls connect directly. Some mobile carriers use NAT
// that blocks that; a TURN relay fixes those. Configure one via env and it's
// handed to the clients — nothing to change in the app.
router.get("/ice", requireAuth, (_req, res) => {
  const iceServers: { urls: string | string[]; username?: string; credential?: string }[] = [
    { urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] },
  ];
  const turnUrls = (process.env.TURN_URLS ?? "")
    .split(",")
    .map((u) => u.trim())
    .filter(Boolean);
  if (turnUrls.length > 0 && process.env.TURN_USERNAME && process.env.TURN_CREDENTIAL) {
    iceServers.push({
      urls: turnUrls,
      username: process.env.TURN_USERNAME,
      credential: process.env.TURN_CREDENTIAL,
    });
  }
  res.json({ iceServers });
});

router.post("/", requireAuth, async (req, res) => {
  const callerId = req.user!.sub;
  const { rideId, calleeId, offer } = req.body ?? {};

  if (typeof rideId !== "string" || typeof calleeId !== "string" || typeof offer !== "string" || !offer) {
    return res.status(400).json({ error: "rideId, calleeId and offer are required." });
  }
  if (offer.length > MAX_SDP_LENGTH) {
    return res.status(400).json({ error: "Call offer is too large." });
  }

  const connection = await getConnection(rideId, callerId, calleeId);
  if (!connection) {
    return res.status(403).json({ error: "You can only call someone you're matched with on a ride." });
  }

  // One outgoing call at a time — starting a new one supersedes any the caller
  // left dangling (an app that crashed mid-ring, a double-tap).
  await prisma.call.updateMany({
    where: { callerId, status: { in: ["ringing", "active"] } },
    data: { status: "ended", endedAt: new Date() },
  });

  const call = await prisma.call.create({ data: { rideId, callerId, calleeId, offer } });

  // Rings the callee's phone even if RideMate is closed; tapping it opens the app,
  // which then picks the call up through the normal incoming-call poll.
  notify(calleeId, {
    title: "Incoming call",
    body: `${req.user!.name} is calling you on RideMate`,
    data: { type: "call", callId: call.id, rideId, callerId },
    kind: "call",
  });
  res.status(201).json({ call: { id: call.id, status: call.status } });
});

// The callee's app polls this while idle; a ringing call addressed to them comes
// back with the caller's offer so they can answer it.
router.get("/incoming", requireAuth, async (req, res) => {
  const userId = req.user!.sub;
  await expireStaleRinging();

  const call = await prisma.call.findFirst({
    where: { calleeId: userId, status: "ringing" },
    orderBy: { createdAt: "desc" },
    include: { caller: { select: { id: true, name: true } } },
  });

  res.json({
    call: call && {
      id: call.id,
      rideId: call.rideId,
      callerId: call.caller.id,
      callerName: call.caller.name,
      offer: call.offer,
      createdAt: call.createdAt.toISOString(),
    },
  });
});

async function loadForParticipant(id: string, userId: string) {
  const call = await prisma.call.findUnique({ where: { id } });
  if (!call || (call.callerId !== userId && call.calleeId !== userId)) return null;
  return call;
}

router.get("/:id", requireAuth, async (req, res) => {
  const userId = req.user!.sub;
  await expireStaleRinging();

  const call = await loadForParticipant(req.params.id, userId);
  if (!call) return res.status(404).json({ error: "Call not found." });

  res.json({
    call: {
      id: call.id,
      status: call.status,
      // Only the caller needs the answer — the callee wrote it.
      answer: call.callerId === userId ? call.answer : null,
    },
  });
});

router.post("/:id/answer", requireAuth, async (req, res) => {
  const userId = req.user!.sub;
  const { answer } = req.body ?? {};
  if (typeof answer !== "string" || !answer || answer.length > MAX_SDP_LENGTH) {
    return res.status(400).json({ error: "A valid answer is required." });
  }

  const call = await loadForParticipant(req.params.id, userId);
  if (!call || call.calleeId !== userId) return res.status(404).json({ error: "Call not found." });
  if (call.status !== "ringing") return res.status(409).json({ error: "This call is no longer ringing." });

  const updated = await prisma.call.update({
    where: { id: call.id },
    data: { status: "active", answer, answeredAt: new Date() },
  });
  res.json({ call: { id: updated.id, status: updated.status } });
});

router.post("/:id/decline", requireAuth, async (req, res) => {
  const userId = req.user!.sub;
  const call = await loadForParticipant(req.params.id, userId);
  if (!call || call.calleeId !== userId) return res.status(404).json({ error: "Call not found." });

  if (call.status !== "ringing") return res.json({ call: { id: call.id, status: call.status } });

  const updated = await prisma.call.update({
    where: { id: call.id },
    data: { status: "declined", endedAt: new Date() },
  });
  res.json({ call: { id: updated.id, status: updated.status } });
});

// Hang up — either side, at any point. Idempotent: ending a call that's already
// over just reports how it ended.
router.post("/:id/end", requireAuth, async (req, res) => {
  const userId = req.user!.sub;
  const call = await loadForParticipant(req.params.id, userId);
  if (!call) return res.status(404).json({ error: "Call not found." });

  if (TERMINAL.includes(call.status)) return res.json({ call: { id: call.id, status: call.status } });

  // Hanging up before it was answered is "cancelled" from the caller's side and
  // "declined" from the callee's; after it connects it's simply "ended".
  const status =
    call.status === "ringing" ? (call.callerId === userId ? "cancelled" : "declined") : "ended";

  const updated = await prisma.call.update({
    where: { id: call.id },
    data: { status, endedAt: new Date() },
  });
  res.json({ call: { id: updated.id, status: updated.status } });
});

export default router;
