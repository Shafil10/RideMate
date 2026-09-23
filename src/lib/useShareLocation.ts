import { useEffect, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { Geolocation } from "@capacitor/geolocation";
import { postDriverLocation } from "./api";

const SEND_EVERY_MS = 5000;

export interface SharedPosition {
  lat: number;
  lng: number;
  heading: number | null;
  speedKmh: number | null;
}

export type ShareStatus = "idle" | "starting" | "sharing" | "denied" | "error";

// While `active`, watches the phone's GPS and reports it to the server every few
// seconds so riders can follow the car. Reports on a fixed timer rather than on
// every GPS event, so a stationary car (no new fixes) still refreshes its
// timestamp and riders don't think the driver has vanished.
//
// Foreground only: if Android suspends the WebView with the screen off, updates
// pause until the driver comes back. Real background tracking needs a native
// foreground service, which this doesn't attempt.
export function useShareLocation(rideId: string, active: boolean, token: string | null) {
  const [status, setStatus] = useState<ShareStatus>("idle");
  const [position, setPosition] = useState<SharedPosition | null>(null);

  const latest = useRef<SharedPosition | null>(null);
  const tokenRef = useRef(token);
  tokenRef.current = token;

  useEffect(() => {
    if (!active) {
      setStatus("idle");
      return;
    }

    let cancelled = false;
    let watchId: string | null = null;
    let wakeLock: { release: () => Promise<void> } | null = null;
    setStatus("starting");

    async function begin() {
      try {
        if (Capacitor.isNativePlatform()) {
          const perm = await Geolocation.checkPermissions();
          if (perm.location !== "granted") {
            const asked = await Geolocation.requestPermissions();
            if (asked.location !== "granted") {
              if (!cancelled) setStatus("denied");
              return;
            }
          }
        }

        watchId = await Geolocation.watchPosition(
          { enableHighAccuracy: true, timeout: 20000, maximumAge: 2000 },
          (pos, err) => {
            if (cancelled) return;
            if (err || !pos) {
              const denied = (err as { code?: number | string } | undefined)?.code;
              setStatus(denied === 1 || denied === "PERMISSION_DENIED" ? "denied" : "error");
              return;
            }
            const next: SharedPosition = {
              lat: pos.coords.latitude,
              lng: pos.coords.longitude,
              heading: pos.coords.heading ?? null,
              speedKmh: pos.coords.speed != null ? pos.coords.speed * 3.6 : null,
            };
            latest.current = next;
            setPosition(next);
            setStatus("sharing");
          },
        );
        if (cancelled && watchId) Geolocation.clearWatch({ id: watchId });
      } catch {
        if (!cancelled) setStatus("error");
      }

      // Keep the screen awake while driving where the browser lets us; harmless where it doesn't.
      try {
        const nav = navigator as Navigator & { wakeLock?: { request: (t: "screen") => Promise<{ release: () => Promise<void> }> } };
        wakeLock = (await nav.wakeLock?.request("screen")) ?? null;
      } catch {
        // wake lock unsupported or refused — not essential
      }
    }
    void begin();

    const timer = setInterval(() => {
      const pos = latest.current;
      const authToken = tokenRef.current;
      if (pos && authToken) {
        postDriverLocation(rideId, pos, authToken).catch(() => {
          // a dropped request is fine — the next tick sends a fresher position
        });
      }
    }, SEND_EVERY_MS);

    return () => {
      cancelled = true;
      clearInterval(timer);
      if (watchId) Geolocation.clearWatch({ id: watchId });
      wakeLock?.release().catch(() => {});
      latest.current = null;
    };
  }, [rideId, active]);

  return { status, position };
}
