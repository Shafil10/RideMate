import { AnimatePresence, motion } from "framer-motion";
import { Mic, MicOff, Phone, PhoneOff } from "lucide-react";
import type { CallState } from "../../context/CallContext";
import { Avatar } from "../ui";
import { formatDuration } from "../../lib/time";

interface CallScreenProps {
  state: CallState;
  onAccept: () => void;
  onDecline: () => void;
  onHangUp: () => void;
  onToggleMute: () => void;
}

function statusText(state: CallState): string {
  switch (state.phase) {
    case "calling":
      return "Calling…";
    case "incoming":
      return "Incoming free call";
    case "connecting":
      return "Connecting…";
    case "active":
      return formatDuration(state.seconds);
    case "ended":
      return state.message ?? "Call ended";
    default:
      return "";
  }
}

export default function CallScreen({ state, onAccept, onDecline, onHangUp, onToggleMute }: CallScreenProps) {
  const visible = state.phase !== "idle";
  const ringing = state.phase === "calling" || state.phase === "incoming";

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          key="call-screen"
          role="dialog"
          aria-modal="true"
          aria-label={`Call with ${state.peerName}`}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[90] flex flex-col items-center justify-between bg-gradient-to-b from-slate-900 via-slate-900 to-emerald-950 text-white px-6 pt-[max(env(safe-area-inset-top),56px)] pb-[max(env(safe-area-inset-bottom),40px)]"
        >
          <div className="flex flex-col items-center gap-2 text-center">
            <span className="text-xs font-semibold tracking-wide uppercase text-emerald-300/90">RideMate free call</span>
            <h1 className="font-display text-3xl font-extrabold mt-6">{state.peerName}</h1>
            <p aria-live="polite" className="text-base text-slate-300 tabular-nums">
              {statusText(state)}
            </p>
          </div>

          <div className="relative flex items-center justify-center h-52 w-52">
            {ringing && (
              <>
                <motion.span
                  className="absolute inset-0 rounded-full bg-emerald-400/20"
                  animate={{ scale: [0.7, 1.25], opacity: [0.7, 0] }}
                  transition={{ repeat: Infinity, duration: 1.8, ease: "easeOut" }}
                />
                <motion.span
                  className="absolute inset-6 rounded-full bg-emerald-400/20"
                  animate={{ scale: [0.7, 1.25], opacity: [0.7, 0] }}
                  transition={{ repeat: Infinity, duration: 1.8, ease: "easeOut", delay: 0.6 }}
                />
              </>
            )}
            <div className="scale-[1.6]">
              <Avatar name={state.peerName || "?"} size="lg" />
            </div>
          </div>

          {state.phase === "incoming" ? (
            <div className="flex items-center justify-center gap-16">
              <CallButton label="Decline" color="bg-red-500" onClick={onDecline}>
                <PhoneOff size={28} />
              </CallButton>
              <CallButton label="Accept" color="bg-emerald-500" onClick={onAccept}>
                <Phone size={28} />
              </CallButton>
            </div>
          ) : state.phase === "ended" ? (
            <div className="h-[88px]" />
          ) : (
            <div className="flex items-center justify-center gap-12">
              <CallButton
                label={state.muted ? "Unmute" : "Mute"}
                color={state.muted ? "bg-white text-slate-900" : "bg-white/15"}
                onClick={onToggleMute}
                disabled={state.phase !== "active"}
              >
                {state.muted ? <MicOff size={26} /> : <Mic size={26} />}
              </CallButton>
              <CallButton label="End call" color="bg-red-500" onClick={onHangUp}>
                <PhoneOff size={28} />
              </CallButton>
            </div>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function CallButton({
  label,
  color,
  onClick,
  disabled,
  children,
}: {
  label: string;
  color: string;
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-2">
      <motion.button
        type="button"
        whileTap={{ scale: disabled ? 1 : 0.92 }}
        onClick={onClick}
        disabled={disabled}
        aria-label={label}
        className={`h-[68px] w-[68px] rounded-full flex items-center justify-center text-white disabled:opacity-40 ${color}`}
      >
        {children}
      </motion.button>
      <span className="text-xs font-medium text-slate-300">{label}</span>
    </div>
  );
}
