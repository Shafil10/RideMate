// Demo data for presenting RideMate: drivers, passengers, upcoming rides and the
// history the AI features need (ratings for trust badges, past trips for "Your
// usual trip now", a booked ride with two passengers for the AI stop order).
//
//   npm run seed:demo            (uses DATABASE_URL from .env)
//
// Safe to re-run: it first deletes every account on the demo email domain (and,
// through cascades, everything they own), then recreates it all relative to the
// current time. Run it shortly before a demo so "today's" rides are still ahead.
// Real users are never touched.
import bcrypt from "bcryptjs";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

const DOMAIN = "ridemate.example"; // reserved domain: can't belong to a real person
const PASSWORD = "demo1234";
const UNI = "North South University";

// ---------- places (lat, lng) ----------
type P = { lat: number; lng: number };
const NSU: P = { lat: 23.8151, lng: 90.4255 };
const DHANMONDI: P = { lat: 23.755, lng: 90.374 };
const MIRPUR: P = { lat: 23.8069, lng: 90.3687 };
const UTTARA: P = { lat: 23.8687, lng: 90.399 };
const MOHAMMADPUR: P = { lat: 23.7662, lng: 90.3589 };

const M_PER_DEG_LAT = 111_000;
const M_PER_DEG_LNG = 111_000 * Math.cos((23.8 * Math.PI) / 180);

const lerp = (a: P, b: P, t: number): P => ({ lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t });
// Shift a point sideways from the line a->b by `m` metres (positive = left).
function sideways(p: P, a: P, b: P, m: number): P {
  const dy = (b.lat - a.lat) * M_PER_DEG_LAT;
  const dx = (b.lng - a.lng) * M_PER_DEG_LNG;
  const len = Math.hypot(dx, dy);
  return { lat: p.lat + ((dx / len) * m) / M_PER_DEG_LAT, lng: p.lng + ((-dy / len) * m) / M_PER_DEG_LNG };
}

// A driver's route that passes `offsetM` metres from the passenger's straight line
// from -> to, starting `before` (fraction of the trip) earlier and ending `after` later.
function routeVia(from: P, to: P, offsetM: number, before = 0, after = 0) {
  const start = sideways(lerp(from, to, -before), from, to, offsetM);
  const end = sideways(lerp(from, to, 1 + after), from, to, offsetM);
  return { start, end };
}

// ---------- time (Asia/Dhaka, UTC+6) ----------
const now = new Date();
const DHAKA_MS = 6 * 3600_000;
// Date at a Dhaka wall-clock time, `dayOffset` days from today.
function dhaka(dayOffset: number, hour: number, minute = 0): Date {
  const local = new Date(now.getTime() + DHAKA_MS);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + dayOffset, hour, minute) - DHAKA_MS);
}
const inMinutes = (m: number) => new Date(now.getTime() + m * 60_000);
const dhakaWeekday = (d: Date) => new Date(d.getTime() + DHAKA_MS).getUTCDay(); // 5 = Fri, 6 = Sat
const isWeekend = (d: Date) => dhakaWeekday(d) === 5 || dhakaWeekday(d) === 6;

// ---------- people ----------
const DRIVERS = [
  { key: "rahim", email: `driver@${DOMAIN}`, name: "Rahim Uddin", car: ["Toyota", "Axio", "White", "DHAKA METRO GA 11-2345", 4], fare: 100 },
  { key: "nadia", email: `nadia@${DOMAIN}`, name: "Nadia Islam", car: ["Honda", "Grace", "Silver", "DHAKA METRO GA 13-7781", 4], fare: 110 },
  { key: "tanvir", email: `tanvir@${DOMAIN}`, name: "Tanvir Hasan", car: ["Toyota", "Premio", "Black", "DHAKA METRO KHA 12-4410", 3], fare: 90 },
  { key: "farhana", email: `farhana@${DOMAIN}`, name: "Farhana Akter", car: ["Suzuki", "Swift", "Red", "DHAKA METRO GA 27-0915", 3], fare: 120 },
  { key: "kamal", email: `kamal@${DOMAIN}`, name: "Kamal Hossain", car: ["Toyota", "Corolla", "Blue", "DHAKA METRO GA 09-3302", 4], fare: 150 },
] as const;
const PASSENGERS = [
  { key: "ayesha", email: `passenger@${DOMAIN}`, name: "Ayesha Rahman" },
  { key: "imran", email: `imran@${DOMAIN}`, name: "Imran Khan" },
  { key: "sumaiya", email: `sumaiya@${DOMAIN}`, name: "Sumaiya Chowdhury" },
  { key: "arif", email: `arif@${DOMAIN}`, name: "Arif Mahmud" },
  { key: "labiba", email: `labiba@${DOMAIN}`, name: "Labiba Sultana" },
  { key: "newbie", email: `newstudent@${DOMAIN}`, name: "Sakib Ahmed" }, // no car: for the "switch to driver" demo
] as const;

async function main() {
  const removed = await prisma.user.deleteMany({ where: { email: { endsWith: `@${DOMAIN}` } } });
  console.log(`Removed ${removed.count} old demo accounts.`);

  const passwordHash = await bcrypt.hash(PASSWORD, 10);
  const id: Record<string, string> = {};
  let phone = 0;
  // 010 is not a Bangladeshi operator prefix, so "Phone call" can never ring a real person.
  const fakePhone = () => `0100000${String(++phone).padStart(4, "0")}`;

  for (const d of DRIVERS) {
    const [make, model, color, plate, seats] = d.car;
    const u = await prisma.user.create({
      data: {
        name: d.name, email: d.email, passwordHash, university: UNI, phoneNumber: fakePhone(), defaultRole: "driver",
        vehicleMake: make, vehicleModel: model, vehicleColor: color, vehiclePlate: plate, vehicleSeats: seats,
      },
    });
    id[d.key] = u.id;
  }
  for (const p of PASSENGERS) {
    const u = await prisma.user.create({
      data: { name: p.name, email: p.email, passwordHash, university: UNI, phoneNumber: fakePhone(), defaultRole: "passenger" },
    });
    id[p.key] = u.id;
  }

  const driverOf = (k: string) => DRIVERS.find((d) => d.key === k)!;

  async function ride(o: {
    driver: string; from: string; to: string; start: P; end: P; at: Date; seats?: number; fare?: number;
    status?: "scheduled" | "completed" | "cancelled"; type?: "student-driver" | "shared-taxi";
  }) {
    const d = driverOf(o.driver);
    const status = o.status ?? "scheduled";
    return prisma.ride.create({
      data: {
        type: o.type ?? "student-driver",
        origin: o.from, originLat: o.start.lat, originLng: o.start.lng,
        destination: o.to, destLat: o.end.lat, destLng: o.end.lng,
        university: UNI, departureTime: o.at,
        seatsTotal: o.seats ?? (d.car[4] as number), farePerSeat: o.fare ?? d.fare, status,
        startedAt: status === "completed" ? o.at : null,
        endedAt: status === "completed" ? new Date(o.at.getTime() + 40 * 60_000) : null,
        driverId: id[o.driver],
      },
    });
  }

  async function book(rideId: string, rider: string, pickup: [string, P], dropoff: [string, P], fare: number, createdAt?: Date) {
    const b = await prisma.booking.create({
      data: {
        rideId, riderId: id[rider],
        pickupPoint: pickup[0], pickupLat: pickup[1].lat, pickupLng: pickup[1].lng,
        dropoffPoint: dropoff[0], dropoffLat: dropoff[1].lat, dropoffLng: dropoff[1].lng,
        fare, ...(createdAt ? { createdAt } : {}),
      },
    });
    await prisma.ride.update({ where: { id: rideId }, data: { seatsTaken: { increment: 1 } } });
    return b;
  }

  // =====================================================================
  // 1. History: past completed rides, ratings and payments.
  // =====================================================================
  const DHAN_LABEL: [string, P] = ["Dhanmondi 27, Satmasjid Road", DHANMONDI];
  const NSU_LABEL: [string, P] = ["North South University, Bashundhara", NSU];

  // Ayesha's commute (for the decision tree): mornings and middays to NSU,
  // evenings and nights back to Dhanmondi, on weekdays and weekends.
  const pattern: { hour: number; minute: number; toNsu: boolean }[] = [
    { hour: 8, minute: 0, toNsu: true },
    { hour: 12, minute: 30, toNsu: true },
    { hour: 17, minute: 30, toNsu: false },
    { hour: 21, minute: 0, toNsu: false },
  ];
  const historyDrivers = ["rahim", "nadia", "rahim", "nadia", "rahim", "nadia", "tanvir"];
  let n = 0;
  let lastAyeshaBooking: { bookingId: string; rideId: string; driver: string } | null = null;
  for (let day = -28; day <= -1; day++) {
    for (const slot of pattern) {
      const at = dhaka(day, slot.hour, slot.minute);
      const weekend = isWeekend(at);
      // Fewer trips on weekends and at night, like a real student.
      if (weekend && slot.hour !== 12 && slot.hour !== 17) continue;
      if (slot.hour === 21 && day % 3 !== 0) continue;
      if (slot.hour === 12 && day % 2 !== 0) continue;
      const driver = historyDrivers[n++ % historyDrivers.length];
      const r = slot.toNsu
        ? await ride({ driver, from: "Dhanmondi 27", to: "North South University", ...routeVia(DHANMONDI, NSU, 40), at, status: "completed" })
        : await ride({ driver, from: "North South University", to: "Dhanmondi 27", ...routeVia(NSU, DHANMONDI, 40), at, status: "completed" });
      const fare = driverOf(driver).fare;
      const b = slot.toNsu
        ? await book(r.id, "ayesha", DHAN_LABEL, NSU_LABEL, fare, new Date(at.getTime() - 3600_000))
        : await book(r.id, "ayesha", NSU_LABEL, DHAN_LABEL, fare, new Date(at.getTime() - 3600_000));
      lastAyeshaBooking = { bookingId: b.id, rideId: r.id, driver };
      // Paid service fee and a rating on most past trips (not the latest, so the
      // demo can show "Rate your past rides" and paying the fee).
      if (day < -1) {
        await prisma.payment.create({ data: { bookingId: b.id, amount: 10, method: "bkash", status: "paid", paidAt: at, bkashTrxId: `DEMO${n}` } });
        if (n % 2 === 0) {
          // Tanvir: decent but mixed reviews, so he lands on "Good standing".
          const score = driver === "tanvir" ? (n % 3 === 0 ? 3 : 4) : n % 5 === 0 ? 4 : 5;
          await prisma.rating.create({ data: { rideId: r.id, raterId: id.ayesha, ratedId: id[driver], score } });
        }
      }
    }
  }

  // Other passengers' past rides: more ratings for the trust badges.
  const others = ["imran", "sumaiya", "arif", "labiba"];
  const pastFor = async (driver: string, count: number, scores: number[]) => {
    for (let i = 0; i < count; i++) {
      const at = dhaka(-2 - i * 2, 9, 15);
      const r = await ride({ driver, from: "Mirpur 10", to: "North South University", ...routeVia(MIRPUR, NSU, 30), at, status: "completed" });
      const rider = others[i % others.length];
      await book(r.id, rider, ["Mirpur 10 roundabout", MIRPUR], NSU_LABEL, driverOf(driver).fare);
      if (i < scores.length) await prisma.rating.create({ data: { rideId: r.id, raterId: id[rider], ratedId: id[driver], score: scores[i] } });
    }
  };
  await pastFor("rahim", 6, [5, 5, 4, 5, 5, 5]); // Trusted driver
  await pastFor("nadia", 5, [5, 4, 5, 5]); // Trusted driver
  await pastFor("kamal", 4, [2, 3, 2, 2]); // Use caution: low ratings...
  for (let i = 0; i < 6; i++) {
    // ...and many cancelled rides.
    await ride({ driver: "kamal", from: "Uttara Sector 7", to: "North South University", ...routeVia(UTTARA, NSU, 30), at: dhaka(-3 - i * 3, 8, 0), status: "cancelled" });
  }
  // Tanvir: a couple of cancellations as well, so he lands on "Good standing".
  for (let i = 0; i < 2; i++) {
    await ride({ driver: "tanvir", from: "Mirpur 10", to: "North South University", ...routeVia(MIRPUR, NSU, 30), at: dhaka(-5 - i * 7, 8, 30), status: "cancelled" });
  }
  // Farhana is new: no history, so no badge yet.

  // =====================================================================
  // 2. The driver demo ride: Rahim, leaving soon, two passengers booked.
  //    Booked in an awkward order so the AI stop order clearly saves km.
  // =====================================================================
  const demoRide = await ride({
    driver: "rahim", from: "Dhanmondi 27", to: "North South University", ...routeVia(DHANMONDI, NSU, 0), at: inMinutes(75),
  });
  const along = (t: number, m: number) => sideways(lerp(DHANMONDI, NSU, t), DHANMONDI, NSU, m);
  await book(demoRide.id, "sumaiya", ["Mohakhali Bus Terminal", along(0.55, 60)], ["Kuril Bishwa Road", along(0.8, -50)], 70, inMinutes(-120));
  await book(demoRide.id, "imran", ["Tejgaon, Satrasta", along(0.3, -40)], ["Jamuna Future Park gate", along(0.92, 40)], 90, inMinutes(-90));
  const chat = [
    ["imran", "rahim", "Assalamu alaikum bhai, I'll be at the Satrasta crossing near the petrol pump."],
    ["rahim", "imran", "Okay, white Axio. I'll call when I'm close."],
    ["imran", "rahim", "Thanks! Please message if you're running late."],
  ];
  for (let i = 0; i < chat.length; i++) {
    const [from, to, body] = chat[i];
    await prisma.message.create({
      data: { rideId: demoRide.id, senderId: id[from], recipientId: id[to], body, createdAt: inMinutes(-30 + i * 4), readAt: i < 2 ? inMinutes(-20) : null },
    });
  }

  // =====================================================================
  // 3. Upcoming rides passengers can search for.
  // =====================================================================
  const toNsuDrivers = [
    { driver: "nadia", offset: 60, before: 0.05 },
    { driver: "tanvir", offset: 120, before: 0.1 },
    { driver: "farhana", offset: 20, before: 0 },
    { driver: "kamal", offset: 170, before: 0.08 },
  ];
  let upcoming = 1; // the demo ride
  // Later today: a few each way, starting soon.
  for (const [i, d] of toNsuDrivers.entries()) {
    await ride({ driver: d.driver, from: "Dhanmondi 27", to: "North South University", ...routeVia(DHANMONDI, NSU, d.offset, d.before, 0.02), at: inMinutes(35 + i * 45) });
    await ride({ driver: d.driver, from: "North South University", to: "Dhanmondi 27", ...routeVia(NSU, DHANMONDI, d.offset, 0, d.before), at: inMinutes(60 + i * 50) });
    upcoming += 2;
  }
  // The next 7 days: morning rides to NSU, evening rides back, and other routes.
  const routes: [string, P][] = [["Mirpur 10", MIRPUR], ["Uttara Sector 7", UTTARA], ["Mohammadpur Town Hall", MOHAMMADPUR]];
  for (let day = 1; day <= 7; day++) {
    for (const [i, d] of [{ driver: "rahim", offset: 0, before: 0 }, ...toNsuDrivers].entries()) {
      const at = dhaka(day, 7, 30 + i * 20);
      await ride({ driver: d.driver, from: "Dhanmondi 27", to: "North South University", ...routeVia(DHANMONDI, NSU, d.offset, d.before, 0.02), at });
      if (i % 2 === 0) {
        await ride({ driver: d.driver, from: "North South University", to: "Dhanmondi 27", ...routeVia(NSU, DHANMONDI, d.offset, 0, d.before), at: dhaka(day, 17, i * 15) });
        upcoming++;
      }
      upcoming++;
    }
    const [label, place] = routes[day % routes.length];
    await ride({ driver: day % 2 ? "nadia" : "tanvir", from: label, to: "North South University", ...routeVia(place, NSU, 30), at: dhaka(day, 8, 15) });
    upcoming++;
  }
  // A shared taxi organised by a passenger-type ride.
  await ride({ driver: "farhana", type: "shared-taxi", from: "Mirpur 10", to: "North South University", ...routeVia(MIRPUR, NSU, 0), at: dhaka(1, 8, 45), seats: 3, fare: 80 });
  upcoming++;

  // =====================================================================
  // 4. A pending fare offer for Rahim, and an open ride pool on his route.
  // =====================================================================
  const tomorrowRahim = await prisma.ride.findFirst({ where: { driverId: id.rahim, status: "scheduled", departureTime: { gt: dhaka(1, 0) } }, orderBy: { departureTime: "asc" } });
  if (tomorrowRahim) {
    await prisma.fareOffer.create({
      data: {
        rideId: tomorrowRahim.id, riderId: id.labiba, amount: 80,
        pickupPoint: "Dhanmondi 27, Satmasjid Road", pickupLat: DHANMONDI.lat, pickupLng: DHANMONDI.lng,
        dropoffPoint: "North South University, Bashundhara", dropoffLat: NSU.lat, dropoffLng: NSU.lng,
      },
    });
  }
  const poolFrom = along(0.3, 30);
  const poolTo = along(0.92, -30);
  await prisma.rideRequest.create({
    data: {
      origin: "Tejgaon, Satrasta", originLat: poolFrom.lat, originLng: poolFrom.lng,
      destination: "Jamuna Future Park", destLat: poolTo.lat, destLng: poolTo.lng,
      university: UNI, desiredTime: dhaka(1, 8, 30), initiatorId: id.arif,
      participants: {
        create: [
          { riderId: id.arif, pickupPoint: "Tejgaon, Satrasta", pickupLat: poolFrom.lat, pickupLng: poolFrom.lng, dropoffPoint: "Jamuna Future Park", dropoffLat: poolTo.lat, dropoffLng: poolTo.lng },
          { riderId: id.labiba, pickupPoint: "Mohakhali Bus Terminal", pickupLat: along(0.55, 20).lat, pickupLng: along(0.55, 20).lng, dropoffPoint: "Jamuna Future Park", dropoffLat: poolTo.lat, dropoffLng: poolTo.lng },
        ],
      },
    },
  });

  const counts = {
    users: await prisma.user.count({ where: { email: { endsWith: `@${DOMAIN}` } } }),
    upcomingRides: upcoming,
    completedRides: await prisma.ride.count({ where: { driver: { email: { endsWith: `@${DOMAIN}` } }, status: "completed" } }),
    ratings: await prisma.rating.count({ where: { rated: { email: { endsWith: `@${DOMAIN}` } } } }),
  };
  console.log("Demo data ready:", counts);
  console.log(`Demo ride (driver@${DOMAIN}) departs at ${demoRide.departureTime.toISOString()} (${Math.round((demoRide.departureTime.getTime() - Date.now()) / 60000)} min from now).`);
  console.log(`Log in with any demo account and password "${PASSWORD}". Last Ayesha booking left unrated/unpaid: ${lastAyeshaBooking?.bookingId}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
