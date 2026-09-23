import { useCallback, useEffect, useState } from "react";
import { fetchMyOfferedRides, type DriverRide } from "../../lib/api";
import { useAuth } from "../../context/AuthContext";
import { CardSkeleton, EmptyState, useToast } from "../../components/ui";
import DriverRideCard from "../../components/rides/DriverRideCard";
import DriverOffers from "../../components/offers/DriverOffers";
import PassengersSheet from "../../components/rides/PassengersSheet";
import NoRidesIllustration from "../../components/illustrations/NoRidesIllustration";

export default function MyOfferedRides() {
  const { token } = useAuth();
  const { showToast } = useToast();
  const [rides, setRides] = useState<DriverRide[]>([]);
  const [loading, setLoading] = useState(true);
  const [passengersRide, setPassengersRide] = useState<DriverRide | null>(null);

  const load = useCallback(() => {
    if (!token) return;
    fetchMyOfferedRides(token)
      .then((data) => setRides(data.rides))
      .catch((err) => showToast(err instanceof Error ? err.message : "Failed to load rides.", "error"))
      .finally(() => setLoading(false));
    // showToast is stable enough for this; re-creating the callback on it would
    // refetch on every toast.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="max-w-lg mx-auto px-5 pt-8 pb-28 flex flex-col gap-5">
      <div>
        <h1 className="font-display text-2xl font-extrabold text-text">My rides</h1>
        <p className="text-text-muted text-sm mt-1">Everything you've offered, with per-passenger fares.</p>
      </div>

      <DriverOffers onBooked={load} />

      {loading ? (
        <div className="flex flex-col gap-3">
          <CardSkeleton />
          <CardSkeleton />
        </div>
      ) : rides.length === 0 ? (
        <EmptyState
          illustration={<NoRidesIllustration />}
          title="No rides offered yet"
          subtitle="Create a ride from Home to see it show up here."
        />
      ) : (
        <div className="flex flex-col gap-3">
          {rides.map((ride) => (
            <DriverRideCard key={ride.id} ride={ride} onOpenPassengers={() => setPassengersRide(ride)} />
          ))}
        </div>
      )}

      <PassengersSheet
        open={!!passengersRide}
        onClose={() => setPassengersRide(null)}
        rideId={passengersRide?.id ?? ""}
        bookings={passengersRide?.bookings ?? []}
      />
    </div>
  );
}
