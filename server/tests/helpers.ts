import bcrypt from "bcryptjs";
import { prisma } from "../src/prisma.js";
import { signToken } from "../src/middleware/auth.js";

export const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

let counter = 0;

// Creates a user and returns a signed session for them. Emails carry a random
// suffix so parallel test files never collide.
export const TEST_VEHICLE = { vehicleMake: "Toyota", vehicleModel: "Axio", vehicleColor: "White", vehiclePlate: "DHA-1234", vehicleSeats: 4 };

export async function makeUser(label: string, extra: { phoneNumber?: string } & Partial<typeof TEST_VEHICLE> = {}) {
  const email = `vitest-${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${++counter}@nsu.edu.bd`;
  const passwordHash = await bcrypt.hash("testpass123", 4);
  const user = await prisma.user.create({
    data: { name: `${label} User`, email, passwordHash, university: "NSU", ...extra },
  });
  return {
    id: user.id,
    email,
    name: user.name,
    token: signToken({ sub: user.id, name: user.name, email: user.email, university: user.university }),
  };
}

export async function makeRide(driverId: string, overrides: Record<string, unknown> = {}) {
  return prisma.ride.create({
    data: {
      type: "student-driver",
      origin: "Dhanmondi",
      originLat: 23.7461,
      originLng: 90.3742,
      destination: "Bashundhara",
      destLat: 23.8103,
      destLng: 90.4215,
      university: "North South University",
      departureTime: new Date(Date.now() + 30 * 60_000),
      seatsTotal: 3,
      farePerSeat: 100,
      driverId,
      ...overrides,
    },
  });
}

export async function cleanupUsers(ids: string[]) {
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
}
