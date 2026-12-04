const EARTH_RADIUS_KM = 6371;

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return EARTH_RADIUS_KM * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

const BASE_FARE = 100;
const RATE_PER_KM = 30;

// Dhaka's typical school/office rush windows. No live traffic feed — this is an
// explainable time-of-day heuristic, not a black-box prediction.
const RUSH_HOUR_MULTIPLIER = 1.3;

export function isRushHour(departureTime: Date): boolean {
  const hour = departureTime.getHours();
  return (hour >= 8 && hour < 10) || (hour >= 17 && hour < 20);
}

// Fully automatic: recalculates live from distance and departure time, no manual
// input required. (A per-minute wait-time meter belongs on a live, in-progress
// ride, not a pre-ride estimate — dropped after user testing found it confusing.)
export function estimateFairFare(distanceKm: number, departureTime?: Date): number {
  const subtotal = BASE_FARE + distanceKm * RATE_PER_KM;
  const multiplier = departureTime && isRushHour(departureTime) ? RUSH_HOUR_MULTIPLIER : 1;
  return Math.round(subtotal * multiplier);
}

// How far along a road route (list of [lat, lng]) a point is, and how far off it,
// both in km. Flat-plane projection — accurate to well under 1% across a city.
// Mirrors projectOntoPolyline in server/src/lib/routing.ts.
export function projectOntoRoute(point: { lat: number; lng: number }, line: [number, number][]): { alongKm: number; offsetKm: number } {
  if (line.length < 2) return { alongKm: 0, offsetKm: Infinity };
  const mLat = 111.32;
  const mLng = 111.32 * Math.cos((line[0][0] * Math.PI) / 180);
  const toXY = (lat: number, lng: number) => ({ x: (lng - line[0][1]) * mLng, y: (lat - line[0][0]) * mLat });
  const P = toXY(point.lat, point.lng);
  let best = { alongKm: 0, offsetKm: Infinity };
  let walked = 0;
  for (let i = 0; i < line.length - 1; i++) {
    const A = toXY(line[i][0], line[i][1]);
    const B = toXY(line[i + 1][0], line[i + 1][1]);
    const dx = B.x - A.x;
    const dy = B.y - A.y;
    const len = Math.hypot(dx, dy);
    const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((P.x - A.x) * dx + (P.y - A.y) * dy) / (len * len)));
    const off = Math.hypot(P.x - (A.x + t * dx), P.y - (A.y + t * dy));
    if (off < best.offsetKm) best = { alongKm: walked + t * len, offsetKm: off };
    walked += len;
  }
  return best;
}
