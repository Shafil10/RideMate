import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import app from "../src/app.js";
import { prisma } from "../src/prisma.js";
import { auth, cleanupUsers, makeRide, makeUser } from "./helpers.js";

let driver: Awaited<ReturnType<typeof makeUser>>;
let rider: Awaited<ReturnType<typeof makeUser>>;
let other: Awaited<ReturnType<typeof makeUser>>;
let rideId: string;

beforeAll(async () => {
  driver = await makeUser("trip-driver", { phoneNumber: "+8801700000001" });
  rider = await makeUser("trip-rider");
  other = await makeUser("trip-other");
  const ride = await makeRide(driver.id);
  rideId = ride.id;
  await request(app)
    .post(`/api/rides/${rideId}/join`)
    .set(auth(rider.token))
    .send({ pickupPoint: "Dhanmondi 27", pickupLat: 23.7461, pickupLng: 90.3742 });
});

afterAll(async () => {
  await cleanupUsers([driver.id, rider.id, other.id]);
  await prisma.$disconnect();
});

describe("live trip lifecycle", () => {
  it("only lets the driver start their own ride", async () => {
    const asRider = await request(app).post(`/api/trips/${rideId}/start`).set(auth(rider.token));
    expect(asRider.status).toBe(404);
  });

  it("refuses location updates until the trip is started", async () => {
    const res = await request(app).post(`/api/trips/${rideId}/location`).set(auth(driver.token)).send({ lat: 23.75, lng: 90.38 });
    expect(res.status).toBe(409);
  });

  it("refuses to start a ride that's more than 2 hours away", async () => {
    const far = await makeRide(driver.id, { departureTime: new Date(Date.now() + 5 * 3600_000) });
    const res = await request(app).post(`/api/trips/${far.id}/start`).set(auth(driver.token));
    expect(res.status).toBe(400);
  });

  it("starts the trip, and it's idempotent", async () => {
    const res = await request(app).post(`/api/trips/${rideId}/start`).set(auth(driver.token));
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("in-progress");
    const again = await request(app).post(`/api/trips/${rideId}/start`).set(auth(driver.token));
    expect(again.body.status).toBe("in-progress");
  });

  it("rejects out-of-range coordinates", async () => {
    const res = await request(app).post(`/api/trips/${rideId}/location`).set(auth(driver.token)).send({ lat: 123, lng: 90 });
    expect(res.status).toBe(400);
  });

  it("stores the driver's position and shows it to the booked rider", async () => {
    const post = await request(app)
      .post(`/api/trips/${rideId}/location`)
      .set(auth(driver.token))
      .send({ lat: 23.76, lng: 90.39, heading: 45, speedKmh: 28 });
    expect(post.status).toBe(204);

    const track = await request(app).get(`/api/trips/${rideId}/track`).set(auth(rider.token));
    expect(track.status).toBe(200);
    expect(track.body.ride.status).toBe("in-progress");
    expect(track.body.location).toMatchObject({ lat: 23.76, lng: 90.39, heading: 45, speedKmh: 28 });
    // The rider sees the driver's number (they're booked) and only their own stop.
    expect(track.body.driver.phoneNumber).toBe("+8801700000001");
    expect(track.body.stops).toHaveLength(1);
    expect(track.body.stops[0].riderId).toBe(rider.id);
  });

  it("keeps the trip private from anyone not on it", async () => {
    const res = await request(app).get(`/api/trips/${rideId}/track`).set(auth(other.token));
    expect(res.status).toBe(403);
  });

  it("won't let a rider cancel their booking once the trip has started", async () => {
    const res = await request(app).post(`/api/rides/${rideId}/cancel`).set(auth(rider.token));
    expect(res.status).toBe(409);
  });

  it("ends the trip and clears the live position", async () => {
    const end = await request(app).post(`/api/trips/${rideId}/end`).set(auth(driver.token));
    expect(end.body.status).toBe("completed");
    const track = await request(app).get(`/api/trips/${rideId}/track`).set(auth(driver.token));
    expect(track.body.ride.status).toBe("completed");
    expect(track.body.location).toBeNull();
    // A finished trip shows in history straight away, even before its departure time.
    const history = await request(app).get("/api/rides/history").set(auth(rider.token));
    expect(history.body.history.map((h: { id: string }) => h.id)).toContain(rideId);
  });
});

describe("driver cancelling a ride", () => {
  it("cancels every booking free of charge, frees the seats and hides the ride from search", async () => {
    const ride = await makeRide(driver.id);
    await request(app).post(`/api/rides/${ride.id}/join`).set(auth(rider.token)).send({ pickupPoint: "Somewhere" });

    const res = await request(app).post(`/api/trips/${ride.id}/cancel`).set(auth(driver.token));
    expect(res.body.status).toBe("cancelled");

    const booking = await prisma.booking.findFirstOrThrow({ where: { rideId: ride.id } });
    expect(booking).toMatchObject({ status: "cancelled", cancellationFee: 0 });
    expect((await prisma.ride.findUniqueOrThrow({ where: { id: ride.id } })).seatsTaken).toBe(0);

    const list = await request(app).get("/api/rides").set(auth(other.token));
    expect(list.body.rides.map((r: { id: string }) => r.id)).not.toContain(ride.id);

    const join = await request(app).post(`/api/rides/${ride.id}/join`).set(auth(other.token)).send({ pickupPoint: "x" });
    expect(join.status).toBe(409);
  });
});
