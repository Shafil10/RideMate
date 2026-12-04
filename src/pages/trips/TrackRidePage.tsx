import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, MessageCircle, Phone, Sparkles } from "lucide-react";
import { fetchTrip, type TripTrack } from "../../lib/api";
import { useAuth } from "../../context/AuthContext";
import { useCall } from "../../context/CallContext";
import { haversineKm, projectOntoRoute } from "../../lib/geo";
import { useJourney } from "../../lib/useJourney";
import { STALE_LOCATION_MS, etaMinutes, formatDistance } from "../../lib/trips";
import { Avatar, Button } from "../../components/ui";
import TripMap from "../../components/trips/TripMap";
import { hapticTap } from "../../lib/haptics";

const POLL_MS = 4000;
const ARRIVED_KM = 0.12;

// The rider's live view of their driver: a map with the car moving on it, an ETA to
// the pickup point, and one-tap message/call.
export default function TrackRidePage() {
  const { rideId = "" } = useParams();
  const navigate = useNavigate();
  const { token } = useAuth();
  const { openCallOptions } = useCall();

  const [trip, setTrip] = useState<TripTrack | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Re-render periodically so "location is stale" flips on even if no new data arrives.
  const [now, setNow] = useState(() => Date.now());

  const loadedRef = useRef(false);

  const load = useCallback(() => {
    if (!token || document.hidden) return;
    fetchTrip(rideId, token)
      .then((data) => {
        loadedRef.current = true;
        setTrip(data);
        setError(null);
      })
      .catch((err) => {
        // A blip while the map is already up shouldn't replace it with an error page.
        if (!loadedRef.current) setError(err instanceof Error ? err.message : "Couldn't load this trip.");
      });
  }, [token, rideId]);

  useEffect(() => {
    load();
    const poll = setInterval(load, POLL_MS);
    const tick = setInterval(() => setNow(Date.now()), 5000);
    document.addEventListener("visibilitychange", load);
    return () => {
      clearInterval(poll);
      clearInterval(tick);
      document.removeEventListener("visibilitychange", load);
    };
  }, [load]);

  function goBack() {
    if (window.history.state?.idx > 0) navigate(-1);
    else navigate("/passenger", { replace: true });
  }

  const myStop = trip?.stops[0] ?? null;
  const pickupLat = myStop?.pickupLat ?? null;
  const pickupLng = myStop?.pickupLng ?? null;
  const pickup = useMemo(
    () => (pickupLat !== null && pickupLng !== null ? { lat: pickupLat, lng: pickupLng } : null),
    [pickupLat, pickupLng],
  );

  const view = useMemo(() => {
    if (!trip) return null;
    const { ride, location } = trip;
    if (ride.status === "completed") return { headline: "Trip completed", detail: `You've reached ${ride.destination}.`, live: false };
    if (ride.status === "cancelled") return { headline: "This ride was cancelled", detail: "You haven't been charged.", live: false };
    if (ride.status === "scheduled") {
      return {
        headline: "Waiting for the driver to start",
        detail: `Scheduled for ${new Date(ride.departureTime).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" })}. We'll notify you when they set off.`,
        live: false,
      };
    }
    if (!location) return { headline: "Driver is getting going", detail: "Waiting for their first location update…", live: true };

    const stale = now - new Date(location.updatedAt).getTime() > STALE_LOCATION_MS;
    if (stale) return { headline: "Lost sight of the driver", detail: "Waiting for a fresh location…", live: true };
    if (!pickup) return { headline: "Driver is on the way", detail: `Heading to ${ride.destination}.`, live: true };

    const km = haversineKm(location.lat, location.lng, pickup.lat, pickup.lng);
    if (km <= ARRIVED_KM) return { headline: "Your driver has arrived", detail: `Meet them at ${myStop!.pickupPoint}.`, live: true };
    return {
      headline: `Arriving in about ${etaMinutes(km, location.speedKmh)} min`,
      detail: `${formatDistance(km)} from ${myStop!.pickupPoint}`,
      live: true,
    };
  }, [trip, pickup, myStop, now]);

  const driver = trip?.location ? { lat: trip.location.lat, lng: trip.location.lng, heading: trip.location.heading } : null;
  const origin = trip && trip.ride.originLat !== null && trip.ride.originLng !== null ? { lat: trip.ride.originLat, lng: trip.ride.originLng } : null;
  const destination = trip && trip.ride.destLat !== null && trip.ride.destLng !== null ? { lat: trip.ride.destLat, lng: trip.ride.destLng } : null;
  // AI journey for the ride's whole route: real roads + landmarks on the map, and a
  // live "next landmark" line so the rider can follow where the car is.
  const journey = useJourney(
    origin ? { ...origin, label: trip?.ride.origin } : null,
    destination ? { ...destination, label: trip?.ride.destination } : null,
    trip?.ride.departureTime,
    token,
    !!trip && trip.ride.status !== "cancelled",
  );
  const nextLandmark = useMemo(() => {
    const route = journey.guide?.route.coordinates;
    const landmarks = journey.guide?.landmarks ?? [];
    if (!driver || !route || route.length < 3 || landmarks.length === 0 || trip?.ride.status !== "in-progress") return null;
    const pos = projectOntoRoute(driver, route);
    if (pos.offsetKm > 0.5) return null; // off the planned route — don't guess
    const next = landmarks.find((l) => l.kmFromStart > pos.alongKm + 0.05);
    if (!next) return null;
    const kmAway = next.kmFromStart - pos.alongKm;
    // kmAway is already road distance; etaMinutes expects straight-line km.
    return { name: next.name, minutes: etaMinutes(kmAway / 1.3, trip?.location?.speedKmh ?? null), km: kmAway };
  }, [journey.guide, driver?.lat, driver?.lng, trip?.ride.status, trip?.location?.speedKmh]); // eslint-disable-line react-hooks/exhaustive-deps

  const vehicle = trip?.driver.vehicle;
  const vehicleText = vehicle ? [vehicle.color, vehicle.make, vehicle.model].filter(Boolean).join(" ") : "";

  return (
    <div className="fixed inset-0 z-20 bg-slate-200">
      {trip && (
        <div className="absolute inset-0">
          <TripMap
            driver={driver}
            stops={pickup ? [{ lat: pickup.lat, lng: pickup.lng, label: "You" }] : []}
            origin={origin}
            destination={destination}
            driverLabel={trip.driver.name}
            routeLine={journey.guide?.route.coordinates ?? journey.route?.coordinates}
            landmarks={journey.guide?.landmarks}
          />
        </div>
      )}

      <button
        type="button"
        onClick={goBack}
        aria-label="Back"
        className="absolute left-4 top-[max(env(safe-area-inset-top),16px)] z-[1000] h-11 w-11 rounded-full bg-white shadow-lg flex items-center justify-center text-text"
      >
        <ArrowLeft size={22} />
      </button>

      {error && !trip && (
        <div className="absolute inset-0 z-[1000] flex flex-col items-center justify-center gap-4 bg-background px-8 text-center">
          <p className="text-sm text-text-muted max-w-xs">{error}</p>
          <Button variant="outline" onClick={goBack}>
            Go back
          </Button>
        </div>
      )}

      <div className="absolute bottom-0 left-0 right-0 z-[1000] rounded-t-[28px] bg-card px-5 pt-5 pb-[max(env(safe-area-inset-bottom),20px)] shadow-[0_-8px_30px_rgba(15,23,42,0.18)]">
        {trip && view ? (
          <div className="mx-auto max-w-lg flex flex-col gap-4">
            <div>
              <div className="flex items-center gap-2">
                {view.live && <span className="h-2.5 w-2.5 rounded-full bg-primary animate-pulse" aria-hidden />}
                <h1 className="font-display text-xl font-extrabold text-text" aria-live="polite">
                  {view.headline}
                </h1>
              </div>
              <p className="text-sm text-text-muted mt-0.5">{view.detail}</p>
              {nextLandmark && (
                <p className="mt-2 flex items-center gap-1.5 rounded-xl bg-violet-50 px-3 py-2 text-xs text-violet-950">
                  <Sparkles size={13} className="shrink-0 text-violet-600" aria-label="AI" />
                  <span>
                    Next landmark: <strong>{nextLandmark.name}</strong> · {formatDistance(nextLandmark.km)}, ~{nextLandmark.minutes} min
                  </span>
                </p>
              )}
            </div>

            <div className="flex items-center gap-3 border-t border-border/60 pt-4">
              <Avatar name={trip.driver.name} size="md" />
              <div className="min-w-0 flex-1">
                <div className="font-bold text-[15px] text-text truncate">{trip.driver.name}</div>
                <div className="flex items-center gap-1.5 flex-wrap text-xs text-text-muted mt-0.5">
                  {vehicleText && <span>{vehicleText}</span>}
                  {vehicle?.plate && (
                    <span className="rounded-md border border-border bg-slate-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-text">
                      {vehicle.plate}
                    </span>
                  )}
                </div>
              </div>
              <button
                type="button"
                aria-label={`Message ${trip.driver.name}`}
                onClick={() => {
                  hapticTap();
                  navigate(`/messages/${rideId}/${trip.driver.id}`);
                }}
                className="h-11 w-11 shrink-0 rounded-full bg-primary-light text-primary-dark flex items-center justify-center"
              >
                <MessageCircle size={20} />
              </button>
              <button
                type="button"
                aria-label={`Call ${trip.driver.name}`}
                onClick={() => {
                  hapticTap();
                  openCallOptions({ rideId, userId: trip.driver.id, name: trip.driver.name, phone: trip.driver.phoneNumber });
                }}
                className="h-11 w-11 shrink-0 rounded-full bg-primary-dark text-white flex items-center justify-center"
              >
                <Phone size={19} />
              </button>
            </div>

            {trip.ride.status === "completed" && (
              <Button fullWidth onClick={() => navigate("/activity")}>
                Rate your driver
              </Button>
            )}
          </div>
        ) : (
          !error && (
            <div className="mx-auto max-w-lg flex flex-col gap-3 animate-pulse">
              <div className="h-6 w-2/3 rounded bg-slate-200" />
              <div className="h-4 w-1/2 rounded bg-slate-200" />
              <div className="h-12 w-full rounded-2xl bg-slate-200 mt-2" />
            </div>
          )
        )}
      </div>
    </div>
  );
}
