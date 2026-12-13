import { type ReactNode, useState } from "react";
import { useNavigate } from "react-router-dom";
import clsx from "clsx";
import { Heart, ArrowRight, Users, Clock3, Phone, MessageCircle, Share2, LocateFixed, Wallet, Route, Sparkles, ShieldCheck, ShieldAlert } from "lucide-react";
import { Avatar, Button, Card, Chip, StarRating, useToast } from "../ui";
import type { DriverTrust, Ride } from "../../lib/api";
import { useCall } from "../../context/CallContext";
import { useAuth } from "../../context/AuthContext";
import { departsIn } from "../../lib/time";
import { rideStage } from "../../lib/trips";
import { useBookingPayment } from "../../lib/useBookingPayment";
import PaymentSheet from "../payments/PaymentSheet";
import RideJourneySheet from "../journey/RideJourneySheet";
import { hapticTap } from "../../lib/haptics";

interface RideCardProps {
  ride: Ride;
  onJoin?: () => void;
  onCancel?: () => void;
  onToggleFavorite?: () => void;
  busy?: boolean;
  favBusy?: boolean;
  requireLogin?: boolean;
  // AI match explanation from /ai/ride-insights, shown on search results.
  insight?: { reason: string; tags: string[]; score?: number; best?: boolean } | null;
}

export default function RideCard({ ride, onJoin, onCancel, onToggleFavorite, busy, favBusy, requireLogin, insight }: RideCardProps) {
  const navigate = useNavigate();
  const { openCallOptions } = useCall();
  const { showToast } = useToast();
  const { token } = useAuth();
  const [payOpen, setPayOpen] = useState(false);
  const [journeyOpen, setJourneyOpen] = useState(false);
  const { payment, refresh: refreshPayment } = useBookingPayment(ride.myBooking?.id, token);

  const full = ride.seatsTaken >= ride.seatsTotal;
  const seatsLeft = ride.seatsTotal - ride.seatsTaken;
  const vehicle = ride.driverVehicle;
  const vehicleText = vehicle ? [vehicle.color, vehicle.make, vehicle.model].filter(Boolean).join(" ") : "";
  const departure = departsIn(ride.departureTime);
  const stage = rideStage(ride);

  const booking = ride.myBooking;
  const journeyFrom =
    booking?.pickupLat != null && booking.pickupLng != null
      ? { lat: booking.pickupLat, lng: booking.pickupLng, label: booking.pickupPoint }
      : ride.originLat !== null && ride.originLng !== null
        ? { lat: ride.originLat, lng: ride.originLng, label: ride.origin }
        : null;
  const journeyTo =
    booking?.dropoffLat != null && booking.dropoffLng != null
      ? { lat: booking.dropoffLat, lng: booking.dropoffLng, label: booking.dropoffPoint ?? ride.destination }
      : ride.destLat !== null && ride.destLng !== null
        ? { lat: ride.destLat, lng: ride.destLng, label: ride.destination }
        : null;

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
    <Card className={clsx("flex flex-col gap-3", insight?.best && "ring-2 ring-violet-500/70")}>
      {insight?.best && (
        <span className="-mb-1 inline-flex w-fit items-center gap-1 rounded-full bg-violet-600 px-2.5 py-1 text-[11px] font-bold text-white">
          <Sparkles size={11} /> Best match for you
        </span>
      )}
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <Avatar name={ride.driverName} size="md" />
          <div className="min-w-0">
            <div className="text-[15px] font-bold text-text truncate">{ride.driverName}</div>
            {ride.driverRating ? (
              <>
                <StarRating value={ride.driverRating.average} count={ride.driverRating.count} showValue size={12} />
                {ride.driverRating.trust && <TrustBadge trust={ride.driverRating.trust} />}
              </>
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

      {insight && (
        <div className="flex flex-col gap-1.5 rounded-2xl bg-violet-50 px-3 py-2.5">
          <div className="flex gap-2 text-xs leading-snug text-violet-950">
            <Sparkles size={14} className="mt-px shrink-0 text-violet-600" aria-label="AI" />
            <span className="flex-1">{insight.reason}</span>
            {typeof insight.score === "number" && (
              <span className="shrink-0 self-start rounded-full bg-violet-600 px-2 py-0.5 text-[10.5px] font-bold text-white">{insight.score}% match</span>
            )}
          </div>
          {insight.tags.length > 0 && (
            <div className="flex flex-wrap gap-1 pl-6">
              {insight.tags.map((t) => (
                <span key={t} className="rounded-full bg-white px-2 py-0.5 text-[10.5px] font-semibold text-violet-700">
                  {t}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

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
            <ActionTile
              icon={<Route size={18} />}
              label="Journey"
              onClick={() => {
                hapticTap();
                setJourneyOpen(true);
              }}
            />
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
        <RideJourneySheet
          open={journeyOpen}
          onClose={() => setJourneyOpen(false)}
          from={journeyFrom}
          to={journeyTo}
          departureTime={ride.departureTime}
        />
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

const TRUST_STYLE: Record<DriverTrust["level"], { text: string; className: string } | null> = {
  high: { text: "Trusted driver", className: "bg-emerald-50 text-emerald-700" },
  good: { text: "Good standing", className: "bg-sky-50 text-sky-700" },
  unknown: null,
  caution: { text: "Use caution", className: "bg-amber-50 text-amber-800" },
};

// Result of the server's rule-based trust expert system; tap to see which rules fired.
function TrustBadge({ trust }: { trust: DriverTrust }) {
  const [open, setOpen] = useState(false);
  const style = TRUST_STYLE[trust.level];
  if (!style) return null;
  const Icon = trust.level === "caution" ? ShieldAlert : ShieldCheck;
  return (
    <div className="mt-1">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className={clsx("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-semibold", style.className)}
      >
        <Icon size={11} /> {style.text} · {Math.round(Math.abs(trust.certainty) * 100)}% sure
      </button>
      {open && (
        <ul className="mt-1 list-disc pl-4 text-[11px] leading-snug text-text-muted">
          {trust.reasons.map((r) => (
            <li key={r}>{r}</li>
          ))}
          <li>Completes about {Math.round(trust.completionChance * 100)}% of rides</li>
        </ul>
      )}
    </div>
  );
}
