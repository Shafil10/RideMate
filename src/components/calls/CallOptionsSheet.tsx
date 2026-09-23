import { Phone, Wifi } from "lucide-react";
import { BottomSheet } from "../ui";
import type { CallPeer } from "../../context/CallContext";
import { hapticTap } from "../../lib/haptics";

interface CallOptionsSheetProps {
  peer: CallPeer | null;
  onClose: () => void;
  onFreeCall: (peer: CallPeer) => void;
}

// The one "how do you want to call?" chooser behind every Call button in the app.
export default function CallOptionsSheet({ peer, onClose, onFreeCall }: CallOptionsSheetProps) {
  const firstName = peer?.name.split(" ")[0] ?? "";

  return (
    <BottomSheet open={!!peer} onClose={onClose} title={`Call ${firstName}`}>
      {peer && (
        <div className="flex flex-col gap-3">
          <button
            type="button"
            onClick={() => {
              hapticTap();
              onFreeCall(peer);
            }}
            className="flex items-center gap-4 rounded-2xl border border-border/70 p-4 text-left active:bg-slate-50"
          >
            <span className="h-11 w-11 shrink-0 rounded-full bg-primary-light text-primary-dark flex items-center justify-center">
              <Wifi size={20} />
            </span>
            <span className="flex flex-col gap-0.5 min-w-0">
              <span className="text-sm font-bold text-text">Free call</span>
              <span className="text-xs text-text-muted">
                Over the internet — no call charges. {firstName} gets a notification if RideMate is closed.
              </span>
            </span>
          </button>

          {peer.phone ? (
            <a
              href={`tel:${peer.phone}`}
              onClick={() => {
                hapticTap();
                onClose();
              }}
              className="flex items-center gap-4 rounded-2xl border border-border/70 p-4 active:bg-slate-50"
            >
              <span className="h-11 w-11 shrink-0 rounded-full bg-driver-light text-driver-dark flex items-center justify-center">
                <Phone size={20} />
              </span>
              <span className="flex flex-col gap-0.5 min-w-0">
                <span className="text-sm font-bold text-text">Regular call</span>
                <span className="text-xs text-text-muted">
                  Uses your phone plan · {peer.phone}
                </span>
              </span>
            </a>
          ) : (
            <div className="flex items-center gap-4 rounded-2xl border border-dashed border-border p-4 opacity-70">
              <span className="h-11 w-11 shrink-0 rounded-full bg-slate-100 text-text-muted flex items-center justify-center">
                <Phone size={20} />
              </span>
              <span className="flex flex-col gap-0.5">
                <span className="text-sm font-bold text-text">Regular call</span>
                <span className="text-xs text-text-muted">{firstName} hasn't added a phone number.</span>
              </span>
            </div>
          )}
        </div>
      )}
    </BottomSheet>
  );
}
