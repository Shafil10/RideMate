import { useCallback, useEffect, useState } from "react";
import { ArrowRight } from "lucide-react";
import { acceptOffer, declineOffer, fetchMyOffers, withdrawOffer, type FareOffer, type OfferStatus } from "../../lib/api";
import { useAuth } from "../../context/AuthContext";
import { Button, Card, Chip, useToast } from "../ui";

const POLL_MS = 8000;

const STATUS: Record<OfferStatus, { label: string; tone: "primary" | "accent" | "danger" | "neutral" }> = {
  pending: { label: "Waiting for driver", tone: "neutral" },
  countered: { label: "Counter-offer", tone: "accent" },
  accepted: { label: "Accepted", tone: "primary" },
  declined: { label: "Declined", tone: "danger" },
  withdrawn: { label: "Withdrawn", tone: "neutral" },
};

interface MyOffersProps {
  // Called when an offer becomes a booking, so the page can refresh "your upcoming ride".
  onBooked?: () => void;
  // Bump to force an immediate reload (e.g. right after sending a new offer).
  refreshKey?: number;
}

// The rider's own fare offers and where each one stands. Hides itself when empty.
export default function MyOffers({ onBooked, refreshKey = 0 }: MyOffersProps) {
  const { token } = useAuth();
  const { showToast } = useToast();
  const [offers, setOffers] = useState<FareOffer[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  // Offers that were already accepted the last time we looked — used to notice one
  // flipping to accepted between polls and refresh the upcoming-ride card.
  const [seenAccepted, setSeenAccepted] = useState<Set<string> | null>(null);

  const load = useCallback(() => {
    if (!token || document.hidden) return;
    fetchMyOffers(token)
      .then((data) => setOffers(data.offers))
      .catch(() => {
        // keep what we have; the next poll retries
      });
  }, [token]);

  useEffect(() => {
    load();
    const interval = setInterval(load, POLL_MS);
    document.addEventListener("visibilitychange", load);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", load);
    };
  }, [load, refreshKey]);

  useEffect(() => {
    const accepted = new Set(offers.filter((o) => o.status === "accepted").map((o) => o.id));
    if (seenAccepted && [...accepted].some((id) => !seenAccepted.has(id))) onBooked?.();
    setSeenAccepted(accepted);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offers]);

  async function act(offer: FareOffer, action: () => Promise<unknown>, success: string, booked = false) {
    setBusyId(offer.id);
    try {
      await action();
      showToast(success);
      if (booked) onBooked?.();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Couldn't update that offer.", "error");
    } finally {
      setBusyId(null);
      load();
    }
  }

  if (offers.length === 0) return null;

  return (
    <section className="flex flex-col gap-3" aria-label="Your fare offers">
      <h2 className="font-display text-sm font-bold text-text">Your fare offers</h2>
      {offers.map((offer) => {
        const s = STATUS[offer.status];
        const open = offer.status === "pending" || offer.status === "countered";
        return (
          <Card key={offer.id} className="flex flex-col gap-2.5">
            <div className="flex items-center gap-1.5 min-w-0 font-display font-bold text-[15px] text-text">
              <span className="truncate">{offer.ride.origin}</span>
              <ArrowRight size={13} className="text-text-muted shrink-0" />
              <span className="truncate">{offer.ride.destination}</span>
            </div>
            <div>
              <Chip tone={s.tone}>{s.label}</Chip>
            </div>

            <div className="text-sm text-text-muted">
              You offered <strong className="text-text">৳{offer.amount}</strong> · listed ৳{offer.listedFare} · {offer.ride.driverName}
            </div>

            {offer.status === "countered" && offer.counterAmount !== null && (
              <div className="flex flex-col gap-2 rounded-2xl bg-accent-light px-3 py-3">
                <div className="text-sm font-semibold text-amber-900">
                  {offer.ride.driverName.split(" ")[0]} countered with <strong>৳{offer.counterAmount}</strong>
                </div>
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    className="flex-1"
                    loading={busyId === offer.id}
                    onClick={() =>
                      act(offer, () => acceptOffer(offer.id, token!), `Booked at ৳${offer.counterAmount}. See you at the pickup!`, true)
                    }
                  >
                    Accept ৳{offer.counterAmount}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busyId === offer.id}
                    onClick={() => act(offer, () => declineOffer(offer.id, token!), "Counter-offer declined.")}
                  >
                    Decline
                  </Button>
                </div>
              </div>
            )}

            {offer.status === "accepted" && (
              <div className="text-xs font-semibold text-primary-dark">Your seat is booked — see it under "Your upcoming ride".</div>
            )}
            {offer.status === "declined" && (
              <div className="text-xs text-text-muted">You can still book this ride at the listed fare.</div>
            )}

            {open && (
              <button
                type="button"
                disabled={busyId === offer.id}
                onClick={() => act(offer, () => withdrawOffer(offer.id, token!), "Offer withdrawn.")}
                className="self-start text-xs font-semibold text-slate-600 underline underline-offset-2 disabled:opacity-50"
              >
                Withdraw offer
              </button>
            )}
          </Card>
        );
      })}
    </section>
  );
}
