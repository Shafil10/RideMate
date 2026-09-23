import { Router } from "express";
import { prisma } from "../prisma.js";
import { requireAuth } from "../middleware/auth.js";
import { BookingError, createBooking } from "../lib/booking.js";
import { notify, notifyMany } from "../lib/push.js";
import { computeSegmentFare } from "./rides.js";

// Fare offers, inDrive-style. A rider names their own price for a seat; the driver
// accepts, declines or counters, and a counter goes back to the rider to accept or
// decline. Whichever side says yes, the offer becomes an ordinary confirmed booking
// at the agreed fare — through the same seat-safe path as a regular join.
const router = Router();

const MIN_OFFER = 10;
const MAX_OFFER = 10_000;
// Decided offers stay visible to the rider for a while so they can see the outcome.
const RECENT_MS = 2 * 24 * 60 * 60 * 1000;

const taka = (n: number) => `৳${n}`;

function validAmount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= MIN_OFFER && value <= MAX_OFFER;
}

type OfferWithRelations = Awaited<ReturnType<typeof loadOffer>>;

function loadOffer(id: string) {
  return prisma.fareOffer.findUnique({
    where: { id },
    include: {
      ride: {
        select: {
          id: true, driverId: true, status: true, origin: true, destination: true, departureTime: true,
          farePerSeat: true, originLat: true, originLng: true, destLat: true, destLng: true,
          driver: { select: { name: true } },
        },
      },
      rider: { select: { id: true, name: true, university: true } },
    },
  });
}

function serialize(offer: NonNullable<OfferWithRelations>) {
  const listedFare =
    computeSegmentFare(
      offer.ride,
      { lat: offer.pickupLat, lng: offer.pickupLng },
      offer.dropoffLat !== null || offer.dropoffPoint ? { lat: offer.dropoffLat, lng: offer.dropoffLng } : null,
    ) ?? offer.ride.farePerSeat;

  return {
    id: offer.id,
    rideId: offer.rideId,
    status: offer.status,
    amount: offer.amount,
    counterAmount: offer.counterAmount,
    listedFare,
    pickupPoint: offer.pickupPoint,
    dropoffPoint: offer.dropoffPoint,
    createdAt: offer.createdAt.toISOString(),
    updatedAt: offer.updatedAt.toISOString(),
    rider: { id: offer.rider.id, name: offer.rider.name, university: offer.rider.university },
    ride: {
      origin: offer.ride.origin,
      destination: offer.ride.destination,
      departureTime: offer.ride.departureTime.toISOString(),
      driverId: offer.ride.driverId,
      driverName: offer.ride.driver.name,
      farePerSeat: offer.ride.farePerSeat,
    },
  };
}

router.post("/", requireAuth, async (req, res) => {
  const riderId = req.user!.sub;
  const { rideId, amount, pickupPoint, pickupLat, pickupLng, dropoffPoint, dropoffLat, dropoffLng } = req.body ?? {};

  if (typeof rideId !== "string" || !rideId) return res.status(400).json({ error: "A ride is required." });
  if (!validAmount(amount)) {
    return res.status(400).json({ error: `Offer a whole amount between ${taka(MIN_OFFER)} and ${taka(MAX_OFFER)}.` });
  }
  if (typeof pickupPoint !== "string" || !pickupPoint.trim()) {
    return res.status(400).json({ error: "A pickup point on the ride's route is required." });
  }

  const ride = await prisma.ride.findUnique({ where: { id: rideId } });
  if (!ride) return res.status(404).json({ error: "Ride not found." });
  if (ride.driverId === riderId) return res.status(400).json({ error: "You can't make an offer on your own ride." });
  if (ride.status !== "scheduled") return res.status(409).json({ error: "This ride is no longer open for booking." });
  if (ride.seatsTaken >= ride.seatsTotal) return res.status(409).json({ error: "This ride is already full." });

  const booked = await prisma.booking.findFirst({
    where: { rideId, riderId, status: "confirmed" },
    select: { id: true },
  });
  if (booked) return res.status(409).json({ error: "You already have a booking on this ride." });

  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  const hasDropoff = typeof dropoffPoint === "string" && dropoffPoint.trim() !== "";

  // A new offer replaces the rider's earlier open one on this ride, rather than
  // leaving the driver with a stack of stale prices to sort through.
  const [, offer] = await prisma.$transaction([
    prisma.fareOffer.updateMany({
      where: { rideId, riderId, status: { in: ["pending", "countered"] } },
      data: { status: "withdrawn" },
    }),
    prisma.fareOffer.create({
      data: {
        rideId,
        riderId,
        amount,
        pickupPoint: pickupPoint.trim(),
        pickupLat: num(pickupLat),
        pickupLng: num(pickupLng),
        dropoffPoint: hasDropoff ? dropoffPoint.trim() : null,
        dropoffLat: hasDropoff ? num(dropoffLat) : null,
        dropoffLng: hasDropoff ? num(dropoffLng) : null,
      },
    }),
  ]);

  const full = (await loadOffer(offer.id))!;
  const data = serialize(full);

  notify(ride.driverId, {
    title: `Fare offer: ${taka(amount)}`,
    body: `${req.user!.name} offered ${taka(amount)} for a seat on ${ride.origin} to ${ride.destination} (listed ${taka(data.listedFare)}).`,
    data: { type: "offer", rideId },
  });

  res.status(201).json({ offer: data });
});

// The rider's own offers — open ones, plus anything decided in the last couple of days.
router.get("/mine", requireAuth, async (req, res) => {
  const riderId = req.user!.sub;
  const since = new Date(Date.now() - RECENT_MS);
  const rows = await prisma.fareOffer.findMany({
    where: {
      riderId,
      OR: [{ status: { in: ["pending", "countered"] } }, { updatedAt: { gte: since }, status: { not: "withdrawn" } }],
    },
    orderBy: { updatedAt: "desc" },
    select: { id: true },
  });
  const offers = (await Promise.all(rows.map((r) => loadOffer(r.id)))).filter((o) => o !== null);
  res.json({ offers: offers.map((o) => serialize(o!)) });
});

// Offers waiting on the driver, across their upcoming rides (countered ones are
// waiting on the rider, so they're shown too but flagged by status).
router.get("/incoming", requireAuth, async (req, res) => {
  const driverId = req.user!.sub;
  const rows = await prisma.fareOffer.findMany({
    where: { status: { in: ["pending", "countered"] }, ride: { driverId, status: "scheduled" } },
    orderBy: { createdAt: "asc" },
    select: { id: true },
  });
  const offers = (await Promise.all(rows.map((r) => loadOffer(r.id)))).filter((o) => o !== null);
  res.json({ offers: offers.map((o) => serialize(o!)) });
});

async function bookAt(offer: NonNullable<OfferWithRelations>, fare: number) {
  return createBooking({
    rideId: offer.rideId,
    riderId: offer.riderId,
    pickupPoint: offer.pickupPoint,
    pickupLat: offer.pickupLat,
    pickupLng: offer.pickupLng,
    dropoffPoint: offer.dropoffPoint,
    dropoffLat: offer.dropoffLat,
    dropoffLng: offer.dropoffLng,
    fare: () => fare,
  });
}

// Accepting is done by whoever the offer is currently waiting on: the driver for a
// "pending" offer, the rider for a "countered" one.
router.post("/:id/accept", requireAuth, async (req, res) => {
  const userId = req.user!.sub;
  const offer = await loadOffer(req.params.id);
  if (!offer) return res.status(404).json({ error: "Offer not found." });

  const byDriver = offer.ride.driverId === userId && offer.status === "pending";
  const byRider = offer.riderId === userId && offer.status === "countered";
  if (!byDriver && !byRider) {
    const involved = offer.ride.driverId === userId || offer.riderId === userId;
    return res
      .status(involved ? 409 : 404)
      .json({ error: involved ? "This offer isn't waiting on you." : "Offer not found." });
  }

  const fare = byRider ? offer.counterAmount! : offer.amount;

  // Claim the offer first (only one accept can win), book, and put it back if the
  // booking can't happen — e.g. the last seat just went to someone else.
  const claimed = await prisma.fareOffer.updateMany({
    where: { id: offer.id, status: offer.status },
    data: { status: "accepted" },
  });
  if (claimed.count === 0) return res.status(409).json({ error: "This offer was just updated — refresh and try again." });

  try {
    const { ride } = await bookAt(offer, fare);

    notify(byDriver ? offer.riderId : offer.ride.driverId, {
      title: byDriver ? "Offer accepted" : "Counter-offer accepted",
      body: byDriver
        ? `${offer.ride.driver.name} accepted your ${taka(fare)} offer — your seat is booked.`
        : `${offer.rider.name} accepted your ${taka(fare)} counter-offer and is booked on the ride.`,
      data: { type: byDriver ? "offer" : "booking", rideId: offer.rideId },
    });

    // The last seat is gone: close out every other open offer on the ride.
    if (ride.seatsTaken >= ride.seatsTotal) {
      const others = await prisma.fareOffer.findMany({
        where: { rideId: offer.rideId, status: { in: ["pending", "countered"] } },
        select: { riderId: true },
      });
      await prisma.fareOffer.updateMany({
        where: { rideId: offer.rideId, status: { in: ["pending", "countered"] } },
        data: { status: "declined" },
      });
      notifyMany(
        others.map((o) => o.riderId),
        {
          title: "Ride is full",
          body: `${offer.ride.origin} to ${offer.ride.destination} filled up, so your offer was closed.`,
          data: { type: "offer", rideId: offer.rideId },
        },
      );
    }

    res.json({ offer: serialize((await loadOffer(offer.id))!), fare });
  } catch (err) {
    await prisma.fareOffer.updateMany({ where: { id: offer.id, status: "accepted" }, data: { status: offer.status } });
    if (err instanceof BookingError) return res.status(err.status).json({ error: err.message });
    throw err;
  }
});

router.post("/:id/decline", requireAuth, async (req, res) => {
  const userId = req.user!.sub;
  const offer = await loadOffer(req.params.id);
  if (!offer) return res.status(404).json({ error: "Offer not found." });

  const byDriver = offer.ride.driverId === userId && offer.status === "pending";
  const byRider = offer.riderId === userId && offer.status === "countered";
  if (!byDriver && !byRider) {
    const involved = offer.ride.driverId === userId || offer.riderId === userId;
    return res
      .status(involved ? 409 : 404)
      .json({ error: involved ? "This offer isn't waiting on you." : "Offer not found." });
  }

  await prisma.fareOffer.update({ where: { id: offer.id }, data: { status: "declined" } });

  notify(byDriver ? offer.riderId : offer.ride.driverId, {
    title: byDriver ? "Offer declined" : "Counter-offer declined",
    body: byDriver
      ? `${offer.ride.driver.name} declined your ${taka(offer.amount)} offer. You can still book at the listed fare.`
      : `${offer.rider.name} declined your ${taka(offer.counterAmount!)} counter-offer.`,
    data: { type: "offer", rideId: offer.rideId },
  });

  res.json({ offer: serialize((await loadOffer(offer.id))!) });
});

router.post("/:id/counter", requireAuth, async (req, res) => {
  const userId = req.user!.sub;
  const { amount } = req.body ?? {};
  if (!validAmount(amount)) {
    return res.status(400).json({ error: `Counter with a whole amount between ${taka(MIN_OFFER)} and ${taka(MAX_OFFER)}.` });
  }

  const offer = await loadOffer(req.params.id);
  if (!offer || offer.ride.driverId !== userId) return res.status(404).json({ error: "Offer not found." });
  if (offer.status !== "pending") return res.status(409).json({ error: "This offer isn't waiting on you." });
  if (amount === offer.amount) {
    return res.status(400).json({ error: "That's the same as their offer — accept it instead." });
  }

  await prisma.fareOffer.update({ where: { id: offer.id }, data: { status: "countered", counterAmount: amount } });

  notify(offer.riderId, {
    title: `Counter-offer: ${taka(amount)}`,
    body: `${offer.ride.driver.name} countered your ${taka(offer.amount)} offer with ${taka(amount)}. Tap to respond.`,
    data: { type: "offer", rideId: offer.rideId },
  });

  res.json({ offer: serialize((await loadOffer(offer.id))!) });
});

router.post("/:id/withdraw", requireAuth, async (req, res) => {
  const offer = await loadOffer(req.params.id);
  if (!offer || offer.riderId !== req.user!.sub) return res.status(404).json({ error: "Offer not found." });
  if (offer.status !== "pending" && offer.status !== "countered") {
    return res.status(409).json({ error: "This offer is already closed." });
  }

  await prisma.fareOffer.update({ where: { id: offer.id }, data: { status: "withdrawn" } });
  res.json({ offer: serialize((await loadOffer(offer.id))!) });
});

export default router;
