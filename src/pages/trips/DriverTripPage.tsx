import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, MessageCircle, Phone, Radio } from "lucide-react";
import { cancelRideAsDriver, endTrip, fetchStopPlan, fetchTrip, startTrip, type StopPlan, type TripTrack } from "../../lib/api";
import { useAuth } from "../../context/AuthContext";
import { useCall } from "../../context/CallContext";
import { haversineKm } from "../../lib/geo";
import { formatDistance } from "../../lib/trips";
import { useShareLocation } from "../../lib/useShareLocation";
import { BottomSheet, Button, Chip, useToast } from "../../components/ui";
import TripMap from "../../components/trips/TripMap";
import StopPlanCard from "../../components/trips/StopPlanCard";
import { hapticTap } from "../../lib/haptics";

const POLL_MS = 5000;

// The driver's trip screen: start the trip, and from then on the phone shares its
// location with the booked riders until they tap End. Also where a not-yet-started
// ride can be called off.
export default function DriverTripPage() {
  const { rideId = "" } = useParams();
  const navigate = useNavigate();
  const { token } = useAuth();
  const { openCallOptions } = useCall();
  const { showToast } = useToast();

  const [trip, setTrip] = useState<TripTrack | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<"end" | "cancel" | null>(null);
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
        if (!loadedRef.current) setError(err instanceof Error ? err.message : "Couldn't load this trip.");
      });
  }, [token, rideId]);

  useEffect(() => {
    load();
    const poll = setInterval(load, POLL_MS);
    document.addEventListener("visibilitychange", load);
    return () => {
      clearInterval(poll);
      document.removeEventListener("visibilitychange", load);
    };
  }, [load]);

  // AI stop order (TSP solved by uniform-cost search / genetic algorithm on the server).
  const [plan, setPlan] = useState<StopPlan | null>(null);
  const stopCount = trip?.stops.length ?? 0;
  useEffect(() => {
    if (!token || stopCount === 0) {
      setPlan(null);
      return;
    }
    let active = true;
    fetchStopPlan(rideId, token)
      .then(({ plan }) => active && setPlan(plan))
      .catch(() => active && setPlan(null));
    return () => {
      active = false;
    };
  }, [token, rideId, stopCount]);

  const status = trip?.ride.status;
  const live = status === "in-progress";
  const { status: shareStatus, position } = useShareLocation(rideId, live, token);

  function goBack() {
    if (window.history.state?.idx > 0) navigate(-1);
    else navigate("/driver/rides", { replace: true });
  }

  async function run(action: () => Promise<unknown>, success: string, after?: () => void) {
    setBusy(true);
    try {
      await action();
      showToast(success);
      load();
      after?.();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Something went wrong — try again.", "error");
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  }

  const carPosition = position ?? (trip?.location ? { lat: trip.location.lat, lng: trip.location.lng, heading: trip.location.heading } : null);
  const stopsWithCoords = (trip?.stops ?? []).filter((s) => s.pickupLat !== null && s.pickupLng !== null);
  const origin = trip && trip.ride.originLat !== null && trip.ride.originLng !== null ? { lat: trip.ride.originLat, lng: trip.ride.originLng } : null;
  const destination = trip && trip.ride.destLat !== null && trip.ride.destLng !== null ? { lat: trip.ride.destLat, lng: trip.ride.destLng } : null;

  return (
    <div className="fixed inset-0 z-20 flex flex-col bg-background">
      <header className="flex items-center gap-3 bg-card border-b border-border/60 px-3 pb-3 pt-[max(env(safe-area-inset-top),12px)]">
        <button type="button" onClick={goBack} aria-label="Back" className="h-10 w-10 flex items-center justify-center rounded-full text-text active:bg-slate-100">
          <ArrowLeft size={22} />
        </button>
        <div className="min-w-0 flex-1">
          <div className="font-display font-bold text-[15px] text-text truncate">
            {trip ? `${trip.ride.origin} → ${trip.ride.destination}` : "Your trip"}
          </div>
          <div className="text-xs text-text-muted">
            {trip && new Date(trip.ride.departureTime).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" })}
          </div>
        </div>
        {status === "in-progress" && <Chip tone="primary" icon={<Radio size={11} />}>Live</Chip>}
        {status === "completed" && <Chip tone="neutral">Completed</Chip>}
        {status === "cancelled" && <Chip tone="danger">Cancelled</Chip>}
      </header>

      {error && !trip ? (
        <div className="flex-1 flex flex-col items-center justify-center gap-4 px-8 text-center">
          <p className="text-sm text-text-muted max-w-xs">{error}</p>
          <Button variant="outline" onClick={goBack}>
            Go back
          </Button>
        </div>
      ) : (
        <>
          <div className="relative flex-1 min-h-[180px] bg-slate-200">
            {trip && (
              <TripMap
                driver={carPosition}
                stops={stopsWithCoords.map((s, i) => ({ lat: s.pickupLat!, lng: s.pickupLng!, label: String(i + 1) }))}
                origin={origin}
                destination={destination}
                driverLabel="You"
                framing="follow"
              />
            )}
          </div>

          <div className="max-h-[55vh] overflow-y-auto rounded-t-[28px] bg-card px-5 pt-5 pb-[max(env(safe-area-inset-bottom),20px)] shadow-[0_-8px_30px_rgba(15,23,42,0.12)]">
            {trip ? (
              <div className="mx-auto max-w-lg flex flex-col gap-4">
                {live && (
                  <div
                    role="status"
                    className={`rounded-2xl px-4 py-3 text-sm font-medium ${
                      shareStatus === "sharing"
                        ? "bg-primary-light text-primary-dark"
                        : shareStatus === "denied" || shareStatus === "error"
                          ? "bg-danger-light text-danger"
                          : "bg-slate-100 text-slate-600"
                    }`}
                  >
                    {shareStatus === "sharing" &&
                      `Sharing your live location with ${trip.stops.length} passenger${trip.stops.length === 1 ? "" : "s"}. Keep RideMate open while you drive.`}
                    {shareStatus === "starting" && "Getting your location…"}
                    {shareStatus === "denied" && "Location is turned off for RideMate, so passengers can't see you. Enable it in your phone's settings."}
                    {shareStatus === "error" && "Can't get a GPS fix right now. Make sure location is on and you have a signal."}
                    {shareStatus === "idle" && "Starting location sharing…"}
                  </div>
                )}

                <div className="flex flex-col gap-2.5">
                  <h2 className="font-display text-sm font-bold text-text">
                    {trip.stops.length === 0 ? "No passengers yet" : `Passengers (${trip.stops.length})`}
                  </h2>
                  {trip.stops.map((stop, i) => {
                    const km =
                      carPosition && stop.pickupLat !== null && stop.pickupLng !== null
                        ? haversineKm(carPosition.lat, carPosition.lng, stop.pickupLat, stop.pickupLng)
                        : null;
                    return (
                      <div key={stop.bookingId} className="flex items-center gap-3 rounded-2xl border border-border/60 p-3">
                        <span className="h-7 w-7 shrink-0 rounded-full bg-driver-dark text-white text-xs font-bold flex items-center justify-center">
                          {i + 1}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-bold text-text truncate">{stop.riderName}</div>
                          <div className="text-xs text-text-muted truncate">
                            {stop.pickupPoint}
                            {km !== null && live && <> · {formatDistance(km)} away</>}
                          </div>
                        </div>
                        <button
                          type="button"
                          aria-label={`Message ${stop.riderName}`}
                          onClick={() => {
                            hapticTap();
                            navigate(`/messages/${rideId}/${stop.riderId}`);
                          }}
                          className="h-10 w-10 shrink-0 rounded-full bg-driver-light text-driver-dark flex items-center justify-center"
                        >
                          <MessageCircle size={18} />
                        </button>
                        <button
                          type="button"
                          aria-label={`Call ${stop.riderName}`}
                          onClick={() => {
                            hapticTap();
                            openCallOptions({ rideId, userId: stop.riderId, name: stop.riderName, phone: stop.riderPhone });
                          }}
                          className="h-10 w-10 shrink-0 rounded-full bg-driver-dark text-white flex items-center justify-center"
                        >
                          <Phone size={17} />
                        </button>
                      </div>
                    );
                  })}
                </div>

                {plan && status !== "completed" && status !== "cancelled" && <StopPlanCard plan={plan} />}

                {status === "scheduled" && (
                  <div className="flex flex-col gap-2">
                    <Button
                      variant="driver"
                      size="lg"
                      fullWidth
                      loading={busy}
                      onClick={() => run(() => startTrip(rideId, token!), "Trip started — passengers can see you now.")}
                    >
                      Start trip
                    </Button>
                    <Button variant="ghost" fullWidth onClick={() => setConfirm("cancel")}>
                      <span className="text-danger">Cancel this ride</span>
                    </Button>
                  </div>
                )}
                {status === "in-progress" && (
                  <Button variant="danger" size="lg" fullWidth loading={busy} onClick={() => setConfirm("end")}>
                    End trip
                  </Button>
                )}
              </div>
            ) : (
              !error && <div className="h-32 animate-pulse rounded-2xl bg-slate-100" />
            )}
          </div>
        </>
      )}

      <BottomSheet open={confirm === "end"} onClose={() => setConfirm(null)} title="End this trip?">
        <div className="flex flex-col gap-4">
          <p className="text-sm text-text-muted">
            Passengers will be told the trip is complete and can rate you. Only end it once everyone's been dropped off.
          </p>
          <Button variant="danger" fullWidth loading={busy} onClick={() => run(() => endTrip(rideId, token!), "Trip ended. Nice driving!")}>
            End trip
          </Button>
        </div>
      </BottomSheet>

      <BottomSheet open={confirm === "cancel"} onClose={() => setConfirm(null)} title="Cancel this ride?">
        <div className="flex flex-col gap-4">
          <p className="text-sm text-text-muted">
            {trip && trip.stops.length > 0
              ? `${trip.stops.length} passenger${trip.stops.length === 1 ? " is" : "s are"} booked. They'll be notified and won't be charged.`
              : "No one has booked yet. The ride will be removed."}
          </p>
          <Button
            variant="danger"
            fullWidth
            loading={busy}
            onClick={() => run(() => cancelRideAsDriver(rideId, token!), "Ride cancelled.", () => navigate("/driver/rides", { replace: true }))}
          >
            Cancel ride
          </Button>
          <Button variant="ghost" fullWidth onClick={() => setConfirm(null)}>
            Keep ride
          </Button>
        </div>
      </BottomSheet>
    </div>
  );
}
