const pad = (n: number) => String(n).padStart(2, "0");

// The value format <input type="datetime-local"> expects, in the user's local time.
export function toDatetimeLocal(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// `minutesFromNow` rounded up to the next quarter hour, so a time like 3:47
// becomes the friendlier 4:00 that riders and drivers can actually plan around.
export function roundedFromNow(minutesFromNow: number): string {
  const d = new Date(Date.now() + minutesFromNow * 60 * 1000);
  d.setMinutes(Math.ceil(d.getMinutes() / 15) * 15, 0, 0);
  return toDatetimeLocal(d);
}

// "Departs in 25 min" / "Departs in 2 h" / "Completed" — the at-a-glance line a
// booked ride wants, instead of making someone do clock arithmetic.
export function departsIn(iso: string): { label: string; soon: boolean; past: boolean } {
  const diffMin = Math.round((new Date(iso).getTime() - Date.now()) / 60000);
  if (diffMin <= -60) return { label: "Completed", soon: false, past: true };
  if (diffMin <= 0) return { label: "Departing now", soon: true, past: false };
  if (diffMin < 60) return { label: `Departs in ${diffMin} min`, soon: diffMin <= 30, past: false };
  const hours = Math.floor(diffMin / 60);
  if (hours < 24) {
    const rem = diffMin % 60;
    return { label: `Departs in ${hours} h${rem ? ` ${rem} min` : ""}`, soon: false, past: false };
  }
  return {
    label: `Departs ${new Date(iso).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" })}`,
    soon: false,
    past: false,
  };
}

// Compact timestamp for inbox rows: time today, "Yesterday", weekday this week,
// otherwise a short date.
export function shortTime(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const dayMs = 24 * 60 * 60 * 1000;
  if (d.getTime() >= startOfToday) return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  if (d.getTime() >= startOfToday - dayMs) return "Yesterday";
  if (d.getTime() >= startOfToday - 6 * dayMs) return d.toLocaleDateString(undefined, { weekday: "short" });
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

// Day divider label inside a chat thread.
export function dayLabel(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const dayStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((startOfToday - dayStart) / (24 * 60 * 60 * 1000));
  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  return d.toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" });
}

export function formatDuration(totalSeconds: number): string {
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${pad(m)}:${pad(s)}`;
}
