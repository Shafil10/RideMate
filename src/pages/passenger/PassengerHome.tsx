import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowLeft, ArrowUpDown, Car, ChevronRight, Clock, Repeat, Search, Sparkles } from "lucide-react";
import { Geolocation } from "@capacitor/geolocation";
import {
  cancelBooking,
  createOffer,
  fetchFrequentPlaces,
  fetchJoinablePoolRequests,
  fetchNearbyRides,
  fetchNextTrip,
  fetchPickupSuggestions,
  fetchRecommendedRides,
  fetchRecurringPatterns,
  fetchRideInsights,
  fetchRides,
  joinRide,
  joinRideRequest,
  reverseGeocode,
  searchPlaces,
  toggleFavorite,
  type FrequentPlace,
  type NextTripPrediction,
  type PickupSuggestion,
  type RecurringPattern,
  type RideInsight,
  type Ride,
  type RideRequest,
} from "../../lib/api";
import { useAuth } from "../../context/AuthContext";
import { Avatar, Button, BottomSheet, CardSkeleton, EmptyState, useToast } from "../../components/ui";
import RideCard from "../../components/rides/RideCard";
import RequestCard from "../../components/rides/RequestCard";
import RequestRideForm from "../../components/rides/RequestRideForm";
import AddressAutocomplete from "../../components/rides/AddressAutocomplete";
import JourneyMap from "../../components/journey/JourneyMap";
import JourneyGuidePanel from "../../components/journey/JourneyGuidePanel";
import { useJourney } from "../../lib/useJourney";
import WhenPicker from "../../components/rides/WhenPicker";
import AmountStepper from "../../components/offers/AmountStepper";
import MyOffers from "../../components/offers/MyOffers";
import PaymentSheet from "../../components/payments/PaymentSheet";
import PickupDropoffPicker, { emptyPoint, type PointValue } from "../../components/rides/PickupDropoffPicker";
import NoRidesIllustration from "../../components/illustrations/NoRidesIllustration";
import { departsIn, roundedFromNow } from "../../lib/time";
import { hapticTap } from "../../lib/haptics";
import { shortPlace } from "../../lib/places";

function formatHour(hour: number): string {
  const period = hour >= 12 ? "PM" : "AM";
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${h12} ${period}`;
}

const nextRoundedTime = () => roundedFromNow(15);

function greeting(): string {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

type Step = "search" | "results" | "pool";

export default function PassengerHome() {
  const { user, token } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();

  const [step, setStep] = useState<Step>("search");

  const [origin, setOrigin] = useState<PointValue>(emptyPoint);
  const [destination, setDestination] = useState<PointValue>(emptyPoint);
  const [desiredTime, setDesiredTime] = useState(nextRoundedTime());
  const originTouched = useRef(false);
  const [locatingOrigin, setLocatingOrigin] = useState(false);

  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<Ride[]>([]);
  const [joinablePools, setJoinablePools] = useState<RideRequest[]>([]);
  const [favoritesOnly, setFavoritesOnly] = useState(false);

  const [myUpcoming, setMyUpcoming] = useState<Ride[]>([]);
  const [recommendedRides, setRecommendedRides] = useState<Ride[]>([]);
  const [recurringPatterns, setRecurringPatterns] = useState<RecurringPattern[]>([]);
  const [pickupSuggestions, setPickupSuggestions] = useState<PickupSuggestion[]>([]);
  const [frequentPlaces, setFrequentPlaces] = useState<FrequentPlace[]>([]);
  // Decision-tree guess of where the passenger usually goes at this time of week.
  const [nextTrip, setNextTrip] = useState<NextTripPrediction | null>(null);

  const [joiningRide, setJoiningRide] = useState<Ride | null>(null);
  const [pickup, setPickup] = useState<PointValue>(emptyPoint);
  const [dropoff, setDropoff] = useState<PointValue>(emptyPoint);
  const [busyRideId, setBusyRideId] = useState<string | null>(null);
  // Fare-offer mode inside the join sheet ("Offer your own fare").
  const [offerMode, setOfferMode] = useState(false);
  const [offerAmount, setOfferAmount] = useState(0);
  const [offersVersion, setOffersVersion] = useState(0);
  // Booking to prompt for the RideMate service fee right after it's made — set from
  // whatever just got booked (a direct join, a pool join, or an accepted offer).
  const [payingBookingId, setPayingBookingId] = useState<string | null>(null);
  const [favBusyId, setFavBusyId] = useState<string | null>(null);

  const [joiningPool, setJoiningPool] = useState<RideRequest | null>(null);
  const [poolPickup, setPoolPickup] = useState<PointValue>(emptyPoint);
  const [poolDropoff, setPoolDropoff] = useState<PointValue>(emptyPoint);
  const [poolBusyId, setPoolBusyId] = useState<string | null>(null);

  // AI: per-ride "why this ride" explanations + ranking for the current results.
  const [insights, setInsights] = useState<Record<string, RideInsight>>({});
  // Landmark highlighted on the map (tapped in the guide or on the map itself).
  const [selectedLandmark, setSelectedLandmark] = useState<string | null>(null);
  const [upcomingDetail, setUpcomingDetail] = useState<Ride | null>(null);

  // Height of the home screen's bottom sheet, so the map frames the route in
  // the part of the screen that's still visible above it.
  const sheetRef = useRef<HTMLFormElement>(null);
  const [sheetHeight, setSheetHeight] = useState(0);
  useEffect(() => {
    const el = sheetRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setSheetHeight(el.offsetHeight));
    observer.observe(el);
    return () => observer.disconnect();
  }, [step]);

  function loadUpcoming() {
    if (!token) {
      setMyUpcoming([]);
      return;
    }
    fetchRides(token)
      .then((data) => setMyUpcoming(data.rides.filter((r) => r.myBooking && (r.status === "scheduled" || r.status === "in-progress"))))
      .catch(() => setMyUpcoming([]));
  }

  useEffect(() => {
    loadUpcoming();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  useEffect(() => {
    if (!token) {
      setRecommendedRides([]);
      return;
    }
    fetchRecommendedRides(token)
      .then((data) => setRecommendedRides(data.rides))
      .catch(() => setRecommendedRides([]));
  }, [token]);

  useEffect(() => {
    if (!token) {
      setRecurringPatterns([]);
      setPickupSuggestions([]);
      setFrequentPlaces([]);
      setNextTrip(null);
      return;
    }
    fetchNextTrip(token)
      .then((data) => setNextTrip(data.prediction))
      .catch(() => setNextTrip(null));
    fetchRecurringPatterns(token)
      .then((data) => setRecurringPatterns(data.patterns))
      .catch(() => setRecurringPatterns([]));
    fetchPickupSuggestions(token)
      .then((data) => setPickupSuggestions(data.suggestions))
      .catch(() => setPickupSuggestions([]));
    fetchFrequentPlaces(token)
      .then((data) => setFrequentPlaces(data.places))
      .catch(() => setFrequentPlaces([]));
  }, [token]);

  // Default the origin to the passenger's live location, like Uber/Pathao — a
  // manual pick (typing or tapping a suggestion) always wins, tracked via the
  // ref rather than state so a slow GPS/reverse-geocode response can't stomp on
  // a choice the user already made while it was in flight.
  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    setLocatingOrigin(true);
    Geolocation.getCurrentPosition({ enableHighAccuracy: true, timeout: 8000 })
      .then(async (pos) => {
        if (cancelled || originTouched.current) return;
        const { latitude: lat, longitude: lng } = pos.coords;
        let label = `Current location (${lat.toFixed(4)}, ${lng.toFixed(4)})`;
        try {
          const { label: reverseLabel } = await reverseGeocode(lat, lng);
          if (reverseLabel) label = reverseLabel;
        } catch {
          // keep the coordinate fallback label
        }
        if (!cancelled && !originTouched.current) {
          setOrigin({ label, location: { lat, lng } });
        }
      })
      .catch(() => {
        // Geolocation denied/unavailable — leave origin blank for manual entry.
      })
      .finally(() => {
        if (!cancelled) setLocatingOrigin(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  async function applyRecurringPattern(p: RecurringPattern) {
    const t = new Date();
    t.setHours(p.typicalHour, 0, 0, 0);
    if (t.getTime() < Date.now()) t.setDate(t.getDate() + 1);
    const pad = (n: number) => String(n).padStart(2, "0");
    const iso = `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}T${pad(t.getHours())}:00`;
    setDesiredTime(iso);

    // The pattern only carries text (grouped from past bookings, no stored
    // coordinates) — geocode both ends so the route can actually be searched
    // and drawn on the map, instead of just dropping unmatchable text into the fields.
    const [originGeo, destGeo] = await Promise.all([searchPlaces(p.origin), searchPlaces(p.destination)]);
    const originPoint: PointValue = originGeo.results[0]
      ? { label: originGeo.results[0].label, location: { lat: originGeo.results[0].lat, lng: originGeo.results[0].lng } }
      : { label: p.origin, location: null };
    const destPoint: PointValue = destGeo.results[0]
      ? { label: destGeo.results[0].label, location: { lat: destGeo.results[0].lat, lng: destGeo.results[0].lng } }
      : { label: p.destination, location: null };

    originTouched.current = true;
    setOrigin(originPoint);
    setDestination(destPoint);

    if (originPoint.location && destPoint.location) {
      runSearch(originPoint, destPoint, iso);
    } else {
      showToast("Couldn't automatically place that route — check the fields and search manually.", "error");
    }
  }

  async function runSearch(o: PointValue, d: PointValue, time: string) {
    if (!token || !o.location || !d.location) {
      showToast("Pick an origin and destination from the suggestions so we can match a route.", "error");
      return;
    }
    setSearching(true);
    setStep("results");
    try {
      const route = {
        originLat: o.location.lat,
        originLng: o.location.lng,
        destLat: d.location.lat,
        destLng: d.location.lng,
        university: user?.university,
      };
      const [ridesData, poolsData] = await Promise.all([
        fetchNearbyRides({ ...route, desiredTime: time ? new Date(time).toISOString() : undefined }, token),
        fetchJoinablePoolRequests(route, token),
      ]);
      setResults(ridesData.rides);
      setJoinablePools(poolsData.requests);
      setInsights({});
      if (ridesData.rides.length > 0) {
        // Not awaited: results show immediately, explanations fill in when ready.
        fetchRideInsights(
          {
            rideIds: ridesData.rides.map((r) => r.id),
            origin: { lat: o.location.lat, lng: o.location.lng, label: o.label },
            destination: { lat: d.location.lat, lng: d.location.lng, label: d.label },
            desiredTime: time ? new Date(time).toISOString() : undefined,
          },
          token,
        )
          .then(({ insights: list }) => setInsights(Object.fromEntries(list.map((i) => [i.rideId, i]))))
          .catch(() => setInsights({}));
      }
      if (ridesData.rides.length === 0 && poolsData.requests.length === 0) {
        setStep("pool");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Search failed.", "error");
      setStep("search");
    } finally {
      setSearching(false);
    }
  }

  function handleSearchSubmit(e: React.FormEvent) {
    e.preventDefault();
    runSearch(origin, destination, desiredTime);
  }

  function openJoin(ride: Ride) {
    setPickup(emptyPoint);
    setDropoff(emptyPoint);
    setOfferMode(false);
    setOfferAmount(ride.farePerSeat);
    setJoiningRide(ride);
  }

  async function handleSendOffer() {
    if (!token || !joiningRide || !pickup.label.trim()) {
      showToast("Enter a pickup point on the ride's route.", "error");
      return;
    }
    setBusyRideId(joiningRide.id);
    try {
      await createOffer(
        {
          rideId: joiningRide.id,
          amount: offerAmount,
          pickupPoint: pickup.label.trim(),
          pickupLat: pickup.location?.lat ?? null,
          pickupLng: pickup.location?.lng ?? null,
          dropoffPoint: dropoff.label.trim() || null,
          dropoffLat: dropoff.location?.lat ?? null,
          dropoffLng: dropoff.location?.lng ?? null,
        },
        token,
      );
      const driverFirstName = joiningRide.driverName.split(" ")[0];
      setJoiningRide(null);
      setOffersVersion((v) => v + 1);
      // Back to the home screen, where the offer's status is listed at the top.
      setStep("search");
      showToast(`Offer of ৳${offerAmount} sent to ${driverFirstName}. We'll notify you when they reply.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Couldn't send your offer.", "error");
    } finally {
      setBusyRideId(null);
    }
  }

  async function handleConfirmJoin() {
    if (!token || !joiningRide || !pickup.label.trim()) {
      showToast("Enter a pickup point on the ride's route.", "error");
      return;
    }
    setBusyRideId(joiningRide.id);
    try {
      const { ride: updated } = await joinRide(
        joiningRide.id,
        {
          pickupPoint: pickup.label.trim(),
          pickupLat: pickup.location?.lat ?? null,
          pickupLng: pickup.location?.lng ?? null,
          dropoffPoint: dropoff.label.trim() || null,
          dropoffLat: dropoff.location?.lat ?? null,
          dropoffLng: dropoff.location?.lng ?? null,
        },
        token,
      );
      setJoiningRide(null);
      showToast("Seat reserved. See you at the pickup point!");
      if (updated.myBooking) setPayingBookingId(updated.myBooking.id);
      runSearch(origin, destination, desiredTime);
      loadUpcoming();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to join ride.", "error");
    } finally {
      setBusyRideId(null);
    }
  }

  function openJoinPool(request: RideRequest) {
    setPoolPickup(emptyPoint);
    setPoolDropoff(emptyPoint);
    setJoiningPool(request);
  }

  async function handleConfirmJoinPool() {
    if (!token || !joiningPool || !poolPickup.label.trim() || !poolDropoff.label.trim()) {
      showToast("Enter both a pickup and drop-off point.", "error");
      return;
    }
    setPoolBusyId(joiningPool.id);
    try {
      await joinRideRequest(
        joiningPool.id,
        {
          pickupPoint: poolPickup.label.trim(),
          pickupLat: poolPickup.location?.lat ?? null,
          pickupLng: poolPickup.location?.lng ?? null,
          dropoffPoint: poolDropoff.label.trim(),
          dropoffLat: poolDropoff.location?.lat ?? null,
          dropoffLng: poolDropoff.location?.lng ?? null,
        },
        token,
      );
      setJoiningPool(null);
      showToast("You've joined the pool!");
      runSearch(origin, destination, desiredTime);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to join pool.", "error");
    } finally {
      setPoolBusyId(null);
    }
  }

  async function handleToggleFavorite(id: string) {
    if (!token) return;
    setFavBusyId(id);
    try {
      const { isFavorited } = await toggleFavorite(id, token);
      setResults((prev) => prev.map((r) => (r.id === id ? { ...r, isFavorited } : r)));
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to update favorite.", "error");
    } finally {
      setFavBusyId(null);
    }
  }

  async function handleCancelBooking(id: string) {
    if (!token) return;
    setBusyRideId(id);
    try {
      const { cancellationFee } = await cancelBooking(id, token);
      showToast(`Booking cancelled. Compensation fee: ৳${cancellationFee}.`);
      loadUpcoming();
      setResults((prev) => prev.map((r) => (r.id === id ? { ...r, myBooking: null } : r)));
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to cancel booking.", "error");
    } finally {
      setBusyRideId(null);
    }
  }

  function handleRequestCreated(_request: RideRequest) {
    showToast("Request posted — up to 3 more students can pool onto it, or a driver can pick it up.");
    setStep("search");
    setDestination(emptyPoint);
    setDesiredTime(nextRoundedTime());
  }

  const visibleResults = useMemo(
    () =>
      results
        .filter((r) => !favoritesOnly || r.isFavorited)
        // Best AI match first once insights arrive; server order until then.
        .sort((a, b) => (insights[b.id]?.score ?? -1) - (insights[a.id]?.score ?? -1)),
    [results, favoritesOnly, insights],
  );
  const bestRideId = useMemo(() => {
    const scored = visibleResults.filter((r) => insights[r.id]);
    return scored.length > 1 ? scored[0].id : null;
  }, [visibleResults, insights]);

  const journey = useJourney(
    origin.location ? { ...origin.location, label: origin.label } : null,
    destination.location ? { ...destination.location, label: destination.label } : null,
    desiredTime,
    token,
    step !== "pool",
  );

  useEffect(() => setSelectedLandmark(null), [journey.guide]);

  function swapEnds() {
    hapticTap();
    originTouched.current = true;
    setOrigin(destination);
    setDestination(origin);
  }

  const canSearch = !!origin.location && !!destination.location && !!desiredTime;
  const placeSuggestions = useMemo(
    () =>
      frequentPlaces
        .filter((p) => p.lat !== null && p.lng !== null)
        .map((p) => ({ label: p.label, lat: p.lat as number, lng: p.lng as number })),
    [frequentPlaces],
  );

  const firstName = user?.name.split(" ")[0] ?? "";
  const nextRide = myUpcoming[0] ?? null;

  const sheets = (
    <>
      <BottomSheet open={!!joiningRide} onClose={() => setJoiningRide(null)} title="Confirm your seat">
        {joiningRide && (
          <div className="flex flex-col gap-4">
            <div className="text-sm text-text-muted">
              {joiningRide.origin} → {joiningRide.destination}
            </div>
            <PickupDropoffPicker
              pickup={pickup}
              onPickupChange={setPickup}
              dropoff={dropoff}
              onDropoffChange={setDropoff}
              pickupSuggestions={pickupSuggestions}
            />
            <p className="text-xs text-text-muted">
              Adding a drop-off point lets us calculate a fair fare for just your segment of the route.
            </p>

            {offerMode ? (
              <div className="flex flex-col gap-4 rounded-2xl border border-border/70 bg-slate-50 p-4">
                <div className="text-center">
                  <div className="font-display text-sm font-bold text-text">Name your price</div>
                  <div className="text-xs text-text-muted mt-0.5">
                    {joiningRide.driverName.split(" ")[0]} can accept, decline or counter.
                  </div>
                </div>
                <AmountStepper
                  label="Your fare offer"
                  value={offerAmount}
                  onChange={setOfferAmount}
                  reference={joiningRide.farePerSeat}
                />
                <Button fullWidth onClick={handleSendOffer} loading={busyRideId === joiningRide.id}>
                  Send offer ৳{offerAmount}
                </Button>
                <button type="button" onClick={() => setOfferMode(false)} className="text-sm font-semibold text-slate-600 underline underline-offset-2">
                  Book at ৳{joiningRide.farePerSeat} instead
                </button>
              </div>
            ) : (
              <>
                <Button fullWidth onClick={handleConfirmJoin} loading={busyRideId === joiningRide.id}>
                  Confirm seat · ৳{joiningRide.farePerSeat}
                </Button>
                <button
                  type="button"
                  onClick={() => setOfferMode(true)}
                  className="text-sm font-semibold text-primary-dark underline underline-offset-2"
                >
                  Offer your own fare
                </button>
              </>
            )}
          </div>
        )}
      </BottomSheet>

      <BottomSheet open={!!joiningPool} onClose={() => setJoiningPool(null)} title="Join this pool">
        {joiningPool && (
          <div className="flex flex-col gap-4">
            <div className="text-sm text-text-muted">
              {joiningPool.origin} → {joiningPool.destination}
            </div>
            <PickupDropoffPicker
              pickup={poolPickup}
              onPickupChange={setPoolPickup}
              dropoff={poolDropoff}
              onDropoffChange={setPoolDropoff}
              pickupSuggestions={pickupSuggestions}
            />
            <Button fullWidth onClick={handleConfirmJoinPool} loading={poolBusyId === joiningPool.id}>
              Confirm
            </Button>
          </div>
        )}
      </BottomSheet>

      <BottomSheet open={!!upcomingDetail} onClose={() => setUpcomingDetail(null)} title="Your upcoming ride">
        {upcomingDetail && (
          <RideCard
            ride={myUpcoming.find((r) => r.id === upcomingDetail.id) ?? upcomingDetail}
            onCancel={() => {
              handleCancelBooking(upcomingDetail.id);
              setUpcomingDetail(null);
            }}
            busy={busyRideId === upcomingDetail.id}
          />
        )}
      </BottomSheet>

      <PaymentSheet
        open={!!payingBookingId}
        onClose={() => setPayingBookingId(null)}
        bookingId={payingBookingId}
      />
    </>
  );

  // ---- Home: full-screen map + "Where to?" bottom sheet -------------------------
  if (step === "search") {
    return (
      <div className="relative h-[100dvh] overflow-hidden bg-slate-200">
        <div className="absolute inset-0">
          <JourneyMap
            origin={origin.location}
            destination={destination.location}
            route={journey.route?.coordinates}
            landmarks={journey.guide?.landmarks}
            selectedLandmarkId={selectedLandmark}
            onSelectLandmark={setSelectedLandmark}
            padTop={64}
            padBottom={sheetHeight}
          />
        </div>

        <div
          className="pointer-events-none absolute inset-x-0 top-0 z-[5] flex items-center gap-2 px-4"
          style={{ paddingTop: "max(env(safe-area-inset-top), 14px)" }}
        >
          <button
            type="button"
            onClick={() => navigate("/profile")}
            aria-label="Your profile"
            className="pointer-events-auto rounded-full bg-white p-0.5 shadow-[0_4px_16px_rgba(15,23,42,0.18)]"
          >
            <Avatar name={user?.name ?? "?"} size="md" />
          </button>
          {user?.university && (
            <span className="pointer-events-auto max-w-[55vw] truncate rounded-full bg-white px-3.5 py-2 text-xs font-semibold text-text shadow-[0_4px_16px_rgba(15,23,42,0.18)]">
              {user.university}
            </span>
          )}
        </div>

        <form
          ref={sheetRef}
          onSubmit={handleSearchSubmit}
          className="absolute inset-x-0 z-[5]"
          style={{ bottom: "var(--tabbar-h, 64px)" }}
        >
          <div
            className="mx-auto flex max-w-lg flex-col rounded-t-[28px] bg-card shadow-[0_-10px_40px_rgba(15,23,42,0.18)]"
            style={{ maxHeight: "calc(66dvh - var(--tabbar-h, 64px))" }}
          >
            {/* Block layout, not flex: as flex items, children with overflow-hidden
                (the guide card) would shrink instead of this area scrolling. */}
            <div className="min-h-0 space-y-4 overflow-y-auto px-5 pt-2.5 pb-4">
              <div className="mx-auto h-1.5 w-10 rounded-full bg-slate-200" aria-hidden />

              <div>
                <p className="text-xs font-semibold text-text-muted">
                  {greeting()}, {firstName}
                </p>
                <h1 className="font-display text-[26px] font-extrabold leading-tight text-text">Where to?</h1>
              </div>

              {nextRide && (
                <button
                  type="button"
                  onClick={() => {
                    hapticTap();
                    setUpcomingDetail(nextRide);
                  }}
                  className="flex w-full items-center gap-3 rounded-2xl bg-text px-4 py-3 text-left text-white"
                >
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/15">
                    <Car size={20} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-bold">{departsIn(nextRide.departureTime).label}</span>
                    <span className="block truncate text-xs text-white/70">
                      {shortPlace(nextRide.origin)} → {shortPlace(nextRide.destination)} · {nextRide.driverName.split(" ")[0]}
                    </span>
                  </span>
                  <ChevronRight size={18} className="shrink-0 text-white/70" />
                </button>
              )}

              <MyOffers refreshKey={offersVersion} onBooked={loadUpcoming} />

              <div className="relative rounded-2xl bg-slate-100 p-1">
                <div className="rm-loc-row flex items-center gap-3 rounded-xl pl-3 pr-12">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center" aria-hidden>
                    <span className="h-2.5 w-2.5 rounded-full bg-text ring-[3px] ring-slate-300" />
                  </span>
                  <AddressAutocomplete
                    placeholder={locatingOrigin ? "Finding your location…" : "Pickup location"}
                    value={origin.label}
                    onChange={(text) => {
                      originTouched.current = true;
                      setOrigin((o) => ({ ...o, label: text }));
                    }}
                    onSelectLocation={(loc) => {
                      originTouched.current = true;
                      setOrigin({ label: loc.label, location: { lat: loc.lat, lng: loc.lng } });
                    }}
                    quickSuggestions={placeSuggestions}
                    style={locInputStyle}
                    required
                  />
                </div>
                <div className="ml-[42px] mr-12 h-px bg-slate-200" />
                <div className="rm-loc-row flex items-center gap-3 rounded-xl pl-3 pr-12">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center" aria-hidden>
                    <span className="h-2.5 w-2.5 rounded-[2px] bg-text ring-[3px] ring-slate-300" />
                  </span>
                  <AddressAutocomplete
                    placeholder="Where are you going?"
                    value={destination.label}
                    onChange={(text) => setDestination((d) => ({ ...d, label: text }))}
                    onSelectLocation={(loc) => setDestination({ label: loc.label, location: { lat: loc.lat, lng: loc.lng } })}
                    quickSuggestions={placeSuggestions}
                    style={locInputStyle}
                    required
                  />
                </div>
                <button
                  type="button"
                  onClick={swapEnds}
                  aria-label="Swap pickup and destination"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 flex h-9 w-9 items-center justify-center rounded-full bg-white text-text shadow-sm"
                >
                  <ArrowUpDown size={16} />
                </button>
              </div>

              <WhenPicker value={desiredTime} onChange={setDesiredTime} />

              {origin.location && destination.location ? (
                <JourneyGuidePanel
                  route={journey.route}
                  guide={journey.guide}
                  loadingGuide={journey.loadingGuide}
                  originLabel={origin.label}
                  destinationLabel={destination.label}
                  selectedLandmarkId={selectedLandmark}
                  onSelectLandmark={setSelectedLandmark}
                />
              ) : (
                <>
                  {nextTrip && !destination.location && (
                    <button
                      type="button"
                      onClick={() => {
                        hapticTap();
                        setDestination({ label: nextTrip.destination, location: { lat: nextTrip.lat, lng: nextTrip.lng } });
                      }}
                      className="flex w-full items-center gap-3 rounded-2xl bg-violet-50 px-3 py-3 text-left"
                    >
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-violet-600 text-white">
                        <Sparkles size={16} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-[11px] font-semibold uppercase tracking-wide text-violet-700">Your usual trip now</span>
                        <span className="block truncate text-sm font-bold text-text">{shortPlace(nextTrip.destination)}</span>
                        <span className="block truncate text-xs text-text-muted">
                          {Math.round(nextTrip.confidence * 100)}% of your {nextTrip.path.join(", ").replace(/dayType = |timeOfDay = /g, "") || "past"} trips
                        </span>
                      </span>
                      <ChevronRight size={18} className="shrink-0 text-violet-400" />
                    </button>
                  )}

                  {placeSuggestions.length > 0 && (
                    <div className="flex flex-col">
                      <h2 className="text-xs font-bold uppercase tracking-wide text-text-muted">Recent places</h2>
                      {placeSuggestions.slice(0, 4).map((p) => (
                        <button
                          key={`${p.lat},${p.lng}`}
                          type="button"
                          onClick={() => {
                            hapticTap();
                            setDestination({ label: p.label, location: { lat: p.lat, lng: p.lng } });
                          }}
                          className="flex items-center gap-3 border-b border-border/60 py-3 text-left last:border-b-0"
                        >
                          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-100 text-text">
                            <Clock size={16} />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-semibold text-text">{shortPlace(p.label)}</span>
                            <span className="block truncate text-xs text-text-muted">{p.label.split(",").slice(1, 3).join(",").trim()}</span>
                          </span>
                        </button>
                      ))}
                    </div>
                  )}

                  {recurringPatterns.length > 0 && (
                    <div className="flex flex-col">
                      <h2 className="text-xs font-bold uppercase tracking-wide text-text-muted">Your regular commutes</h2>
                      {recurringPatterns.map((p) => (
                        <button
                          key={`${p.origin}|${p.destination}`}
                          type="button"
                          onClick={() => {
                            hapticTap();
                            applyRecurringPattern(p);
                          }}
                          className="flex items-center gap-3 border-b border-border/60 py-3 text-left last:border-b-0"
                        >
                          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-driver-light text-driver-dark">
                            <Repeat size={16} />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-semibold text-text">
                              {shortPlace(p.origin)} → {shortPlace(p.destination)}
                            </span>
                            <span className="block text-xs text-text-muted">Usually around {formatHour(p.typicalHour)} · tap to search</span>
                          </span>
                          <ChevronRight size={16} className="shrink-0 text-text-muted" />
                        </button>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>

            {canSearch && (
              <div className="border-t border-border/60 px-5 py-3">
                <Button type="submit" fullWidth size="lg" icon={<Search size={18} />} loading={searching} className="!rounded-2xl !bg-text !shadow-none">
                  Find rides
                </Button>
              </div>
            )}
          </div>
        </form>

        {sheets}
      </div>
    );
  }

  // ---- Results & pool request ----------------------------------------------------
  return (
    <div className="max-w-lg mx-auto px-4 pt-[max(env(safe-area-inset-top),16px)] pb-28 flex flex-col gap-4">
      {step === "results" && (
        <>
          <div className="flex items-center gap-3 pr-14">
            <button
              type="button"
              onClick={() => setStep("search")}
              aria-label="Back to search"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-card text-text shadow-sm"
            >
              <ArrowLeft size={20} />
            </button>
            <div className="min-w-0">
              <div className="truncate text-[15px] font-bold text-text">
                {shortPlace(origin.label)} → {shortPlace(destination.label)}
              </div>
              <div className="text-xs text-text-muted">
                {desiredTime ? new Date(desiredTime).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" }) : ""}
                {journey.route && ` · ${journey.route.distanceKm} km · ~${journey.route.durationMin} min`}
              </div>
            </div>
          </div>

          <div className="relative h-52 overflow-hidden rounded-3xl border border-border/60">
            <JourneyMap
              origin={origin.location}
              destination={destination.location}
              route={journey.route?.coordinates}
              landmarks={journey.guide?.landmarks}
              selectedLandmarkId={selectedLandmark}
              onSelectLandmark={setSelectedLandmark}
              interactive={false}
            />
          </div>

          <JourneyGuidePanel
            route={journey.route}
            guide={journey.guide}
            loadingGuide={journey.loadingGuide}
            originLabel={origin.label}
            destinationLabel={destination.label}
            selectedLandmarkId={selectedLandmark}
            onSelectLandmark={setSelectedLandmark}
            defaultExpanded={false}
          />

          <div className="flex items-center justify-between pt-1">
            <div>
              <h2 className="text-lg font-bold text-text">
                {searching ? "Finding rides…" : `${visibleResults.length} ride${visibleResults.length === 1 ? "" : "s"} on your route`}
              </h2>
              {!searching && visibleResults.length > 1 && (
                <p className="text-xs text-text-muted">{Object.keys(insights).length ? "Ranked by AI match" : "Ranking by AI match…"}</p>
              )}
            </div>
            <label className="flex items-center gap-1.5 rounded-full bg-card px-3 py-1.5 text-xs font-semibold text-text-muted shadow-sm">
              <input type="checkbox" checked={favoritesOnly} onChange={(e) => setFavoritesOnly(e.target.checked)} />
              ★ Favorites
            </label>
          </div>

          {searching ? (
            <div className="flex flex-col gap-3">
              <CardSkeleton />
              <CardSkeleton />
              <CardSkeleton />
            </div>
          ) : visibleResults.length === 0 && joinablePools.length === 0 ? (
            <EmptyState
              illustration={<NoRidesIllustration />}
              title="No rides match this route"
              subtitle="No one's offering this route at your time yet, and no other student has a pool going your way."
              action={<Button onClick={() => setStep("pool")}>Post a pool request</Button>}
            />
          ) : (
            <>
              {visibleResults.length > 0 && (
                <div className="flex flex-col gap-3">
                  {visibleResults.map((ride) => (
                    <RideCard
                      key={ride.id}
                      ride={ride}
                      onJoin={() => openJoin(ride)}
                      onCancel={() => handleCancelBooking(ride.id)}
                      onToggleFavorite={() => handleToggleFavorite(ride.id)}
                      busy={busyRideId === ride.id}
                      favBusy={favBusyId === ride.id}
                      requireLogin={!user}
                      insight={insights[ride.id] ? { ...insights[ride.id], best: ride.id === bestRideId } : null}
                    />
                  ))}
                </div>
              )}

              {joinablePools.length > 0 && (
                <div className="flex flex-col gap-3">
                  <div>
                    <h2 className="text-sm font-bold text-text">Students pooling this route</h2>
                    <p className="text-text-muted text-xs">
                      No car needed to start one of these — join, and a 4-seater gets booked for however many joined
                      by the time (no need to wait for a full car)
                    </p>
                  </div>
                  {joinablePools.map((r) => (
                    <RequestCard
                      key={r.id}
                      request={r}
                      footer={
                        <Button size="sm" onClick={() => openJoinPool(r)} loading={poolBusyId === r.id}>
                          Join pool
                        </Button>
                      }
                    />
                  ))}
                </div>
              )}

              <button
                type="button"
                onClick={() => setStep("pool")}
                className="text-center text-primary font-semibold text-sm py-3 rounded-2xl border-2 border-dashed border-primary/40"
              >
                None of these work? Start your own pool request
              </button>
            </>
          )}

          {token && recommendedRides.length > 0 && (
            <div className="flex flex-col gap-3 pt-2">
              <h2 className="text-sm font-bold text-text">Also recommended for you</h2>
              <div className="flex gap-3 overflow-x-auto pb-1 -mx-4 px-4">
                {recommendedRides.map((ride) => (
                  <div key={ride.id} className="min-w-[280px] shrink-0">
                    <RideCard
                      ride={ride}
                      onJoin={() => openJoin(ride)}
                      busy={busyRideId === ride.id}
                      requireLogin={!user}
                    />
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      {step === "pool" && (
        <>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setStep(results.length > 0 || joinablePools.length > 0 ? "results" : "search")}
              aria-label="Back"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-card text-text shadow-sm"
            >
              <ArrowLeft size={20} />
            </button>
            <h1 className="text-xl font-bold text-text">Request a pool ride</h1>
          </div>
          <RequestRideForm
            initial={{ origin, destination, desiredTime }}
            onCreated={handleRequestCreated}
            onCancel={() => setStep(results.length > 0 || joinablePools.length > 0 ? "results" : "search")}
          />
        </>
      )}

      {sheets}
    </div>
  );
}

const locInputStyle: React.CSSProperties = {
  width: "100%",
  padding: "13px 0",
  border: "none",
  background: "transparent",
  outline: "none",
  fontSize: 15,
  fontWeight: 500,
  color: "var(--text)",
};
