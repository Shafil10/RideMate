import { useNavigate } from "react-router-dom";
import { Mail, MessageCircle, Phone } from "lucide-react";
import { Avatar, BottomSheet, Button, Chip } from "../ui";
import type { RideBooking } from "../../lib/api";
import { useCall } from "../../context/CallContext";

interface PassengersSheetProps {
  open: boolean;
  onClose: () => void;
  rideId: string;
  bookings: RideBooking[];
}

export default function PassengersSheet({ open, onClose, rideId, bookings }: PassengersSheetProps) {
  const navigate = useNavigate();
  const { openCallOptions } = useCall();

  return (
    <BottomSheet open={open} onClose={onClose} title={`${bookings.length} passenger${bookings.length === 1 ? "" : "s"}`}>
      <div className="flex flex-col gap-3">
        {bookings.map((b) => (
          <div key={b.id} className="rounded-2xl border border-border/60 p-4 flex flex-col gap-3">
            <div className="flex items-center gap-3">
              <Avatar name={b.riderName} size="sm" />
              <div className="min-w-0">
                <div className="text-sm font-bold text-text truncate">{b.riderName}</div>
                <Chip tone="primary">{b.riderUniversity}</Chip>
              </div>
            </div>

            <div className="flex items-center gap-2 text-xs text-text-muted">
              <Mail size={13} className="shrink-0" />
              <span className="truncate">{b.riderEmail}</span>
            </div>

            <div className="flex items-center justify-between gap-3 pt-1 border-t border-border/60">
              <span className="text-xs text-text-muted">
                {b.pickupPoint}
                {b.dropoffPoint && <> → {b.dropoffPoint}</>}
              </span>
              <span className="text-sm font-bold text-text shrink-0">৳{b.fare}</span>
            </div>

            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                icon={<MessageCircle size={14} />}
                className="flex-1"
                onClick={() => navigate(`/messages/${rideId}/${b.riderId}`)}
              >
                Message
              </Button>
              <Button
                variant="outline"
                size="sm"
                icon={<Phone size={14} />}
                className="flex-1"
                onClick={() => openCallOptions({ rideId, userId: b.riderId, name: b.riderName, phone: b.riderPhone })}
              >
                Call
              </Button>
            </div>
          </div>
        ))}
      </div>
    </BottomSheet>
  );
}
