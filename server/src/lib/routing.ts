import { haversineKm, type LatLng } from "./geo.js";

// Road routing via OSRM's public server (OpenStreetMap data, no API key). It's a
// fair-use demo server, so every call has a short timeout and a straight-line
// fallback — the journey screen degrades to the old straight-line preview rather
// than failing outright when it's slow or down.
const OSRM_BASE = process.env.OSRM_BASE_URL || "https://router.project-osrm.org";
const ROUTE_TIMEOUT_MS = 8000;
// Enough to follow every bend at street zoom without shipping thousands of points.
const MAX_ROUTE_POINTS = 400;

export interface RouteStep {
  // Road name as OSM has it — in Dhaka usually Bengali script, sometimes empty.
  name: string;
  distanceM: number;
  location: LatLng;
}

export interface RoadRoute {
  // [lat, lng] pairs — the order Leaflet wants.
  coordinates: [number, number][];
  distanceM: number;
  // Free-flow driving time. Dhaka traffic is applied separately (see trafficFactor).
  durationS: number;
  steps: RouteStep[];
  source: "osrm" | "straight-line";
}

function straightLine(origin: LatLng, destination: LatLng): RoadRoute {
  const km = haversineKm(origin.lat, origin.lng, destination.lat, destination.lng);
  // Roads are rarely straight — 1.3x is the usual detour factor for city grids.
  const distanceM = km * 1000 * 1.3;
  return {
    coordinates: [
      [origin.lat, origin.lng],
      [destination.lat, destination.lng],
    ],
    distanceM,
    durationS: (distanceM / 1000 / 25) * 3600, // ~25 km/h free-flow city average
    steps: [],
    source: "straight-line",
  };
}

function downsample<T>(points: T[], max: number): T[] {
  if (points.length <= max) return points;
  const step = (points.length - 1) / (max - 1);
  const out: T[] = [];
  for (let i = 0; i < max; i++) out.push(points[Math.round(i * step)]);
  return out;
}

export async function fetchRoadRoute(origin: LatLng, destination: LatLng): Promise<RoadRoute> {
  const url =
    `${OSRM_BASE}/route/v1/driving/${origin.lng},${origin.lat};${destination.lng},${destination.lat}` +
    `?overview=full&geometries=geojson&steps=true`;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), ROUTE_TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: controller.signal, headers: { "User-Agent": "RideMate/1.0 (university carpool app)" } });
    if (!res.ok) throw new Error(`OSRM ${res.status}`);
    const data = (await res.json()) as {
      code: string;
      routes?: {
        distance: number;
        duration: number;
        geometry: { coordinates: [number, number][] };
        legs: { steps: { name: string; distance: number; maneuver: { location: [number, number] } }[] }[];
      }[];
    };
    const route = data.code === "Ok" ? data.routes?.[0] : undefined;
    if (!route || route.geometry.coordinates.length < 2) throw new Error(`OSRM returned ${data.code}`);
    return {
      coordinates: downsample(route.geometry.coordinates.map(([lng, lat]) => [lat, lng] as [number, number]), MAX_ROUTE_POINTS),
      distanceM: route.distance,
      durationS: route.duration,
      steps: route.legs.flatMap((leg) =>
        leg.steps.map((s) => ({
          name: s.name?.trim() ?? "",
          distanceM: s.distance,
          location: { lat: s.maneuver.location[1], lng: s.maneuver.location[0] },
        })),
      ),
      source: "osrm",
    };
  } catch (err) {
    console.warn("[routing] falling back to a straight line:", err instanceof Error ? err.message : err);
    return straightLine(origin, destination);
  } finally {
    clearTimeout(timeoutId);
  }
}

// ---- polyline geometry ---------------------------------------------------------

export interface PolylineProjection {
  // How far the point sits from the route, in metres.
  offsetM: number;
  // How far along the route (from its start) the closest point is, in metres.
  alongM: number;
}

// Flat-plane projection around the route's first point — accurate to well under
// 1% across a city, and much cheaper than spherical segment maths.
export function projectOntoPolyline(point: LatLng, line: [number, number][]): PolylineProjection {
  const refLat = line[0][0];
  const mLat = 111_320;
  const mLng = 111_320 * Math.cos((refLat * Math.PI) / 180);
  const toXY = (lat: number, lng: number) => ({ x: (lng - line[0][1]) * mLng, y: (lat - line[0][0]) * mLat });
  const P = toXY(point.lat, point.lng);

  let best = { offsetM: Infinity, alongM: 0 };
  let walked = 0;
  for (let i = 0; i < line.length - 1; i++) {
    const A = toXY(line[i][0], line[i][1]);
    const B = toXY(line[i + 1][0], line[i + 1][1]);
    const dx = B.x - A.x;
    const dy = B.y - A.y;
    const segLen = Math.hypot(dx, dy);
    const t = segLen === 0 ? 0 : Math.max(0, Math.min(1, ((P.x - A.x) * dx + (P.y - A.y) * dy) / (segLen * segLen)));
    const offset = Math.hypot(P.x - (A.x + t * dx), P.y - (A.y + t * dy));
    if (offset < best.offsetM) best = { offsetM: offset, alongM: walked + t * segLen };
    walked += segLen;
  }
  return best;
}

export function polylineLengthM(line: [number, number][]): number {
  let total = 0;
  for (let i = 0; i < line.length - 1; i++) total += haversineKm(line[i][0], line[i][1], line[i + 1][0], line[i + 1][1]) * 1000;
  return total;
}

export function boundingBox(line: [number, number][], padDeg = 0): { south: number; west: number; north: number; east: number } {
  const lats = line.map((p) => p[0]);
  const lngs = line.map((p) => p[1]);
  return {
    south: Math.min(...lats) - padDeg,
    north: Math.max(...lats) + padDeg,
    west: Math.min(...lngs) - padDeg,
    east: Math.max(...lngs) + padDeg,
  };
}

// ---- Dhaka traffic -------------------------------------------------------------

// Hour of day in Dhaka, whatever timezone the server itself runs in (Render is UTC).
export function dhakaHour(date: Date): number {
  return Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hourCycle: "h23", timeZone: "Asia/Dhaka" }).format(date));
}

// OSRM's durations assume empty roads. These multipliers are rough Dhaka norms —
// a heuristic, labelled as an estimate in the UI, not a live traffic feed.
export function trafficFactor(departure: Date): { factor: number; level: "light" | "moderate" | "heavy" } {
  const h = dhakaHour(departure);
  if ((h >= 8 && h < 10) || (h >= 17 && h < 20)) return { factor: 1.9, level: "heavy" };
  if (h >= 10 && h < 17) return { factor: 1.5, level: "moderate" };
  if (h >= 22 || h < 6) return { factor: 1.1, level: "light" };
  return { factor: 1.3, level: "moderate" };
}
