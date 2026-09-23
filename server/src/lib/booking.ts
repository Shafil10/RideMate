import { prisma } from "../prisma.js";

export const DRIVER_SELECT = {
  name: true,
  phoneNumber: true,
  vehicleMake: true,
  vehicleModel: true,
  vehicleColor: true,
  vehiclePlate: true,
  vehicleSeats: true,
} as const;

export class BookingError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export interface BookingInput {
  rideId: string;
  riderId: string;
  pickupPoint: string;
  pickupLat: number | null;
  pickupLng: number | null;
  dropoffPoint: string | null;
  dropoffLat: number | null;
  dropoffLng: number | null;
  // Computes the fare once the ride is loaded (and locked) — lets a caller pick
  // between the ride's segment fare and an agreed fare-offer amount.
  fare: (ride: {
    originLat: number | null;
    originLng: number | null;
    destLat: number | null;
    destLng: number | null;
    departureTime: Date;
    farePerSeat: number;
  }) => number | null;
}

// The one place a seat gets claimed. Locks the ride row for the duration, so two
// riders tapping "Join" on the last seat at the same instant are handled one after
// the other — the second sees the ride full — instead of both passing a stale
// "is there room?" read and overbooking it.
export async function createBooking(input: BookingInput) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "Ride" WHERE "id" = ${input.rideId} FOR UPDATE`;

    const ride = await tx.ride.findUnique({ where: { id: input.rideId } });
    if (!ride) throw new BookingError(404, "Ride not found.");
    if (ride.driverId === input.riderId) throw new BookingError(400, "You can't join a ride you're driving.");
    if (ride.status !== "scheduled") {
      throw new BookingError(409, "This ride is no longer open for booking.");
    }
    if (ride.seatsTaken >= ride.seatsTotal) throw new BookingError(409, "This ride is already full.");

    const existing = await tx.booking.findFirst({
      where: { rideId: ride.id, riderId: input.riderId, status: "confirmed" },
      select: { id: true },
    });
    if (existing) throw new BookingError(409, "You already have a booking on this ride.");

    const booking = await tx.booking.create({
      data: {
        rideId: ride.id,
        riderId: input.riderId,
        pickupPoint: input.pickupPoint,
        pickupLat: input.pickupLat,
        pickupLng: input.pickupLng,
        dropoffPoint: input.dropoffPoint,
        dropoffLat: input.dropoffLat,
        dropoffLng: input.dropoffLng,
        fare: input.fare(ride),
      },
    });
    const updated = await tx.ride.update({
      where: { id: ride.id },
      data: { seatsTaken: { increment: 1 } },
      include: { driver: { select: DRIVER_SELECT } },
    });
    return { booking, ride: updated };
  });
}
