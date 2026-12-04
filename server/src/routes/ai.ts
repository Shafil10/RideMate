import { Router } from "express";
import { prisma } from "../prisma.js";
import { requireAuth } from "../middleware/auth.js";
import { buildJourneyGuide, buildJourneyRoute } from "../ai/journey.js";
import { buildRideInsights } from "../ai/rideInsights.js";
import { getRatingSummaries } from "./rides.js";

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

export default router;
