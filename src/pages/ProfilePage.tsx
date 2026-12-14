import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { motion } from "framer-motion";
import { Car, GraduationCap, LogOut, Pencil, Trash2 } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { hasVehicle } from "../lib/api";
import { Avatar, Card, Button, Input, BottomSheet } from "../components/ui";
import { useToast } from "../components/ui";

export default function ProfilePage() {
  const { user, logout, setDefaultRole, updateProfile, updateVehicle, deleteAccount } = useAuth();
  const navigate = useNavigate();
  const { showToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  // Vehicle sheet: opened from "Edit vehicle", from Driver mode when no car is on
  // file yet (then it switches mode after saving), or via ?vehicle=1 from Driver home.
  const [vehicleOpen, setVehicleOpen] = useState(searchParams.get("vehicle") === "1");
  const [switchAfterVehicle, setSwitchAfterVehicle] = useState(searchParams.get("vehicle") === "1");
  const [make, setMake] = useState(user?.vehicleMake ?? "");
  const [model, setModel] = useState(user?.vehicleModel ?? "");
  const [color, setColor] = useState(user?.vehicleColor ?? "");
  const [plate, setPlate] = useState(user?.vehiclePlate ?? "");
  const [seats, setSeats] = useState(user?.vehicleSeats ? String(user.vehicleSeats) : "");
  const [vehicleError, setVehicleError] = useState<string | null>(null);
  const [vehicleBusy, setVehicleBusy] = useState(false);

  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(user?.name ?? "");
  const [email, setEmail] = useState(user?.email ?? "");
  const [phoneNumber, setPhoneNumber] = useState(user?.phoneNumber ?? "");
  const [saving, setSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  const [deleting, setDeleting] = useState(false);
  const [deletePassword, setDeletePassword] = useState("");
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  if (!user) return null;

  function openVehicle(thenSwitch: boolean) {
    setMake(user!.vehicleMake ?? "");
    setModel(user!.vehicleModel ?? "");
    setColor(user!.vehicleColor ?? "");
    setPlate(user!.vehiclePlate ?? "");
    setSeats(user!.vehicleSeats ? String(user!.vehicleSeats) : "");
    setVehicleError(null);
    setSwitchAfterVehicle(thenSwitch);
    setVehicleOpen(true);
  }

  function closeVehicle() {
    setVehicleOpen(false);
    if (searchParams.has("vehicle")) setSearchParams({}, { replace: true });
  }

  async function handleSaveVehicle(e: React.FormEvent) {
    e.preventDefault();
    setVehicleError(null);
    const seatCount = Number(seats);
    if (!make.trim() || !model.trim() || !color.trim() || !plate.trim() || !Number.isInteger(seatCount) || seatCount < 1 || seatCount > 8) {
      setVehicleError("Fill in every field. Seats must be a whole number from 1 to 8.");
      return;
    }
    setVehicleBusy(true);
    try {
      await updateVehicle({ make, model, color, plate, seats: seatCount });
      closeVehicle();
      if (switchAfterVehicle) {
        await setDefaultRole("driver");
        showToast("Vehicle saved. You're in driver mode.");
        navigate("/driver");
      } else {
        showToast("Vehicle saved.");
      }
    } catch (err) {
      setVehicleError(err instanceof Error ? err.message : "Couldn't save your vehicle.");
    } finally {
      setVehicleBusy(false);
    }
  }

  async function switchRole(role: "passenger" | "driver") {
    if (role === user!.defaultRole) return;
    // Drivers must have their car on file first, so passengers know what to look for.
    if (role === "driver" && !hasVehicle(user!)) {
      openVehicle(true);
      return;
    }
    try {
      await setDefaultRole(role);
      showToast(`Switched to ${role} mode`);
      navigate(role === "driver" ? "/driver" : "/passenger");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Couldn't switch roles — try again.", "error");
    }
  }

  function openEdit() {
    setName(user!.name);
    setEmail(user!.email);
    setPhoneNumber(user!.phoneNumber ?? "");
    setEditError(null);
    setEditing(true);
  }

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    setEditError(null);
    setSaving(true);
    try {
      await updateProfile({ name, phoneNumber, email });
      showToast("Profile updated.");
      setEditing(false);
    } catch (err) {
      setEditError(err instanceof Error ? err.message : "Couldn't save changes.");
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteAccount(e: React.FormEvent) {
    e.preventDefault();
    setDeleteError(null);
    setDeleteBusy(true);
    try {
      await deleteAccount(deletePassword);
      navigate("/", { replace: true });
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : "Couldn't delete your account.");
    } finally {
      setDeleteBusy(false);
    }
  }

  return (
    <div className="max-w-lg mx-auto px-5 pt-8 pb-28">
      <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="flex flex-col items-center text-center mb-6">
        <Avatar name={user.name} size="lg" />
        <h1 className="font-display text-xl font-extrabold text-text mt-3">{user.name}</h1>
        <p className="text-text-muted text-sm">{user.email}</p>
        <p className="text-text-muted text-xs mt-0.5">
          {user.university}
          {user.phoneNumber && <> · {user.phoneNumber}</>}
        </p>
        <button
          type="button"
          onClick={openEdit}
          className="flex items-center gap-1.5 text-xs font-semibold text-primary mt-3"
        >
          <Pencil size={12} /> Edit profile
        </button>
      </motion.div>

      <Card padding="md" className="mb-4">
        <h2 className="font-display font-bold text-sm text-text mb-3">Your mode</h2>
        <div className="grid grid-cols-2 gap-3">
          <button
            onClick={() => switchRole("passenger")}
            className={`flex flex-col items-center gap-2 rounded-2xl border-2 p-4 ${
              user.defaultRole === "passenger" ? "border-primary bg-primary-light" : "border-border"
            }`}
          >
            <GraduationCap size={22} className={user.defaultRole === "passenger" ? "text-primary" : "text-text-muted"} />
            <span className="text-xs font-semibold text-text">Passenger</span>
          </button>
          <button
            onClick={() => switchRole("driver")}
            className={`flex flex-col items-center gap-2 rounded-2xl border-2 p-4 ${
              user.defaultRole === "driver" ? "border-driver bg-driver-light" : "border-border"
            }`}
          >
            <Car size={22} className={user.defaultRole === "driver" ? "text-driver" : "text-text-muted"} />
            <span className="text-xs font-semibold text-text">Driver</span>
          </button>
        </div>
        {!hasVehicle(user) && (
          <p className="text-xs text-text-muted mt-3">Driver mode needs your car's details. You'll be asked for them when you switch.</p>
        )}
      </Card>

      {(hasVehicle(user) || user.defaultRole === "driver") && (
        <Card padding="md" className="mb-4">
          <div className="flex items-center justify-between mb-2">
            <h2 className="font-display font-bold text-sm text-text">Your vehicle</h2>
            <button type="button" onClick={() => openVehicle(false)} className="flex items-center gap-1 text-xs font-semibold text-primary">
              <Pencil size={12} /> {hasVehicle(user) ? "Edit" : "Add"}
            </button>
          </div>
          {hasVehicle(user) ? (
            <div className="flex items-center gap-3">
              <Car size={20} className="text-driver shrink-0" />
              <div className="text-sm text-text">
                {[user.vehicleColor, user.vehicleMake, user.vehicleModel].filter(Boolean).join(" ")}
                <div className="text-xs text-text-muted">
                  {user.vehiclePlate} · {user.vehicleSeats} seat{user.vehicleSeats === 1 ? "" : "s"}
                </div>
              </div>
            </div>
          ) : (
            <p className="text-xs text-danger">No vehicle on file. Add one before offering rides.</p>
          )}
        </Card>
      )}

      <Button variant="outline" fullWidth icon={<LogOut size={18} />} onClick={logout} className="mt-2">
        Log out
      </Button>

      <button
        type="button"
        onClick={() => {
          setDeleteError(null);
          setDeletePassword("");
          setDeleting(true);
        }}
        className="flex items-center justify-center gap-1.5 text-xs font-semibold text-danger mt-5 w-full"
      >
        <Trash2 size={13} /> Delete account permanently
      </button>

      <BottomSheet open={editing} onClose={() => setEditing(false)} title="Edit profile">
        <form onSubmit={handleSaveProfile} className="flex flex-col gap-4">
          {editError && (
            <div className="bg-danger-light text-danger text-sm font-medium rounded-xl px-4 py-3">{editError}</div>
          )}
          <Input label="Full name" value={name} onChange={(e) => setName(e.target.value)} required />
          <Input label="University email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          <p className="text-xs text-text-muted -mt-2">Must still be a valid university email — your school is re-detected from it.</p>
          <Input label="Phone number" type="tel" value={phoneNumber} onChange={(e) => setPhoneNumber(e.target.value)} required />
          <Button type="submit" loading={saving} fullWidth className="mt-2">
            Save changes
          </Button>
        </form>
      </BottomSheet>

      <BottomSheet open={vehicleOpen} onClose={closeVehicle} title="Your vehicle">
        <form onSubmit={handleSaveVehicle} className="flex flex-col gap-4">
          <p className="text-sm text-text-muted -mt-1">
            {switchAfterVehicle ? "To drive with RideMate, tell passengers which car to look for. " : ""}
            This shows on every ride you offer.
          </p>
          {vehicleError && <div className="bg-danger-light text-danger text-sm font-medium rounded-xl px-4 py-3">{vehicleError}</div>}
          <Input label="Make" value={make} onChange={(e) => setMake(e.target.value)} placeholder="e.g. Toyota" maxLength={40} required />
          <Input label="Model" value={model} onChange={(e) => setModel(e.target.value)} placeholder="e.g. Axio" maxLength={40} required />
          <Input label="Color" value={color} onChange={(e) => setColor(e.target.value)} placeholder="e.g. White" maxLength={40} required />
          <Input label="License plate" value={plate} onChange={(e) => setPlate(e.target.value)} placeholder="e.g. DHA-1234" maxLength={20} required />
          <Input
            label="Passenger seats"
            type="number"
            min={1}
            max={8}
            inputMode="numeric"
            value={seats}
            onChange={(e) => setSeats(e.target.value)}
            placeholder="e.g. 4"
            required
          />
          <Button type="submit" variant="driver" loading={vehicleBusy} fullWidth className="mt-2">
            {switchAfterVehicle ? "Save and switch to driver" : "Save vehicle"}
          </Button>
        </form>
      </BottomSheet>

      <BottomSheet open={deleting} onClose={() => setDeleting(false)} title="Delete account permanently">
        <form onSubmit={handleDeleteAccount} className="flex flex-col gap-4">
          <p className="text-sm text-text-muted">
            This permanently deletes your account, rides you've offered, bookings, ratings, and messages. This can't be undone.
          </p>
          {deleteError && (
            <div className="bg-danger-light text-danger text-sm font-medium rounded-xl px-4 py-3">{deleteError}</div>
          )}
          <Input
            label="Enter your password to confirm"
            type="password"
            value={deletePassword}
            onChange={(e) => setDeletePassword(e.target.value)}
            placeholder="••••••••"
            required
          />
          <Button type="submit" variant="danger" loading={deleteBusy} fullWidth icon={<Trash2 size={16} />}>
            Permanently delete my account
          </Button>
        </form>
      </BottomSheet>
    </div>
  );
}
