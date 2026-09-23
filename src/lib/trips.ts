import type { Ride, RideStatus } from "./api";

// Straight-line distance understates a road trip; this nudges it toward reality.
const ROAD_FACTOR = 1.3;
// City average when we don't have a trustworthy live speed (stopped at a light,
// or a fresh GPS fix that hasn't got a speed yet).
const DEFAULT_SPEED_KMH = 18;
const MIN_TRUSTED_SPEED_KMH = 12;
const MAX_ASSUMED_SPEED_KMH = 45;

// Rough minutes until the driver reaches a point. Deliberately simple and honest:
// no traffic feed, so it's "about N min", never a promise.
export function etaMinutes(distanceKm: number, speedKmh: number | null): number {
  const speed =
    speedKmh !== null && speedKmh >= MIN_TRUSTED_SPEED_KMH ? Math.min(speedKmh, MAX_ASSUMED_SPEED_KMH) : DEFAULT_SPEED_KMH;
  return Math.max(1, Math.round(((distanceKm * ROAD_FACTOR) / speed) * 60));
}

export function formatDistance(km: number): string {
  return km < 1 ? `${Math.max(10, Math.round((km * 1000) / 10) * 10)} m` : `${km.toFixed(1)} km`;
}

// A scheduled ride that's a little past its time still counts as upcoming — trips
// run late, and the driver may not have tapped "Start" yet.
const UPCOMING_GRACE_MS = 90 * 60 * 1000;

export type RideStage = "upcoming" | "live" | "completed" | "cancelled";

export function rideStage(ride: Pick<Ride, "status" | "departureTime">, now = Date.now()): RideStage {
  const status: RideStatus = ride.status;
  if (status === "cancelled") return "cancelled";
  if (status === "completed") return "completed";
  if (status === "in-progress") return "live";
  return new Date(ride.departureTime).getTime() > now - UPCOMING_GRACE_MS ? "upcoming" : "completed";
}

// A location fix older than this is treated as "we've lost them".
export const STALE_LOCATION_MS = 45_000;
