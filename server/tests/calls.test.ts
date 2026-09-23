import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import bcrypt from "bcryptjs";
import app from "../src/app.js";
import { prisma } from "../src/prisma.js";
import { signToken } from "../src/middleware/auth.js";

const STAMP = Date.now();
const DRIVER_EMAIL = `vitest-call-driver-${STAMP}@nsu.edu.bd`;
const RIDER_EMAIL = `vitest-call-rider-${STAMP}@nsu.edu.bd`;
const STRANGER_EMAIL = `vitest-call-stranger-${STAMP}@nsu.edu.bd`;

let driverId: string;
let riderId: string;
let driverToken: string;
let riderToken: string;
let strangerToken: string;
let rideId: string;

async function makeUser(email: string, name: string) {
  const passwordHash = await bcrypt.hash("testpass123", 10);
  const user = await prisma.user.create({ data: { name, email, passwordHash, university: "NSU" } });
  return { id: user.id, token: signToken({ sub: user.id, name: user.name, email: user.email, university: user.university }) };
}

const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

beforeAll(async () => {
  const driver = await makeUser(DRIVER_EMAIL, "Call Driver");
  const rider = await makeUser(RIDER_EMAIL, "Call Rider");
  const stranger = await makeUser(STRANGER_EMAIL, "Call Stranger");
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
  await prisma.user.deleteMany({ where: { email: { in: [DRIVER_EMAIL, RIDER_EMAIL, STRANGER_EMAIL] } } });
  await prisma.$disconnect();
});

describe("GET /api/calls/ice", () => {
  it("requires auth and always includes a STUN server", async () => {
    expect((await request(app).get("/api/calls/ice")).status).toBe(401);
    const res = await request(app).get("/api/calls/ice").set(auth(riderToken));
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body.iceServers)).toContain("stun:");
  });
});

describe("call lifecycle", () => {
  let callId: string;

  it("refuses a call between people who aren't matched on the ride", async () => {
    const res = await request(app)
      .post("/api/calls")
      .set(auth(strangerToken))
      .send({ rideId, calleeId: driverId, offer: "sdp-offer" });
    expect(res.status).toBe(403);
  });

  it("rejects a call with no offer", async () => {
    const res = await request(app).post("/api/calls").set(auth(riderToken)).send({ rideId, calleeId: driverId });
    expect(res.status).toBe(400);
  });

  it("rings the callee with the caller's offer", async () => {
    const start = await request(app)
      .post("/api/calls")
      .set(auth(riderToken))
      .send({ rideId, calleeId: driverId, offer: "sdp-offer" });
    expect(start.status).toBe(201);
    callId = start.body.call.id;

    const incoming = await request(app).get("/api/calls/incoming").set(auth(driverToken));
    expect(incoming.body.call).toMatchObject({ id: callId, callerId: riderId, callerName: "Call Rider", offer: "sdp-offer" });

    // The caller has nothing incoming.
    const own = await request(app).get("/api/calls/incoming").set(auth(riderToken));
    expect(own.body.call).toBeNull();
  });

  it("keeps the callee's call state hidden from outsiders", async () => {
    const res = await request(app).get(`/api/calls/${callId}`).set(auth(strangerToken));
    expect(res.status).toBe(404);
  });

  it("only lets the callee answer, and hands the answer to the caller", async () => {
    const byCaller = await request(app).post(`/api/calls/${callId}/answer`).set(auth(riderToken)).send({ answer: "sdp-answer" });
    expect(byCaller.status).toBe(404);

    const answered = await request(app).post(`/api/calls/${callId}/answer`).set(auth(driverToken)).send({ answer: "sdp-answer" });
    expect(answered.status).toBe(200);
    expect(answered.body.call.status).toBe("active");

    const callerView = await request(app).get(`/api/calls/${callId}`).set(auth(riderToken));
    expect(callerView.body.call).toMatchObject({ status: "active", answer: "sdp-answer" });
    const calleeView = await request(app).get(`/api/calls/${callId}`).set(auth(driverToken));
    expect(calleeView.body.call.answer).toBeNull();

    // No longer ringing, so it stops showing as incoming and can't be answered twice.
    const incoming = await request(app).get("/api/calls/incoming").set(auth(driverToken));
    expect(incoming.body.call).toBeNull();
    const again = await request(app).post(`/api/calls/${callId}/answer`).set(auth(driverToken)).send({ answer: "x" });
    expect(again.status).toBe(409);
  });

  it("ends the call for both sides, idempotently", async () => {
    const end = await request(app).post(`/api/calls/${callId}/end`).set(auth(driverToken));
    expect(end.body.call.status).toBe("ended");
    const endAgain = await request(app).post(`/api/calls/${callId}/end`).set(auth(riderToken));
    expect(endAgain.body.call.status).toBe("ended");
    const view = await request(app).get(`/api/calls/${callId}`).set(auth(riderToken));
    expect(view.body.call.status).toBe("ended");
  });
});

describe("unanswered calls", () => {
  it("records a caller hanging up before pickup as cancelled, and a callee refusing as declined", async () => {
    const first = await request(app).post("/api/calls").set(auth(riderToken)).send({ rideId, calleeId: driverId, offer: "o1" });
    const cancelled = await request(app).post(`/api/calls/${first.body.call.id}/end`).set(auth(riderToken));
    expect(cancelled.body.call.status).toBe("cancelled");

    const second = await request(app).post("/api/calls").set(auth(riderToken)).send({ rideId, calleeId: driverId, offer: "o2" });
    const declined = await request(app).post(`/api/calls/${second.body.call.id}/decline`).set(auth(driverToken));
    expect(declined.body.call.status).toBe("declined");
  });

  it("supersedes a dangling outgoing call when a new one starts", async () => {
    const first = await request(app).post("/api/calls").set(auth(riderToken)).send({ rideId, calleeId: driverId, offer: "o1" });
    await request(app).post("/api/calls").set(auth(riderToken)).send({ rideId, calleeId: driverId, offer: "o2" });
    const old = await request(app).get(`/api/calls/${first.body.call.id}`).set(auth(riderToken));
    expect(old.body.call.status).toBe("ended");
  });

  it("ages a call nobody picked up into missed", async () => {
    const start = await request(app).post("/api/calls").set(auth(riderToken)).send({ rideId, calleeId: driverId, offer: "o1" });
    await prisma.call.update({ where: { id: start.body.call.id }, data: { createdAt: new Date(Date.now() - 60_000) } });
    const incoming = await request(app).get("/api/calls/incoming").set(auth(driverToken));
    expect(incoming.body.call).toBeNull();
    const view = await request(app).get(`/api/calls/${start.body.call.id}`).set(auth(riderToken));
    expect(view.body.call.status).toBe("missed");
  });
});
