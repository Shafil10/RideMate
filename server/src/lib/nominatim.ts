// Nominatim (OpenStreetMap's geocoder) allows at most 1 request per second per
// app. Landmark verification fires several lookups back to back, so they go
// through this queue, spaced out, instead of straight at the API.
const NOMINATIM_BASE = "https://nominatim.openstreetmap.org";
const USER_AGENT = "RideMate/1.0 (university carpool app; contact: demo@ridemate.app)";
const MIN_GAP_MS = 1100;
const TIMEOUT_MS = 5000;

let nextSlot = 0;

async function waitForSlot() {
  const now = Date.now();
  const slot = Math.max(now, nextSlot);
  nextSlot = slot + MIN_GAP_MS;
  if (slot > now) await new Promise((r) => setTimeout(r, slot - now));
}

export interface PlaceHit {
  name: string;
  lat: number;
  lng: number;
  category: string;
}

export async function searchPlaceInBox(
  query: string,
  box: { south: number; west: number; north: number; east: number },
  limit = 3,
): Promise<PlaceHit[]> {
  await waitForSlot();
  const url = new URL(`${NOMINATIM_BASE}/search`);
  url.searchParams.set("format", "json");
  url.searchParams.set("q", query);
  url.searchParams.set("countrycodes", "bd");
  url.searchParams.set("viewbox", `${box.west},${box.north},${box.east},${box.south}`);
  url.searchParams.set("bounded", "1");
  url.searchParams.set("limit", String(limit));
  url.searchParams.set("accept-language", "en");

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { headers: { "User-Agent": USER_AGENT }, signal: controller.signal });
    if (!res.ok) return [];
    const data = (await res.json()) as { name?: string; display_name: string; lat: string; lon: string; type?: string; class?: string }[];
    return data.map((d) => ({
      name: d.name || d.display_name.split(",")[0],
      lat: Number(d.lat),
      lng: Number(d.lon),
      category: d.type || d.class || "place",
    }));
  } catch {
    return [];
  } finally {
    clearTimeout(timeoutId);
  }
}
