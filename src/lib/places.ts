// Short display name for a geocoded address: its first part, unless that part is
// just a house/road number ("32, Dhanmondi 2, …" → "32, Dhanmondi 2").
export function shortPlace(label: string): string {
  const parts = label.split(",").map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0) return label;
  if (parts.length > 1 && (parts[0].length < 4 || /^\d/.test(parts[0]))) return `${parts[0]}, ${parts[1]}`;
  return parts[0];
}
