import { Router } from "express";
import { prisma } from "../prisma.js";
import { requireAuth } from "../middleware/auth.js";
import { BkashError, createPayment, executePayment, isSandbox } from "../lib/bkash.js";
import { SERVICE_FEE_BDT } from "../lib/revenue.js";

// RideMate's own revenue collection: the service fee (see lib/revenue.ts), paid by
// the rider, on top of — and completely separate from — the ride fare itself. Two
// ways to pay it:
//   - bKash sandbox checkout: a real bKash-hosted payment page (sandbox money).
//   - Manual transfer: the rider sends money to RideMate's own bKash/Nagad number
//     from their own app and types in the transaction ID. Nothing in this app can
//     verify that automatically (there's no merchant/ops role) — it's recorded as
//     "pending" and reconciled outside the app. That's stated plainly to the rider;
//     this endpoint never fabricates a "confirmed" status it can't back up.
const router = Router();

const PUBLIC_BASE = (process.env.PUBLIC_API_BASE_URL || process.env.RENDER_EXTERNAL_URL || "http://localhost:4000").replace(/\/$/, "");
const CALLBACK_URL = `${PUBLIC_BASE}/api/payments/bkash/callback`;

function serializePayment(p: { id: string; amount: number; method: string; status: string; reference: string | null; bkashTrxId: string | null; createdAt: Date; paidAt: Date | null } | null) {
  if (!p) return null;
  return {
    id: p.id,
    amount: p.amount,
    method: p.method,
    status: p.status,
    reference: p.reference,
    trxId: p.bkashTrxId,
    createdAt: p.createdAt.toISOString(),
    paidAt: p.paidAt ? p.paidAt.toISOString() : null,
  };
}

// Config a client needs before showing the payment sheet — where to send a manual
// transfer, and whether this is (still) running against the sandbox.
router.get("/config", requireAuth, (_req, res) => {
  res.json({
    serviceFeeBdt: SERVICE_FEE_BDT,
    sandbox: isSandbox(),
    bkashCollectionNumber: process.env.BKASH_COLLECTION_NUMBER || null,
    nagadCollectionNumber: process.env.NAGAD_COLLECTION_NUMBER || null,
  });
});

async function loadOwnedBooking(bookingId: string, riderId: string) {
  const booking = await prisma.booking.findUnique({
    where: { id: bookingId },
    include: { payment: true, ride: { select: { origin: true, destination: true } } },
  });
  if (!booking || booking.riderId !== riderId) return null;
  return booking;
}

router.get("/booking/:bookingId", requireAuth, async (req, res) => {
  const booking = await loadOwnedBooking(req.params.bookingId, req.user!.sub);
  if (!booking) return res.status(404).json({ error: "Booking not found." });
  res.json({ payment: serializePayment(booking.payment), amount: SERVICE_FEE_BDT });
});

router.post("/:bookingId/bkash", requireAuth, async (req, res) => {
  const booking = await loadOwnedBooking(req.params.bookingId, req.user!.sub);
  if (!booking) return res.status(404).json({ error: "Booking not found." });
  if (booking.status !== "confirmed") return res.status(409).json({ error: "This booking is no longer active." });
  if (booking.payment?.status === "paid") return res.status(409).json({ error: "The service fee for this booking is already paid." });

  try {
    const { paymentID, bkashURL } = await createPayment({
      amount: SERVICE_FEE_BDT,
      payerReference: booking.riderId,
      merchantInvoiceNumber: `RM-${booking.id}`,
      callbackURL: CALLBACK_URL,
    });

    await prisma.payment.upsert({
      where: { bookingId: booking.id },
      create: { bookingId: booking.id, amount: SERVICE_FEE_BDT, method: "bkash_sandbox", status: "pending", bkashPaymentId: paymentID },
      update: { amount: SERVICE_FEE_BDT, method: "bkash_sandbox", status: "pending", bkashPaymentId: paymentID, bkashTrxId: null, reference: null, paidAt: null },
    });

    res.json({ bkashURL, sandbox: isSandbox() });
  } catch (err) {
    if (err instanceof BkashError) return res.status(502).json({ error: "bKash isn't reachable right now — try again in a moment." });
    throw err;
  }
});

// bKash redirects the payer's browser here after they complete (or abandon)
// checkout — this is opened outside the app (system/in-app browser), so it serves a
// plain HTML page for a human, not JSON. The app itself learns the outcome by
// polling GET /booking/:bookingId.
router.get("/bkash/callback", async (req, res) => {
  const paymentID = typeof req.query.paymentID === "string" ? req.query.paymentID : null;
  const status = typeof req.query.status === "string" ? req.query.status : null;

  const page = (title: string, body: string) => `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} — RideMate</title>
<style>body{font-family:system-ui,sans-serif;background:#f8fafc;color:#111827;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0;padding:24px;text-align:center}
.card{max-width:360px}h1{font-size:20px;margin-bottom:8px}p{color:#64748b;font-size:14px}</style>
</head><body><div class="card"><h1>${title}</h1><p>${body}</p></div></body></html>`;

  if (!paymentID) {
    return res.status(400).send(page("Something went wrong", "This payment link is missing information. You can close this and return to RideMate."));
  }

  const payment = await prisma.payment.findFirst({ where: { bkashPaymentId: paymentID } });
  if (!payment) {
    return res.status(404).send(page("Payment not found", "You can close this and return to RideMate."));
  }

  if (status !== "success") {
    await prisma.payment.update({
      where: { id: payment.id },
      data: { status: status === "cancel" ? "cancelled" : "failed" },
    });
    return res.send(page(status === "cancel" ? "Payment cancelled" : "Payment failed", "You can close this and return to RideMate to try again."));
  }

  try {
    const result = await executePayment(paymentID);
    await prisma.payment.update({
      where: { id: payment.id },
      data:
        result.status === "paid"
          ? { status: "paid", bkashTrxId: result.trxID, paidAt: new Date() }
          : { status: "failed" },
    });
    if (result.status === "paid") {
      return res.send(page("Payment successful", "Your RideMate service fee is paid. You can close this and return to the app."));
    }
    return res.send(page("Payment failed", result.statusMessage || "You can close this and return to RideMate to try again."));
  } catch {
    await prisma.payment.update({ where: { id: payment.id }, data: { status: "failed" } });
    return res.status(502).send(page("Something went wrong", "You can close this and return to RideMate to try again."));
  }
});

const MANUAL_METHODS = new Set(["manual_bkash", "manual_nagad"]);
const MAX_REFERENCE_LENGTH = 100;

router.post("/:bookingId/manual", requireAuth, async (req, res) => {
  const { method, reference } = req.body ?? {};
  if (typeof method !== "string" || !MANUAL_METHODS.has(method)) {
    return res.status(400).json({ error: "method must be manual_bkash or manual_nagad." });
  }
  const trimmedRef = typeof reference === "string" ? reference.trim() : "";
  if (!trimmedRef || trimmedRef.length > MAX_REFERENCE_LENGTH) {
    return res.status(400).json({ error: "Enter the transaction ID from your bKash/Nagad app." });
  }

  const booking = await loadOwnedBooking(req.params.bookingId, req.user!.sub);
  if (!booking) return res.status(404).json({ error: "Booking not found." });
  if (booking.status !== "confirmed") return res.status(409).json({ error: "This booking is no longer active." });
  if (booking.payment?.status === "paid") return res.status(409).json({ error: "The service fee for this booking is already paid." });

  const payment = await prisma.payment.upsert({
    where: { bookingId: booking.id },
    create: { bookingId: booking.id, amount: SERVICE_FEE_BDT, method, status: "pending", reference: trimmedRef },
    update: { amount: SERVICE_FEE_BDT, method, status: "pending", reference: trimmedRef, bkashPaymentId: null, bkashTrxId: null, paidAt: null },
  });

  res.status(201).json({ payment: serializePayment(payment) });
});

export default router;
