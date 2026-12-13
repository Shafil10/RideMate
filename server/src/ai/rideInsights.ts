import { estimateFairFare, haversineKm, matchToRoute, type LatLng } from "../lib/geo.js";
import { cleanText, groqJson } from "../lib/groq.js";
import { fuzzyMatchScore } from "./fuzzy.js";

// "Why this ride?" for search results. The ranking itself is deterministic —
// computed here from facts (how close the driver passes, timing, rating, price) —
// so it's explainable and works with no AI at all. The model's only job is to
// turn each ride's facts into one natural sentence, and it's never given the
// chance to change the order or invent facts.

export interface InsightRide {
  id: string;
  originLat: number | null;
  originLng: number | null;
  destLat: number | null;
  destLng: number | null;
  departureTime: Date;
  farePerSeat: number;
  seatsTotal: number;
  seatsTaken: number;
  driverName: string;
  rating: { average: number; count: number } | null;
}

export interface RideFacts {
  pickupWalkM: number | null;
  dropoffWalkM: number | null;
  minutesFromWanted: number | null;
  seatsLeft: number;
  fare: number;
  fairFare: number | null;
  rating: { average: number; count: number } | null;
}

export interface RideInsight {
  rideId: string;
  score: number;
  reason: string;
  tags: string[];
  facts: RideFacts;
}

export function rideFacts(ride: InsightRide, origin: LatLng, destination: LatLng, wanted: Date | null): RideFacts {
  const hasRoute = ride.originLat !== null && ride.originLng !== null && ride.destLat !== null && ride.destLng !== null;
  let pickupWalkM: number | null = null;
  let dropoffWalkM: number | null = null;
  let fairFare: number | null = null;
  if (hasRoute) {
    const start = { lat: ride.originLat!, lng: ride.originLng! };
    const end = { lat: ride.destLat!, lng: ride.destLng! };
    pickupWalkM = Math.round(matchToRoute(origin, start, end).distanceMeters);
    dropoffWalkM = Math.round(matchToRoute(destination, start, end).distanceMeters);
    const myKm = haversineKm(origin.lat, origin.lng, destination.lat, destination.lng);
    const seats = Math.max(1, ride.seatsTotal);
    fairFare = Math.round(estimateFairFare(myKm, ride.departureTime) / seats);
  }
  return {
    pickupWalkM,
    dropoffWalkM,
    minutesFromWanted: wanted ? Math.round((ride.departureTime.getTime() - wanted.getTime()) / 60000) : null,
    seatsLeft: Math.max(0, ride.seatsTotal - ride.seatsTaken),
    fare: ride.farePerSeat,
    fairFare,
    rating: ride.rating,
  };
}

// Match score 0-100 from a fuzzy inference system (see fuzzy.ts): walking
// distance, timing, price and rating are fuzzified and combined by IF-THEN rules.
// Missing facts fall back to middling values so they neither help nor hurt much.
export function scoreRide(f: RideFacts): number {
  return fuzzyMatchScore({
    walkM: (f.pickupWalkM ?? 450) + (f.dropoffWalkM ?? 450),
    minutesOff: f.minutesFromWanted ?? 20,
    priceRatio: f.fairFare ? f.fare / f.fairFare : 1,
    rating: f.rating && f.rating.count > 0 ? f.rating.average : 4,
  });
}

export function rideTags(f: RideFacts): string[] {
  const tags: string[] = [];
  if (f.pickupWalkM !== null && f.pickupWalkM <= 150) tags.push("Doorstep pickup");
  if (f.minutesFromWanted !== null && Math.abs(f.minutesFromWanted) <= 10) tags.push("On your time");
  if (f.fairFare !== null && f.fare < f.fairFare * 0.9) tags.push("Good price");
  if (f.rating && f.rating.count >= 3 && f.rating.average >= 4.5) tags.push("Top rated");
  if (f.seatsLeft === 1) tags.push("Last seat");
  return tags;
}

function describeMinutes(m: number) {
  if (Math.abs(m) <= 5) return "leaves right when you wanted";
  return m > 0 ? `leaves ${m} min after your time` : `leaves ${-m} min before your time`;
}

export function templateReason(f: RideFacts): string {
  const parts: string[] = [];
  if (f.pickupWalkM !== null) parts.push(f.pickupWalkM <= 150 ? "passes right by your start" : `passes ~${Math.round(f.pickupWalkM / 10) * 10} m from your start`);
  if (f.minutesFromWanted !== null) parts.push(describeMinutes(f.minutesFromWanted));
  if (f.rating && f.rating.count > 0) parts.push(`driver rated ${f.rating.average.toFixed(1)}★`);
  const text = parts.join(", ");
  return text ? text[0].toUpperCase() + text.slice(1) + "." : "On your route.";
}

const SYSTEM_PROMPT = `You write one-line ride recommendations for RideMate, a student carpool app in Dhaka.
Use ONLY the facts given — never invent distances, times, prices or ratings. Reply with one JSON object only.`;

export async function buildRideInsights(rides: InsightRide[], origin: LatLng, destination: LatLng, wanted: Date | null): Promise<RideInsight[]> {
  const scored = rides
    .map((r) => {
      const facts = rideFacts(r, origin, destination, wanted);
      return { ride: r, facts, score: scoreRide(facts) };
    })
    .sort((a, b) => b.score - a.score);

  const ai = scored.length
    ? await groqJson<{ reasons?: Record<string, unknown> }>(
        SYSTEM_PROMPT,
        `For each ride, write a reason (max 16 words) a passenger would find useful, mentioning the most important facts first.
Facts use metres for walking distance to where the car passes, minutes relative to the passenger's wanted time (negative = earlier), and fares in BDT.
Return {"reasons": {"<rideId>": "<reason>", ...}}.

${JSON.stringify(
  scored.map(({ ride, facts }) => ({
    rideId: ride.id,
    driver: ride.driverName.split(" ")[0],
    walkToPickupM: facts.pickupWalkM,
    walkFromDropoffM: facts.dropoffWalkM,
    minutesFromWanted: facts.minutesFromWanted,
    seatsLeft: facts.seatsLeft,
    fareBDT: facts.fare,
    typicalFareBDT: facts.fairFare,
    rating: facts.rating ? `${facts.rating.average} from ${facts.rating.count} ratings` : "new driver",
  })),
)}`,
        600,
      )
    : null;

  return scored.map(({ ride, facts, score }) => ({
    rideId: ride.id,
    score,
    reason: cleanText(ai?.reasons?.[ride.id], 140) || templateReason(facts),
    tags: rideTags(facts),
    facts,
  }));
}
