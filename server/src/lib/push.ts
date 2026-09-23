import { prisma } from "../prisma.js";

// Push notifications via Firebase Cloud Messaging. Entirely optional: with no
// FIREBASE_SERVICE_ACCOUNT configured every send is a silent no-op, so local dev,
// CI and a deployment that hasn't set Firebase up yet all behave normally.

export interface PushPayload {
  title: string;
  body: string;
  // Delivered to the app alongside the notification; used to route a tap
  // (open this chat, this trip, this ringing call). FCM requires string values.
  data?: Record<string, string>;
  // "call" goes out on the app's high-importance Calls channel, with a short
  // time-to-live — a ring that's 5 minutes old is worse than no ring.
  kind?: "default" | "call";
}

interface MessagingLike {
  sendEachForMulticast(message: {
    tokens: string[];
    notification: { title: string; body: string };
    data?: Record<string, string>;
    android: {
      priority: "high" | "normal";
      ttl?: number;
      notification: { channelId: string; sound?: string };
    };
  }): Promise<{ responses: { success: boolean; error?: { code?: string } }[] }>;
}

let messaging: MessagingLike | null | undefined; // undefined = not initialised yet

async function getMessaging(): Promise<MessagingLike | null> {
  if (messaging !== undefined) return messaging;

  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) {
    messaging = null;
    return null;
  }
  try {
    const { initializeApp, cert, getApps } = await import("firebase-admin/app");
    const { getMessaging: firebaseMessaging } = await import("firebase-admin/messaging");
    const app = getApps()[0] ?? initializeApp({ credential: cert(JSON.parse(raw)) });
    messaging = firebaseMessaging(app) as unknown as MessagingLike;
  } catch (err) {
    console.error("[push] FIREBASE_SERVICE_ACCOUNT is set but couldn't be used — push disabled:", err);
    messaging = null;
  }
  return messaging;
}

// Test seam: lets a test supply a fake FCM client (or null to disable).
export function setMessagingForTests(fake: MessagingLike | null | undefined) {
  messaging = fake;
}

const DEAD_TOKEN_CODES = new Set([
  "messaging/registration-token-not-registered",
  "messaging/invalid-registration-token",
  "messaging/invalid-argument",
]);

const CALL_TTL_MS = 45_000;

// Fire-and-forget by design: a notification failing must never fail the request
// that triggered it (someone sent a message; that succeeded whether or not the
// other phone buzzes). Never throws.
export async function sendPush(userId: string, payload: PushPayload): Promise<void> {
  try {
    const client = await getMessaging();
    if (!client) return;

    const devices = await prisma.deviceToken.findMany({ where: { userId }, select: { token: true } });
    if (devices.length === 0) return;

    const tokens = devices.map((d) => d.token);
    const isCall = payload.kind === "call";
    const result = await client.sendEachForMulticast({
      tokens,
      notification: { title: payload.title, body: payload.body },
      data: payload.data,
      android: {
        priority: "high",
        ...(isCall ? { ttl: CALL_TTL_MS } : {}),
        notification: { channelId: isCall ? "calls" : "default", sound: "default" },
      },
    });

    const dead = tokens.filter((_, i) => {
      const r = result.responses[i];
      return r && !r.success && r.error?.code && DEAD_TOKEN_CODES.has(r.error.code);
    });
    if (dead.length > 0) {
      await prisma.deviceToken.deleteMany({ where: { token: { in: dead } } });
    }
  } catch (err) {
    console.error("[push] send failed:", err);
  }
}

// Call sites don't await this — see sendPush.
export function notify(userId: string, payload: PushPayload): void {
  void sendPush(userId, payload);
}

export function notifyMany(userIds: string[], payload: PushPayload): void {
  for (const id of new Set(userIds)) notify(id, payload);
}

export function truncate(text: string, max = 120): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}
