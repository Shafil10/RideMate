import { Router } from "express";
import bcrypt from "bcryptjs";
import { prisma } from "../prisma.js";
import { signToken, requireAuth } from "../middleware/auth.js";
import { isEmailConfigured, sendOtpEmail, sendPasswordResetEmail } from "../email/sender.js";
import { resolveUniversityFromEmail } from "../lib/universityDomains.js";
import { hasVehicle, parseVehicle } from "../lib/vehicle.js";

const router = Router();

const OTP_TTL_MINUTES = 10;
const MAX_OTP_ATTEMPTS = 5;

function publicUser(user: {
  id: string;
  name: string;
  email: string;
  university: string;
  defaultRole: string;
  phoneNumber: string | null;
  vehicleMake: string | null;
  vehicleModel: string | null;
  vehicleColor: string | null;
  vehiclePlate: string | null;
  vehicleSeats: number | null;
}) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    university: user.university,
    defaultRole: user.defaultRole,
    phoneNumber: user.phoneNumber,
    vehicleMake: user.vehicleMake,
    vehicleModel: user.vehicleModel,
    vehicleColor: user.vehicleColor,
    vehiclePlate: user.vehiclePlate,
    vehicleSeats: user.vehicleSeats,
  };
}

function generateOtp(): string {
  return Math.floor(100000 + Math.random() * 900000).toString();
}

router.post("/signup/start", async (req, res) => {
  const { name, email, password, phoneNumber, defaultRole, vehicle } = req.body ?? {};

  if (!name || !email || !password || !phoneNumber) {
    return res.status(400).json({ error: "Name, email, password, and phone number are required." });
  }

  const role = defaultRole === "driver" ? "driver" : "passenger";
  const normalizedEmail = String(email).toLowerCase();

  // University is derived from the email domain, not typed freely — this both
  // blocks non-university signups (gmail.com etc.) and keeps every student at
  // the same school stored under one exact string, which route-matching relies
  // on ("NSU" vs "North South University" would otherwise never match).
  const university = resolveUniversityFromEmail(normalizedEmail);
  if (!university) {
    return res.status(400).json({ error: "Please sign up with a valid university email address (e.g. you@northsouth.edu)." });
  }

  const parsedVehicle = role === "driver" ? parseVehicle(vehicle) : null;
  if (parsedVehicle && !parsedVehicle.ok) {
    return res.status(400).json({ error: parsedVehicle.error });
  }

  if (!isEmailConfigured()) {
    return res.status(500).json({ error: "Email verification is not configured on the server." });
  }

  const existing = await prisma.user.findUnique({ where: { email: normalizedEmail } });
  if (existing) {
    return res.status(409).json({ error: "An account with that email already exists." });
  }

  const passwordHash = await bcrypt.hash(String(password), 10);
  const otpCode = generateOtp();
  const otpExpiresAt = new Date(Date.now() + OTP_TTL_MINUTES * 60 * 1000);

  const vehicleFields = parsedVehicle?.ok
    ? parsedVehicle.fields
    : { vehicleMake: null, vehicleModel: null, vehicleColor: null, vehiclePlate: null, vehicleSeats: null };

  const phoneNumberStr = String(phoneNumber).trim();

  await prisma.pendingSignup.upsert({
    where: { email: normalizedEmail },
    create: { email: normalizedEmail, name, passwordHash, university, phoneNumber: phoneNumberStr, defaultRole: role, otpCode, otpExpiresAt, attempts: 0, ...vehicleFields },
    update: { name, passwordHash, university, phoneNumber: phoneNumberStr, defaultRole: role, otpCode, otpExpiresAt, attempts: 0, ...vehicleFields },
  });

  try {
    await sendOtpEmail(normalizedEmail, name, otpCode);
  } catch (err) {
    console.error("Failed to send OTP email:", err);
    return res.status(502).json({ error: "Couldn't send verification email. Try again shortly." });
  }

  res.json({ message: "Verification code sent.", email: normalizedEmail });
});

router.post("/signup/verify", async (req, res) => {
  const { email, code } = req.body ?? {};

  if (!email || !code) {
    return res.status(400).json({ error: "Email and code are required." });
  }

  const normalizedEmail = String(email).toLowerCase();
  const pending = await prisma.pendingSignup.findUnique({ where: { email: normalizedEmail } });

  if (!pending) {
    return res.status(400).json({ error: "No pending signup found for this email. Please sign up again." });
  }

  if (pending.attempts >= MAX_OTP_ATTEMPTS) {
    return res.status(429).json({ error: "Too many attempts. Request a new code." });
  }

  if (pending.otpExpiresAt.getTime() < Date.now()) {
    return res.status(400).json({ error: "Code expired. Request a new one." });
  }

  if (String(code) !== pending.otpCode) {
    await prisma.pendingSignup.update({ where: { email: normalizedEmail }, data: { attempts: { increment: 1 } } });
    return res.status(400).json({ error: "Incorrect code." });
  }

  const user = await prisma.user.create({
    data: {
      name: pending.name,
      email: pending.email,
      passwordHash: pending.passwordHash,
      university: pending.university,
      phoneNumber: pending.phoneNumber,
      defaultRole: pending.defaultRole,
      vehicleMake: pending.vehicleMake,
      vehicleModel: pending.vehicleModel,
      vehicleColor: pending.vehicleColor,
      vehiclePlate: pending.vehiclePlate,
      vehicleSeats: pending.vehicleSeats,
    },
  });
  await prisma.pendingSignup.delete({ where: { email: normalizedEmail } });

  const token = signToken({ sub: user.id, name: user.name, email: user.email, university: user.university });
  res.status(201).json({ token, user: publicUser(user) });
});

router.post("/login", async (req, res) => {
  const { email, password } = req.body ?? {};

  if (!email || !password) {
    return res.status(400).json({ error: "Email and password are required." });
  }

  const user = await prisma.user.findUnique({ where: { email: String(email).toLowerCase() } });

  if (!user || !(await bcrypt.compare(String(password), user.passwordHash))) {
    return res.status(401).json({ error: "Invalid email or password." });
  }

  const token = signToken({ sub: user.id, name: user.name, email: user.email, university: user.university });
  res.json({ token, user: publicUser(user) });
});

router.post("/reset-password/start", async (req, res) => {
  const { email } = req.body ?? {};

  if (!email) {
    return res.status(400).json({ error: "Email is required." });
  }

  const normalizedEmail = String(email).toLowerCase();
  const user = await prisma.user.findUnique({ where: { email: normalizedEmail } });
  if (!user) {
    return res.status(404).json({ error: "No account found with that email." });
  }

  if (!isEmailConfigured()) {
    return res.status(500).json({ error: "Email verification is not configured on the server." });
  }

  const otpCode = generateOtp();
  const otpExpiresAt = new Date(Date.now() + OTP_TTL_MINUTES * 60 * 1000);

  await prisma.passwordReset.upsert({
    where: { email: normalizedEmail },
    create: { email: normalizedEmail, otpCode, otpExpiresAt, attempts: 0 },
    update: { otpCode, otpExpiresAt, attempts: 0 },
  });

  try {
    await sendPasswordResetEmail(normalizedEmail, user.name, otpCode);
  } catch (err) {
    console.error("Failed to send password reset email:", err);
    return res.status(502).json({ error: "Couldn't send verification email. Try again shortly." });
  }

  res.json({ message: "Verification code sent.", email: normalizedEmail });
});

router.post("/reset-password/verify", async (req, res) => {
  const { email, code, newPassword } = req.body ?? {};

  if (!email || !code || !newPassword) {
    return res.status(400).json({ error: "Email, code, and new password are required." });
  }

  const normalizedEmail = String(email).toLowerCase();
  const pending = await prisma.passwordReset.findUnique({ where: { email: normalizedEmail } });

  if (!pending) {
    return res.status(400).json({ error: "No pending password reset found for this email. Please request a new code." });
  }

  if (pending.attempts >= MAX_OTP_ATTEMPTS) {
    return res.status(429).json({ error: "Too many attempts. Request a new code." });
  }

  if (pending.otpExpiresAt.getTime() < Date.now()) {
    return res.status(400).json({ error: "Code expired. Request a new one." });
  }

  if (String(code) !== pending.otpCode) {
    await prisma.passwordReset.update({ where: { email: normalizedEmail }, data: { attempts: { increment: 1 } } });
    return res.status(400).json({ error: "Incorrect code." });
  }

  const passwordHash = await bcrypt.hash(String(newPassword), 10);
  const user = await prisma.user.update({ where: { email: normalizedEmail }, data: { passwordHash } });
  await prisma.passwordReset.delete({ where: { email: normalizedEmail } });

  const token = signToken({ sub: user.id, name: user.name, email: user.email, university: user.university });
  res.json({ token, user: publicUser(user) });
});

// Updates which home screen/tab set a user lands on after login. Switching to
// driver mode needs the car's details on file first (PATCH /vehicle); offering a
// student-driver ride checks the same thing (see POST /rides).
router.patch("/me", requireAuth, async (req, res) => {
  const { defaultRole } = req.body ?? {};

  if (defaultRole !== "passenger" && defaultRole !== "driver") {
    return res.status(400).json({ error: "defaultRole must be \"passenger\" or \"driver\"." });
  }

  if (defaultRole === "driver") {
    const current = await prisma.user.findUnique({ where: { id: req.user!.sub }, select: { vehiclePlate: true, vehicleSeats: true } });
    if (!current || !hasVehicle(current)) {
      return res.status(400).json({ error: "Add your vehicle details before switching to driver mode.", code: "VEHICLE_REQUIRED" });
    }
  }

  const user = await prisma.user.update({
    where: { id: req.user!.sub },
    data: { defaultRole },
  });

  res.json({ user: publicUser(user) });
});

// Adds or changes the driver's car (Profile > Your vehicle).
router.patch("/vehicle", requireAuth, async (req, res) => {
  const parsed = parseVehicle(req.body?.vehicle);
  if (!parsed.ok) return res.status(400).json({ error: parsed.error });
  const user = await prisma.user.update({ where: { id: req.user!.sub }, data: parsed.fields });
  res.json({ user: publicUser(user) });
});

// Editable from the Profile screen: name, phone number, and (less commonly)
// email. Email changes re-run the same domain resolution signup relies on —
// a university email is a university email everywhere, not just at signup —
// but skip OTP re-verification, unlike signup itself; see PR discussion for
// why that trade-off was accepted for this pass.
router.patch("/profile", requireAuth, async (req, res) => {
  const { name, phoneNumber, email } = req.body ?? {};
  const data: { name?: string; phoneNumber?: string; email?: string; university?: string } = {};

  if (name !== undefined) {
    const trimmed = String(name).trim();
    if (!trimmed) return res.status(400).json({ error: "Name can't be empty." });
    data.name = trimmed;
  }

  if (phoneNumber !== undefined) {
    const trimmed = String(phoneNumber).trim();
    if (!trimmed) return res.status(400).json({ error: "Phone number can't be empty." });
    data.phoneNumber = trimmed;
  }

  if (email !== undefined) {
    const normalizedEmail = String(email).toLowerCase().trim();
    const university = resolveUniversityFromEmail(normalizedEmail);
    if (!university) {
      return res.status(400).json({ error: "Please use a valid university email address (e.g. you@northsouth.edu)." });
    }
    const existing = await prisma.user.findUnique({ where: { email: normalizedEmail } });
    if (existing && existing.id !== req.user!.sub) {
      return res.status(409).json({ error: "That email is already in use by another account." });
    }
    data.email = normalizedEmail;
    data.university = university;
  }

  if (Object.keys(data).length === 0) {
    return res.status(400).json({ error: "Nothing to update." });
  }

  const user = await prisma.user.update({ where: { id: req.user!.sub }, data });

  // A changed email invalidates the token's embedded email/university, so
  // issue a fresh one rather than leaving the client to keep using stale claims.
  const token = signToken({ sub: user.id, name: user.name, email: user.email, university: user.university });
  res.json({ token, user: publicUser(user) });
});

// Permanent deletion — requires re-entering the current password as
// confirmation, same bar as changing it. Cascades (see schema.prisma) remove
// everything this account owns: rides they drove, bookings they made,
// ratings, favorites, pool requests, and messages. A driver's past
// passengers keep no orphaned booking rows referencing a vanished user.
router.delete("/me", requireAuth, async (req, res) => {
  const { password } = req.body ?? {};
  if (!password) {
    return res.status(400).json({ error: "Enter your password to confirm account deletion." });
  }

  const user = await prisma.user.findUnique({ where: { id: req.user!.sub } });
  if (!user || !(await bcrypt.compare(String(password), user.passwordHash))) {
    return res.status(401).json({ error: "Incorrect password." });
  }

  await prisma.user.delete({ where: { id: user.id } });
  res.json({ message: "Account deleted." });
});

export default router;
