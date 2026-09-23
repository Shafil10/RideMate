import { Router } from "express";
import { prisma } from "../prisma.js";
import { requireAuth } from "../middleware/auth.js";
import { haversineKm } from "../lib/geo.js";
import { notify, notifyMany } from "../lib/push.js";

// Live trips: the driver starts a trip, their phone reports its position every few
// seconds, and each rider sees the driver on a map. Position is held as a single
// "latest" row per ride — there's no trail, and it's deleted when the trip ends.
const router = Router();

// You can start a trip up to this long before its scheduled departure. Stops a
// driver from "starting" tomorrow's ride today and broadcasting their location for hours.
const START_WINDOW_MS = 2 * 60 * 60 * 1000;
// A rider gets a heads-up when the driver is this close to their pickup point.
const NEARBY_KM = 0.35;

// Bookings we've already sent an "arriving" nudge for — in memory, so a server
// restart may repeat one, which is harmless.
const arrivalNotified = new Set<string>();

const RIDE_SELECT = {
  id: true,
  driverId: true,
  status: true,
  origin: true,
  destination: true,
  departureTime: true,
} as const;

router.post("/:rideId/start", requireAuth, async (req, res) => {
  const ride = await prisma.ride.findUnique({ where: { id: req.params.rideId }, select: RIDE_SELECT });
  if (!ride || ride.driverId !== req.user!.sub) return res.status(404).json({ error: "Ride not found." });

  if (ride.status === "in-progress") return res.json({ status: ride.status });
  if (ride.status !== "scheduled") {
    return res.status(409).json({ error: `This ride is already ${ride.status}.` });
  }
  if (ride.departureTime.getTime() - Date.now() > START_WINDOW_MS) {
    return res.status(400).json({ error: "You can start a trip up to 2 hours before its departure time." });
  }

  await prisma.ride.update({ where: { id: ride.id }, data: { status: "in-progress", startedAt: new Date() } });

  const riders = await prisma.booking.findMany({
    where: { rideId: ride.id, status: "confirmed" },
    select: { riderId: true },
  });
  notifyMany(
    riders.map((b) => b.riderId),
    {
      title: "Your driver is on the way",
      body: `${req.user!.name} has started the trip to ${ride.destination}. Tap to follow them live.`,
      data: { type: "trip", rideId: ride.id },
    },
  );

  res.json({ status: "in-progress" });
});

router.post("/:rideId/location", requireAuth, async (req, res) => {
  const { lat, lng, heading, speedKmh } = req.body ?? {};
  if (
    typeof lat !== "number" || typeof lng !== "number" ||
    !Number.isFinite(lat) || !Number.isFinite(lng) ||
    lat < -90 || lat > 90 || lng < -180 || lng > 180
  ) {
    return res.status(400).json({ error: "A valid lat and lng are required." });
  }

  const ride = await prisma.ride.findUnique({ where: { id: req.params.rideId }, select: RIDE_SELECT });
  if (!ride || ride.driverId !== req.user!.sub) return res.status(404).json({ error: "Ride not found." });
  if (ride.status !== "in-progress") {
    return res.status(409).json({ error: "Start the trip before sharing your location." });
  }

  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  await prisma.rideLocation.upsert({
    where: { rideId: ride.id },
    create: { rideId: ride.id, lat, lng, heading: num(heading), speedKmh: num(speedKmh) },
    update: { lat, lng, heading: num(heading), speedKmh: num(speedKmh) },
  });

  const stops = await prisma.booking.findMany({
    where: { rideId: ride.id, status: "confirmed", pickupLat: { not: null }, pickupLng: { not: null } },
    select: { id: true, riderId: true, pickupLat: true, pickupLng: true },
  });
  for (const stop of stops) {
    if (arrivalNotified.has(stop.id)) continue;
    if (haversineKm(lat, lng, stop.pickupLat!, stop.pickupLng!) <= NEARBY_KM) {
      arrivalNotified.add(stop.id);
      notify(stop.riderId, {
        title: "Your driver is almost there",
        body: `${req.user!.name} is close to your pickup point.`,
        data: { type: "trip", rideId: ride.id },
      });
    }
  }

  res.status(204).end();
});

// Everything the live map needs, for either side of the trip. A driver sees every
// stop; a rider sees only their own — other passengers' pickup points aren't theirs to see.
router.get("/:rideId/track", requireAuth, async (req, res) => {
  const userId = req.user!.sub;
  const ride = await prisma.ride.findUnique({
    where: { id: req.params.rideId },
    include: {
      driver: {
        select: {
          id: true, name: true, phoneNumber: true,
          vehicleMake: true, vehicleModel: true, vehicleColor: true, vehiclePlate: true,
        },
      },
      location: true,
      bookings: {
        where: { status: "confirmed" },
        select: {
          id: true, riderId: true, pickupPoint: true, pickupLat: true, pickupLng: true,
          dropoffPoint: true, dropoffLat: true, dropoffLng: true,
          rider: { select: { name: true, phoneNumber: true } },
        },
      },
    },
  });
  if (!ride) return res.status(404).json({ error: "Ride not found." });

  const isDriver = ride.driverId === userId;
  const myBooking = ride.bookings.find((b) => b.riderId === userId);
  if (!isDriver && !myBooking) {
    return res.status(403).json({ error: "Only the driver and booked passengers can follow this trip." });
  }

  const visibleStops = isDriver ? ride.bookings : [myBooking!];

  res.json({
    ride: {
      id: ride.id,
      status: ride.status,
      origin: ride.origin,
      originLat: ride.originLat,
      originLng: ride.originLng,
      destination: ride.destination,
      destLat: ride.destLat,
      destLng: ride.destLng,
      departureTime: ride.departureTime.toISOString(),
      startedAt: ride.startedAt ? ride.startedAt.toISOString() : null,
      endedAt: ride.endedAt ? ride.endedAt.toISOString() : null,
    },
    driver: {
      id: ride.driver.id,
      name: ride.driver.name,
      phoneNumber: isDriver ? null : ride.driver.phoneNumber,
      vehicle: {
        make: ride.driver.vehicleMake,
        model: ride.driver.vehicleModel,
        color: ride.driver.vehicleColor,
        plate: ride.driver.vehiclePlate,
      },
    },
    location: ride.location
      ? {
          lat: ride.location.lat,
          lng: ride.location.lng,
          heading: ride.location.heading,
          speedKmh: ride.location.speedKmh,
          updatedAt: ride.location.updatedAt.toISOString(),
        }
      : null,
    stops: visibleStops.map((b) => ({
      bookingId: b.id,
      riderId: b.riderId,
      riderName: b.rider.name,
      // Only the driver gets a rider's number; riders only ever see their own stop.
      riderPhone: isDriver ? b.rider.phoneNumber : null,
      pickupPoint: b.pickupPoint,
      pickupLat: b.pickupLat,
      pickupLng: b.pickupLng,
      dropoffPoint: b.dropoffPoint,
      dropoffLat: b.dropoffLat,
      dropoffLng: b.dropoffLng,
    })),
  });
});

router.post("/:rideId/end", requireAuth, async (req, res) => {
  const ride = await prisma.ride.findUnique({ where: { id: req.params.rideId }, select: RIDE_SELECT });
  if (!ride || ride.driverId !== req.user!.sub) return res.status(404).json({ error: "Ride not found." });

  if (ride.status === "completed") return res.json({ status: "completed" });
  if (ride.status !== "in-progress") {
    return res.status(409).json({ error: "Only a trip that's in progress can be ended." });
  }

  await prisma.$transaction([
    prisma.ride.update({ where: { id: ride.id }, data: { status: "completed", endedAt: new Date() } }),
    prisma.rideLocation.deleteMany({ where: { rideId: ride.id } }),
  ]);

  const riders = await prisma.booking.findMany({
    where: { rideId: ride.id, status: "confirmed" },
    select: { id: true, riderId: true },
  });
  riders.forEach((b) => arrivalNotified.delete(b.id));
  notifyMany(
    riders.map((b) => b.riderId),
    {
      title: "Trip completed",
      body: `You've arrived at ${ride.destination}. How was ${req.user!.name}?`,
      data: { type: "rate", rideId: ride.id },
    },
  );

  res.json({ status: "completed" });
});

// A driver calling off a ride that hasn't started: every rider's booking is
// cancelled at no charge to them (the driver's the one backing out), seats reset,
// open fare offers are closed, and everyone booked is told.
router.post("/:rideId/cancel", requireAuth, async (req, res) => {
  const ride = await prisma.ride.findUnique({ where: { id: req.params.rideId }, select: RIDE_SELECT });
  if (!ride || ride.driverId !== req.user!.sub) return res.status(404).json({ error: "Ride not found." });

  if (ride.status === "cancelled") return res.json({ status: "cancelled" });
  if (ride.status !== "scheduled") {
    return res.status(409).json({ error: "A trip that has started can't be cancelled — end it instead." });
  }

  const riders = await prisma.booking.findMany({
    where: { rideId: ride.id, status: "confirmed" },
    select: { riderId: true },
  });
  const now = new Date();

  await prisma.$transaction([
    prisma.booking.updateMany({
      where: { rideId: ride.id, status: "confirmed" },
      data: { status: "cancelled", cancellationFee: 0, cancelledAt: now },
    }),
    prisma.fareOffer.updateMany({
      where: { rideId: ride.id, status: { in: ["pending", "countered"] } },
      data: { status: "withdrawn" },
    }),
    prisma.ride.update({ where: { id: ride.id }, data: { status: "cancelled", seatsTaken: 0 } }),
  ]);

  notifyMany(
    riders.map((b) => b.riderId),
    {
      title: "Ride cancelled",
      body: `${req.user!.name} cancelled the ${ride.origin} to ${ride.destination} ride. You haven't been charged.`,
      data: { type: "ride-cancelled", rideId: ride.id },
    },
  );

  res.json({ status: "cancelled" });
});

export default router;
