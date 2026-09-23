import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import app from "../src/app.js";
import { prisma } from "../src/prisma.js";
import { auth, cleanupUsers, makeRide, makeUser } from "./helpers.js";

let driver: Awaited<ReturnType<typeof makeUser>>;
let rider: Awaited<ReturnType<typeof makeUser>>;
let rider2: Awaited<ReturnType<typeof makeUser>>;
let outsider: Awaited<ReturnType<typeof makeUser>>;

const pickup = { pickupPoint: "Dhanmondi 27", pickupLat: 23.7461, pickupLng: 90.3742 };

beforeAll(async () => {
  driver = await makeUser("offer-driver");
  rider = await makeUser("offer-rider");
  rider2 = await makeUser("offer-rider2");
  outsider = await makeUser("offer-outsider");
});

afterAll(async () => {
  await cleanupUsers([driver.id, rider.id, rider2.id, outsider.id]);
  await prisma.$disconnect();
});

const offer = (token: string, rideId: string, amount: unknown) =>
  request(app).post("/api/offers").set(auth(token)).send({ rideId, amount, ...pickup });

describe("making an offer", () => {
  it("validates the amount and the ride", async () => {
    const ride = await makeRide(driver.id);
    expect((await offer(rider.token, ride.id, 5)).status).toBe(400);
    expect((await offer(rider.token, ride.id, 80.5)).status).toBe(400);
    expect((await offer(rider.token, "nope", 80)).status).toBe(404);
    expect((await offer(driver.token, ride.id, 80)).status).toBe(400);
  });

  it("replaces the rider's earlier open offer on the same ride", async () => {
    const ride = await makeRide(driver.id);
    const first = await offer(rider.token, ride.id, 60);
    expect(first.status).toBe(201);
    const second = await offer(rider.token, ride.id, 70);
    expect(second.status).toBe(201);

    const old = await prisma.fareOffer.findUniqueOrThrow({ where: { id: first.body.offer.id } });
    expect(old.status).toBe("withdrawn");

    const incoming = await request(app).get("/api/offers/incoming").set(auth(driver.token));
    const forRide = incoming.body.offers.filter((o: { rideId: string }) => o.rideId === ride.id);
    expect(forRide).toHaveLength(1);
    expect(forRide[0]).toMatchObject({ amount: 70, status: "pending" });
    expect(forRide[0].rider.name).toBe(rider.name);
  });
});

describe("driver accepts", () => {
  it("books the rider at the offered fare, not the listed one", async () => {
    const ride = await makeRide(driver.id, { farePerSeat: 100 });
    const made = await offer(rider.token, ride.id, 65);

    const notTheDriver = await request(app).post(`/api/offers/${made.body.offer.id}/accept`).set(auth(outsider.token));
    expect(notTheDriver.status).toBe(404);

    const accepted = await request(app).post(`/api/offers/${made.body.offer.id}/accept`).set(auth(driver.token));
    expect(accepted.status).toBe(200);
    expect(accepted.body.offer.status).toBe("accepted");

    const booking = await prisma.booking.findFirstOrThrow({ where: { rideId: ride.id, riderId: rider.id } });
    expect(booking).toMatchObject({ fare: 65, status: "confirmed", pickupPoint: "Dhanmondi 27" });
    expect((await prisma.ride.findUniqueOrThrow({ where: { id: ride.id } })).seatsTaken).toBe(1);

    const again = await request(app).post(`/api/offers/${made.body.offer.id}/accept`).set(auth(driver.token));
    expect(again.status).toBe(409);
  });

  it("closes the other open offers when the last seat goes", async () => {
    const ride = await makeRide(driver.id, { seatsTotal: 1 });
    const a = await offer(rider.token, ride.id, 70);
    const b = await offer(rider2.token, ride.id, 90);
    await request(app).post(`/api/offers/${a.body.offer.id}/accept`).set(auth(driver.token));
    expect((await prisma.fareOffer.findUniqueOrThrow({ where: { id: b.body.offer.id } })).status).toBe("declined");
  });
});

describe("counter-offers", () => {
  it("goes back to the rider, who can accept the counter", async () => {
    const ride = await makeRide(driver.id);
    const made = await offer(rider.token, ride.id, 50);
    const id = made.body.offer.id;

    expect((await request(app).post(`/api/offers/${id}/counter`).set(auth(driver.token)).send({ amount: 50 })).status).toBe(400);
    const counter = await request(app).post(`/api/offers/${id}/counter`).set(auth(driver.token)).send({ amount: 80 });
    expect(counter.body.offer).toMatchObject({ status: "countered", counterAmount: 80, amount: 50 });

    // Now it's the rider's move, not the driver's.
    expect((await request(app).post(`/api/offers/${id}/accept`).set(auth(driver.token))).status).toBe(409);

    const mine = await request(app).get("/api/offers/mine").set(auth(rider.token));
    expect(mine.body.offers.find((o: { id: string }) => o.id === id)).toMatchObject({ status: "countered", counterAmount: 80 });

    const accepted = await request(app).post(`/api/offers/${id}/accept`).set(auth(rider.token));
    expect(accepted.status).toBe(200);
    const booking = await prisma.booking.findFirstOrThrow({ where: { rideId: ride.id, riderId: rider.id } });
    expect(booking.fare).toBe(80);
  });

  it("lets the rider decline a counter, and either side decline in their turn", async () => {
    const ride = await makeRide(driver.id);
    const made = await offer(rider.token, ride.id, 50);
    await request(app).post(`/api/offers/${made.body.offer.id}/counter`).set(auth(driver.token)).send({ amount: 90 });
    const declined = await request(app).post(`/api/offers/${made.body.offer.id}/decline`).set(auth(rider.token));
    expect(declined.body.offer.status).toBe("declined");

    const second = await offer(rider.token, ride.id, 60);
    const byDriver = await request(app).post(`/api/offers/${second.body.offer.id}/decline`).set(auth(driver.token));
    expect(byDriver.body.offer.status).toBe("declined");
  });
});

describe("withdrawing", () => {
  it("lets the rider pull an open offer", async () => {
    const ride = await makeRide(driver.id);
    const made = await offer(rider.token, ride.id, 55);
    const res = await request(app).post(`/api/offers/${made.body.offer.id}/withdraw`).set(auth(rider.token));
    expect(res.body.offer.status).toBe("withdrawn");
    const again = await request(app).post(`/api/offers/${made.body.offer.id}/withdraw`).set(auth(rider.token));
    expect(again.status).toBe(409);
  });
});
