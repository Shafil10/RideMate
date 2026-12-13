import { Router } from "express";
import { prisma } from "../prisma.js";
import { requireAuth } from "../middleware/auth.js";
import { buildJourneyGuide, buildJourneyRoute } from "../ai/journey.js";
import { buildRideInsights } from "../ai/rideInsights.js";
import { getRatingSummaries } from "./rides.js";
import { planStops, type PlanStop } from "../ai/stopPlanner.js";
import { predictNextTrip } from "../ai/decisionTree.js";

const router = Router();

interface PointInput {
  lat: number;
  lng: number;
  label?: string;
}

function parsePoint(value: unknown): PointInput | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  const lat = Number(v.lat);
  const lng = Number(v.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  const label = typeof v.label === "string" ? v.label.slice(0, 200) : undefined;
  return { lat, lng, label };
}

function parseTime(value: unknown): Date {
  const d = typeof value === "string" ? new Date(value) : null;
  return d && !Number.isNaN(d.getTime()) ? d : new Date();
}

// Same-city trips only — also keeps a malformed request from asking OSRM to
// route across the country.
const MAX_TRIP_KM = 80;

function tooFar(a: PointInput, b: PointInput) {
  return Math.hypot(a.lat - b.lat, (a.lng - b.lng) * Math.cos((a.lat * Math.PI) / 180)) * 111 > MAX_TRIP_KM;
}

// Fast: just the road route + traffic-adjusted ETA, so the map can draw the real
// route immediately while the slower AI guide is still being prepared.
router.post("/route", requireAuth, async (req, res) => {
  const origin = parsePoint(req.body?.origin);
  const destination = parsePoint(req.body?.destination);
  if (!origin || !destination) return res.status(400).json({ error: "origin and destination {lat, lng} are required." });
  if (tooFar(origin, destination)) return res.status(400).json({ error: "That trip is too long for RideMate." });

  const { route } = await buildJourneyRoute(origin, destination, parseTime(req.body?.departureTime));
  res.json({ route });
});

router.post("/journey", requireAuth, async (req, res) => {
  const origin = parsePoint(req.body?.origin);
  const destination = parsePoint(req.body?.destination);
  if (!origin || !destination) return res.status(400).json({ error: "origin and destination {lat, lng} are required." });
  if (tooFar(origin, destination)) return res.status(400).json({ error: "That trip is too long for RideMate." });

  const guide = await buildJourneyGuide(origin, destination, parseTime(req.body?.departureTime));
  res.json({ guide });
});

router.post("/ride-insights", requireAuth, async (req, res) => {
  const origin = parsePoint(req.body?.origin);
  const destination = parsePoint(req.body?.destination);
  const rideIds = Array.isArray(req.body?.rideIds)
    ? [...new Set((req.body.rideIds as unknown[]).filter((id): id is string => typeof id === "string"))].slice(0, 15)
    : [];
  if (!origin || !destination) return res.status(400).json({ error: "origin and destination {lat, lng} are required." });
  if (rideIds.length === 0) return res.json({ insights: [] });

  const wanted = typeof req.body?.desiredTime === "string" ? parseTime(req.body.desiredTime) : null;

  const rides = await prisma.ride.findMany({
    where: { id: { in: rideIds } },
    select: {
      id: true, originLat: true, originLng: true, destLat: true, destLng: true,
      departureTime: true, farePerSeat: true, seatsTotal: true, seatsTaken: true, driverId: true,
      driver: { select: { name: true } },
    },
  });
  const ratings = await getRatingSummaries(rides.map((r) => r.driverId));

  const insights = await buildRideInsights(
    rides.map((r) => ({
      id: r.id,
      originLat: r.originLat,
      originLng: r.originLng,
      destLat: r.destLat,
      destLng: r.destLng,
      departureTime: r.departureTime,
      farePerSeat: r.farePerSeat,
      seatsTotal: r.seatsTotal,
      seatsTaken: r.seatsTaken,
      driverName: r.driver.name,
      rating: ratings.get(r.driverId) ?? null,
    })),
    origin,
    destination,
    wanted,
  );
  res.json({ insights });
});

// Driver: best order to visit this ride's pickups and drop-offs (see stopPlanner.ts).
router.get("/stop-plan/:rideId", requireAuth, async (req, res) => {
  const ride = await prisma.ride.findUnique({
    where: { id: req.params.rideId },
    select: {
      driverId: true, originLat: true, originLng: true, destLat: true, destLng: true,
      bookings: {
        where: { status: "confirmed" },
        orderBy: { createdAt: "asc" },
        select: {
          id: true, pickupPoint: true, pickupLat: true, pickupLng: true,
          dropoffPoint: true, dropoffLat: true, dropoffLng: true,
          rider: { select: { name: true } },
        },
      },
    },
  });
  if (!ride || ride.driverId !== req.user!.sub) return res.status(404).json({ error: "Ride not found." });
  if (ride.originLat === null || ride.originLng === null || ride.destLat === null || ride.destLng === null) {
    return res.json({ plan: null });
  }

  const stops: PlanStop[] = [];
  for (const b of ride.bookings) {
    if (b.pickupLat !== null && b.pickupLng !== null) {
      stops.push({ bookingId: b.id, riderName: b.rider.name, kind: "pickup", label: b.pickupPoint, lat: b.pickupLat, lng: b.pickupLng });
    }
    if (b.dropoffPoint && b.dropoffLat !== null && b.dropoffLng !== null) {
      stops.push({ bookingId: b.id, riderName: b.rider.name, kind: "dropoff", label: b.dropoffPoint, lat: b.dropoffLat, lng: b.dropoffLng });
    }
  }
  if (stops.length < 2) return res.json({ plan: null });

  res.json({
    plan: planStops({ lat: ride.originLat, lng: ride.originLng }, { lat: ride.destLat, lng: ride.destLng }, stops.slice(0, 16)),
  });
});

// Passenger: where they usually go at this time of the week, learned with a
// decision tree from their own past bookings.
router.get("/next-trip", requireAuth, async (req, res) => {
  const bookings = await prisma.booking.findMany({
    where: { riderId: req.user!.sub, status: "confirmed" },
    orderBy: { createdAt: "desc" },
    take: 60,
    select: {
      pickupPoint: true, dropoffPoint: true, dropoffLat: true, dropoffLng: true,
      ride: { select: { departureTime: true, destination: true, destLat: true, destLng: true } },
    },
  });
  const trips = bookings.map((b) => ({
    when: b.ride.departureTime,
    from: b.pickupPoint,
    to: b.dropoffPoint || b.ride.destination,
    lat: b.dropoffPoint ? b.dropoffLat : b.ride.destLat,
    lng: b.dropoffPoint ? b.dropoffLng : b.ride.destLng,
  }));

  const prediction = predictNextTrip(trips, new Date());
  // Below 50% the tree is guessing — better to suggest nothing.
  if (!prediction || prediction.confidence < 0.5) return res.json({ prediction: null });
  const where = trips.find((t) => t.to === prediction.destination && t.lat !== null && t.lng !== null);
  if (!where) return res.json({ prediction: null });
  res.json({ prediction: { ...prediction, lat: where.lat, lng: where.lng } });
});

export default router;
