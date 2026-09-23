import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import request from "supertest";
import app from "../src/app.js";
import { prisma } from "../src/prisma.js";
import { auth, cleanupUsers, makeRide, makeUser } from "./helpers.js";
import { SERVICE_FEE_BDT } from "../src/lib/revenue.js";

// bKash's own network isn't hit in tests — `fetch` is stubbed per-test with exactly
// the shapes confirmed live against the real sandbox while building lib/bkash.ts.
const realFetch = global.fetch;

let rider: Awaited<ReturnType<typeof makeUser>>;
let driver: Awaited<ReturnType<typeof makeUser>>;
let outsider: Awaited<ReturnType<typeof makeUser>>;
let bookingId: string;

async function bookARide() {
  const ride = await makeRide(driver.id);
  const res = await request(app).post(`/api/rides/${ride.id}/join`).set(auth(rider.token)).send({ pickupPoint: "Stop" });
  return res.body.ride.myBooking.id as string;
}

beforeAll(async () => {
  rider = await makeUser("pay-rider");
  driver = await makeUser("pay-driver");
  outsider = await makeUser("pay-outsider");
  bookingId = await bookARide();
});

afterAll(async () => {
  global.fetch = realFetch;
  await cleanupUsers([rider.id, driver.id, outsider.id]);
  await prisma.$disconnect();
});

describe("GET /api/payments/config", () => {
  it("reports the service fee and sandbox mode without auth leaking anything sensitive", async () => {
    const res = await request(app).get("/api/payments/config").set(auth(rider.token));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ serviceFeeBdt: SERVICE_FEE_BDT, sandbox: true });
  });

  it("requires auth", async () => {
    expect((await request(app).get("/api/payments/config")).status).toBe(401);
  });
});

describe("GET /api/payments/booking/:bookingId", () => {
  it("404s for someone who doesn't own the booking", async () => {
    const res = await request(app).get(`/api/payments/booking/${bookingId}`).set(auth(outsider.token));
    expect(res.status).toBe(404);
  });

  it("starts out with no payment", async () => {
    const res = await request(app).get(`/api/payments/booking/${bookingId}`).set(auth(rider.token));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ payment: null, amount: SERVICE_FEE_BDT });
  });
});

describe("bKash sandbox checkout", () => {
  beforeEach(() => {
    global.fetch = realFetch;
  });

  it("creates a payment and returns a checkout URL, using the exact shape bKash's sandbox returns", async () => {
    const calls: string[] = [];
    global.fetch = vi.fn(async (url: string, init: RequestInit) => {
      calls.push(url);
      if (url.includes("/token/grant")) {
        return new Response(JSON.stringify({ statusCode: "0000", id_token: "fake-token", expires_in: 3600 }), { status: 200 });
      }
      if (url.includes("/checkout/create")) {
        const body = JSON.parse(init.body as string);
        expect(body).toMatchObject({ mode: "0011", amount: String(SERVICE_FEE_BDT), currency: "BDT", intent: "sale" });
        expect((init.headers as Record<string, string>).Authorization).toBe("fake-token");
        return new Response(
          JSON.stringify({ statusCode: "0000", statusMessage: "Successful", paymentID: "TR0011fake", bkashURL: "https://sandbox.payment.bkash.com/pay/TR0011fake" }),
          { status: 200 },
        );
      }
      throw new Error(`unexpected fetch to ${url}`);
    }) as unknown as typeof fetch;

    const res = await request(app).post(`/api/payments/${bookingId}/bkash`).set(auth(rider.token));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ bkashURL: "https://sandbox.payment.bkash.com/pay/TR0011fake", sandbox: true });
    expect(calls.some((u) => u.includes("/token/grant"))).toBe(true);

    const stored = await prisma.payment.findUnique({ where: { bookingId } });
    expect(stored).toMatchObject({ method: "bkash_sandbox", status: "pending", bkashPaymentId: "TR0011fake", amount: SERVICE_FEE_BDT });
  });

  it("rejects a create attempt from someone who doesn't own the booking", async () => {
    const res = await request(app).post(`/api/payments/${bookingId}/bkash`).set(auth(outsider.token));
    expect(res.status).toBe(404);
  });

  it("turns a bKash failure into a clean 502, not a crash", async () => {
    global.fetch = vi.fn(async () => new Response(JSON.stringify({ statusMessage: "Invalid credentials" }), { status: 401 })) as unknown as typeof fetch;
    const res = await request(app).post(`/api/payments/${bookingId}/bkash`).set(auth(rider.token));
    expect(res.status).toBe(502);
  });

  it("the callback executes the payment and flips status to paid — verified via the booking endpoint, not the callback page", async () => {
    global.fetch = vi.fn(async (url: string) => {
      if (url.includes("/token/grant")) return new Response(JSON.stringify({ statusCode: "0000", id_token: "fake-token", expires_in: 3600 }), { status: 200 });
      if (url.includes("/checkout/create")) {
        return new Response(JSON.stringify({ statusCode: "0000", paymentID: "TR0011cb", bkashURL: "https://sandbox.payment.bkash.com/pay/TR0011cb" }), { status: 200 });
      }
      if (url.includes("/checkout/execute")) {
        return new Response(JSON.stringify({ transactionStatus: "Completed", trxID: "8XZ9ABCDEF", statusMessage: "Successful" }), { status: 200 });
      }
      throw new Error(`unexpected fetch to ${url}`);
    }) as unknown as typeof fetch;

    await request(app).post(`/api/payments/${bookingId}/bkash`).set(auth(rider.token));

    const cb = await request(app).get("/api/payments/bkash/callback").query({ paymentID: "TR0011cb", status: "success" });
    expect(cb.status).toBe(200);
    expect(cb.text).toContain("successful");

    const check = await request(app).get(`/api/payments/booking/${bookingId}`).set(auth(rider.token));
    expect(check.body.payment).toMatchObject({ status: "paid", trxId: "8XZ9ABCDEF", amount: SERVICE_FEE_BDT });
    expect(check.body.payment.paidAt).toBeTruthy();

    // Paying again is refused once settled.
    const again = await request(app).post(`/api/payments/${bookingId}/bkash`).set(auth(rider.token));
    expect(again.status).toBe(409);
  });

  it("a cancelled checkout is recorded as cancelled without calling execute", async () => {
    const secondBookingId = await bookARide();
    const executeCalls: string[] = [];
    global.fetch = vi.fn(async (url: string) => {
      if (url.includes("/token/grant")) return new Response(JSON.stringify({ statusCode: "0000", id_token: "fake-token", expires_in: 3600 }), { status: 200 });
      if (url.includes("/checkout/create")) {
        return new Response(JSON.stringify({ statusCode: "0000", paymentID: "TR0011cancel", bkashURL: "https://x" }), { status: 200 });
      }
      if (url.includes("/checkout/execute")) executeCalls.push(url);
      throw new Error(`unexpected fetch to ${url}`);
    }) as unknown as typeof fetch;

    await request(app).post(`/api/payments/${secondBookingId}/bkash`).set(auth(rider.token));
    const cb = await request(app).get("/api/payments/bkash/callback").query({ paymentID: "TR0011cancel", status: "cancel" });
    expect(cb.status).toBe(200);
    expect(executeCalls).toHaveLength(0);

    const check = await request(app).get(`/api/payments/booking/${secondBookingId}`).set(auth(rider.token));
    expect(check.body.payment.status).toBe("cancelled");
  });
});

describe("manual transfer fallback", () => {
  it("validates method and reference", async () => {
    const bad1 = await request(app).post(`/api/payments/${bookingId}/manual`).set(auth(rider.token)).send({ method: "cash", reference: "x" });
    expect(bad1.status).toBe(400);
    const bad2 = await request(app).post(`/api/payments/${bookingId}/manual`).set(auth(rider.token)).send({ method: "manual_bkash", reference: "  " });
    expect(bad2.status).toBe(400);
  });

  it("records a self-reported transfer as pending — never auto-confirmed", async () => {
    const id = await bookARide();
    const res = await request(app).post(`/api/payments/${id}/manual`).set(auth(rider.token)).send({ method: "manual_nagad", reference: "9K3XJ2LQ" });
    expect(res.status).toBe(201);
    expect(res.body.payment).toMatchObject({ method: "manual_nagad", status: "pending", reference: "9K3XJ2LQ", amount: SERVICE_FEE_BDT });

    const check = await request(app).get(`/api/payments/booking/${id}`).set(auth(rider.token));
    expect(check.body.payment.status).toBe("pending");
  });

  it("rejects a manual submission from someone who doesn't own the booking", async () => {
    const id = await bookARide();
    const res = await request(app).post(`/api/payments/${id}/manual`).set(auth(outsider.token)).send({ method: "manual_bkash", reference: "ABC123" });
    expect(res.status).toBe(404);
  });
});
