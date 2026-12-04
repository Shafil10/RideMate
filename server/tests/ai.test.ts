import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import request from "supertest";
import app from "../src/app.js";
import { signToken } from "../src/middleware/auth.js";
import { buildJourneyGuide, clearJourneyCache } from "../src/ai/journey.js";
import { buildRideInsights, rideFacts, scoreRide, templateReason, type InsightRide } from "../src/ai/rideInsights.js";
import { projectOntoPolyline } from "../src/lib/routing.js";

// No network in these tests: OSRM, Nominatim and Groq are all stubbed by URL.
const realFetch = globalThis.fetch;

const BANANI = { lat: 23.7937, lng: 90.4066, label: "Banani" };
const DHANMONDI = { lat: 23.7465, lng: 90.3742, label: "Dhanmondi" };

// A simple two-leg route: Banani south-west to a corner, then on to Dhanmondi.
const CORNER: [number, number] = [23.77, 90.4];
const osrmResponse = {
  code: "Ok",
  routes: [
    {
      distance: 9000,
      duration: 660,
      geometry: { coordinates: [[BANANI.lng, BANANI.lat], [CORNER[1], CORNER[0]], [DHANMONDI.lng, DHANMONDI.lat]] },
      legs: [
        {
          steps: [
            { name: "মহাখালী ফ্লাইওভার", distance: 3000, maneuver: { location: [BANANI.lng, BANANI.lat] } },
            { name: "পান্থপথ", distance: 6000, maneuver: { location: [CORNER[1], CORNER[0]] } },
            { name: "", distance: 0, maneuver: { location: [DHANMONDI.lng, DHANMONDI.lat] } },
          ],
        },
      ],
    },
  ],
};

const groqGuide = {
  roadNames: { "মহাখালী ফ্লাইওভার": "Mohakhali Flyover", "পান্থপথ": "Panthapath" },
  landmarks: [
    { id: "p1", name: "Corner Hospital", hint: "You're halfway." },
    { id: "p99", name: "Invented Place", hint: "An id we never offered — must be ignored." },
  ],
  extraLandmarks: [{ name: "Faraway Mall", query: "Faraway Mall, Dhaka", hint: "Should be dropped — not on the route." }],
  summary: "Over the flyover and along Panthapath.",
  departureTip: "Leave early.",
  meetingPointTip: "Meet at the gate.",
  safetyTip: "Check the plate.",
};

function stubFetch(opts: { osrm?: "ok" | "fail"; groq?: object | "fail" } = {}) {
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (input: string | URL) => {
    const url = String(input);
    calls.push(url);
    if (url.includes("router.project-osrm.org")) {
      if (opts.osrm === "fail") return new Response("down", { status: 503 });
      return Response.json(osrmResponse);
    }
    if (url.includes("api.groq.com")) {
      if (!opts.groq || opts.groq === "fail") return new Response("nope", { status: 500 });
      return Response.json({ choices: [{ message: { content: JSON.stringify(opts.groq) } }] });
    }
    if (url.includes("nominatim.openstreetmap.org")) {
      const q = new URL(url).searchParams.get("q") ?? "";
      // Category search: one hospital ~30 m off the route corner, one ~3 km away.
      if (q === "hospital") {
        return Response.json([
          { name: "Corner Hospital", display_name: "Corner Hospital, Dhaka", lat: "23.7703", lon: "90.4001", type: "hospital" },
          { name: "Distant Hospital", display_name: "Distant Hospital, Dhaka", lat: "23.7900", lon: "90.3700", type: "hospital" },
        ]);
      }
      if (q.startsWith("Faraway Mall")) return Response.json([{ name: "Faraway Mall", display_name: "Faraway Mall", lat: "23.7900", lon: "90.3700", type: "mall" }]);
      return Response.json([]);
    }
    return realFetch(input);
  });
  return calls;
}

beforeEach(() => {
  clearJourneyCache();
  process.env.GROQ_API_KEY = "test-key";
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("projectOntoPolyline", () => {
  it("measures offset from the route and distance along it", () => {
    const line: [number, number][] = [[23.7, 90.4], [23.8, 90.4]];
    const p = projectOntoPolyline({ lat: 23.75, lng: 90.401 }, line);
    expect(p.offsetM).toBeGreaterThan(80);
    expect(p.offsetM).toBeLessThan(120);
    expect(p.alongM).toBeGreaterThan(5400);
    expect(p.alongM).toBeLessThan(5700);
  });
});

describe("AI journey guide", () => {
  it("keeps only real places beside the route, picked by id, with English road names", async () => {
    stubFetch({ groq: groqGuide });
    const guide = await buildJourneyGuide(BANANI, DHANMONDI, new Date("2026-12-04T08:30:00+06:00"));

    expect(guide.aiPowered).toBe(true);
    expect(guide.route.source).toBe("osrm");
    expect(guide.route.traffic).toBe("heavy");
    expect(guide.route.durationMin).toBeGreaterThan(guide.route.freeFlowMin);
    expect(guide.roads.map((r) => r.name)).toEqual(["Mohakhali Flyover", "Panthapath"]);
    expect(guide.landmarks.map((l) => l.name)).toEqual(["Corner Hospital"]);
    expect(guide.landmarks[0].lat).toBeCloseTo(23.7703, 4); // coordinates come from OSM, not the model
    expect(guide.landmarks[0].minutesFromStart).toBeGreaterThan(0);
    expect(guide.summary).toBe("Over the flyover and along Panthapath.");
    expect(guide.tips.safety).toBe("Check the plate.");
  });

  it("picks landmarks automatically when the AI is down but routing works", async () => {
    stubFetch({ groq: "fail" });
    const guide = await buildJourneyGuide(BANANI, DHANMONDI, new Date("2026-12-04T14:00:00+06:00"));
    expect(guide.aiPowered).toBe(false);
    expect(guide.landmarks.map((l) => l.name)).toEqual(["Corner Hospital"]);
    expect(guide.landmarks[0].hint).toMatch(/^Hospital on your route/);
    expect(guide.roads.map((r) => r.name)).toEqual(["মহাখালী ফ্লাইওভার", "পান্থপথ"]); // untranslated without AI
  });

  it("still returns a usable guide when routing and AI are both down", async () => {
    stubFetch({ osrm: "fail", groq: "fail" });
    const guide = await buildJourneyGuide(BANANI, DHANMONDI, new Date("2026-12-04T23:00:00+06:00"));

    expect(guide.aiPowered).toBe(false);
    expect(guide.route.source).toBe("straight-line");
    expect(guide.route.coordinates).toHaveLength(2);
    expect(guide.route.traffic).toBe("light");
    expect(guide.landmarks).toEqual([]);
    expect(guide.summary).toMatch(/Banani to Dhanmondi/);
    expect(guide.tips.safety.length).toBeGreaterThan(0);
  });

  it("caches a guide so the same trip doesn't hit the AI twice", async () => {
    const calls = stubFetch({ groq: groqGuide });
    const when = new Date("2026-12-04T14:00:00+06:00");
    await buildJourneyGuide(BANANI, DHANMONDI, when);
    const groqCalls = calls.filter((u) => u.includes("groq")).length;
    await buildJourneyGuide(BANANI, DHANMONDI, when);
    expect(calls.filter((u) => u.includes("groq")).length).toBe(groqCalls);
  });
});

describe("AI ride insights", () => {
  const base: Omit<InsightRide, "id" | "originLat" | "originLng"> = {
    destLat: DHANMONDI.lat,
    destLng: DHANMONDI.lng,
    departureTime: new Date("2026-12-04T09:00:00+06:00"),
    farePerSeat: 80,
    seatsTotal: 3,
    seatsTaken: 0,
    driverName: "Rahim Uddin",
    rating: { average: 4.8, count: 6 },
  };
  const wanted = new Date("2026-12-04T09:00:00+06:00");

  it("ranks the ride passing closest to the passenger first, without needing AI", async () => {
    stubFetch({ groq: "fail" });
    const insights = await buildRideInsights(
      [
        { ...base, id: "far", originLat: 23.8, originLng: 90.42 },
        { ...base, id: "near", originLat: BANANI.lat, originLng: BANANI.lng },
      ],
      BANANI,
      DHANMONDI,
      wanted,
    );
    expect(insights.map((i) => i.rideId)).toEqual(["near", "far"]);
    expect(insights[0].tags).toContain("Doorstep pickup");
    expect(insights[0].tags).toContain("Top rated");
    expect(insights[0].reason).toMatch(/right by your start/);
  });

  it("uses the AI's wording when available but never its ordering", async () => {
    stubFetch({ groq: { reasons: { near: "Picks you up at your door, right on time.", far: "Further away." } } });
    const insights = await buildRideInsights(
      [
        { ...base, id: "far", originLat: 23.8, originLng: 90.42 },
        { ...base, id: "near", originLat: BANANI.lat, originLng: BANANI.lng },
      ],
      BANANI,
      DHANMONDI,
      wanted,
    );
    expect(insights[0].rideId).toBe("near");
    expect(insights[0].reason).toBe("Picks you up at your door, right on time.");
  });

  it("writes a factual fallback reason", () => {
    const facts = rideFacts({ ...base, id: "x", originLat: BANANI.lat, originLng: BANANI.lng, departureTime: new Date(wanted.getTime() + 20 * 60000) }, BANANI, DHANMONDI, wanted);
    expect(templateReason(facts)).toBe("Passes right by your start, leaves 20 min after your time, driver rated 4.8★.");
    expect(scoreRide(facts)).toBeGreaterThan(70);
  });
});

describe("AI routes", () => {
  const token = signToken({ sub: "test-user", name: "Test", email: "t@nsu.edu.bd", university: "NSU" });

  it("require a session", async () => {
    const res = await request(app).post("/api/ai/journey").send({ origin: BANANI, destination: DHANMONDI });
    expect(res.status).toBe(401);
  });

  it("reject missing or nonsense coordinates", async () => {
    const res = await request(app).post("/api/ai/route").set({ Authorization: `Bearer ${token}` }).send({ origin: { lat: "x" }, destination: DHANMONDI });
    expect(res.status).toBe(400);
    const far = await request(app)
      .post("/api/ai/route")
      .set({ Authorization: `Bearer ${token}` })
      .send({ origin: BANANI, destination: { lat: 22.35, lng: 91.78 } }); // Chattogram
    expect(far.status).toBe(400);
  });

  it("return the road route", async () => {
    stubFetch();
    const res = await request(app).post("/api/ai/route").set({ Authorization: `Bearer ${token}` }).send({ origin: BANANI, destination: DHANMONDI });
    expect(res.status).toBe(200);
    expect(res.body.route.coordinates).toHaveLength(3);
    expect(res.body.route.distanceKm).toBe(9);
  });

  it("return an empty insight list for no rides without touching the database", async () => {
    const res = await request(app)
      .post("/api/ai/ride-insights")
      .set({ Authorization: `Bearer ${token}` })
      .send({ origin: BANANI, destination: DHANMONDI, rideIds: [] });
    expect(res.status).toBe(200);
    expect(res.body.insights).toEqual([]);
  });
});
