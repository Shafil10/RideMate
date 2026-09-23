import { useEffect, useState, type ReactNode } from "react";
import { fetchRideHistory, fetchRides, fetchMyOfferedRides, type RideHistoryEntry, type Ride, type DriverRide } from "../lib/api";
import { useAuth } from "../context/AuthContext";
import { CardSkeleton, EmptyState } from "../components/ui";
import RatingPrompt from "../components/rides/RatingPrompt";
import RideCard from "../components/rides/RideCard";
import DriverRideCard from "../components/rides/DriverRideCard";
import { rideStage } from "../lib/trips";
import PassengersSheet from "../components/rides/PassengersSheet";
import EmptyActivityIllustration from "../components/illustrations/EmptyActivityIllustration";

export default function ActivityPage() {
  const { user, token } = useAuth();
  const isDriverMode = user?.defaultRole === "driver";

  const [history, setHistory] = useState<RideHistoryEntry[]>([]);
  const [passengerRides, setPassengerRides] = useState<Ride[]>([]);
  const [driverRides, setDriverRides] = useState<DriverRide[]>([]);
  const [loading, setLoading] = useState(true);
  const [passengersRide, setPassengersRide] = useState<DriverRide | null>(null);

  function load() {
    if (!token) return;
    setLoading(true);
    // RatingPrompt always needs history (it's the only endpoint carrying
    // alreadyRated); the ride lists themselves come from whichever source
    // actually has full booking/phone detail for the active role.
    Promise.all([
      fetchRideHistory(token)
        .then((data) => setHistory(data.history))
        .catch(() => setHistory([])),
      isDriverMode
        ? fetchMyOfferedRides(token)
            .then((data) => setDriverRides(data.rides))
            .catch(() => setDriverRides([]))
        : fetchRides(token)
            .then((data) => setPassengerRides(data.rides))
            .catch(() => setPassengerRides([])),
    ]).finally(() => setLoading(false));
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, isDriverMode]);

  if (!token) return null;

  const isOpen = (r: Pick<Ride, "status" | "departureTime">) => {
    const stage = rideStage(r);
    return stage === "upcoming" || stage === "live";
  };
  const byDepartureDesc = (a: Pick<Ride, "departureTime">, b: Pick<Ride, "departureTime">) =>
    new Date(b.departureTime).getTime() - new Date(a.departureTime).getTime();

  const upcomingPassengerRides = passengerRides.filter((r) => r.myBooking && isOpen(r));
  const completedPassengerRides = passengerRides.filter((r) => r.myBooking && !isOpen(r)).sort(byDepartureDesc);
  const upcomingDriverRides = driverRides.filter(isOpen);
  const completedDriverRides = driverRides.filter((r) => !isOpen(r)).sort(byDepartureDesc);

  const isEmpty = isDriverMode
    ? upcomingDriverRides.length === 0 && completedDriverRides.length === 0
    : upcomingPassengerRides.length === 0 && completedPassengerRides.length === 0;

  return (
    <div className="max-w-lg mx-auto px-5 pt-8 pb-28 flex flex-col gap-7">
      <div>
        <h1 className="font-display text-2xl font-extrabold text-text">Activity</h1>
        <p className="text-text-muted text-sm mt-1">
          {isDriverMode ? "Rides you've offered, upcoming and completed." : "Rides you've joined, upcoming and completed."}
        </p>
      </div>

      <RatingPrompt history={history} token={token} onRated={load} />

      {loading ? (
        <div className="flex flex-col gap-3">
          <CardSkeleton />
          <CardSkeleton />
          <CardSkeleton />
        </div>
      ) : isEmpty ? (
        <EmptyState
          illustration={<EmptyActivityIllustration />}
          title="No rides yet"
          subtitle={isDriverMode ? "Rides you offer will show up here." : "Rides you join will show up here."}
        />
      ) : isDriverMode ? (
        <>
          <ActivitySection title="Upcoming rides" emptyText="No upcoming rides.">
            {upcomingDriverRides.map((ride) => (
              <DriverRideCard key={ride.id} ride={ride} onOpenPassengers={() => setPassengersRide(ride)} />
            ))}
          </ActivitySection>
          <ActivitySection title="Completed rides" emptyText="No completed rides yet.">
            {completedDriverRides.map((ride) => (
              <DriverRideCard key={ride.id} ride={ride} onOpenPassengers={() => setPassengersRide(ride)} />
            ))}
          </ActivitySection>
        </>
      ) : (
        <>
          <ActivitySection title="Upcoming rides" emptyText="No upcoming rides.">
            {upcomingPassengerRides.map((ride) => (
              <RideCard key={ride.id} ride={ride} />
            ))}
          </ActivitySection>
          <ActivitySection title="Completed rides" emptyText="No completed rides yet.">
            {completedPassengerRides.map((ride) => (
              <RideCard key={ride.id} ride={ride} />
            ))}
          </ActivitySection>
        </>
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

function ActivitySection({ title, emptyText, children }: { title: string; emptyText: string; children: ReactNode[] }) {
  return (
    <div className="flex flex-col gap-3">
      <h2 className="font-display text-lg font-bold text-text">{title}</h2>
      {children.length > 0 ? (
        <div className="flex flex-col gap-3">{children}</div>
      ) : (
        <p className="text-sm text-text-muted">{emptyText}</p>
      )}
    </div>
  );
}
