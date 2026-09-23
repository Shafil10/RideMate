import { useEffect, useRef, useState } from "react";
import clsx from "clsx";
import { Clock3 } from "lucide-react";
import { Input } from "../ui";
import { roundedFromNow, toDatetimeLocal } from "../../lib/time";
import { hapticTap } from "../../lib/haptics";

interface WhenPickerProps {
  // A datetime-local string, same as the plain input this replaces.
  value: string;
  onChange: (value: string) => void;
}

type Mode = "soon" | "30" | "60" | "tomorrow" | "custom";

function tomorrowAt8(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(8, 0, 0, 0);
  return toDatetimeLocal(d);
}

const PRESETS: { mode: Exclude<Mode, "custom">; label: string; make: () => string }[] = [
  { mode: "soon", label: "ASAP", make: () => roundedFromNow(15) },
  { mode: "30", label: "In 30 min", make: () => roundedFromNow(30) },
  { mode: "60", label: "In 1 hour", make: () => roundedFromNow(60) },
  { mode: "tomorrow", label: "Tomorrow 8 AM", make: tomorrowAt8 },
];

// Quick "when do you want to leave?" chips — most rides are "soon" or "tomorrow
// morning", so a raw date-time field shouldn't be the first thing you have to
// fight with. "Pick time" still exposes the full picker.
export default function WhenPicker({ value, onChange }: WhenPickerProps) {
  const [mode, setMode] = useState<Mode>("soon");
  // The last value this component itself emitted. A different incoming value
  // means the parent set it (e.g. tapping a saved commute), which no preset
  // chip describes — so fall back to showing the exact time.
  const emitted = useRef(value);

  useEffect(() => {
    if (value !== emitted.current) {
      emitted.current = value;
      setMode("custom");
    }
  }, [value]);

  function emit(next: string) {
    emitted.current = next;
    onChange(next);
  }

  const summary = value
    ? new Date(value).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })
    : "Choose a time";

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-center gap-2 text-sm font-semibold text-text">
        <Clock3 size={16} className="text-text-muted" />
        <span>{summary}</span>
      </div>
      <div className="flex gap-2 overflow-x-auto -mx-1 px-1 pb-0.5">
        {PRESETS.map((p) => (
          <button
            key={p.mode}
            type="button"
            onClick={() => {
              hapticTap();
              setMode(p.mode);
              emit(p.make());
            }}
            className={clsx(
              "shrink-0 rounded-full border px-3.5 py-2 text-[13px] font-semibold transition-colors",
              mode === p.mode ? "border-primary-dark bg-primary-dark text-white" : "border-border bg-white text-text",
            )}
          >
            {p.label}
          </button>
        ))}
        <button
          type="button"
          onClick={() => {
            hapticTap();
            setMode("custom");
          }}
          className={clsx(
            "shrink-0 rounded-full border px-3.5 py-2 text-[13px] font-semibold transition-colors",
            mode === "custom" ? "border-primary-dark bg-primary-dark text-white" : "border-border bg-white text-text",
          )}
        >
          Pick time
        </button>
      </div>
      {mode === "custom" && (
        <Input label="Date & time" type="datetime-local" value={value} onChange={(e) => emit(e.target.value)} required />
      )}
    </div>
  );
}
