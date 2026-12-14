import { prisma } from "../prisma.js";

export const MAX_VEHICLE_SEATS = 8;

export type VehicleFields = {
  vehicleMake: string;
  vehicleModel: string;
  vehicleColor: string;
  vehiclePlate: string;
  vehicleSeats: number;
};

// Checks a driver's car details. Every field is required (blank or whitespace-only
// doesn't count), and seats must be a whole number a real car could have.
export function parseVehicle(v: unknown): { ok: true; fields: VehicleFields } | { ok: false; error: string } {
  const missing = "Vehicle make, model, color, plate, and seats are required for drivers.";
  if (!v || typeof v !== "object") return { ok: false, error: missing };
  const o = v as Record<string, unknown>;
  const text = (x: unknown) => (typeof x === "string" || typeof x === "number" ? String(x).trim().replace(/\s+/g, " ") : "");
  const make = text(o.make);
  const model = text(o.model);
  const color = text(o.color);
  const plate = text(o.plate).toUpperCase();
  if (!make || !model || !color || !plate || o.seats === undefined || o.seats === null || o.seats === "") {
    return { ok: false, error: missing };
  }
  if ([make, model, color].some((s) => s.length > 40)) {
    return { ok: false, error: "Vehicle make, model and color must be 40 characters or fewer." };
  }
  if (plate.length < 3 || plate.length > 20 || !/^[\p{L}\p{N} -]+$/u.test(plate)) {
    return { ok: false, error: "Enter the license plate as written on the car, e.g. DHA-1234." };
  }
  const seats = Number(o.seats);
  if (!Number.isInteger(seats) || seats < 1 || seats > MAX_VEHICLE_SEATS) {
    return { ok: false, error: `Seats must be a whole number from 1 to ${MAX_VEHICLE_SEATS}.` };
  }
  return { ok: true, fields: { vehicleMake: make, vehicleModel: model, vehicleColor: color, vehiclePlate: plate, vehicleSeats: seats } };
}

export const hasVehicle = (u: { vehiclePlate: string | null; vehicleSeats: number | null }) =>
  Boolean(u.vehiclePlate && u.vehicleSeats);

// Rule for driving your own car on a ride: a registered vehicle, and no more seats
// offered than it has. Returns the error to show, or null when it's fine. (A shared
// taxi is booked by its organiser, so it has no personal vehicle to check.)
export async function driverVehicleProblem(userId: string, seatsOffered: number) {
  const me = await prisma.user.findUnique({ where: { id: userId }, select: { vehiclePlate: true, vehicleSeats: true } });
  if (!me || !hasVehicle(me)) {
    return { error: "Add your vehicle details in Profile before offering a ride.", code: "VEHICLE_REQUIRED" };
  }
  if (seatsOffered > me.vehicleSeats!) {
    return { error: `Your car has ${me.vehicleSeats} passenger seat${me.vehicleSeats === 1 ? "" : "s"}, so you can offer at most that many.` };
  }
  return null;
}
