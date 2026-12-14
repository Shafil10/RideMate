import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import request from "supertest";
import app from "../src/app.js";
import { prisma } from "../src/prisma.js";
import { setMessagingForTests } from "../src/lib/push.js";
import { auth, cleanupUsers, makeRide, makeUser, TEST_VEHICLE } from "./helpers.js";

let driver: Awaited<ReturnType<typeof makeUser>>;
let riders: Awaited<ReturnType<typeof makeUser>>[] = [];

beforeAll(async () => {
  driver = await makeUser("rb-driver", TEST_VEHICLE);
  riders = await Promise.all([makeUser("rb-r1"), makeUser("rb-r2"), makeUser("rb-r3"), makeUser("rb-r4")]);
});

afterAll(async () => {
  setMessagingForTests(undefined);
  await cleanupUsers([driver.id, ...riders.map((r) => r.id)]);
  await prisma.$disconnect();
});

describe("seat safety", () => {
  it("never overbooks when several riders take the last seats at the same instant", async () => {
    const ride = await makeRide(driver.id, { seatsTotal: 2 });
    const results = await Promise.all(
      riders.map((r) => request(app).post(`/api/rides/${ride.id}/join`).set(auth(r.token)).send({ pickupPoint: "Stop" })),
    );
    const ok = results.filter((r) => r.status === 200).length;
    const full = results.filter((r) => r.status === 409).length;
    expect(ok).toBe(2);
    expect(full).toBe(2);

    const after = await prisma.ride.findUniqueOrThrow({ where: { id: ride.id } });
    expect(after.seatsTaken).toBe(2);
    expect(await prisma.booking.count({ where: { rideId: ride.id, status: "confirmed" } })).toBe(2);
  });

  it("never lets one rider double-book by double-tapping", async () => {
    const ride = await makeRide(driver.id);
    const results = await Promise.all(
      [1, 2, 3].map(() => request(app).post(`/api/rides/${ride.id}/join`).set(auth(riders[0].token)).send({ pickupPoint: "Stop" })),
    );
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect((await prisma.ride.findUniqueOrThrow({ where: { id: ride.id } })).seatsTaken).toBe(1);
  });
});

describe("input validation and error handling", () => {
  const base = {
    origin: "A", destination: "B", university: "NSU",
    departureTime: new Date(Date.now() + 3600_000).toISOString(), seatsTotal: 3, farePerSeat: 100,
  };
  const create = (body: object) => request(app).post("/api/rides").set(auth(driver.token)).send(body);

  it("rejects an invalid date, seat count or fare when creating a ride", async () => {
    expect((await create({ ...base, departureTime: "not a date" })).status).toBe(400);
    expect((await create({ ...base, seatsTotal: 0 })).status).toBe(400);
    expect((await create({ ...base, seatsTotal: 40 })).status).toBe(400);
    expect((await create({ ...base, seatsTotal: 2.5 })).status).toBe(400);
    expect((await create({ ...base, farePerSeat: -5 })).status).toBe(400);
    expect((await create({ ...base, farePerSeat: 999999 })).status).toBe(400);
    const ok = await create(base);
    expect(ok.status).toBe(201);
    expect(ok.body.ride.status).toBe("scheduled");
  });

  it("answers malformed JSON with a clean 400 rather than a stack trace", async () => {
    const res = await request(app).post("/api/rides").set(auth(driver.token)).set("Content-Type", "application/json").send("{oops");
    expect(res.status).toBe(400);
    expect(res.body.error).toBeTruthy();
    expect(JSON.stringify(res.body)).not.toContain("SyntaxError");
  });

  it("answers an unknown API path with a JSON 404", async () => {
    const res = await request(app).get("/api/nope");
    expect(res.status).toBe(404);
    expect(res.body.error).toBe("Not found.");
  });
});

describe("push notifications", () => {
  it("registers a device token and moves it if another account logs in on the same phone", async () => {
    const token = `tok-${Date.now()}-${Math.random()}`;
    expect((await request(app).post("/api/push/register").set(auth(riders[0].token)).send({ token })).status).toBe(204);
    expect((await request(app).post("/api/push/register").set(auth(riders[1].token)).send({ token })).status).toBe(204);
    const row = await prisma.deviceToken.findUniqueOrThrow({ where: { token } });
    expect(row.userId).toBe(riders[1].id);

    // Unregistering only works for the current owner.
    await request(app).post("/api/push/unregister").set(auth(riders[0].token)).send({ token });
    expect(await prisma.deviceToken.count({ where: { token } })).toBe(1);
    await request(app).post("/api/push/unregister").set(auth(riders[1].token)).send({ token });
    expect(await prisma.deviceToken.count({ where: { token } })).toBe(0);
  });

  it("sends a message notification to the recipient's devices and prunes dead tokens", async () => {
    const ride = await makeRide(driver.id);
    await request(app).post(`/api/rides/${ride.id}/join`).set(auth(riders[2].token)).send({ pickupPoint: "Stop" });

    const good = `good-${Date.now()}`;
    const dead = `dead-${Date.now()}`;
    await prisma.deviceToken.createMany({
      data: [
        { token: good, userId: driver.id },
        { token: dead, userId: driver.id },
      ],
    });

    const sendEachForMulticast = vi.fn(async (msg: { tokens: string[] }) => ({
      responses: msg.tokens.map((t) =>
        t === dead ? { success: false, error: { code: "messaging/registration-token-not-registered" } } : { success: true },
      ),
    }));
    setMessagingForTests({ sendEachForMulticast });

    const res = await request(app)
      .post(`/api/messages/${ride.id}/${driver.id}`)
      .set(auth(riders[2].token))
      .send({ body: "I'm at the gate" });
    expect(res.status).toBe(201);

    // Notifications are fire-and-forget, so give the background send a moment.
    await vi.waitFor(() => expect(sendEachForMulticast).toHaveBeenCalled(), { timeout: 3000 });
    const sent = sendEachForMulticast.mock.calls[0][0] as unknown as {
      tokens: string[];
      notification: { title: string; body: string };
      data: Record<string, string>;
    };
    expect(sent.tokens.sort()).toEqual([dead, good].sort());
    expect(sent.notification.body).toBe("I'm at the gate");
    expect(sent.data).toMatchObject({ type: "message", rideId: ride.id, userId: riders[2].id });

    await vi.waitFor(async () => expect(await prisma.deviceToken.count({ where: { token: dead } })).toBe(0), { timeout: 3000 });
    expect(await prisma.deviceToken.count({ where: { token: good } })).toBe(1);
  });

  it("does nothing, quietly, when push isn't configured", async () => {
    setMessagingForTests(null);
    const ride = await makeRide(driver.id);
    await request(app).post(`/api/rides/${ride.id}/join`).set(auth(riders[3].token)).send({ pickupPoint: "Stop" });
    const res = await request(app).post(`/api/messages/${ride.id}/${driver.id}`).set(auth(riders[3].token)).send({ body: "hi" });
    expect(res.status).toBe(201);
  });
});
