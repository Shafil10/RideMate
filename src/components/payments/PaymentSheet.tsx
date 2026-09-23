import { useEffect, useRef, useState } from "react";
import { Browser } from "@capacitor/browser";
import { CheckCircle2, Copy, FlaskConical, Wallet } from "lucide-react";
import {
  fetchBookingPayment,
  fetchPaymentConfig,
  startBkashPayment,
  submitManualPayment,
  type Payment,
  type PaymentConfig,
} from "../../lib/api";
import { useAuth } from "../../context/AuthContext";
import { BottomSheet, Button, useToast } from "../ui";
import { hapticSuccess, hapticTap } from "../../lib/haptics";

const POLL_MS = 2500;

interface PaymentSheetProps {
  open: boolean;
  onClose: () => void;
  bookingId: string | null;
  // Called once the fee flips to "paid" — lets the ride card drop its "unpaid" badge.
  onPaid?: () => void;
}

type ManualMethod = "manual_bkash" | "manual_nagad";

// RideMate's own service fee (never the ride fare — that stays cash, direct to the
// driver, exactly as before). Two ways to pay it here: a real bKash sandbox
// checkout, or a manual "I sent it myself" fallback that's honestly labelled as
// unverified, since nothing in this app can confirm a P2P transfer automatically.
export default function PaymentSheet({ open, onClose, bookingId, onPaid }: PaymentSheetProps) {
  const { token } = useAuth();
  const { showToast } = useToast();

  const [config, setConfig] = useState<PaymentConfig | null>(null);
  const [payment, setPayment] = useState<Payment | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [manualMethod, setManualMethod] = useState<ManualMethod | null>(null);
  const [reference, setReference] = useState("");
  const [waitingOnBrowser, setWaitingOnBrowser] = useState(false);

  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const notifiedPaidRef = useRef(false);

  function load() {
    if (!bookingId || !token) return;
    fetchBookingPayment(bookingId, token)
      .then((data) => setPayment(data.payment))
      .catch(() => {});
  }

  useEffect(() => {
    if (!open || !bookingId || !token) return;
    notifiedPaidRef.current = false;
    setPayment(undefined);
    setManualMethod(null);
    setReference("");
    setWaitingOnBrowser(false);
    fetchPaymentConfig(token).then(setConfig).catch(() => setConfig(null));
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, bookingId, token]);

  // Poll while a bKash checkout might be in flight — stop once settled or the sheet closes.
  useEffect(() => {
    if (!open || !waitingOnBrowser) return;
    pollRef.current = setInterval(load, POLL_MS);
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, waitingOnBrowser, bookingId, token]);

  useEffect(() => {
    if (payment?.status === "paid" && !notifiedPaidRef.current) {
      notifiedPaidRef.current = true;
      setWaitingOnBrowser(false);
      hapticSuccess();
      onPaid?.();
    }
    if (payment && payment.status !== "pending") setWaitingOnBrowser(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [payment?.status]);

  useEffect(() => {
    if (!open) return;
    let handle: { remove: () => void } | undefined;
    Browser.addListener("browserFinished", load)
      .then((h) => (handle = h))
      .catch(() => {});
    return () => handle?.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  async function payWithBkash() {
    if (!bookingId || !token) return;
    hapticTap();
    setBusy(true);
    try {
      const { bkashURL } = await startBkashPayment(bookingId, token);
      setWaitingOnBrowser(true);
      await Browser.open({ url: bkashURL, presentationStyle: "popover" });
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Couldn't start the bKash checkout.", "error");
    } finally {
      setBusy(false);
    }
  }

  async function submitManual() {
    if (!bookingId || !token || !manualMethod || !reference.trim()) return;
    setBusy(true);
    try {
      const { payment: updated } = await submitManualPayment(bookingId, { method: manualMethod, reference: reference.trim() }, token);
      setPayment(updated);
      showToast("Submitted — we'll confirm it shortly.");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Couldn't submit that.", "error");
    } finally {
      setBusy(false);
    }
  }

  const amount = payment?.amount ?? config?.serviceFeeBdt ?? 10;
  const collectionNumber = manualMethod === "manual_nagad" ? config?.nagadCollectionNumber : config?.bkashCollectionNumber;

  return (
    <BottomSheet open={open} onClose={onClose} title="RideMate service fee">
      <div className="flex flex-col gap-4">
        <div className="rounded-2xl bg-slate-50 p-4">
          <div className="flex items-center justify-between">
            <span className="text-sm text-text-muted">RideMate service fee</span>
            <span className="font-display text-2xl font-extrabold text-text">৳{amount}</span>
          </div>
          <p className="text-xs text-text-muted mt-1">
            For matching, chat, free calls and live tracking — separate from your ride fare, which stays cash to your driver.
          </p>
        </div>

        {payment === undefined ? (
          <div className="h-24 animate-pulse rounded-2xl bg-slate-100" />
        ) : payment?.status === "paid" ? (
          <div className="flex flex-col items-center gap-2 py-4 text-center">
            <CheckCircle2 size={40} className="text-primary" />
            <p className="font-display font-bold text-text">Paid</p>
            {payment.trxId && <p className="text-xs text-text-muted">Transaction ID: {payment.trxId}</p>}
          </div>
        ) : payment?.status === "pending" && payment.method !== "bkash_sandbox" ? (
          <div className="flex flex-col items-center gap-2 py-4 text-center">
            <Wallet size={32} className="text-accent" />
            <p className="font-display font-bold text-text">Submitted — pending verification</p>
            <p className="text-xs text-text-muted max-w-[26rem]">
              We've recorded your {payment.method === "manual_nagad" ? "Nagad" : "bKash"} transaction ID ({payment.reference}).
              This is self-reported and not auto-verified yet.
            </p>
          </div>
        ) : (
          <>
            {config?.sandbox && (
              <div className="flex items-center gap-2 rounded-xl bg-driver-light px-3 py-2 text-xs font-semibold text-driver-dark">
                <FlaskConical size={14} className="shrink-0" />
                Sandbox mode — this is bKash's real checkout with test money, for demo purposes.
              </div>
            )}

            <Button
              fullWidth
              loading={busy && !manualMethod}
              disabled={waitingOnBrowser}
              onClick={payWithBkash}
              // bKash's own brand pink — an inline style, since it has to win over
              // the variant's own background class regardless of Tailwind's
              // generated stylesheet order.
              style={{ backgroundColor: "#E2136E" }}
            >
              {waitingOnBrowser ? "Waiting for bKash…" : "Pay with bKash"}
            </Button>

            {!manualMethod ? (
              <button
                type="button"
                onClick={() => setManualMethod(config?.bkashCollectionNumber ? "manual_bkash" : "manual_nagad")}
                className="text-sm font-semibold text-slate-600 underline underline-offset-2 text-center"
              >
                I already sent it myself via bKash/Nagad
              </button>
            ) : (
              <div className="flex flex-col gap-3 rounded-2xl border border-border/70 p-4">
                <div className="flex gap-2">
                  {config?.bkashCollectionNumber && (
                    <button
                      type="button"
                      onClick={() => setManualMethod("manual_bkash")}
                      className={`flex-1 rounded-xl border py-2 text-sm font-semibold ${manualMethod === "manual_bkash" ? "border-primary bg-primary-light text-primary-dark" : "border-border text-text-muted"}`}
                    >
                      bKash
                    </button>
                  )}
                  {config?.nagadCollectionNumber && (
                    <button
                      type="button"
                      onClick={() => setManualMethod("manual_nagad")}
                      className={`flex-1 rounded-xl border py-2 text-sm font-semibold ${manualMethod === "manual_nagad" ? "border-primary bg-primary-light text-primary-dark" : "border-border text-text-muted"}`}
                    >
                      Nagad
                    </button>
                  )}
                </div>

                {collectionNumber ? (
                  <div className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2.5">
                    <div>
                      <div className="text-[11px] text-text-muted">Send ৳{amount} via "Send Money" to</div>
                      <div className="font-mono text-sm font-bold text-text">{collectionNumber}</div>
                    </div>
                    <button
                      type="button"
                      aria-label="Copy number"
                      onClick={() => {
                        navigator.clipboard?.writeText(collectionNumber).then(() => showToast("Number copied."));
                      }}
                      className="h-9 w-9 shrink-0 rounded-full bg-white flex items-center justify-center text-text-muted"
                    >
                      <Copy size={16} />
                    </button>
                  </div>
                ) : (
                  <p className="text-xs text-danger">
                    No {manualMethod === "manual_nagad" ? "Nagad" : "bKash"} number is configured yet for manual payments.
                  </p>
                )}

                <input
                  value={reference}
                  onChange={(e) => setReference(e.target.value)}
                  placeholder="Transaction ID from your app"
                  className="rounded-xl border border-border px-3 py-2.5 text-sm"
                />
                <Button fullWidth disabled={!reference.trim() || !collectionNumber} loading={busy && !!manualMethod} onClick={submitManual}>
                  Submit
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </BottomSheet>
  );
}
