import { Router } from "express";
import { prisma } from "../prisma.js";
import { requireAuth } from "../middleware/auth.js";
import { getConnection } from "../lib/connections.js";
import { notify, truncate } from "../lib/push.js";

const router = Router();

const MAX_MESSAGE_LENGTH = 1000;

// A matched pair with no messages yet still shows in the inbox (so you can say
// hello) — but only while the ride is upcoming or recent, so months of finished
// rides don't pile up as empty rows. Once a thread has any message it stays
// listed regardless of age.
const EMPTY_THREAD_GRACE_MS = 24 * 60 * 60 * 1000;

const NOT_MATCHED_ERROR = "You can only message someone you're matched with on a ride.";

interface ThreadSummary {
  rideId: string;
  otherUser: { id: string; name: string; phoneNumber: string | null };
  ride: { origin: string; destination: string; departureTime: string };
  lastMessage: { body: string; createdAt: string; isMine: boolean } | null;
  unreadCount: number;
  sortAt: number;
}

// The inbox: one row per (ride, counterpart) the caller is currently matched
// on, newest activity first, with a last-message preview and an unread count.
// Built from confirmed bookings rather than from messages alone, so a cancelled
// booking's thread (which the thread endpoints would 403 anyway) doesn't show up.
router.get("/conversations", requireAuth, async (req, res) => {
  const me = req.user!.sub;

  const [asDriver, asRider, latestByDirection, unreadGroups] = await Promise.all([
    prisma.booking.findMany({
      where: { status: "confirmed", ride: { driverId: me } },
      select: {
        rideId: true,
        createdAt: true,
        rider: { select: { id: true, name: true, phoneNumber: true } },
        ride: { select: { origin: true, destination: true, departureTime: true } },
      },
    }),
    prisma.booking.findMany({
      where: { status: "confirmed", riderId: me },
      select: {
        rideId: true,
        createdAt: true,
        ride: {
          select: {
            origin: true,
            destination: true,
            departureTime: true,
            driver: { select: { id: true, name: true, phoneNumber: true } },
          },
        },
      },
    }),
    // One row per (ride, sender, recipient) direction — the most recent message
    // in each, courtesy of distinct + newest-first ordering.
    prisma.message.findMany({
      where: { OR: [{ senderId: me }, { recipientId: me }] },
      orderBy: { createdAt: "desc" },
      distinct: ["rideId", "senderId", "recipientId"],
      select: { rideId: true, senderId: true, recipientId: true, body: true, createdAt: true },
    }),
    prisma.message.groupBy({
      by: ["rideId", "senderId"],
      where: { recipientId: me, readAt: null },
      _count: { _all: true },
    }),
  ]);

  const latest = new Map<string, { body: string; createdAt: Date; isMine: boolean }>();
  for (const m of latestByDirection) {
    const key = `${m.rideId}:${m.senderId === me ? m.recipientId : m.senderId}`;
    const existing = latest.get(key);
    if (!existing || m.createdAt > existing.createdAt) {
      latest.set(key, { body: m.body, createdAt: m.createdAt, isMine: m.senderId === me });
    }
  }

  const unread = new Map<string, number>();
  for (const g of unreadGroups) unread.set(`${g.rideId}:${g.senderId}`, g._count._all);

  const cutoff = Date.now() - EMPTY_THREAD_GRACE_MS;
  const threads: ThreadSummary[] = [];

  function add(
    rideId: string,
    otherUser: ThreadSummary["otherUser"],
    ride: { origin: string; destination: string; departureTime: Date },
    bookedAt: Date,
  ) {
    const key = `${rideId}:${otherUser.id}`;
    const last = latest.get(key) ?? null;
    if (!last && ride.departureTime.getTime() < cutoff) return;
    threads.push({
      rideId,
      otherUser,
      ride: {
        origin: ride.origin,
        destination: ride.destination,
        departureTime: ride.departureTime.toISOString(),
      },
      lastMessage: last && { body: last.body, createdAt: last.createdAt.toISOString(), isMine: last.isMine },
      unreadCount: unread.get(key) ?? 0,
      sortAt: (last?.createdAt ?? bookedAt).getTime(),
    });
  }

  for (const b of asDriver) add(b.rideId, b.rider, b.ride, b.createdAt);
  for (const b of asRider) add(b.rideId, b.ride.driver, b.ride, b.createdAt);

  threads.sort((a, b) => b.sortAt - a.sortAt);

  res.json({
    conversations: threads.map(({ sortAt: _sortAt, ...t }) => t),
    unreadTotal: threads.reduce((sum, t) => sum + t.unreadCount, 0),
  });
});

router.get("/:rideId/:otherUserId", requireAuth, async (req, res) => {
  const { rideId, otherUserId } = req.params;
  const callerId = req.user!.sub;

  const connection = await getConnection(rideId, callerId, otherUserId);
  if (!connection) {
    return res.status(403).json({ error: NOT_MATCHED_ERROR });
  }

  // Opening the thread is what "reads" it — done before the fetch so the
  // returned messages already carry their readAt.
  await prisma.message.updateMany({
    where: { rideId, senderId: otherUserId, recipientId: callerId, readAt: null },
    data: { readAt: new Date() },
  });

  const messages = await prisma.message.findMany({
    where: {
      rideId,
      OR: [
        { senderId: callerId, recipientId: otherUserId },
        { senderId: otherUserId, recipientId: callerId },
      ],
    },
    orderBy: { createdAt: "asc" },
  });

  res.json({
    other: connection.other,
    ride: {
      origin: connection.ride.origin,
      destination: connection.ride.destination,
      departureTime: connection.ride.departureTime.toISOString(),
    },
    messages: messages.map((m) => ({
      id: m.id,
      body: m.body,
      senderId: m.senderId,
      isMine: m.senderId === callerId,
      createdAt: m.createdAt.toISOString(),
      readAt: m.readAt ? m.readAt.toISOString() : null,
    })),
  });
});

router.post("/:rideId/:otherUserId", requireAuth, async (req, res) => {
  const { rideId, otherUserId } = req.params;
  const callerId = req.user!.sub;
  const { body } = req.body ?? {};

  const trimmed = typeof body === "string" ? body.trim() : "";
  if (!trimmed) {
    return res.status(400).json({ error: "A message body is required." });
  }
  if (trimmed.length > MAX_MESSAGE_LENGTH) {
    return res.status(400).json({ error: `Messages can't be longer than ${MAX_MESSAGE_LENGTH} characters.` });
  }

  const connection = await getConnection(rideId, callerId, otherUserId);
  if (!connection) {
    return res.status(403).json({ error: NOT_MATCHED_ERROR });
  }

  const message = await prisma.message.create({
    data: { rideId, senderId: callerId, recipientId: otherUserId, body: trimmed },
  });

  notify(otherUserId, {
    title: req.user!.name,
    body: truncate(message.body),
    data: { type: "message", rideId, userId: callerId },
  });

  res.status(201).json({
    message: {
      id: message.id,
      body: message.body,
      senderId: message.senderId,
      isMine: true,
      createdAt: message.createdAt.toISOString(),
      readAt: null,
    },
  });
});

export default router;
