import { useCallback, useEffect, useState } from "react";
import { ArrowRight } from "lucide-react";
import { acceptOffer, counterOffer, declineOffer, fetchIncomingOffers, type FareOffer } from "../../lib/api";
import { useAuth } from "../../context/AuthContext";
import { Avatar, BottomSheet, Button, Card, Chip, useToast } from "../ui";
import AmountStepper from "./AmountStepper";

const POLL_MS = 8000;

interface DriverOffersProps {
  // Called after an offer is accepted, so the page can refresh its seat counts.
  onBooked?: () => void;
}

// Fare offers from riders waiting on this driver: accept, counter with a different
// price, or decline. Hides itself when there's nothing to act on.
export default function DriverOffers({ onBooked }: DriverOffersProps) {
  const { token } = useAuth();
  const { showToast } = useToast();
  const [offers, setOffers] = useState<FareOffer[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [countering, setCountering] = useState<FareOffer | null>(null);
  const [counterAmount, setCounterAmount] = useState(0);

  const load = useCallback(() => {
    if (!token || document.hidden) return;
    fetchIncomingOffers(token)
      .then((data) => setOffers(data.offers))
      .catch(() => {
        // keep showing what we have; the next poll retries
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
  }, [load]);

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
      setCountering(null);
      load();
    }
  }

  function startCounter(offer: FareOffer) {
    // Open halfway between their price and yours — a sensible starting point for a haggle.
    setCounterAmount(Math.round((offer.amount + offer.listedFare) / 2 / 5) * 5 || offer.listedFare);
    setCountering(offer);
  }

  if (offers.length === 0) return null;
  const waiting = offers.filter((o) => o.status === "pending").length;

  return (
    <section className="flex flex-col gap-3" aria-label="Fare offers">
      <div className="flex items-center justify-between">
        <h2 className="font-display text-lg font-bold text-text">Fare offers</h2>
        {waiting > 0 && <Chip tone="accent">{waiting} waiting</Chip>}
      </div>

      {offers.map((offer) => {
        const diff = Math.round(((offer.amount - offer.listedFare) / offer.listedFare) * 100);
        return (
          <Card key={offer.id} className="flex flex-col gap-3">
            <div className="flex items-center gap-3">
              <Avatar name={offer.rider.name} size="sm" />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-bold text-text truncate">{offer.rider.name}</div>
                <div className="text-xs text-text-muted">{offer.rider.university}</div>
              </div>
              <div className="text-right shrink-0">
                <div className="font-display text-xl font-extrabold text-text">৳{offer.amount}</div>
                <div className="text-[11px] font-semibold text-slate-600">
                  {diff === 0 ? "listed fare" : `${diff > 0 ? "+" : "−"}${Math.abs(diff)}% vs ৳${offer.listedFare}`}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1.5 font-display font-bold text-[15px] text-text">
              <span className="truncate">{offer.ride.origin}</span>
              <ArrowRight size={13} className="text-text-muted shrink-0" />
              <span className="truncate">{offer.ride.destination}</span>
            </div>
            <div className="text-xs text-text-muted -mt-1.5">Pickup: {offer.pickupPoint}</div>

            {offer.status === "pending" ? (
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="driver"
                  className="flex-1"
                  loading={busyId === offer.id}
                  onClick={() =>
                    act(offer, () => acceptOffer(offer.id, token!), `Accepted — ${offer.rider.name} is booked at ৳${offer.amount}.`, true)
                  }
                >
                  Accept
                </Button>
                <Button size="sm" variant="outline" className="flex-1" disabled={busyId === offer.id} onClick={() => startCounter(offer)}>
                  Counter
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busyId === offer.id}
                  onClick={() => act(offer, () => declineOffer(offer.id, token!), "Offer declined.")}
                >
                  <span className="text-danger">Decline</span>
                </Button>
              </div>
            ) : (
              <div className="rounded-xl bg-slate-100 px-3 py-2 text-xs font-medium text-slate-600">
                You countered with ৳{offer.counterAmount}. Waiting for {offer.rider.name.split(" ")[0]} to answer.
              </div>
            )}
          </Card>
        );
      })}

      <BottomSheet open={!!countering} onClose={() => setCountering(null)} title="Counter-offer">
        {countering && (
          <div className="flex flex-col gap-5">
            <p className="text-sm text-text-muted text-center">
              {countering.rider.name.split(" ")[0]} offered ৳{countering.amount}. What would you take?
            </p>
            <AmountStepper label="Your counter-offer" value={counterAmount} onChange={setCounterAmount} reference={countering.listedFare} />
            <Button
              variant="driver"
              fullWidth
              disabled={counterAmount === countering.amount}
              loading={busyId === countering.id}
              onClick={() => act(countering, () => counterOffer(countering.id, counterAmount, token!), `Counter-offer of ৳${counterAmount} sent.`)}
            >
              Send counter ৳{counterAmount}
            </Button>
          </div>
        )}
      </BottomSheet>
    </section>
  );
}
