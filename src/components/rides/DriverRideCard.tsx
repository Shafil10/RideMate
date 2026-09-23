import { useNavigate } from "react-router-dom";
import { ArrowRight, Clock3, Radio, Users } from "lucide-react";
import { Button, Card, Chip } from "../ui";
import FareBreakdown from "./FareBreakdown";
import type { DriverRide } from "../../lib/api";
import { rideStage } from "../../lib/trips";

interface DriverRideCardProps {
  ride: DriverRide;
  onOpenPassengers: () => void;
}

// How early the server lets a driver start a trip (see routes/trips.ts).
const START_WINDOW_MS = 2 * 60 * 60 * 1000;

// One driver ride: route, time, seats, per-passenger fares, and the trip controls
// that fit its stage — start (or peek at) an upcoming trip, rejoin one that's live.
export default function DriverRideCard({ ride, onOpenPassengers }: DriverRideCardProps) {
  const navigate = useNavigate();
  const stage = rideStage(ride);
  const canStartNow = new Date(ride.departureTime).getTime() - Date.now() <= START_WINDOW_MS;

  return (
    <Card className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <Chip tone={ride.type === "shared-taxi" ? "accent" : "driver"}>
          {ride.type === "shared-taxi" ? "Shared taxi" : "Student driver"}
        </Chip>
        {stage === "live" && (
          <Chip tone="primary" icon={<Radio size={11} />}>
            Live now
          </Chip>
        )}
        {stage === "completed" && <Chip tone="neutral">Completed</Chip>}
        {stage === "cancelled" && <Chip tone="danger">Cancelled</Chip>}
      </div>

      <div className="flex items-center gap-1.5 font-display font-bold text-text text-[15px]">
        <span className="truncate">{ride.origin}</span>
        <ArrowRight size={14} className="text-text-muted shrink-0" />
        <span className="truncate">{ride.destination}</span>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <Chip tone="neutral" icon={<Clock3 size={11} />}>
          {new Date(ride.departureTime).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" })}
        </Chip>
        <button
          type="button"
          onClick={onOpenPassengers}
          disabled={ride.bookings.length === 0}
          className="disabled:cursor-default"
        >
          <Chip tone={ride.bookings.length > 0 ? "primary" : "neutral"} icon={<Users size={11} />}>
            {ride.seatsTaken}/{ride.seatsTotal} seats{ride.bookings.length > 0 ? " · view" : ""}
          </Chip>
        </button>
      </div>

      {ride.bookings.length > 0 ? (
        <FareBreakdown bookings={ride.bookings} />
      ) : (
        <p className="text-xs text-text-muted border-t border-border/60 pt-3">
          {stage === "cancelled" ? "Cancelled — no passengers were charged." : "No passengers booked yet."}
        </p>
      )}

      {stage === "live" && (
        <Button variant="driver" fullWidth onClick={() => navigate(`/driver/trip/${ride.id}`)}>
          Open live trip
        </Button>
      )}
      {stage === "upcoming" && (
        <Button
          variant={canStartNow ? "driver" : "outline"}
          fullWidth
          onClick={() => navigate(`/driver/trip/${ride.id}`)}
        >
          {canStartNow ? "Start trip" : "Trip details"}
        </Button>
      )}
    </Card>
  );
}
