import { prisma } from "../prisma.js";

export interface Connection {
  ride: { id: string; driverId: string; origin: string; destination: string; departureTime: Date };
  other: { id: string; name: string; phoneNumber: string | null };
}

// Verifies the caller is actually allowed to reach `otherUserId` about `rideId` —
// either the caller is the ride's driver and otherUserId is a rider with a
// confirmed booking on it, or the caller is that rider and otherUserId is the
// driver. Returns null otherwise, so a message thread or a call can never be
// opened between two people who were never actually matched on this ride.
// Shared by messages and calls so the two can't drift apart on who may contact whom.
export async function getConnection(
  rideId: string,
  callerId: string,
  otherUserId: string,
): Promise<Connection | null> {
  const ride = await prisma.ride.findUnique({
    where: { id: rideId },
    select: {
      id: true,
      driverId: true,
      origin: true,
      destination: true,
      departureTime: true,
    },
  });
  if (!ride) return null;

  let riderId: string;
  if (ride.driverId === callerId) riderId = otherUserId;
  else if (ride.driverId === otherUserId) riderId = callerId;
  else return null;

  const booking = await prisma.booking.findFirst({
    where: { rideId, riderId, status: "confirmed" },
    select: { id: true },
  });
  if (!booking) return null;

  const other = await prisma.user.findUnique({
    where: { id: otherUserId },
    select: { id: true, name: true, phoneNumber: true },
  });
  if (!other) return null;

  return { ride, other };
}
