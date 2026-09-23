import { type ReactNode, useState } from "react";
import { useNavigate } from "react-router-dom";
import clsx from "clsx";
import { Heart, ArrowRight, Users, Clock3, Phone, MessageCircle, Share2, LocateFixed, Wallet } from "lucide-react";
import { Avatar, Button, Card, Chip, StarRating, useToast } from "../ui";
import type { Ride } from "../../lib/api";
import { useCall } from "../../context/CallContext";
import { useAuth } from "../../context/AuthContext";
import { departsIn } from "../../lib/time";
import { rideStage } from "../../lib/trips";
import { useBookingPayment } from "../../lib/useBookingPayment";
import PaymentSheet from "../payments/PaymentSheet";
import { hapticTap } from "../../lib/haptics";

interface RideCardProps {
  ride: Ride;
  onJoin?: () => void;
  onCancel?: () => void;
  onToggleFavorite?: () => void;
  busy?: boolean;
  favBusy?: boolean;
  requireLogin?: boolean;
}

export default function RideCard({ ride, onJoin, onCancel, onToggleFavorite, busy, favBusy, requireLogin }: RideCardProps) {
  const navigate = useNavigate();
  const { openCallOptions } = useCall();
  const { showToast } = useToast();
  const { token } = useAuth();
  const [payOpen, setPayOpen] = useState(false);
  const { payment, refresh: refreshPayment } = useBookingPayment(ride.myBooking?.id, token);

  const full = ride.seatsTaken >= ride.seatsTotal;
  const seatsLeft = ride.seatsTotal - ride.seatsTaken;
  const vehicle = ride.driverVehicle;
  const vehicleText = vehicle ? [vehicle.color, vehicle.make, vehicle.model].filter(Boolean).join(" ") : "";
  const departure = departsIn(ride.departureTime);
  const stage = rideStage(ride);

  function openChat() {
    hapticTap();
    navigate(`/messages/${ride.id}/${ride.driverId}`);
  }

  function openTrack() {
    hapticTap();
    navigate(`/trip/${ride.id}`);
  }

  function openCall() {
    hapticTap();
    openCallOptions({ rideId: ride.id, userId: ride.driverId, name: ride.driverName, phone: ride.driverPhone });
  }

  // Uber-style "share trip" — lets a friend or family member see who you're riding
  // with. Falls back to the clipboard where the share sheet isn't available
  // (desktop browsers, some Android WebViews).
  async function shareTrip() {
    hapticTap();
    const when = new Date(ride.departureTime).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" });
    const text = [
      `I'm riding with ${ride.driverName} on RideMate.`,
      `${ride.origin} → ${ride.destination}, ${when}.`,
      vehicleText || vehicle?.plate ? `Vehicle: ${[vehicleText, vehicle?.plate].filter(Boolean).join(" · ")}.` : "",
    ]
      .filter(Boolean)
      .join("\n");
    try {
      if (navigator.share) {
        await navigator.share({ title: "My RideMate trip", text });
      } else {
        await navigator.clipboard.writeText(text);
        showToast("Trip details copied — paste them to a friend.");
      }
    } catch (err) {
      // The user dismissing the share sheet isn't an error worth surfacing.
      if (err instanceof DOMException && err.name === "AbortError") return;
      showToast("Couldn't share the trip details.", "error");
    }
  }

  return (
    <Card className="flex flex-col gap-3">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <Avatar name={ride.driverName} size="md" />
          <div className="min-w-0">
            <div className="text-[15px] font-bold text-text truncate">{ride.driverName}</div>
            {ride.driverRating ? (
              <StarRating value={ride.driverRating.average} count={ride.driverRating.count} showValue size={12} />
            ) : (
              <span className="text-xs text-text-muted">New driver</span>
            )}
            {vehicle && (vehicleText || vehicle.plate) && (
              <div className="flex items-center gap-1.5 text-[11px] text-text-muted mt-1 flex-wrap">
                {vehicleText && <span>{vehicleText}</span>}
                {vehicle.plate && (
                  <span className="rounded-md border border-border bg-slate-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold tracking-wide text-text">
                    {vehicle.plate}
                  </span>
                )}
              </div>
            )}
          </div>
        </div>
        {onToggleFavorite && (
          <button
            type="button"
            onClick={onToggleFavorite}
            disabled={favBusy}
            aria-label={ride.isFavorited ? "Remove from favorites" : "Add to favorites"}
            className="text-accent"
          >
            <Heart size={20} className={ride.isFavorited ? "fill-accent" : "fill-transparent"} strokeWidth={1.8} />
          </button>
        )}
      </div>

      <div className="flex items-center gap-1.5 font-display font-bold text-text text-[15px]">
        <span className="truncate">{ride.origin}</span>
        <ArrowRight size={14} className="text-text-muted shrink-0" />
        <span className="truncate">{ride.destination}</span>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <Chip tone={ride.type === "shared-taxi" ? "accent" : "primary"}>
          {ride.type === "shared-taxi" ? "Shared taxi" : "Student driver"}
        </Chip>
        <Chip tone="neutral" icon={<Clock3 size={11} />}>
          {new Date(ride.departureTime).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" })}
        </Chip>
        <Chip tone={seatsLeft <= 1 && !full ? "danger" : "neutral"} icon={<Users size={11} />}>
          {full ? "Full" : seatsLeft === 1 ? "Last seat" : `${seatsLeft} seats left`}
        </Chip>
      </div>

      {ride.myBooking && (
        <div className="rounded-2xl bg-primary-light/60 p-3 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            {!departure.past ? (
              <span
                className={clsx(
                  "rounded-full px-2.5 py-1 text-[11px] font-bold",
                  departure.soon ? "bg-primary-dark text-white" : "bg-white text-primary-dark",
                )}
              >
                {departure.label}
              </span>
            ) : (
              <span className="text-[11px] font-bold text-text-muted">{departure.label}</span>
            )}
            {typeof ride.myBooking.fare === "number" && (
              <span className="text-sm font-extrabold text-text">৳{ride.myBooking.fare}</span>
            )}
          </div>

          <div className="text-xs text-primary-dark font-semibold">
            Your pickup: {ride.myBooking.pickupPoint}
            {ride.myBooking.dropoffPoint && <> → {ride.myBooking.dropoffPoint}</>}
          </div>

          <div className="flex gap-2">
            <ActionTile icon={<MessageCircle size={18} />} label="Message" onClick={openChat} />
            <ActionTile icon={<Phone size={18} />} label="Call" onClick={openCall} />
            {(stage === "upcoming" || stage === "live") && (
              <ActionTile
                icon={<LocateFixed size={18} />}
                label={stage === "live" ? "Track live" : "Track"}
                onClick={openTrack}
                highlight={stage === "live"}
              />
            )}
            <ActionTile icon={<Share2 size={18} />} label="Share" onClick={shareTrip} />
          </div>

          {payment !== undefined && payment?.status !== "paid" && (
            <button
              type="button"
              onClick={() => {
                hapticTap();
                setPayOpen(true);
              }}
              className="flex items-center justify-between rounded-xl bg-white px-3 py-2.5 text-left"
            >
              <span className="flex items-center gap-2 text-xs font-semibold text-text">
                <Wallet size={14} className="text-accent" />
                RideMate service fee {payment?.status === "pending" ? "— pending verification" : "unpaid"}
              </span>
              <span className="text-xs font-bold text-primary-dark underline underline-offset-2">
                {payment?.status === "pending" ? "View" : "Pay now"}
              </span>
            </button>
          )}
        </div>
      )}

      {ride.myBooking && (
        <PaymentSheet
          open={payOpen}
          onClose={() => setPayOpen(false)}
          bookingId={ride.myBooking.id}
          onPaid={refreshPayment}
        />
      )}

      <div className="flex items-center justify-between gap-3 pt-1">
        <span className="text-lg font-extrabold text-text">
          ৳{ride.farePerSeat}
          <span className="text-xs font-medium text-text-muted">/seat</span>
        </span>
        {ride.myBooking ? (
          onCancel && (
            <Button variant="danger" size="sm" onClick={onCancel} loading={busy}>
              Cancel
            </Button>
          )
        ) : (
          onJoin && (
            <Button variant="primary" size="sm" onClick={onJoin} disabled={full} loading={busy}>
              {full ? "Full" : requireLogin ? "Log in to join" : "Join"}
            </Button>
          )
        )}
      </div>
    </Card>
  );
}

function ActionTile({ icon, label, onClick, highlight }: { icon: ReactNode; label: string; onClick: () => void; highlight?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={clsx(
        "flex-1 flex flex-col items-center gap-1 rounded-xl py-2.5 text-[11px] font-semibold",
        highlight ? "bg-primary-dark text-white" : "bg-white text-primary-dark active:bg-primary-light",
      )}
    >
      {icon}
      {label}
    </button>
  );
}
