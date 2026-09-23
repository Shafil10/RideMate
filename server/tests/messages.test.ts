import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import bcrypt from "bcryptjs";
import app from "../src/app.js";
import { prisma } from "../src/prisma.js";
import { signToken } from "../src/middleware/auth.js";

const STAMP = Date.now();
const DRIVER_EMAIL = `vitest-msg-driver-${STAMP}@nsu.edu.bd`;
const RIDER_EMAIL = `vitest-msg-rider-${STAMP}@nsu.edu.bd`;
const STRANGER_EMAIL = `vitest-msg-stranger-${STAMP}@nsu.edu.bd`;

let driverId: string;
let riderId: string;
let driverToken: string;
let riderToken: string;
let strangerToken: string;
let rideId: string;

async function makeUser(email: string, name: string, phoneNumber?: string) {
  const passwordHash = await bcrypt.hash("testpass123", 10);
  const user = await prisma.user.create({
    data: { name, email, passwordHash, university: "NSU", phoneNumber },
  });
  return { id: user.id, token: signToken({ sub: user.id, name: user.name, email: user.email, university: user.university }) };
}

beforeAll(async () => {
  const driver = await makeUser(DRIVER_EMAIL, "Msg Driver", "+8801711111111");
  const rider = await makeUser(RIDER_EMAIL, "Msg Rider", "+8801722222222");
  const stranger = await makeUser(STRANGER_EMAIL, "Msg Stranger");
  driverId = driver.id;
  riderId = rider.id;
  driverToken = driver.token;
  riderToken = rider.token;
  strangerToken = stranger.token;

  const ride = await prisma.ride.create({
    data: {
      type: "student-driver",
      origin: "Dhanmondi",
      destination: "Bashundhara",
      university: "North South University",
      departureTime: new Date(Date.now() + 3600_000),
      seatsTotal: 4,
      seatsTaken: 1,
      farePerSeat: 100,
      driverId,
    },
  });
  rideId = ride.id;
  await prisma.booking.create({ data: { rideId, riderId, pickupPoint: "Somewhere", status: "confirmed" } });
});

afterAll(async () => {
  // Cascades take the ride, booking and messages with the users.
  await prisma.user.deleteMany({ where: { email: { in: [DRIVER_EMAIL, RIDER_EMAIL, STRANGER_EMAIL] } } });
  await prisma.$disconnect();
});

describe("messages between matched users", () => {
  it("rejects a thread between people who aren't matched on the ride", async () => {
    const res = await request(app).get(`/api/messages/${rideId}/${driverId}`).set("Authorization", `Bearer ${strangerToken}`);
    expect(res.status).toBe(403);
    const post = await request(app)
      .post(`/api/messages/${rideId}/${riderId}`)
      .set("Authorization", `Bearer ${strangerToken}`)
      .send({ body: "hi" });
    expect(post.status).toBe(403);
  });

  it("sends a message and returns the counterpart and ride on the thread", async () => {
    const send = await request(app)
      .post(`/api/messages/${rideId}/${driverId}`)
      .set("Authorization", `Bearer ${riderToken}`)
      .send({ body: "  I'm at the gate  " });
    expect(send.status).toBe(201);
    expect(send.body.message.body).toBe("I'm at the gate");
    expect(send.body.message.readAt).toBeNull();

    const thread = await request(app).get(`/api/messages/${rideId}/${riderId}`).set("Authorization", `Bearer ${driverToken}`);
    expect(thread.status).toBe(200);
    expect(thread.body.other).toMatchObject({ id: riderId, name: "Msg Rider", phoneNumber: "+8801722222222" });
    expect(thread.body.ride).toMatchObject({ origin: "Dhanmondi", destination: "Bashundhara" });
    expect(thread.body.messages).toHaveLength(1);
    expect(thread.body.messages[0].isMine).toBe(false);
  });

  it("marks messages read once the recipient opens the thread, and the sender sees the receipt", async () => {
    const senderView = await request(app).get(`/api/messages/${rideId}/${driverId}`).set("Authorization", `Bearer ${riderToken}`);
    // The driver already opened the thread in the previous test.
    expect(senderView.body.messages[0].isMine).toBe(true);
    expect(senderView.body.messages[0].readAt).not.toBeNull();
  });

  it("rejects an empty or over-long body", async () => {
    const empty = await request(app)
      .post(`/api/messages/${rideId}/${riderId}`)
      .set("Authorization", `Bearer ${driverToken}`)
      .send({ body: "   " });
    expect(empty.status).toBe(400);
    const long = await request(app)
      .post(`/api/messages/${rideId}/${riderId}`)
      .set("Authorization", `Bearer ${driverToken}`)
      .send({ body: "x".repeat(1001) });
    expect(long.status).toBe(400);
  });
});

describe("GET /api/messages/conversations", () => {
  it("rejects an unauthenticated request", async () => {
    const res = await request(app).get("/api/messages/conversations");
    expect(res.status).toBe(401);
  });

  it("lists the matched thread with a preview and an unread count, and clears it on open", async () => {
    await request(app)
      .post(`/api/messages/${rideId}/${riderId}`)
      .set("Authorization", `Bearer ${driverToken}`)
      .send({ body: "On my way" });

    const before = await request(app).get("/api/messages/conversations").set("Authorization", `Bearer ${riderToken}`);
    expect(before.status).toBe(200);
    expect(before.body.conversations).toHaveLength(1);
    const convo = before.body.conversations[0];
    expect(convo.rideId).toBe(rideId);
    expect(convo.otherUser).toMatchObject({ id: driverId, name: "Msg Driver", phoneNumber: "+8801711111111" });
    expect(convo.lastMessage).toMatchObject({ body: "On my way", isMine: false });
    expect(convo.unreadCount).toBe(1);
    expect(before.body.unreadTotal).toBe(1);

    await request(app).get(`/api/messages/${rideId}/${driverId}`).set("Authorization", `Bearer ${riderToken}`);

    const after = await request(app).get("/api/messages/conversations").set("Authorization", `Bearer ${riderToken}`);
    expect(after.body.conversations[0].unreadCount).toBe(0);
    expect(after.body.unreadTotal).toBe(0);
  });

  it("shows nothing to someone who isn't matched to anyone", async () => {
    const res = await request(app).get("/api/messages/conversations").set("Authorization", `Bearer ${strangerToken}`);
    expect(res.body.conversations).toEqual([]);
  });

  it("drops the thread once the booking is cancelled", async () => {
    await prisma.booking.updateMany({ where: { rideId, riderId }, data: { status: "cancelled" } });
    const res = await request(app).get("/api/messages/conversations").set("Authorization", `Bearer ${driverToken}`);
    expect(res.body.conversations).toEqual([]);
  });
});
