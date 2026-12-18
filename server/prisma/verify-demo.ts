// Checks that the demo data from seed-demo.ts makes every demo feature show up,
// by calling the real API as the demo users.   npx tsx prisma/verify-demo.ts
import request from "supertest";
import app from "../src/app.js";
import { prisma } from "../src/prisma.js";

const NSU = { lat: 23.8151, lng: 90.4255 };
const DHANMONDI = { lat: 23.755, lng: 90.374 };

async function login(email: string) {
  const res = await request(app).post("/api/auth/login").send({ email, password: "demo1234" });
  if (res.status !== 200) throw new Error(`login ${email}: ${res.status} ${JSON.stringify(res.body)}`);
  return { Authorization: `Bearer ${res.body.token}` };
}

async function main() {
  const ayesha = await login("passenger@ridemate.example");
  const rahim = await login("driver@ridemate.example");

  const next = await request(app).get("/api/ai/next-trip").set(ayesha);
  console.log("Usual trip:", next.body.prediction ? `${next.body.prediction.destination} (${Math.round(next.body.prediction.confidence * 100)}%)` : "none");

  const places = await request(app).get("/api/rides/frequent-places").set(ayesha);
  console.log("Frequent places:", JSON.stringify(places.body).slice(0, 160));

  const q = `originLat=${DHANMONDI.lat}&originLng=${DHANMONDI.lng}&destLat=${NSU.lat}&destLng=${NSU.lng}&university=${encodeURIComponent("North South University")}&desiredTime=${new Date(Date.now() + 3600_000).toISOString()}`;
  const near = await request(app).get(`/api/rides/nearby?${q}`).set(ayesha);
  const rides = near.body.rides as { id: string; driverName: string; departureTime: string; driverRating?: { trust?: { level: string } } }[];
  console.log(`Search Dhanmondi 27 -> NSU: ${rides.length} rides`);
  for (const r of rides.slice(0, 6)) console.log(`  ${new Date(r.departureTime).toLocaleString("en-GB", { timeZone: "Asia/Dhaka" })}  ${r.driverName}  trust=${r.driverRating?.trust?.level ?? "-"}`);

  const back = `originLat=${NSU.lat}&originLng=${NSU.lng}&destLat=${DHANMONDI.lat}&destLng=${DHANMONDI.lng}&university=${encodeURIComponent("North South University")}`;
  console.log(`Search NSU -> Dhanmondi 27: ${(await request(app).get(`/api/rides/nearby?${back}`).set(ayesha)).body.rides.length} rides`);

  const ins = await request(app).post("/api/ai/ride-insights").set(ayesha)
    .send({ origin: DHANMONDI, destination: NSU, rideIds: rides.slice(0, 5).map((r) => r.id) });
  for (const i of ins.body.insights ?? []) console.log(`  match ${i.matchScore ?? i.score}%`);

  const mine = await request(app).get("/api/rides/mine").set(rahim);
  const demo = (mine.body.rides as { id: string; status: string; departureTime: string; bookings?: unknown[] }[])
    .filter((r) => r.status === "scheduled").sort((a, b) => +new Date(a.departureTime) - +new Date(b.departureTime))[0];
  const plan = await request(app).get(`/api/ai/stop-plan/${demo.id}`).set(rahim);
  console.log(`Stop plan: ${plan.body.plan?.stops.map((s: { kind: string; label: string }) => `${s.kind}:${s.label}`).join(" > ")}`);
  console.log(`  ${plan.body.plan?.totalKm} km, saves ${plan.body.plan?.savedKm} km; ${plan.body.plan?.comparison.map((c: { algorithm: string; km: number }) => `${c.algorithm}=${c.km}`).join(", ")}`);

  const offers = await request(app).get("/api/offers/incoming").set(rahim);
  console.log("Incoming offers for Rahim:", (offers.body.offers ?? []).length);
  const conv = await request(app).get("/api/messages/conversations").set(rahim);
  console.log("Rahim conversations:", (conv.body.conversations ?? []).length);
  const pools = await request(app).get(`/api/ride-requests/nearby?originLat=${DHANMONDI.lat}&originLng=${DHANMONDI.lng}&destLat=${NSU.lat}&destLng=${NSU.lng}&university=${encodeURIComponent("North South University")}`).set(rahim);
  console.log("Pools near Rahim's route:", (pools.body.requests ?? []).length, pools.status);
  const hist = await request(app).get("/api/rides/history").set(ayesha);
  console.log("Ayesha history status:", hist.status, "items:", (hist.body.history ?? hist.body.rides ?? []).length);
}

main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
