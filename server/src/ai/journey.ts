import type { LatLng } from "../lib/geo.js";
import { boundingBox, dhakaHour, fetchRoadRoute, projectOntoPolyline, trafficFactor, type RoadRoute } from "../lib/routing.js";
import { searchPlaceInBox, type PlaceHit } from "../lib/nominatim.js";
import { cleanText, groqJson } from "../lib/groq.js";

// How the AI journey guide works, end to end:
//   1. OSRM gives the real road route (geometry + the named roads it uses).
//   2. OpenStreetMap is searched for real hospitals, universities, malls, parks
//      and stadiums inside the route's area; only ones right beside the road stay.
//   3. The model picks the most recognisable of those *by id* and explains each
//      one for the passenger. It can also name up to MAX_EXTRA famous structures
//      (flyovers, bridges…) that weren't in the list — each is looked up on OSM
//      and dropped unless it really sits on the route. The model never supplies
//      coordinates, so it can't put a pin somewhere that isn't there.
//   4. It also translates OSM's (mostly Bengali-script) road names and writes a
//      summary and tips.
// Without the model the guide still has the route, roads, a template summary and
// landmarks picked by category — just less friendly wording.

const NEAR_ROAD_M = 220;
// Parks and stadiums are big: their OSM point is the middle, which can sit well
// back from a road that runs right along the edge.
const NEAR_ROAD_LARGE_M = 550;
const EXTRA_MAX_OFFSET_M = 450;
const LARGE_TYPES = new Set(["park", "stadium", "garden", "water", "lake", "pitch", "golf_course"]);
const POI_CATEGORIES = ["hospital", "university", "mall", "park", "stadium"] as const;
const MAX_CANDIDATES = 40;
const MAX_LANDMARKS = 6;
const MAX_EXTRA = 3;
const MIN_ROAD_SEGMENT_M = 400;
const MAX_ROADS = 6;
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const CACHE_MAX = 200;

export interface JourneyPoint extends LatLng {
  label?: string;
}

export interface JourneyLandmark {
  id: string;
  name: string;
  hint: string;
  lat: number;
  lng: number;
  kmFromStart: number;
  minutesFromStart: number;
}

export interface JourneyRoad {
  name: string;
  kmFromStart: number;
  lengthKm: number;
  lat: number;
  lng: number;
}

export interface JourneyRoute {
  coordinates: [number, number][];
  distanceKm: number;
  // Traffic-adjusted estimate for the departure time; freeFlowMin is empty roads.
  durationMin: number;
  freeFlowMin: number;
  traffic: "light" | "moderate" | "heavy";
  source: RoadRoute["source"];
}

export interface JourneyGuide {
  route: JourneyRoute;
  roads: JourneyRoad[];
  landmarks: JourneyLandmark[];
  summary: string;
  tips: { departure: string; meetingPoint: string; safety: string };
  aiPowered: boolean;
}

interface Candidate {
  id: string;
  name: string;
  type: string;
  lat: number;
  lng: number;
  alongM: number;
}

interface AiGuide {
  summary?: unknown;
  roadNames?: Record<string, unknown>;
  landmarks?: { id?: unknown; name?: unknown; hint?: unknown }[];
  extraLandmarks?: { name?: unknown; query?: unknown; hint?: unknown }[];
  departureTip?: unknown;
  meetingPointTip?: unknown;
  safetyTip?: unknown;
}

const SYSTEM_PROMPT = `You are RideMate's journey guide — you help university students in Dhaka, Bangladesh understand a car route before and during a shared ride.
You know Dhaka's roads, neighbourhoods and landmarks well. Reply with a single JSON object only, no prose around it.`;

const TYPE_LABEL: Record<string, string> = {
  hospital: "Hospital",
  university: "University",
  college: "College",
  mall: "Shopping mall",
  park: "Park",
  stadium: "Stadium",
};

// How recognisable each kind of place tends to be from a car window — used when
// the model is unavailable and landmarks are picked automatically.
const TYPE_PRIORITY: Record<string, number> = { mall: 4, university: 3, stadium: 3, hospital: 2, park: 1 };

function round1(n: number) {
  return Math.round(n * 10) / 10;
}

function formatDhakaTime(date: Date) {
  return new Intl.DateTimeFormat("en-US", { weekday: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Dhaka" }).format(date);
}

// OSM names are sometimes "A;B" or carry a trailing description after a comma.
function tidyName(name: string) {
  return name.split(";")[0].split(",")[0].replace(/\s+/g, " ").trim();
}

// Consecutive OSRM steps on the same road collapse into one segment; only the
// named segments long enough to matter are kept as "via" roads.
function namedRoadSegments(route: RoadRoute): { name: string; lengthM: number; location: LatLng }[] {
  const segments: { name: string; lengthM: number; location: LatLng }[] = [];
  for (const step of route.steps) {
    const last = segments[segments.length - 1];
    if (last && last.name === step.name) last.lengthM += step.distanceM;
    else segments.push({ name: step.name, lengthM: step.distanceM, location: step.location });
  }
  return segments.filter((s) => s.name && s.lengthM >= MIN_ROAD_SEGMENT_M);
}

// Real places beside the road, nearest the route first, one per name.
async function harvestCandidates(route: RoadRoute): Promise<Candidate[]> {
  const box = boundingBox(route.coordinates, 0.004);
  const found = new Map<string, Candidate & { offsetM: number }>();
  for (const category of POI_CATEGORIES) {
    const hits: PlaceHit[] = await searchPlaceInBox(category, box, 40);
    for (const h of hits) {
      const name = tidyName(h.name);
      if (!name || name.length < 3 || /^\d/.test(name)) continue;
      const p = projectOntoPolyline(h, route.coordinates);
      const limit = LARGE_TYPES.has(h.category) ? NEAR_ROAD_LARGE_M : NEAR_ROAD_M;
      if (p.offsetM > limit) continue;
      const key = name.toLowerCase();
      const prev = found.get(key);
      if (!prev || p.offsetM < prev.offsetM) {
        found.set(key, { id: "", name, type: h.category, lat: h.lat, lng: h.lng, alongM: p.alongM, offsetM: p.offsetM });
      }
    }
  }
  return [...found.values()]
    .sort((a, b) => a.offsetM - b.offsetM)
    .slice(0, MAX_CANDIDATES)
    .sort((a, b) => a.alongM - b.alongM)
    .map(({ offsetM: _offset, ...c }, i) => ({ ...c, id: `p${i + 1}` }));
}

function buildPrompt(
  origin: JourneyPoint,
  destination: JourneyPoint,
  departure: Date,
  route: JourneyRoute,
  roads: { name: string; lengthM: number }[],
  candidates: Candidate[],
) {
  const roadList = roads.length
    ? roads.map((r, i) => `${i + 1}. ${r.name} (${round1(r.lengthM / 1000)} km)`).join("\n")
    : "(road names unavailable — use the start and end areas)";
  const placeList = candidates.length
    ? candidates.map((c) => `${c.id}: ${c.name} [${c.type}] at km ${round1(c.alongM / 1000)}`).join("\n")
    : "(none found)";
  return `Route for a shared car ride:
From: ${origin.label || `${origin.lat.toFixed(4)}, ${origin.lng.toFixed(4)}`}
To: ${destination.label || `${destination.lat.toFixed(4)}, ${destination.lng.toFixed(4)}`}
Departure: ${formatDhakaTime(departure)} (Dhaka time), traffic expected: ${route.traffic}
Distance ${route.distanceKm} km, about ${route.durationMin} min at that time of day.
Roads driven, in order:
${roadList}

Places from OpenStreetMap that sit right beside this route (id: name [type] at distance from start):
${placeList}

Return JSON with exactly these keys:
"roadNames": object mapping each road name above, exactly as written, to its common English name (e.g. "Kamal Ataturk Avenue", "Mohakhali Flyover"). Keep names already in English.
"landmarks": 4 to ${MAX_LANDMARKS} picks from the places list — the ones a Dhaka passenger would recognise most easily, spread out along the route. Each: {"id": the place id, "name": the short English name people actually use (e.g. "AIUB Campus 2", "Square Hospital", "Bashundhara City"), "hint": one short sentence on what it means for the trip, e.g. "Well-known hospital — you're about 5 minutes from drop-off."}. Don't mention km figures in hints (the app shows timing), and only say left/right if you are certain of the side.
"extraLandmarks": up to ${MAX_EXTRA} very famous structures that are NOT in the places list but sit directly on these roads (flyovers, bridges, famous buildings or squares). Each: {"name", "query": a specific OpenStreetMap search string like "Mohakhali Flyover, Dhaka", "hint"}. Use [] if unsure.
"summary": at most 2 sentences (under 45 words) describing the journey through the main roads and areas, in plain English.
"departureTip": one sentence on timing/traffic for this departure time.
"meetingPointTip": one sentence suggesting an easy-to-find meeting spot near the start, using a landmark if possible.
"safetyTip": one short, practical safety sentence for a shared car ride on this route (e.g. verifying the car, sharing the trip, a busy stretch to stay alert at drop-off). No generic driving advice.`;
}

function toLandmark(c: { name: string; lat: number; lng: number; alongM: number }, hint: string, totalM: number, durationMin: number): JourneyLandmark {
  return {
    id: "",
    name: c.name,
    hint,
    lat: c.lat,
    lng: c.lng,
    kmFromStart: round1(c.alongM / 1000),
    minutesFromStart: Math.round((c.alongM / Math.max(1, totalM)) * durationMin),
  };
}

function spacedOut(list: JourneyLandmark[], minGapKm: number): JourneyLandmark[] {
  const out: JourneyLandmark[] = [];
  for (const l of list) if (!out.some((o) => Math.abs(o.kmFromStart - l.kmFromStart) < minGapKm)) out.push(l);
  return out;
}

async function aiLandmarks(ai: AiGuide, candidates: Candidate[], route: RoadRoute, durationMin: number): Promise<JourneyLandmark[]> {
  const byId = new Map(candidates.map((c) => [c.id, c]));
  const picked: JourneyLandmark[] = [];
  for (const pick of ai.landmarks ?? []) {
    const c = typeof pick.id === "string" ? byId.get(pick.id) : undefined;
    if (!c) continue; // an id we never offered — ignore rather than trust
    byId.delete(c.id);
    picked.push(toLandmark({ ...c, name: cleanText(pick.name, 60) || c.name }, cleanText(pick.hint, 160), route.distanceM, durationMin));
  }

  const box = boundingBox(route.coordinates, 0.006);
  for (const extra of (ai.extraLandmarks ?? []).slice(0, MAX_EXTRA)) {
    if (picked.length >= MAX_LANDMARKS) break;
    const name = cleanText(extra.name, 60);
    if (!name) continue;
    const hits = await searchPlaceInBox(cleanText(extra.query, 120) || name, box);
    const best = hits
      .map((h) => ({ h, p: projectOntoPolyline(h, route.coordinates) }))
      .filter(({ p }) => p.offsetM <= EXTRA_MAX_OFFSET_M)
      .sort((a, b) => a.p.offsetM - b.p.offsetM)[0];
    if (!best) {
      // Logged so a thin guide can be traced to either the model or the lookup.
      console.info(`[journey] dropped extra landmark "${name}" — not found within ${EXTRA_MAX_OFFSET_M} m of the route`);
      continue;
    }
    picked.push(toLandmark({ name, lat: best.h.lat, lng: best.h.lng, alongM: best.p.alongM }, cleanText(extra.hint, 160), route.distanceM, durationMin));
  }
  return picked;
}

// No model: take the most recognisable kinds of place, at least 1 km apart.
function automaticLandmarks(candidates: Candidate[], route: RoadRoute, durationMin: number): JourneyLandmark[] {
  const ranked = [...candidates].sort((a, b) => (TYPE_PRIORITY[b.type] ?? 0) - (TYPE_PRIORITY[a.type] ?? 0));
  const chosen = spacedOut(
    ranked.map((c) => toLandmark(c, "", route.distanceM, durationMin)),
    1,
  ).slice(0, 5);
  return chosen.map((l) => {
    const type = candidates.find((c) => c.name === l.name)?.type ?? "";
    return { ...l, hint: `${TYPE_LABEL[type] ?? "Landmark"} on your route, about ${l.minutesFromStart} min in.` };
  });
}

function fallbackSummary(origin: JourneyPoint, destination: JourneyPoint, route: JourneyRoute, roads: JourneyRoad[]) {
  const via = roads.slice(0, 3).map((r) => r.name);
  const from = origin.label?.split(",")[0] || "your pickup";
  const to = destination.label?.split(",")[0] || "your destination";
  return `${route.distanceKm} km from ${from} to ${to}${via.length ? ` via ${via.join(", ")}` : ""}. Expect about ${route.durationMin} minutes at this time of day.`;
}

const cache = new Map<string, { at: number; guide: JourneyGuide }>();

function cacheKey(origin: LatLng, destination: LatLng, departure: Date) {
  const r = (n: number) => n.toFixed(4);
  return `${r(origin.lat)},${r(origin.lng)}>${r(destination.lat)},${r(destination.lng)}@${dhakaHour(departure)}`;
}

export async function buildJourneyRoute(origin: LatLng, destination: LatLng, departure: Date): Promise<{ raw: RoadRoute; route: JourneyRoute }> {
  const raw = await fetchRoadRoute(origin, destination);
  const traffic = trafficFactor(departure);
  const freeFlowMin = Math.max(1, Math.round(raw.durationS / 60));
  return {
    raw,
    route: {
      coordinates: raw.coordinates,
      distanceKm: round1(raw.distanceM / 1000),
      durationMin: Math.max(1, Math.round(freeFlowMin * traffic.factor)),
      freeFlowMin,
      traffic: traffic.level,
      source: raw.source,
    },
  };
}

export async function buildJourneyGuide(origin: JourneyPoint, destination: JourneyPoint, departure: Date): Promise<JourneyGuide> {
  const key = cacheKey(origin, destination, departure);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.guide;

  const { raw, route } = await buildJourneyRoute(origin, destination, departure);
  const segments = namedRoadSegments(raw);
  // On a straight-line fallback there's no real road to put landmarks beside.
  const candidates = raw.source === "osrm" ? await harvestCandidates(raw) : [];
  const ai = await groqJson<AiGuide>(SYSTEM_PROMPT, buildPrompt(origin, destination, departure, route, segments, candidates));

  const englishName = (name: string) => cleanText(ai?.roadNames?.[name], 60) || name;
  const roads: JourneyRoad[] = [...segments]
    .sort((a, b) => b.lengthM - a.lengthM)
    .slice(0, MAX_ROADS)
    .map((s) => ({ s, along: projectOntoPolyline(s.location, raw.coordinates).alongM }))
    .sort((a, b) => a.along - b.along)
    .map(({ s, along }) => ({
      name: englishName(s.name),
      kmFromStart: round1(along / 1000),
      lengthKm: round1(s.lengthM / 1000),
      lat: s.location.lat,
      lng: s.location.lng,
    }));

  let landmarks: JourneyLandmark[] = [];
  if (raw.source === "osrm") {
    landmarks = ai ? await aiLandmarks(ai, candidates, raw, route.durationMin) : [];
    // The model answered but picked nothing usable — still show something real.
    if (landmarks.length === 0) landmarks = automaticLandmarks(candidates, raw, route.durationMin);
  }
  landmarks = spacedOut(
    landmarks.sort((a, b) => a.kmFromStart - b.kmFromStart),
    0.15,
  )
    .slice(0, MAX_LANDMARKS)
    .map((l, i) => ({ ...l, id: `lm-${i + 1}` }));

  const guide: JourneyGuide = {
    route,
    roads,
    landmarks,
    summary: cleanText(ai?.summary, 500) || fallbackSummary(origin, destination, route, roads),
    tips: {
      departure:
        cleanText(ai?.departureTip) ||
        (route.traffic === "heavy"
          ? "This is rush hour in Dhaka — leave a little early and expect slow stretches."
          : "Traffic should be manageable at this time, but keep a few minutes of buffer."),
      meetingPoint: cleanText(ai?.meetingPointTip) || "Pick a spot on the main road where the car can stop safely.",
      safety: cleanText(ai?.safetyTip) || "Check the plate and driver's name match the app before you get in, and share your trip with a friend.",
    },
    aiPowered: !!ai,
  };

  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
  cache.set(key, { at: Date.now(), guide });
  return guide;
}

// Tests only.
export function clearJourneyCache() {
  cache.clear();
}
